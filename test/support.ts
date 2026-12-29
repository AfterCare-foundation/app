// Shared harness for the flow tests: an in-memory store and a routed fetch stub. Not a test file.
// Nothing here prints a body, a key or a token.

import { randomBytes } from "node:crypto";

import { allowCleartextForTesting } from "../src/api/client";
import { setRandomSourceForTesting } from "../src/crypto/random";
import { sendAlerts, type NotifyHooks, type NotifyOutcome } from "../src/matching";
import { setStoreBackendForTesting, type CardRecord, type StoreBackend } from "../src/storage/secureStore";

process.env.EXPO_PUBLIC_API_URL = "http://api.test";
(globalThis as Record<string, unknown>).__DEV__ = false;
// The tests talk to a fake server at an http address; a release build would refuse that (transport.test.ts).
allowCleartextForTesting(true);
setRandomSourceForTesting((n) => new Uint8Array(randomBytes(n)));

const realFetch = globalThis.fetch;

export function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

export interface MemoryStore extends StoreBackend {
  data: Map<string, string>;
  /** While set, any write or delete whose key starts with this prefix throws. */
  failOnPrefix: string | null;
}

/** Map-backed store. `events` gets `set <key>` / `delete <key>` in call order. */
export function memoryStore(events: string[]): MemoryStore {
  const data = new Map<string, string>();
  const store: MemoryStore = {
    data,
    failOnPrefix: null,
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      if (store.failOnPrefix !== null && key.startsWith(store.failOnPrefix)) {
        throw new Error("write failed");
      }
      events.push(`set ${key}`);
      data.set(key, value);
    },
    async deleteItem(key) {
      if (store.failOnPrefix !== null && key.startsWith(store.failOnPrefix)) {
        throw new Error("delete failed");
      }
      events.push(`delete ${key}`);
      data.delete(key);
    },
  };
  return store;
}

export type Reply = { status: number; body?: unknown } | "network";

export interface FakeServer {
  /** Parsed request bodies, in order, per `METHOD /path`. */
  bodies: Map<string, unknown[]>;
  /** Queue replies for one route. The last one repeats. */
  on(route: string, ...replies: Reply[]): void;
  /** Replies by function, for routes whose answer depends on the body. */
  handle(route: string, fn: (body: unknown) => Reply): void;
  count(route: string): number;
}

/** A `fetch` stub. Routes look like `POST /v3/cards`. An unrouted call answers 599. */
export function fakeServer(events: string[]): FakeServer {
  const queues = new Map<string, Reply[]>();
  const handlers = new Map<string, (body: unknown) => Reply>();
  const bodies = new Map<string, unknown[]>();
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const route = `${init?.method ?? "GET"} ${path}`;
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
    events.push(route);
    bodies.set(route, [...(bodies.get(route) ?? []), body]);
    const handler = handlers.get(route);
    const queue = queues.get(route);
    const reply: Reply = handler ? handler(body) : queue ? (queue.length > 1 ? queue.shift()! : queue[0]!) : { status: 599 };
    if (reply === "network") {
      throw new TypeError("fetch failed");
    }
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
  }) as typeof fetch;
  return {
    bodies,
    on: (route, ...replies) => void queues.set(route, replies),
    handle: (route, fn) => void handlers.set(route, fn),
    count: (route) => bodies.get(route)?.length ?? 0,
  };
}

/** Fresh store for one test. Returns the shared event log too. */
export function setup(): { events: string[]; store: MemoryStore; server: FakeServer } {
  const events: string[] = [];
  const store = memoryStore(events);
  setStoreBackendForTesting(store);
  return { events, store, server: fakeServer(events) };
}

export function reset(): void {
  setStoreBackendForTesting(null);
  globalThis.fetch = realFetch;
}

// ---- A small model of the v3 server (the card swap, devices and inboxes), for two-phone tests ----
// Follows backend docs/CRYPTO.md §5.4 and README "How a card becomes a notification". It keeps raw
// values where the real server keeps hashes: it is a test double, not a copy of the server.

interface WaitingRow {
  box1: string | null;
  box2: string | null;
  pick1: string | null;
  pick2: string | null;
  /** Alerts the first phone left for the second. */
  alerts: string[];
}

export interface StoredMessage {
  id: string;
  inbox_id: string;
  payload: string;
}

