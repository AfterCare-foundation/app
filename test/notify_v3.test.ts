// Notify on v3: one request per contact, the app-side sender limit, pending sends and retries.
// Two or more phones pair through a model of the server, so an alert can really arrive.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { connectUrl } from "../src/crypto/contract";
import { randomToken } from "../src/crypto/random";
import { decryptMessage, msgKey } from "../src/crypto/v3";
import {
  RETRY_MAX_AGE_MS,
  WAIT_MAX_AGE_MS,
  collectPartners,
  pullInbox,
  retryPendingSends,
  scanCard,
  type NotifyHooks,
  type PushInfo,
  sendAlerts,
} from "../src/matching";
import { DAY_MS, SenderLimitError } from "../src/senderLimit";
import {
  cardToken,
  clearLocalData,
  getCard,
  listAlerts,
  listCards,
  listPendingGroups,
  listPendingSends,
  loadMatchDevice,
  loadSenderLog,
  setStoreBackendForTesting,
  type CardRecord,
} from "../src/storage/secureStore";
import { matchingServer, memoryStore, reset, setup, type FakeServer, type MatchingServer, type MemoryStore, type Reply, sendOne } from "./support";

let events: string[];
let server: FakeServer;
let model: MatchingServer;
let sender: MemoryStore;
let hookCalls: string[];

const hooks: NotifyHooks = {
  async afterFirstDelivery(stis) {
    hookCalls.push(...stis);
  },
};

beforeEach(() => {
  ({ events, server, store: sender } = setup());
  model = matchingServer(server);
  hookCalls = [];
});
afterEach(reset);

const push: PushInfo = { token: "ab".repeat(32), platform: "ios", lang: "en" };
const as = (phone: MemoryStore) => setStoreBackendForTesting(phone);
const T0 = Date.UTC(2026, 11, 18, 10, 0, 0);
const NOTIFY = "POST /v3/notify";
/** A server that cannot keep an alert with a card yet: the alert waits on this phone, as before. */
const olderServer = () => server.handle("POST /v3/cards/alert", () => ({ status: 404, body: { detail: "Not Found" } }));
const notifyBodies = () =>
  (server.bodies.get(NOTIFY) ?? []) as { campaign_id: string; deliveries: { device_id: string; inbox_id: string; payload: string }[] }[];

interface Partner {
  phone: MemoryStore;
  token: Uint8Array;
}

/** The sender (phone A) pairs with `n` partners: A creates each code, the partner scans it, A collects. */
async function pairWith(n: number): Promise<{ cards: CardRecord[]; partners: Partner[] }> {
  const partners: Partner[] = [];
  for (let i = 0; i < n; i += 1) {
    const token = randomToken();
    const phone = memoryStore(events);
    as(sender);
    await scanCard(connectUrl(token), push);
    as(phone);
    await scanCard(connectUrl(token), push);
    partners.push({ phone, token });
  }
  as(sender);
  await collectPartners();
  return { cards: (await listCards()).filter((c) => c.pairing === "done"), partners };
}

const answer = (route: string, reply: Reply) => server.handle(route, () => reply);

test("an alert from A reaches B: one request per contact, B opens it with the card's key", async () => {
  const { cards, partners } = await pairWith(2);
  as(sender);
  const outcome = await sendOne(cards, "chlamydia", hooks, T0);
  assert.deepEqual(outcome, { sent: 2, left: 0, pending: 0, waiting: 0, expired: 0 });
  assert.equal(notifyBodies().length, 2, "one request per contact");
  for (const body of notifyBodies()) {
    assert.equal(body.deliveries.length, 1);
    assert.deepEqual(Object.keys(body).sort(), ["campaign_id", "deliveries"]);
    assert.deepEqual(Object.keys(body.deliveries[0]).sort(), ["device_id", "inbox_id", "payload"]);
    assert.equal(body.deliveries[0].payload.length, 380);
  }
  assert.notEqual(notifyBodies()[0].campaign_id, notifyBodies()[1].campaign_id, "each contact has its own campaign id");
  // Each partner receives exactly its own alert and can read it.
  for (const partner of partners) {
    as(partner.phone);
    const pull = await pullInbox(T0);
    assert.equal(pull.received.length, 1);
    assert.equal(pull.received[0].sti, "chlamydia");
    const [alert] = await listAlerts();
    assert.equal(alert.sti, "chlamydia");
  }
});

