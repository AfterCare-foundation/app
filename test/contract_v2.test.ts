// Locks src/crypto/v2.ts to backend/docs/CRYPTO.md §4 (and §2 for the message plaintext).
// Node's hkdfSync and AES-256-GCM are the independent reference.

import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { decryptAlert } from "../src/crypto/contract";
import { utf8Encode } from "../src/crypto/encoding";
import { setRandomSourceForTesting } from "../src/crypto/random";
import * as v2 from "../src/crypto/v2";
import {
  boxKey,
  decryptMessage,
  encryptMessage,
  encryptMessageWithNonceForTesting,
  makeKeyBox,
  makeKeyBoxWithNonceForTesting,
  msgKey,
  openKeyBox,
  ownSealKey,
  routeId,
  sealPush,
  sealPushWithNonceForTesting,
  slotSecret,
} from "../src/crypto/v2";

setRandomSourceForTesting((n) => new Uint8Array(randomBytes(n)));

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const TOKEN = Uint8Array.from({ length: 16 }, (_, i) => i);
const TOKEN_2 = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const INSTALL = Uint8Array.from({ length: 32 }, (_, i) => 0x20 + i);
const NONCE = Uint8Array.from({ length: 12 }, (_, i) => 0xb0 + i);

const V2_VECTOR = {
  routeId: "7a4626761e714da82b642e9e700c6c96149003b47a360cc7a36568c0e5cedfd0",
  boxKey: "06cea07e18e7ded32a7300b5d327c1fea87d43c6235e0b9af249f41270f7299d",
  msgKey: "45948aa1f2bf3af95770c57fd502e27f43e63756100406aac6862a780889f233",
  slotSecret: "811ebc9091ea9e63aeccbcbdbb6571ca4b0af91b5e3be408073e08b4fa8eaae7",
  ownSealKey: "ca146799348592b6e94ef926a1fe2757cb89a5bb2e28341cb050df5ae5d92f3a",
  slotHash: "22cddc42ca0f0cfa4959482778b43a7780f3c09a30eb5ed559d9a0980a01c2bc",
  keyBoxNonce: "c0c1c2c3c4c5c6c7c8c9cacb",
  keyBoxJson: '{"k":"ca146799348592b6e94ef926a1fe2757cb89a5bb2e28341cb050df5ae5d92f3a"}',
  keyBox:
    "wMHCw8TFxsfIycrL2QBa1cfyn6fIkBEj2mkBpWprUaRvTKkefCX92gVdfiebxutEgpOfriOf/tabEEdnGr51oFLRS77YnQW9rpMyHUnGM4TYpxIuB5SUeWwg0r2aBX9BlsuZM48XHqf0qyuqx6if32TUblq4s8mK/9RgqLwI6UazW+N0x4aQIEa0K8Yj0pq0KbCr65sXyfAofM4yfyT8Vs6wT9QFe07V98u2BWz2L6rmhgSHAgzhKMgstrvwVD4/lhdrvjHosXNeW4AqR3fS4luUvdTvUbPouEgzDSgSbW0fZpdKkat/uEbV5UP+AxPMWD/MJqTjP5bkJsgG+zxG9L/hyGXHoTCdaAC8Mr8gsr0EZWpoy+H6hYfRnh0=",
  json: '{"p":"ios","t":"' + "ab".repeat(32) + '","l":"de"}',
  sealedPush:
    "sLGys7S1tre4ubq76b4pTg2MWMtWKGIsD3d3czUZBn3KaX8cMXbV2sJFyI1equ7IwbRZwLgc45PoI9srW/peiCivs1XI3Haw0g+Jmsge0146mZh7mURJerU5Dy7B4Lroh6oiBYPh+6EipAiWlCw1kx7GNVIi6EB4CW9ZN9T0XCch2nvXIGwQ+VEzA7KjX8XwTdf5jMAiObk/u9nHsTFgrXWIhjmeuy6i6Hgch5GIumjoedR+00bKRtcGf+nEv2tVzv2LXUW4h29XaCbTJ8u9wzWP5BaG8Ss8ToiF4M87NfJO2mIx3oly2QS2xJNwMefdLdifOVXajyVUgeeITQuCyL1BEUhFUp1mkTD8Mm5YKssuKnK1osZDcEtjAa8=",
};

function nodeHkdf(ikm: Uint8Array, salt: Uint8Array, label: string): string {
  return Buffer.from(hkdfSync("sha256", ikm, salt, label, 32)).toString("hex");
}

