// When the scanner's camera is on. It is never on by itself: it runs while a finger holds the
// button, or for SCAN_TAP_MS after a short tap (for people who cannot hold a button). Plain
// TypeScript so it can be tested in Node.

/** Shorter than this is a tap, not a hold. */
export const TAP_MS = 300;
/** How long the camera stays on after a tap. */
export const SCAN_TAP_MS = 15_000;

/** `held` = a finger is on the button, `timed` = after a tap, until the time is up or the next tap. */
export type ScanState = { camera: "off" } | { camera: "held"; since: number } | { camera: "timed" };

export const SCAN_OFF: ScanState = { camera: "off" };

export function pressIn(state: ScanState, now: number): ScanState {
  return state.camera === "timed" ? SCAN_OFF : { camera: "held", since: now };
}

export function pressOut(state: ScanState, now: number): ScanState {
  if (state.camera !== "held") {
    return state; // already stopped: a code was found, or this press was the tap that stopped it
  }
  const heldMs = now - state.since;
  return heldMs >= 0 && heldMs < TAP_MS ? { camera: "timed" } : SCAN_OFF;
}

/** The screen reader's activate: there is no holding, so it switches the timed scan. */
export function toggle(state: ScanState): ScanState {
  return state.camera === "off" ? { camera: "timed" } : SCAN_OFF;
}
