// The app-side sender limit: 3 campaigns per rolling 24 hours, 6 per rolling 30 days, 100 contacts.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import {
  DAY_MS,
  HOUR_MS,
  MAX_CONTACTS_PER_CAMPAIGN,
  MONTH_MS,
  SenderLimitError,
  checkSend,
  daysUntilMonthSlot,
  pruneLog,
  toLogHour,
  withCampaign,
} from "../src/senderLimit";
import { senderLimitText } from "../src/errorCopy";
import { loadSenderLog, recordSentCampaign } from "../src/storage/secureStore";
import { reset, setup, type MemoryStore } from "./support";

const T0 = Date.UTC(2026, 11, 18, 10, 30, 0);
const at = (ms: number) => T0 + ms;

let store: MemoryStore;
beforeEach(() => {
  ({ store } = setup());
});
afterEach(reset);

function sendAt(log: number[], ms: number): number[] {
  assert.deepEqual(checkSend(log, ms, 1), { ok: true }, "allowed before it is recorded");
  return withCampaign(log, ms);
}

test("an empty log allows a send", () => {
  assert.deepEqual(checkSend([], T0, 1), { ok: true });
});

test("the fourth campaign within 24 hours is refused, the third is not", () => {
  let log: number[] = [];
  log = sendAt(log, at(0));
  log = sendAt(log, at(HOUR_MS));
  log = sendAt(log, at(2 * HOUR_MS));
  assert.deepEqual(checkSend(log, at(3 * HOUR_MS), 1), { ok: false, reason: "day" });
});

test("the day window rolls: allowed again once the first send is a day old", () => {
  let log: number[] = [];
  log = sendAt(log, at(0));
  log = sendAt(log, at(HOUR_MS));
  log = sendAt(log, at(2 * HOUR_MS));
  assert.equal(checkSend(log, at(DAY_MS - HOUR_MS), 1).ok, false, "still inside the window");
  assert.equal(checkSend(log, at(DAY_MS + HOUR_MS), 1).ok, true, "the first send aged out");
});

test("rounding down to the hour never counts a send for longer than 24 hours", () => {
  const log = withCampaign([], T0); // 10:30
  // 24 hours later at 10:00 the stored hour (10) is exactly a day old, so it no longer counts.
  const log3 = withCampaign(withCampaign(log, T0), T0);
  assert.equal(checkSend(log3, T0 + DAY_MS, 1).ok, true);
});

test("the sixth campaign in 30 days is the last; the seventh is refused", () => {
  let log: number[] = [];
  // Two a day for three days: never more than 3 in 24 hours.
  for (let day = 0; day < 3; day += 1) {
    log = sendAt(log, at(day * DAY_MS));
    log = sendAt(log, at(day * DAY_MS + HOUR_MS));
  }
  assert.equal(log.length, 6);
  assert.deepEqual(checkSend(log, at(10 * DAY_MS), 1), { ok: false, reason: "month" });
  assert.deepEqual(checkSend(log, at(29 * DAY_MS), 1), { ok: false, reason: "month" });
});

test("the month window rolls after 30 days", () => {
  let log: number[] = [];
  for (let day = 0; day < 6; day += 1) {
    log = sendAt(log, at(day * 2 * DAY_MS));
  }
  assert.equal(checkSend(log, at(11 * DAY_MS), 1).ok, false);
  assert.equal(checkSend(log, at(MONTH_MS + HOUR_MS), 1).ok, true, "the oldest send is more than 30 days old");
});

test("100 contacts per campaign is fine, 101 is refused before anything is sent", () => {
  assert.deepEqual(checkSend([], T0, MAX_CONTACTS_PER_CAMPAIGN), { ok: true });
  assert.deepEqual(checkSend([], T0, MAX_CONTACTS_PER_CAMPAIGN + 1), { ok: false, reason: "contacts" });
});

