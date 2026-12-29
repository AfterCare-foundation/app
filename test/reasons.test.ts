// Every recommendation says why, and none of the reasons gives the contact day away.

import assert from "node:assert/strict";
import { test } from "node:test";

import { coveredReason, judgeEntry, needsNoRetest, type TestCheck } from "../src/testRules";

const day = (n: number) => new Date(2026, 11, n, 12).toISOString();

test("a test from the day the alert arrived or later gets the same reason whatever the contact day", () => {
  for (const contact of [1, 10, 19]) {
    const check = judgeEntry({ sti: "gonorrhoea", result: "negative", testedAt: day(20) }, day(20), day(contact), true)!;
    assert.equal(coveredReason(check, day(20)), "recent");
  }
});

test("an earlier negative is called reliable only when it is", () => {
  const early = judgeEntry({ sti: "gonorrhoea", result: "negative", testedAt: day(5) }, day(28), day(1), true)!;
  assert.equal(early.kind, "early", "not covered, so no such text");
  const late = judgeEntry({ sti: "gonorrhoea", result: "negative", testedAt: day(25) }, day(28), day(1), true)!;
  assert.equal(late.kind, "negative");
  assert.equal(coveredReason(late, day(28)), "reliable");
});

test("a positive test is the reason however late it was entered", () => {
  assert.equal(coveredReason({ kind: "positive", testedAt: day(20) }, day(10)), "positive");
});

test("the promised reminder exists: only a positive or a late enough negative ends the retests", () => {
  const negative = (n: number): TestCheck => ({ kind: "negative", testedAt: day(n) });
  assert.equal(needsNoRetest("gonorrhoea", negative(5), day(1)), false);
  assert.equal(needsNoRetest("gonorrhoea", negative(25), day(1)), true);
  assert.equal(needsNoRetest("gonorrhoea", { kind: "positive", testedAt: day(5) }, day(1)), true);
  assert.equal(needsNoRetest("gonorrhoea", undefined, day(1)), false);
});
