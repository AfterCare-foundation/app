// The v2 inbox: real storage, real client, stubbed fetch. No test prints a key, box or message.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { connectUrl, credentialHex, pushIdHash } from "../src/crypto/contract";
import { randomCredential, randomMessageId, randomNonce, randomToken } from "../src/crypto/random";
import {
  boxKey,
  encryptMessageWithNonceForTesting,
  makeKeyBox,
  msgKey,
  routeId,
  slotSecret,
} from "../src/crypto/v2";
import { joinCard, pullInboxV2 } from "../src/routing";
import {
  listAlerts,
  listCards,
  loadOrCreateInstallSecret,
  loadPartnerKey,
  loadUsageFlags,
  saveCard,
  saveCutover,
  saveDevice,
} from "../src/storage/secureStore";
import { hex, reset, setup, type FakeServer, type MemoryStore } from "./support";

let events: string[];
let server: FakeServer;
let store: MemoryStore;

beforeEach(async () => {
  ({ events, server, store } = setup());
  await saveCutover({ step: "done", notice: false }); // seeded cards are v2 cards
});
afterEach(reset);

interface TestCard {
  token: Uint8Array;
  hash: string;
  routeHex: string;
}

async function addCard(): Promise<TestCard> {
  const token = randomToken();
  const saved = await saveCard(token);
  return { token, hash: saved.etHash, routeHex: hex(routeId(token)) };
}

const message = (c: TestCard, sti = "chlamydia", id: Uint8Array = randomMessageId()) =>
  encryptMessageWithNonceForTesting(msgKey(c.token), [sti], "2026-11-01", id, randomNonce());

interface InboxBody {
  cards: { route_id: string; slot_secret: string }[];
  first_open_today?: boolean;
  first_open_this_month?: boolean;
}
const inboxCalls = () => (server.bodies.get("POST /v2/inbox") ?? []) as InboxBody[];
const keyConfirms = () => (server.bodies.get("POST /v2/keys/confirm") ?? []) as { cards: unknown[] }[];

type Entry = { route_id: string; connected: boolean; partner_key_box: string | null };
const reply = (notifications: { id: string; enc: string }[], cards: Entry[]) => ({
  status: 200,
  body: { notifications, cards },
});
const okConfirm = { status: 200, body: { status: "ok", deleted: 1 } };

test("a partner key is stored before its confirm, one card per confirm request", async () => {
  const a = await addCard();
  const b = await addCard();
  const keyA = randomCredential();
  const keyB = randomCredential();
  server.on(
    "POST /v2/inbox",
    reply(
      [],
      [
        { route_id: a.routeHex, connected: true, partner_key_box: makeKeyBox(boxKey(a.token), keyA) },
        { route_id: b.routeHex, connected: true, partner_key_box: makeKeyBox(boxKey(b.token), keyB) },
      ],
    ),
  );
  server.on("POST /v2/keys/confirm", { status: 200, body: { status: "ok" } });

  const pull = await pullInboxV2();
  assert.equal(pull.status, "ok");
  assert.equal(pull.stats.keysStored, 2);
  assert.deepEqual(await loadPartnerKey(a.hash), keyA);
  assert.deepEqual(await loadPartnerKey(b.hash), keyB);

  assert.equal(keyConfirms().length, 2);
  assert.ok(keyConfirms().every((x) => x.cards.length === 1));
  const firstConfirm = events.indexOf("POST /v2/keys/confirm");
  const secondConfirm = events.indexOf("POST /v2/keys/confirm", firstConfirm + 1);
  const wrote = (h: string) => events.indexOf(`set v2pk.${h}`);
  assert.ok(wrote(a.hash) >= 0 && wrote(a.hash) < firstConfirm);
  assert.ok(wrote(b.hash) >= 0 && wrote(b.hash) < secondConfirm);
});

test("if the key cannot be stored, there is no confirm", async () => {
  const a = await addCard();
  store.failOnPrefix = "v2pk.";
  server.on(
    "POST /v2/inbox",
    reply([], [{ route_id: a.routeHex, connected: true, partner_key_box: makeKeyBox(boxKey(a.token), randomCredential()) }]),
  );
  server.on("POST /v2/keys/confirm", { status: 200, body: { status: "ok" } });
  const pull = await pullInboxV2();
  assert.equal(pull.status, "ok");
  assert.equal(server.count("POST /v2/keys/confirm"), 0);
  assert.equal(await loadPartnerKey(a.hash), null);
});

