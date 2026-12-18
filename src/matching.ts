// v3 matching flows. Everything here runs through one queue (`serial`), so no read-then-write on
// the device record, the cards or (later) the inboxes can interleave. Imports only modules plain
// Node can load, so the tests run the real code against an in-memory store.
//
// Never log tokens, keys, ids, secrets, boxes or message text. Dev logs carry a step name, a
// status or a code, nothing else.

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";


import {
  V3Error,
  v3ConfirmCard,
  v3CreateInbox,
  v3DeleteInboxes,
  v3JoinCard,
  v3PickupCard,
  v3RegisterDevice,
  v3WithdrawCard,
  type V3CardProof,
} from "./api/client";
import { etHash, parseConnectInput, type Platform } from "./crypto/contract";
import { randomCredential } from "./crypto/random";
import { makeBox, matchKey, openBox, pickupSecret, routeId } from "./crypto/v3";
import {
  cardToken,
  deleteCard,
  getCard,
  listCards,
  loadOrCreateInstallSecret,
  loadOrCreateMatchDevice,
  replaceMatchDevice,
  saveMatchCard,
  saveMatchDevice,
  updateCard,
  type CardRecord,
  type MatchDevice,
} from "./storage/secureStore";

let queue: Promise<unknown> = Promise.resolve();

/** Runs `fn` after every earlier call finished, whether those succeeded or not. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn);
  queue = run.catch(() => undefined);
  return run;
}

function devLog(message: string): void {
  if (__DEV__) {
    console.warn(message);
  }
}

// ---- Registering the device (CRYPTO.md §5.4, `POST /v3/devices`) ----

/** iOS: hex of even length, 64 to 200. Android: letters, digits and `_ : . -`, 32 to 4096. The server's format rule. */
export function isRealPushToken(token: string, platform: Platform): boolean {
  if (platform === "ios") {
    return token.length >= 64 && token.length <= 200 && token.length % 2 === 0 && /^[0-9a-f]+$/i.test(token);
  }
  return token.length >= 32 && token.length <= 4096 && /^[A-Za-z0-9_:.-]+$/.test(token);
}

/**
 * The token to send when the OS has none (Expo Go, Android without FCM, notifications off): 64
 * hex characters derived from the device id, so the server accepts it and it never changes. No
 * push reaches it. It is not a secret and carries nothing about the phone.
 */
export function stubPushToken(deviceIdHex: string): string {
  return bytesToHex(sha256(hexToBytes(deviceIdHex)));
}

export interface PushInfo {
  /** The OS token, or null/undefined when there is none: the last accepted token is kept, else a stub. */
  token?: string | null;
  platform: Platform;
  lang: "en" | "de";
}

export type RegisterResult = "registered" | "unchanged" | "busy" | "offline" | "failed";

const utcDay = (now: number): string => new Date(now).toISOString().slice(0, 10);

/**
 * Tells the server this phone's push token and language. Needed on a new device, when the token
 * or language changed, and at most once a UTC day otherwise (it also refreshes the server's
 * 180-day unseen timer). What the server accepted is stored only after it answered 200, so a
 * failure is simply tried again at the next launch.
 *
 * `403 device_mismatch` means the server has no device with this id and credential (it was
 * deleted, or expired after 180 days unseen). The phone then makes a new identity and registers
 * that, once. Partners hold the old device id in their boxes, so they can no longer wake this
 * phone; their messages still land in its inboxes and are fetched when the app opens.
 */
export function registerDevice(push: PushInfo, now: number = Date.now()): Promise<RegisterResult> {
  return serial(() => registerNow(push, now));
}

