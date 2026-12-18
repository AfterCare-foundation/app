// What arrives in an inbox, shared by the v3 pull (matching.ts) and the old v2 code (routing.ts).
// Plain TypeScript with no network: it only decides what to save and what to drop.
//
// Never log keys, ciphertext, message ids or contents.

import { cardOverLimit, contactBeforePositive } from "./alertRules";
import type { AlertPayload } from "./crypto/contract";
import { t } from "./i18n";
import { coverage, testCheck } from "./testRules";
import {
  listAlerts,
  listSent,
  listTests,
  saveAlert,
  type AlertRecord,
  type CardRecord,
} from "./storage/secureStore";
import type { InboxMessage } from "./api/client";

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
  /** Partner keys stored from key boxes. */
  keysStored: number;
  /** Key boxes that did not open. Not stored, not confirmed. */
  keysUnreadable: number;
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
  now: number = Date.now(),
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
    // Anti-spam: a card that already showed its share in the last 24 hours is dropped. The message is
    // still confirmed (below), so the server deletes it and it does not come back.
    if (cardOverLimit(known, card.etHash, now)) {
      confirmIds.push(message.id);
      continue;
    }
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