test("the request addresses the partner, never the sender, and carries no identifier of the sender", async () => {
  const { cards } = await pairWith(1);
  as(sender);
  const mine = await loadMatchDevice();
  await sendOne(cards, "hiv", hooks, T0);
  const text = JSON.stringify(notifyBodies());
  assert.ok(!text.includes(mine!.deviceIdHex));
  assert.ok(!text.includes(mine!.credentialHex));
  assert.ok(!text.includes(cards[0].inbox!.inboxIdHex), "not the sender's own inbox either");
  assert.equal(notifyBodies()[0].deliveries[0].device_id, cards[0].partner!.deviceIdHex);
  assert.equal(notifyBodies()[0].deliveries[0].inbox_id, cards[0].partner!.inboxIdHex);
});

test("the payload holds the infection and the UTC send date, and only that card's key opens it", async () => {
  const { cards } = await pairWith(2);
  as(sender);
  await sendOne(cards, "syphilis", hooks, T0);
  const [first] = notifyBodies();
  const card = cards.find((c) => c.partner!.inboxIdHex === first.deliveries[0].inbox_id)!;
  const opened = decryptMessage(msgKey(cardToken(card)), first.deliveries[0].payload);
  assert.deepEqual(opened.sti, ["syphilis"]);
  assert.equal(opened.d, "2026-12-18");
  const other = cards.find((c) => c.etHash !== card.etHash)!;
  assert.throws(() => decryptMessage(msgKey(cardToken(other)), first.deliveries[0].payload));
});

test("a campaign counts once however many contacts it reaches, and each card is marked notified", async () => {
  const { cards } = await pairWith(3);
  as(sender);
  await sendOne(cards, "hiv", hooks, T0);
  assert.equal((await loadSenderLog(T0)).length, 1);
  for (const card of await listCards()) {
    assert.deepEqual(card.notifiedStis, ["hiv"]);
    assert.ok(card.notifiedAt);
  }
  assert.deepEqual(hookCalls, ["hiv"], "the local follow-up runs once per tap");
  assert.equal((await listPendingSends()).length, 0);
  assert.equal((await listPendingGroups()).length, 0);
});

test("the fourth campaign in 24 hours is refused before anything is built or sent", async () => {
  const { cards } = await pairWith(1);
  as(sender);
  for (const [i, sti] of ["hiv", "syphilis", "chlamydia"].entries()) {
    await sendOne(cards, sti, hooks, T0 + i * 60 * 60 * 1000);
  }
  const before = notifyBodies().length;
  await assert.rejects(sendOne(cards, "gonorrhea", hooks, T0 + 4 * 60 * 60 * 1000), (e: SenderLimitError) => e.reason === "day");
  assert.equal(notifyBodies().length, before, "nothing sent");
  assert.equal((await listPendingSends()).length, 0, "nothing saved either");
  assert.equal((await loadSenderLog(T0)).length, 3);
  // A day later it works again.
  await sendOne(cards, "gonorrhea", hooks, T0 + DAY_MS + 3 * 60 * 60 * 1000);
  assert.equal(notifyBodies().length, before + 1);
});

test("the seventh campaign in 30 days is refused", async () => {
  const { cards } = await pairWith(1);
  as(sender);
  const stis = ["hiv", "syphilis", "chlamydia", "gonorrhea", "mpox", "hepatitis_b"];
  for (const [i, sti] of stis.entries()) {
    await sendOne(cards, sti, hooks, T0 + i * 2 * DAY_MS);
  }
  await assert.rejects(sendOne(cards, "hepatitis_c", hooks, T0 + 12 * DAY_MS), (e: SenderLimitError) => e.reason === "month");
});

