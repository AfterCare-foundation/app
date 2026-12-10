// When a received alert needs no action. Plain TypeScript so the tests can run it.

import { UNSPECIFIED_STI } from "./sti";

/**
 * The alert is about an infection the user has already told their contacts about (they tested
 * positive for it), and the contact it came through was made before that: the card was scanned
 * earlier than the notification was sent. Testing again would tell them nothing new.
 * An unknown infection type names nothing to compare, so it never counts. A contact scanned after the
 * notification is a new exposure and is handled as usual.
 */
export function contactBeforePositive(
  sti: string | null,
  scannedAt: string | null,
  sent: readonly { sti: string; sentAt: string }[],
): boolean {
  if (!sti || sti === UNSPECIFIED_STI || !scannedAt) {
    return false;
  }
  const scanned = new Date(scannedAt).getTime();
  return sent.some((r) => r.sti === sti && scanned < new Date(r.sentAt).getTime());
}

/** Anti-spam: at most this many messages from one card are shown within a rolling window. */
export const MAX_MESSAGES_PER_CARD = 3;
export const MESSAGE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * True when `etHash` already has MAX_MESSAGES_PER_CARD messages shown in the last 24 hours.
 * Counts distinct messages (alerts of one message share `enc`), not alerts, and never the
 * retest alerts the phone raises itself. Dropped messages are not counted, so the window
 * reopens by itself as the shown ones age out.
 */
export function cardOverLimit(
  alerts: readonly { etHash: string | null; enc: string; receivedAt: string; retestOf?: string }[],
  etHash: string,
  now: number,
): boolean {
  const recent = new Set<string>();
  for (const a of alerts) {
    if (a.etHash === etHash && !a.retestOf && now - new Date(a.receivedAt).getTime() < MESSAGE_WINDOW_MS) {
      recent.add(a.enc);
    }
  }
  return recent.size >= MAX_MESSAGES_PER_CARD;
}
