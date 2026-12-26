// Scan the card QR, or paste the connect URL. The paste field exists so two
// simulators can share one token; the iOS simulator has no real camera.
//
// The camera is off until the user turns it on, because people scan each other's phones at home.
// It works like taking a picture: aim, tap the shutter, the picture stays until the user goes on.
// No picture is taken, though: iOS reads the code from the live picture, and what stays is the
// last view on the screen. The camera itself is stopped then.

import {
  CameraView,
  useCameraPermissions,
  type BarcodeScanningResult,
} from "expo-camera";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { t } from "../i18n";
import { GhostButton, GradientButton } from "../components/Buttons";
import { SubHeader } from "../components/Chrome";
import { CodeArt } from "../components/CodeArt";
import { CheckIcon, CloseIcon } from "../components/Icons";
import { V3Error } from "../api/client";
import { describeError, subscribeToCard } from "../flows";
import { CAMERA_IDLE_MS, IN_VIEW_MS, LOOK_MS, codeInView, type SeenCode } from "../snapScan";
import type { CardRecord } from "../storage/secureStore";
import { duringSystemPrompt } from "../systemPrompt";
import { colors, fonts, radius, type } from "../theme";

interface ScanScreenProps {
  onBack: () => void;
  /** `typed`: the code was entered by hand, not scanned. */
  onSubscribed: (card: CardRecord, alreadyKnown: boolean, typed: boolean) => void;
}

type AddMode = "scan" | "enter";

/** `looking` = the shutter was tapped and no code was in view yet; `taken` = a code was read. */
type CameraState = "off" | "live" | "looking" | "taken";

const MODES: readonly { id: AddMode; label: string }[] = [
  { id: "scan", label: "Scan" },
  { id: "enter", label: "Enter" },
];

/** The square to aim with, in the middle of the picture. */
const TARGET = 216;
/** It sits a little above the middle, so the message below it has room on a small phone. */
const TARGET_UP = 22;

const CORNERS = ["tl", "tr", "bl", "br"] as const;

/**
 * Corner brackets with a beam sweeping the frame, as in the website's scan step. The beam runs
 * before the camera is on and while a code is looked for. Aiming, the brackets are white until a
 * code is in view.
 */
function ScanFrame({ camera, inView }: { camera: CameraState; inView: boolean }) {
  const sweeping = camera === "off" || camera === "looking";
  const sweepMs = camera === "looking" ? 900 : 1800;
  const color = (camera === "live" || camera === "looking") && !inView ? colors.textSoft : colors.teal;
  const sweep = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!sweeping) {
      sweep.setValue(0); // the beam is transparent at 0
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(sweep, {
          toValue: 1,
          duration: sweepMs,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.delay(300),
        Animated.timing(sweep, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [sweep, sweeping, sweepMs]);

  return (
    <View pointerEvents="none" style={styles.target}>
      {CORNERS.map((c) => (
        <View key={c} style={[styles.corner, cornerPos[c], { borderColor: color }]} />
      ))}
      <Animated.View
        style={[
          styles.beam,
          {
            opacity: sweep.interpolate({
              inputRange: [0, 0.05, 0.9, 1],
              outputRange: [0, 1, 1, 0],
            }),
            transform: [
              {
                translateY: sweep.interpolate({
                  inputRange: [0, 1],
                  outputRange: [6, TARGET - 8],
                }),
              },
            ],
          },
        ]}
      />
    </View>
  );
}

/** The shutter button of the iPhone's camera. */
function Shutter({ busy, onPress }: { busy: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={t("Take the picture")}
      accessibilityState={{ disabled: busy, busy }}
      style={styles.shutterRing}
    >
      {({ pressed }) => <View style={[styles.shutterDot, (pressed || busy) && styles.shutterDotPressed]} />}
    </Pressable>
  );
}

/** A short message on the picture. */
function Status({ text, tone = "plain" }: { text: string; tone?: "plain" | "good" | "bad" }) {
  return (
    <View style={styles.statusRow} pointerEvents="none" accessibilityLiveRegion="polite">
      <View style={[styles.status, tone === "good" && styles.statusGood, tone === "bad" && styles.statusBad]}>
        {tone === "good" ? <CheckIcon size={16} color={colors.teal} strokeWidth={2.6} /> : null}
        <Text style={styles.statusText}>{text}</Text>
      </View>
    </View>
  );
}

const cornerPos = StyleSheet.create({
  tl: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 22 },
  tr: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 22 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 22 },
  br: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 22 },
});

