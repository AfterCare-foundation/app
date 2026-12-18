// The v3 inbox: real storage, real client, a model of the server. No test prints a key or message.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { connectUrl } from "../src/crypto/contract";
import { randomMessageId, randomNonce, randomToken } from "../src/crypto/random";
import { encryptMessage, encryptMessageWithNonceForTesting, msgKey } from "../src/crypto/v3";
import { pullInbox, scanCard, type PushInfo } from "../src/matching";
import {
  cardToken,
  getCard,
  listAlerts,
  listCards,
  loadUsageFlags,
  type CardRecord,
} from "../src/storage/secureStore";
import { matchingServer, reset, setup, type FakeServer, type MatchingServer, type Reply } from "./support";

let events: string[];
let server: FakeServer;
let model: MatchingServer;

beforeEach(() => {
  ({ events, server } = setup());
  model = matchingServer(server);
});
afterEach(reset);

const push: PushInfo = { token: "ab".repeat(32), platform: "ios", lang: "en" };
const answer = (route: string, reply: Reply) => server.handle(route, () => reply);

/** A card this phone holds (waiting for its partner; messages can arrive all the same). */
async function newCard(): Promise<CardRecord> {
  return scanCard(connectUrl(randomToken()), push);
}

let counter = 0;
function deliver(card: CardRecord, enc: string): string {
  counter += 1;
  const id = `msg-${String(counter).padStart(6, "0")}`;
  model.messages.push({ id, inbox_id: card.inbox!.inboxIdHex, payload: enc });
  return id;
}
const alertFor = (card: CardRecord, sti: string, date = "2026-12-18") =>
  encryptMessage(msgKey(cardToken(card)), [sti], date);

const inboxBodies = () =>
  (server.bodies.get("POST /v3/inbox") ?? []) as { inboxes: { inbox_id: string }[]; first_open_today?: boolean; first_open_this_month?: boolean }[];

test("no cards: nothing is requested", async () => {
  const pull = await pullInbox();
  assert.equal(pull.status, "ok");
  assert.equal(server.count("POST /v3/inbox"), 0);
});

test("one request carries every inbox; an alert is saved for its card, then confirmed", async () => {
  const a = await newCard();
  const b = await newCard();
  const c = await newCard();
  deliver(b, alertFor(b, "chlamydia"));
  events.length = 0;
  const pull = await pullInbox();
  assert.equal(pull.status, "ok");
  assert.equal(inboxBodies().length, 1, "one request for all inboxes");
  assert.deepEqual(
    inboxBodies()[0].inboxes.map((i) => i.inbox_id).sort(),
    [a, b, c].map((x) => x.inbox!.inboxIdHex).sort(),
  );
  const alerts = await listAlerts();
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].etHash, b.etHash);
  assert.equal(alerts[0].sti, "chlamydia");
  assert.equal(pull.received.length, 1);
  assert.equal(model.messages.length, 0, "confirmed, so the server deleted it");
  assert.ok(
    events.findIndex((e) => e.startsWith("set alert.")) < events.indexOf("POST /v3/inbox/confirm"),
    "saved before confirmed",
  );
});

test("a confirm names one inbox per request", async () => {
  const a = await newCard();
  const b = await newCard();
  deliver(a, alertFor(a, "chlamydia"));
  deliver(b, alertFor(b, "gonorrhea"));
  await pullInbox();
  const bodies = (server.bodies.get("POST /v3/inbox/confirm") ?? []) as { inboxes: unknown[]; ids: string[] }[];
  assert.equal(bodies.length, 2);
  for (const body of bodies) {
    assert.equal(body.inboxes.length, 1);
    assert.deepEqual(Object.keys(body).sort(), ["ids", "inboxes"]);
  }
});

test("junk in an inbox is deleted unread and never saved", async () => {
  const a = await newCard();
  deliver(a, "A".repeat(380));
  const other = await newCard();
  deliver(a, alertFor(other, "hiv")); // a real alert, but for another card's key
  const pull = await pullInbox();
  assert.equal((await listAlerts()).length, 0);
  assert.equal(pull.stats.unreadable, 2);
  assert.equal(model.messages.length, 0);
});

