// Scan the card QR, or paste the connect URL. The paste field exists so two
// simulators can share one token; the iOS simulator has no real camera.
//
// The camera is off until the user asks for it: it runs only while the button is held, or for a
// short time after a tap (src/holdToScan.ts). Its picture is blurred, because people scan each
// other's phones at home. No photo or video is ever taken; iOS reads the code from the live
// picture, which is sharp behind the blur.

import {
  CameraView,
  useCameraPermissions,
  type BarcodeScanningResult,
} from "expo-camera";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {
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
import { GradientButton } from "../components/Buttons";
import { SubHeader } from "../components/Chrome";
import { Panel } from "../components/Panel";
import { PlacementArt } from "../components/PlacementArt";
import { V3Error } from "../api/client";
import { describeError, subscribeToCard } from "../flows";
import { SCAN_OFF, SCAN_TAP_MS, pressIn, pressOut, toggle, type ScanState } from "../holdToScan";
import type { CardRecord } from "../storage/secureStore";
import { duringSystemPrompt } from "../systemPrompt";
import { colors, fonts, gradients, radius, type } from "../theme";

interface ScanScreenProps {
  onBack: () => void;
  /** `typed`: the code was entered by hand, not scanned. */
  onSubscribed: (card: CardRecord, alreadyKnown: boolean, typed: boolean) => void;
}

type AddMode = "scan" | "enter";

/** Strong enough that nobody is recognisable, weak enough to aim at a code. Still to be tuned on a real phone. */
const PREVIEW_BLUR = 60;

const MODES: readonly { id: AddMode; label: string }[] = [
  { id: "scan", label: "Scan" },
  { id: "enter", label: "Enter" },
];

const CORNERS = ["tl", "tr", "bl", "br"] as const;

// Teal corner brackets with a beam sweeping the frame, as in the website's scan step.
function ScanFrame() {
  const sweep = useRef(new Animated.Value(0)).current;
  // The frame fills the camera view, so the beam travels whatever height that turns out to be.
  const [height, setHeight] = useState(250);
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(sweep, {
          toValue: 1,
          duration: 1800,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.delay(500),
        Animated.timing(sweep, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [sweep]);

  return (
    <View
      pointerEvents="none"
      style={styles.frame}
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
    >
      {CORNERS.map((c) => (
        <Fragment key={c}>
          <View style={[styles.corner, styles.cornerH, cornerPos[c]]} />
          <View style={[styles.corner, styles.cornerV, cornerPos[c]]} />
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

/**
 * Hides what the camera sees. On iOS the picture is blurred: a code is still a bright square to aim
 * at, a person or a room is not recognisable. Android cannot blur a live camera picture here, so
 * it is darkened instead.
 */
function PreviewVeil() {
  return Platform.OS === "ios" ? (
    <BlurView intensity={PREVIEW_BLUR} tint="dark" style={StyleSheet.absoluteFill} pointerEvents="none" />
  ) : (
    <View style={[StyleSheet.absoluteFill, styles.veil]} pointerEvents="none" />
  );
}

interface HoldButtonProps {
  scan: ScanState;
  busy: boolean;
  onPressIn: () => void;
  onPressOut: () => void;
  onToggle: () => void;
}

function HoldButton({ scan, busy, onPressIn, onPressOut, onToggle }: HoldButtonProps) {
  const on = scan.camera !== "off";
  const label = scan.camera === "held" ? t("Release to stop") : on ? t("Tap to stop") : t("Hold to scan");
  const hint = on ? t("Looking for a code…") : t("Or tap to scan for {n} seconds", { n: SCAN_TAP_MS / 1000 });
  return (
    <Pressable
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      disabled={busy}
      // The finger may drift while the phone is moved over the code.
      pressRetentionOffset={160}
      accessibilityRole="button"
      accessibilityLabel={on ? t("Tap to stop") : t("Scan the code")}
      accessibilityHint={hint}
      accessibilityState={{ disabled: busy, busy }}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={onToggle}
      style={[styles.hold, busy && styles.holdBusy]}
    >
      <LinearGradient
        colors={[gradients.primary[0], gradients.primary[1]]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.holdFill, on && styles.holdOn]}
      >
        <Text style={styles.holdLabel}>{label}</Text>
        <Text style={styles.holdHint}>{hint}</Text>
      </LinearGradient>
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
  const [lastScan, setLastScan] = useState<string | null>(null);
  const [scan, setScan] = useState<ScanState>(SCAN_OFF);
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
      } catch (e) {
        setError(describeError(e));
        if (e instanceof V3Error && e.code === "code_in_use") {
          refusedRef.current.add(raw.trim());
        }
        // Allow another attempt after a short pause so one bad frame does
        // not spam the server.
        setTimeout(() => {
          lockRef.current = false;
        }, 1500);
      } finally {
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

  const onBarcode = useCallback(
    (result: BarcodeScanningResult) => {
      if (lockRef.current || !result.data) {
        return;
      }
      setScan(SCAN_OFF); // found one: the camera goes off at once
      if (refusedRef.current.has(result.data.trim())) {
        setError(t("This code is already in use."));
        return;
      }
      setLastScan(result.data);
      void submit(result.data, false);
    },
    [submit],
  );

  const cameraGranted = permission?.granted === true;
  const cameraOn = cameraGranted && mode === "scan" && !busy && scan.camera !== "off";

  // After a tap the camera stops by itself, and always when the app is not in front.
  useEffect(() => {
    if (scan.camera === "off") {
      return;
    }
    const timer = scan.camera === "timed" ? setTimeout(() => setScan(SCAN_OFF), SCAN_TAP_MS) : null;
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        setScan(SCAN_OFF);
      }
    });
    return () => {
      if (timer) {
        clearTimeout(timer);
      }
      sub.remove();
    };
  }, [scan]);

  const changeScan = (next: (state: ScanState) => ScanState) => {
    if (scan.camera === "off") {
      setError(null);
      setLastScan(null);
    }
    setScan(next);
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <SubHeader title={t("Add a code")} onBack={onBack} />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        // A finger that moves while holding must not scroll the page and end the scan.
        scrollEnabled={!cameraOn}
      >
        <View style={styles.toggle} accessibilityRole="tablist">
          {MODES.map((m) => {
            const active = m.id === mode;
            return (
              <Pressable
                key={m.id}
                onPress={() => {
                  setMode(m.id);
                  setScan(SCAN_OFF);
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
                {cameraOn ? (
                  <>
                    <CameraView
                      style={StyleSheet.absoluteFill}
                      facing="back"
                      barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                      onBarcodeScanned={onBarcode}
                    />
                    <PreviewVeil />
                  </>
                ) : (
                  <PlacementArt size={250} />
                )}
              </View>
              {cameraOn ? <ScanFrame /> : null}
            </View>

            <Text style={styles.explain}>
              {t("The camera turns on only when you press the button, and only looks for a code. No photos or videos are recorded.")}
            </Text>

            {cameraGranted ? (
              <HoldButton
                scan={cameraOn ? scan : SCAN_OFF}
                busy={busy}
                onPressIn={() => changeScan((state) => pressIn(state, Date.now()))}
                onPressOut={() => changeScan((state) => pressOut(state, Date.now()))}
                onToggle={() => changeScan(toggle)}
              />
            ) : permission === null ? (
              <Text style={styles.hint}>{t("Checking camera access…")}</Text>
            ) : permission.canAskAgain ? (
              <GradientButton
                label={t("Allow camera")}
                onPress={() => void duringSystemPrompt(requestPermission)}
              />
            ) : (
              <Text style={styles.hint}>
                {t("Camera access is off. Enable it in Settings, or use Enter.")}
              </Text>
            )}

            <Text style={styles.hint}>
              {t("Lay the card or the other phone flat, and hold yours about a hand's length above it.")}
            </Text>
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

        {error ? <Text style={styles.error}>{error}</Text> : null}
        {lastScan && !error ? (
          <Text style={styles.scanned}>{t("Read a code. Registering…")}</Text>
        ) : null}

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
    backgroundColor: "#000",
    alignItems: "center",
    justifyContent: "center",
  },
  veil: { backgroundColor: "rgba(10, 10, 16, 0.8)" },
  explain: { ...type.slideDesc, color: colors.text, textAlign: "center" },
  hold: { borderRadius: radius.button + 4, overflow: "hidden" },
  holdBusy: { opacity: 0.5 },
  holdFill: { minHeight: 76, paddingVertical: 16, paddingHorizontal: 18, alignItems: "center", justifyContent: "center", gap: 2 },
  holdOn: { opacity: 0.94 },
  holdLabel: { color: "#fff", fontFamily: fonts.semibold, fontSize: 18 },
  holdHint: { color: "rgba(255, 255, 255, 0.85)", fontFamily: fonts.regular, fontSize: 12.5 },
  label: { ...type.slideTitle, color: colors.text, textAlign: "center" },
  frame: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  corner: {
    position: "absolute",
    backgroundColor: colors.teal,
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
  scanned: {
    color: colors.teal,
    fontFamily: fonts.regular,
    fontSize: 13,
    textAlign: "center",
  },
  privacy: { padding: 16, gap: 4, marginTop: 6 },
  privacyTitle: { ...type.cardTitle },
  privacyText: { ...type.cardDesc },
});
