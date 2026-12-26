// Timing rules of the scanner. It feels like taking a picture, but none is taken: iOS keeps
// reporting the codes it sees in the live picture, and a tap on Scan uses the one in view. Plain
// TypeScript so it can be tested in Node.

/** The camera reports a code it still sees about every half second, so this long counts as "in view". */
export const IN_VIEW_MS = 900;
/** After a tap with no code in view, keep looking this long before asking to try again. */
export const LOOK_MS = 1_500;
/** The camera switches itself off when nothing happens for this long. */
export const CAMERA_IDLE_MS = 60_000;

export interface SeenCode {
  data: string;
  at: number;
}

/** The code the camera sees right now, or null. */
export function codeInView(seen: SeenCode | null, now: number): string | null {
  if (seen === null || now < seen.at || now - seen.at > IN_VIEW_MS) {
    return null;
  }
  return seen.data;
}