test("a box that does not open is neither stored nor confirmed, and the rest of the pull goes on", async () => {
  const a = await addCard();
  const wrongBox = makeKeyBox(boxKey(randomToken()), randomCredential());
  for (const box of [wrongBox, "A".repeat(380)]) {
    server.on(
      "POST /v2/inbox",
      reply([{ id: "m1", enc: message(a) }], [{ route_id: a.routeHex, connected: true, partner_key_box: box }]),
    );
    server.on("POST /v2/inbox/confirm", okConfirm);
    const pull = await pullInboxV2();
    assert.equal(pull.status, "ok");
    assert.equal(pull.stats.keysUnreadable, 1);
  }
  assert.equal(await loadPartnerKey(a.hash), null);
  assert.ok(!events.some((e) => e.startsWith("set v2pk.")));
  assert.equal(server.count("POST /v2/keys/confirm"), 0);
  assert.equal((await listAlerts()).length, 1, "the message was still saved");
  assert.equal(server.count("POST /v2/inbox/confirm"), 2, "the message is confirmed in both pulls; the repeat is not saved twice");
});

test("a box seen again overwrites the stored key and is confirmed again", async () => {
  const a = await addCard();
  const first = randomCredential();
  const second = randomCredential();
  server.on("POST /v2/keys/confirm", { status: 200, body: { status: "ok" } });
  for (const key of [first, second]) {
    server.on("POST /v2/inbox", reply([], [{ route_id: a.routeHex, connected: true, partner_key_box: makeKeyBox(boxKey(a.token), key) }]));
    await pullInboxV2();
  }
  assert.deepEqual(await loadPartnerKey(a.hash), second);
  assert.equal(server.count("POST /v2/keys/confirm"), 2);
});

test("one expired card does not break the inbox: probe, mark, retry without it", async () => {
  const a = await addCard();
  const b = await addCard();
  const secret = await loadOrCreateInstallSecret();
  const refB = { route_id: b.routeHex, slot_secret: hex(slotSecret(secret, routeId(b.token))) };
  server.handle("POST /v2/inbox", (raw) => {
    const body = raw as InboxBody;
    if (body.cards.some((c) => c.route_id === refB.route_id)) {
      return { status: 403, body: { detail: "unknown_card" } };
    }
    return reply([{ id: "m1", enc: message(a) }], [{ route_id: a.routeHex, connected: true, partner_key_box: null }]);
  });
  server.on("POST /v2/inbox/confirm", okConfirm);

  const pull = await pullInboxV2(Date.parse("2026-11-05T10:00:00Z"));
  assert.equal(pull.status, "ok");
  assert.equal(pull.received.length, 1);
  const cards = await listCards();
  assert.equal(cards.find((c) => c.etHash === b.hash)?.expiredAt, "2026-11-05T10:00:00.000Z");
  assert.equal(cards.find((c) => c.etHash === a.hash)?.expiredAt, undefined);

  const calls = inboxCalls();
  // full request (403), probe A, probe B (403), retry with A only
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[1]!.cards.length, 1);
  assert.deepEqual(calls[3]!.cards.length, 1);
  assert.equal(calls[3]!.cards[0]!.route_id, a.routeHex);
  assert.ok(!("first_open_today" in calls[1]!), "probes carry no flags");
  assert.equal(calls[0]!.first_open_today, true);
  assert.equal(calls[3]!.first_open_today, true, "the retry carries the flags");
  assert.equal((await loadUsageFlags()).day, "2026-11-05");

  await pullInboxV2(Date.parse("2026-11-05T11:00:00Z"));
  assert.equal(inboxCalls().length, 5, "the next pull is one request, A only");
  assert.equal(inboxCalls()[4]!.cards.length, 1);
});

test("a 403 that no probe explains is unavailable and marks nothing", async () => {
  await addCard();
  server.handle("POST /v2/inbox", (raw) =>
    (raw as InboxBody).cards.length > 1 ? { status: 403, body: { detail: "unknown_card" } } : reply([], []),
  );
  await addCard();
  const pull = await pullInboxV2();
  assert.equal(pull.status, "unavailable");
  assert.ok((await listCards()).every((c) => c.expiredAt === undefined));
});

