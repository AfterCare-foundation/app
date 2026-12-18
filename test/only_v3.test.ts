// Guard: the app talks to the server only under `/v3/` (plus `GET /health`, the reachability line in
// Settings). The old `/subscribe`, `/notify`, `/inbox` and `/v2/...` routes are gone from the server and
// from the app; this fails if one comes back, whether by a new call or by a revived helper.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { health } from "../src/api/client";
import { connectUrl } from "../src/crypto/contract";
import { randomToken } from "../src/crypto/random";
import {
  collectPartners,
  eraseAllData,
  pullInbox,
  registerDevice,
  retryPendingSends,
  scanCard,
  sendAlerts,
  type PushInfo,
} from "../src/matching";
import { listCards, setStoreBackendForTesting } from "../src/storage/secureStore";
import { matchingServer, memoryStore, reset, setup, type MemoryStore } from "./support";

let events: string[];
let phone: MemoryStore;

beforeEach(() => {
  const made = setup();
  events = made.events;
  phone = made.store;
  matchingServer(made.server);
  made.server.on("GET /health", { status: 200, body: { status: "ok" } });
});
afterEach(reset);

const push: PushInfo = { token: "ab".repeat(32), platform: "ios", lang: "en" };
const hooks = { async afterFirstDelivery() {} };

/** The whole path of the request, matched from start to end: `/v3/` followed by name segments only. */
const ALLOWED = /^(GET|POST|DELETE) (\/v3\/[a-z]+(\/[a-z]+)?|\/health)$/;

test("every request of a full lifetime goes to /v3, or is the health check", async () => {
  // Registration, creating a code, the partner scanning it, collecting, an alert both ways, a retry, the erase.
  await registerDevice(push);
  const token = randomToken();
  await scanCard(connectUrl(token), push);
  const partner = memoryStore(events);
  setStoreBackendForTesting(partner);
  await scanCard(connectUrl(token), push);
  await pullInbox();
  setStoreBackendForTesting(phone);
  await collectPartners();
  await sendAlerts(await listCards(), "hiv", hooks);
  await retryPendingSends(hooks);
  await pullInbox();
  assert.equal(await health(), true);
  await eraseAllData();

  const requests = events.filter((e) => /^[A-Z]+ \//.test(e)); // the log also holds the store's own writes
  assert.ok(requests.length > 15, `the scenario should make many requests, made ${requests.length}`);
  for (const route of requests) {
    assert.match(route, ALLOWED, `a request left the /v3 contract: ${route}`);
  }
  // Each family of the v3 contract was really exercised, so the check above is not vacuous.
  for (const route of [
    "POST /v3/devices",
    "POST /v3/inboxes",
    "POST /v3/cards",
    "POST /v3/cards/pickup",
    "POST /v3/cards/confirm",
    "POST /v3/inbox",
    "POST /v3/notify",
    "POST /v3/cards/withdraw",
    "DELETE /v3/inboxes",
    "DELETE /v3/devices",
  ]) {
    assert.ok(requests.includes(route), `the scenario never made ${route}`);
  }
});

test("the pattern refuses the old routes and look-alikes", () => {
  for (const bad of [
    "POST /subscribe",
    "DELETE /subscribe",
    "POST /notify",
    "POST /inbox",
    "POST /inbox/confirm",
    "POST /update-push-id",
    "POST /v2/slots",
    "POST /v2/inbox",
    "POST /v2/notify",
    "POST /v3",
    "POST /v3/",
    "POST /v33/inbox",
    "POST /x/v3/inbox",
    "POST /v3/inbox/confirm/extra",
    "POST /v3/inbox?x=1",
    "POST /healthz",
    "GET /health/extra",
  ]) {
    assert.doesNotMatch(bad, ALLOWED, bad);
  }
  for (const good of ["POST /v3/inbox", "POST /v3/inbox/confirm", "DELETE /v3/devices", "GET /health"]) {
    assert.match(good, ALLOWED, good);
  }
});

// A route nobody calls today but a future edit could add: look at the source, not only at a run.
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === "node_modules" ? [] : sourceFiles(path);
    }
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

test("only the API client calls fetch, and it names no path outside /v3 except /health", () => {
  const root = join(__dirname, "..");
  const files = [...sourceFiles(join(root, "src")), join(root, "App.tsx"), join(root, "index.ts")];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const name = relative(root, file);
    if (name !== join("src", "api", "client.ts")) {
      assert.doesNotMatch(text, /\bfetch\s*\(/, `${name} calls fetch itself`);
    }
  }
  // Comments are removed first: they may name a path in backticks.
  const client = readFileSync(join(root, "src", "api", "client.ts"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  // Every string literal that looks like a path, wherever it is used.
  const paths = [...client.matchAll(/["'`](\/[a-z][^"'`\s]*)["'`]/g)].map((m) => m[1]!);
  assert.ok(paths.length >= 12, `expected the client's paths, found ${paths.length}`);
  for (const path of paths) {
    assert.match(path, /^\/(v3\/[a-z]+(\/[a-z]+)?|health)$/, `client names a path outside /v3: ${path}`);
  }
});
