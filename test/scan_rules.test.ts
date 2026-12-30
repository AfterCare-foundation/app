import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { connectUrl } from "../src/crypto/contract.ts";
import { codeInLink, judge, type Settled } from "../src/scanRules.ts";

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

test("a card scanned with the phone's own camera opens the app with its code", () => {
  const token = card.split("#")[1];
  assert.equal(codeInLink(card), card);
  assert.ok(codeInLink(`https://www.after-care.eu/connect/#${token}`));
  assert.ok(codeInLink(`aftercare://connect#${token}`));
  assert.equal(codeInLink(null), null);
  assert.equal(codeInLink("https://after-care.eu/connect"), null, "no code");
  assert.equal(codeInLink("https://after-care.eu/connect#et=short"), null, "broken code");
  assert.equal(codeInLink(`https://after-care.eu/privacy/#${token}`), null, "another page");
  assert.equal(codeInLink(`https://after-care.eu.example.com/connect#${token}`), null, "another site");
  assert.equal(codeInLink("exp://192.168.0.2:8081"), null, "Expo Go");
});

test("iOS is told which links belong to the app", () => {
  const { expo } = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
  assert.ok(expo.ios.associatedDomains.includes(`applinks:${new URL(card).host}`), "the address on the cards");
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
