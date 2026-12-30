import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import ts from "typescript";

import { dayMonth, setLang, t } from "../src/i18n/index.ts";
import { de } from "../src/i18n/de.ts";

test("german text, placeholders and fallback", () => {
  setLang("de");
  assert.equal(t("Last test: {date}", { date: "3. Okt. 2026" }), "Letzter Test: 3. Okt. 2026");
  assert.equal(t("not in the dictionary"), "not in the dictionary");
  assert.equal(dayMonth(new Date(2026, 9, 3), true), "3. Okt. 2026");
  setLang("en");
  assert.equal(dayMonth(new Date(2026, 9, 3), true), "3 Oct 2026");
  assert.equal(t("Cancel"), "Cancel");
});

test("every German entry keeps the placeholders of its English key", () => {
  for (const [en, german] of Object.entries(de)) {
    const names = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    assert.equal(names(german), names(en), en);
  }
});

test("every text on a screen has a German version", () => {
  const root = new URL("../", import.meta.url);
  const files = ["App.tsx", ...(readdirSync(new URL("src", root), { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith("i18n"))
    .map((f) => `src/${f}`)];
  // The text itself, or both sides of `x ? "a" : "b"`.
  const texts = (n: ts.Node): string[] =>
    ts.isStringLiteralLike(n) ? [n.text]
    : ts.isConditionalExpression(n) ? [...texts(n.whenTrue), ...texts(n.whenFalse)]
    : ts.isParenthesizedExpression(n) ? texts(n.expression)
    : [];
  const missing: string[] = [];
  let seen = 0;
  for (const file of files) {
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ["t", "rich"].includes(n.expression.text) && n.arguments[0]) {
        for (const text of texts(n.arguments[0])) {
          seen += 1;
          if (!(text in de)) {
            missing.push(`${file}: ${text}`);
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(ts.createSourceFile(file, readFileSync(new URL(file, root), "utf8"), ts.ScriptTarget.Latest, true));
  }
  assert.ok(seen > 200, `only ${seen} texts found`);
  assert.deepEqual(missing, []);
});