test("a send that never reached the server is not counted, is saved, and is retried with the same body", async () => {
  const { cards } = await pairWith(1);
  as(sender);
  answer(NOTIFY, "network");
  const outcome = await sendOne(cards, "hiv", hooks, T0);
  assert.deepEqual(outcome, { sent: 0, left: 0, pending: 1, waiting: 0, expired: 0 });
  assert.equal((await loadSenderLog(T0)).length, 0, "not counted");
  assert.deepEqual(hookCalls, []);
  assert.deepEqual((await getCard(cards[0].etHash))?.notifiedStis, [], "not marked notified");
  const failed = notifyBodies()[0];
  server.handle(NOTIFY, (b) => {
    model.accept(b);
    return { status: 200, body: { status: "ok" } };
  });
  const retry = await retryPendingSends(hooks, T0 + 60_000);
  assert.deepEqual(retry, { status: "ok", sent: 1, left: 0, pending: 0 });
  assert.deepEqual(notifyBodies()[1], failed, "replayed byte for byte, same campaign id and payload");
  assert.equal((await loadSenderLog(T0)).length, 1, "counted once, when it got through");
  assert.deepEqual(hookCalls, ["hiv"]);
  assert.equal((await listPendingGroups()).length, 0);
});

test("a lost answer: the server stored it, the retry gets 409, and that counts as sent, once", async () => {
  const { cards, partners } = await pairWith(1);
  as(sender);
  let calls = 0;
  server.handle(NOTIFY, (b) => {
    calls += 1;
    if (calls === 1) {
      model.accept(b); // stored, but the answer never arrives
      return "network";
    }
    return { status: 409, body: { detail: "campaign_already_used" } };
  });
  const first = await sendOne(cards, "hiv", hooks, T0);
  assert.equal(first.pending, 1);
  const retry = await retryPendingSends(hooks, T0 + 1000);
  assert.deepEqual(retry, { status: "ok", sent: 1, left: 0, pending: 0 });
  assert.equal(model.messages.length, 1, "the partner got exactly one alert");
  assert.equal((await loadSenderLog(T0)).length, 1);
  as(partners[0].phone);
  assert.equal((await pullInbox(T0)).received.length, 1);
});

test("a busy server part-way: the first contact is sent and counted, the rest waits and is not counted again", async () => {
  const { cards } = await pairWith(3);
  as(sender);
  let calls = 0;
  server.handle(NOTIFY, (b) => {
    calls += 1;
    if (calls === 2) {
      return { status: 503, body: { detail: "busy" } };
    }
    model.accept(b);
    return { status: 200, body: { status: "ok" } };
  });
  const outcome = await sendOne(cards, "hiv", hooks, T0);
  assert.deepEqual(outcome, { sent: 1, left: 0, pending: 2, waiting: 0, expired: 0 });
  assert.equal((await loadSenderLog(T0)).length, 1, "counted when its first alert got through");
  assert.equal((await listCards()).filter((c) => c.notifiedStis.includes("hiv")).length, 1);
  const retry = await retryPendingSends(hooks, T0 + 1000);
  assert.deepEqual(retry, { status: "ok", sent: 2, left: 0, pending: 0 });
  assert.equal((await loadSenderLog(T0)).length, 1, "a retry never counts again");
  assert.deepEqual(hookCalls, ["hiv"], "the follow-up ran once");
  assert.equal((await listCards()).filter((c) => c.notifiedStis.includes("hiv")).length, 3);
});

test("a second tap for the same infection reuses the pending alerts instead of building new ones", async () => {
  const { cards } = await pairWith(1);
  as(sender);
  answer(NOTIFY, "network");
  await sendOne(cards, "hiv", hooks, T0);
  const first = notifyBodies()[0];
  server.handle(NOTIFY, (b) => {
    model.accept(b);
    return { status: 200, body: { status: "ok" } };
  });
  const again = await sendOne(cards, "hiv", hooks, T0 + 5000);
  assert.equal(again.sent, 1);
  assert.deepEqual(notifyBodies()[1], first, "same campaign id and payload, so nobody is alerted twice");
  assert.equal((await listPendingGroups()).length, 0);
});

