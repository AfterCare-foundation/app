import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { V3Error, type V3ErrorCode } from "../src/api/client";
import { ALL_COPY, v3ErrorText } from "../src/errorCopy";
import { setLang, t } from "../src/i18n";

afterEach(() => setLang("en"));

const CODES: V3ErrorCode[] = [
  "device_mismatch",
  "unknown_inbox",
  "unknown_card",
  "code_in_use",
  "campaign_already_used",
  "busy",
  "too_large",
  "invalid",
  "network",
  "unexpected",
];

test("every text the error table can return has a German entry", () => {
  setLang("de");
  for (const en of ALL_COPY) {
    assert.notEqual(t(en), en, `missing German entry for: ${en}`);
  }
});

test("every v3 error code, in both contexts, returns one of the table's texts", () => {
  for (const lang of ["en", "de"] as const) {
    setLang(lang);
    const allowed = new Set(ALL_COPY.map((x) => t(x)));
    for (const code of CODES) {
      for (const context of ["scan", "inbox"] as const) {
        const text = v3ErrorText(new V3Error("/v3/cards", 409, code), context);
        assert.ok(allowed.has(text), `${code}/${context}/${lang}`);
      }
    }
  }
});

test("an error's text never carries the path or status", () => {
  const text = v3ErrorText(new V3Error("/v3/cards", 409, "code_in_use"), "scan");
  assert.ok(!text.includes("/v3"));
  assert.ok(!text.includes("409"));
});
