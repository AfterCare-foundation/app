// v2.1 routing flows: the one-time cutover from v1, joining a card, and the inbox. Everything
// here runs through one queue (`serial`), so no read-then-write on the usage flags, the cards or
// the cutover marker can interleave. Imports only modules plain Node can load, so the tests run
// the real code against an in-memory store.
//
// Never log tokens, keys, slot secrets, route ids, key boxes or message text. Dev logs carry a
// step name, a status, a code or a count, nothing else.

import { bytesToHex } from "@noble/hashes/utils.js";
import {
  ApiError,
  V2Error,
  confirmInbox,
  deleteDevice,
  fetchInbox,
  v2ConfirmInbox,
  v2ConfirmKeys,
  v2Inbox,
  v2Join,
  type InboxMessage,
  type V2Card,
  type V2InboxResponse,
} from "./api/client";
import { decryptAlertWithKey, encryptionKey, parseConnectInput } from "./crypto/contract";
import type { AlertPayload, Platform } from "./crypto/contract";
import { boxKey, decryptMessage, makeKeyBox, msgKey, openKeyBox, ownSealKey, routeId, sealPush, slotSecret } from "./crypto/v2";
import {
  INBOX_PAGE,
  MAX_ROUNDS,
  genericAlert,
  saveMessages,
  type InboxPull,
  type InboxStatus,
  type KeyedCard,
  type PullStats,
} from "./incoming";
import {
  cardToken,
  deleteV1Cards,
  listAlerts,
  listCards,
  listSent,
  listTests,
  loadCutover,
  loadOrCreateInstallSecret,
  loadStoredDevice,
  loadUsageFlags,
  saveAlert,
  saveCard,
  saveCutover,
  savePartnerKey,
  saveUsageFlags,
  updateCard,
  type AlertRecord,
  type CardRecord,
} from "./storage/secureStore";

export type { InboxPull, InboxStatus, PullStats, KeyedCard };
export { INBOX_PAGE, MAX_ROUNDS, genericAlert, saveMessages };

/** Thrown by a scan while the cutover from v1 is not finished (offline at the first launch). */
export class CutoverPendingError extends Error {
  constructor() {
    super("cutover pending");
    this.name = "CutoverPendingError";
  }
}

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

// ---- Saving alerts (shared by the cutover's last v1 pull and the v2 inbox) ----

// ---- Cutover from v1 (Chunk 3) ----

export type CutoverResult = "done" | "pending" | "finished-now";

const GONE = (error: unknown): boolean => error instanceof ApiError && (error.status === 403 || error.status === 404);

/** The last v1 inbox pull: saves what a stored card opens, then lets the v1 server delete it. */
async function pullV1Inbox(device: { pushIdHash: string; credentialHex: string }): Promise<void> {
  const request = { push_id_hash: device.pushIdHash, device_credential: device.credentialHex };
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const { notifications } = await fetchInbox(request);
    if (notifications.length === 0) {
      return;
    }
    const keyed = (await listCards()).map((card) => {
      const key = encryptionKey(cardToken(card));
      return { card, open: (enc: string) => decryptAlertWithKey(key, enc) };
    });
    const { confirmIds } = await saveMessages(notifications, keyed);
    if (confirmIds.length > 0) {
      await confirmInbox({ ...request, ids: confirmIds });
    }
    if (notifications.length < INBOX_PAGE || confirmIds.length === 0) {
      return;
    }
  }
}

/**
 * Moves this phone off v1, once. The marker names the step still to run: `pull` (save the last v1
 * alerts), `delete` (the v1 server forgets this phone), `local` (v1 cards and identity go), then
 * `done`. A resume starts at the marker, so finished steps are not repeated. Server before phone:
 * an offline phone keeps what it needs to try again. Not queued; code already inside the queue
 * calls this directly.
 */
export async function runCutoverNow(): Promise<CutoverResult> {
  let state = await loadCutover();
  if (state?.step === "done") {
    return "done";
  }
  if (!state) {
    const device = await loadStoredDevice();
    const hasV1 = Boolean(device?.subscribedAt) || (await listCards()).length > 0;
    if (!hasV1) {
      await saveCutover({ step: "done", notice: false });
      return "done";
    }
    // An update is not a new install (plan Q2): the first v2 join must not say `new_install`.
    await saveUsageFlags({ ...(await loadUsageFlags()), newInstall: "never" });
    state = { step: "pull", notice: false };
    await saveCutover(state);
  }
  let step = state.step;
  try {
    if (step === "pull") {
      const device = await loadStoredDevice();
      if (device?.subscribedAt) {
        try {
          await pullV1Inbox(device);
        } catch (error) {
          if (!GONE(error)) {
            throw error;
          }
        }
      }
      step = "delete";
      await saveCutover({ step, notice: false });
    }
    if (step === "delete") {
      const device = await loadStoredDevice();
      if (device) {
        try {
          await deleteDevice({ push_id_hash: device.pushIdHash, device_credential: device.credentialHex });
        } catch (error) {
          if (!GONE(error)) {
            throw error;
          }
        }
      }
      step = "local";
      await saveCutover({ step, notice: false });
    }
    if (step === "local") {
      await deleteV1Cards();
      await saveCutover({ step: "done", notice: true });
      return "finished-now";
    }
  } catch (error) {
    devLog(`[cutover] ${step} failed: ${error instanceof ApiError ? error.status : "storage"}`);
    return "pending";
  }
  return "done";
}