function nodeOpen(key: Uint8Array, b64: string): Buffer {
  const blob = Buffer.from(b64, "base64");
  const d = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(blob.length - 16));
  return Buffer.concat([d.update(blob.subarray(12, blob.length - 16)), d.final()]);
}

function padded(json: string): Buffer {
  const out = Buffer.alloc(256);
  out.write(json, "utf8");
  return out;
}

function nodeSeal(key: Uint8Array, plain: Buffer): string {
  const c = createCipheriv("aes-256-gcm", key, Buffer.from(NONCE));
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([Buffer.from(NONCE), ct, c.getAuthTag()]).toString("base64");
}

test("route_id, box_key and msg_key match §4.5 and Node HKDF", () => {
  for (const [fn, expected, label] of [
    [routeId, V2_VECTOR.routeId, "aftercare/v2/route"],
    [boxKey, V2_VECTOR.boxKey, "aftercare/v2/keybox"],
    [msgKey, V2_VECTOR.msgKey, "aftercare/v2/msg"],
  ] as const) {
    assert.equal(hex(fn(TOKEN)), expected);
    assert.equal(nodeHkdf(TOKEN, Buffer.alloc(0), label), expected);
    // "salt absent" means 32 zero bytes (RFC 5869)
    assert.equal(nodeHkdf(TOKEN, Buffer.alloc(32), label), expected);
  }
  assert.throws(() => routeId(new Uint8Array(15)), /TOKEN must be 16 bytes/);
});

test("slot_secret and slot_hash match §4.5 and Node HKDF with the raw route_id salt", () => {
  const rid = routeId(TOKEN);
  const secret = slotSecret(INSTALL, rid);
  assert.equal(hex(secret), V2_VECTOR.slotSecret);
  assert.equal(nodeHkdf(INSTALL, rid, "aftercare/v2/slot"), V2_VECTOR.slotSecret);
  assert.equal(createHash("sha256").update(secret).digest("hex"), V2_VECTOR.slotHash);
});

test("a hex route_id salt does not reproduce slot_secret and is refused", () => {
  const ridHex = V2_VECTOR.routeId;
  assert.notEqual(nodeHkdf(INSTALL, Buffer.from(ridHex, "utf8"), "aftercare/v2/slot"), V2_VECTOR.slotSecret);
  assert.throws(() => slotSecret(INSTALL, utf8Encode(ridHex)), /route_id must be 32 bytes/);
});

test("two cards give unrelated slot secrets", () => {
  const r1 = routeId(TOKEN);
  const r2 = routeId(TOKEN_2);
  const s1 = slotSecret(INSTALL, r1);
  const s2 = slotSecret(INSTALL, r2);
  assert.equal(hex(s1), nodeHkdf(INSTALL, r1, "aftercare/v2/slot"));
  assert.equal(hex(s2), nodeHkdf(INSTALL, r2, "aftercare/v2/slot"));
  assert.notEqual(hex(s1), hex(s2));
});

test("own_seal_key matches §4.5 and Node HKDF with the raw route_id salt", () => {
  const rid = routeId(TOKEN);
  const own = ownSealKey(INSTALL, rid);
  assert.equal(hex(own), V2_VECTOR.ownSealKey);
  assert.equal(nodeHkdf(INSTALL, rid, "aftercare/v2/own-seal"), V2_VECTOR.ownSealKey);
  assert.throws(() => ownSealKey(INSTALL, utf8Encode(V2_VECTOR.routeId)), /route_id must be 32 bytes/);
  assert.throws(() => ownSealKey(new Uint8Array(16), rid), /install secret must be 32 bytes/);
  assert.notEqual(hex(own), hex(slotSecret(INSTALL, rid)));
});

test("two cards give unrelated own seal keys", () => {
  const r1 = routeId(TOKEN);
  const r2 = routeId(TOKEN_2);
  const k1 = ownSealKey(INSTALL, r1);
  const k2 = ownSealKey(INSTALL, r2);
  assert.equal(hex(k1), nodeHkdf(INSTALL, r1, "aftercare/v2/own-seal"));
  assert.equal(hex(k2), nodeHkdf(INSTALL, r2, "aftercare/v2/own-seal"));
  assert.notEqual(hex(k1), hex(k2));
});

