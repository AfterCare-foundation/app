// Shared harness for the flow tests: an in-memory store and a routed fetch stub. Not a test file.
// Nothing here prints a body, a key or a token.

import { randomBytes } from "node:crypto";

import { setRandomSourceForTesting } from "../src/crypto/random";
import { setStoreBackendForTesting, type StoreBackend } from "../src/storage/secureStore";

process.env.EXPO_PUBLIC_API_URL = "http://api.test";
(globalThis as Record<string, unknown>).__DEV__ = false;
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

/** A `fetch` stub. Routes look like `POST /v2/slots`. An unrouted call answers 599. */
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
