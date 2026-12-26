import assert from "node:assert/strict";
import test from "node:test";

import { LOCK_AFTER_MS, shouldCover, shouldLock } from "../src/lockPolicy.ts";
import { duringSystemPrompt, systemPromptOpen } from "../src/systemPrompt.ts";

test("the default grace period is one minute", () => {
  assert.equal(LOCK_AFTER_MS, 60_000);
  assert.equal(shouldLock(1_000, 1_000), false);
  assert.equal(shouldLock(1_000, 1_000 + 59_999), false);
  assert.equal(shouldLock(1_000, 1_000 + 60_000), true);
});

test("a zero grace period locks at once", () => {
  assert.equal(shouldLock(1_000, 1_000, 0), true);
});

test("never left the foreground: stays open", () => {
  assert.equal(shouldLock(null, 1_000_000), false);
});

test("with a grace period: back in time stays open, away long enough locks", () => {
  assert.equal(shouldLock(1_000, 1_000 + 299_999, 300_000), false);
  assert.equal(shouldLock(1_000, 1_000 + 300_000, 300_000), true);
  assert.equal(shouldLock(1_000, 1_000 + 24 * 60 * 60 * 1000, 300_000), true);
});

test("a clock that went backwards locks", () => {
  assert.equal(shouldLock(5_000, 1_000, 300_000), true);
});

test("the cover hides the app switcher, but not the screen behind a system question", () => {
  assert.equal(shouldCover("active", false), false);
  assert.equal(shouldCover("inactive", false), true);
  assert.equal(shouldCover("inactive", true), false);
  assert.equal(shouldCover("background", false), true);
  assert.equal(shouldCover("background", true), true, "leaving during a question still hides");
});

test("a system question is open until it is answered, also when it fails", async () => {
  assert.equal(systemPromptOpen(), false);
  let answer!: (value: string) => void;
  const asked = duringSystemPrompt(() => new Promise<string>((resolve) => (answer = resolve)));
  assert.equal(systemPromptOpen(), true);
  answer("granted");
  assert.equal(await asked, "granted");
  assert.equal(systemPromptOpen(), false);
  await assert.rejects(duringSystemPrompt(() => Promise.reject(new Error("no camera"))));
  assert.equal(systemPromptOpen(), false);
});

test("one question ending does not close another, and a late one can settle", async () => {
  let answer!: () => void;
  const first = duringSystemPrompt(() => new Promise<void>((resolve) => (answer = resolve)));
  await duringSystemPrompt(async () => undefined, 20);
  answer();
  await first;
  assert.equal(systemPromptOpen(), true, "still settling");
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(systemPromptOpen(), false);
});
