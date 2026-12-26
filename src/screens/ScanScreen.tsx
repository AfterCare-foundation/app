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
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { t } from "../i18n";
import { GhostButton, GradientButton } from "../components/Buttons";
import { SubHeader } from "../components/Chrome";
import { CodeArt } from "../components/CodeArt";
import { CheckIcon } from "../components/Icons";
import { Panel } from "../components/Panel";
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
  // The frame fills the camera view, so the beam travels whatever height that turns out to be.
  const [height, setHeight] = useState(250);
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
    <View
      pointerEvents="none"
      style={styles.frame}
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
    >
      {CORNERS.map((c) => (
        <Fragment key={c}>
          <View style={[styles.corner, styles.cornerH, cornerPos[c], { backgroundColor: color }]} />
          <View style={[styles.corner, styles.cornerV, cornerPos[c], { backgroundColor: color }]} />
        </Fragment>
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
                  outputRange: [8, Math.max(8, height - 10)],
                }),
              },
            ],
          },
        ]}
      />
    </View>
  );
}

/** The camera's shutter: a round button that turns teal when a code is in view. */
function Shutter({ inView, busy, onPress }: { inView: boolean; busy: boolean; onPress: () => void }) {
  const ring = inView ? colors.teal : "#ffffff";
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={t("Take")}
      accessibilityState={{ disabled: busy, busy }}
      style={styles.shutter}
    >
      {({ pressed }) => (
        <>
          <View style={[styles.shutterRing, { borderColor: ring }]}>
            <View style={[styles.shutterDot, (pressed || busy) && styles.shutterDotPressed]} />
          </View>
          <Text style={styles.shutterLabel}>{t("Take")}</Text>
        </>
      )}
    </Pressable>
  );
}