test("key box reproduces §4.5 exactly and opens with Node to 72 bytes + 184 zeros", () => {
  assert.equal(Buffer.byteLength(V2_VECTOR.keyBoxJson, "utf8"), 72);
  const own = ownSealKey(INSTALL, routeId(TOKEN));
  const nonce = Uint8Array.from(Buffer.from(V2_VECTOR.keyBoxNonce, "hex"));
  const box = makeKeyBoxWithNonceForTesting(boxKey(TOKEN), own, nonce);
  assert.equal(box, V2_VECTOR.keyBox);
  assert.equal(box.length, 380);
  const plain = nodeOpen(boxKey(TOKEN), box);
  assert.deepEqual(plain, padded(V2_VECTOR.keyBoxJson));
  assert.ok(plain.subarray(72).every((b) => b === 0));
  assert.equal(plain.length - 72, 184);
  assert.equal(hex(openKeyBox(boxKey(TOKEN), box)), hex(own));
  assert.equal(hex(openKeyBox(boxKey(TOKEN), V2_VECTOR.keyBox)), V2_VECTOR.ownSealKey);
});

test("makeKeyBox draws a fresh nonce each call; both boxes open to the same key", () => {
  const own = ownSealKey(INSTALL, routeId(TOKEN));
  const a = makeKeyBox(boxKey(TOKEN), own);
  const b = makeKeyBox(boxKey(TOKEN), own);
  assert.notEqual(a, b);
  assert.equal(a.length, 380);
  assert.equal(b.length, 380);
  assert.equal(hex(openKeyBox(boxKey(TOKEN), a)), hex(own));
  assert.equal(hex(openKeyBox(boxKey(TOKEN), b)), hex(own));
  assert.throws(() => makeKeyBox(new Uint8Array(16), own), /box_key must be 32 bytes/);
  assert.throws(() => makeKeyBox(boxKey(TOKEN), new Uint8Array(16)), /own_seal_key must be 32 bytes/);
});

