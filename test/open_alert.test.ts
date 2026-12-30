import assert from "node:assert/strict";
import { test } from "node:test";

import { openGroups, openPepLine } from "../src/todo.ts";
import type { AlertRecord } from "../src/storage/secureStore.ts";

const at = (iso: string): number => new Date(iso).getTime();
const SCAN = "2026-10-07T16:00:00.000Z";
const cards = [{ etHash: "c1", scannedAt: SCAN }];
const alert = (sti: string, extra: Partial<AlertRecord> = {}): AlertRecord => ({
  id: "a1",
  receivedAt: SCAN,
  alert: "",
  enc: "",
  etHash: "c1",
  sti,
  acknowledgedAt: SCAN,
  ...extra,
});

test("a seen HIV alert keeps its PEP line while the 72 hours run", () => {
  const groups = openGroups([alert("hiv")]);
  assert.match(openPepLine(groups, cards, at("2026-10-08T16:00:00Z")) ?? "", /PEP/);
  assert.equal(openPepLine(groups, cards, at("2026-10-11T16:00:00Z")), null);
});

test("no PEP line without a deadline, a card date or an open exposure", () => {
  const now = at("2026-10-08T16:00:00Z");
  assert.equal(openPepLine(openGroups([alert("chlamydia")]), cards, now), null);
  assert.equal(openPepLine(openGroups([alert("hiv", { etHash: null })]), cards, now), null);
  assert.equal(openPepLine(openGroups([alert("hiv", { closedAt: SCAN })]), cards, now), null);
});