test("usage flags: once per UTC day and per UTC month, only after success", async () => {
  await addCard();
  server.on("POST /v2/inbox", reply([], []));
  const pullAt = (iso: string) => pullInboxV2(Date.parse(iso));

  await pullAt("2026-11-05T08:00:00Z");
  await pullAt("2026-11-05T23:59:00Z");
  await pullAt("2026-11-06T00:01:00Z");
  await pullAt("2026-12-01T00:01:00Z");
  const calls = inboxCalls();
  const flagsOf = (c: InboxBody) => [c.first_open_today === true, c.first_open_this_month === true];
  assert.deepEqual(flagsOf(calls[0]!), [true, true]);
  assert.deepEqual(flagsOf(calls[1]!), [false, false]);
  assert.deepEqual(flagsOf(calls[2]!), [true, false]);
  assert.deepEqual(flagsOf(calls[3]!), [true, true]);
});

test("a network failure leaves the usage flags due", async () => {
  await addCard();
  server.on("POST /v2/inbox", "network", reply([], []));
  const failed = await pullInboxV2(Date.parse("2026-11-05T08:00:00Z"));
  assert.equal(failed.status, "offline");
  assert.equal((await loadUsageFlags()).day, null);
  await pullInboxV2(Date.parse("2026-11-05T08:05:00Z"));
  assert.equal(inboxCalls()[1]!.first_open_today, true);
  assert.equal((await loadUsageFlags()).day, "2026-11-05");
});

test("flags are marked sent once /v2/inbox answers 200, even if the confirm then fails", async () => {
  const a = await addCard();
  server.on(
    "POST /v2/inbox",
    reply([{ id: "m1", enc: message(a) }], []),
    reply([], []),
  );
  server.on("POST /v2/inbox/confirm", "network", okConfirm);
  const failed = await pullInboxV2(Date.parse("2026-11-05T08:00:00Z"));
  assert.equal(failed.status, "offline");
  assert.equal((await loadUsageFlags()).day, "2026-11-05");
  await pullInboxV2(Date.parse("2026-11-05T08:05:00Z"));
  assert.equal(inboxCalls()[0]!.first_open_today, true);
  assert.ok(!("first_open_today" in inboxCalls()[1]!), "the flag is not repeated");
});

test("if every card answers 403, no flag-bearing request succeeded and the flags stay due", async () => {
  await addCard();
  server.on("POST /v2/inbox", { status: 403, body: { detail: "unknown_card" } });
  const pull = await pullInboxV2(Date.parse("2026-11-05T08:00:00Z"));
  assert.equal(pull.status, "ok");
  const flags = await loadUsageFlags();
  assert.equal(flags.day, null);
  assert.equal(flags.month, null);
});

test("a network failure on the key confirm does not stop the messages", async () => {
  const a = await addCard();
  const partnerKey = randomCredential();
  server.on(
    "POST /v2/inbox",
    reply([{ id: "m1", enc: message(a) }], [{ route_id: a.routeHex, connected: true, partner_key_box: makeKeyBox(boxKey(a.token), partnerKey) }]),
  );
  server.on("POST /v2/keys/confirm", "network");
  server.on("POST /v2/inbox/confirm", okConfirm);
  const pull = await pullInboxV2();
  assert.equal(pull.status, "ok");
  assert.equal(pull.received.length, 1);
  assert.equal(server.count("POST /v2/inbox/confirm"), 1);
});

test("the same message id and infection through two cards is one alert", async () => {
  const a = await addCard();
  const b = await addCard();
  const id = randomMessageId();
  server.on(
    "POST /v2/inbox",
    reply(
      [
        { id: "m1", enc: message(a, "chlamydia", id) },
        { id: "m2", enc: message(b, "chlamydia", id) },
      ],
      [],
    ),
  );
  server.on("POST /v2/inbox/confirm", okConfirm);
  const pull = await pullInboxV2();
  assert.equal((await listAlerts()).length, 1);
  assert.equal(pull.stats.confirmed, 2, "both are confirmed so the server drops them");
  const confirmBody = (server.bodies.get("POST /v2/inbox/confirm") ?? [])[0] as { ids: string[] };
  assert.deepEqual(confirmBody.ids, ["m1", "m2"]);
});

test("saved alerts are confirmed only after they are stored", async () => {
  const a = await addCard();
  server.on("POST /v2/inbox", reply([{ id: "m1", enc: message(a) }], []));
  server.on("POST /v2/inbox/confirm", okConfirm);
  await pullInboxV2();
  assert.ok(events.findIndex((e) => e.startsWith("set alert.")) < events.indexOf("POST /v2/inbox/confirm"));
});

test("connected comes from the response and is stored", async () => {
  const a = await addCard();
  server.on("POST /v2/inbox", reply([], [{ route_id: a.routeHex, connected: true, partner_key_box: null }]));
  await pullInboxV2();
  assert.equal((await listCards())[0]!.connected, true);
});

