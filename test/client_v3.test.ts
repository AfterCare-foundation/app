// Checks the /v3 client's request bodies, methods and error mapping against a stubbed fetch.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import {
  V3Error,
  allowCleartextForTesting,
  v3ConfirmCard,
  v3ConfirmMessages,
  v3CreateInbox,
  v3DeleteDevice,
  v3DeleteInboxes,
  v3Inbox,
  v3JoinCard,
  v3Notify,
  v3PickupCard,
  v3RegisterDevice,
  v3WithdrawCard,
  type V3CardProof,
  type V3Delivery,
  type V3Inbox,
} from "../src/api/client";

process.env.EXPO_PUBLIC_API_URL = "http://api.test";
allowCleartextForTesting(true); // the fake server is plain http; transport.test.ts covers the refusal
(globalThis as Record<string, unknown>).__DEV__ = false;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  (globalThis as Record<string, unknown>).__DEV__ = false;
});

interface Call {
  url: string;
  init: RequestInit;
  body: unknown;
}

function stub(status: number, payload: unknown): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {}, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(payload), { status });
  }) as typeof fetch;
  return calls;
}

const ID = "1".repeat(64);
const SECRET = "2".repeat(64);
const BOX = "A".repeat(380);

// Extra fields at every level: the server rejects unknown ones with 422.
const inbox = (n: string): V3Inbox => ({ inbox_id: n.repeat(64), inbox_secret: SECRET, etHash: "x" }) as V3Inbox;
const proof = (): V3CardProof => ({ route_id: ID, pickup_secret: SECRET, etHash: "x" }) as V3CardProof;
const plainInbox = (n: string) => ({ inbox_id: n.repeat(64), inbox_secret: SECRET });
const plainProof = { route_id: ID, pickup_secret: SECRET };

function check(call: Call | undefined, method: string, path: string): Call {
  assert.ok(call, "fetch was called");
  assert.equal(call.url, `http://api.test${path}`);
  assert.equal(call.init.method, method);
  assert.deepEqual(call.init.headers, { "content-type": "application/json" });
  return call;
}

test("register device sends exactly the named fields, lang only when given", async () => {
  const calls = stub(200, { status: "ok" });
  const device = { device_id: ID, device_credential: SECRET, push_token: "ab".repeat(32), platform: "ios" as const, etHash: "x" };
  await v3RegisterDevice(device as never);
  assert.deepEqual(check(calls[0], "POST", "/v3/devices").body, {
    device_id: ID,
    device_credential: SECRET,
    push_token: "ab".repeat(32),
    platform: "ios",
  });
  await v3RegisterDevice({ ...device, lang: "de" } as never);
  assert.equal((calls[1].body as { lang: string }).lang, "de");
});

test("delete device is DELETE with a body, and defaults to no inboxes", async () => {
  const calls = stub(200, { status: "ok" });
  await v3DeleteDevice({ device_id: ID, device_credential: SECRET, extra: 1 } as never);
  assert.deepEqual(check(calls[0], "DELETE", "/v3/devices").body, { device_id: ID, device_credential: SECRET, inboxes: [] });
  await v3DeleteDevice({ device_id: ID, device_credential: SECRET }, [inbox("3")]);
  assert.deepEqual((calls[1].body as { inboxes: unknown }).inboxes, [plainInbox("3")]);
});

test("create inbox and delete inboxes send only the inbox fields", async () => {
  const calls = stub(200, { status: "ok", deleted: 2 });
  await v3CreateInbox(inbox("4"));
  assert.deepEqual(check(calls[0], "POST", "/v3/inboxes").body, plainInbox("4"));
  const result = await v3DeleteInboxes([inbox("5"), inbox("6")]);
  assert.deepEqual(check(calls[1], "DELETE", "/v3/inboxes").body, { inboxes: [plainInbox("5"), plainInbox("6")] });
  assert.equal(result.deleted, 2);
});

test("join card: waiting, paired with a box, paired with null, and a bad answer", async () => {
  let calls = stub(200, { status: "waiting" });
  assert.deepEqual(await v3JoinCard({ ...proof(), box: BOX }), { status: "waiting" });
  assert.deepEqual(check(calls[0], "POST", "/v3/cards").body, { ...plainProof, box: BOX });
  stub(200, { status: "paired", box: "B".repeat(380) });
  assert.deepEqual(await v3JoinCard({ ...proof(), box: BOX }), { status: "paired", box: "B".repeat(380), alerts: [] });
  stub(200, { status: "paired", box: BOX, alerts: ["C".repeat(380), 5] });
  assert.deepEqual(await v3JoinCard({ ...proof(), box: BOX }), { status: "paired", box: BOX, alerts: ["C".repeat(380)] });
  stub(200, { status: "paired", box: null });
  assert.deepEqual(await v3JoinCard({ ...proof(), box: BOX }), { status: "paired", box: null, alerts: [] });
  for (const bad of [{ status: "paired" }, { status: "paired", box: 5 }, { status: "full" }, {}]) {
    stub(200, bad);
    await assert.rejects(v3JoinCard({ ...proof(), box: BOX }), (e: V3Error) => e.code === "unexpected");
  }
  stub(200, null);
  await assert.rejects(v3JoinCard({ ...proof(), box: BOX }), (e: V3Error) => e.code === "unexpected");
  void calls;
});