test("a campaign that already counted is not stopped by the limit while it finishes", async () => {
  const { cards } = await pairWith(2);
  as(sender);
  let calls = 0;
  server.handle(NOTIFY, (b) => {
    calls += 1;
    if (calls === 2) {
      return { status: 503, body: { detail: "busy" } };
    }
    model.accept(b);
    return { status: 200, body: { status: "ok" } };
  });
  await sendOne(cards, "hiv", hooks, T0);
  // Two more campaigns for other infections fill the day (the log holds 3 now).
  const solo = [(await listCards())[0]];
  await sendOne(solo, "syphilis", hooks, T0 + 1000);
  await sendOne(solo, "chlamydia", hooks, T0 + 2000);
  assert.equal((await loadSenderLog(T0 + 3000)).length, 3);
  const retry = await retryPendingSends(hooks, T0 + 3000);
  assert.equal(retry.sent, 1, "the unfinished campaign still goes out");
  assert.equal(retry.pending, 0);
});

test("a campaign that never counted is held back by the limit while it retries", async () => {
  const { cards } = await pairWith(1);
  as(sender);
  answer(NOTIFY, "network");
  await sendOne(cards, "gonorrhea", hooks, T0);
  server.handle(NOTIFY, (b) => {
    model.accept(b);
    return { status: 200, body: { status: "ok" } };
  });
  for (const [i, sti] of ["hiv", "syphilis", "chlamydia"].entries()) {
    await sendOne([{ ...cards[0], notifiedStis: [] }], sti, hooks, T0 + (i + 1) * 1000);
  }
  const before = notifyBodies().length;
  const retry = await retryPendingSends(hooks, T0 + 10_000);
  assert.equal(retry.sent, 0);
  assert.equal(notifyBodies().length, before, "the limit still holds");
  assert.equal(retry.pending, 1);
});

test("older server: a contact who has not scanned yet gets a saved alert; expired connections are left out", async () => {
  olderServer();
  const { cards } = await pairWith(1);
  as(sender);
  const waitingCard = await scanCard(connectUrl(randomToken()), push);
  const expiredCard = { ...cards[0], etHash: "x".repeat(8), expiredAt: "2026-12-01T00:00:00.000Z" };
  const outcome = await sendOne([...cards, waitingCard, expiredCard], "hiv", hooks, T0);
  assert.deepEqual(outcome, { sent: 1, left: 0, pending: 0, waiting: 1, expired: 1 });
  assert.equal(notifyBodies().length, 1, "no request for the contact who has not scanned");
  const saved = await listPendingSends();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].etHash, waitingCard.etHash);
  assert.equal(saved[0].deviceId, undefined, "no address until the partner scans");
});

test("older server: with nobody scanned yet nothing is sent or counted, but the alerts are saved", async () => {
  olderServer();
  as(sender);
  const waitingCard = await scanCard(connectUrl(randomToken()), push);
  const outcome = await sendOne([waitingCard], "hiv", hooks, T0);
  assert.deepEqual(outcome, { sent: 0, left: 0, pending: 0, waiting: 1, expired: 0 });
  assert.equal(server.count(NOTIFY), 0);
  assert.equal((await loadSenderLog(T0)).length, 0);
  assert.deepEqual(hookCalls, []);
  assert.equal((await listPendingSends()).length, 1);
});

