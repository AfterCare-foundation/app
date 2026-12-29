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
  v3DeleteDevice,
  v3DeleteInboxes,
  v3ConfirmMessages,
  v3Inbox,
  v3JoinCard,
  v3LeaveAlert,
  v3Notify,
  v3PickupCard,
  v3RegisterDevice,
  v3WithdrawCard,
  type V3CardProof,
  type V3Inbox,
  type V3JoinResponse,
  type V3Message,
} from "./api/client";
import { etHash, parseConnectInput, type AlertPayload, type Platform } from "./crypto/contract";
import { endOfDay, preventionPossible } from "./advice";
import { randomCredential, randomDelayMs, randomUuid } from "./crypto/random";
import { DAY_MS, SenderLimitError, checkSend, daysUntilMonthSlot } from "./senderLimit";
import type { Target } from "./windows";
import { decryptMessage, encryptMessage, makeBox, matchKey, msgKey, openBox, pickupSecret, routeId } from "./crypto/v3";
import {
  INBOX_PAGE,
  MAX_ROUNDS,
  saveMessages,
  type InboxPull,
  type InboxStatus,
  type PullStats,
} from "./incoming";
import {
  cardToken,
  clearLocalData,
  deleteCard,
  deletePendingGroup,
  getCard,
  listAlerts,
  listCards,
  listHeldAlerts,
  listPendingGroups,
  listPendingSends,
  loadMatchDevice,
  loadOrCreateInstallSecret,
  loadOrCreateMatchDevice,
  loadSenderLog,
  loadUsageFlags,
  recordSentCampaign,
  removeHeldAlert,
  removePendingSend,
  replaceMatchDevice,
  saveHeldAlert,
  saveMatchCard,
  saveMatchDevice,
  savePendingGroup,
  savePendingSend,
  saveUsageFlags,
  updateCard,
  type AlertRecord,
  type CardRecord,
  type MatchDevice,
  type PendingGroup,
  type PendingSend,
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
  await updateCard(card.etHash, { partner, pairing: "paired", expiredAt: undefined, joinPending: undefined });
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
 * and is confirmed. A card already paired is returned as it is; a card still waiting is sent again
 * with the same inbox.
 *
 * When the server refused, no card stays on the phone. When its answer was lost, the server may
 * have stored our box and handed the partner our inbox id, so deleting the inbox would make their
 * alerts vanish without a trace. The card and inbox are then kept as `joinPending`, the error is
 * still thrown, and a new scan or `collectPartners` sends the same join again.
 *
 * `created`: this phone made the code and shows it only after a success, so nobody else can have
 * it. Nothing is kept then; the caller makes a new code.
 */
export function scanCard(
  scanned: string,
  push: PushInfo,
  now: number = Date.now(),
  created = false,
): Promise<CardRecord> {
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
    const card = existing ?? (await saveMatchCard(token, inbox, now));
    let accepted = false;
    let unanswered = false;
    try {
      await v3CreateInbox({ inbox_id: inbox.inboxIdHex, inbox_secret: inbox.inboxSecretHex });
      let answer: V3JoinResponse;
      try {
        answer = await v3JoinCard({ ...proof, box: ownBox(token, device, inbox) });
      } catch (error) {
        unanswered = joinUnanswered(error);
        throw error;
      }
      accepted = true;
      const joined = await finishJoin(card, answer, proof, now);
      await showHeldNow(now).catch(() => undefined); // an urgent one shows at once; a failure is made up at the next check
      // A card kept from a lost answer is new to the user; its stored date stays the first scan.
      return existing?.joinPending ? { ...joined, scannedAt: new Date(now).toISOString() } : joined;
    } catch (error) {
      if (unanswered && !created) {
        throw error; // the card stays, joinPending
      }
      // A kept card goes only when the server says our box is not there.
      const refused = error instanceof V3Error && error.code === "code_in_use";
      if (!existing || (existing.joinPending && refused)) {
        await dropCard(card, proof, accepted || unanswered);
      }
      throw error;
    }
  });
}

const hexBytes = (h: string): Uint8Array => hexToBytes(h);