test("pickup returns the box or null, and refuses a malformed answer", async () => {
  const calls = stub(200, { box: BOX });
  assert.equal(await v3PickupCard(proof()), BOX);
  assert.deepEqual(check(calls[0], "POST", "/v3/cards/pickup").body, plainProof);
  stub(200, { box: null });
  assert.equal(await v3PickupCard(proof()), null);
  for (const bad of [{}, { box: 7 }]) {
    stub(200, bad);
    await assert.rejects(v3PickupCard(proof()), (e: V3Error) => e.code === "unexpected");
  }
});

test("confirm and withdraw send only the proof", async () => {
  const calls = stub(200, { status: "ok" });
  await v3ConfirmCard(proof());
  await v3WithdrawCard(proof());
  assert.deepEqual(check(calls[0], "POST", "/v3/cards/confirm").body, plainProof);
  assert.deepEqual(check(calls[1], "POST", "/v3/cards/withdraw").body, plainProof);
});

test("notify is one delivery per request with exactly three fields", async () => {
  const calls = stub(200, { status: "ok" });
  const delivery = { device_id: ID, inbox_id: "7".repeat(64), payload: BOX, etHash: "x" } as V3Delivery;
  await v3Notify("c0ffee00-0000-4000-8000-000000000000", delivery);
  assert.deepEqual(check(calls[0], "POST", "/v3/notify").body, {
    campaign_id: "c0ffee00-0000-4000-8000-000000000000",
    deliveries: [{ device_id: ID, inbox_id: "7".repeat(64), payload: BOX }],
  });
});

test("inbox sends all inboxes with the usage flags only when due, and checks the answer", async () => {
  let calls = stub(200, { messages: [{ id: "m", inbox_id: ID, enc: BOX }] });
  const out = await v3Inbox([inbox("1"), inbox("2")]);
  assert.equal(out.messages.length, 1);
  assert.deepEqual(check(calls[0], "POST", "/v3/inbox").body, { inboxes: [plainInbox("1"), plainInbox("2")] });
  calls = stub(200, { messages: [] });
  await v3Inbox([inbox("1")], { firstOpenToday: true, firstOpenThisMonth: true });
  assert.deepEqual(calls[0].body, { inboxes: [plainInbox("1")], first_open_today: true, first_open_this_month: true });
  calls = stub(200, { messages: [] });
  await v3Inbox([inbox("1")], { firstOpenToday: false });
  assert.deepEqual(calls[0].body, { inboxes: [plainInbox("1")] });
  for (const bad of [{}, { messages: "x" }, null]) {
    stub(200, bad);
    await assert.rejects(v3Inbox([inbox("1")]), (e: V3Error) => e.code === "unexpected");
  }
});

test("confirm messages is one inbox per request", async () => {
  const calls = stub(200, { status: "ok", deleted: 2 });
  await v3ConfirmMessages(inbox("1"), ["a", "b"]);
  assert.deepEqual(check(calls[0], "POST", "/v3/inbox/confirm").body, { inboxes: [plainInbox("1")], ids: ["a", "b"] });
});

test("every error answer maps to a code, and the message never holds the server's text", async () => {
  const cases: [number, unknown, string][] = [
    [403, "device_mismatch", "device_mismatch"],
    [403, "unknown_inbox", "unknown_inbox"],
    [403, "unknown_card", "unknown_card"],
    [409, "code_in_use", "code_in_use"],
    [409, "campaign_already_used", "campaign_already_used"],
    [503, "busy", "busy"],
    [413, "body_too_large", "too_large"],
    [422, [{ loc: ["body"], type: "x", msg: "secret-ish text" }], "invalid"],
    [500, "internal_error", "unexpected"],
    [403, "something else", "unexpected"],
    [429, "send_limit", "unexpected"], // v3 has no sender limit on the server
  ];
  for (const [status, detail, code] of cases) {
    stub(status, { detail });
    await assert.rejects(v3ConfirmCard(proof()), (e: V3Error) => {
      assert.equal(e.code, code);
      assert.equal(e.status, status);
      assert.ok(!e.message.includes("secret-ish"));
      return true;
    });
  }
});

test("a network failure is code network with status 0", async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("offline");
  }) as typeof fetch;
  await assert.rejects(v3Inbox([inbox("1")]), (e: V3Error) => e.code === "network" && e.status === 0);
});

test("the v3 client only requests /v3 paths", async () => {
  const calls = stub(200, { status: "ok", deleted: 0, messages: [], box: null });
  await v3RegisterDevice({ device_id: ID, device_credential: SECRET, push_token: "a".repeat(64), platform: "ios" });
  await v3DeleteDevice({ device_id: ID, device_credential: SECRET });
  await v3CreateInbox(inbox("1"));
  await v3DeleteInboxes([inbox("1")]);
  await v3PickupCard(proof());
  await v3ConfirmCard(proof());
  await v3WithdrawCard(proof());
  await v3Inbox([inbox("1")]);
  await v3ConfirmMessages(inbox("1"), ["a"]);
  await v3Notify("c0ffee00-0000-4000-8000-000000000000", { device_id: ID, inbox_id: ID, payload: BOX });
  for (const c of calls) {
    assert.match(new URL(c.url).pathname, /^\/v3\/[a-z/]+$/);
  }
});
