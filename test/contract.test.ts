// Locks the padded alert message and the card code (src/crypto/contract.ts) to backend/docs/CRYPTO.md §2.
// The message key is any 32-byte key here; how v3 derives it is tested in contract_v3.test.ts.
// Node's own `crypto` module is the independent reference for SHA-256 and
// AES-256-GCM. The hex/Base64 constants were also checked against Python's
// hashlib, which is what the server uses.

import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash } from "node:crypto";
import { test } from "node:test";

import {
  base64ToBytes,
  bytesToBase64,
  bytesToBase64Url,
} from "../src/crypto/encoding";
import {
  alertPlaintext,
  connectUrl,
  decryptAlertWithKey,
  encryptAlertWithKey,
  etHash,
  parseConnectInput,
  PAYLOAD_B64_CHARS,
  PAYLOAD_BYTES,
  PLAINTEXT_BYTES,
} from "../src/crypto/contract";
import { STI_OPTIONS, UNSPECIFIED_STI } from "../src/sti";

const TOKEN = Uint8Array.from({ length: 16 }, (_, i) => i);
const NONCE = Uint8Array.from({ length: 12 }, (_, i) => 0xa0 + i);

const EXPECTED = {
  etHash: "be45cb2605bf36bebde684841a28f0fd43c69850a3dce5fedba69928ee3a8991",
  payload: "oKGio6SlpqeoqaqrHjn3jZsT/uuC5x2HKoIiF3ToefNRDYWGSZXGPG7hRCUtbMhbJvsr15lj",
  url: "https://after-care.eu/connect#et=AAECAwQFBgcICQoLDA0ODw",
};

function nodeKey(token: Uint8Array): Buffer {
  return createHash("sha256")
    .update(Buffer.concat([Buffer.from("aftercare-enc-v1", "utf8"), Buffer.from(token)]))
    .digest();
}

test("et_hash is SHA-256 of the raw 16 bytes, lowercase hex", () => {
  assert.equal(etHash(TOKEN), EXPECTED.etHash);
  assert.equal(etHash(TOKEN), createHash("sha256").update(TOKEN).digest("hex"));
  assert.match(etHash(TOKEN), /^[0-9a-f]{64}$/);
});

test("et_hash refuses anything but 16 bytes", () => {
  assert.throws(() => etHash(new Uint8Array(15)));
  assert.throws(() => etHash(new Uint8Array(32)));
});

const ALL_STI = [...STI_OPTIONS.map((o) => o.id), UNSPECIFIED_STI];
const MSG_ID = Uint8Array.from({ length: 16 }, (_, i) => 0x40 + i);
const DATE = "2026-11-04";
const KEY = new Uint8Array(nodeKey(TOKEN));
const seal = (sti: readonly string[], id = MSG_ID, nonce = NONCE) => encryptAlertWithKey(KEY, sti, DATE, id, nonce);
const open = (enc: string) => decryptAlertWithKey(KEY, enc);

// Sealed with Node, so the tests can build plaintexts the app itself would never send.
function sealRaw(plain: Buffer): string {
  const cipher = createCipheriv("aes-256-gcm", nodeKey(TOKEN), Buffer.from(NONCE));
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from(NONCE), ct, cipher.getAuthTag()]).toString("base64");
}
const padTo256 = (json: string) => {
  const out = Buffer.alloc(PLAINTEXT_BYTES);
  out.write(json, "utf8");
  return out;
};

// The §2 test vector from backend/docs/CRYPTO.md, verbatim. TOKEN, NONCE, MSG_ID and DATE above
// are its inputs; the server's tests/test_payload_size.py checks the same values.
const V2_VECTOR = {
  stis: ["gonorrhoea", "hiv"],
  jsonText: '{"v":2,"id":"QEFCQ0RFRkdISUpLTE1OTw","d":"2026-11-04","sti":["gonorrhoea","hiv"]}',
  jsonBytes: 81,
  payload:
    "oKGio6SlpqeoqaqrHjn3jZsQ/uuY91afMvEAPlnWO9N/MIuDIrsLhRnYppG1EXjRBY0qzFXOXBs+bsaTmS1ygZCVHejLeeHeACFYQEQVf3aFyYS8k+12fP8eJUdgjxAn4qTKyF8Fa5MuFoifKTOo4WSfRXFgr1Z4FCFm8YLy/mjZbrNM/ylbR/rtJYqQXi77wwkCmkWvcDVqsF2ZohSiIS9lqUfYrcpamjR+cUw0c2c+FTDjGTD50Eo9aH5Ij26tupHIxMOo4wq/8vl6uqJVGMNHIK68YFt+zN5F4KtVLFPWpJ1vQisuEf05o7JpBrmnjwOb5aS9sARhup7mkkjg6+NqdxwPhfm8BSygs50Q3NNJK5V0124hcLHwNUk=",
};

