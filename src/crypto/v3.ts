// v3 matching keys, boxes and messages. Source of truth: backend/docs/CRYPTO.md §2 and §5.
// Functions without "ForTesting" draw their own nonce (and message id); app code must call
// those. The ForTesting variants exist for fixed vectors only.
//
// Never log a key, a box, a device id, an inbox id or a secret.

import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

import {
  AlertPayload,
  MESSAGE_ID_BYTES,
  NONCE_BYTES,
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

const INFO_ROUTE = utf8Encode("aftercare/v3/route");
const INFO_MATCH = utf8Encode("aftercare/v3/match");
const INFO_MSG = utf8Encode("aftercare/v3/msg");
const INFO_PICKUP = utf8Encode("aftercare/v3/pickup");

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

/** `route_id` as 32 raw bytes. Hex-encode for the API; pass the raw bytes to `pickupSecret`. */
export function routeId(token: Uint8Array): Uint8Array {
  return fromToken(token, INFO_ROUTE);
}

/** Locks the boxes. Derived from the card, so both phones can rebuild it. Never leaves the phones. */
export function matchKey(token: Uint8Array): Uint8Array {
  return fromToken(token, INFO_MATCH);
}

/** Encrypts alert payloads. Never leaves the phones. */
export function msgKey(token: Uint8Array): Uint8Array {
  return fromToken(token, INFO_MSG);
}

/** Per-card pickup secret. The salt is the 32 raw route_id bytes, never their hex text. */
export function pickupSecret(installSecret: Uint8Array, routeIdBytes: Uint8Array): Uint8Array {
  assertLength(installSecret, KEY_BYTES, "install secret");
  assertLength(routeIdBytes, KEY_BYTES, "route_id");
  return hkdf(sha256, installSecret, routeIdBytes, INFO_PICKUP, KEY_BYTES);
}

/** A partner's address: where to notify them. Each is 32 raw bytes. */
export interface BoxAddress {
  deviceId: Uint8Array;
  inboxId: Uint8Array;
}

function boxJson(address: BoxAddress): string {
  assertLength(address.deviceId, KEY_BYTES, "device_id");
  assertLength(address.inboxId, KEY_BYTES, "inbox_id");
  // Key order is part of the contract: device_id, then inbox_id.
  return JSON.stringify({ device_id: bytesToHex(address.deviceId), inbox_id: bytesToHex(address.inboxId) });
}

export function makeBoxWithNonceForTesting(key: Uint8Array, address: BoxAddress, nonce: Uint8Array): string {
  assertLength(key, KEY_BYTES, "match_key");
  return sealPaddedWithKey(key, padPlaintext(boxJson(address), "box"), nonce);
}

/** `box`: 380 Base64 characters holding this phone's device id and inbox id, a fresh nonce every call. */
export function makeBox(key: Uint8Array, address: BoxAddress): string {
  return makeBoxWithNonceForTesting(key, address, randomNonce());
}

const BOX_PATTERN = /^[A-Za-z0-9+/]{379}=$/;
const HEX_PATTERN = /^[0-9a-f]{64}$/;

/** Opens a partner's box. Strict: wrong size, key, order, extra field or non-zero padding all throw. */
export function openBox(key: Uint8Array, box: string): BoxAddress {
  assertLength(key, KEY_BYTES, "match_key");
  const bad = () => new Error("Unexpected box");
  if (!BOX_PATTERN.test(box)) {
    throw bad();
  }
  const plain = openSealedWithKey(key, base64ToBytes(box));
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
  const { device_id: deviceId, inbox_id: inboxId } = parsed as Record<string, unknown>;
  if (
    typeof deviceId !== "string" ||
    typeof inboxId !== "string" ||
    !HEX_PATTERN.test(deviceId) ||
    !HEX_PATTERN.test(inboxId) ||
    JSON.stringify({ device_id: deviceId, inbox_id: inboxId }) !== text
  ) {
    throw bad();
  }
  return { deviceId: hexToBytes(deviceId), inboxId: hexToBytes(inboxId) };
}

export function encryptMessageWithNonceForTesting(
  key: Uint8Array,
  sti: readonly string[],
  date: string,
  messageId: Uint8Array,
  nonce: Uint8Array,
  by?: string,
): string {
  assertLength(key, KEY_BYTES, "msg_key");
  assertLength(messageId, MESSAGE_ID_BYTES, "message id");
  assertLength(nonce, NONCE_BYTES, "nonce");
  return encryptAlertWithKey(key, sti, date, messageId, nonce, by);
}

/** An alert payload for one partner, with a fresh message id and nonce. `date` is the UTC send date, `by` see `AlertPayload`. */
export function encryptMessage(key: Uint8Array, sti: readonly string[], date: string, by?: string): string {
  return encryptMessageWithNonceForTesting(key, sti, date, randomMessageId(), randomNonce(), by);
}

/** Opens a payload with this card's msg_key. Throws for anything that is not a padded v2 message. */
export function decryptMessage(key: Uint8Array, enc: string): AlertPayload {
  assertLength(key, KEY_BYTES, "msg_key");
  const payload = decryptAlertWithKey(key, enc);
  if (payload.v !== 2) {
    throw new Error("Unexpected alert payload");
  }
  return payload;
}
