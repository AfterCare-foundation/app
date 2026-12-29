import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ADVICE } from "../src/advice";
import { de } from "../src/i18n/de";
import { MEDICAL_SOURCES } from "../src/sources";
import { LOOKBACK_DAYS, MAX_AGE_DAYS } from "../src/windows";

test("each source on the Info page has a German text and an https link", () => {
  for (const x of MEDICAL_SOURCES) {
    assert.match(x.url, /^https:/);
    assert.ok(x.title in de && x.source in de, x.title);
  }
});

// The page for clinicians must say what the app does. (Skipped where only the code is checked out.)
test("docs/medical-sources.md has the app's numbers", (ctx) => {
  let doc: string;
  try {
    doc = readFileSync(new URL("../docs/medical-sources.md", import.meta.url), "utf8");
  } catch {
    ctx.skip("no docs folder");
    return;
  }
  const names: Record<string, string> = {
    gonorrhoea: "Gonorrhoea", chlamydia: "Chlamydia", syphilis: "Syphilis", hiv: "HIV", mycoplasma: "Mycoplasma genitalium",
    trichomoniasis: "Trichomoniasis", mpox: "Mpox", shigella: "Shigella", scabies: "Scabies", lice: "Pubic lice",
  };
  const [back = "", tests = ""] = doc.split("## When a test is reliable");
  for (const [sti, days] of Object.entries(LOOKBACK_DAYS)) {
    assert.ok(back.includes(`| ${names[sti]} | ${Math.min(days, MAX_AGE_DAYS)} |`), sti);
  }
  for (const [sti, entry] of Object.entries(ADVICE)) {
    if (entry.windowDays !== null) {
      assert.match(tests, new RegExp(`\\| ${names[sti]}[^|]* \\| ${entry.windowDays} \\|`), sti);
    }
    if (entry.deadlineHours !== null) {
      assert.ok(tests.includes(`| ${entry.deadlineHours} hours |`) || tests.includes(`| ${entry.deadlineHours / 24} days |`), sti);
    }
  }
});