/** This phone's address for one pairing, locked for the card. */
function ownBox(token: Uint8Array, device: MatchDevice, inbox: { inboxIdHex: string }): string {
  return makeBox(matchKey(token), {
    deviceId: hexBytes(device.deviceIdHex),
    inboxId: hexBytes(inbox.inboxIdHex),
  });
}

/**
 * True when a failed join may still have been stored: no answer, an answer that broke off, a
 * gateway error, or a success that cannot be read. `503 busy` and every 4xx store nothing.
 */
function joinUnanswered(error: unknown): boolean {
  if (!(error instanceof V3Error)) {
    return true;
  }
  return error.code !== "busy" && (error.status < 400 || error.status >= 500);
}

/** Stores the outcome of an accepted join. Throws when the partner's box does not open. */
async function finishJoin(card: CardRecord, answer: V3JoinResponse, proof: V3CardProof, now: number): Promise<CardRecord> {
  if (answer.status === "paired") {
    await holdAlerts(card, answer.alerts, now); // before the confirm, which deletes them on the server
  }
  if (answer.status === "waiting" || answer.box === null) {
    return (await updateCard(card.etHash, { pairing: "waiting", expiredAt: undefined, joinPending: undefined })) ?? card;
  }
  let partner: { deviceIdHex: string; inboxIdHex: string };
  try {
    partner = partnerFromBox(card, answer.box);
  } catch {
    throw new V3Error("/v3/cards", 200, "unexpected"); // the caller takes our box back
  }
  await storeAndConfirm(card, partner, proof);
  return (await getCard(card.etHash)) ?? card;
}

// ---- Alerts that came with a scan ----
//
// A sender whose partner has not scanned yet leaves the alert with the card (`leaveAlert` below), and
// the second scan brings it here. Shown at that very moment, it could point to one card. So
// this phone holds it back for a random time and then shows it like any other alert, with its own
// notification (reminders.ts). The founders chose the times.

export const HOLD_MIN_MS = 2 * 60 * 60 * 1000;
export const HOLD_MAX_MS = DAY_MS;

/**
 * Prevention only helps for a short time (HIV: PEP, 72 hours; mpox: vaccine, 14 days), so an alert is
 * not held back while that time runs. It counts from the day the sender saved the card (`by`), which
 * is the latest the contact can have been; an alert without that day was too late already when sent.
 */
const urgent = (payload: AlertPayload, now: number): boolean =>
  payload.by !== undefined && payload.sti.some((sti) => preventionPossible(sti, endOfDay(payload.by!), now));

/** Stores the alerts of one card, still locked. What the card's key does not open is junk and is left out. */
async function holdAlerts(card: CardRecord, alerts: readonly string[], now: number): Promise<void> {
  const known = new Set([...(await listHeldAlerts()), ...(await listAlerts())].map((x) => x.enc));
  // One time for the whole card, in whole seconds: a notification is not more exact than that.
  const later = Math.floor((now + HOLD_MIN_MS + randomDelayMs(HOLD_MAX_MS - HOLD_MIN_MS)) / 1000) * 1000;
  for (const enc of alerts) {
    if (known.has(enc)) {
      continue; // the same join was answered twice
    }
    let payload: AlertPayload;
    try {
      payload = decryptMessage(msgKey(cardToken(card)), enc);
    } catch {
      continue;
    }
    await saveHeldAlert({ etHash: card.etHash, enc, dueAt: isoOf(urgent(payload, now) ? now : later) });
  }
}

/** Turns every held alert that is due into an ordinary unread one, under the same rules as one from the inbox. */
async function showHeldNow(now: number): Promise<AlertRecord[]> {
  const shown: AlertRecord[] = [];
  for (const held of await listHeldAlerts()) {
    if (new Date(held.dueAt).getTime() > now) {
      continue;
    }
    const card = await getCard(held.etHash);
    if (card !== null) {
      const key = msgKey(cardToken(card));
      const message = { id: held.id, inbox_id: "", enc: held.enc };
      const { saved } = await saveMessages([message], [{ card, open: (enc) => decryptMessage(key, enc) }], now, held.dueAt, true);
      shown.push(...saved);
    }
    await removeHeldAlert(held.id);
  }
  return shown;
}

