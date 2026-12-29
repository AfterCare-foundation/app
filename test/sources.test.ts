import assert from "node:assert/strict";
import { test } from "node:test";

import { ADVICE } from "../src/advice";
import { de } from "../src/i18n/de";
import { MEDICAL_SOURCES } from "../src/sources";

test("every waiting time and deadline the app uses has a source on the Info page, with the same number", () => {
  const shown = MEDICAL_SOURCES.map((x) => x.days);
  for (const [sti, entry] of Object.entries(ADVICE)) {
    if (entry.windowDays !== null) assert.ok(shown.includes(entry.windowDays), sti);
    if (entry.deadlineHours !== null) assert.ok(shown.includes(entry.deadlineHours / 24), sti);
  }
});

test("each source has a German text and an https link", () => {
  for (const x of MEDICAL_SOURCES) {
    assert.match(x.url, /^https:/);
    assert.ok(x.days > 0);
    for (const text of [x.title, x.rule, x.source]) {
      assert.ok(text in de || ["Chlamydia", "Gonorrhoea", "Syphilis", "HIV"].includes(text), text);
    }
  }
});
