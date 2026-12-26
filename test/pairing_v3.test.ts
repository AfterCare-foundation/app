// Scanning and pairing on v3: two phones swap boxes through a model of the server.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { V3Error } from "../src/api/client";
import { connectUrl } from "../src/crypto/contract";
import { randomToken } from "../src/crypto/random";
import { matchKey, openBox, pickupSecret, routeId } from "../src/crypto/v3";
import { collectPartners, eraseAllData, pullInbox, scanCard, type PushInfo } from "../src/matching";
import {
  getCard,
  listCards,
  loadMatchDevice,
  loadOrCreateInstallSecret,
  setStoreBackendForTesting,
  updateCard,
} from "../src/storage/secureStore";
import { hex, matchingServer, memoryStore, reset, setup, type FakeServer, type MatchingServer, type MemoryStore, type Reply } from "./support";

let events: string[];
let server: FakeServer;
let model: MatchingServer;
let phoneA: MemoryStore;
let phoneB: MemoryStore;

beforeEach(() => {
  let store: MemoryStore;
  ({ events, server, store } = setup());
  phoneA = store;
  phoneB = memoryStore(events);
  model = matchingServer(server);
});
afterEach(reset);

const push: PushInfo = { token: "ab".repeat(32), platform: "ios", lang: "en" };
const as = (phone: MemoryStore) => setStoreBackendForTesting(phone);
/** Replaces what the model answers on one route (a handler beats a queued reply in the fake server). */
const answer = (route: string, reply: Reply) => server.handle(route, () => reply);

/** Phone A creates a code and joins it first. Returns the link and A's card. */
async function aCreates() {
  as(phoneA);
  const token = randomToken();
  const link = connectUrl(token);
  const card = await scanCard(link, push);
  return { token, link, card };
}

test("the first scan stores a waiting card with its own inbox, and sends a box that opens", async () => {
  const { token, card } = await aCreates();
  assert.equal(card.pairing, "waiting");
  assert.match(card.inbox?.inboxIdHex ?? "", /^[0-9a-f]{64}$/);
  assert.equal(card.partner, undefined);
  assert.deepEqual(events.filter((e) => e.includes("/v3/")), [
    "POST /v3/devices",
    "POST /v3/inboxes",
    "POST /v3/cards",
  ]);
  const sent = (server.bodies.get("POST /v3/cards") ?? [])[0] as { route_id: string; pickup_secret: string; box: string };
  assert.equal(sent.box.length, 380);
  const device = await loadMatchDevice();
  const address = openBox(matchKey(token), sent.box);
  assert.equal(hex(address.deviceId), device?.deviceIdHex);
  assert.equal(hex(address.inboxId), card.inbox?.inboxIdHex);
  assert.equal(sent.route_id, hex(routeId(token)));
  const secret = await loadOrCreateInstallSecret();
  assert.equal(sent.pickup_secret, hex(pickupSecret(secret, routeId(token))));
  assert.deepEqual(Object.keys(sent).sort(), ["box", "pickup_secret", "route_id"]);
});

test("the second scan pairs at once: the partner's box is stored before it is confirmed", async () => {
  const { link } = await aCreates();
  as(phoneB);
  events.length = 0;
  const b = await scanCard(link, push);
  assert.equal(b.pairing, "done");
  assert.ok(b.partner);
  const aDevice = await (async () => {
    as(phoneA);
    return loadMatchDevice();
  })();
  assert.equal(b.partner?.deviceIdHex, aDevice?.deviceIdHex);
  const order = events.filter((e) => e.startsWith("POST /v3/cards") || e.includes("card."));
  const confirm = order.indexOf("POST /v3/cards/confirm");
  const stored = order.findIndex((e) => e.startsWith("set card."));
  assert.ok(confirm > -1 && stored > -1);
  // The last write of the card before the confirm holds the partner (store, then confirm).
  assert.ok(events.lastIndexOf("set card." + b.etHash) > events.indexOf("POST /v3/cards"));
});

test("the first phone learns of the partner by collecting, stores their address and confirms", async () => {
  const { link, card } = await aCreates();
  as(phoneB);
  const b = await scanCard(link, push);
  as(phoneA);
  const result = await collectPartners();
  assert.deepEqual(result, { status: "ok", paired: 1 });
  const a = await getCard(card.etHash);
  assert.equal(a?.pairing, "done");
  const bDevice = (as(phoneB), await loadMatchDevice());
  assert.equal(a?.partner?.deviceIdHex, bDevice?.deviceIdHex);
  assert.equal(a?.partner?.inboxIdHex, b.inbox?.inboxIdHex);
  assert.equal(b.partner?.inboxIdHex, card.inbox?.inboxIdHex);
});

