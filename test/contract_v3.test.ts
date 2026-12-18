// Locks src/crypto/v3.ts to backend/docs/CRYPTO.md §5 (and §2 for the message plaintext).
// Node's hkdfSync and AES-256-GCM are the independent reference.

import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { test } from "node:test";

import { setRandomSourceForTesting } from "../src/crypto/random";
import {
  decryptMessage,
  encryptMessage,
  encryptMessageWithNonceForTesting,
  makeBox,
  makeBoxWithNonceForTesting,
  matchKey,
  msgKey,
  openBox,
  pickupSecret,
  routeId,
} from "../src/crypto/v3";

setRandomSourceForTesting((n) => new Uint8Array(randomBytes(n)));

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const fromHex = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
const TOKEN = Uint8Array.from({ length: 16 }, (_, i) => i);
const INSTALL = Uint8Array.from({ length: 32 }, (_, i) => 0x20 + i);
const DEVICE_ID = Uint8Array.from({ length: 32 }, (_, i) => 0x40 + i);
const INBOX_ID = Uint8Array.from({ length: 32 }, (_, i) => 0x60 + i);
const NONCE = Uint8Array.from({ length: 12 }, (_, i) => 0xd0 + i);

// CRYPTO.md §5.6.
const VECTOR = {
  routeId: "8f71f3e0614468976db5ec8d94a6d4f4b9434c8c6970b362e2ac6d7dd8f5aa28",
  matchKey: "9c5c25f6766744ddb38d5771152b2240bc6cc6c3448d03e92e615e80dcd68489",
  msgKey: "4d32b6071507cd4c3fe9aa2012afe3f90ca66556a25145173c475f1323b1375c",
  pickupSecret: "ef4673368ad0e09e3b8086bc54891c81cd3a5788c126f2053af054b3efdcdb44",
  pickupHash: "d0fbc1ff569d56d3a639abfec948e38942ab57f6d8af381b72a9e14e8a22738c",
  routeIdHash: "14232990fb973e321f0e268358d2db997a3de1073202647124fed713385bbd5e",
  json:
    '{"device_id":"404142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f","inbox_id":"606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f"}',
  box: "0NHS09TV1tfY2drbZe4W/+hB+HVUm0kEYnq8+56EQVYD/z3rgr94JafokbGvzI72Pj8dyzgIbSuyB7605nBd5Npj4v3x2YnoC1nmR+2C8INbMvAOK+4fJT8qeiOWI6QTD0ZabZ1cCoHKIr82W1mzl6cOGXEJu9hAYUanMTYm375+9yzX5W/PBfVLYWSEWP9zk7DkU/9jvKJNM4dkJY83KL+TzeN/UiojZG1a1ZTUYrRQhKTxd7iw3YEFn3+4PCTwiKjXhOMwfguWHH7sC+ICh/qDEytytlAEHZg/Puc8KyfTLCrDh165JzaidRyaWoCq9oDICu96YD1G20it6G14515UWPKH202+zgiudcbneFpmnkmqiu+dvEIPp+Q=",
};

function nodeHkdf(ikm: Uint8Array, salt: Uint8Array | undefined, label: string): string {
  return Buffer.from(hkdfSync("sha256", ikm, salt ?? new Uint8Array(32), label, 32)).toString("hex");
}

function nodeOpen(key: Uint8Array, b64: string): Buffer {
  const blob = Buffer.from(b64, "base64");
  const d = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(blob.length - 16));
  return Buffer.concat([d.update(blob.subarray(12, blob.length - 16)), d.final()]);
}

function nodeSeal(key: Uint8Array, nonce: Uint8Array, plain: Uint8Array): string {
  const c = createCipheriv("aes-256-gcm", key, nonce);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([nonce, ct, c.getAuthTag()]).toString("base64");
}

const padded = (json: string) => {
  const out = Buffer.alloc(256);
  out.write(json);
  return out;
};

test("route_id, match_key and msg_key match the contract vectors and Node's HKDF", () => {
  assert.equal(hex(routeId(TOKEN)), VECTOR.routeId);
  assert.equal(hex(matchKey(TOKEN)), VECTOR.matchKey);
  assert.equal(hex(msgKey(TOKEN)), VECTOR.msgKey);
  assert.equal(hex(routeId(TOKEN)), nodeHkdf(TOKEN, undefined, "aftercare/v3/route"));
  assert.equal(hex(matchKey(TOKEN)), nodeHkdf(TOKEN, undefined, "aftercare/v3/match"));
  assert.equal(hex(msgKey(TOKEN)), nodeHkdf(TOKEN, undefined, "aftercare/v3/msg"));
});