/** Removes a card that did not pair, its inbox, and (when the server may hold it) our box. */
async function dropCard(card: CardRecord, proof: V3CardProof, withdraw: boolean): Promise<void> {
  await deleteCard(card.etHash);
  if (withdraw) {
    await v3WithdrawCard(proof).catch(() => undefined);
  }
  const inbox = inboxOf(card);
  if (inbox) {
    await v3DeleteInboxes([inbox]).catch(() => undefined);
  }
}

export type CollectStatus = "ok" | "offline" | "unavailable";

export interface CollectResult {
  status: CollectStatus;
  /** Cards that finished their swap in this run. */
  paired: number;
  /** Scans whose answer was lost and that the server has now accepted. Absent when there were none. */
  joined?: number;
}

/**
 * For every card still waiting for the partner (or paired but not yet confirmed): ask the server
 * for the partner's box, store it, confirm. The first scanner is not woken when the partner
 * scans, so this runs when the app opens, comes to the front, and with the inbox timer.
 * One card per request. `403 unknown_card` on a waiting card means the card expired (or was
 * withdrawn): it is marked expired. On a paired card it means the swap is done.
 *
 * A `joinPending` card is joined again first, with the inbox it already has (see `scanCard`).
 */
export function collectPartners(now: number = Date.now()): Promise<CollectResult> {
  return serial(() => collectNow(now));
}

async function collectNow(now: number): Promise<CollectResult> {
  let paired = 0;
  let joined = 0;
  const result = (status: CollectStatus): CollectResult => ({ status, paired, ...(joined > 0 ? { joined } : {}) });
  const cards = (await listCards()).filter(
    (c) => c.inbox !== undefined && c.expiredAt === undefined && (c.pairing === "waiting" || c.pairing === "paired"),
  );
  for (const card of cards) {
    const proof = await proofFor(cardToken(card));
    try {
      if (card.joinPending && card.inbox) {
        let answer: V3JoinResponse;
        try {
          const box = ownBox(cardToken(card), await loadOrCreateMatchDevice(), card.inbox);
          answer = await v3JoinCard({ ...proof, box });
        } catch (error) {
          if (error instanceof V3Error && error.code === "code_in_use") {
            await dropCard(card, proof, false); // two others hold it; the scan already told the user it failed
            continue;
          }
          throw error;
        }
        try {
          if ((await finishJoin(card, answer, proof, now)).partner) {
            paired += 1;
          }
        } catch (error) {
          if (error instanceof V3Error) {
            await dropCard(card, proof, true); // the partner's box does not open, as in scanCard
            continue;
          }
          throw error;
        }
        joined += 1;
        continue;
      }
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
      return result(code === "network" ? "offline" : "unavailable");
    }
  }
  return result("ok");
}

// ---- Inbox (CRYPTO.md §5.3 step 7, Chunk 5) ----

const GROUP_SIZE = 100;

interface Held {
  card: CardRecord;
  inbox: V3Inbox;
}

const inboxOf = (card: CardRecord): V3Inbox | null =>
  card.inbox ? { inbox_id: card.inbox.inboxIdHex, inbox_secret: card.inbox.inboxSecretHex } : null;

/**
 * Collects the partners of cards still waiting, then fetches every inbox in as few requests as the
 * server allows (100 per request, one request for most phones) and saves what opens. Order that
 * matters: a message is saved before it is confirmed, and a confirm names one inbox. Each message
 * names its inbox, so only that card's key is tried. A message that card cannot open is junk (only
 * someone who knows the inbox id but not the card can send one): it is confirmed too, so a flood
 * of junk can never fill the page and hide real alerts. Runs one pull at a time.
 */
export function pullInbox(now: number = Date.now()): Promise<InboxPull> {
  return serial(() => pullNow(now));
}