test("older server: the saved alert goes out once the partner scans, keeps the tap's date, and counts once", async () => {
  olderServer();
  const { cards } = await pairWith(1);
  as(sender);
  const token = randomToken();
  const waitingCard = await scanCard(connectUrl(token), push);
  const first = await sendOne([...cards, waitingCard], "syphilis", hooks, T0);
  assert.deepEqual(first, { sent: 1, left: 0, pending: 0, waiting: 1, expired: 0 });
  assert.equal((await loadSenderLog(T0)).length, 1);

  const before = server.count(NOTIFY);
  assert.deepEqual(await retryPendingSends(hooks, T0 + DAY_MS), { status: "ok", sent: 0, left: 0, pending: 1 });
  assert.equal(server.count(NOTIFY), before, "a retry sends nothing while the partner has not scanned");

  // Three days later the partner scans; the sender's next inbox check collects them.
  const partner = memoryStore(events);
  as(partner);
  await scanCard(connectUrl(token), push);
  as(sender);
  await collectPartners();
  const later = T0 + 3 * DAY_MS;
  assert.deepEqual(await retryPendingSends(hooks, later), { status: "ok", sent: 1, left: 0, pending: 0 });
  const body = notifyBodies()[notifyBodies().length - 1].deliveries[0];
  const card = (await getCard(waitingCard.etHash))!;
  assert.equal(body.device_id, card.partner!.deviceIdHex);
  const opened = decryptMessage(msgKey(token), body.payload);
  assert.deepEqual(opened.sti, ["syphilis"]);
  assert.equal(opened.d, "2026-12-18", "the date of the tap, not of the delivery");
  assert.equal((await loadSenderLog(later)).length, 1, "the late delivery belongs to the campaign that already counted");
  assert.deepEqual(hookCalls, ["syphilis"]);
  assert.deepEqual(card.notifiedStis, ["syphilis"]);
  assert.equal((await listPendingGroups()).length, 0);
});

test("older server: a campaign where nobody had scanned counts when its first alert goes out, and is held by a full limit", async () => {
  olderServer();
  as(sender);
  const token = randomToken();
  const waitingCard = await scanCard(connectUrl(token), push);
  await sendOne([waitingCard], "hiv", hooks, T0);
  // Three other campaigns go out in the meantime and fill the day.
  const { cards } = await pairWith(1);
  as(sender);
  for (const sti of ["chlamydia", "gonorrhea", "syphilis"]) {
    await sendOne(cards, sti, hooks, T0 + 60_000);
  }
  const partner = memoryStore(events);
  as(partner);
  await scanCard(connectUrl(token), push);
  as(sender);
  await collectPartners();
  const held = await retryPendingSends(hooks, T0 + 2 * 60_000);
  assert.equal(held.sent, 0, "the day is full: the waiting campaign would be a fourth");
  const next = await retryPendingSends(hooks, T0 + DAY_MS + 2 * 60 * 60_000);
  assert.equal(next.sent, 1, "it goes out once the window reopens");
  assert.equal((await loadSenderLog(T0 + DAY_MS + 2 * 60 * 60_000)).length, 4);
});

test("older server: an alert waiting for a scan is dropped 28 days after the tap, and its contact stays unmarked", async () => {
  olderServer();
  as(sender);
  const token = randomToken();
  const waitingCard = await scanCard(connectUrl(token), push);
  await sendOne([waitingCard], "hiv", hooks, T0);
  assert.equal((await retryPendingSends(hooks, T0 + WAIT_MAX_AGE_MS - 1000)).pending, 1, "still kept on day 27");
  const partner = memoryStore(events);
  as(partner);
  await scanCard(connectUrl(token), push);
  as(sender);
  await collectPartners();
  const retry = await retryPendingSends(hooks, T0 + WAIT_MAX_AGE_MS + 1000);
  assert.deepEqual(retry, { status: "ok", sent: 0, left: 0, pending: 0 });
  assert.equal(server.count(NOTIFY), 0);
  assert.deepEqual((await getCard(waitingCard.etHash))?.notifiedStis, []);
});

test("older server: a contact removed from the phone while waiting has its saved alert dropped", async () => {
  olderServer();
  as(sender);
  const waitingCard = await scanCard(connectUrl(randomToken()), push);
  await sendOne([waitingCard], "hiv", hooks, T0);
  const { deleteCard } = await import("../src/storage/secureStore");
  await deleteCard(waitingCard.etHash);
  assert.deepEqual(await retryPendingSends(hooks, T0 + 1000), { status: "ok", sent: 0, left: 0, pending: 0 });
});

test("a body the server calls malformed is dropped, never retried, and the others still go", async () => {
  const { cards } = await pairWith(2);
  as(sender);
  let calls = 0;
  server.handle(NOTIFY, (b) => {
    calls += 1;
    if (calls === 1) {
      return { status: 422, body: { detail: [] } };
    }
    model.accept(b);
    return { status: 200, body: { status: "ok" } };
  });
  const outcome = await sendOne(cards, "hiv", hooks, T0);
  assert.equal(outcome.sent, 1);
  assert.equal(outcome.pending, 0);
  assert.equal((await listPendingSends()).length, 0);
});

