// v3 matching flows. Everything here runs through one queue (`serial`), so no read-then-write on
// the device record, the cards or (later) the inboxes can interleave. Imports only modules plain
// Node can load, so the tests run the real code against an in-memory store.
//
// Never log tokens, keys, ids, secrets, boxes or message text. Dev logs carry a step name, a
// status or a code, nothing else.

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

import { V3Error, v3RegisterDevice } from "./api/client";
import type { Platform } from "./crypto/contract";
import { loadOrCreateMatchDevice, replaceMatchDevice, saveMatchDevice, type MatchDevice } from "./storage/secureStore";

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
