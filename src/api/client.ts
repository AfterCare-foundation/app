// Thin client for the AfterCare backend: `/v3` only (backend docs/CRYPTO.md section 5), plus
// `GET /health`. Request shapes mirror the backend's models. Raw tokens never appear here.

import type { Platform } from "../crypto/contract";

const FALLBACK_BASE_URL = "http://127.0.0.1:8000";

export function apiBaseUrl(): string {
  // EXPO_PUBLIC_API_URL wins, so a tester can point a build at a hosted dev
  // backend without editing app.json.
  const fromEnv = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (fromEnv) {
    return fromEnv.replace(/\/+$/, "");
  }
  // Loaded here so the unit tests (plain Node) can import this file.
  const Constants = (require("expo-constants") as typeof import("expo-constants")).default;
  const extra = Constants.expoConfig?.extra as { apiBaseUrl?: unknown } | undefined;
  return typeof extra?.apiBaseUrl === "string" ? extra.apiBaseUrl : FALLBACK_BASE_URL;
}

/**
 * Only a development build may talk to the server over plain http (a backend on the developer's
 * own machine). Every other build refuses: a device credential, inbox secrets and pickup secrets
 * go in these requests, so a missing or mistyped server address must fail closed, not fall back to
 * cleartext on the phone's own loopback address, where any other app could answer.
 */
let cleartextForTesting = false;

export function allowCleartextForTesting(allow: boolean): void {
  cleartextForTesting = allow;
}

function mayUseCleartext(): boolean {
  return __DEV__ || cleartextForTesting;
}

// Polling retries every few seconds, so log only when the connection drops and when it returns.
let unreachable = false;

/** Thrown by `send` when fetch itself rejected; each caller maps it to its own error type. */
class NetworkFailure {
  constructor(readonly url: string) {}
}