/** Runs the cutover if it is not finished. Safe to call at every launch. */
export function runCutover(): Promise<CutoverResult> {
  return serial(runCutoverNow);
}

/** True once after the cutover finished: the "scan your cards again" notice is owed. */
export function takeCutoverNotice(): Promise<boolean> {
  return serial(async () => {
    const state = await loadCutover();
    if (state?.step !== "done" || !state.notice) {
      return false;
    }
    await saveCutover({ step: "done", notice: false });
    return true;
  });
}

// ---- Scan: join a card on v2 (Chunk 4) ----

/**
 * Joins a scanned or pasted card: derives this phone's keys for it, seals the push address with
 * the phone's own seal key, hands that key to the partner in a key box, and stores the card only
 * after the server said 200. Any error leaves nothing stored. A re-scan of a card already held is
 * a normal 200 and revives a card marked expired.
 */
export function joinCard(
  scanned: string,
  push: { pushToken: string; platform: Platform; lang: "en" | "de" },
): Promise<CardRecord> {
  return serial(async () => {
    if ((await runCutoverNow()) === "pending") {
      throw new CutoverPendingError();
    }
    const token = parseConnectInput(scanned);
    const secret = await loadOrCreateInstallSecret();
    const rid = routeId(token);
    const own = ownSealKey(secret, rid);
    const sealedPush = sealPush(own, { p: push.platform, t: push.pushToken, l: push.lang });
    const keyBox = makeKeyBox(boxKey(token), own);
    const flags = await loadUsageFlags();
    const newInstall = flags.newInstall === "due";
    await v2Join(
      {
        route_id: bytesToHex(rid),
        slot_secret: bytesToHex(slotSecret(secret, rid)),
        sealed_push: sealedPush,
        key_box: keyBox,
      },
      { newInstall },
    );
    // Only now, after the server accepted the join.
    if (newInstall) {
      await saveUsageFlags({ ...(await loadUsageFlags()), newInstall: "sent" });
    }
    const card = await saveCard(token);
    if (card.expiredAt !== undefined) {
      return (await updateCard(card.etHash, { expiredAt: undefined })) ?? card;
    }
    return card;
  });
}

// ---- Inbox on v2 (Chunk 5) ----

const GROUP_SIZE = 100;

interface Prepared {
  card: CardRecord;
  ref: V2Card;
  msg: Uint8Array;
  box: Uint8Array;
}

/**
 * Fetches the mailbox for all stored, unexpired cards and saves what opens. Order that matters:
 * a partner key is stored before its `/v2/keys/confirm` (the server deletes the box on confirm),
 * and alerts are saved before `/v2/inbox/confirm`. Runs after the cutover, one pull at a time.
 */
export function pullInboxV2(now: number = Date.now()): Promise<InboxPull> {
  return serial(() => pullNow(now));
}

async function pullNow(now: number): Promise<InboxPull> {
  const received: AlertRecord[] = [];
  const stats: PullStats = {
    at: new Date(now).toISOString(),
    fetched: 0,
    unreadable: 0,
    saved: 0,
    confirmed: 0,
    keysStored: 0,
    keysUnreadable: 0,
  };
  let cutoverFinished = false;
  const done = (status: InboxStatus): InboxPull => ({ status, received, stats, cutoverFinished });
  try {
    const cutover = await runCutoverNow();
    if (cutover === "pending") {
      // v1-only cards on the v2 server would answer 403 and all be marked expired.
      return done("offline");
    }
    cutoverFinished = cutover === "finished-now";

    const cards = (await listCards()).filter((card) => card.expiredAt === undefined);
    if (cards.length === 0) {
      return done("ok");
    }
    const secret = await loadOrCreateInstallSecret();
    const prepared: Prepared[] = cards.map((card) => {
      const token = cardToken(card);
      const rid = routeId(token);
      return {
        card,
        ref: { route_id: bytesToHex(rid), slot_secret: bytesToHex(slotSecret(secret, rid)) },
        msg: msgKey(token),
        box: boxKey(token),
      };
    });

    const flags = await loadUsageFlags();
    const day = new Date(now).toISOString().slice(0, 10);
    const month = day.slice(0, 7);
    const due = { firstOpenToday: flags.day !== day, firstOpenThisMonth: flags.month !== month };

    for (let start = 0; start < prepared.length; start += GROUP_SIZE) {
      const group = prepared.slice(start, start + GROUP_SIZE);
      // The flags go on the first request of the pull only.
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
      await pullGroup(group, sendFlags, now, received, stats, markSent);
    }
    return done("ok");
  } catch (error) {
    const code = error instanceof V2Error ? error.code : "storage";
    devLog(`[inbox] pull failed: ${code}`);
    return done(error instanceof V2Error && error.code === "network" ? "offline" : "unavailable");
  }
}

