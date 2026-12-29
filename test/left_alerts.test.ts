// An alert for a partner who has not scanned yet waits with the card; their scan brings it, and their
// phone holds it back for a while. Two phones and a model of the server.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { connectUrl } from "../src/crypto/contract";
import { randomToken } from "../src/crypto/random";
import { decryptMessage, encryptMessage, msgKey } from "../src/crypto/v3";
import {
  HOLD_MAX_MS,
  HOLD_MIN_MS,
  collectPartners,
  eraseAllData,
  pullInbox,
  retryPendingSends,
  scanCard,
  sendAlerts,
  type NotifyHooks,
  type PushInfo,
} from "../src/matching";
import { pepLine } from "../src/advice";
import { DAY_MS } from "../src/senderLimit";
import {
  getCard,
  listAlerts,
  listHeldAlerts,
  listPendingGroups,
  listPendingSends,
  loadSenderLog,
  saveTest,
  setStoreBackendForTesting,
} from "../src/storage/secureStore";
import { matchingServer, memoryStore, reset, setup, type FakeServer, type MatchingServer, type MemoryStore } from "./support";

let events: string[];
let server: FakeServer;
let model: MatchingServer;
let a: MemoryStore;
let b: MemoryStore;
let hookCalls: string[];

const hooks: NotifyHooks = {
  async afterFirstDelivery(sti) {
    hookCalls.push(sti);
  },
};
beforeEach(() => {
  ({ events, server, store: a } = setup());
  model = matchingServer(server);
  b = memoryStore(events);
  hookCalls = [];
});
afterEach(reset);

const push: PushInfo = { token: "ab".repeat(32), platform: "ios", lang: "en" };
const as = (phone: MemoryStore) => setStoreBackendForTesting(phone);
const T0 = Date.UTC(2026, 11, 29, 10, 0, 0);
const LEAVE = "POST /v3/cards/alert";
const NOTIFY = "POST /v3/notify";

/** A scans a card and reports `stis`; nobody else has scanned it. */
async function reported(...stis: string[]): Promise<Uint8Array> {
  const token = randomToken();
  as(a);
  const card = await scanCard(connectUrl(token), push, T0);
  for (const sti of stis) {
    assert.deepEqual(await sendAlerts([card], sti, hooks, T0), { sent: 0, left: 1, pending: 0, waiting: 0, expired: 0 });
  }
  return token;
}

test("the alert is left with the card, counts as sent on this phone, and holds nothing about the sender", async () => {
  const token = await reported("chlamydia");
  const [body] = server.bodies.get(LEAVE) as Record<string, string>[];
  assert.deepEqual(Object.keys(body!).sort(), ["payload", "pickup_secret", "route_id"]);
  assert.deepEqual(decryptMessage(msgKey(token), body!.payload!).sti, ["chlamydia"]);
  assert.equal(server.count(NOTIFY), 0);
  assert.equal((await listPendingSends()).length, 0);
  assert.equal((await listPendingGroups()).length, 0);
  assert.equal((await loadSenderLog(T0)).length, 1);
  assert.deepEqual(hookCalls, ["chlamydia"]);
});

test("the partner gets it without the sender's phone, between 2 and 24 hours after the scan", async () => {
  const token = await reported("chlamydia");
  as(b);
  const scan = T0 + 3 * DAY_MS;
  await scanCard(connectUrl(token), push, scan);
  assert.equal((await listAlerts()).length, 0, "nothing shows at the scan");
  const [held] = await listHeldAlerts();
  const due = new Date(held!.dueAt).getTime();
  assert.ok(due >= scan + HOLD_MIN_MS - 1000 && due <= scan + HOLD_MAX_MS);
  assert.ok(!JSON.stringify(held).includes("chlamydia"), "still locked");

  assert.equal((await pullInbox(due - 1000)).received.length, 0);
  const { received } = await pullInbox(due);
  assert.equal(received.length, 1);
  assert.equal(received[0]!.sti, "chlamydia");
  assert.equal(received[0]!.receivedAt, held!.dueAt, "dated when it was shown, not at the scan");
  assert.equal((await listHeldAlerts()).length, 0);
  assert.equal((await pullInbox(due + DAY_MS)).received.length, 0, "once only");
  assert.equal([...model.rows.values()].flatMap((r) => r.alerts).length, 0, "deleted on the server");
});

