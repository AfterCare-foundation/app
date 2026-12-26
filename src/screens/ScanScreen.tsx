// Scan the card QR, or paste the connect URL. The paste field exists so two
// simulators can share one token; the iOS simulator has no real camera.
//
// The camera is off until the user turns it on, because people scan each other's phones at home.
// It works like taking a picture: aim, tap Scan, the picture freezes. No picture is taken, though:
// iOS reads the code from the live picture, and only the view on the screen is frozen.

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

/** `looking` = Scan was tapped and no code was in view yet; `frozen` = a code was read. */
type CameraState = "off" | "live" | "looking" | "frozen";

/** How long the frozen picture stays before the camera goes off. */
const FROZEN_MS = 450;

const MODES: readonly { id: AddMode; label: string }[] = [
  { id: "scan", label: "Scan" },
  { id: "enter", label: "Enter" },
];

const CORNERS = ["tl", "tr", "bl", "br"] as const;

// Teal corner brackets with a beam sweeping the frame, as in the website's scan step.
/** The brackets: faint while the camera is off, white while aiming, teal once a code is in view. */
function ScanFrame({ camera, inView }: { camera: CameraState; inView: boolean }) {
  const sweeping = camera === "looking";
  const color = camera === "off" ? colors.borderStrong : inView || camera === "frozen" ? colors.teal : colors.textSoft;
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
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.delay(150),
        Animated.timing(sweep, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [sweep, sweeping]);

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
  const [camera, setCamera] = useState<CameraState>("off");
  const [inView, setInView] = useState(false);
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

  // A code was in view when Scan was tapped, or came into view just after.
  const take = useCallback(
    (data: string) => {
      setCamera("frozen");
      void cameraRef.current?.pausePreview().catch(() => undefined);
      if (refusedRef.current.has(data.trim())) {
        setError(t("This code is already in use."));
        return;
      }
      setLastScan(data);
      void submit(data, false);
    },
    [submit],
  );

  const onBarcode = useCallback(
    (result: BarcodeScanningResult) => {
      if (!result.data) {
        return;
      }
      seenRef.current = { data: result.data, at: Date.now() };
      setInView(true);
      if (camera === "looking") {
        take(result.data);
      }
    },
    [camera, take],
  );

  const onScan = () => {
    setError(null);
    const data = codeInView(seenRef.current, Date.now());
    if (data !== null) {
      take(data);
    } else {
      setCamera("looking");
    }
  };

  const onTurnOn = async () => {
    setError(null);
    setLastScan(null);
    seenRef.current = null;
    setInView(false);
    if (permission?.granted !== true) {
      const answer = await duringSystemPrompt(requestPermission);
      if (!answer.granted) {
        return;
      }
    }
    setCamera("live");
  };

  // Each camera state ends by itself, and the camera goes off whenever the app is not in front.
  useEffect(() => {
    if (camera === "off") {
      return;
    }
    const timer =
      camera === "live"
        ? setTimeout(() => setCamera("off"), CAMERA_IDLE_MS)
        : camera === "looking"
          ? setTimeout(() => {
              setError(t("No code found. Move a little closer or further away, then try again."));
              setCamera("live");
            }, LOOK_MS)
          : setTimeout(() => setCamera("off"), FROZEN_MS);
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        setCamera("off");
      }
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [camera]);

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
      AccessibilityInfo.announceForAccessibility(t("Code in view. Tap Scan."));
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
                  setCamera("off");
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
                {camera === "off" ? (
                  <CodeArt color={busy ? colors.teal : colors.violetLight} />
                ) : (
                  <CameraView
                    ref={cameraRef}
                    style={StyleSheet.absoluteFill}
                    facing="back"
                    barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                    onBarcodeScanned={camera === "frozen" ? undefined : onBarcode}
                  />
                )}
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
                    busy={busy}
                    disabled={permission === null}
                    onPress={() => void onTurnOn()}
                  />
                )}
                <Text style={styles.hint}>
                  {t("Lay the card or the other phone flat, and hold yours about a hand's length above it.")}
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.explain}>
                  {camera !== "live"
                    ? t("Looking for a code…")
                    : inView
                      ? t("Code in view. Tap Scan.")
                      : t("Point the camera at the code, then tap Scan.")}
                </Text>
                <GradientButton label={t("Scan")} busy={camera !== "live"} onPress={onScan} />
                <GhostButton label={t("Turn off camera")} onPress={() => setCamera("off")} />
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
    backgroundColor: colors.bg2,
    alignItems: "center",
    justifyContent: "center",
  },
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