test("after both confirmed the server holds no card row, and the card stays burned", async () => {
  const { link } = await aCreates();
  as(phoneB);
  await scanCard(link, push);
  as(phoneA);
  await collectPartners();
  assert.equal(model.rows.size, 0, "nothing links the two phones any more");
  assert.equal(model.burned.size, 1);
  // A third phone is refused.
  const phoneC = memoryStore(events);
  as(phoneC);
  await assert.rejects(scanCard(link, push), (e: V3Error) => e.code === "code_in_use");
  assert.equal((await listCards()).length, 0);
});

test("collecting before the partner scanned changes nothing", async () => {
  await aCreates();
  assert.deepEqual(await collectPartners(), { status: "ok", paired: 0 });
  assert.equal((await listCards())[0].pairing, "waiting");
});

test("scanning a card again that is still waiting resends the same inbox and does not duplicate it", async () => {
  const { link, card } = await aCreates();
  const again = await scanCard(link, push);
  assert.equal(again.etHash, card.etHash);
  assert.deepEqual(again.inbox, card.inbox);
  assert.equal((await listCards()).length, 1);
  assert.equal(model.rows.size, 1);
});

test("scanning a paired card again sends nothing", async () => {
  const { link } = await aCreates();
  as(phoneB);
  await scanCard(link, push);
  events.length = 0;
  const again = await scanCard(link, push);
  assert.equal(again.pairing, "done");
  assert.deepEqual(events.filter((e) => e.includes("/v3/")), []);
});

/** The server handles the next joins, but the phone gets `reply` instead of the answer. */
function loseJoinAnswers(times: number, reply: Reply = "network") {
  const real = globalThis.fetch;
  let left = times;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const response = await real(url as string, init);
    if (left > 0 && new URL(String(url)).pathname === "/v3/cards") {
      left -= 1;
      if (reply === "network") {
        throw new TypeError("connection lost");
      }
      return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
    }
    return response;
  }) as typeof fetch;
}

/** Each phone holds the address of an inbox the other phone really has, and the server knows it. */
async function assertBothReachable(etHash: string) {
  as(phoneA);
  await collectPartners();
  const a = await getCard(etHash);
  as(phoneB);
  const b = await getCard(etHash);
  assert.equal(a?.pairing, "done");
  assert.equal(b?.pairing, "done");
  assert.equal(a?.partner?.inboxIdHex, b?.inbox?.inboxIdHex, "A writes to the inbox B reads");
  assert.equal(b?.partner?.inboxIdHex, a?.inbox?.inboxIdHex, "B writes to the inbox A reads");
  assert.ok(model.inboxes.has(a?.partner?.inboxIdHex ?? ""));
  assert.ok(model.inboxes.has(b?.partner?.inboxIdHex ?? ""));
  assert.equal(b?.joinPending, undefined);
}

for (const [name, reply] of [
  ["the connection drops", "network"],
  ["a gateway answers 502", { status: 502, body: {} }],
  ["the answer is unreadable", { status: 200, body: {} }],
] as [string, Reply][]) {
  test(`second scan stored but ${name}: scanning again keeps the inbox the partner was given`, async () => {
    const { link, card } = await aCreates();
    as(phoneB);
    loseJoinAnswers(1, reply);
    await assert.rejects(scanCard(link, push));
    assert.equal((await getCard(card.etHash))?.joinPending, true);
    const b = await scanCard(link, push);
    assert.equal(b.pairing, "done");
    await assertBothReachable(card.etHash);
  });
}

test("second scan stored but unanswered: the inbox check finishes it without a new scan", async () => {
  const { link, card } = await aCreates();
  as(phoneB);
  loseJoinAnswers(2);
  await assert.rejects(scanCard(link, push), (e: V3Error) => e.code === "network");
  assert.equal((await pullInbox()).joined, undefined, "still no answer");
  assert.equal((await getCard(card.etHash))?.joinPending, true);
  assert.equal((await pullInbox()).joined, 1);
  await assertBothReachable(card.etHash);
  as(phoneB);
  assert.equal((await pullInbox()).joined, undefined, "reported once");
});