const cornerPos = StyleSheet.create({
  tl: { top: 0, left: 0 },
  tr: { top: 0, right: 0 },
  bl: { bottom: 0, left: 0 },
  br: { bottom: 0, right: 0 },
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
            alreadyKnown ? t("You already have this code.") : t("Card scanned. You can now safely discard it."),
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
        setError(t("No code found. Move a little closer or further away, then try again."));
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
      AccessibilityInfo.announceForAccessibility(t("Code in view. Take the picture."));
    }
  }, [inView, camera]);

  const blocked = permission?.granted === false && !permission.canAskAgain;

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <SubHeader title={t("Add a code")} onBack={onBack} />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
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
            <Text style={styles.label}>{t("Scan the code")}</Text>

            <View style={styles.viewfinder}>
              <View style={styles.camera}>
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
                  <CodeArt color={camera === "taken" ? colors.teal : colors.violetLight} />
                )}
                <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.flash, { opacity: flash }]} />
              </View>
              <ScanFrame camera={camera} inView={inView} />
            </View>

            {camera === "off" ? (
              <>
                <Text style={styles.explain}>
                  {t("The camera only looks for the code. No photo or video is saved.")}
                </Text>
                {blocked ? (
                  <Text style={styles.hint}>
                    {t("Camera access is off. Enable it in Settings, or use Enter.")}
                  </Text>
                ) : (
                  <GradientButton
                    label={t("Turn on camera")}
                    disabled={permission === null}
                    onPress={() => void onTurnOn()}
                  />
                )}
                <Text style={styles.hint}>
                  {t("Lay the card or the other phone flat, and hold yours about a hand's length above it.")}
                </Text>
              </>
            ) : camera === "taken" ? (
              <>
                {busy ? <Text style={styles.explain}>{t("Read a code. Registering…")}</Text> : null}
                {result ? (
                  <View style={styles.result} accessibilityLiveRegion="polite">
                    <CheckIcon size={18} color={colors.teal} />
                    <Text style={[styles.explain, styles.resultText]}>{result}</Text>
                  </View>
                ) : null}
                {error ? <Text style={styles.error}>{error}</Text> : null}
                {result ? (
                  <>
                    <GradientButton label={t("Done")} onPress={onBack} />
                    <GhostButton label={t("Scan another one")} onPress={() => void onTurnOn()} />
                  </>
                ) : (
                  <GradientButton label={t("Try again")} busy={busy} onPress={() => void onTurnOn()} />
                )}
              </>
            ) : (
              <>
                <Text style={styles.explain}>
                  {camera === "looking"
                    ? t("Looking for a code…")
                    : inView
                      ? t("Code in view. Take the picture.")
                      : t("Point the camera at the code, then take the picture.")}
                </Text>
                {error ? <Text style={styles.error}>{error}</Text> : null}
                <Shutter inView={inView} busy={camera === "looking"} onPress={onShutter} />
                <GhostButton label={t("Turn off camera")} onPress={turnOff} />
              </>
            )}
          </>
        ) : (
          <>
            <Text style={styles.label}>{t("Enter a link or code")}</Text>
            <TextInput
              value={pasted}
              onChangeText={setPasted}
              placeholder={t("Link or code")}
              placeholderTextColor="rgba(156, 163, 175, 0.55)"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              onSubmitEditing={() => void onEnter()}
              style={styles.input}
              accessibilityLabel={t("Link or code")}
            />
            <Text style={styles.hint}>
              {t("Paste a connect link or card code. Sauna reader codes are coming soon.")}
            </Text>
            <GradientButton
              label={t("Connect")}
              busy={busy}
              disabled={!pasted.trim()}
              onPress={() => void onEnter()}
            />
          </>
        )}

        {error && (mode === "enter" || camera === "off") ? <Text style={styles.error}>{error}</Text> : null}

        <Panel style={styles.privacy}>
          <Text style={styles.privacyTitle}>{t("Private by design")}</Text>
          <Text style={styles.privacyText}>
            {t("Only a hash of the card leaves this phone. The card itself is never sent.")}
          </Text>
        </Panel>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    paddingBottom: 32,
    gap: 14,
  },
  // The brackets sit on the outer edge; the camera is clipped to the box inside them.
  viewfinder: {
    alignSelf: "center",
    width: "85%",
    aspectRatio: 1,
    padding: 14,
  },
  camera: {
    flex: 1,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: colors.bg2,
    alignItems: "center",
    justifyContent: "center",
  },
  flash: { backgroundColor: "#ffffff" },
  shutter: { alignSelf: "center", alignItems: "center", gap: 6 },
  shutterRing: { width: 78, height: 78, borderRadius: 39, borderWidth: 4, alignItems: "center", justifyContent: "center" },
  shutterDot: { width: 62, height: 62, borderRadius: 31, backgroundColor: "#ffffff" },
  shutterDotPressed: { transform: [{ scale: 0.88 }], opacity: 0.7 },
  shutterLabel: { color: colors.text, fontFamily: fonts.semibold, fontSize: 15 },
  result: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  resultText: { flexShrink: 1 },
  explain: { ...type.slideDesc, color: colors.text, textAlign: "center" },
  label: { ...type.slideTitle, color: colors.text, textAlign: "center" },
  frame: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  corner: {
    position: "absolute",
    borderRadius: 2,
  },
  cornerH: { width: 36, height: 5 },
  cornerV: { width: 5, height: 36 },
  beam: {
    position: "absolute",
    left: 4,
    right: 4,
    height: 2,
    borderRadius: 999,
    backgroundColor: colors.teal,
    shadowColor: colors.teal,
    shadowOpacity: 0.7,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  hint: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 13,
    textAlign: "center",
  },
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
    paddingVertical: 13,
    paddingHorizontal: 14,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 14,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.regular,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: "center",
  },
  privacy: { padding: 16, gap: 4, marginTop: 6 },
  privacyTitle: { ...type.cardTitle },
  privacyText: { ...type.cardDesc },
});