test("plaintext is padded compact JSON, exactly 256 bytes", () => {
  const plain = alertPlaintext(MSG_ID, DATE, V2_VECTOR.stis);
  assert.equal(Buffer.byteLength(V2_VECTOR.jsonText, "utf8"), V2_VECTOR.jsonBytes);
  assert.deepEqual(Buffer.from(plain), padTo256(V2_VECTOR.jsonText));
});

test("fixed vector matches and Node AES-256-GCM opens it", () => {
  const payload = seal(V2_VECTOR.stis);
  assert.equal(payload, V2_VECTOR.payload);

  const blob = Buffer.from(payload, "base64");
  assert.equal(blob.length, PAYLOAD_BYTES);
  assert.deepEqual(blob.subarray(0, 12), Buffer.from(NONCE));

  const decipher = createDecipheriv("aes-256-gcm", nodeKey(TOKEN), blob.subarray(0, 12));
  decipher.setAuthTag(blob.subarray(blob.length - 16));
  const plain = Buffer.concat([decipher.update(blob.subarray(12, blob.length - 16)), decipher.final()]);
  assert.deepEqual(plain, padTo256(V2_VECTOR.jsonText));
});

test("every single STI id gives exactly 380 base64 chars / 284 bytes", () => {
  assert.equal(PLAINTEXT_BYTES, 256);
  assert.equal(PAYLOAD_BYTES, 284);
  assert.equal(PAYLOAD_B64_CHARS, 380);
  for (const sti of ALL_STI) {
    const payload = seal([sti]);
    assert.equal(payload.length, PAYLOAD_B64_CHARS, sti);
    assert.equal(base64ToBytes(payload).length, PAYLOAD_BYTES, sti);
  }
});

test("messages for different STIs have identical lengths", () => {
  assert.equal(seal(["hiv"]).length, seal(["gonorrhoea"]).length);
  assert.equal(seal(["hiv"]).length, seal(["hepatitis_a", "trichomoniasis"]).length);
});

test("worst case: all STI ids in one message still fits 256 bytes", () => {
  const json = JSON.stringify({ v: 2, id: bytesToBase64Url(MSG_ID), d: DATE, sti: ALL_STI });
  const bytes = Buffer.byteLength(json, "utf8");
  console.log(`# all ${ALL_STI.length} STI ids: JSON is ${bytes} of ${PLAINTEXT_BYTES} bytes`);
  assert.ok(bytes <= PLAINTEXT_BYTES);
  const payload = seal(ALL_STI);
  assert.equal(payload.length, PAYLOAD_B64_CHARS);
  assert.deepEqual(open(payload).sti, ALL_STI);
});

test("round trip returns id, date and the STI list", () => {
  assert.deepEqual(open(seal(V2_VECTOR.stis)), {
    v: 2,
    id: bytesToBase64Url(MSG_ID),
    d: DATE,
    sti: V2_VECTOR.stis,
  });
  assert.equal(bytesToBase64Url(MSG_ID).length, 22);
});

test("encrypt refuses bad input", () => {
  assert.throws(() => seal([]), /non-empty/);
  assert.throws(() => seal(["hiv", "hiv"]), /duplicates/);
  assert.throws(() => seal([1 as unknown as string]));
  assert.throws(() => encryptAlertWithKey(KEY, ["hiv"], "2026-13-01", MSG_ID, NONCE));
  assert.throws(() => encryptAlertWithKey(KEY, ["hiv"], "2026-2-1", MSG_ID, NONCE));
  assert.throws(() => encryptAlertWithKey(KEY, ["hiv"], DATE, new Uint8Array(15), NONCE));
});

test("encrypt throws when the JSON is over 256 bytes, never truncates", () => {
  assert.throws(() => seal(["x".repeat(200)]), /limit is 256/);
  assert.throws(() => seal([...ALL_STI, "x".repeat(40)]), /limit is 256/);
});

test("opening a message refuses malformed plaintexts", () => {
  const good = '{"v":2,"id":"QEFCQ0RFRkdISUpLTE1OTw","d":"2026-11-04","sti":["hiv"]}';
  assert.deepEqual(open(sealRaw(padTo256(good))).sti, ["hiv"]);

  const junk = padTo256(good);
  junk[200] = 0x41; // non-zero byte after the JSON
  assert.throws(() => open(sealRaw(junk)));
  assert.throws(() => open(sealRaw(Buffer.from(good)))); // unpadded v2
  const longer = Buffer.alloc(300);
  longer.write(good);
  assert.throws(() => open(sealRaw(longer))); // padded past 256
  assert.throws(() => open(sealRaw(padTo256(good.replace('"v":2', '"v":3')))));
  assert.throws(() => open(sealRaw(padTo256(good.replace('"sti":["hiv"]', '"sti":"hiv"')))));
  assert.throws(() => open(sealRaw(padTo256(good.replace('["hiv"]', "[1]")))));
  assert.throws(() => open(sealRaw(padTo256(good.replace('["hiv"]', "[]")))));
  assert.throws(() => open(sealRaw(padTo256(good.replace("2026-11-04", "2026-11-4")))));
  assert.throws(() => open(sealRaw(padTo256(good.replace("QEFCQ0RFRkdISUpLTE1OTw", "short")))));
});

