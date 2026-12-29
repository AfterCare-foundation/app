// "Delete my data" on v3: withdraw each card, delete the inboxes in batches, delete the device
// last, and only then wipe the phone (keeping the sender log). Run against the server model.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { connectUrl } from "../src/crypto/contract";
import { randomToken } from "../src/crypto/random";
import { ERASE_INBOX_BATCH, collectPartners, eraseAllData, scanCard, sendAlerts, type PushInfo } from "../src/matching";
import { listCards, loadMatchDevice, recordSentCampaign, setStoreBackendForTesting } from "../src/storage/secureStore";
import { matchingServer, memoryStore, reset, setup, type FakeServer, type MatchingServer, type MemoryStore } from "./support";

let events: string[];
let server: FakeServer;
let model: MatchingServer;
let phone: MemoryStore;

beforeEach(() => {
  ({ events, server, store: phone } = setup());
  model = matchingServer(server);
});
afterEach(reset);

const push: PushInfo = { token: "ab".repeat(32), platform: "ios", lang: "en" };
const as = (store: MemoryStore) => setStoreBackendForTesting(store);
const T0 = Date.UTC(2026, 11, 18, 10, 0, 0);
const ERASE_ROUTES = ["POST /v3/cards/withdraw", "DELETE /v3/inboxes", "DELETE /v3/devices"];
const eraseRequests = (from: number) => events.slice(from).filter((e) => ERASE_ROUTES.includes(e));
const noHooks = { async afterFirstDelivery() {} };

/** The phone pairs with one partner (done) and holds one card nobody else has scanned (waiting). */
async function phoneWithCards(): Promise<{ partner: MemoryStore; waitingToken: Uint8Array }> {
  const token = randomToken();
  await scanCard(connectUrl(token), push);
  const partner = memoryStore(events);
  as(partner);
  await scanCard(connectUrl(token), push);
  as(phone);
  await collectPartners();
  const waitingToken = randomToken();
  await scanCard(connectUrl(waitingToken), push);
  return { partner, waitingToken };
}

test("erases in the backend's order, removes this phone from the server, and keeps only the sender log", async () => {
  await phoneWithCards();
  await recordSentCampaign(T0);
  const cards = await listCards();
  const device = (await loadMatchDevice())!;
  assert.equal(cards.length, 2);
  const start = events.length;

  await eraseAllData();

  assert.deepEqual(eraseRequests(start), [
    "POST /v3/cards/withdraw",
    "POST /v3/cards/withdraw",
    "DELETE /v3/inboxes",
    "DELETE /v3/devices",
  ]);
  const deleted = (server.bodies.get("DELETE /v3/inboxes") ?? []) as { inboxes: { inbox_id: string }[] }[];
  assert.deepEqual(deleted[0].inboxes.map((i) => i.inbox_id).sort(), cards.map((c) => c.inbox!.inboxIdHex).sort());
  const last = (server.bodies.get("DELETE /v3/devices") ?? [])[0] as Record<string, unknown>;
  assert.deepEqual(last.inboxes, [], "the inboxes were deleted before, so none are listed here");
  assert.equal(last.device_id, device.deviceIdHex);

  assert.equal(model.devices.has(device.deviceIdHex), false);
  for (const card of cards) {
    assert.equal(model.inboxes.has(card.inbox!.inboxIdHex), false);
  }
  assert.deepEqual([...phone.data.keys()].filter((k) => k !== "schema").sort(), ["sender.log"]);
});

test("a card nobody else had scanned can be used again by others after the erase", async () => {
  const { waitingToken } = await phoneWithCards();
  await eraseAllData();
  const stranger = memoryStore(events);
  as(stranger);
  const card = await scanCard(connectUrl(waitingToken), push);
  assert.equal(card.pairing, "waiting", "the stranger is the first scanner now, not refused as code in use");
});