async function registerNow(push: PushInfo, now: number): Promise<RegisterResult> {
  let device = await loadOrCreateMatchDevice();
  const day = utcDay(now);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = tokenToSend(device, push);
    if (device.acceptedToken === token && device.acceptedLang === push.lang && device.registeredOn === day) {
      return "unchanged";
    }
    try {
      await v3RegisterDevice({
        device_id: device.deviceIdHex,
        device_credential: device.credentialHex,
        push_token: token,
        platform: push.platform,
        lang: push.lang,
      });
    } catch (error) {
      const code = error instanceof V3Error ? error.code : "storage";
      devLog(`[register] failed: ${code}`);
      if (code === "device_mismatch" && attempt === 0) {
        device = await replaceMatchDevice();
        continue;
      }
      return code === "busy" ? "busy" : code === "network" ? "offline" : "failed";
    }
    await saveMatchDevice({ ...device, acceptedToken: token, acceptedLang: push.lang, registeredOn: day });
    return "registered";
  }
  return "failed";
}

function tokenToSend(device: MatchDevice, push: PushInfo): string {
  if (typeof push.token === "string" && isRealPushToken(push.token, push.platform)) {
    return push.token;
  }
  return device.acceptedToken ?? stubPushToken(device.deviceIdHex);
}

// ---- Scan and pairing (CRYPTO.md §5.3, Chunk 4) ----

async function proofFor(token: Uint8Array): Promise<V3CardProof> {
  const secret = await loadOrCreateInstallSecret();
  const rid = routeId(token);
  return { route_id: bytesToHex(rid), pickup_secret: bytesToHex(pickupSecret(secret, rid)) };
}

/** Opens the partner's box. Throws when it does not open, is malformed, or is this phone's own inbox. */
function partnerFromBox(card: CardRecord, box: string): { deviceIdHex: string; inboxIdHex: string } {
  const address = openBox(matchKey(cardToken(card)), box);
  const partner = { deviceIdHex: bytesToHex(address.deviceId), inboxIdHex: bytesToHex(address.inboxId) };
  if (card.inbox && partner.inboxIdHex === card.inbox.inboxIdHex) {
    throw new Error("Unexpected box"); // our own box handed back
  }
  return partner;
}

/**
 * Stores the partner's address, then confirms to the server (which deletes the box it handed us).
 * A confirm that fails now leaves the card `paired`; `collectPartners` confirms it later.
 */
async function storeAndConfirm(
  card: CardRecord,
  partner: { deviceIdHex: string; inboxIdHex: string },
  proof: V3CardProof,
): Promise<void> {
  await updateCard(card.etHash, { partner, pairing: "paired", expiredAt: undefined });
  try {
    await v3ConfirmCard(proof);
  } catch (error) {
    if (error instanceof V3Error && error.code === "unknown_card") {
      // The server row is gone: both sides confirmed, or it expired. Our side is stored either way.
    } else {
      devLog(`[pairing] confirm failed: ${error instanceof V3Error ? error.code : "storage"}`);
      return;
    }
  }
  await updateCard(card.etHash, { pairing: "done" });
}

/**
 * Joins a scanned or pasted card, or the code this phone just created (the first scan). Makes a
 * fresh inbox for the pairing, stores it with the card first, then asks the server: `waiting`
 * until the partner scans; if the partner already did, their box comes back at once, is stored,
 * and is confirmed. Any failure before the server accepted leaves no card on the phone. A card
 * already paired is returned as it is; a card still waiting is sent again with the same inbox.
 */
