import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { SCAN_OFF, TAP_MS, pressIn, pressOut, toggle } from "../src/holdToScan.ts";

test("holding: the camera is on until the finger lifts", () => {
  const held = pressIn(SCAN_OFF, 1_000);
  assert.equal(held.camera, "held");
  assert.equal(pressOut(held, 1_000 + TAP_MS).camera, "off");
  assert.equal(pressOut(held, 60_000).camera, "off");
});

test("a short tap keeps the camera on, and the next tap stops it for good", () => {
  const timed = pressOut(pressIn(SCAN_OFF, 1_000), 1_000 + TAP_MS - 1);
  assert.equal(timed.camera, "timed");
  const stopped = pressIn(timed, 5_000);
  assert.equal(stopped.camera, "off");
  assert.equal(pressOut(stopped, 5_050).camera, "off", "lifting that finger does not start it again");
});

test("lifting the finger after a code was found does not switch the camera on", () => {
  assert.equal(pressOut(SCAN_OFF, 2_000).camera, "off");
});

test("a clock that went backwards stops the camera", () => {
  assert.equal(pressOut(pressIn(SCAN_OFF, 5_000), 1_000).camera, "off");
});

test("a screen reader switches it on and off", () => {
  assert.equal(toggle(SCAN_OFF).camera, "timed");
  assert.equal(toggle({ camera: "timed" }).camera, "off");
  assert.equal(toggle({ camera: "held", since: 1 }).camera, "off");
});

test("the app never takes a picture or a video, and asks for no microphone", () => {
  const screen = readFileSync(new URL("../src/screens/ScanScreen.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(screen, /takePicture|recordAsync/);
  const { expo } = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
  const camera = expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-camera")[1];
  assert.equal(camera.microphonePermission, false);
  assert.equal(camera.recordAudioAndroid, false);
});
