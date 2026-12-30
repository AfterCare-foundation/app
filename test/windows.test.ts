import assert from "node:assert/strict";
import test from "node:test";

import type { CardRecord } from "../src/storage/secureStore.ts";
import { MAX_CONTACTS_PER_CAMPAIGN } from "../src/senderLimit.ts";
import { DAY_MS, MAX_AGE_DAYS, lookbackDays, notifyFrom, selectTargets, windowBasis, type NotifyCriteria } from "../src/windows.ts";

const NOW = Date.UTC(2026, 9, 3, 12, 0, 0);
const daysAgo = (d: number) => NOW - d * DAY_MS;

function card(id: string, scannedDaysAgo: number, notifiedSti: string | string[] | null = null): CardRecord {
  const told = notifiedSti === null ? [] : Array.isArray(notifiedSti) ? notifiedSti : [notifiedSti];
  return {
    etHash: id,
    tokenB64: "",
    scannedAt: new Date(daysAgo(scannedDaysAgo)).toISOString(),
    notifiedAt: told.length === 0 ? null : new Date(daysAgo(1)).toISOString(),
    notifiedStis: told,
    lastPushed: null,
  };
}

const selectContacts = (cards: CardRecord[], one: NotifyCriteria, now: number) => selectTargets(cards, [one], now).targets.map((x) => x.card);
const needsSecondSend = (cards: CardRecord[], one: NotifyCriteria, now: number) => selectTargets(cards, [one], now).more;
const ids = (cards: CardRecord[]) => cards.map((c) => c.etHash);
const cards = [card("a", 1), card("b", 6), card("c", 13), card("d", 20), card("e", 45), card("f", 70), card("g", 200)];

test("unknown negative test: the standard lookback counted back from today", () => {
  assert.deepEqual(ids(selectContacts(cards, { sti: "mpox", lastNegative: null }, NOW)), ["a", "b", "c", "d"]);
});

test("a lookback longer than the server keeps codes stops at the 6 month expiry", () => {
  assert.deepEqual(ids(selectContacts(cards, { sti: "syphilis", lastNegative: null }, NOW)), [
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
  ]);
});