test("the delay is not always the same", async () => {
  const dues = new Set<string>();
  for (let i = 0; i < 5; i += 1) {
    const token = await reported("syphilis");
    a = memoryStore(events); // a new sender each time, so the sender limit is not reached
    as(memoryStore(events));
    await scanCard(connectUrl(token), push, T0);
    dues.add((await listHeldAlerts())[0]!.dueAt);
  }
  assert.ok(dues.size > 1);
});

/** A saved the card at `saved`, reports at `tap`; B scans at `scan`. Returns what B sees at the scan. */
async function lateScan(sti: string, tap: number, scan: number): Promise<{ token: Uint8Array; atOnce: boolean }> {
  const token = randomToken();
  as(a);
  const card = await scanCard(connectUrl(token), push, T0);
  await sendAlerts([card], sti, hooks, tap);
  as(b);
  await scanCard(connectUrl(token), push, scan);
  return { token, atOnce: (await listAlerts()).length === 1 };
}

// T0 is 10:00 UTC. The day A saved the card counts to its end, so the window closes 72 hours (or 14
// days) after the following midnight.
const HOUR = 3600_000;
const MIDNIGHT = T0 + 14 * HOUR;
for (const [sti, hours] of [["hiv", 72], ["mpox", 14 * 24]] as const) {
  test(`${sti}: at once while prevention can still help, with the line about it`, async () => {
    const scan = MIDNIGHT + (hours - 1) * HOUR;
    const { atOnce } = await lateScan(sti, T0 + HOUR, scan);
    assert.equal(atOnce, true);
    const [alert] = await listAlerts();
    assert.equal(alert!.contactBy, new Date(MIDNIGHT).toISOString());
    assert.notEqual(pepLine(sti, alert!.contactBy!, scan), null);
  });

  test(`${sti}: the usual delay when the window closed before the scan, and no such line`, async () => {
    const scan = MIDNIGHT + (hours + 1) * HOUR;
    const { atOnce } = await lateScan(sti, T0 + HOUR, scan);
    assert.equal(atOnce, false);
    const due = new Date((await listHeldAlerts())[0]!.dueAt).getTime();
    assert.ok(due >= scan + HOLD_MIN_MS - 1000);
    const { received } = await pullInbox(due);
    assert.equal(pepLine(sti, received[0]!.contactBy!, due), null, "although this phone scanned only hours ago");
  });

  test(`${sti}: a contact already too old when reported gets the delay, and the alert carries no day`, async () => {
    const tap = MIDNIGHT + (hours + 1) * HOUR;
    const { token, atOnce } = await lateScan(sti, tap, tap + HOUR);
    assert.equal(atOnce, false);
    const sentBody = (server.bodies.get(LEAVE) as { payload: string }[])[0]!;
    assert.equal(decryptMessage(msgKey(token), sentBody.payload).by, undefined);
    const { received } = await pullInbox(tap + 2 * DAY_MS);
    assert.equal(received[0]!.contactBy, null);
  });
}

test("other infections never carry the day, and wait even when recent", async () => {
  const { token, atOnce } = await lateScan("gonorrhoea", T0 + HOUR, T0 + 2 * HOUR);
  assert.equal(atOnce, false);
  const sentBody = (server.bodies.get(LEAVE) as { payload: string }[])[0]!;
  assert.equal(decryptMessage(msgKey(token), sentBody.payload).by, undefined);
});

test("two infections from one card share one delay", async () => {
  const token = await reported("chlamydia", "gonorrhoea");
  as(b);
  await scanCard(connectUrl(token), push, T0);
  const held = await listHeldAlerts();
  assert.equal(held.length, 2);
  assert.equal(held[0]!.dueAt, held[1]!.dueAt);
});

test("it is stored on the phone before the server is told to delete it", async () => {
  const token = await reported("chlamydia");
  as(b);
  events.length = 0;
  await scanCard(connectUrl(token), push, T0);
  const stored = events.findIndex((e) => e === "set held.index");
  assert.ok(stored >= 0 && stored < events.indexOf("POST /v3/cards/confirm"));
});

test("a scan whose answer was lost still brings the alert, once", async () => {
  const token = await reported("chlamydia");
  as(b);
  let lost = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const answer = await realFetch(url, init);
    if (new URL(String(url)).pathname === "/v3/cards" && !lost) {
      lost = true;
      throw new TypeError("lost");
    }
    return answer;
  }) as typeof fetch;
  await assert.rejects(scanCard(connectUrl(token), push, T0));
  assert.equal((await listHeldAlerts()).length, 0);
  assert.equal((await pullInbox(T0 + 1000)).joined, 1);
  assert.equal((await listHeldAlerts()).length, 1);
});