test("openKeyBox refuses a wrong key, wrong lengths and any deviation in the plaintext", () => {
  const bk = boxKey(TOKEN);
  const k = V2_VECTOR.ownSealKey;
  const box = V2_VECTOR.keyBox;
  assert.throws(() => openKeyBox(msgKey(TOKEN), box));
  assert.throws(() => openKeyBox(boxKey(TOKEN_2), box));
  assert.throws(() => openKeyBox(new Uint8Array(16), box), /box_key must be 32 bytes/);
  assert.throws(() => openKeyBox(bk, box.slice(0, 379)), /Unexpected key box/);
  assert.throws(() => openKeyBox(bk, box + "A"), /Unexpected key box/);
  assert.throws(() => openKeyBox(bk, box.replace(/\+/g, "-").replace(/\//g, "_")), /Unexpected key box/);

  const dirtyPad = padded(V2_VECTOR.keyBoxJson);
  dirtyPad[200] = 1;
  const cases: Buffer[] = [
    dirtyPad,
    padded(`{"k":"${k}","x":1}`),
    padded(`{"k":"${k}","k":"${k}"}`),
    padded(`{ "k":"${k}"}`),
    padded(`{"k":"${k.toUpperCase()}"}`),
    padded(`{"k":"${k.slice(0, 63)}"}`),
    padded(`{"k":1}`),
    padded(`[]`),
    Buffer.alloc(256),
    Buffer.from(V2_VECTOR.keyBoxJson),
  ];
  for (const plain of cases) {
    assert.throws(() => openKeyBox(bk, nodeSeal(bk, plain)), /Unexpected key box/);
  }
  assert.equal(hex(openKeyBox(bk, nodeSeal(bk, padded(V2_VECTOR.keyBoxJson)))), k);
});

test("sealed push reproduces §4.5 exactly and opens with Node to 91 bytes + 165 zeros", () => {
  assert.equal(Buffer.byteLength(V2_VECTOR.json, "utf8"), 91);
  const input = { p: "ios", t: "ab".repeat(32), l: "de" } as const;
  const own = ownSealKey(INSTALL, routeId(TOKEN));
  const sealed = sealPushWithNonceForTesting(own, input, NONCE);
  assert.equal(sealed, V2_VECTOR.sealedPush);
  const plain = nodeOpen(own, sealed);
  assert.equal(plain.length, 256);
  assert.deepEqual(plain, padded(V2_VECTOR.json));
  assert.ok(plain.subarray(91).every((b) => b === 0));
});

test("sealPush draws a fresh nonce each call and is always 380 characters", () => {
  const input = { p: "ios", t: "ab".repeat(32), l: "de" } as const;
  const own = ownSealKey(INSTALL, routeId(TOKEN));
  const a = sealPush(own, input);
  const b = sealPush(own, input);
  assert.notEqual(a, b);
  assert.notEqual(a.slice(0, 16), b.slice(0, 16));
  for (let i = 0; i < 20; i++) {
    const s = sealPush(own, input);
    assert.equal(s.length, 380);
    assert.deepEqual(nodeOpen(own, s), padded(V2_VECTOR.json));
    assert.equal(encryptMessage(msgKey(TOKEN), ["hiv"], "2026-11-04").length, 380);
  }
});

test("length boundaries: 229 ios / 225 android seal, one more throws", () => {
  const key = ownSealKey(INSTALL, routeId(TOKEN));
  assert.equal(sealPush(key, { p: "ios", t: "a".repeat(229), l: "en" }).length, 380);
  assert.throws(() => sealPush(key, { p: "ios", t: "a".repeat(230), l: "en" }), /limit is 256/);
  assert.equal(sealPush(key, { p: "android", t: "a".repeat(225), l: "en" }).length, 380);
  assert.throws(() => sealPush(key, { p: "android", t: "a".repeat(226), l: "en" }), /limit is 256/);
  assert.throws(() => sealPush(key, { p: "web" as "ios", t: "a", l: "en" }));
  assert.throws(() => sealPush(key, { p: "ios", t: "a", l: "fr" as "en" }));
  assert.throws(() => sealPush(key, { p: "ios", t: "", l: "en" }));
  assert.throws(() => sealPush(new Uint8Array(16), { p: "ios", t: "a", l: "en" }), /own_seal_key must be 32 bytes/);
});

test("msg_key round trip with the §2 plaintext", () => {
  const msgId = Uint8Array.from({ length: 16 }, (_, i) => 0x40 + i);
  const nonce = Uint8Array.from({ length: 12 }, (_, i) => 0xa0 + i);
  const stis = ["gonorrhoea", "hiv"];
  const enc = encryptMessageWithNonceForTesting(msgKey(TOKEN), stis, "2026-11-04", msgId, nonce);
  const json = '{"v":2,"id":"QEFCQ0RFRkdISUpLTE1OTw","d":"2026-11-04","sti":["gonorrhoea","hiv"]}';
  assert.deepEqual(nodeOpen(msgKey(TOKEN), enc), padded(json));
  assert.deepEqual(decryptMessage(msgKey(TOKEN), enc), {
    v: 2,
    id: "QEFCQ0RFRkdISUpLTE1OTw",
    d: "2026-11-04",
    sti: stis,
  });
  assert.throws(() => decryptAlert(TOKEN, enc));

  const e1 = encryptMessage(msgKey(TOKEN), stis, "2026-11-04");
  const e2 = encryptMessage(msgKey(TOKEN), stis, "2026-11-04");
  assert.notEqual(e1, e2);
  assert.deepEqual(decryptMessage(msgKey(TOKEN), e1).sti, stis);
});

test("decryptMessage refuses v1 plaintexts, padded or not", () => {
  const seal = (plain: Buffer) => nodeSeal(msgKey(TOKEN), plain);
  const v1 = '{"v":1,"sti":"hiv"}';
  assert.throws(() => decryptMessage(msgKey(TOKEN), seal(Buffer.from(v1))));
  assert.throws(() => decryptMessage(msgKey(TOKEN), seal(padded(v1))));
});

test("the card-derived sealKey is gone", () => {
  assert.ok(!("sealKey" in v2));
  assert.ok(!readFileSync(path.join(__dirname, "..", "src", "crypto", "v2.ts"), "utf8").includes('"aftercare/v2/seal"'));
});

const STORE_FILE = "storage/secureStore.ts";

test("no code outside src/crypto/ mentions a ...ForTesting function", () => {
  const root = path.join(__dirname, "..", "src");
  const files = (readdirSync(root, { recursive: true }) as string[])
    .map((f) => f.split(path.sep).join("/"))
    .filter((f) => /\.tsx?$/.test(f));
  const scanned: string[] = [];
  for (const f of files) {
    if (f.startsWith("crypto/")) {
      continue;
    }
    scanned.push(f);
    let text = readFileSync(path.join(root, f), "utf8");
    if (f === STORE_FILE) {
      // The one hook outside crypto/: it swaps the storage backend, and nothing else may be named like it.
      assert.ok(/export function setStoreBackendForTesting\b/.test(text), "secureStore.ts must define the hook");
      text = text.replaceAll("setStoreBackendForTesting", "");
    }
    assert.ok(!/\w+ForTesting\b/.test(text), `${f} mentions a ForTesting function`);
  }
  assert.ok(scanned.includes(STORE_FILE), "guard must scan secureStore.ts");
  assert.ok(scanned.includes("flows.ts"), "guard must scan flows.ts");
  assert.ok(!scanned.includes("crypto/v2.ts"), "guard must skip crypto/v2.ts");
  assert.ok(/\w+ForTesting\b/.test(readFileSync(path.join(root, "crypto/v2.ts"), "utf8")));
});