test("older server: an alert that keeps failing is dropped 7 days after its first try, not after the tap", async () => {
  olderServer();
  as(sender);
  const token = randomToken();
  const waitingCard = await scanCard(connectUrl(token), push);
  await sendOne([waitingCard], "hiv", hooks, T0);
  const partner = memoryStore(events);
  as(partner);
  await scanCard(connectUrl(token), push);
  as(sender);
  await collectPartners();
  answer(NOTIFY, "network");
  const firstTry = T0 + 10 * DAY_MS;
  assert.equal((await retryPendingSends(hooks, firstTry)).status, "offline");
  const tried = (await listPendingSends())[0];
  assert.equal(tried.firstTriedAt, new Date(firstTry).toISOString());
  assert.equal((await retryPendingSends(hooks, firstTry + RETRY_MAX_AGE_MS - 1000)).pending, 1, "kept for 7 days of retries");
  assert.equal(notifyBodies()[notifyBodies().length - 1].campaign_id, tried.id, "every retry replays the same campaign id");
  server.handle(NOTIFY, (b) => {
    model.accept(b);
    return { status: 200, body: { status: "ok" } };
  });
  const before = notifyBodies().length;
  const retry = await retryPendingSends(hooks, firstTry + RETRY_MAX_AGE_MS + 1000);
  assert.deepEqual(retry, { status: "ok", sent: 0, left: 0, pending: 0 });
  assert.equal(notifyBodies().length, before);
  assert.equal((await listPendingGroups()).length, 0);
  assert.deepEqual((await getCard(waitingCard.etHash))?.notifiedStis, [], "the contact stays unmarked, so the next Notify includes it");
});

test("every retry of an alert falls inside the 30 days the server remembers its campaign id", () => {
  assert.ok(WAIT_MAX_AGE_MS < 30 * DAY_MS);
  assert.ok(RETRY_MAX_AGE_MS <= WAIT_MAX_AGE_MS);
});

test("the monthly limit says how many days until the next send is allowed", async () => {
  const { cards } = await pairWith(1);
  as(sender);
  const stis = ["chlamydia", "gonorrhea", "syphilis", "hiv", "hpv", "herpes"];
  for (let i = 0; i < 6; i += 1) {
    await sendOne(cards, stis[i], hooks, T0 + i * 2 * DAY_MS);
  }
  const at = T0 + 12 * DAY_MS;
  await assert.rejects(sendOne(cards, "mycoplasma", hooks, at), (e: unknown) => {
    assert.ok(e instanceof SenderLimitError);
    assert.equal(e.reason, "month");
    assert.equal(e.days, 19, "the first send stops counting 30 days and an hour after T0: rounded up");
    return true;
  });
});

test("offline or busy on retry stops quietly and keeps everything", async () => {
  const { cards } = await pairWith(2);
  as(sender);
  answer(NOTIFY, "network");
  await sendOne(cards, "hiv", hooks, T0);
  assert.deepEqual(await retryPendingSends(hooks, T0 + 1000), { status: "offline", sent: 0, left: 0, pending: 2 });
  answer(NOTIFY, { status: 503, body: { detail: "busy" } });
  assert.deepEqual(await retryPendingSends(hooks, T0 + 2000), { status: "unavailable", sent: 0, left: 0, pending: 2 });
  assert.equal(notifyBodies().length, 3, "each attempt stops at the first answer that says try later: one request, not one per contact");
});

