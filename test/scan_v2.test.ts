// Scan onto v2: real storage, real client, stubbed fetch.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { V2Error } from "../src/api/client";
import { connectUrl, openSealedWithKey } from "../src/crypto/contract";
import { base64ToBytes } from "../src/crypto/encoding";
import { randomToken } from "../src/crypto/random";
import { boxKey, openKeyBox, ownSealKey, routeId, slotSecret } from "../src/crypto/v2";
import { CutoverPendingError, joinCard } from "../src/routing";
import {
  listCards,
  loadCutover,
  loadOrCreateInstallSecret,
  loadUsageFlags,
  saveCard,
  saveCutover,
  saveDevice,
  updateCard,
} from "../src/storage/secureStore";
import { pushIdHash, credentialHex } from "../src/crypto/contract";
import { randomCredential } from "../src/crypto/random";
import { hex, reset, setup, type FakeServer, type MemoryStore } from "./support";

let events: string[];
let server: FakeServer;
let store: MemoryStore;

beforeEach(() => {
  ({ events, server, store } = setup());
  server.on("POST /v2/slots", { status: 200, body: { status: "ok" } });
});
afterEach(reset);

const PUSH = { pushToken: "a".repeat(64), platform: "ios" as const, lang: "en" as const };

function card(): { token: Uint8Array; scanned: string } {
  const token = randomToken();
  return { token, scanned: connectUrl(token) };
}

type JoinBody = { route_id: string; slot_secret: string; sealed_push: string; key_box: string; new_install?: boolean };
const joins = () => (server.bodies.get("POST /v2/slots") ?? []) as JoinBody[];

test("a join sends exactly the four fields, a usable key box, and new_install on the first join", async () => {
  const { token, scanned } = card();
  const saved = await joinCard(scanned, PUSH);

  assert.equal(joins().length, 1);
  const body = joins()[0]!;
  assert.deepEqual(Object.keys(body).sort(), ["key_box", "new_install", "route_id", "sealed_push", "slot_secret"]);
  assert.equal(body.new_install, true);
  assert.equal(body.sealed_push.length, 380);
  assert.equal(body.key_box.length, 380);

  const secret = await loadOrCreateInstallSecret();
  const rid = routeId(token);
  assert.equal(body.route_id, hex(rid));
  assert.equal(body.slot_secret, hex(slotSecret(secret, rid)));
  assert.deepEqual(openKeyBox(boxKey(token), body.key_box), ownSealKey(secret, rid));
  assert.throws(() => openSealedWithKey(boxKey(token), base64ToBytes(body.sealed_push)), "the box key must not open the push seal");
  assert.deepEqual(openSealedWithKey(ownSealKey(secret, rid), base64ToBytes(body.sealed_push)).subarray(0, 1), Uint8Array.of(0x7b));

  assert.equal((await listCards()).length, 1);
  assert.equal(saved.etHash, (await listCards())[0]!.etHash);
  assert.equal((await loadUsageFlags()).newInstall, "sent");
});

test("409 code_in_use: a V2Error, no card stored, no card write at all", async () => {
  server.on("POST /v2/slots", { status: 409, body: { detail: "code_in_use" } });
  const { scanned } = card();
  await assert.rejects(
    () => joinCard(scanned, PUSH),
    (e: unknown) => e instanceof V2Error && e.code === "code_in_use",
  );
  assert.equal((await listCards()).length, 0);
  assert.ok(!events.some((e) => e.startsWith("set card.")), "no card write");
  assert.equal((await loadUsageFlags()).newInstall, "due", "the flag is not spent by a refused join");
});

test("a second join does not say new_install", async () => {
  await joinCard(card().scanned, PUSH);
  await joinCard(card().scanned, PUSH);
  assert.equal(joins()[0]!.new_install, true);
  assert.ok(!("new_install" in joins()[1]!));
});

async function seedV1Device(): Promise<void> {
  const pushToken = "stub-ios-test";
  await saveDevice({
    credentialHex: credentialHex(randomCredential()),
    pushToken,
    pushIdHash: pushIdHash(pushToken),
    platform: "ios",
    createdAt: "2026-09-01T00:00:00.000Z",
    subscribedAt: "2026-10-01T00:00:00.000Z",
  });
}

test("a join on a phone that had v1 data never says new_install", async () => {
  await seedV1Device();
  await saveCard(randomToken());
  server.on("POST /inbox", { status: 200, body: { notifications: [] } });
  server.on("DELETE /subscribe", { status: 200 });
  await joinCard(card().scanned, PUSH);
  assert.equal((await loadCutover())?.step, "done");
  assert.ok(!("new_install" in joins()[0]!));
});

test("a network failure stores nothing and keeps new_install due", async () => {
  server.on("POST /v2/slots", "network", { status: 200, body: { status: "ok" } });
  const { scanned } = card();
  await assert.rejects(
    () => joinCard(scanned, PUSH),
    (e: unknown) => e instanceof V2Error && e.code === "network",
  );
  assert.equal((await listCards()).length, 0);
  assert.equal((await loadUsageFlags()).newInstall, "due");
  await joinCard(scanned, PUSH);
  assert.equal(joins()[1]!.new_install, true, "the retry still carries it");
});

test("two joins together on a fresh store share one install secret", async () => {
  const a = card();
  const b = card();
  await Promise.all([joinCard(a.scanned, PUSH), joinCard(b.scanned, PUSH)]);
  assert.equal(events.filter((e) => e === "set install.secret").length, 1);
  const secret = await loadOrCreateInstallSecret();
  const bodies = joins();
  assert.equal(bodies.length, 2);
  for (const [i, c] of [a, b].entries()) {
    assert.equal(bodies[i]!.slot_secret, hex(slotSecret(secret, routeId(c.token))));
  }
});

test("a failing secret read fails that join and the next one succeeds", async () => {
  const realGet = store.getItem.bind(store);
  let failed = false;
  store.getItem = async (key) => {
    if (key === "install.secret" && !failed) {
      failed = true;
      throw new Error("keychain locked");
    }
    return realGet(key);
  };
  await assert.rejects(() => joinCard(card().scanned, PUSH));
  assert.equal(events.filter((e) => e === "set install.secret").length, 0, "no secret is made when the read failed");
  await joinCard(card().scanned, PUSH);
  assert.equal(events.filter((e) => e === "set install.secret").length, 1);
});

test("while the cutover is pending: CutoverPendingError and no /v2/slots request", async () => {
  await seedV1Device();
  await saveCutover({ step: "delete", notice: false });
  server.on("DELETE /subscribe", "network");
  await assert.rejects(
    () => joinCard(card().scanned, PUSH),
    (e: unknown) => e instanceof CutoverPendingError,
  );
  assert.equal(server.count("POST /v2/slots"), 0);
});

test("re-scanning a card marked expired revives it", async () => {
  const { scanned } = card();
  await joinCard(scanned, PUSH);
  await updateCard((await listCards())[0]!.etHash, { expiredAt: "2026-11-01T00:00:00.000Z" });
  const again = await joinCard(scanned, PUSH);
  assert.equal(again.expiredAt, undefined);
  assert.equal((await listCards())[0]!.expiredAt, undefined);
  assert.equal((await listCards()).length, 1);
});
