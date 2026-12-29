import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { connectUrl } from "../src/crypto/contract.ts";
import { judge, type Settled } from "../src/scanRules.ts";

const card = connectUrl(new Uint8Array(16).fill(7));

test("only a new AfterCare code is taken", () => {
  const settled = new Map<string, Settled>();
  assert.equal(judge(card, settled), "take");
  assert.equal(judge(` ${card}\n`, settled), "take");
  assert.equal(judge("https://example.com/menu", settled), "not_ours");
  assert.equal(judge("WIFI:S:club;T:WPA;P:secret;;", settled), "not_ours");
  assert.equal(judge("", settled), "not_ours");
});

test("a card that still lies there is not taken again", () => {
  assert.equal(judge(card, new Map([[card, "added"]])), "added");
  assert.equal(judge(`${card} `, new Map([[card, "in_use"]])), "in_use");
});

test("the app never takes a picture or a video, and asks for no microphone", () => {
  const screen = readFileSync(new URL("../src/screens/ScanScreen.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(screen, /takePicture|recordAsync/);
  const { expo } = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
  const camera = expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-camera")[1];
  assert.equal(camera.microphonePermission, false);
  assert.equal(camera.recordAudioAndroid, false);
});

test("the scanner never shows how many codes were scanned", () => {
  const screen = readFileSync(new URL("../src/screens/ScanScreen.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(screen, /\{n\}|\{ n: |\{added\}/);
});
