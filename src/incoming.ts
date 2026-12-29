// What arrives in an inbox: decides what the v3 pull (matching.ts) saves and what it drops.
// Plain TypeScript with no network: it only decides what to save and what to drop.
//
// Never log keys, ciphertext, message ids or contents.

import { endOfDay } from "./advice";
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
import type { V3Message } from "./api/client";

export type InboxStatus = "ok" | "unavailable" | "offline";

/** What the last mailbox fetch did, for the developer panel. No message contents. */
export interface PullStats {
  at: string;
  /** Messages the server returned. */
  fetched: number;
  /** Messages no stored card could open. They are deleted from the server too, so junk cannot fill the page. */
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
  /** Scans whose answer was lost and that went through in this pull. Absent when there were none. */
  joined?: number;
}

export const genericAlert = () => t("You have a new message. Open the app to read it.");
export const INBOX_PAGE = 200;
export const MAX_ROUNDS = 10;

export interface KeyedCard {
  card: CardRecord;
  /** Opens a message for this card, or throws when it is not this card's. */
  open(enc: string): AlertPayload;
}

/** The earlier of the sender's day and this phone's own scan: the contact was before both. */
function contactBy(payload: AlertPayload, card: CardRecord): string | null {
  return payload.by === undefined
    ? null
    : new Date(Math.min(endOfDay(payload.by), new Date(card.scannedAt).getTime())).toISOString();
}

/**
 * Tries each card on each message. A message that is already saved (a confirm that failed
 * earlier) is confirmed again without saving twice. Several contacts reporting the same infection
 * (or one person reaching you through several cards) become one alert; different infections stay
 * separate. Dedupe is by the message id inside the plaintext plus the infection, then by `enc`.
 */
export async function saveMessages(
  messages: readonly V3Message[],
  keyed: readonly KeyedCard[],
  now: number = Date.now(),
  /** For an alert the phone held back: when it was due, instead of now. */
  receivedAt?: string,
  /** The alert came with a scan (see `contactBy` in secureStore.ts). */
  leftWithCard = false,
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
          (a.messageId === payload.id && a.sti === sti) ||
          (a.enc === message.enc && a.sti === sti) ||
          (a.sti === sti && !a.acknowledgedAt),
      );
      if (repeat) {
        continue;
      }
      const noAction = contactBeforePositive(sti, card.scannedAt, sent);
      // Compared once, on arrival, with the tests stored now. Only a test that covers the contact is
      // kept: "too early" would say that the contact was shortly before that test. The user hears that
      // a test does not count only after entering one on this alert (`judgeEntry`).
      const found = coverage(sti, card.scannedAt, tests);
      const record = await saveAlert({
        alert: genericAlert(),
        enc: message.enc,
        messageId: payload.id,
        etHash: card.etHash,
        sti,
        ...(leftWithCard || payload.by !== undefined ? { contactBy: contactBy(payload, card) } : {}),
        ...(noAction ? { noAction } : {}),
        ...(found.kind === "positive" || found.kind === "negative" ? { testCheck: testCheck(found, found.testedAt) } : {}),
      }, receivedAt);
      saved.push(record);
      known.push(record);
    }
    confirmIds.push(message.id);
  }
  return { saved, confirmIds };
}

