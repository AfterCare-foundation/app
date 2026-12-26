import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { IN_VIEW_MS, codeInView } from "../src/snapScan.ts";

test("a tap uses the code in view, not one seen a while ago", () => {
  const seen = { data: "code", at: 1_000 };
  assert.equal(codeInView(null, 1_000), null);
  assert.equal(codeInView(seen, 1_000), "code");
  assert.equal(codeInView(seen, 1_000 + IN_VIEW_MS), "code");
  assert.equal(codeInView(seen, 1_001 + IN_VIEW_MS), null);
  assert.equal(codeInView(seen, 500), null, "a clock that went backwards");
});

test("the app never takes a picture or a video, and asks for no microphone", () => {
  const screen = readFileSync(new URL("../src/screens/ScanScreen.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(screen, /takePicture|recordAsync/);
  const { expo } = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
  const camera = expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-camera")[1];
  assert.equal(camera.microphonePermission, false);
  assert.equal(camera.recordAudioAndroid, false);
});