test("a flood of junk cannot hide a real alert behind the first page", async () => {
  const a = await newCard();
  for (let i = 0; i < 205; i += 1) {
    deliver(a, "B".repeat(380));
  }
  deliver(a, alertFor(a, "syphilis"));
  const pull = await pullInbox();
  assert.equal(pull.stats.fetched, 206);
  assert.equal((await listAlerts()).map((x) => x.sti).join(), "syphilis");
  assert.equal(model.messages.length, 0);
  assert.ok(server.count("POST /v3/inbox") >= 2, "a second page was asked for");
});

test("the same message delivered twice is one alert, and both copies are deleted", async () => {
  const a = await newCard();
  const enc = encryptMessageWithNonceForTesting(msgKey(cardToken(a)), ["hiv"], "2026-12-18", randomMessageId(), randomNonce());
  deliver(a, enc);
  deliver(a, enc);
  const pull = await pullInbox();
  assert.equal((await listAlerts()).length, 1);
  assert.equal(pull.stats.confirmed, 2);
  assert.equal(model.messages.length, 0);
});

test("at most 3 messages per card are shown in 24 hours; the rest are dropped and deleted", async () => {
  const a = await newCard();
  const b = await newCard();
  for (const sti of ["chlamydia", "gonorrhea", "syphilis", "hiv"]) {
    deliver(a, alertFor(a, sti));
  }
  deliver(b, alertFor(b, "hiv"));
  const pull = await pullInbox();
  const alerts = await listAlerts();
  assert.equal(alerts.filter((x) => x.etHash === a.etHash).length, 3);
  assert.equal(alerts.filter((x) => x.etHash === b.etHash).length, 1);
  assert.equal(pull.stats.confirmed, 5);
  assert.equal(model.messages.length, 0);
});

test("a crash between save and confirm: the next pull saves nothing twice and finishes the confirm", async () => {
  const a = await newCard();
  deliver(a, alertFor(a, "hiv"));
  answer("POST /v3/inbox/confirm", "network");
  const first = await pullInbox();
  assert.equal(first.status, "offline");
  assert.equal((await listAlerts()).length, 1, "saved");
  assert.equal(model.messages.length, 1, "not confirmed, so still on the server");
  matchingServerConfirmBack();
  const second = await pullInbox();
  assert.equal(second.status, "ok");
  assert.equal((await listAlerts()).length, 1, "not saved twice");
  assert.equal(model.messages.length, 0);
});

/** Puts the model's own confirm back after a test replaced it. */
function matchingServerConfirmBack(): void {
  server.handle("POST /v3/inbox/confirm", (b) => {
    const { inboxes, ids } = b as { inboxes: { inbox_id: string }[]; ids: string[] };
    const mine = new Set(inboxes.map((i) => i.inbox_id));
    const before = model.messages.length;
    model.messages = model.messages.filter((m) => !(ids.includes(m.id) && mine.has(m.inbox_id)));
    return { status: 200, body: { status: "ok", deleted: before - model.messages.length } };
  });
}

test("an inbox the server no longer knows is marked expired; the others still deliver", async () => {
  const dead = await newCard();
  const live = await newCard();
  model.inboxes.delete(dead.inbox!.inboxIdHex);
  deliver(live, alertFor(live, "hiv"));
  const pull = await pullInbox();
  assert.equal(pull.status, "ok");
  assert.ok((await getCard(dead.etHash))?.expiredAt);
  assert.equal((await getCard(live.etHash))?.expiredAt, undefined);
  assert.equal((await listAlerts()).length, 1);
  assert.deepEqual(
    inboxBodies().map((b) => b.inboxes.length),
    [2, 1, 1, 1],
    "the batch, a probe for each, then the batch without the dead one",
  );
  events.length = 0;
  await pullInbox();
  assert.equal(inboxBodies().at(-1)?.inboxes.length, 1, "the expired card is not asked about again");
});

