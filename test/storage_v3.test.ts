// v3 local data: the match device, cards with an inbox, the wipe and the one-time reset.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { randomToken } from "../src/crypto/random";
import {
  clearLocalData,
  deleteCard,
  getCard,
  listAlerts,
  listCards,
  loadMatchDevice,
  loadOrCreateInstallSecret,
  loadOrCreateMatchDevice,
  loadPartnerKey,
  loadSenderLog,
  loadUsageFlags,
  recordSentCampaign,
  replaceMatchDevice,
  resetOldDataOnce,
  saveAlert,
  saveCard,
  saveCutover,
  saveMatchCard,
  saveMatchDevice,
  savePartnerKey,
  saveSent,
  saveTest,
  saveUsageFlags,
  saveIconChoice,
  saveLanguageChoice,
  loadLanguageChoice,
  updateCard,
} from "../src/storage/secureStore";
import { reset, setup, type MemoryStore } from "./support";

let store: MemoryStore;
beforeEach(() => {
  ({ store } = setup());
});
afterEach(reset);

const HEX64 = /^[0-9a-f]{64}$/;
const INBOX = { inboxIdHex: "a".repeat(64), inboxSecretHex: "b".repeat(64) };

/** What a v2 phone held: cards, a partner key, an alert, a test, a sent line, secrets, flags, the marker. */
async function seedV2(): Promise<string> {
  const card = await saveCard(randomToken());
  await savePartnerKey(card.etHash, new Uint8Array(32).fill(7));
  await saveAlert({ alert: "x", enc: "e", etHash: card.etHash, sti: "hiv" });
  await saveTest("hiv", "negative", "2026-12-01");
  await saveSent("hiv");
  await loadOrCreateInstallSecret();
  await saveUsageFlags({ day: "2026-12-01", month: "2026-12", newInstall: "sent" });
  await saveCutover({ step: "done", notice: false });
  return card.etHash;
}

test("the match device is created once with random 64-hex ids, and never twice in parallel", async () => {
  const [a, b] = await Promise.all([loadOrCreateMatchDevice(), loadOrCreateMatchDevice()]);
  assert.deepEqual(a, b);
  assert.match(a.deviceIdHex, HEX64);
  assert.match(a.credentialHex, HEX64);
  assert.notEqual(a.deviceIdHex, a.credentialHex);
  assert.equal(a.acceptedToken, null);
  assert.equal(a.registeredOn, null);
  assert.deepEqual(await loadOrCreateMatchDevice(), a);
  assert.deepEqual(await loadMatchDevice(), a);
});

test("saving the match device keeps what the server accepted", async () => {
  const device = await loadOrCreateMatchDevice();
  await saveMatchDevice({ ...device, acceptedToken: "tok", acceptedLang: "de", registeredOn: "2026-12-18" });
  const again = await loadOrCreateMatchDevice();
  assert.equal(again.acceptedToken, "tok");
  assert.equal(again.acceptedLang, "de");
  assert.equal(again.registeredOn, "2026-12-18");
  assert.equal(again.deviceIdHex, device.deviceIdHex);
});

test("replacing the match device gives new ids and forgets what the server accepted", async () => {
  const old = await loadOrCreateMatchDevice();
  await saveMatchDevice({ ...old, acceptedToken: "tok", registeredOn: "2026-12-18" });
  const fresh = await replaceMatchDevice();
  assert.notEqual(fresh.deviceIdHex, old.deviceIdHex);
  assert.notEqual(fresh.credentialHex, old.credentialHex);
  assert.equal(fresh.acceptedToken, null);
  assert.equal((await loadOrCreateMatchDevice()).deviceIdHex, fresh.deviceIdHex);
});

test("an unreadable stored match device is not trusted", async () => {
  store.data.set("match.device", JSON.stringify({ deviceIdHex: "short", credentialHex: "x" }));
  assert.equal(await loadMatchDevice(), null);
  store.data.set("match.device", "not json");
  assert.equal(await loadMatchDevice(), null);
});