test("the three card keys differ from each other", () => {
  const keys = new Set([hex(routeId(TOKEN)), hex(matchKey(TOKEN)), hex(msgKey(TOKEN))]);
  assert.equal(keys.size, 3);
});

test("pickup_secret salts with the raw route_id bytes and matches the vector", () => {
  const rid = routeId(TOKEN);
  assert.equal(hex(pickupSecret(INSTALL, rid)), VECTOR.pickupSecret);
  assert.equal(hex(pickupSecret(INSTALL, rid)), nodeHkdf(INSTALL, rid, "aftercare/v3/pickup"));
  // The hex text as salt would give another value.
  assert.notEqual(hex(pickupSecret(INSTALL, rid)), nodeHkdf(INSTALL, new TextEncoder().encode(hex(rid)), "aftercare/v3/pickup"));
});

test("the hashes the server stores match the vectors", () => {
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  assert.equal(sha(pickupSecret(INSTALL, routeId(TOKEN))), VECTOR.pickupHash);
  assert.equal(sha(routeId(TOKEN)), VECTOR.routeIdHash);
});

test("a different install secret or card gives a different pickup secret", () => {
  const other = Uint8Array.from(INSTALL, (b) => b ^ 1);
  assert.notEqual(hex(pickupSecret(other, routeId(TOKEN))), VECTOR.pickupSecret);
  const token2 = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
  assert.notEqual(hex(pickupSecret(INSTALL, routeId(token2))), VECTOR.pickupSecret);
});

test("key derivations refuse wrong lengths", () => {
  assert.throws(() => routeId(new Uint8Array(15)));
  assert.throws(() => matchKey(new Uint8Array(17)));
  assert.throws(() => pickupSecret(new Uint8Array(31), routeId(TOKEN)));
  assert.throws(() => pickupSecret(INSTALL, new Uint8Array(31)));
});

test("the box reproduces the contract vector exactly and opens with Node to 158 bytes + 98 zeros", () => {
  const box = makeBoxWithNonceForTesting(fromHex(VECTOR.matchKey), { deviceId: DEVICE_ID, inboxId: INBOX_ID }, NONCE);
  assert.equal(box, VECTOR.box);
  assert.equal(box.length, 380);
  const plain = nodeOpen(fromHex(VECTOR.matchKey), box);
  assert.equal(plain.length, 256);
  assert.equal(plain.subarray(0, 158).toString("utf8"), VECTOR.json);
  assert.ok(plain.subarray(158).every((b) => b === 0));
});

test("openBox reads the vector and both phones get the same address", () => {
  const address = openBox(matchKey(TOKEN), VECTOR.box);
  assert.equal(hex(address.deviceId), hex(DEVICE_ID));
  assert.equal(hex(address.inboxId), hex(INBOX_ID));
});

test("makeBox draws a fresh nonce each call, is always 380 characters and opens", () => {
  const key = matchKey(TOKEN);
  const a = makeBox(key, { deviceId: DEVICE_ID, inboxId: INBOX_ID });
  const b = makeBox(key, { deviceId: DEVICE_ID, inboxId: INBOX_ID });
  assert.notEqual(a, b);
  assert.notEqual(a.slice(0, 16), b.slice(0, 16));
  assert.equal(a.length, 380);
  assert.equal(hex(openBox(key, a).inboxId), hex(INBOX_ID));
});

test("makeBox refuses ids that are not 32 bytes", () => {
  const key = matchKey(TOKEN);
  assert.throws(() => makeBox(key, { deviceId: new Uint8Array(31), inboxId: INBOX_ID }));
  assert.throws(() => makeBox(key, { deviceId: DEVICE_ID, inboxId: new Uint8Array(33) }));
});