test("known negative test: contacts since then, and from the days before it that the test can have missed", () => {
  // gonorrhoea: 14 days. Test 32 days ago, so back to day 46: "e" (day 45) is in, "f" (day 70) is out.
  assert.deepEqual(ids(selectContacts(cards, { sti: "gonorrhoea", lastNegative: daysAgo(32) }, NOW)), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(ids(selectContacts(cards, { sti: "gonorrhoea", lastNegative: daysAgo(23) }, NOW)), ["a", "b", "c", "d"]);
});

test("the days before the test, per infection", () => {
  for (const [sti, days] of [["gonorrhoea", 14], ["chlamydia", 14], ["hiv", 45], ["syphilis", 84]] as const) {
    assert.equal(notifyFrom({ sti, lastNegative: daysAgo(10) }, NOW), daysAgo(10 + days), sti);
  }
});

test("without a known waiting time a negative test rules nobody out", () => {
  for (const sti of ["mycoplasma", "mpox", "trichomoniasis", "shigella", "scabies", "lice", "hepatitis_a", "other"]) {
    assert.equal(notifyFrom({ sti, lastNegative: daysAgo(2) }, NOW), notifyFrom({ sti, lastNegative: null }, NOW), sti);
    assert.equal(windowBasis({ sti, lastNegative: daysAgo(2) }, NOW).basis, "no-window", sti);
  }
});

test("a negative test older than the standard period does not widen it", () => {
  // mpox looks back 21 days; a test from 100 days ago must not reach further.
  assert.deepEqual(ids(selectContacts(cards, { sti: "mpox", lastNegative: daysAgo(100) }, NOW)), [
    "a",
    "b",
    "c",
    "d",
  ]);
});

test("a recent negative test narrows the list", () => {
  assert.deepEqual(ids(selectContacts(cards, { sti: "chlamydia", lastNegative: daysAgo(7) }, NOW)), ["a", "b", "c", "d"]);
});

test("a very old negative test stops at the server's 6 month expiry", () => {
  assert.deepEqual(ids(selectContacts(cards, { sti: "hiv", lastNegative: daysAgo(300) }, NOW)), [
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
  ]);
});

test("contacts already told about the same infection are skipped", () => {
  const withSent = [card("a", 1), card("b", 6, "gonorrhoea"), card("c", 13, "chlamydia")];
  assert.deepEqual(ids(selectContacts(withSent, { sti: "gonorrhoea", lastNegative: null }, NOW)), ["a", "c"]);
});

test("a different earlier infection does not block a new notification", () => {
  const withSent = [card("a", 1, "syphilis")];
  assert.equal(selectContacts(withSent, { sti: "gonorrhoea", lastNegative: null }, NOW).length, 1);
});

test("free text matches regardless of case and spaces", () => {
  const withSent = [card("a", 1, "Scabies ")];
  assert.equal(selectContacts(withSent, { sti: "scabies", lastNegative: null }, NOW).length, 0);
});

test("unknown infection types use the longer of the gonorrhoea and chlamydia periods", () => {
  const longer = Math.max(lookbackDays("gonorrhoea"), lookbackDays("chlamydia"));
  assert.equal(lookbackDays("other"), longer);
  assert.equal(lookbackDays("constructor"), longer);
  assert.equal(lookbackDays("hepatitis_b"), longer);
  assert.equal(
    notifyFrom({ sti: "other", lastNegative: null }, NOW),
    NOW - Math.min(lookbackDays("other"), MAX_AGE_DAYS) * DAY_MS,
  );
});

test("five contacts a week for six months are all reached in one send", () => {
  const list = Array.from({ length: 130 }, (_, i) => card(`w${i}`, i * 1.37));
  assert.equal(selectContacts(list, { sti: "chlamydia", lastNegative: null }, NOW).length, 130);
  assert.equal(needsSecondSend(list, { sti: "chlamydia", lastNegative: null }, NOW), false);
});

test("over the cap the newest go first, the screen is told, and a second send reaches exactly the rest", () => {
  const criteria = { sti: "hiv", lastNegative: null };
  const many = Array.from({ length: MAX_CONTACTS_PER_CAMPAIGN + 25 }, (_, i) => card(`x${i}`, i * 0.2));
  const first = selectContacts(many, criteria, NOW);
  assert.equal(first.length, MAX_CONTACTS_PER_CAMPAIGN);
  assert.equal(first[0]?.etHash, "x0");
  assert.equal(needsSecondSend(many, criteria, NOW), true);
  const told = many.map((c) => (first.includes(c) ? { ...c, notifiedStis: ["hiv"] } : c));
  assert.equal(selectContacts(told, criteria, NOW).length, 25);
  assert.equal(needsSecondSend(told, criteria, NOW), false);
});

test("told about gonorrhoea then chlamydia: gonorrhoea is still skipped", () => {
  const list = [card("a", 1, ["gonorrhoea", "chlamydia"]), card("b", 2)];
  assert.deepEqual(ids(selectContacts(list, { sti: "gonorrhoea", lastNegative: null }, NOW)), ["b"]);
});

test("windowBasis: a recent negative test, an old one, none, and a capped period", () => {
  assert.equal(windowBasis({ sti: "gonorrhoea", lastNegative: daysAgo(30) }, NOW).basis, "negative-test");
  assert.equal(windowBasis({ sti: "gonorrhoea", lastNegative: daysAgo(200) }, NOW).basis, "test-reaches-further");
  // 80 days ago is inside the usual 90, but with the 14 days before it, it is not.
  assert.equal(windowBasis({ sti: "gonorrhoea", lastNegative: daysAgo(80) }, NOW).basis, "test-reaches-further");
  assert.equal(notifyFrom({ sti: "gonorrhoea", lastNegative: daysAgo(80) }, NOW), daysAgo(90));
  assert.equal(windowBasis({ sti: "gonorrhoea", lastNegative: null }, NOW).basis, "standard");
  const syphilis = windowBasis({ sti: "syphilis", lastNegative: null }, NOW);
  assert.equal(syphilis.days, MAX_AGE_DAYS);
  assert.equal(syphilis.capped, true);
  assert.equal(windowBasis({ sti: "gonorrhoea", lastNegative: null }, NOW).capped, false);
});

test("two infections: each contact only gets the ones whose period they fall into, newest first", () => {
  // Gonorrhoea goes back 90 days, chlamydia 180.
  const list = [card("old", 120), card("new", 10), card("told", 20, "chlamydia"), card("gone", 200)];
  const both = [
    { sti: "chlamydia", lastNegative: null },
    { sti: "gonorrhoea", lastNegative: null },
  ];
  const { targets, more } = selectTargets(list, both, NOW);
  assert.deepEqual(targets.map((x) => [x.card.etHash, x.stis]), [
    ["new", ["chlamydia", "gonorrhoea"]],
    ["told", ["gonorrhoea"]],
    ["old", ["chlamydia"]],
  ]);
  assert.equal(more, false);
});

test("two infections: a negative test for one of them does not shorten the other", () => {
  const list = [card("a", 5), card("b", 60)];
  const { targets } = selectTargets(list, [{ sti: "chlamydia", lastNegative: null }, { sti: "gonorrhoea", lastNegative: daysAgo(10) }], NOW);
  assert.deepEqual(targets.map((x) => [x.card.etHash, x.stis]), [["a", ["chlamydia", "gonorrhoea"]], ["b", ["chlamydia"]]]);
});

test("two infections: the cap counts people, not infections", () => {
  const list = Array.from({ length: MAX_CONTACTS_PER_CAMPAIGN }, (_, i) => card(`p${i}`, i * 0.2));
  const both = [{ sti: "chlamydia", lastNegative: null }, { sti: "gonorrhoea", lastNegative: null }];
  assert.equal(selectTargets(list, both, NOW).targets.length, MAX_CONTACTS_PER_CAMPAIGN);
  assert.equal(selectTargets(list, both, NOW).more, false);
});
