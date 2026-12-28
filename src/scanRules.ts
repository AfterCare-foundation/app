// What the scanner does with a code in the picture. Plain TypeScript so it can be tested in Node.

import { parseConnectInput } from "./crypto/contract";

/** The camera switches itself off when nothing is scanned for this long. */
export const CAMERA_IDLE_MS = 60_000;
/** A hint about a code we do not take stays this long after the code was last in view. */
export const HINT_MS = 2_000;

/** Why a code is not taken: `settled` codes were added or refused on this visit already. */
export type Settled = "added" | "in_use";
export type Seen = "take" | "not_ours" | Settled;

/** Card codes and the codes of the app itself are ours; a menu, a ticket or a Wi-Fi code is not. */
export function isAfterCareCode(raw: string): boolean {
  try {
    parseConnectInput(raw);
    return true;
  } catch {
    return false;
  }
}

/**
 * The camera reports a code again and again while it is in view. Only a new AfterCare code is
 * taken, so "Scan another" does not take the card that still lies there, and nothing else in the
 * room stops the camera or is sent anywhere.
 */
export function judge(raw: string, settled: ReadonlyMap<string, Settled>): Seen {
  const code = raw.trim();
  return settled.get(code) ?? (isAfterCareCode(code) ? "take" : "not_ours");
}

/**
 * The code in a link that opened the app, or null when the link is not a card's. The phone's own
 * camera opens such a link after a card was scanned with it (`associatedDomains` in app.json). The
 * code sits behind the "#", which a browser never sends to the website.
 */
export function codeInLink(url: string | null): string | null {
  const ours = /^(https:\/\/(www\.)?after-care\.eu\/connect\/?|aftercare:\/\/connect\/?)#et=/i;
  return url !== null && ours.test(url) && isAfterCareCode(url) ? url : null;
}