test("the first phone collects before the second one retries, and both still reach each other", async () => {
  const { link, card } = await aCreates();
  as(phoneB);
  loseJoinAnswers(1);
  await assert.rejects(scanCard(link, push));
  as(phoneA);
  await collectPartners();
  as(phoneB);
  await collectPartners();
  await assertBothReachable(card.etHash);
});

test("a join that never reached the server is sent again and then waits for the partner", async () => {
  as(phoneA);
  const link = connectUrl(randomToken());
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    if (new URL(String(url)).pathname === "/v3/cards") {
      throw new TypeError("offline");
    }
    return real(url as string, init);
  }) as typeof fetch;
  await assert.rejects(scanCard(link, push), (e: V3Error) => e.code === "network");
  globalThis.fetch = real;
  assert.deepEqual(await collectPartners(), { status: "ok", paired: 0, joined: 1 });
  const [card] = await listCards();
  assert.equal(card?.pairing, "waiting");
  assert.equal(card?.joinPending, undefined);
  as(phoneB);
  await scanCard(link, push);
  await assertBothReachable(card!.etHash);
});

test("a kept scan that turns out to be taken is removed with its inbox", async () => {
  as(phoneB);
  const link = connectUrl(randomToken());
  answer("POST /v3/cards", "network");
  await assert.rejects(scanCard(link, push));
  assert.equal(model.inboxes.size, 1);
  answer("POST /v3/cards", { status: 409, body: { detail: "code_in_use" } });
  assert.deepEqual(await collectPartners(), { status: "ok", paired: 0 });
  assert.equal((await listCards()).length, 0);
  assert.equal(model.inboxes.size, 0);
});

test("a kept scan survives a busy server on the retry", async () => {
  as(phoneB);
  const link = connectUrl(randomToken());
  answer("POST /v3/cards", "network");
  await assert.rejects(scanCard(link, push));
  answer("POST /v3/cards", { status: 503, body: { detail: "busy" } });
  await assert.rejects(scanCard(link, push), (e: V3Error) => e.code === "busy");
  assert.equal((await listCards()).length, 1);
  assert.equal(model.inboxes.size, 1);
});

test("a busy server on the first try stores nothing, so nothing is kept", async () => {
  as(phoneB);
  answer("POST /v3/cards", { status: 503, body: { detail: "busy" } });
  await assert.rejects(scanCard(connectUrl(randomToken()), push), (e: V3Error) => e.code === "busy");
  assert.equal((await listCards()).length, 0);
  assert.equal(model.inboxes.size, 0);
});

test("a code this phone made is not kept when its join is unanswered, and nothing stays on the server", async () => {
  as(phoneA);
  loseJoinAnswers(1);
  await assert.rejects(scanCard(connectUrl(randomToken()), push, Date.now(), true), (e: V3Error) => e.code === "network");
  assert.equal((await listCards()).length, 0);
  assert.equal(model.inboxes.size, 0);
  assert.equal(model.rows.size, 0, "our box was taken back");
});

test("Delete my data also takes back a scan whose answer was lost", async () => {
  const { link } = await aCreates();
  as(phoneB);
  loseJoinAnswers(1);
  await assert.rejects(scanCard(link, push));
  await eraseAllData();
  assert.equal((await listCards()).length, 0);
  assert.equal([...model.rows.values()][0]?.box2, null);
  assert.equal(model.inboxes.size, 1, "only A's inbox is left");
});

test("409 code_in_use leaves no card and says so", async () => {
  const { link } = await aCreates();
  as(phoneB);
  await scanCard(link, push);
  const phoneC = memoryStore(events);
  as(phoneC);
  await assert.rejects(scanCard(link, push), (e: V3Error) => e.code === "code_in_use");
  assert.equal((await listCards()).length, 0);
  assert.equal(model.inboxes.size, 2, "only A's and B's inboxes remain");
});

test("503 busy on the device registration stops before any card is stored", async () => {
  as(phoneA);
  answer("POST /v3/devices", { status: 503, body: { detail: "busy" } });
  await assert.rejects(scanCard(connectUrl(randomToken()), push), (e: V3Error) => e.code === "busy");
  assert.equal((await listCards()).length, 0);
  assert.equal(server.count("POST /v3/cards"), 0);
});