test("the partner scanned a moment earlier: it goes to their inbox in the same tap", async () => {
  const token = randomToken();
  as(a);
  const card = await scanCard(connectUrl(token), push, T0);
  as(b);
  await scanCard(connectUrl(token), push, T0);
  as(a);
  assert.deepEqual(await sendAlerts([card], "chlamydia", hooks, T0), { sent: 1, left: 0, pending: 0, waiting: 0, expired: 0 });
  assert.equal((await loadSenderLog(T0)).length, 1);
  as(b);
  assert.equal((await pullInbox(T0 + 1000)).received.length, 1);
});

test("a lost answer to leaving it, and a scan before the retry: the partner still sees one alert", async () => {
  const token = randomToken();
  as(a);
  const card = await scanCard(connectUrl(token), push, T0);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const answer = await realFetch(url, init);
    if (new URL(String(url)).pathname === "/v3/cards/alert") {
      throw new TypeError("lost");
    }
    return answer;
  }) as typeof fetch;
  assert.deepEqual(await sendAlerts([card], "chlamydia", hooks, T0), { sent: 0, left: 0, pending: 1, waiting: 0, expired: 0 });
  globalThis.fetch = realFetch;
  as(b);
  await scanCard(connectUrl(token), push, T0 + 1000);
  as(a);
  await collectPartners(T0 + 2000);
  assert.equal((await retryPendingSends(hooks, T0 + 3000)).sent, 1);
  as(b);
  assert.equal((await pullInbox(T0 + 4000)).received.length, 1);
  assert.equal((await pullInbox(T0 + 2 * DAY_MS)).received.length, 0);
  assert.equal((await listAlerts()).length, 1);
});

test("offline: it stays saved and the retry leaves it", async () => {
  as(a);
  const card = await scanCard(connectUrl(randomToken()), push, T0);
  const before = [...model.rows.values()][0]!;
  let down = true;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (down && new URL(String(url)).pathname === "/v3/cards/alert") {
      throw new TypeError("down");
    }
    return realFetch(url, init);
  }) as typeof fetch;
  assert.deepEqual(await sendAlerts([card], "hiv", hooks, T0), { sent: 0, left: 0, pending: 1, waiting: 0, expired: 0 });
  assert.equal((await loadSenderLog(T0)).length, 0, "not counted yet");
  down = false;
  assert.deepEqual(await retryPendingSends(hooks, T0 + DAY_MS), { status: "ok", sent: 0, left: 1, pending: 0 });
  assert.equal(before.alerts.length, 1);
});

test("Delete my data takes back an alert nobody collected, and removes held ones", async () => {
  const token = await reported("chlamydia");
  await eraseAllData();
  assert.equal(model.rows.size, 0);
  const second = await reported("chlamydia");
  as(b);
  await scanCard(connectUrl(second), push, T0);
  assert.equal((await listHeldAlerts()).length, 1);
  await eraseAllData();
  assert.deepEqual([...b.data.keys()].filter((k) => k.startsWith("held")), []);
  assert.ok(token);
});

test("junk left with a card is ignored", async () => {
  const token = await reported();
  [...model.rows.values()][0]!.alerts = ["A".repeat(380), encryptMessage(msgKey(randomToken()), ["hiv"], "2026-12-29")];
  as(b);
  await scanCard(connectUrl(token), push, T0);
  assert.equal((await listHeldAlerts()).length + (await listAlerts()).length, 0);
});

test("a stored test that came too soon after the contact is not mentioned when the alert arrives; a late enough one is", async () => {
  for (const [days, kind] of [[2, undefined], [40, "negative"]] as const) {
    const token = randomToken();
    as((a = memoryStore(events)));
    const card = await scanCard(connectUrl(token), push, T0);
    as((b = memoryStore(events)));
    await scanCard(connectUrl(token), push, T0);
    await saveTest("gonorrhoea", "negative", new Date(T0 + days * DAY_MS).toISOString());
    as(a);
    await collectPartners(T0);
    await sendAlerts([card], "gonorrhoea", hooks, T0 + 41 * DAY_MS);
    as(b);
    const { received } = await pullInbox(T0 + 41 * DAY_MS);
    assert.equal(received[0]!.testCheck?.kind, kind);
  }
});