test("while the cutover is pending: offline and no /v2 call", async () => {
  await seedV1Device();
  await saveCutover({ step: "delete", notice: false });
  await addCard();
  server.on("DELETE /subscribe", "network");
  const pull = await pullInboxV2();
  assert.equal(pull.status, "offline");
  assert.ok(!events.some((e) => e.includes("/v2/")));
});

test("a pull that finishes the cutover says so", async () => {
  await seedV1Device();
  await saveCutover({ step: "delete", notice: false });
  server.on("DELETE /subscribe", { status: 200 });
  const pull = await pullInboxV2();
  assert.equal(pull.cutoverFinished, true);
  assert.equal(pull.status, "ok");
  assert.equal(server.count("POST /v2/inbox"), 0, "no cards left, no request");
});

test("101 cards: two requests, each confirm carries its own group's cards", async () => {
  const cards: TestCard[] = [];
  for (let i = 0; i < 101; i += 1) {
    cards.push(await addCard());
  }
  server.handle("POST /v2/inbox", (raw) => {
    const body = raw as InboxBody;
    const owner = cards.find((c) => c.routeHex === body.cards[0]!.route_id)!;
    return reply([{ id: `m-${body.cards.length}`, enc: message(owner, `sti${body.cards.length}`) }], []);
  });
  server.on("POST /v2/inbox/confirm", okConfirm);
  const pull = await pullInboxV2();
  assert.equal(pull.status, "ok");
  assert.deepEqual(inboxCalls().map((c) => c.cards.length), [100, 1]);
  assert.ok(!("first_open_today" in inboxCalls()[1]!), "flags go on the first group only");
  const confirms = (server.bodies.get("POST /v2/inbox/confirm") ?? []) as { cards: unknown[]; ids: string[] }[];
  assert.deepEqual(confirms.map((c) => c.cards.length), [100, 1]);
  assert.deepEqual(confirms.map((c) => c.ids), [["m-100"], ["m-1"]]);
});

test("a scan and a pull started together keep both flag updates", async () => {
  await addCard();
  server.on("POST /v2/inbox", reply([], []));
  server.on("POST /v2/slots", { status: 200, body: { status: "ok" } });
  await Promise.all([
    joinCard(connectUrl(randomToken()), { pushToken: "a".repeat(64), platform: "ios", lang: "en" }),
    pullInboxV2(Date.parse("2026-11-05T08:00:00Z")),
  ]);
  const flags = await loadUsageFlags();
  assert.equal(flags.newInstall, "sent");
  assert.equal(flags.day, "2026-11-05");
  assert.equal(flags.month, "2026-11");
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

test("anti-spam: a fourth message from one card within 24 hours is dropped but confirmed", async () => {
  const a = await addCard();
  const b = await addCard();
  const stis = ["chlamydia", "gonorrhea", "syphilis", "hiv"];
  server.on(
    "POST /v2/inbox",
    reply(
      [
        ...stis.map((sti, i) => ({ id: `a${i}`, enc: message(a, sti) })),
        { id: "b0", enc: message(b, "hiv") },
      ],
      [],
    ),
  );
  server.on("POST /v2/inbox/confirm", okConfirm);
  const pull = await pullInboxV2();
  const alerts = await listAlerts();
  assert.equal(alerts.filter((x) => x.etHash === a.hash).length, 3, "card a is capped at 3");
  assert.equal(alerts.filter((x) => x.etHash === b.hash).length, 1, "another card is not affected");
  assert.equal(pull.stats.confirmed, 5, "the dropped message is confirmed so it does not come back");
});

test("anti-spam: the window reopens after 24 hours", async () => {
  const a = await addCard();
  server.on("POST /v2/inbox", reply([{ id: "m1", enc: message(a, "chlamydia") }, { id: "m2", enc: message(a, "gonorrhea") }, { id: "m3", enc: message(a, "syphilis") }], []));
  server.on("POST /v2/inbox/confirm", okConfirm);
  await pullInboxV2();
  server.on("POST /v2/inbox", reply([{ id: "m4", enc: message(a, "hiv") }], []));
  await pullInboxV2();
  assert.equal((await listAlerts()).length, 3, "still inside the window");
  server.on("POST /v2/inbox", reply([{ id: "m5", enc: message(a, "hiv") }], []));
  await pullInboxV2(Date.now() + 25 * 60 * 60 * 1000);
  assert.equal((await listAlerts()).length, 4, "25 hours later it is shown");
});