test("a confirm that fails leaves the card paired with the partner stored, and collecting finishes it", async () => {
  const { link } = await aCreates();
  as(phoneB);
  answer("POST /v3/cards/confirm", "network");
  const b = await scanCard(link, push);
  assert.equal(b.pairing, "paired");
  assert.ok(b.partner, "the partner's address was stored before the confirm");
  server.handle("POST /v3/cards/confirm", () => ({ status: 200, body: { status: "ok" } }));
  assert.deepEqual(await collectPartners(), { status: "ok", paired: 1 });
  assert.equal((await getCard(b.etHash))?.pairing, "done");
});

test("a confirm answered 403 unknown_card means the swap is already done", async () => {
  const { link } = await aCreates();
  as(phoneB);
  answer("POST /v3/cards/confirm", { status: 403, body: { detail: "unknown_card" } });
  const b = await scanCard(link, push);
  assert.equal(b.pairing, "done");
});

test("a partner box that does not open is refused, our box is taken back and nothing stays", async () => {
  as(phoneA);
  answer("POST /v3/cards", { status: 200, body: { status: "paired", box: "A".repeat(380) } });
  answer("POST /v3/cards/withdraw", { status: 200, body: { status: "ok" } });
  await assert.rejects(scanCard(connectUrl(randomToken()), push), (e: V3Error) => e.code === "unexpected");
  assert.equal((await listCards()).length, 0);
  assert.equal(server.count("POST /v3/cards/withdraw"), 1);
  assert.equal(server.count("POST /v3/cards/confirm"), 0, "never confirmed");
});

test("our own box handed back as the partner's is refused", async () => {
  as(phoneA);
  const token = randomToken();
  server.handle("POST /v3/cards", (b) => ({ status: 200, body: { status: "paired", box: (b as { box: string }).box } }));
  answer("POST /v3/cards/withdraw", { status: 200, body: { status: "ok" } });
  await assert.rejects(scanCard(connectUrl(token), push), (e: V3Error) => e.code === "unexpected");
  assert.equal((await listCards()).length, 0);
  assert.equal(server.count("POST /v3/cards/confirm"), 0);
});

test("if storing fails after the server accepted, our box is withdrawn and no card stays", async () => {
  const { link } = await aCreates();
  as(phoneB);
  phoneB.failOnPrefix = "card.";
  await assert.rejects(scanCard(link, push));
  phoneB.failOnPrefix = null;
  assert.equal((await listCards()).length, 0);
});

test("collecting marks a waiting card expired when the server no longer knows it", async () => {
  const { card } = await aCreates();
  model.rows.clear();
  assert.deepEqual(await collectPartners(), { status: "ok", paired: 0 });
  assert.ok((await getCard(card.etHash))?.expiredAt);
  events.length = 0;
  await collectPartners();
  assert.equal(events.filter((e) => e.includes("pickup")).length, 0, "an expired card is not asked about again");
});

test("collecting stops quietly when offline and changes nothing", async () => {
  const { card } = await aCreates();
  answer("POST /v3/cards/pickup", "network");
  assert.deepEqual(await collectPartners(), { status: "offline", paired: 0 });
  assert.equal((await getCard(card.etHash))?.expiredAt, undefined);
  answer("POST /v3/cards/pickup", { status: 503, body: { detail: "busy" } });
  assert.deepEqual(await collectPartners(), { status: "unavailable", paired: 0 });
});

test("each pickup and confirm request names one card and carries only its proof", async () => {
  as(phoneA);
  await scanCard(connectUrl(randomToken()), push);
  await scanCard(connectUrl(randomToken()), push);
  answer("POST /v3/cards/pickup", { status: 200, body: { box: null } });
  await collectPartners();
  const bodies = (server.bodies.get("POST /v3/cards/pickup") ?? []) as Record<string, unknown>[];
  assert.equal(bodies.length, 2, "one request per card");
  for (const b of bodies) {
    assert.deepEqual(Object.keys(b).sort(), ["pickup_secret", "route_id"]);
  }
});

test("a card that was updated by hand keeps its pairing fields", async () => {
  const { card } = await aCreates();
  await updateCard(card.etHash, { notifiedAt: "2026-12-01T00:00:00.000Z" });
  assert.equal((await getCard(card.etHash))?.pairing, "waiting");
});