async function send(
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
): Promise<{ response: Response; parsed: unknown }> {
  const base = apiBaseUrl();
  if (!/^https:\/\//i.test(base) && !mayUseCleartext()) {
    throw new NetworkFailure(""); // refused before any request; the reason is not worth a log line with an address in it
  }
  const url = `${base}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (__DEV__ && !unreachable) {
      console.warn(`[api] ${method} ${path} failed before a response (further failures are not logged):`, error);
    }
    unreachable = true;
    throw new NetworkFailure(url);
  }

  if (unreachable) {
    unreachable = false;
    if (__DEV__) {
      console.log(`[api] server reachable again (${method} ${path})`);
    }
  }

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  return { response, parsed };
}

/** Server reachability for the Settings line. The only request that is not under `/v3`. */
export async function health(): Promise<boolean> {
  try {
    const { response, parsed } = await send("GET", "/health");
    return response.ok && (parsed as { status?: unknown } | null)?.status === "ok";
  } catch {
    return false;
  }
}

// ---- v3 matching (CRYPTO.md §5.4) ----
// Bodies refuse unknown fields, so every request is rebuilt from named fields.
// Never log a v3 body: it holds device credentials, inbox secrets, pickup secrets and boxes.
// One delivery per notify request, one card per card write, one inbox per confirm (§5.5):
// the types below make a longer list impossible to write.

/** 64 lowercase hex characters. */
export interface V3Inbox {
  inbox_id: string;
  inbox_secret: string;
}

export interface V3Device {
  device_id: string;
  device_credential: string;
  push_token: string;
  platform: Platform;
  lang?: "en" | "de";
}

export interface V3CardProof {
  route_id: string;
  pickup_secret: string;
}

/** A box is 380 Base64 characters. */
export interface V3JoinCard extends V3CardProof {
  box: string;
}

export interface V3Delivery {
  device_id: string;
  inbox_id: string;
  /** 380 Base64 characters, sealed with the card's msg_key. */
  payload: string;
}

export interface V3OkResponse {
  status: "ok";
}

/** `alerts`: what the first phone left with the card, for the second scanner. Empty when there is nothing. */
export type V3JoinResponse = { status: "waiting" } | { status: "paired"; box: string | null; alerts: string[] };

/** `scanned`: the partner was faster and nothing was stored. Their box is there to collect. */
export type V3LeaveResult = "left" | "scanned";

export interface V3Message {
  id: string;
  inbox_id: string;
  enc: string;
}

export interface V3InboxResponse {
  messages: V3Message[];
}

export interface V3ConfirmResponse {
  status: "ok";
  deleted: number;
}

export type V3ErrorCode =
  | "device_mismatch"
  | "unknown_inbox"
  | "unknown_card"
  | "code_in_use"
  | "campaign_already_used"
  | "busy"
  | "too_large"
  | "invalid"
  | "network"
  | "unexpected";

/** `status` is 0 for a network failure. The message never carries a body or the server's detail. */
export class V3Error extends Error {
  readonly code: V3ErrorCode;
  readonly status: number;

  constructor(path: string, status: number, code: V3ErrorCode) {
    super(`${path}: ${status} ${code}`);
    this.name = "V3Error";
    this.code = code;
    this.status = status;
  }
}

function v3CodeFor(status: number, detail: unknown): V3ErrorCode {
  if (status === 413) return "too_large";
  if (status === 422) return "invalid";
  if (status === 403 && detail === "device_mismatch") return "device_mismatch";
  if (status === 403 && detail === "unknown_inbox") return "unknown_inbox";
  if (status === 403 && detail === "unknown_card") return "unknown_card";
  if (status === 409 && detail === "code_in_use") return "code_in_use";
  if (status === 409 && detail === "campaign_already_used") return "campaign_already_used";
  if (status === 503 && detail === "busy") return "busy";
  return "unexpected";
}

async function v3Request<T>(method: "POST" | "DELETE", path: string, body: unknown): Promise<T> {
  let result: { response: Response; parsed: unknown };
  try {
    result = await send(method, path, body);
  } catch (error) {
    if (error instanceof NetworkFailure) {
      throw new V3Error(path, 0, "network");
    }
    throw error;
  }
  const { response, parsed } = result;
  if (!response.ok) {
    const detail = typeof parsed === "object" && parsed !== null ? (parsed as { detail?: unknown }).detail : undefined;
    const code = v3CodeFor(response.status, detail);
    if (__DEV__) {
      console.warn(`[api] ${method} ${path} → ${response.status} ${code}`);
    }
    throw new V3Error(path, response.status, code);
  }
  return parsed as T;
}

const pickInbox = (i: V3Inbox): V3Inbox => ({ inbox_id: i.inbox_id, inbox_secret: i.inbox_secret });
const pickProof = (c: V3CardProof): V3CardProof => ({ route_id: c.route_id, pickup_secret: c.pickup_secret });

/** Registers this phone, or refreshes its token, platform and language. Call at most once a day. */
export function v3RegisterDevice(device: V3Device): Promise<V3OkResponse> {
  const body: Record<string, unknown> = {
    device_id: device.device_id,
    device_credential: device.device_credential,
    push_token: device.push_token,
    platform: device.platform,
  };
  if (device.lang !== undefined) {
    body.lang = device.lang;
  }
  return v3Request("POST", "/v3/devices", body);
}

/**
 * "Delete my data", last step: removes the device. Pass `inboxes: []` after `v3DeleteInboxes`: an
 * inbox the server cannot prove fails the whole request and deletes nothing. At most 100.
 */
export function v3DeleteDevice(
  device: Pick<V3Device, "device_id" | "device_credential">,
  inboxes: readonly V3Inbox[] = [],
): Promise<V3OkResponse> {
  return v3Request("DELETE", "/v3/devices", {
    device_id: device.device_id,
    device_credential: device.device_credential,
    inboxes: inboxes.map(pickInbox),
  });
}

/** A fresh inbox for one pairing. Create it before the scan. */
export function v3CreateInbox(inbox: V3Inbox): Promise<V3OkResponse> {
  return v3Request("POST", "/v3/inboxes", pickInbox(inbox));
}

/**
 * Deletes inboxes (and their messages) by proof of their secrets, 1 to 100 per request. A wrong
 * secret or unknown id counts 0 and is not an error, so a lost answer can be resent as it was.
 */
export function v3DeleteInboxes(inboxes: readonly V3Inbox[]): Promise<V3ConfirmResponse> {
  return v3Request("DELETE", "/v3/inboxes", { inboxes: inboxes.map(pickInbox) });
}

/** First or second scan of a card. `waiting`, or `paired` with the other phone's box (or null). */
export async function v3JoinCard(card: V3JoinCard): Promise<V3JoinResponse> {
  const result = await v3Request<Partial<{ status: unknown; box: unknown; alerts: unknown }> | null>("POST", "/v3/cards", {
    ...pickProof(card),
    box: card.box,
  });
  if (result?.status === "waiting") {
    return { status: "waiting" };
  }
  if (result?.status === "paired" && (result.box === null || typeof result.box === "string")) {
    const alerts = Array.isArray(result.alerts) ? result.alerts.filter((a): a is string => typeof a === "string") : [];
    return { status: "paired", box: result.box, alerts };
  }
  throw new V3Error("/v3/cards", 200, "unexpected");
}

/** The first phone asks for the second phone's box. `null` while nothing is there. */
export async function v3PickupCard(card: V3CardProof): Promise<string | null> {
  const result = await v3Request<{ box?: unknown } | null>("POST", "/v3/cards/pickup", pickProof(card));
  if (result === null || (result.box !== null && typeof result.box !== "string")) {
    throw new V3Error("/v3/cards/pickup", 200, "unexpected");
  }
  return result.box;
}

/** Call only after the received box is stored. Deletes that box on the server. */
export function v3ConfirmCard(card: V3CardProof): Promise<V3OkResponse> {
  return v3Request("POST", "/v3/cards/confirm", pickProof(card));
}

/** Takes this phone's own box back. One card per request. A repeat answers 403 unknown_card. */
export function v3WithdrawCard(card: V3CardProof): Promise<V3OkResponse> {
  return v3Request("POST", "/v3/cards/withdraw", pickProof(card));
}

/** Leaves a locked alert with a card the partner has not scanned yet. The same payload again is stored once. */
export async function v3LeaveAlert(card: V3CardProof, payload: string): Promise<V3LeaveResult> {
  const result = await v3Request<{ status?: unknown } | null>("POST", "/v3/cards/alert", { ...pickProof(card), payload });
  if (result?.status !== "left" && result?.status !== "scanned") {
    throw new V3Error("/v3/cards/alert", 200, "unexpected");
  }
  return result.status;
}

/** One delivery per request, with its own campaign id (CRYPTO.md §5.5). 409 means already sent. */
export function v3Notify(campaignId: string, delivery: V3Delivery): Promise<V3OkResponse> {
  return v3Request("POST", "/v3/notify", {
    campaign_id: campaignId,
    deliveries: [{ device_id: delivery.device_id, inbox_id: delivery.inbox_id, payload: delivery.payload }],
  });
}

/** All of this phone's inboxes in one request, 1 to 100. Deletes nothing. */
export async function v3Inbox(
  inboxes: readonly V3Inbox[],
  flags?: { firstOpenToday?: boolean; firstOpenThisMonth?: boolean },
): Promise<V3InboxResponse> {
  const body: Record<string, unknown> = { inboxes: inboxes.map(pickInbox) };
  if (flags?.firstOpenToday === true) {
    body.first_open_today = true;
  }
  if (flags?.firstOpenThisMonth === true) {
    body.first_open_this_month = true;
  }
  const result = await v3Request<Partial<V3InboxResponse> | null>("POST", "/v3/inbox", body);
  if (!result || !Array.isArray(result.messages)) {
    throw new V3Error("/v3/inbox", 200, "unexpected");
  }
  return result as V3InboxResponse;
}

/** One inbox per request (a confirm is a write). `ids` are message ids, 1 to 200. */
export function v3ConfirmMessages(inbox: V3Inbox, ids: readonly string[]): Promise<V3ConfirmResponse> {
  return v3Request("POST", "/v3/inbox/confirm", { inboxes: [pickInbox(inbox)], ids: [...ids] });
}