async function pullNow(now: number): Promise<InboxPull> {
  const received: InboxPull["received"] = [];
  const stats: PullStats = {
    at: new Date(now).toISOString(),
    fetched: 0,
    unreadable: 0,
    saved: 0,
    confirmed: 0,
  };
  const pull: Pick<InboxPull, "joined"> = {};
  const done = (status: InboxStatus): InboxPull => ({ status, received, stats, ...pull });
  try {
    // The first scanner is not woken when the partner scans; a failure here is not the inbox's.
    const { joined } = await collectNow(now);
    if (joined !== undefined) {
      pull.joined = joined;
    }
    received.push(...(await showHeldNow(now)));
    const held: Held[] = [];
    for (const card of await listCards()) {
      const inbox = inboxOf(card);
      if (inbox && card.expiredAt === undefined) {
        held.push({ card, inbox });
      }
    }
    if (held.length === 0) {
      return done("ok");
    }
    const flags = await loadUsageFlags();
    const day = new Date(now).toISOString().slice(0, 10);
    const month = day.slice(0, 7);
    const due = { firstOpenToday: flags.day !== day, firstOpenThisMonth: flags.month !== month };
    for (let start = 0; start < held.length; start += GROUP_SIZE) {
      // The usage flags go on the first request of the pull only.
      const sendFlags = start === 0 && (due.firstOpenToday || due.firstOpenThisMonth) ? due : undefined;
      const markSent = async (): Promise<void> => {
        if (!sendFlags) {
          return;
        }
        const current = await loadUsageFlags();
        await saveUsageFlags({
          ...current,
          day: sendFlags.firstOpenToday ? day : current.day,
          month: sendFlags.firstOpenThisMonth ? month : current.month,
        });
      };
      await pullGroup(held.slice(start, start + GROUP_SIZE), sendFlags, now, received, stats, markSent);
    }
    return done("ok");
  } catch (error) {
    const code = error instanceof V3Error ? error.code : "storage";
    devLog(`[inbox] pull failed: ${code}`);
    return done(code === "network" ? "offline" : "unavailable");
  }
}

const inboxes = (group: readonly Held[]): V3Inbox[] => group.map((h) => h.inbox);
const isUnknownInbox = (error: unknown): boolean => error instanceof V3Error && error.code === "unknown_inbox";

async function pullGroup(
  group: readonly Held[],
  flags: { firstOpenToday: boolean; firstOpenThisMonth: boolean } | undefined,
  now: number,
  received: InboxPull["received"],
  stats: PullStats,
  onFlagsAccepted: () => Promise<void>,
): Promise<void> {
  let alive = group;
  let page: { messages: V3Message[] };
  try {
    page = await v3Inbox(inboxes(alive), flags);
    await onFlagsAccepted();
  } catch (error) {
    if (!isUnknownInbox(error)) {
      throw error;
    }
    // One or more inboxes are not proven. Probe each alone (a read, it changes nothing) to find them.
    const dead: Held[] = [];
    for (const h of group) {
      try {
        await v3Inbox([h.inbox]);
      } catch (probe) {
        if (!isUnknownInbox(probe)) {
          throw probe; // offline or a server fault: mark nothing
        }
        dead.push(h);
      }
    }
    if (dead.length === 0) {
      throw error;
    }
    for (const h of dead) {
      await updateCard(h.card.etHash, { expiredAt: new Date(now).toISOString() });
    }
    devLog(`[inbox] expired inboxes: ${dead.length}`);
    alive = group.filter((h) => !dead.includes(h));
    if (alive.length === 0) {
      return;
    }
    page = await v3Inbox(inboxes(alive), flags);
    await onFlagsAccepted();
  }

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    if (round > 0) {
      page = await v3Inbox(inboxes(alive));
    }
    const { messages } = page;
    if (messages.length === 0) {
      return;
    }
    stats.fetched += messages.length;
    let confirmed = 0;
    for (const h of alive) {
      const mine = messages.filter((m) => m.inbox_id === h.inbox.inbox_id);
      if (mine.length === 0) {
        continue;
      }
      const key = msgKey(cardToken(h.card));
      const keyed = [{ card: h.card, open: (enc: string) => decryptMessage(key, enc) }];
      const { saved, confirmIds } = await saveMessages(mine, keyed, now);
      received.push(...saved);
      stats.saved += saved.length;
      // What this card cannot open is junk: delete it too.
      const handled = new Set(confirmIds);
      const junk = mine.filter((m) => !handled.has(m.id)).map((m) => m.id);
      stats.unreadable += junk.length;
      const ids = [...confirmIds, ...junk];
      for (let i = 0; i < ids.length; i += 200) {
        await v3ConfirmMessages(h.inbox, ids.slice(i, i + 200));
      }
      confirmed += ids.length;
      stats.confirmed += ids.length;
    }
    // A full page means there may be more. If nothing could be confirmed, asking again returns the same page.
    if (messages.length < INBOX_PAGE || confirmed === 0) {
      return;
    }
  }
}