test("openBox refuses a wrong key, wrong lengths and any deviation in the plaintext", () => {
  const key = matchKey(TOKEN);
  assert.throws(() => openBox(msgKey(TOKEN), VECTOR.box), "wrong key");
  assert.throws(() => openBox(key, VECTOR.box.slice(0, 376) + "AAA="), "tampered");
  assert.throws(() => openBox(key, VECTOR.box.slice(4)), "short");
  assert.throws(() => openBox(key, VECTOR.box + "AAAA"), "long");
  assert.throws(() => openBox(new Uint8Array(31), VECTOR.box), "short key");
  const d = hex(DEVICE_ID);
  const i = hex(INBOX_ID);
  const seal = (plain: Buffer) => nodeSeal(key, NONCE, plain);
  // Right shape works, as a control.
  assert.doesNotThrow(() => openBox(key, seal(padded(`{"device_id":"${d}","inbox_id":"${i}"}`))));
  // Wrong order, a space, an extra field, uppercase hex, a short id, a missing field.
  assert.throws(() => openBox(key, seal(padded(`{"inbox_id":"${i}","device_id":"${d}"}`))), "order");
  assert.throws(() => openBox(key, seal(padded(`{"device_id":"${d}", "inbox_id":"${i}"}`))), "space");
  assert.throws(() => openBox(key, seal(padded(`{"device_id":"${d}","inbox_id":"${i}","x":1}`))), "extra field");
  assert.throws(() => openBox(key, seal(padded(`{"device_id":"${d.toUpperCase()}","inbox_id":"${i}"}`))), "uppercase");
  assert.throws(() => openBox(key, seal(padded(`{"device_id":"${d.slice(2)}","inbox_id":"${i}"}`))), "short id");
  assert.throws(() => openBox(key, seal(padded(`{"device_id":"${d}"}`))), "missing field");
  // Not exactly 256 bytes, or junk after the zeros.
  const junk = padded(`{"device_id":"${d}","inbox_id":"${i}"}`);
  junk[255] = 1;
  assert.throws(() => openBox(key, seal(junk)), "non-zero padding");
  assert.throws(() => openBox(key, nodeSeal(key, NONCE, Buffer.from(`{"device_id":"${d}","inbox_id":"${i}"}`))), "unpadded");
  assert.throws(() => openBox(key, seal(Buffer.alloc(256))), "all zeros");
  // A box is not a v2 key box: `{"k":...}` is refused.
  assert.throws(() => openBox(key, seal(padded(`{"k":"${d}"}`))), "key box shape");
});

test("a message is 380 characters, opens with msg_key and with nothing else", () => {
  const enc = encryptMessage(msgKey(TOKEN), ["chlamydia"], "2026-12-18");
  assert.equal(enc.length, 380);
  const payload = decryptMessage(msgKey(TOKEN), enc);
  assert.equal(payload.v, 2);
  assert.deepEqual(payload.sti, ["chlamydia"]);
  assert.equal(payload.d, "2026-12-18");
  assert.throws(() => decryptMessage(matchKey(TOKEN), enc), "match_key does not open a message");
  const token2 = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
  assert.throws(() => decryptMessage(msgKey(token2), enc), "another card's key");
});

test("two messages with the same content differ (fresh nonce and message id)", () => {
  const a = encryptMessage(msgKey(TOKEN), ["hiv"], "2026-12-18");
  const b = encryptMessage(msgKey(TOKEN), ["hiv"], "2026-12-18");
  assert.notEqual(a, b);
  assert.notEqual(decryptMessage(msgKey(TOKEN), a).id, decryptMessage(msgKey(TOKEN), b).id);
});

test("message plaintext is padded to 256 bytes and every infection gives the same length", () => {
  const nonce = NONCE;
  const mid = Uint8Array.from({ length: 16 }, (_, i) => i);
  for (const sti of ["hiv", "syphilis", "chlamydia", "gonorrhea"]) {
    const enc = encryptMessageWithNonceForTesting(msgKey(TOKEN), [sti], "2026-12-18", mid, nonce);
    assert.equal(enc.length, 380, sti);
    assert.equal(nodeOpen(msgKey(TOKEN), enc).length, 256, sti);
  }
});

test("decryptMessage refuses a v1 plaintext, padded or not", () => {
  const key = msgKey(TOKEN);
  assert.throws(() => decryptMessage(key, nodeSeal(key, NONCE, Buffer.from('{"v":1,"sti":"hiv"}'))));
  assert.throws(() => decryptMessage(key, nodeSeal(key, NONCE, padded('{"v":1,"sti":"hiv"}'))));
});