test("opening a message keeps unknown STI ids as received", () => {
  const json = '{"v":2,"id":"QEFCQ0RFRkdISUpLTE1OTw","d":"2026-11-04","sti":["hiv","future_sti"]}';
  assert.deepEqual(open(sealRaw(padTo256(json))).sti, ["hiv", "future_sti"]);
});

test("opening a message fails with another card's token", () => {
  const payload = seal(["hiv"]);
  const other = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
  assert.throws(() => decryptAlertWithKey(new Uint8Array(nodeKey(other)), payload));
});

test("opening a message rejects tampered bytes and short input", () => {
  const payload = seal(["mpox"]);
  const blob = Buffer.from(payload, "base64");
  blob[20] = blob[20]! ^ 0x01;
  assert.throws(() => open(blob.toString("base64")));
  assert.throws(() => open(Buffer.alloc(20).toString("base64")));
});

test("connectUrl encodes the token as base64url in the fragment", () => {
  assert.equal(connectUrl(TOKEN), EXPECTED.url);
  assert.equal(bytesToBase64Url(TOKEN), Buffer.from(TOKEN).toString("base64url"));
});

test("parseConnectInput reads every shape the scanner or paste field can give", () => {
  const b64url = Buffer.from(TOKEN).toString("base64url");
  for (const input of [
    `https://after-care.eu/connect#et=${b64url}`,
    `after-care.eu/connect#et=${b64url}`,
    `aftercare://connect#et=${b64url}`,
    `#et=${b64url}`,
    `et=${b64url}`,
    b64url,
    `  ${b64url}\n`,
    Buffer.from(TOKEN).toString("base64"),
  ]) {
    assert.deepEqual(parseConnectInput(input), TOKEN, input);
  }
});

test("parseConnectInput rejects wrong lengths, other links, and empty input", () => {
  assert.throws(() => parseConnectInput(""));
  assert.throws(() => parseConnectInput("https://example.com/"));
  assert.throws(() => parseConnectInput("https://after-care.eu/connect#et=AAEC"));
  assert.throws(() => parseConnectInput("https://after-care.eu/connect#et=" + Buffer.alloc(32).toString("base64url")));
  assert.throws(() => parseConnectInput("not base64 ***"));
});

test("Base64 helpers round-trip and match Node", () => {
  for (const len of [0, 1, 2, 3, 4, 16, 28, 57]) {
    const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 37 + 11) & 255);
    const std = bytesToBase64(bytes);
    assert.equal(std, Buffer.from(bytes).toString("base64"));
    assert.deepEqual(base64ToBytes(std), bytes);
    assert.deepEqual(base64ToBytes(bytesToBase64Url(bytes)), bytes);
  }
});

test("random nonces produce different ciphertexts for the same STI", () => {
  const nonce2 = Uint8Array.from({ length: 12 }, (_, i) => 0x10 + i);
  assert.notEqual(seal(["hpv"]), seal(["hpv"], MSG_ID, nonce2));
  assert.deepEqual(open(seal(["hpv"], MSG_ID, nonce2)).sti, ["hpv"]);
});

test("worst case: 200 messages tried against 100 cards with cached keys", () => {
  const tokens = Array.from({ length: 100 }, (_, c) => Uint8Array.from({ length: 16 }, (_, i) => (c * 7 + i) & 0xff));
  const messages = Array.from({ length: 200 }, (_, m) =>
    encryptAlertWithKey(new Uint8Array(nodeKey(tokens[m % 100]!)), ["chlamydia"], DATE, MSG_ID, Uint8Array.from({ length: 12 }, (_, i) => (m + i) & 0xff)),
  );
  const started = performance.now();
  const keys = tokens.map((token) => new Uint8Array(nodeKey(token)));
  let opened = 0;
  for (const enc of messages) {
    for (const key of keys) {
      try {
        decryptAlertWithKey(key, enc);
        opened += 1;
        break;
      } catch {
        // Not this card.
      }
    }
  }
  const ms = performance.now() - started;
  assert.equal(opened, 200);
  console.log(`# worst case (about 10,000 attempts) took ${ms.toFixed(0)} ms in Node; measure on a phone`);
});

test("one message has room for every infection in the app at once", () => {
  const all = STI_OPTIONS.map((option) => option.id);
  assert.equal(alertPlaintext(new Uint8Array(16), "2026-12-29", all, "2026-12-28").length, PLAINTEXT_BYTES);
});