test("a v3 card starts waiting with its inbox, and a second save changes nothing", async () => {
  const token = randomToken();
  const card = await saveMatchCard(token, INBOX);
  assert.equal(card.pairing, "waiting");
  assert.deepEqual(card.inbox, INBOX);
  assert.equal(card.partner, undefined);
  const again = await saveMatchCard(token, { inboxIdHex: "c".repeat(64), inboxSecretHex: "d".repeat(64) });
  assert.deepEqual(again.inbox, INBOX, "the stored inbox is kept");
  assert.equal((await listCards()).length, 1);
});

test("a card moves through paired to done with the partner's address", async () => {
  const card = await saveMatchCard(randomToken(), INBOX);
  const partner = { deviceIdHex: "1".repeat(64), inboxIdHex: "2".repeat(64) };
  await updateCard(card.etHash, { partner, pairing: "paired" });
  assert.equal((await getCard(card.etHash))?.pairing, "paired");
  await updateCard(card.etHash, { pairing: "done" });
  const done = await getCard(card.etHash);
  assert.equal(done?.pairing, "done");
  assert.deepEqual(done?.partner, partner);
});

test("deleting a card removes it and its partner key but keeps the alerts that came through it", async () => {
  const hash = await seedV2();
  const other = await saveMatchCard(randomToken(), INBOX);
  await deleteCard(hash);
  assert.equal(await getCard(hash), null);
  assert.equal(await loadPartnerKey(hash), null);
  assert.deepEqual((await listCards()).map((c) => c.etHash), [other.etHash]);
  assert.equal((await listAlerts()).length, 1);
});

test("clearLocalData removes every record and secret and keeps only the sender log", async () => {
  await seedV2();
  await loadOrCreateMatchDevice();
  await saveLanguageChoice("de");
  await saveIconChoice("discreet");
  await recordSentCampaign();
  const before = store.data.get("sender.log");
  await clearLocalData();
  assert.deepEqual([...store.data.keys()].sort(), ["sender.log"]);
  assert.equal(store.data.get("sender.log"), before);
  assert.equal((await loadSenderLog()).length, 1);
  assert.equal((await loadUsageFlags()).newInstall, "due", "usage flags are gone");
  assert.equal(await loadMatchDevice(), null);
  assert.equal(await loadLanguageChoice(), "auto");
});

test("after a wipe a new install secret is made, not the old one", async () => {
  const first = await loadOrCreateInstallSecret();
  await clearLocalData();
  const second = await loadOrCreateInstallSecret();
  assert.notDeepEqual(Buffer.from(first), Buffer.from(second));
});

test("the reset on a fresh install removes nothing and writes only its marker", async () => {
  assert.equal(await resetOldDataOnce(), false);
  assert.deepEqual([...store.data.keys()], ["schema"]);
});

test("the reset removes v2 data once, and keeps settings and the sender log", async () => {
  await seedV2();
  await saveLanguageChoice("de");
  await recordSentCampaign();
  assert.equal(await resetOldDataOnce(), true);
  assert.deepEqual([...store.data.keys()].filter((k) => k !== "schema" && k !== "sender.log" && !k.startsWith("settings.")), []);
  assert.equal(await loadLanguageChoice(), "de", "the language setting is kept");
  assert.equal((await loadSenderLog()).length, 1);
});

test("the reset does not run twice, so v3 data made afterwards stays", async () => {
  await seedV2();
  assert.equal(await resetOldDataOnce(), true);
  const card = await saveMatchCard(randomToken(), INBOX);
  const device = await loadOrCreateMatchDevice();
  assert.equal(await resetOldDataOnce(), false);
  assert.equal((await getCard(card.etHash))?.pairing, "waiting");
  assert.equal((await loadMatchDevice())?.deviceIdHex, device.deviceIdHex);
});

test("a crash during the reset leaves no marker, and the next launch finishes the job", async () => {
  await seedV2();
  store.failOnPrefix = "alert.";
  await assert.rejects(resetOldDataOnce());
  assert.equal(store.data.has("schema"), false, "marker is written last");
  store.failOnPrefix = null;
  assert.equal(await resetOldDataOnce(), true);
  assert.equal(store.data.has("schema"), true);
  assert.equal((await listAlerts()).length, 0);
  assert.equal((await listCards()).length, 0);
});