test("a 403 that no probe explains marks nothing expired", async () => {
  const a = await newCard();
  const b = await newCard();
  server.handle("POST /v3/inbox", (body) => {
    const n = (body as { inboxes: unknown[] }).inboxes.length;
    return n > 1 ? { status: 403, body: { detail: "unknown_inbox" } } : { status: 200, body: { messages: [] } };
  });
  const pull = await pullInbox();
  assert.equal(pull.status, "unavailable");
  assert.equal((await getCard(a.etHash))?.expiredAt, undefined);
  assert.equal((await getCard(b.etHash))?.expiredAt, undefined);
});

test("offline: nothing changes", async () => {
  const a = await newCard();
  deliver(a, alertFor(a, "hiv"));
  answer("POST /v3/inbox", "network");
  const pull = await pullInbox();
  assert.equal(pull.status, "offline");
  assert.equal((await listAlerts()).length, 0);
  assert.equal(model.messages.length, 1);
});

test("a message from an inbox that was not asked about is ignored and not confirmed", async () => {
  const a = await newCard();
  answer("POST /v3/inbox", { status: 200, body: { messages: [{ id: "x1", inbox_id: "9".repeat(64), enc: alertFor(a, "hiv") }] } });
  const pull = await pullInbox();
  assert.equal((await listAlerts()).length, 0);
  assert.equal(server.count("POST /v3/inbox/confirm"), 0);
  assert.equal(pull.stats.confirmed, 0);
});

test("usage flags go on the first request once a day and are marked only after a 200", async () => {
  await newCard();
  answer("POST /v3/inbox", "network");
  await pullInbox(Date.UTC(2026, 11, 18, 10));
  assert.equal((await loadUsageFlags()).day, null, "a failed pull marks nothing");
  matchingServerInboxBack();
  await pullInbox(Date.UTC(2026, 11, 18, 11));
  const first = inboxBodies().at(-1);
  assert.equal(first?.first_open_today, true);
  assert.equal(first?.first_open_this_month, true);
  assert.equal((await loadUsageFlags()).day, "2026-12-18");
  await pullInbox(Date.UTC(2026, 11, 18, 12));
  assert.equal(inboxBodies().at(-1)?.first_open_today, undefined);
  await pullInbox(Date.UTC(2026, 11, 19, 9));
  assert.equal(inboxBodies().at(-1)?.first_open_today, true);
  assert.equal(inboxBodies().at(-1)?.first_open_this_month, undefined, "same month");
});

function matchingServerInboxBack(): void {
  server.handle("POST /v3/inbox", (b) => {
    const { inboxes } = b as { inboxes: { inbox_id: string; inbox_secret: string }[] };
    if (!inboxes.every((i) => model.inboxes.get(i.inbox_id) === i.inbox_secret)) {
      return { status: 403, body: { detail: "unknown_inbox" } };
    }
    const ids = new Set(inboxes.map((i) => i.inbox_id));
    return { status: 200, body: { messages: model.messages.filter((m) => ids.has(m.inbox_id)).map((m) => ({ id: m.id, inbox_id: m.inbox_id, enc: m.payload })) } };
  });
}

test("a pull asks for the partner's box before the inbox", async () => {
  await newCard();
  events.length = 0;
  await pullInbox();
  const pickup = events.indexOf("POST /v3/cards/pickup");
  const inbox = events.indexOf("POST /v3/inbox");
  assert.ok(pickup > -1 && inbox > pickup);
});

test("an alert for a paired card is attributed to that card only", async () => {
  const a = await newCard();
  const b = await newCard();
  deliver(a, alertFor(a, "hiv"));
  await pullInbox();
  const alerts = await listAlerts();
  assert.deepEqual(alerts.map((x) => x.etHash), [a.etHash]);
  assert.notEqual(alerts[0].etHash, b.etHash);
  assert.equal((await listCards()).length, 2);
});
