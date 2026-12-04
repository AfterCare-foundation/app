// The one-time move off v1, run against the real storage and the real client with a stubbed fetch.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { credentialHex, encryptAlert, pushIdHash } from "../src/crypto/contract";
import { randomCredential, randomMessageId, randomNonce, randomToken } from "../src/crypto/random";
import { runCutover, takeCutoverNotice } from "../src/routing";
import {
  listAlerts,
  listCards,
  listSent,
  listTests,
  loadCutover,
  loadStoredDevice,
  loadUsageFlags,
  saveAlert,
  saveCard,
  saveDevice,
  saveSent,
  saveTest,
} from "../src/storage/secureStore";
import { reset, setup, type FakeServer } from "./support";

let events: string[];
let server: FakeServer;

beforeEach(() => {
  ({ events, server } = setup());
});
afterEach(reset);

/** A phone the v1 build used: subscribed identity, one card, one sent record, one test, one old alert. */
async function seedV1(): Promise<Uint8Array> {
  // Built by hand: `loadOrCreateDevice` asks react-native for the platform, which Node cannot load.
  const pushToken = "stub-ios-test";
  await saveDevice({
    credentialHex: credentialHex(randomCredential()),
    pushToken,
    pushIdHash: pushIdHash(pushToken),
    platform: "ios",
    createdAt: "2026-09-01T00:00:00.000Z",
    subscribedAt: "2026-10-01T00:00:00.000Z",
  });
  const token = randomToken();
  await saveCard(token);
  await saveSent("hiv");
  await saveTest("hiv", "negative", "2026-10-02T00:00:00.000Z");
  await saveAlert({ alert: "old", enc: "old", etHash: null, sti: "syphilis" });
  events.length = 0;
  return token;
}

const v1Message = (token: Uint8Array) => ({
  id: "m1",
  enc: encryptAlert(token, ["chlamydia"], "2026-11-01", randomMessageId(), randomNonce()),
});

async function history() {
  return { alerts: (await listAlerts()).length, tests: (await listTests()).length, sent: (await listSent()).length };
}

test("a fresh install has nothing to cut over: no request, done, no notice, new_install still due", async () => {
  assert.equal(await runCutover(), "done");
  assert.deepEqual(events.filter((e) => /^(GET|POST|DELETE) /.test(e)), [], "no request");
  assert.equal((await loadCutover())?.step, "done");
  assert.equal(await takeCutoverNotice(), false);
  assert.equal((await loadUsageFlags()).newInstall, "due");
});

test("happy path: last v1 alerts saved, v1 server told, v1 cards gone, history kept, notice once", async () => {
  const token = await seedV1();
  server.on("POST /inbox", { status: 200, body: { notifications: [v1Message(token)] } });
  server.on("POST /inbox/confirm", { status: 200, body: { status: "ok", deleted: 1 } });
  server.on("DELETE /subscribe", { status: 200 });

  assert.equal(await runCutover(), "finished-now");

  const order = events.filter((e) => /^(POST|DELETE) |^set alert\.|^delete card\./.test(e));
  const idx = (prefix: string) => order.findIndex((e) => e.startsWith(prefix));
  assert.ok(idx("POST /inbox") < idx("set alert."), "alert saved after the pull");
  assert.ok(idx("set alert.") < idx("POST /inbox/confirm"), "confirm after save");
  assert.ok(idx("POST /inbox/confirm") < idx("DELETE /subscribe"), "server forgets after the pull");
  assert.ok(idx("DELETE /subscribe") < idx("delete card."), "phone wipes after the server");

  assert.deepEqual(await history(), { alerts: 2, tests: 1, sent: 1 });
  assert.equal((await listCards()).length, 0);
  assert.equal(await loadStoredDevice(), null);
  assert.equal((await loadUsageFlags()).newInstall, "never");
  assert.equal(await takeCutoverNotice(), true);
  assert.equal(await takeCutoverNotice(), false);
  assert.equal(await runCutover(), "done");
});

test("resume after a failed step does not repeat the pull", async () => {
  const token = await seedV1();
  server.on("POST /inbox", { status: 200, body: { notifications: [v1Message(token)] } });
  server.on("POST /inbox/confirm", { status: 200, body: { status: "ok", deleted: 1 } });
  server.on("DELETE /subscribe", "network", { status: 200 });

  assert.equal(await runCutover(), "pending");
  assert.equal((await loadCutover())?.step, "delete");
  assert.equal((await listCards()).length, 1, "cards stay until the server has forgotten the phone");
  assert.equal((await listAlerts()).length, 2, "the v1 alert is already saved");
  assert.equal(server.count("POST /inbox"), 1);

  assert.equal(await runCutover(), "finished-now");
  assert.equal(server.count("POST /inbox"), 1, "resume skips the pull");
  assert.equal(server.count("DELETE /subscribe"), 2);
  assert.equal((await listCards()).length, 0);
  assert.equal((await loadCutover())?.step, "done");
});

test("offline at the pull: nothing is deleted anywhere and the step stays", async () => {
  await seedV1();
  server.on("POST /inbox", "network");
  assert.equal(await runCutover(), "pending");
  assert.equal((await loadCutover())?.step, "pull");
  assert.equal(server.count("DELETE /subscribe"), 0);
  assert.equal((await listCards()).length, 1);
  assert.notEqual(await loadStoredDevice(), null);
});

test("403 or 404 on the pull and on the delete count as done", async () => {
  for (const status of [403, 404]) {
    reset();
    ({ events, server } = setup());
    await seedV1();
    server.on("POST /inbox", { status, body: { detail: "x" } });
    server.on("DELETE /subscribe", { status, body: { detail: "x" } });
    assert.equal(await runCutover(), "finished-now", String(status));
    assert.equal((await listCards()).length, 0);
  }
});

test("two runs started together make one request sequence", async () => {
  await seedV1();
  server.on("POST /inbox", { status: 200, body: { notifications: [] } });
  server.on("DELETE /subscribe", { status: 200 });
  const [a, b] = await Promise.all([runCutover(), runCutover()]);
  assert.deepEqual([a, b], ["finished-now", "done"]);
  assert.equal(server.count("POST /inbox"), 1);
  assert.equal(server.count("DELETE /subscribe"), 1);
});