export function ScanScreen({ onBack, onSubscribed }: ScanScreenProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const [mode, setMode] = useState<AddMode>("scan");
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What the last scan led to, shown under its picture. */
  const [result, setResult] = useState<string | null>(null);
  const [camera, setCamera] = useState<CameraState>("off");
  const [inView, setInView] = useState(false);
  /** The camera view is on the screen: live, or stopped on its last picture. */
  const [picture, setPicture] = useState(false);
  /** Counts up for every new camera view: a stopped one stays on its last picture. */
  const [view, setView] = useState(0);
  const flash = useRef(new Animated.Value(0)).current;
  const cameraRef = useRef<CameraView>(null);
  const seenRef = useRef<SeenCode | null>(null);
  const lockRef = useRef(false);
  // Codes the server answered "already in use" for: a final answer, so the camera does not send them again.
  const refusedRef = useRef(new Set<string>());

  const submit = useCallback(
    async (raw: string, typed: boolean) => {
      if (lockRef.current) {
        return;
      }
      lockRef.current = true;
      setBusy(true);
      setError(null);
      try {
        const before = Date.now();
        const card = await subscribeToCard(raw);
        const alreadyKnown = new Date(card.scannedAt).getTime() < before - 1000;
        onSubscribed(card, alreadyKnown, typed);
        if (!typed) {
          setResult(
            alreadyKnown ? t("You already have this code.") : t("Code scanned"),
          );
        }
      } catch (e) {
        setError(describeError(e));
        if (e instanceof V3Error && e.code === "code_in_use") {
          refusedRef.current.add(raw.trim());
        }
      } finally {
        lockRef.current = false;
        setBusy(false);
      }
    },
    [onSubscribed],
  );

  // Sauna reader codes are short numbers; anything else (link or card token) goes to the card parser.
  const onEnter = useCallback(async () => {
    if (/^[\d\s-]{1,12}$/.test(pasted.trim())) {
      setError(
        t("Sauna codes are coming soon. For now, paste a connect link or card code."),
      );
      return;
    }
    if (refusedRef.current.has(pasted.trim())) {
      setError(t("This code is already in use."));
      return;
    }
    await submit(pasted, true);
  }, [pasted, submit]);

  // A code was in view when the shutter was tapped, or came into view just after.
  const take = useCallback(
    (data: string) => {
      setCamera("taken");
      void cameraRef.current?.pausePreview().catch(() => undefined);
      if (refusedRef.current.has(data.trim())) {
        setError(t("This code is already in use."));
        return;
      }
      void submit(data, false);
    },
    [submit],
  );

  const onBarcode = useCallback(
    ({ data }: BarcodeScanningResult) => {
      if (!data) {
        return;
      }
      seenRef.current = { data, at: Date.now() };
      setInView(true);
      if (camera === "looking") {
        take(data);
      }
    },
    [camera, take],
  );

  const onShutter = () => {
    setError(null);
    flash.setValue(0.75);
    Animated.timing(flash, { toValue: 0, duration: 260, useNativeDriver: true }).start();
    const data = codeInView(seenRef.current, Date.now());
    if (data !== null) {
      take(data);
    } else {
      setCamera("looking");
    }
  };

  const onTurnOn = async () => {
    setError(null);
    setResult(null);
    seenRef.current = null;
    setInView(false);
    if (permission?.granted !== true) {
      const answer = await duringSystemPrompt(requestPermission);
      if (!answer.granted) {
        return;
      }
    }
    setView((n) => n + 1);
    setPicture(true);
    setCamera("live");
  };

  const turnOff = useCallback(() => {
    setPicture(false);
    setCamera("off");
  }, []);

  // The camera goes off when nothing happens for a while.
  useEffect(() => {
    if (camera === "live") {
      const timer = setTimeout(turnOff, CAMERA_IDLE_MS);
      return () => clearTimeout(timer);
    }
    if (camera === "looking") {
      const timer = setTimeout(() => {
        setError(t("No code found. Move closer or back."));
        setCamera("live");
      }, LOOK_MS);
      return () => clearTimeout(timer);
    }
  }, [camera, turnOff]);

  // Leaving the app ends the camera and removes the picture. The result of a scan stays.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        setPicture(false);
        setCamera((now) => (now === "taken" ? now : "off"));
      }
    });
    return () => sub.remove();
  }, []);

  // "In view" ends when the camera stops reporting the code.
  useEffect(() => {
    if (!inView) {
      return;
    }
    const id = setInterval(() => {
      if (codeInView(seenRef.current, Date.now()) === null) {
        setInView(false);
      }
    }, IN_VIEW_MS / 3);
    return () => clearInterval(id);
  }, [inView]);

  useEffect(() => {
    if (inView && camera === "live") {
      AccessibilityInfo.announceForAccessibility(t("Code in view"));
    }
  }, [inView, camera]);

  const insets = useSafeAreaInsets();
  const blocked = permission?.granted === false && !permission.canAskAgain;

  const status = error ? (
    <Status text={error} tone="bad" />
  ) : result ? (
    <Status text={result} tone="good" />
  ) : camera === "off" ? (
    <Status
      text={
        blocked
          ? t("Camera access is off. Enable it in Settings, or use Enter.")
          : t("Lay the card or phone flat. Hold yours a hand's length above it.")
      }
    />
  ) : camera === "taken" ? (
    <Status text={t("Read a code. Registering…")} />
  ) : camera === "looking" ? (
    <Status text={t("Looking for a code…")} />
  ) : (
    <Status text={inView ? t("Code in view") : t("Point the camera at the code")} />
  );

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <SubHeader title={t("Add a code")} onBack={onBack} />
      <View style={[styles.content, { paddingBottom: insets.bottom + 14 }]}>
        <View style={styles.toggle} accessibilityRole="tablist">
          {MODES.map((m) => {
            const active = m.id === mode;
            return (
              <Pressable
                key={m.id}
                onPress={() => {
                  setMode(m.id);
                  turnOff();
                  setResult(null);
                  setError(null);
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[styles.toggleBtn, active && styles.toggleBtnActive]}
              >
                <Text
                  style={[styles.toggleText, active && styles.toggleTextActive]}
                >
                  {t(m.label)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {mode === "scan" ? (
          <>
            <View style={styles.viewfinder}>
              {picture ? (
                <CameraView
                  key={view}
                  ref={cameraRef}
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  // Stopped, the view keeps its last picture and the camera light goes off.
                  active={camera !== "taken"}
                  barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                  onBarcodeScanned={camera === "taken" ? undefined : onBarcode}
                />
              ) : (
                <View style={styles.art}>
                  <CodeArt size={116} color={camera === "taken" ? colors.teal : colors.violetLight} />
                </View>
              )}
              {camera === "taken" ? null : <ScanFrame camera={camera} inView={inView} />}
              <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.flash, { opacity: flash }]} />
              {status}
            </View>

            <View style={styles.controls}>
              {camera === "off" ? (
                blocked ? (
                  <GradientButton label={t("Open Settings")} onPress={() => void Linking.openSettings()} style={styles.wide} />
                ) : (
                  <GradientButton
                    label={t("Turn on camera")}
                    disabled={permission === null}
                    onPress={() => void onTurnOn()}
                    style={styles.wide}
                  />
                )
              ) : camera !== "taken" ? (
                <>
                  <View style={styles.side}>
                    <Pressable
                      onPress={turnOff}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={t("Turn off camera")}
                      style={({ pressed }) => [styles.close, pressed && styles.closePressed]}
                    >
                      <CloseIcon size={20} color={colors.text} />
                    </Pressable>
                  </View>
                  <Shutter busy={camera === "looking"} onPress={onShutter} />
                  <View style={styles.side} />
                </>
              ) : result ? (
                <>
                  <View style={styles.half}>
                    <GhostButton label={t("Scan another")} onPress={() => void onTurnOn()} />
                  </View>
                  <View style={styles.half}>
                    <GradientButton label={t("Done")} onPress={onBack} />
                  </View>
                </>
              ) : (
                <GradientButton label={t("Try again")} busy={busy} onPress={() => void onTurnOn()} style={styles.wide} />
              )}
            </View>

            <View style={styles.captionBox}>
              <Text style={styles.caption}>
                {camera === "taken" && result
                  ? t("If it was a card, you can throw it away.")
                  : `${t("The camera only looks for the code.")}\n${t("No photo or video is saved.")}`}
              </Text>
            </View>
          </>
        ) : (
          <View style={styles.enter}>
            <Text style={styles.label}>{t("Enter a link or code")}</Text>
            <TextInput
              value={pasted}
              onChangeText={setPasted}
              placeholder={t("Link or code")}
              placeholderTextColor="rgba(156, 163, 175, 0.75)"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              onSubmitEditing={() => void onEnter()}
              style={[styles.input, error !== null && styles.inputError]}
              accessibilityLabel={t("Link or code")}
            />
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <GradientButton
              label={t("Connect")}
              busy={busy}
              disabled={!pasted.trim()}
              onPress={() => void onEnter()}
            />
            <Text style={[styles.caption, styles.captionLeft]}>
              {t("Paste a connect link or card code. Sauna reader codes are coming soon.")}
            </Text>
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  content: { flex: 1, paddingHorizontal: 14, gap: 14 },
  // Takes all the room the controls leave, so nothing below it moves from step to step.
  viewfinder: {
    flex: 1,
    borderRadius: 28,
    overflow: "hidden",
    backgroundColor: colors.bg2,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  flash: { backgroundColor: "#ffffff" },
  target: {
    position: "absolute",
    width: TARGET,
    height: TARGET,
    top: "50%",
    left: "50%",
    marginTop: -TARGET / 2 - TARGET_UP,
    marginLeft: -TARGET / 2,
  },
  art: { transform: [{ translateY: -TARGET_UP }] },
  corner: { position: "absolute", width: 40, height: 40 },
  beam: {
    position: "absolute",
    left: 6,
    right: 6,
    height: 2,
    borderRadius: 999,
    backgroundColor: colors.teal,
    shadowColor: colors.teal,
    shadowOpacity: 0.7,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  statusRow: { position: "absolute", left: 14, right: 14, bottom: 16, alignItems: "center" },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "transparent",
    backgroundColor: "rgba(10, 10, 16, 0.78)",
  },
  statusGood: { borderColor: colors.teal },
  statusBad: { borderColor: colors.dangerBorder },
  statusText: { flexShrink: 1, color: colors.text, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, textAlign: "center" },
  controls: { height: 80, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12 },
  wide: { flex: 1 },
  half: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  side: { flex: 1, alignItems: "center" },
  close: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(244, 244, 246, 0.12)",
  },
  closePressed: { opacity: 0.6 },
  shutterRing: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
  },
  shutterDot: { width: 62, height: 62, borderRadius: 31, backgroundColor: "#ffffff" },
  shutterDotPressed: { transform: [{ scale: 0.9 }], opacity: 0.75 },
  // Always two lines high, so the picture above keeps its size.
  captionBox: { height: 40, justifyContent: "center" },
  caption: { color: colors.textMuted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, textAlign: "center" },
  captionLeft: { textAlign: "left" },
  enter: { gap: 14, paddingTop: 10, paddingHorizontal: 4 },
  label: { ...type.slideTitle, color: colors.text },
  toggle: {
    flexDirection: "row",
    alignSelf: "center",
    gap: 6,
    padding: 4,
    backgroundColor: "rgba(244, 244, 246, 0.05)",
    borderWidth: 1,
    borderColor: "rgba(244, 244, 246, 0.10)",
    borderRadius: 999,
  },
  toggleBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    paddingVertical: 7,
    paddingHorizontal: 18,
  },
  toggleBtnActive: { backgroundColor: "rgba(244, 244, 246, 0.18)" },
  toggleText: {
    fontFamily: fonts.regular,
    fontSize: 14,
    color: "rgba(244, 244, 246, 0.55)",
  },
  toggleTextActive: { color: colors.text },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.button,
    paddingVertical: 16,
    paddingHorizontal: 16,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 16,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.regular,
    fontSize: 13.5,
    lineHeight: 20,
  },
  inputError: { borderColor: colors.dangerBorder },
});