test("entries more than 30 days away in either direction are dropped", () => {
  const old = toLogHour(T0 - MONTH_MS - 2 * HOUR_MS);
  const future = toLogHour(T0 + MONTH_MS + 2 * HOUR_MS);
  const recent = toLogHour(T0 - HOUR_MS);
  assert.deepEqual(pruneLog([old, future, recent], T0), [recent]);
});

test("a future entry within 30 days still counts, so the clock cannot be set back to cheat", () => {
  const future = toLogHour(T0 + 2 * HOUR_MS);
  const log = [future, future, future];
  assert.deepEqual(checkSend(log, T0, 1), { ok: false, reason: "day" });
});

test("garbage entries are ignored", () => {
  assert.deepEqual(pruneLog([1.5, Number.NaN, toLogHour(T0)], T0), [toLogHour(T0)]);
});

test("the stored log holds only whole hours, nothing else", async () => {
  await recordSentCampaign(T0);
  await recordSentCampaign(T0 + HOUR_MS);
  const raw = JSON.parse(store.data.get("sender.log") ?? "null") as unknown;
  assert.ok(Array.isArray(raw));
  assert.deepEqual(raw, [toLogHour(T0), toLogHour(T0) + 1]);
  assert.ok(raw.every((n) => Number.isInteger(n)));
  assert.deepEqual(
    [...store.data.keys()].filter((k) => k.startsWith("sender")),
    ["sender.log"],
    "no other record about sends",
  );
});

test("loading drops expired entries and bad data, and writing drops them from the store", async () => {
  store.data.set("sender.log", JSON.stringify([toLogHour(T0 - 40 * DAY_MS), "x", null, toLogHour(T0 - DAY_MS)]));
  assert.deepEqual(await loadSenderLog(T0), [toLogHour(T0 - DAY_MS)]);
  await recordSentCampaign(T0);
  assert.deepEqual(JSON.parse(store.data.get("sender.log") ?? "[]"), [toLogHour(T0 - DAY_MS), toLogHour(T0)]);
  store.data.set("sender.log", "not json");
  assert.deepEqual(await loadSenderLog(T0), []);
  store.data.set("sender.log", JSON.stringify({ a: 1 }));
  assert.deepEqual(await loadSenderLog(T0), []);
});

test("days until the monthly limit reopens: rounded up, never below 1, from the right entry", () => {
  let log: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    log = withCampaign(log, at(i * 2 * DAY_MS)); // days 0, 2, 4, 6, 8, 10
  }
  assert.equal(checkSend(log, at(12 * DAY_MS), 1).ok, false);
  // Day 0 was logged as its whole hour and stops counting the hour after it is 30 days old:
  // 18 days and 30 minutes from day 12, which rounds up to 19, never down to a day too early.
  assert.equal(daysUntilMonthSlot(log, at(12 * DAY_MS)), 19);
  assert.equal(daysUntilMonthSlot(log, at(29 * DAY_MS + 23 * HOUR_MS)), 1);
  assert.equal(checkSend(log, at(12 * DAY_MS + 19 * DAY_MS), 1).ok, true, "allowed on the promised day");
  assert.equal(checkSend(log, at(30 * DAY_MS + 30 * 60_000), 1).ok, true, "and from the exact hour");
  assert.equal(checkSend(log, at(30 * DAY_MS - 30 * 60_000), 1).ok, false, "not before");
  // Seven entries (a clock that went back): the slot opens when the second oldest ages out.
  const seven = [...log, toLogHour(at(11 * DAY_MS))].sort((a, b) => a - b);
  assert.equal(daysUntilMonthSlot(seven, at(12 * DAY_MS)), 21);
  assert.equal(daysUntilMonthSlot([], at(0)), 1);
});

test("the limit texts: tomorrow for the day, a number of days for the month", () => {
  assert.equal(senderLimitText(new SenderLimitError("day")), "You've reached today's limit for notifications. Try again tomorrow.");
  assert.equal(
    senderLimitText(new SenderLimitError("month", 12)),
    "You've reached the limit for notifications. Try again in 12 days.",
  );
  assert.equal(senderLimitText(new SenderLimitError("month", 1)), "You've reached the limit for notifications. Try again tomorrow.");
});