test("Delete my data removes the pending alerts but keeps the sender log", async () => {
  const { cards } = await pairWith(1);
  as(sender);
  await sendOne(cards, "syphilis", hooks, T0);
  answer(NOTIFY, "network");
  await sendOne([{ ...cards[0], notifiedStis: [] }], "hiv", hooks, T0 + 1000);
  assert.equal((await listPendingSends()).length, 1);
  await clearLocalData();
  assert.equal((await listPendingSends()).length, 0);
  assert.equal((await listPendingGroups()).length, 0);
  assert.deepEqual([...sender.data.keys()].filter((k) => /^(send\.|sends\.|sendgroup)/.test(k)), []);
  assert.equal((await loadSenderLog(T0 + 2000)).length, 1, "the sender log stays (the failed second send was never counted)");
});

test("one saved alert fits the secure store's per-value limit", async () => {
  const { cards } = await pairWith(1);
  as(sender);
  answer(NOTIFY, "network");
  await sendOne(cards, "hiv", hooks, T0);
  for (const [key, value] of sender.data) {
    if (key.startsWith("send.")) {
      assert.ok(value.length < 2048, `${key} is ${value.length} bytes`);
    }
  }
});

test("two infections: one message per contact, one campaign, and the partner sees both", async () => {
  const { cards, partners } = await pairWith(2);
  as(sender);
  const [one, two] = cards;
  const outcome = await sendAlerts(
    [{ card: one, stis: ["chlamydia", "gonorrhoea"] }, { card: two, stis: ["chlamydia"] }],
    ["chlamydia", "gonorrhoea"],
    hooks,
    T0,
  );
  assert.equal(outcome.sent, 2);
  assert.equal(notifyBodies().length, 2, "one request, so one push, per contact");
  assert.ok(notifyBodies().every((b) => b.deliveries[0].payload.length === 380), "the size does not tell how many infections");
  assert.equal((await loadSenderLog(T0)).length, 1, "counts as one send");
  assert.deepEqual(hookCalls, ["chlamydia", "gonorrhoea"]);
  const told = new Map((await listCards()).map((c) => [c.etHash, c.notifiedStis]));
  assert.deepEqual(told.get(one.etHash), ["chlamydia", "gonorrhoea"]);
  assert.deepEqual(told.get(two.etHash), ["chlamydia"], "not marked for what they were not told");
  const seen: string[][] = [];
  for (const partner of partners) {
    as(partner.phone);
    seen.push((await pullInbox(T0)).received.map((a) => a.sti ?? ""));
  }
  assert.deepEqual(seen.sort((a, b) => b.length - a.length), [["chlamydia", "gonorrhoea"], ["chlamydia"]]);
});

test("a saved alert for one infection, then a tap for two: only the second infection is added", async () => {
  const { cards } = await pairWith(1);
  as(sender);
  answer(NOTIFY, "network");
  await sendOne(cards, "chlamydia", hooks, T0);
  await sendAlerts([{ card: cards[0], stis: ["chlamydia", "gonorrhoea"] }], ["chlamydia", "gonorrhoea"], hooks, T0 + 1000);
  assert.deepEqual((await listPendingSends()).map((x) => x.stis), [["chlamydia"], ["gonorrhoea"]]);
  // Again for one of them: nothing new is saved, and the screen says it is still on its way.
  const outcome = await sendOne(cards, "gonorrhoea", hooks, T0 + 2000);
  assert.deepEqual(outcome, { sent: 0, left: 0, pending: 1, waiting: 0, expired: 0 });
  assert.equal((await listPendingSends()).length, 2);
});

test("alerts saved by a build that knew one infection per tap still go out", async () => {
  const { cards } = await pairWith(1);
  as(sender);
  answer(NOTIFY, "network");
  await sendOne(cards, "hiv", hooks, T0);
  for (const [key, value] of [...sender.data]) {
    if (key.includes("send.") || key.includes("sendgroup.")) {
      const { stis, ...rest } = JSON.parse(value) as { stis: string[] };
      sender.data.set(key, JSON.stringify(key.includes("sendgroup.") ? { ...rest, sti: stis[0] } : rest));
    }
  }
  answer(NOTIFY, { status: 200, body: { status: "ok" } });
  assert.equal((await retryPendingSends(hooks, T0 + 1000)).sent, 1);
  assert.deepEqual((await listCards())[0].notifiedStis, ["hiv"]);
  assert.deepEqual(hookCalls, ["hiv"]);
});