// ---- Notify (CRYPTO.md §5.4 and §5.5, Chunk 6) ----
//
// One tap of Notify is one campaign: the infections reported together, every contact they reach. On
// the wire it is one `POST /v3/notify` per contact, however many infections it names, each with its own campaign id, sent back to back. The server
// has no sender credential and keeps no sender counts, so the limit is checked here (senderLimit.ts).

/**
 * How long one tap of Notify keeps its alerts for contacts who have not scanned their card yet,
 * counted from the tap. The server remembers used campaign ids for 30 days, so every retry of an
 * alert must fall inside 30 days of its first request; 28 days from the tap leaves a margin.
 */
export const WAIT_MAX_AGE_MS = 28 * DAY_MS;

/**
 * How long an alert that has an address keeps being retried after its first request (no
 * connection, busy server). Every such failure is temporary.
 */
export const RETRY_MAX_AGE_MS = 7 * DAY_MS;

export interface NotifyHooks {
  /**
   * Runs once per Notify tap, when its first alert reached the server: the local follow-up (the
   * "I notified people" line, the retests and unread alerts that no longer apply). Kept out of
   * this module because it touches the UI-side flows.
   */
  afterFirstDelivery(stis: readonly string[]): Promise<void>;
}

export interface NotifyOutcome {
  /** Alerts the server accepted in this call (a repeat it recognised counts: it was sent before). */
  sent: number;
  /** Alerts with an address that could not be sent yet (busy server, no connection). Retried. */
  pending: number;
  /** Alerts left with the card of a contact who has not scanned yet. Their scan hands them over. */
  left: number;
  /** Alerts for a contact without an address that could not be left either (an older server). Tried again. */
  waiting: number;
  /** Contacts whose connection has expired. */
  expired: number;
}

export interface RetryResult {
  status: "ok" | "offline" | "unavailable";
  sent: number;
  /** Alerts left with a card in this call. */
  left: number;
  /** Every alert still saved: waiting for a scan, or for the server. */
  pending: number;
}

const isoOf = (ms: number): string => new Date(ms).toISOString();
const ageOf = (iso: string, now: number): number => now - new Date(iso).getTime();

/**
 * Removes taps older than WAIT_MAX_AGE_MS, alerts retried for longer than RETRY_MAX_AGE_MS, and
 * alerts whose tap is gone. A dropped alert leaves its contact unmarked, so the next Notify for the
 * same infection includes them again.
 */
async function dropStale(now: number): Promise<void> {
  for (const group of await listPendingGroups()) {
    if (ageOf(group.createdAt, now) > WAIT_MAX_AGE_MS) {
      await deletePendingGroup(group.id);
    }
  }
  const live = new Set((await listPendingGroups()).map((g) => g.id));
  for (const send of await listPendingSends()) {
    if (!live.has(send.groupId) || (send.firstTriedAt !== undefined && ageOf(send.firstTriedAt, now) > RETRY_MAX_AGE_MS)) {
      await removePendingSend(send.id);
    }
  }
}

