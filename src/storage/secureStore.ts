// Everything the app keeps on the phone lives in the OS keystore via
// expo-secure-store (iOS Keychain / Android Keystore).
//
// Layout (one key per record so no single value grows past the 2 KB
// SecureStore limit):
//   device                 DeviceIdentity JSON
//   cards.index            comma-separated et_hash list, newest last
//   card.<et_hash>         CardRecord JSON (includes the raw token)
//   alerts.index           comma-separated alert ids, newest last
//   alert.<id>             AlertRecord JSON
//   sent.index             comma-separated sent-log ids, newest last
//   sent.<id>              SentRecord JSON (when and what, never to whom)
//   install.secret         32 random bytes, hex. Created once; every v2 slot secret and own seal key derives from it
//   v2pk.<et_hash>         the partner's seal key for that card, 64 hex. Outside CardRecord on purpose
//   usage.flags            which usage flags were already sent (UTC day, UTC month, new_install)
//   cutover.v2             progress of the one-time move off v1 (routing.ts)
//   match.device           MatchDevice JSON: this phone's v3 device id and credential
//   sender.log             whole hours of the campaigns sent in the last 30 days (senderLimit.ts).
//                          The only record that survives "Delete my data" and the reset
//   schema                 "matching" once the v2 data was cleared (resetOldDataOnce)
//   sends.index / send.<id>            one alert still to be sent: the exact request body, so a retry
//                                      replays it byte for byte. Holds the partner's address and a payload
//   sendgroups.index / sendgroup.<id>  one Notify tap: its infection, and whether it was counted

import type { TestCheck, TestResult } from "../testRules";

import {
  credentialHex,
  etHash,
  pushIdHash,
  type Platform as ApiPlatform,
} from "../crypto/contract";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { bytesToBase64, base64ToBytes } from "../crypto/encoding";
import { MAX_RETEST_DELAY_MS } from "../advice";
import { randomCredential, randomDelayMs, randomUuid } from "../crypto/random";
import { pruneLog, withCampaign } from "../senderLimit";