export interface MatchingServer {
  devices: Map<string, string>;
  inboxes: Map<string, string>;
  /** Messages waiting, oldest first. */
  messages: StoredMessage[];
  /** What a successful notify does: stores the delivery. Tests call it to model "stored, but the answer was lost". */
  accept(body: unknown): void;
  rows: Map<string, WaitingRow>;
  burned: Set<string>;
}

const body = (b: unknown) => b as Record<string, string>;
const forbidden = (detail: string): Reply => ({ status: 403, body: { detail } });

/** Registers the v3 card-swap routes on a fake server. Phones are told apart by their own store, not by the server. */
export function matchingServer(server: FakeServer): MatchingServer {
  const state: MatchingServer = {
    devices: new Map(),
    inboxes: new Map(),
    messages: [],
    rows: new Map(),
    burned: new Set(),
    accept(b) {
      const { deliveries } = b as { deliveries: { inbox_id: string; payload: string }[] };
      for (const d of deliveries) {
        if (state.inboxes.has(d.inbox_id)) {
          counter += 1;
          state.messages.push({ id: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`, inbox_id: d.inbox_id, payload: d.payload });
        }
      }
    },
  };
  let counter = 0;
  server.handle("POST /v3/devices", (b) => {
    const { device_id, device_credential } = body(b);
    const known = state.devices.get(device_id);
    if (known !== undefined && known !== device_credential) {
      return forbidden("device_mismatch");
    }
    state.devices.set(device_id, device_credential);
    return { status: 200, body: { status: "ok" } };
  });
  server.handle("POST /v3/inboxes", (b) => {
    const { inbox_id, inbox_secret } = body(b);
    if (!state.inboxes.has(inbox_id)) {
      state.inboxes.set(inbox_id, inbox_secret);
    }
    return { status: 200, body: { status: "ok" } };
  });
  server.handle("DELETE /v3/inboxes", (b) => {
    let deleted = 0;
    for (const i of (b as { inboxes: { inbox_id: string; inbox_secret: string }[] }).inboxes) {
      if (state.inboxes.get(i.inbox_id) === i.inbox_secret) {
        state.inboxes.delete(i.inbox_id);
        deleted += 1;
      }
    }
    return { status: 200, body: { status: "ok", deleted } };
  });
  server.handle("DELETE /v3/devices", (b) => {
    const { device_id, device_credential, inboxes } = b as {
      device_id: string;
      device_credential: string;
      inboxes: { inbox_id: string; inbox_secret: string }[];
    };
    if (state.devices.get(device_id) !== device_credential) {
      return forbidden("device_mismatch");
    }
    if (!inboxes.every((i) => state.inboxes.get(i.inbox_id) === i.inbox_secret)) {
      return forbidden("unknown_inbox"); // deletes nothing
    }
    for (const i of inboxes) {
      state.inboxes.delete(i.inbox_id);
    }
    state.devices.delete(device_id);
    return { status: 200, body: { status: "ok" } };
  });
  server.handle("POST /v3/cards", (b) => {
    const { route_id, pickup_secret, box } = body(b);
    const row = state.rows.get(route_id);
    if (row && row.pick2 !== null && (row.pick1 === pickup_secret || row.pick2 === pickup_secret)) {
      // A re-scan after the exchange: the other box again; the stored boxes are never replaced.
      return { status: 200, body: { status: "paired", box: row.pick1 === pickup_secret ? row.box2 : row.box1, ...(row.pick2 === pickup_secret && row.alerts.length > 0 ? { alerts: row.alerts } : {}) } };
    }
    if (state.burned.has(route_id)) {
      return { status: 409, body: { detail: "code_in_use" } };
    }
    if (!row) {
      state.rows.set(route_id, { box1: box, box2: null, pick1: pickup_secret, pick2: null, alerts: [] });
      return { status: 200, body: { status: "waiting" } };
    }
    if (row.pick2 === null && row.pick1 === pickup_secret) {
      row.box1 = box; // a re-scan replaces the stored box while the partner has not joined
      return { status: 200, body: { status: "waiting" } };
    }
    if (row.pick2 === null) {
      row.box2 = box;
      row.pick2 = pickup_secret;
      state.burned.add(route_id);
      return { status: 200, body: { status: "paired", box: row.box1, ...(row.alerts.length > 0 ? { alerts: row.alerts } : {}) } };
    }
    return { status: 409, body: { detail: "code_in_use" } };
  });
  const own = (row: WaitingRow | undefined, secret: string): 1 | 2 | null =>
    row && row.pick1 === secret ? 1 : row && row.pick2 === secret ? 2 : null;
  server.handle("POST /v3/cards/pickup", (b) => {
    const { route_id, pickup_secret } = body(b);
    const row = state.rows.get(route_id);
    const side = own(row, pickup_secret);
    return side === null ? forbidden("unknown_card") : { status: 200, body: { box: side === 1 ? row!.box2 : row!.box1 } };
  });
  server.handle("POST /v3/cards/confirm", (b) => {
    const { route_id, pickup_secret } = body(b);
    const row = state.rows.get(route_id);
    const side = own(row, pickup_secret);
    if (side === null) {
      return forbidden("unknown_card");
    }
    if (side === 1) {
      row!.box2 = null;
      row!.pick1 = "confirmed";
    } else {
      row!.box1 = null;
      row!.alerts = [];
      row!.pick2 = "confirmed";
    }
    if (row!.pick1 === "confirmed" && row!.pick2 === "confirmed") {
      state.rows.delete(route_id);
    }
    return { status: 200, body: { status: "ok" } };
  });
  server.handle("POST /v3/cards/withdraw", (b) => {
    const { route_id, pickup_secret } = body(b);
    const row = state.rows.get(route_id);
    const side = own(row, pickup_secret);
    if (side === null) {
      return forbidden("unknown_card");
    }
    row!.alerts = [];
    if (row!.pick2 === null) {
      state.rows.delete(route_id); // not burned: the card can be used again
    } else if (side === 1) {
      row!.box1 = null;
      row!.pick1 = null;
    } else {
      row!.box2 = null;
      row!.pick2 = null;
    }
    return { status: 200, body: { status: "ok" } };
  });
  server.handle("POST /v3/cards/alert", (b) => {
    const { route_id, pickup_secret, payload } = body(b);
    const row = state.rows.get(route_id);
    if (own(row, pickup_secret) === null) {
      return forbidden("unknown_card");
    }
    if (row!.pick2 !== null || state.burned.has(route_id)) {
      return { status: 200, body: { status: "scanned" } };
    }
    if (!row!.alerts.includes(payload)) {
      row!.alerts.push(payload);
    }
    return { status: 200, body: { status: "left" } };
  });
  const proven = (list: { inbox_id: string; inbox_secret: string }[]) =>
    list.every((i) => state.inboxes.get(i.inbox_id) === i.inbox_secret);
  server.handle("POST /v3/inbox", (b) => {
    const { inboxes } = b as { inboxes: { inbox_id: string; inbox_secret: string }[] };
    if (!proven(inboxes)) {
      return forbidden("unknown_inbox");
    }
    const ids = new Set(inboxes.map((i) => i.inbox_id));
    const messages = state.messages
      .filter((m) => ids.has(m.inbox_id))
      .slice(0, 200)
      .map((m) => ({ id: m.id, inbox_id: m.inbox_id, enc: m.payload }));
    return { status: 200, body: { messages } };
  });
  server.handle("POST /v3/inbox/confirm", (b) => {
    const { inboxes, ids } = b as { inboxes: { inbox_id: string; inbox_secret: string }[]; ids: string[] };
    if (!proven(inboxes)) {
      return forbidden("unknown_inbox");
    }
    const mine = new Set(inboxes.map((i) => i.inbox_id));
    const before = state.messages.length;
    state.messages = state.messages.filter((m) => !(ids.includes(m.id) && mine.has(m.inbox_id)));
    return { status: 200, body: { status: "ok", deleted: before - state.messages.length } };
  });
  const used = new Set<string>();
  server.handle("POST /v3/notify", (b) => {
    const { campaign_id } = b as { campaign_id: string };
    if (used.has(campaign_id)) {
      return { status: 409, body: { detail: "campaign_already_used" } };
    }
    used.add(campaign_id);
    state.accept(b);
    return { status: 200, body: { status: "ok" } };
  });
  return state;
}

/** One infection for every contact: most sending rules do not depend on how many are reported. */
export function sendOne(contacts: readonly CardRecord[], sti: string, hooks: NotifyHooks, now?: number): Promise<NotifyOutcome> {
  return sendAlerts(contacts.map((card) => ({ card, stis: [sti] })), [sti], hooks, now);
}