/**
 * Sends the alerts of one tap of Notify. Throws `SenderLimitError` (before anything is built or
 * sent) when the sender limit is reached. Every contact whose connection has not expired gets an
 * alert saved on the phone first. It goes to the partner's inbox if their address is known; if they
 * have not scanned yet, it is left with the card and their scan hands it over. A lost answer is
 * retried with the same body and campaign id and the server answers 409, which counts as sent. A
 * second tap reuses the alerts still saved, so nobody is alerted twice about one infection.
 */
export function sendAlerts(
  /** Each contact with the infections to tell them about (`selectTargets`). */
  targets: readonly Target[],
  /** Everything reported with this tap. */
  stis: readonly string[],
  hooks: NotifyHooks,
  now: number = Date.now(),
): Promise<NotifyOutcome> {
  return serial(() => sendAlertsNow(targets, stis, hooks, now));
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

async function sendAlertsNow(
  targets: readonly Target[],
  stis: readonly string[],
  hooks: NotifyHooks,
  now: number,
): Promise<NotifyOutcome> {
  await dropStale(now);
  let expired = 0;
  const reachable: Target[] = [];
  for (const target of targets) {
    const card = (await getCard(target.card.etHash)) ?? target.card; // the pairing may have finished since the screen was built
    if (card.expiredAt !== undefined || card.inbox === undefined) {
      expired += 1;
    } else {
      reachable.push({ card, stis: target.stis });
    }
  }
  if (reachable.length === 0) {
    return { sent: 0, left: 0, pending: 0, waiting: 0, expired };
  }

  // What is saved from an earlier tap goes out by itself: only the rest needs a new alert.
  const saved = await listPendingSends();
  const fresh = reachable.flatMap(({ card, stis: about }) => {
    const rest = about.filter((sti) => !saved.some((x) => x.etHash === card.etHash && x.stis.includes(sti)));
    return rest.length === 0 ? [] : [{ card, stis: rest }];
  });
  let group = (await listPendingGroups()).find((g) => sameSet(g.stis, stis)) ?? null;
  if (group === null && fresh.length === 0) {
    return { sent: 0, left: 0, pending: reachable.length, waiting: 0, expired };
  }
  if (group === null || !group.counted) {
    // A campaign that was already counted is finishing, not starting: it is not checked again.
    const log = await loadSenderLog(now);
    const check = checkSend(log, now, reachable.length);
    if (!check.ok) {
      throw new SenderLimitError(check.reason, check.reason === "month" ? daysUntilMonthSlot(log, now) : 1);
    }
  }
  if (group === null) {
    group = { id: randomUuid(), stis: [...stis], createdAt: isoOf(now), counted: false, recorded: false };
    await savePendingGroup(group);
  }
  const sentOn = isoOf(now).slice(0, 10); // the date of the tap (UTC), not a clinical date; kept when sent later
  for (const { card, stis: about } of fresh) {
    // Only a partner who may scan much later needs the day, and only while prevention is possible.
    const day = utcDay(new Date(card.scannedAt).getTime());
    const by = card.pairing === "waiting" && about.some((sti) => preventionPossible(sti, endOfDay(day), now)) ? day : undefined;
    await savePendingSend({
      id: randomUuid(),
      groupId: group.id,
      etHash: card.etHash,
      createdAt: isoOf(now),
      stis: about,
      payload: encryptMessage(msgKey(cardToken(card)), about, sentOn, by),
    });
  }
  const items = (await listPendingSends()).filter((x) => x.groupId === group.id);
  const result = await deliver(group, items, hooks, now);
  return { sent: result.sent, left: result.left, pending: result.pending, waiting: result.waiting, expired };
}

/**
 * Sends the saved alerts that can go out now: those that failed earlier, with the bodies and
 * campaign ids they were saved with, and those whose partner has not scanned or has scanned since. Call when the app
 * opens, comes to the front, after each inbox check (which collects new partners), and every few
 * minutes while it is open. A campaign
 * that was never counted is held back while the sender limit is reached.
 */
export function retryPendingSends(hooks: NotifyHooks, now: number = Date.now()): Promise<RetryResult> {
  return serial(async () => {
    await dropStale(now);
    let sent = 0;
    let left = 0;
    let status: RetryResult["status"] = "ok";
    for (const group of await listPendingGroups()) {
      const items = (await listPendingSends()).filter((x) => x.groupId === group.id);
      if (items.length === 0) {
        await deletePendingGroup(group.id);
        continue;
      }
      if (!group.counted && !checkSend(await loadSenderLog(now), now, items.length).ok) {
        continue; // waits for the window to reopen, or ages out
      }
      const result = await deliver(group, items, hooks, now);
      sent += result.sent;
      left += result.left;
      if (result.status !== "ok") {
        status = result.status;
        break;
      }
    }
    return { status, sent, left, pending: (await listPendingSends()).length };
  });
}

/**
 * Sends the group's alerts one by one: to the partner's inbox, or, while the partner has not
 * scanned, to the card itself. An alert whose partner has just finished pairing gets the address
 * saved first, so every later try replays the same body. Stops at the first answer that says "try
 * later". The payload never changes, so an alert that arrives both ways is shown once.
 */
async function deliver(
  group: PendingGroup,
  items: readonly PendingSend[],
  hooks: NotifyHooks,
  now: number,
  /** Second round for alerts whose partner turned out to have scanned. */
  again = false,
): Promise<{ sent: number; left: number; pending: number; waiting: number; status: RetryResult["status"] }> {
  // Addresses first: an alert whose partner has finished pairing gets it saved, sent now or not.
  const ready: PendingSend[] = [];
  const unscanned: { item: PendingSend; card: CardRecord }[] = [];
  for (const saved of items) {
    if (saved.deviceId !== undefined && saved.inboxId !== undefined) {
      ready.push(saved);
      continue;
    }
    const card = await getCard(saved.etHash);
    if (card === null || card.expiredAt !== undefined) {
      await removePendingSend(saved.id); // the contact was removed or its connection expired
    } else if (card.pairing === "done" && card.partner !== undefined) {
      const item = { ...saved, deviceId: card.partner.deviceIdHex, inboxId: card.partner.inboxIdHex };
      await savePendingSend(item);
      ready.push(item);
    } else if (card.pairing === "waiting" && !card.joinPending) {
      unscanned.push({ item: saved, card });
    }
  }
  let sent = 0;
  let leftWithCard = 0;
  let status: RetryResult["status"] = "ok";
  for (const saved of ready) {
    let item = saved;
    if (item.firstTriedAt === undefined) {
      item = { ...item, firstTriedAt: isoOf(now) };
      await savePendingSend(item);
    }
    try {
      await v3Notify(item.id, { device_id: item.deviceId!, inbox_id: item.inboxId!, payload: item.payload });
    } catch (error) {
      const code = error instanceof V3Error ? error.code : "storage";
      if (code === "campaign_already_used") {
        // An earlier try of this very alert went through: it counts as sent.
      } else if (code === "invalid" || code === "too_large") {
        devLog(`[notify] refused as malformed: ${code}`);
        await removePendingSend(item.id); // the same body can never succeed
        continue;
      } else {
        devLog(`[notify] not sent: ${code}`);
        status = code === "network" ? "offline" : "unavailable";
        break;
      }
    }
    await markDelivered(group, item, hooks, now);
    sent += 1;
  }
  const scanned: PendingSend[] = [];
  for (const { item, card } of status === "ok" ? unscanned : []) {
    try {
      if ((await v3LeaveAlert(await proofFor(cardToken(card)), item.payload)) === "scanned") {
        scanned.push(item);
        continue;
      }
    } catch (error) {
      const code = error instanceof V3Error ? error.code : "storage";
      devLog(`[notify] not left with the card: ${code}`);
      if (code === "network" || code === "busy") {
        status = code === "network" ? "offline" : "unavailable";
        break;
      }
      if (code === "invalid" || code === "too_large") {
        await removePendingSend(item.id); // the same body can never succeed
      }
      continue; // an expired card is found by collecting; anything else is tried again later
    }
    await markDelivered(group, item, hooks, now);
    leftWithCard += 1;
  }
  if (scanned.length > 0 && !again && status === "ok") {
    // The partner scanned since the last check: collect their address and send straight away.
    await collectNow(now);
    const more = await deliver(group, scanned, hooks, now, true);
    sent += more.sent;
    status = more.status;
  }
  const rest = (await listPendingSends()).filter((x) => x.groupId === group.id);
  if (rest.length === 0) {
    await deletePendingGroup(group.id);
  }
  // Not delivered because the server could not be reached now: "saved", whichever way it was to go.
  const waiting = status === "ok" ? rest.filter((x) => x.deviceId === undefined).length : 0;
  return { sent, left: leftWithCard, pending: rest.length - waiting, waiting, status };
}

/** Local bookkeeping after the server accepted one alert. Server first, then the phone. */
async function markDelivered(group: PendingGroup, item: PendingSend, hooks: NotifyHooks, now: number): Promise<void> {
  const card = await getCard(item.etHash);
  if (card) {
    await updateCard(card.etHash, {
      notifiedAt: isoOf(now),
      notifiedStis: [...new Set([...card.notifiedStis, ...item.stis])],
      lastPushed: null,
    });
  }
  await removePendingSend(item.id);
  if (!group.counted) {
    // The campaign counts once, when its first alert was accepted. Retries never count again.
    await recordSentCampaign(now);
    group.counted = true;
    await savePendingGroup(group);
  }
  if (!group.recorded) {
    await hooks.afterFirstDelivery(group.stis);
    group.recorded = true;
    await savePendingGroup(group);
  }
}

// ---- Delete my data (CRYPTO.md §5.4, Chunk 7) ----

/** The server takes at most this many inboxes in one `DELETE /v3/inboxes`. */
export const ERASE_INBOX_BATCH = 100;

/**
 * "Delete my data": erases this phone's rows on the server, then everything on the phone except
 * the sender log (`clearLocalData`). Server order, as the backend asks:
 *
 * 1. `POST /v3/cards/withdraw` for every card whose connection has not expired, one per request.
 *    This takes back our box and pickup hash; `403 unknown_card` means the row is already gone.
 * 2. `DELETE /v3/inboxes` for every inbox the phone holds, at most 100 per request. A wrong or
 *    unknown entry counts 0 and is no error.
 * 3. `DELETE /v3/devices` last, with `inboxes: []`. `403 device_mismatch` means already gone.
 *
 * Every step is safe to repeat, so a run that was cut off is simply run again from the start
 * (the caller keeps a marker for that). Any other failure throws before the phone is touched.
 * Runs in the matching queue, so no scan, inbox check or send runs in between.
 */
export function eraseAllData(): Promise<void> {
  return serial(async () => {
    const cards = await listCards();
    for (const card of cards) {
      if (card.inbox === undefined || card.expiredAt !== undefined) {
        continue;
      }
      try {
        await v3WithdrawCard(await proofFor(cardToken(card)));
      } catch (error) {
        if (!(error instanceof V3Error && error.code === "unknown_card")) {
          devLog(`[erase] withdraw failed: ${error instanceof V3Error ? error.code : "storage"}`);
          throw error;
        }
      }
    }
    const inboxes = cards.flatMap((c) => (c.inbox ? [{ inbox_id: c.inbox.inboxIdHex, inbox_secret: c.inbox.inboxSecretHex }] : []));
    for (let i = 0; i < inboxes.length; i += ERASE_INBOX_BATCH) {
      try {
        await v3DeleteInboxes(inboxes.slice(i, i + ERASE_INBOX_BATCH));
      } catch (error) {
        devLog(`[erase] inboxes failed: ${error instanceof V3Error ? error.code : "storage"}`);
        throw error;
      }
    }
    const device = await loadMatchDevice();
    if (device !== null) {
      try {
        await v3DeleteDevice({ device_id: device.deviceIdHex, device_credential: device.credentialHex }, []);
      } catch (error) {
        if (!(error instanceof V3Error && error.code === "device_mismatch")) {
          devLog(`[erase] device failed: ${error instanceof V3Error ? error.code : "storage"}`);
          throw error;
        }
      }
    }
    await clearLocalData();
  });
}

