// v2.1 routing keys and seals. Source of truth: backend/docs/CRYPTO.md §4.
// Functions without "ForTesting" draw their own nonce (and message id); app code must call
// those. The ForTesting variants exist for fixed vectors only.

import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

import {
  AlertPayload,
  MESSAGE_ID_BYTES,
  NONCE_BYTES,
  Platform,
  TOKEN_BYTES,
  decryptAlertWithKey,
  encryptAlertWithKey,
  openSealedWithKey,
  padPlaintext,
  sealPaddedWithKey,
} from "./contract";
import { base64ToBytes, utf8Decode, utf8Encode } from "./encoding";
import { randomMessageId, randomNonce } from "./random";

export const KEY_BYTES = 32;

const INFO_ROUTE = utf8Encode("aftercare/v2/route");
const INFO_KEYBOX = utf8Encode("aftercare/v2/keybox");
const INFO_OWN_SEAL = utf8Encode("aftercare/v2/own-seal");
const INFO_MSG = utf8Encode("aftercare/v2/msg");
const INFO_SLOT = utf8Encode("aftercare/v2/slot");

export type SealInput = { p: Platform; t: string; l: "en" | "de" };

function assertLength(bytes: Uint8Array, expected: number, what: string): void {
  if (bytes.length !== expected) {
    throw new Error(`${what} must be ${expected} bytes, got ${bytes.length}`);
  }
}

// Salt absent: noble fills undefined with 32 zero bytes, which is RFC 5869's "not provided".
function fromToken(token: Uint8Array, info: Uint8Array): Uint8Array {
  assertLength(token, TOKEN_BYTES, "TOKEN");
  return hkdf(sha256, token, undefined, info, KEY_BYTES);
}

/** `route_id` as 32 raw bytes. Hex-encode for the API; pass the raw bytes to `slotSecret`. */
export function routeId(token: Uint8Array): Uint8Array {
  return fromToken(token, INFO_ROUTE);
}

/** Key that locks the key box handed to the partner. Derived from the card, so both phones can rebuild it. */
export function boxKey(token: Uint8Array): Uint8Array {
  return fromToken(token, INFO_KEYBOX);
}

export function msgKey(token: Uint8Array): Uint8Array {
  return fromToken(token, INFO_MSG);
}

/** Per-card slot secret. The salt is the 32 raw route_id bytes, never their hex text. */
export function slotSecret(installSecret: Uint8Array, routeIdBytes: Uint8Array): Uint8Array {
  assertLength(installSecret, KEY_BYTES, "install secret");
  assertLength(routeIdBytes, KEY_BYTES, "route_id");
  return hkdf(sha256, installSecret, routeIdBytes, INFO_SLOT, KEY_BYTES);
}

/**
 * This phone's own seal key for one card. Fixed per card and derived, never random, so a
 * re-share of the key box always carries the same key.
 */
export function ownSealKey(installSecret: Uint8Array, routeIdBytes: Uint8Array): Uint8Array {
  assertLength(installSecret, KEY_BYTES, "install secret");
  assertLength(routeIdBytes, KEY_BYTES, "route_id");
  return hkdf(sha256, installSecret, routeIdBytes, INFO_OWN_SEAL, KEY_BYTES);
}

export function sealPushWithNonceForTesting(ownKey: Uint8Array, input: SealInput, nonce: Uint8Array): string {
  assertLength(ownKey, KEY_BYTES, "own_seal_key");
  if (input.p !== "ios" && input.p !== "android") {
    throw new Error("p must be ios or android");
  }
  if (input.l !== "en" && input.l !== "de") {
    throw new Error("l must be en or de");
  }
  if (typeof input.t !== "string" || input.t.length === 0) {
    throw new Error("t must be a non-empty string");
  }
  const json = JSON.stringify({ p: input.p, t: input.t, l: input.l });
  return sealPaddedWithKey(ownKey, padPlaintext(json, "sealed push"), nonce);
}

/** `sealed_push`: 380 Base64 characters, a fresh nonce every call. Throws when too long. */
export function sealPush(ownKey: Uint8Array, input: SealInput): string {
  return sealPushWithNonceForTesting(ownKey, input, randomNonce());
}

export function makeKeyBoxWithNonceForTesting(
  boxKeyBytes: Uint8Array,
  ownKey: Uint8Array,
  nonce: Uint8Array,
): string {
  assertLength(boxKeyBytes, KEY_BYTES, "box_key");
  assertLength(ownKey, KEY_BYTES, "own_seal_key");
  const json = JSON.stringify({ k: bytesToHex(ownKey) });
  return sealPaddedWithKey(boxKeyBytes, padPlaintext(json, "key box"), nonce);
}

/** `key_box`: 380 Base64 characters holding this phone's own seal key, a fresh nonce every call. */
export function makeKeyBox(boxKeyBytes: Uint8Array, ownKey: Uint8Array): string {
  return makeKeyBoxWithNonceForTesting(boxKeyBytes, ownKey, randomNonce());
}

const KEY_BOX_PATTERN = /^[A-Za-z0-9+/]{379}=$/;
const KEY_HEX_PATTERN = /^[0-9a-f]{64}$/;

/** Opens a partner's key box and returns their 32-byte seal key. Strict: any deviation throws. */
export function openKeyBox(boxKeyBytes: Uint8Array, box: string): Uint8Array {
  assertLength(boxKeyBytes, KEY_BYTES, "box_key");
  const bad = () => new Error("Unexpected key box");
  if (!KEY_BOX_PATTERN.test(box)) {
    throw bad();
  }
  const plain = openSealedWithKey(boxKeyBytes, base64ToBytes(box));
  const end = plain.indexOf(0);
  if (end <= 0 || !plain.subarray(end).every((b) => b === 0)) {
    throw bad();
  }
  const text = utf8Decode(plain.subarray(0, end));
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw bad();
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw bad();
  }
  const k = (parsed as Record<string, unknown>).k;
  if (typeof k !== "string" || !KEY_HEX_PATTERN.test(k) || JSON.stringify({ k }) !== text) {
    throw bad();
  }
  return hexToBytes(k);
}

export function encryptMessageWithNonceForTesting(
  key: Uint8Array,
  sti: readonly string[],
  date: string,
  messageId: Uint8Array,
  nonce: Uint8Array,
): string {
  assertLength(key, KEY_BYTES, "msg_key");
  assertLength(messageId, MESSAGE_ID_BYTES, "message id");
  assertLength(nonce, NONCE_BYTES, "nonce");
  return encryptAlertWithKey(key, sti, date, messageId, nonce);
}

/** A v2 message for one card, with a fresh message id and nonce. */
export function encryptMessage(key: Uint8Array, sti: readonly string[], date: string): string {
  return encryptMessageWithNonceForTesting(key, sti, date, randomMessageId(), randomNonce());
}

export function decryptMessage(key: Uint8Array, enc: string): AlertPayload {
  assertLength(key, KEY_BYTES, "msg_key");
  const payload = decryptAlertWithKey(key, enc);
  if (payload.v !== 2) {
    throw new Error("Unexpected alert payload");
  }
  return payload;
}
