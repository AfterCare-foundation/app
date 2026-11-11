// v2.1 routing flows: the one-time cutover from v1, joining a card, and the inbox. Everything
// here runs through one queue (`serial`), so no read-then-write on the usage flags, the cards or
// the cutover marker can interleave. Imports only modules plain Node can load, so the tests run
// the real code against an in-memory store.
//
// Never log tokens, keys, slot secrets, route ids, key boxes or message text. Dev logs carry a
// step name, a status, a code or a count, nothing else.

import { bytesToHex } from "@noble/hashes/utils.js";
import { ApiError, confirmInbox, deleteDevice, fetchInbox, v2Join, type InboxMessage } from "./api/client";
import { contactBeforePositive } from "./alertRules";
import { decryptAlertWithKey, encryptionKey, parseConnectInput } from "./crypto/contract";
import type { AlertPayload, Platform } from "./crypto/contract";
import { boxKey, makeKeyBox, ownSealKey, routeId, sealPush, slotSecret } from "./crypto/v2";
import { t } from "./i18n";
import { coverage, testCheck } from "./testRules";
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
  saveUsageFlags,
  updateCard,
  type AlertRecord,
  type CardRecord,
} from "./storage/secureStore";

export type InboxStatus = "ok" | "unavailable" | "offline";

/** What the last mailbox fetch did, for the developer panel. No message contents. */
export interface PullStats {
  at: string;
  /** Messages the server returned. */
  fetched: number;
  /** Messages no stored card could open. They stay on the server. */
  unreadable: number;
  /** Messages saved as new alerts. */
  saved: number;
  /** Messages the server was told to delete. */
  confirmed: number;
}

export interface InboxPull {
  status: InboxStatus;
  received: AlertRecord[];
  stats: PullStats;
  /** This pull finished the cutover from v1: cards and identity on the phone changed, show the notice. */
  cutoverFinished: boolean;
}

export const genericAlert = () => t("You have a new message. Open the app to read it.");
export const INBOX_PAGE = 200;
export const MAX_ROUNDS = 10;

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

export interface KeyedCard {
  card: CardRecord;
  /** Opens a message for this card, or throws when it is not this card's. */
  open(enc: string): AlertPayload;
}

/**
 * Tries each card on each message. A message that is already saved (a confirm that failed
 * earlier) is confirmed again without saving twice. Several contacts reporting the same infection
 * (or one person reaching you through several cards) become one alert; different infections stay
 * separate. Dedupe is by the message id inside the plaintext plus the infection, then by `enc`.
 */
export async function saveMessages(
  messages: readonly InboxMessage[],
  keyed: readonly KeyedCard[],
): Promise<{ saved: AlertRecord[]; confirmIds: string[] }> {
  const known = await listAlerts();
  const sent = await listSent();
  const tests = await listTests();
  const saved: AlertRecord[] = [];
  const confirmIds: string[] = [];
  for (const message of messages) {
    let match: { card: CardRecord; payload: AlertPayload } | null = null;
    for (const { card, open } of keyed) {
      try {
        match = { card, payload: open(message.enc) };
        break;
      } catch {
        // Not this card.
      }
    }
    if (!match) {
      continue;
    }
    const { card, payload } = match;
    // One alert per infection in the message, so every rule that works per infection stays as it was.
    for (const sti of payload.sti) {
      const repeat = known.some(
        (a) =>
          (payload.id !== null && a.messageId === payload.id && a.sti === sti) ||
          (a.enc === message.enc && a.sti === sti) ||
          (a.sti === sti && !a.acknowledgedAt),
      );
      if (repeat) {
        continue;
      }
      const noAction = contactBeforePositive(sti, card.scannedAt, sent);
      // Judged once, on arrival, against the tests stored now.
      const found = coverage(sti, card.scannedAt, tests);
      const record = await saveAlert({
        alert: genericAlert(),
        enc: message.enc,
        ...(payload.id !== null ? { messageId: payload.id } : {}),
        etHash: card.etHash,
        sti,
        ...(noAction ? { noAction } : {}),
        ...(found.kind !== "none" ? { testCheck: testCheck(found, found.testedAt) } : {}),
      });
      saved.push(record);
      known.push(record);
    }
    confirmIds.push(message.id);
  }
  return { saved, confirmIds };
}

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