export function scanCard(scanned: string, push: PushInfo, now: number = Date.now()): Promise<CardRecord> {
  return serial(async () => {
    const token = parseConnectInput(scanned);
    const hash = etHash(token);
    const existing = await getCard(hash);
    if (existing && (existing.pairing === "paired" || existing.pairing === "done")) {
      return existing;
    }
    const registered = await registerNow(push, now);
    if (registered === "offline") {
      throw new V3Error("/v3/devices", 0, "network");
    }
    if (registered === "busy") {
      throw new V3Error("/v3/devices", 503, "busy");
    }
    if (registered === "failed") {
      throw new V3Error("/v3/devices", 0, "unexpected");
    }
    const device = await loadOrCreateMatchDevice();
    const proof = await proofFor(token);
    const inbox = existing?.inbox ?? {
      inboxIdHex: bytesToHex(randomCredential()),
      inboxSecretHex: bytesToHex(randomCredential()),
    };
    // The card and its inbox are stored before the server hears of them, so a crash cannot leave
    // an inbox on the server that the phone does not know about.
    const card = existing ?? (await saveMatchCard(token, inbox));
    let accepted = false;
    try {
      await v3CreateInbox({ inbox_id: inbox.inboxIdHex, inbox_secret: inbox.inboxSecretHex });
      const box = makeBox(matchKey(token), {
        deviceId: hexBytes(device.deviceIdHex),
        inboxId: hexBytes(inbox.inboxIdHex),
      });
      const answer = await v3JoinCard({ ...proof, box });
      accepted = true;
      if (answer.status === "waiting" || answer.box === null) {
        return (await updateCard(hash, { pairing: "waiting", expiredAt: undefined })) ?? card;
      }
      let partner: { deviceIdHex: string; inboxIdHex: string };
      try {
        partner = partnerFromBox(card, answer.box);
      } catch {
        // The partner's box does not open; the cleanup below takes ours back.
        throw new V3Error("/v3/cards", 200, "unexpected");
      }
      await storeAndConfirm(card, partner, proof);
      return (await getCard(hash)) ?? card;
    } catch (error) {
      if (!existing) {
        await deleteCard(hash);
        if (accepted) {
          // The server holds our box; take it back so nothing of this scan stays behind.
          await v3WithdrawCard(proof).catch(() => undefined);
        }
        await v3DeleteInboxes([{ inbox_id: inbox.inboxIdHex, inbox_secret: inbox.inboxSecretHex }]).catch(() => undefined);
      }
      throw error;
    }
  });
}

const hexBytes = (h: string): Uint8Array => hexToBytes(h);

export type CollectStatus = "ok" | "offline" | "unavailable";

export interface CollectResult {
  status: CollectStatus;
  /** Cards that finished their swap in this run. */
  paired: number;
}

/**
 * For every card still waiting for the partner (or paired but not yet confirmed): ask the server
 * for the partner's box, store it, confirm. The first scanner is not woken when the partner
 * scans, so this runs when the app opens, comes to the front, and with the inbox timer.
 * One card per request. `403 unknown_card` on a waiting card means the card expired (or was
 * withdrawn): it is marked expired. On a paired card it means the swap is done.
 */
export function collectPartners(): Promise<CollectResult> {
  return serial(collectNow);
}

async function collectNow(): Promise<CollectResult> {
  let paired = 0;
  const cards = (await listCards()).filter(
    (c) => c.inbox !== undefined && c.expiredAt === undefined && (c.pairing === "waiting" || c.pairing === "paired"),
  );
  for (const card of cards) {
    const proof = await proofFor(cardToken(card));
    try {
      if (card.pairing === "paired") {
        if (card.partner) {
          await storeAndConfirm(card, card.partner, proof);
          paired += 1;
        }
        continue;
      }
      const box = await v3PickupCard(proof);
      if (box === null) {
        continue;
      }
      let partner: { deviceIdHex: string; inboxIdHex: string };
      try {
        partner = partnerFromBox(card, box);
      } catch {
        devLog("[pairing] box did not open");
        continue; // not stored, not confirmed
      }
      await storeAndConfirm(card, partner, proof);
      paired += 1;
    } catch (error) {
      if (error instanceof V3Error && error.code === "unknown_card") {
        await updateCard(card.etHash, { expiredAt: new Date().toISOString() });
        continue;
      }
      const code = error instanceof V3Error ? error.code : "storage";
      devLog(`[pairing] pickup failed: ${code}`);
      return { status: code === "network" ? "offline" : "unavailable", paired };
    }
  }
  return { status: "ok", paired };
}