/** Where records are kept. The default is the OS keystore; tests swap in a Map. */
export interface StoreBackend {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

let nativeBackend: StoreBackend | null = null;
let testBackend: StoreBackend | null = null;

function native(): StoreBackend {
  if (!nativeBackend) {
    // Loaded here so the unit tests (plain Node) can import this file.
    const SecureStore = require("expo-secure-store") as typeof import("expo-secure-store");
    const options: import("expo-secure-store").SecureStoreOptions = {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    };
    nativeBackend = {
      getItem: (key) => SecureStore.getItemAsync(key, options),
      setItem: (key, value) => SecureStore.setItemAsync(key, value, options),
      deleteItem: (key) => SecureStore.deleteItemAsync(key, options),
    };
  }
  return nativeBackend;
}

/** Tests only: `null` restores the OS keystore. Also forgets the remembered install secret. */
export function setStoreBackendForTesting(backend: StoreBackend | null): void {
  testBackend = backend;
  installSecret = null;
  matchDevice = null;
}

const store = {
  getItem: (key: string) => (testBackend ?? native()).getItem(key),
  setItem: (key: string, value: string) => (testBackend ?? native()).setItem(key, value),
  deleteItem: (key: string) => (testBackend ?? native()).deleteItem(key),
};

const KEY_DEVICE = "device";
const KEY_CARDS = "cards.index";
const KEY_ALERTS = "alerts.index";
const KEY_SENT = "sent.index";
const KEY_TESTS = "tests.index";
const KEY_SENDER_LOG = "sender.log";
const KEY_SENDS = "sends.index";
const KEY_SEND_GROUPS = "sendgroups.index";

export interface DeviceIdentity {
  /** 32 random bytes, hex. Sent on every mutating request. */
  credentialHex: string;
  /** Stub push token. Stays fixed for this install so push_id_hash is stable. */
  pushToken: string;
  pushIdHash: string;
  platform: ApiPlatform;
  createdAt: string;
  /** Set after the first successful /subscribe. Until then the server has never heard of this device. */
  subscribedAt?: string;
}

export interface CardRecord {
  etHash: string;
  /** Raw 16-byte token, Base64. Needed to encrypt and decrypt for this card. */
  tokenB64: string;
  scannedAt: string;
  /** Set after a successful POST /notify for this card. */
  notifiedAt: string | null;
  /** Every infection this contact was already told about. */
  notifiedStis: string[];
  lastPushed: number | null;
  /** From the last v2 inbox pull: someone else is on this card. Absent until the first pull. */
  connected?: boolean;
  /** A single-card inbox probe answered 403: the slot is gone. Cleared by scanning the card again. */
  expiredAt?: string;
  /** v3: this phone's inbox for this pairing (created before the scan). The secret never leaves the phone except to the server. */
  inbox?: { inboxIdHex: string; inboxSecretHex: string };
  /** v3: where to notify the partner, from their box. Absent until the box arrived and was stored. */
  partner?: { deviceIdHex: string; inboxIdHex: string };
  /**
   * v3: "waiting" = our box is on the server, no partner box yet; "paired" = the partner's box is
   * stored but not yet confirmed to the server; "done" = confirmed, the server holds nothing more.
   */
  pairing?: "waiting" | "paired" | "done";
}

/** This phone's v3 identity on the server. The ids are random; the server stores only their hashes. */
export interface MatchDevice {
  deviceIdHex: string;
  credentialHex: string;
  createdAt: string;
  /** Token and language the server last accepted on `POST /v3/devices`; null before the first success. */
  acceptedToken: string | null;
  acceptedLang: "en" | "de" | null;
  /** UTC day (YYYY-MM-DD) of the last successful registration, so it runs at most once a day. */
  registeredOn: string | null;
}

/** One tap of Notify (one infection) whose alerts are not all sent yet. */
export interface PendingGroup {
  id: string;
  sti: string;
  createdAt: string;
  /** The campaign went into the sender log (its first request was accepted). Set once. */
  counted: boolean;
  /** The local follow-up of a first delivery ran (the "I notified people" line, retests, unread alerts). Set once. */
  recorded: boolean;
}

/** One alert for one contact, saved before it is sent. `id` is its campaign id and is never reused. */
export interface PendingSend {
  id: string;
  groupId: string;
  etHash: string;
  createdAt: string;
  /**
   * The partner's address. Missing while the partner has not scanned the card yet: it is filled
   * in once, when the pairing finishes, and then replayed unchanged.
   */
  deviceId?: string;
  inboxId?: string;
  /** 380 Base64 characters, already encrypted. Replayed unchanged on every retry. */
  payload: string;
  /** When the first request for this alert went out; retries stop 7 days later. */
  firstTriedAt?: string;
}

export interface AlertRecord {
  id: string;
  receivedAt: string;
  alert: string;
  enc: string;
  /** The message id inside the plaintext (v2 and v1.5 messages). Used with `sti` to drop repeats. */
  messageId?: string;
  /** Card that decrypted it, or null when no local token fits. */
  etHash: string | null;
  sti: string | null;
  /** Set when the user taps the card's button. Local only. */
  acknowledgedAt: string | null;
  /** The retest reminder with this many days has been dismissed (see advice.ts `retestDue`). */
  retestDismissedDays?: number;
  /** Random delay (0 to 72 hours) added to every retest reminder of this alert. Chosen when it is opened. */
  retestDelayMs?: number;
  /** Set on an alert the phone raised itself for a retest (id of the alert it follows). Looks like any other alert. */
  retestOf?: string;
  /**
   * The contact was made before the user's own positive result for this infection, so nothing is
   * asked of them. Home says so; the To-do list and retest reminders skip it.
   */
  noAction?: boolean;
  /** What a recorded test said about this alert (testRules.ts). Set once, never re-evaluated. */
  testCheck?: TestCheck;
  /** The user removed this exposure from the To-do list without a test result. */
  closedAt?: string;
}

/** One line of the local "I notified people" log. No contacts, no counts. */
export interface SentRecord {
  id: string;
  sentAt: string;
  /** The text that was encrypted for recipients: a known type or the typed name. */
  sti: string;
}

async function readJson<T>(key: string): Promise<T | null> {
  const raw = await store.getItem(key);
  if (raw === null) {
    return null;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  await store.setItem(key, JSON.stringify(value));
}

async function readIndex(key: string): Promise<string[]> {
  const raw = await store.getItem(key);
  return raw ? raw.split(",").filter(Boolean) : [];
}

async function writeIndex(key: string, ids: string[]): Promise<void> {
  await store.setItem(key, ids.join(","));
}

function apiPlatform(): ApiPlatform {
  // The server accepts only ios or android. Web and others map to ios so
  // local development on a Mac still talks to the API.
  const { Platform } = require("react-native") as typeof import("react-native");
  return Platform.OS === "android" ? "android" : "ios";
}

/** Creates the device identity on first launch, then reuses it forever. */
export async function loadOrCreateDevice(): Promise<DeviceIdentity> {
  const existing = await readJson<DeviceIdentity>(KEY_DEVICE);
  if (existing) {
    return existing;
  }
  const platform = apiPlatform();
  const pushToken = `stub-${platform}-${randomUuid()}`;
  const identity: DeviceIdentity = {
    credentialHex: credentialHex(randomCredential()),
    pushToken,
    pushIdHash: pushIdHash(pushToken),
    platform,
    createdAt: new Date().toISOString(),
  };
  await writeJson(KEY_DEVICE, identity);
  return identity;
}

/** The stored identity, or null. Unlike `loadOrCreateDevice` it never creates one. */
export async function loadStoredDevice(): Promise<DeviceIdentity | null> {
  return readJson<DeviceIdentity>(KEY_DEVICE);
}

const KEY_MATCH_DEVICE = "match.device";
let matchDevice: Promise<MatchDevice> | null = null;

function newMatchDevice(): MatchDevice {
  return {
    deviceIdHex: bytesToHex(randomCredential()),
    credentialHex: bytesToHex(randomCredential()),
    createdAt: new Date().toISOString(),
    acceptedToken: null,
    acceptedLang: null,
    registeredOn: null,
  };
}

function validMatchDevice(raw: Partial<MatchDevice> | null): raw is MatchDevice {
  return (
    raw !== null &&
    typeof raw.deviceIdHex === "string" &&
    /^[0-9a-f]{64}$/.test(raw.deviceIdHex) &&
    typeof raw.credentialHex === "string" &&
    /^[0-9a-f]{64}$/.test(raw.credentialHex)
  );
}

/** The stored v3 identity, or null. Never creates one. */
export async function loadMatchDevice(): Promise<MatchDevice | null> {
  const raw = await readJson<Partial<MatchDevice>>(KEY_MATCH_DEVICE);
  if (!validMatchDevice(raw)) {
    return null;
  }
  return {
    ...raw,
    acceptedToken: typeof raw.acceptedToken === "string" ? raw.acceptedToken : null,
    acceptedLang: raw.acceptedLang === "en" || raw.acceptedLang === "de" ? raw.acceptedLang : null,
    registeredOn: typeof raw.registeredOn === "string" ? raw.registeredOn : null,
  };
}

/**
 * The v3 identity, created once. One in-flight promise is shared, so two callers never make two
 * identities (the second would orphan the first on the server). Only success is remembered.
 */
export function loadOrCreateMatchDevice(): Promise<MatchDevice> {
  if (!matchDevice) {
    const attempt = (async () => {
      const existing = await loadMatchDevice();
      if (existing) {
        return existing;
      }
      const fresh = newMatchDevice();
      await writeJson(KEY_MATCH_DEVICE, fresh);
      return fresh;
    })();
    matchDevice = attempt;
    attempt.catch(() => {
      if (matchDevice === attempt) {
        matchDevice = null;
      }
    });
  }
  return matchDevice;
}

export async function saveMatchDevice(device: MatchDevice): Promise<void> {
  await writeJson(KEY_MATCH_DEVICE, device);
  matchDevice = null;
}

/**
 * A brand-new identity, for `403 device_mismatch`: the server has no device with this id and
 * credential. Partners hold the old id in their boxes and can no longer wake this phone; their
 * messages still land in this phone's inboxes.
 */
export async function replaceMatchDevice(): Promise<MatchDevice> {
  const fresh = newMatchDevice();
  await saveMatchDevice(fresh);
  return fresh;
}

const KEY_INSTALL_SECRET = "install.secret";
let installSecret: Promise<Uint8Array> | null = null;

/**
 * The install secret, created once. One in-flight promise is shared, so two callers never make
 * two secrets (that would orphan every card joined with the first). Only success is remembered.
 * A read that throws (Keychain locked) throws: a secret is created only when the read says "none".
 */
export function loadOrCreateInstallSecret(): Promise<Uint8Array> {
  if (!installSecret) {
    const attempt = (async () => {
      const raw = await store.getItem(KEY_INSTALL_SECRET);
      if (raw !== null) {
        if (!/^[0-9a-f]{64}$/.test(raw)) {
          throw new Error("Stored install secret is unreadable");
        }
        return hexToBytes(raw);
      }
      const fresh = randomCredential();
      await store.setItem(KEY_INSTALL_SECRET, bytesToHex(fresh));
      return fresh;
    })();
    installSecret = attempt;
    attempt.catch(() => {
      if (installSecret === attempt) {
        installSecret = null;
      }
    });
  }
  return installSecret;
}

/** The partner's seal key for one card, kept apart from the card record. */
export async function savePartnerKey(hash: string, key: Uint8Array): Promise<void> {
  await store.setItem(`v2pk.${hash}`, bytesToHex(key));
}

export async function loadPartnerKey(hash: string): Promise<Uint8Array | null> {
  const raw = await store.getItem(`v2pk.${hash}`);
  return raw !== null && /^[0-9a-f]{64}$/.test(raw) ? hexToBytes(raw) : null;
}

export async function deletePartnerKey(hash: string): Promise<void> {
  await store.deleteItem(`v2pk.${hash}`);
}

export interface UsageFlags {
  /** UTC day (YYYY-MM-DD) `first_open_today` last went out in a request that succeeded. */
  day: string | null;
  /** UTC month (YYYY-MM), same for `first_open_this_month`. */
  month: string | null;
  /** "due": the next join says `new_install`. "never": this install had v1 data, so it is not new. */
  newInstall: "due" | "sent" | "never";
}

const KEY_USAGE = "usage.flags";

export async function loadUsageFlags(): Promise<UsageFlags> {
  const raw = await readJson<Partial<UsageFlags>>(KEY_USAGE);
  return {
    day: typeof raw?.day === "string" ? raw.day : null,
    month: typeof raw?.month === "string" ? raw.month : null,
    newInstall: raw?.newInstall === "sent" || raw?.newInstall === "never" ? raw.newInstall : "due",
  };
}

export async function saveUsageFlags(flags: UsageFlags): Promise<void> {
  await writeJson(KEY_USAGE, flags);
}

export type CutoverStep = "pull" | "delete" | "local" | "done";

/** `step` is the last step finished. `notice` is true while the "scan again" notice is still owed. */
export interface CutoverState {
  step: CutoverStep;
  notice: boolean;
}

const KEY_CUTOVER = "cutover.v2";

export async function loadCutover(): Promise<CutoverState | null> {
  const raw = await readJson<Partial<CutoverState>>(KEY_CUTOVER);
  if (raw?.step === "pull" || raw?.step === "delete" || raw?.step === "local" || raw?.step === "done") {
    return { step: raw.step, notice: raw.notice === true };
  }
  return null;
}

export async function saveCutover(state: CutoverState): Promise<void> {
  await writeJson(KEY_CUTOVER, state);
}

/** Cutover step 3: v1 cards and the v1 identity go. Alerts, tests, the sent log and settings stay. */
export async function deleteV1Cards(): Promise<void> {
  const cards = await readIndex(KEY_CARDS);
  await Promise.all(cards.map((id) => store.deleteItem(`card.${id}`)));
  await store.deleteItem(KEY_CARDS);
  await store.deleteItem(KEY_DEVICE);
}

/** Saves the identity again, after its push token was replaced on the server. */
export async function saveDevice(identity: DeviceIdentity): Promise<void> {
  await writeJson(KEY_DEVICE, identity);
}

/** Older saves kept one `notifiedSti`; turn it into the list. */
function normalizeCard(raw: (CardRecord & { notifiedSti?: string | null }) | null): CardRecord | null {
  if (!raw) {
    return null;
  }
  const { notifiedSti, ...card } = raw;
  const list = Array.isArray(card.notifiedStis) ? card.notifiedStis : [];
  return { ...card, notifiedStis: notifiedSti && !list.includes(notifiedSti) ? [...list, notifiedSti] : list };
}

export async function listCards(): Promise<CardRecord[]> {
  const ids = await readIndex(KEY_CARDS);
  const cards = await Promise.all(ids.map((id) => getCard(id)));
  return cards.filter((c): c is CardRecord => c !== null).reverse();
}

export async function getCard(hash: string): Promise<CardRecord | null> {
  return normalizeCard(await readJson<CardRecord>(`card.${hash}`));
}

export function cardToken(card: CardRecord): Uint8Array {
  return base64ToBytes(card.tokenB64);
}

/** Stores a scanned card. Call only after POST /subscribe returned 200. */
export async function saveCard(token: Uint8Array): Promise<CardRecord> {
  const hash = etHash(token);
  const existing = await getCard(hash);
  if (existing) {
    return existing;
  }
  const record: CardRecord = {
    etHash: hash,
    tokenB64: bytesToBase64(token),
    scannedAt: new Date().toISOString(),
    notifiedAt: null,
    notifiedStis: [],
    lastPushed: null,
  };
  await writeJson(`card.${hash}`, record);
  const ids = await readIndex(KEY_CARDS);
  if (!ids.includes(hash)) {
    ids.push(hash);
    await writeIndex(KEY_CARDS, ids);
  }
  return record;
}

/**
 * Stores a card for the v3 pairing, with this phone's inbox, before the scan goes to the server.
 * `etHash` is only the local id of the record (a hash of the token); v3 never sends it. A card
 * already held is returned unchanged.
 */
export async function saveMatchCard(
  token: Uint8Array,
  inbox: { inboxIdHex: string; inboxSecretHex: string },
): Promise<CardRecord> {
  const existing = await getCard(etHash(token));
  if (existing) {
    return existing;
  }
  const record = await saveCard(token);
  return (await updateCard(record.etHash, { inbox, pairing: "waiting" })) ?? record;
}

/** Removes one card and its partner key from the phone. Alerts that came through it stay. */
export async function deleteCard(hash: string): Promise<void> {
  const ids = await readIndex(KEY_CARDS);
  await writeIndex(KEY_CARDS, ids.filter((id) => id !== hash));
  await store.deleteItem(`card.${hash}`);
  await store.deleteItem(`v2pk.${hash}`);
}

export async function updateCard(
  hash: string,
  patch: Partial<Omit<CardRecord, "etHash" | "tokenB64">>,
): Promise<CardRecord | null> {
  const card = await getCard(hash);
  if (!card) {
    return null;
  }
  const next = { ...card, ...patch };
  await writeJson(`card.${hash}`, next);
  return next;
}

export async function listAlerts(): Promise<AlertRecord[]> {
  const ids = await readIndex(KEY_ALERTS);
  const alerts = await Promise.all(ids.map((id) => readJson<AlertRecord>(`alert.${id}`)));
  return alerts.filter((a): a is AlertRecord => a !== null).reverse();
}

export async function saveAlert(
  alert: Omit<AlertRecord, "id" | "receivedAt" | "acknowledgedAt">,
  /** For an alert raised on the phone: when it was due, instead of now. */
  receivedAt: string = new Date().toISOString(),
): Promise<AlertRecord> {
  const record: AlertRecord = {
    ...alert,
    id: randomUuid(),
    receivedAt,
    acknowledgedAt: null,
  };
  await writeJson(`alert.${record.id}`, record);
  const ids = await readIndex(KEY_ALERTS);
  ids.push(record.id);
  await writeIndex(KEY_ALERTS, ids);
  return record;
}

/** Removes one alert from the phone. Only used for a retest alert that became pointless. */
export async function deleteAlert(id: string): Promise<void> {
  const ids = await readIndex(KEY_ALERTS);
  await writeIndex(KEY_ALERTS, ids.filter((x) => x !== id));
  await store.deleteItem(`alert.${id}`);
}

export async function acknowledgeAlert(id: string): Promise<AlertRecord | null> {
  const alert = await readJson<AlertRecord>(`alert.${id}`);
  if (!alert) {
    return null;
  }
  const next = {
    ...alert,
    acknowledgedAt: new Date().toISOString(),
    retestDelayMs: alert.retestDelayMs ?? randomDelayMs(MAX_RETEST_DELAY_MS),
  };
  await writeJson(`alert.${id}`, next);
  return next;
}

/** An unread alert became pointless (the user has since notified contacts about the same infection). */
export async function markAlertNoAction(id: string): Promise<void> {
  const alert = await readJson<AlertRecord>(`alert.${id}`);
  if (alert) {
    await writeJson(`alert.${id}`, { ...alert, noAction: true });
  }
}

export async function closeAlert(id: string): Promise<void> {
  const alert = await readJson<AlertRecord>(`alert.${id}`);
  if (alert) {
    await writeJson(`alert.${id}`, { ...alert, closedAt: new Date().toISOString() });
  }
}

export async function setAlertTestCheck(id: string, check: TestCheck): Promise<void> {
  const alert = await readJson<AlertRecord>(`alert.${id}`);
  if (alert) {
    await writeJson(`alert.${id}`, { ...alert, testCheck: check });
  }
}

export async function dismissRetest(id: string, days: number): Promise<void> {
  const alert = await readJson<AlertRecord>(`alert.${id}`);
  if (alert) {
    await writeJson(`alert.${id}`, { ...alert, retestDismissedDays: days });
  }
}

export async function listSent(): Promise<SentRecord[]> {
  const ids = await readIndex(KEY_SENT);
  const sent = await Promise.all(ids.map((id) => readJson<SentRecord>(`sent.${id}`)));
  return sent.filter((r): r is SentRecord => r !== null).reverse();
}

export async function saveSent(sti: string): Promise<SentRecord> {
  const record: SentRecord = { id: randomUuid(), sentAt: new Date().toISOString(), sti };
  await writeJson(`sent.${record.id}`, record);
  const ids = await readIndex(KEY_SENT);
  ids.push(record.id);
  await writeIndex(KEY_SENT, ids);
  return record;
}

/**
 * The newest test of an infection with one result. Kept on this phone only and used to tell
 * whether a new alert still needs a test (see testRules.ts). One record per infection and result: a new date replaces the stored one, earlier or later, so a wrong entry can be corrected.
 */
export interface TestRecord {
  id: string;
  sti: string;
  result: TestResult;
  /** ISO time of the start of the day the test was taken. */
  testedAt: string;
  recordedAt: string;
}

export async function listTests(): Promise<TestRecord[]> {
  const ids = await readIndex(KEY_TESTS);
  const tests = await Promise.all(ids.map((id) => readJson<TestRecord>(`test.${id}`)));
  return tests.filter((t): t is TestRecord => t !== null).reverse();
}

export async function saveTest(sti: string, result: TestResult, testedAt: string): Promise<TestRecord> {
  const existing = (await listTests()).find((t) => t.sti === sti && t.result === result);
  if (existing && existing.testedAt === testedAt) {
    return existing;
  }
  const record: TestRecord = {
    id: existing?.id ?? randomUuid(),
    sti,
    result,
    testedAt,
    recordedAt: new Date().toISOString(),
  };
  await writeJson(`test.${record.id}`, record);
  if (!existing) {
    const ids = await readIndex(KEY_TESTS);
    ids.push(record.id);
    await writeIndex(KEY_TESTS, ids);
  }
  return record;
}

/** "Delete my test results": for a wrong entry. Alerts keep what a test already said about them. */
export async function deleteTests(): Promise<void> {
  const ids = await readIndex(KEY_TESTS);
  await Promise.all(ids.map((id) => store.deleteItem(`test.${id}`)));
  await writeIndex(KEY_TESTS, []);
}

/**
 * Removes every record this app keeps, except the settings and the sender log. Does not talk to
 * the server: "Delete my data" asks the server first (flows.ts) and wipes only after it agreed.
 */
async function wipeRecords(): Promise<void> {
  const cards = await readIndex(KEY_CARDS);
  const alerts = await readIndex(KEY_ALERTS);
  const sent = await readIndex(KEY_SENT);
  const tests = await readIndex(KEY_TESTS);
  const sends = await readIndex(KEY_SENDS);
  const groups = await readIndex(KEY_SEND_GROUPS);
  await Promise.all([
    ...sends.map((id) => store.deleteItem(`send.${id}`)),
    ...groups.map((id) => store.deleteItem(`sendgroup.${id}`)),
    ...cards.map((id) => store.deleteItem(`card.${id}`)),
    ...cards.map((id) => store.deleteItem(`v2pk.${id}`)),
    ...alerts.map((id) => store.deleteItem(`alert.${id}`)),
    ...sent.map((id) => store.deleteItem(`sent.${id}`)),
    ...tests.map((id) => store.deleteItem(`test.${id}`)),
  ]);
  for (const key of [
    KEY_CARDS,
    KEY_ALERTS,
    KEY_SENT,
    KEY_TESTS,
    KEY_SENDS,
    KEY_SEND_GROUPS,
    KEY_DEVICE,
    KEY_MATCH_DEVICE,
    KEY_INSTALL_SECRET,
    KEY_USAGE,
    KEY_CUTOVER,
  ]) {
    await store.deleteItem(key);
  }
  installSecret = null;
  matchDevice = null;
}

/**
 * Local wipe: everything above plus the settings. The sender log stays on purpose: it holds only
 * the whole hours of campaigns sent in the last 30 days (senderLimit.ts), so that deleting the
 * data cannot be used to send again at once.
 */
export async function clearLocalData(): Promise<void> {
  await wipeRecords();
  await store.deleteItem(KEY_ICON);
  await store.deleteItem(KEY_LANGUAGE);
  await store.deleteItem(KEY_FINDER_DISMISSED);
}

const KEY_SCHEMA = "schema";
const SCHEMA_MATCHING = "matching";

/**
 * Runs once on the first launch of a build that speaks v3. Data from v1 and v2.1 builds cannot be
 * carried over (the server dropped those tables), so it is removed here without a notice: the
 * cards are gone for good. Settings and the sender log stay. Returns true when it removed
 * something, so the caller can cancel the scheduled reminders. Safe to run again after a crash:
 * the marker is written last.
 */
export async function resetOldDataOnce(): Promise<boolean> {
  if ((await store.getItem(KEY_SCHEMA)) === SCHEMA_MATCHING) {
    return false;
  }
  let hadData = false;
  for (const key of [KEY_CARDS, KEY_ALERTS, KEY_SENT, KEY_TESTS, KEY_DEVICE, KEY_INSTALL_SECRET, KEY_USAGE, KEY_CUTOVER]) {
    if ((await store.getItem(key)) !== null) {
      hadData = true;
    }
  }
  if (hadData) {
    await wipeRecords();
  }
  await store.setItem(KEY_SCHEMA, SCHEMA_MATCHING);
  return hadData;
}

// ---- Pending sends (matching.ts notify) ----

export async function listPendingGroups(): Promise<PendingGroup[]> {
  const ids = await readIndex(KEY_SEND_GROUPS);
  const groups = await Promise.all(ids.map((id) => readJson<PendingGroup>(`sendgroup.${id}`)));
  return groups.filter((g): g is PendingGroup => g !== null);
}

export async function listPendingSends(): Promise<PendingSend[]> {
  const ids = await readIndex(KEY_SENDS);
  const sends = await Promise.all(ids.map((id) => readJson<PendingSend>(`send.${id}`)));
  return sends.filter((x): x is PendingSend => x !== null);
}

export async function savePendingGroup(group: PendingGroup): Promise<void> {
  await writeJson(`sendgroup.${group.id}`, group);
  const ids = await readIndex(KEY_SEND_GROUPS);
  if (!ids.includes(group.id)) {
    await writeIndex(KEY_SEND_GROUPS, [...ids, group.id]);
  }
}

export async function savePendingSend(send: PendingSend): Promise<void> {
  await writeJson(`send.${send.id}`, send);
  const ids = await readIndex(KEY_SENDS);
  if (!ids.includes(send.id)) {
    await writeIndex(KEY_SENDS, [...ids, send.id]);
  }
}

export async function removePendingSend(id: string): Promise<void> {
  await writeIndex(KEY_SENDS, (await readIndex(KEY_SENDS)).filter((x) => x !== id));
  await store.deleteItem(`send.${id}`);
}

/** Removes a group and every send still pending in it. */
export async function deletePendingGroup(id: string): Promise<void> {
  for (const send of await listPendingSends()) {
    if (send.groupId === id) {
      await removePendingSend(send.id);
    }
  }
  await writeIndex(KEY_SEND_GROUPS, (await readIndex(KEY_SEND_GROUPS)).filter((x) => x !== id));
  await store.deleteItem(`sendgroup.${id}`);
}

// ---- Sender log (senderLimit.ts) ----

/** Whole hours of the campaigns sent in the last 30 days. Expired entries are dropped on every read. */
export async function loadSenderLog(now: number = Date.now()): Promise<number[]> {
  const raw = await readJson<unknown>(KEY_SENDER_LOG);
  return Array.isArray(raw) ? pruneLog(raw.filter((n): n is number => typeof n === "number"), now) : [];
}

/** Call once per campaign, when its first request was accepted. Retries of the same campaign never call it. */
export async function recordSentCampaign(now: number = Date.now()): Promise<void> {
  await writeJson(KEY_SENDER_LOG, withCampaign(await loadSenderLog(now), now));
}

const KEY_WIPE_PENDING = "wipe.pending";

/** Written before "Delete my data" starts, removed when it is done, so an interrupted run is finished at the next launch. */
export async function setWipePending(): Promise<void> {
  await store.setItem(KEY_WIPE_PENDING, "1");
}

export async function clearWipePending(): Promise<void> {
  await store.deleteItem(KEY_WIPE_PENDING);
}

export async function isWipePending(): Promise<boolean> {
  return (await store.getItem(KEY_WIPE_PENDING)) !== null;
}

const KEY_LANGUAGE = "settings.language";

/** The language the user picked in Settings; "auto" follows the phone. */
export async function loadLanguageChoice(): Promise<"auto" | "en" | "de"> {
  const raw = await store.getItem(KEY_LANGUAGE);
  return raw === "en" || raw === "de" ? raw : "auto";
}

export async function saveLanguageChoice(choice: "auto" | "en" | "de"): Promise<void> {
  await store.setItem(KEY_LANGUAGE, choice);
}

export type AppIconChoice = "playful" | "discreet";
const KEY_ICON = "settings.icon";

/** The icon the user picked. The OS holds the real state; this is what Expo Go (no icon switching) remembers. */
export async function loadIconChoice(): Promise<AppIconChoice> {
  const raw = await store.getItem(KEY_ICON);
  return raw === "discreet" ? "discreet" : "playful";
}

export async function saveIconChoice(choice: AppIconChoice): Promise<void> {
  await store.setItem(KEY_ICON, choice);
}

/** No longer written: the "Need a test?" block cannot be dismissed. Still wiped, for installs that stored it. */
const KEY_FINDER_DISMISSED = "settings.finderDismissedAt";