test("after the erase the phone holds no card and no device id", async () => {
  await phoneWithCards();
  await eraseAllData();
  assert.equal((await listCards()).length, 0);
  assert.equal(await loadMatchDevice(), null);
});

test("more than 100 inboxes go out in batches of at most 100", async () => {
  for (let i = 0; i < ERASE_INBOX_BATCH + 3; i += 1) {
    await scanCard(connectUrl(randomToken()), push);
  }
  await eraseAllData();
  const batches = (server.bodies.get("DELETE /v3/inboxes") ?? []) as { inboxes: unknown[] }[];
  assert.deepEqual(batches.map((b) => b.inboxes.length), [ERASE_INBOX_BATCH, 3]);
  assert.equal(model.inboxes.size, 0);
});

test("a failure before the end leaves the phone untouched, and running it again finishes the job", async () => {
  await phoneWithCards();
  const cards = await listCards();
  const device = (await loadMatchDevice())!;
  const before = new Map(phone.data);
  let fail = true;
  server.handle("DELETE /v3/inboxes", (b) => {
    if (fail) {
      return "network";
    }
    for (const i of (b as { inboxes: { inbox_id: string; inbox_secret: string }[] }).inboxes) {
      if (model.inboxes.get(i.inbox_id) === i.inbox_secret) {
        model.inboxes.delete(i.inbox_id);
      }
    }
    return { status: 200, body: { status: "ok" } };
  });
  await assert.rejects(eraseAllData());
  assert.deepEqual(phone.data, before, "nothing on the phone is deleted while the server still holds data");
  assert.equal(server.count("DELETE /v3/devices"), 0, "the device is never deleted before its inboxes");

  // The cards were already withdrawn: the repeat gets 403 unknown_card for them, which is done.
  fail = false;
  await eraseAllData();
  // The partner's own device and inbox stay; this phone's are gone.
  for (const card of cards) {
    assert.equal(model.inboxes.has(card.inbox!.inboxIdHex), false);
  }
  assert.equal(model.devices.has(device.deviceIdHex), false);
  assert.deepEqual([...phone.data.keys()].filter((k) => k !== "schema"), []);
});

test("a device the server no longer knows (403 device_mismatch) counts as deleted", async () => {
  await phoneWithCards();
  model.devices.clear();
  await eraseAllData();
  assert.equal((await listCards()).length, 0);
});

test("a busy server on the last step throws and keeps everything on the phone", async () => {
  await phoneWithCards();
  server.handle("DELETE /v3/devices", () => ({ status: 503, body: { detail: "busy" } }));
  const before = new Map(phone.data);
  await assert.rejects(eraseAllData());
  assert.deepEqual(phone.data, before);
});

test("a wrong answer to a withdraw other than unknown_card stops the erase before any inbox goes", async () => {
  await phoneWithCards();
  server.handle("POST /v3/cards/withdraw", () => ({ status: 503, body: { detail: "busy" } }));
  await assert.rejects(eraseAllData());
  assert.equal(server.count("DELETE /v3/inboxes"), 0);
  assert.equal((await listCards()).length, 2);
});

test("a phone that never registered sends nothing and is wiped", async () => {
  await recordSentCampaign(T0);
  phone.data.set("settings.icon", "x");
  await eraseAllData();
  assert.equal(eraseRequests(0).length, 0);
  assert.deepEqual([...phone.data.keys()].filter((k) => k !== "schema"), ["sender.log"]);
});

test("saved alerts are erased with everything else", async () => {
  await phoneWithCards();
  const waiting = (await listCards()).find((c) => c.pairing === "waiting")!;
  server.handle("POST /v3/cards/alert", () => "network"); // it could not be left with the card
  await sendAlerts([waiting], "hiv", noHooks, T0);
  assert.ok([...phone.data.keys()].some((k) => k.startsWith("send.")));
  await eraseAllData();
  assert.equal([...phone.data.keys()].some((k) => k.startsWith("send")), false);
});
