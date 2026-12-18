// A release build talks to the server over https only. The requests carry the device credential,
// inbox secrets and pickup secrets, so a missing or mistyped address (or the localhost fallback)
// must fail closed instead of sending them in the clear.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { V3Error, allowCleartextForTesting, apiBaseUrl, health, v3RegisterDevice } from "../src/api/client";

const realFetch = globalThis.fetch;
const realUrl = process.env.EXPO_PUBLIC_API_URL;
let calls: string[];

beforeEach(() => {
  calls = [];
  allowCleartextForTesting(false);
  (globalThis as Record<string, unknown>).__DEV__ = false;
  globalThis.fetch = (async (url: unknown) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  allowCleartextForTesting(true);
  if (realUrl === undefined) {
    delete process.env.EXPO_PUBLIC_API_URL;
  } else {
    process.env.EXPO_PUBLIC_API_URL = realUrl;
  }
});

const device = {
  device_id: "a".repeat(64),
  device_credential: "b".repeat(64),
  push_token: "c".repeat(64),
  platform: "ios" as const,
  lang: "en" as const,
};

// With no EXPO_PUBLIC_API_URL the address comes from the app config (`http://127.0.0.1:8000`), which is
// the second address below; reading the config needs the phone runtime, so it is covered by that case.
test("a release build refuses an http address and sends nothing", async () => {
  for (const url of ["http://api.test", "http://127.0.0.1:8000", "http://localhost:8000", "ws://api.test", "api.test"]) {
    process.env.EXPO_PUBLIC_API_URL = url;
    await assert.rejects(v3RegisterDevice(device), (e: unknown) => e instanceof V3Error && e.code === "network", url);
    assert.equal(await health(), false, url);
  }
  assert.deepEqual(calls, [], "no request left the phone");
});

test("an https address works, in any letter case of the scheme", async () => {
  for (const url of ["https://api.test", "HTTPS://api.test", "https://api.test/"]) {
    process.env.EXPO_PUBLIC_API_URL = url;
    calls = [];
    await v3RegisterDevice(device);
    assert.equal(calls.length, 1, url);
    assert.match(calls[0]!, /^https:\/\/api\.test\/v3\/devices$/i, url);
  }
});

test("a development build may use http", async () => {
  process.env.EXPO_PUBLIC_API_URL = "http://127.0.0.1:8000";
  (globalThis as Record<string, unknown>).__DEV__ = true;
  await v3RegisterDevice(device);
  assert.deepEqual(calls, ["http://127.0.0.1:8000/v3/devices"]);
  assert.equal(apiBaseUrl(), "http://127.0.0.1:8000");
});

test("the refusal does not put the address in an error message", async () => {
  process.env.EXPO_PUBLIC_API_URL = "http://secret-host.example";
  await assert.rejects(v3RegisterDevice(device), (e: unknown) => {
    assert.ok(e instanceof Error);
    assert.ok(!e.message.includes("secret-host"));
    return true;
  });
});
