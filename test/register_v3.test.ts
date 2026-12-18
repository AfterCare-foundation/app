// Registering the v3 device: when it is sent, what is stored and when, and the recovery from a lost identity.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { isRealPushToken, registerDevice, stubPushToken } from "../src/matching";
import { loadMatchDevice } from "../src/storage/secureStore";
import { reset, setup, type FakeServer } from "./support";

let server: FakeServer;
beforeEach(() => {
  ({ server } = setup());
});
afterEach(reset);

const NOW = Date.UTC(2026, 11, 18, 10, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const REAL = "ab".repeat(32);
const ios = (over: Partial<{ token: string | null; lang: "en" | "de" }> = {}) => ({
  token: REAL,
  platform: "ios" as const,
  lang: "en" as const,
  ...over,
});
const ROUTE = "POST /v3/devices";
const sent = () => (server.bodies.get(ROUTE) ?? []) as Record<string, unknown>[];

test("the first launch registers with the token, platform and language, and stores what was accepted", async () => {
  server.on(ROUTE, { status: 200, body: { status: "ok" } });
  assert.equal(await registerDevice(ios({ lang: "de" }), NOW), "registered");
  const device = await loadMatchDevice();
  assert.ok(device);
  assert.deepEqual(sent()[0], {
    device_id: device.deviceIdHex,
    device_credential: device.credentialHex,
    push_token: REAL,
    platform: "ios",
    lang: "de",
  });
  assert.equal(device.acceptedToken, REAL);
  assert.equal(device.acceptedLang, "de");
  assert.equal(device.registeredOn, "2026-12-18");
});

test("a second launch the same day sends nothing", async () => {
  server.on(ROUTE, { status: 200, body: { status: "ok" } });
  await registerDevice(ios(), NOW);
  assert.equal(await registerDevice(ios(), NOW + 3 * 60 * 60 * 1000), "unchanged");
  assert.equal(server.count(ROUTE), 1);
});

test("the next UTC day registers again to refresh the server's unseen timer", async () => {
  server.on(ROUTE, { status: 200, body: { status: "ok" } });
  await registerDevice(ios(), NOW);
  assert.equal(await registerDevice(ios(), NOW + DAY), "registered");
  assert.equal(server.count(ROUTE), 2);
});

test("a new token or a new language registers at once, even on the same day", async () => {
  server.on(ROUTE, { status: 200, body: { status: "ok" } });
  await registerDevice(ios(), NOW);
  assert.equal(await registerDevice(ios({ token: "cd".repeat(32) }), NOW + 1000), "registered");
  assert.equal(await registerDevice(ios({ token: "cd".repeat(32), lang: "de" }), NOW + 2000), "registered");
  assert.equal(sent()[2].push_token, "cd".repeat(32));
  assert.equal(sent()[2].lang, "de");
  assert.equal(await registerDevice(ios({ token: "cd".repeat(32), lang: "de" }), NOW + 3000), "unchanged");
});

test("nothing is stored when the server did not accept: a failure is tried again next time", async () => {
  server.on(ROUTE, "network");
  assert.equal(await registerDevice(ios(), NOW), "offline");
  assert.equal((await loadMatchDevice())?.registeredOn ?? null, null);
  assert.equal((await loadMatchDevice())?.acceptedToken ?? null, null);
  server.on(ROUTE, { status: 503, body: { detail: "busy" } });
  assert.equal(await registerDevice(ios(), NOW), "busy");
  server.on(ROUTE, { status: 500, body: { detail: "internal_error" } });
  assert.equal(await registerDevice(ios(), NOW), "failed");
  server.on(ROUTE, { status: 422, body: { detail: [] } });
  assert.equal(await registerDevice(ios(), NOW), "failed");
  assert.equal((await loadMatchDevice())?.acceptedToken ?? null, null);
  server.on(ROUTE, { status: 200, body: { status: "ok" } });
  assert.equal(await registerDevice(ios(), NOW), "registered");
});

test("without a real token a stable stub is sent, and a real token is kept when the OS later has none", async () => {
  server.on(ROUTE, { status: 200, body: { status: "ok" } });
  await registerDevice(ios({ token: null }), NOW);
  const device = await loadMatchDevice();
  assert.ok(device);
  const stub = stubPushToken(device.deviceIdHex);
  assert.match(stub, /^[0-9a-f]{64}$/);
  assert.equal(sent()[0].push_token, stub);
  assert.ok(isRealPushToken(stub, "ios"), "the stub passes the server's format rule");
  await registerDevice(ios({ token: REAL }), NOW + 1000);
  await registerDevice(ios({ token: null }), NOW + 2000);
  assert.equal(await registerDevice(ios({ token: null }), NOW + 3000), "unchanged", "the accepted real token is kept");
  assert.equal(server.count(ROUTE), 2);
});

test("an old v1 stub token is not sent: it would fail the server's format rule", async () => {
  server.on(ROUTE, { status: 200, body: { status: "ok" } });
  await registerDevice(ios({ token: "stub-ios-1234" }), NOW);
  assert.match(String(sent()[0].push_token), /^[0-9a-f]{64}$/);
});

test("the token format rule", () => {
  assert.equal(isRealPushToken("ab".repeat(32), "ios"), true);
  assert.equal(isRealPushToken("ab".repeat(31), "ios"), false, "too short");
  assert.equal(isRealPushToken("ab".repeat(101), "ios"), false, "too long");
  assert.equal(isRealPushToken("ab".repeat(32) + "a", "ios"), false, "odd length");
  assert.equal(isRealPushToken("zz".repeat(32), "ios"), false, "not hex");
  assert.equal(isRealPushToken("a".repeat(32), "android"), true);
  assert.equal(isRealPushToken("a".repeat(31), "android"), false);
  assert.equal(isRealPushToken("a b".repeat(20), "android"), false);
});

test("device_mismatch makes a new identity and registers it once", async () => {
  server.on(ROUTE, { status: 200, body: { status: "ok" } });
  await registerDevice(ios(), NOW);
  const old = await loadMatchDevice();
  assert.ok(old);
  let calls = 0;
  server.handle(ROUTE, () => (calls++ === 0 ? { status: 403, body: { detail: "device_mismatch" } } : { status: 200, body: { status: "ok" } }));
  assert.equal(await registerDevice(ios(), NOW + DAY), "registered");
  const fresh = await loadMatchDevice();
  assert.ok(fresh);
  assert.notEqual(fresh.deviceIdHex, old.deviceIdHex);
  assert.notEqual(fresh.credentialHex, old.credentialHex);
  assert.equal(fresh.registeredOn, "2026-12-19");
  const bodies = sent();
  assert.equal(bodies[bodies.length - 1].device_id, fresh.deviceIdHex);
});

test("a second device_mismatch in a row is a failure, not a loop", async () => {
  server.on(ROUTE, { status: 403, body: { detail: "device_mismatch" } });
  assert.equal(await registerDevice(ios(), NOW), "failed");
  assert.equal(server.count(ROUTE), 2);
  assert.equal((await loadMatchDevice())?.registeredOn ?? null, null);
});

test("two registrations started together send one request", async () => {
  server.on(ROUTE, { status: 200, body: { status: "ok" } });
  const [a, b] = await Promise.all([registerDevice(ios(), NOW), registerDevice(ios(), NOW)]);
  assert.deepEqual([a, b].sort(), ["registered", "unchanged"]);
  assert.equal(server.count(ROUTE), 1);
});