const refs = (group: readonly Prepared[]): V2Card[] => group.map((p) => p.ref);
const isUnknownCard = (error: unknown): boolean => error instanceof V2Error && error.code === "unknown_card";

async function pullGroup(
  group: readonly Prepared[],
  flags: { firstOpenToday: boolean; firstOpenThisMonth: boolean } | undefined,
  now: number,
  received: AlertRecord[],
  stats: PullStats,
  onFlagsAccepted: () => Promise<void>,
): Promise<void> {
  let alive = group;
  let first: V2InboxResponse;
  try {
    first = await v2Inbox(refs(alive), flags);
    await onFlagsAccepted();
  } catch (error) {
    if (!isUnknownCard(error)) {
      throw error;
    }
    // One or more cards are not proven. Probe each alone (a read, it changes nothing) to find them.
    const dead: Prepared[] = [];
    for (const p of group) {
      try {
        await v2Inbox([p.ref]);
      } catch (probe) {
        if (!isUnknownCard(probe)) {
          throw probe; // offline or a server fault: mark nothing
        }
        dead.push(p);
      }
    }
    if (dead.length === 0) {
      throw error;
    }
    for (const p of dead) {
      await updateCard(p.card.etHash, { expiredAt: new Date(now).toISOString() });
    }
    devLog(`[inbox] expired cards: ${dead.length}`);
    alive = group.filter((p) => !dead.includes(p));
    if (alive.length === 0) {
      return;
    }
    first = await v2Inbox(refs(alive), flags);
    await onFlagsAccepted();
  }

  await handleCards(alive, first, stats);

  let page = first;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    if (round > 0) {
      page = await v2Inbox(refs(alive));
    }
    const { notifications } = page;
    if (notifications.length === 0) {
      return;
    }
    const keyed: KeyedCard[] = alive.map((p) => ({ card: p.card, open: (enc: string) => decryptMessage(p.msg, enc) }));
    const { saved, confirmIds } = await saveMessages(notifications, keyed, now);
    received.push(...saved);
    stats.fetched += notifications.length;
    stats.saved += saved.length;
    stats.unreadable += notifications.length - confirmIds.length;
    if (confirmIds.length > 0) {
      await v2ConfirmInbox(refs(alive), confirmIds);
      stats.confirmed += confirmIds.length;
    }
    // A full page means there may be more. If nothing could be confirmed, asking again returns the same page.
    if (notifications.length < INBOX_PAGE || confirmIds.length === 0) {
      return;
    }
  }
}

/** Per card of a response: remember `connected`, and take a partner key box (store first, then confirm). */
async function handleCards(group: readonly Prepared[], response: V2InboxResponse, stats: PullStats): Promise<void> {
  const byRoute = new Map(group.map((p) => [p.ref.route_id, p]));
  for (const entry of response.cards) {
    const p = byRoute.get(entry.route_id);
    if (!p) {
      continue; // a card this phone does not hold
    }
    if (p.card.connected !== entry.connected) {
      await updateCard(p.card.etHash, { connected: entry.connected });
    }
    if (typeof entry.partner_key_box !== "string") {
      continue;
    }
    let key: Uint8Array;
    try {
      key = openKeyBox(p.box, entry.partner_key_box);
    } catch {
      // Not stored and not confirmed: the server keeps the box.
      stats.keysUnreadable += 1;
      devLog("[inbox] key box did not open");
      continue;
    }
    try {
      await savePartnerKey(p.card.etHash, key);
    } catch {
      devLog("[inbox] partner key not stored");
      continue; // no confirm: the box comes back at the next pull
    }
    stats.keysStored += 1;
    try {
      // One card per request (CRYPTO.md §4.4).
      await v2ConfirmKeys([p.ref]);
    } catch (error) {
      devLog(`[inbox] key confirm failed: ${error instanceof V2Error ? error.code : "storage"}`);
    }
  }
}

