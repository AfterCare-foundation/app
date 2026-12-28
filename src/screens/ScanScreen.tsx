// Scan a code, or enter it. The enter view exists for people without a camera and for the iOS
// simulator, which has none.
//
// The camera fills the screen and reads a code by itself. People scan each other's phones in the
// bedroom, so only what lies in the frame is shown clearly and the room around it is almost dark;
// the screen says that nothing is saved; and the camera runs only while someone is aiming. It is
// gone, with its picture, at the first code, on the enter view, after a minute, and when the app is
// left. It starts only after a tap that says so ("Opens the camera"). No picture is ever taken.

import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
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
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { t } from "../i18n";
import { GradientButton } from "../components/Buttons";
import { CheckIcon, CloseIcon, TorchIcon } from "../components/Icons";
import { V3Error } from "../api/client";
import { describeError, subscribeToCard } from "../flows";
import { shouldCover } from "../lockPolicy";
import { CAMERA_IDLE_MS, HINT_MS, isAfterCareCode, judge, type Settled } from "../scanRules";
import type { CardRecord } from "../storage/secureStore";
import { duringSystemPrompt, systemPromptOpen } from "../systemPrompt";
import { colors, fonts, radius, type } from "../theme";

interface ScanScreenProps {
  onBack: () => void;
  /** `typed`: the code was entered by hand, not scanned. */
  onSubscribed: (card: CardRecord, alreadyKnown: boolean, typed: boolean) => void;
}

/** `starting` = waiting for the camera permission; `taken` = a code was read and the camera is gone. */
type Phase = "starting" | "live" | "off" | "taken";

const CORNERS = ["tl", "tr", "bl", "br"] as const;

/**
 * The square to aim with, and the only clear part of the picture: `shade` darkens all around it. A
 * code is read anywhere in the picture. The beam is the one from the website's scan step; it stays
 * still in the middle when the phone is set to reduce motion.
 */
function ScanFrame({ lit, shade }: { lit: boolean; shade: boolean }) {
  const sweep = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    let gone = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (gone || reduce) {
        return;
      }
      const move = (toValue: number) =>
        Animated.timing(sweep, { toValue, duration: 1700, easing: Easing.inOut(Easing.ease), useNativeDriver: true });
      sweep.setValue(0);
      loop = Animated.loop(Animated.sequence([move(1), move(0)]));
      loop.start();
    });
    return () => {
      gone = true;
      loop?.stop();
    };
  }, [sweep]);

  return (
    <View style={styles.frame}>
      {shade ? <View pointerEvents="none" style={styles.shade} /> : null}
      {CORNERS.map((c) => (
        <View key={c} style={[styles.corner, cornerPos[c], lit && styles.cornerLit]} />
      ))}
      <Animated.View
        style={[
          styles.beam,
          { transform: [{ translateY: sweep.interpolate({ inputRange: [0, 1], outputRange: [10, FRAME - 13] }) }] },
        ]}
      />
    </View>
  );
}

/** A dark, see-through button that lies on the picture. */
function PillButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
    >
      <Text style={styles.pillText}>{label}</Text>
    </Pressable>
  );
}

function TopBar({ title, onClose }: { title: string; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.topBar, { paddingTop: insets.top + 6 }]}>
      <Pressable
        onPress={onClose}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={t("Close")}
        style={({ pressed }) => [styles.topSide, pressed && styles.pressed]}
      >
        <CloseIcon size={26} color={colors.text} />
      </Pressable>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.topSide} />
    </View>
  );
}

export function ScanScreen({ onBack, onSubscribed }: ScanScreenProps) {
  const [entering, setEntering] = useState(false);
  /** Codes added or refused on this visit; kept here so a look at the enter view does not lose them. */
  const settled = useRef(new Map<string, Settled>()).current;
  return entering ? (
    <EnterCode onClose={onBack} onScan={() => setEntering(false)} onSubscribed={onSubscribed} />
  ) : (
    <Scanner settled={settled} onClose={onBack} onEnter={() => setEntering(true)} onSubscribed={onSubscribed} />
  );
}

interface ScannerProps {
  settled: Map<string, Settled>;
  onClose: () => void;
  onEnter: () => void;
  onSubscribed: ScanScreenProps["onSubscribed"];
}

function Scanner({ settled, onClose, onEnter, onSubscribed }: ScannerProps) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [phase, setPhase] = useState<Phase>("starting");
  /** The camera view is on the screen. */
  const [picture, setPicture] = useState(false);
  /** Counts up for every new camera view, which also restarts the idle minute. */
  const [view, setView] = useState(0);
  const [torch, setTorch] = useState(false);
  /** About a code in view that is not taken. */
  const [hint, setHint] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  /** `retry` = the same code can be sent again without scanning it again. */
  const [failure, setFailure] = useState<{ text: string; retry: boolean } | null>(null);
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const askedRef = useRef(false);
  const codeRef = useRef<string | null>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const blocked = permission?.granted === false && !permission.canAskAgain;

  const goLive = useCallback(() => {
    codeRef.current = null;
    setHint(null);
    setResult(null);
    setFailure(null);
    setView((n) => n + 1);
    setPicture(true);
    setPhase("live");
  }, []);

  const turnOff = useCallback(() => {
    setTorch(false);
    setPicture(false);
    setPhase("off");
  }, []);

  const start = useCallback(async () => {
    const answer = permission?.granted ? permission : await duringSystemPrompt(requestPermission);
    if (answer.granted) {
      goLive();
    } else {
      setPhase("off");
    }
  }, [goLive, permission, requestPermission]);

  // The camera opens with the screen: the user tapped "Scan" to get here.
  useEffect(() => {
    if (permission === null || askedRef.current) {
      return;
    }
    askedRef.current = true;
    if (blocked) {
      setPhase("off");
    } else {
      void start();
    }
  }, [permission, blocked, start]);

  const submit = useCallback(
    async (code: string) => {
      setFailure(null);
      try {
        const before = Date.now();
        const card = await subscribeToCard(code);
        const alreadyKnown = new Date(card.scannedAt).getTime() < before - 1000;
        settled.set(code, "added");
        const text = alreadyKnown ? t("You already have this code.") : t("Code scanned");
        setResult(text);
        AccessibilityInfo.announceForAccessibility(text);
        onSubscribed(card, alreadyKnown, false);
      } catch (e) {
        const inUse = e instanceof V3Error && e.code === "code_in_use";
        if (inUse) {
          settled.set(code, "in_use");
        }
        const text = describeError(e);
        setFailure({ text, retry: !inUse });
        AccessibilityInfo.announceForAccessibility(text);
      }
    },
    [onSubscribed, settled],
  );

  const showHint = useCallback((text: string) => {
    if (hintTimer.current) {
      clearTimeout(hintTimer.current);
    }
    hintTimer.current = setTimeout(() => setHint(null), HINT_MS);
    setHint(text);
  }, []);
  useEffect(
    () => () => {
      if (hintTimer.current) {
        clearTimeout(hintTimer.current);
      }
    },
    [],
  );

  const onBarcode = useCallback(
    ({ data }: BarcodeScanningResult) => {
      // The camera may report a code once more before it has stopped.
      if (!data || codeRef.current !== null || phaseRef.current !== "live") {
        return;
      }
      const seen = judge(data, settled);
      if (seen !== "take") {
        showHint(
          seen === "added"
            ? t("You already have this code.")
            : seen === "in_use"
              ? t("This code is already in use.")
              : t("This is not an AfterCare code."),
        );
        return;
      }
      const code = data.trim();
      codeRef.current = code;
      setHint(null);
      setTorch(false);
      setPicture(false);
      setPhase("taken");
      void submit(code);
    },
    [settled, showHint, submit],
  );

  // The camera goes off when nothing is scanned for a while.
  useEffect(() => {
    if (phase !== "live") {
      return;
    }
    const timer = setTimeout(turnOff, CAMERA_IDLE_MS);
    return () => clearTimeout(timer);
  }, [phase, view, turnOff]);

  // Leaving the app switches the camera off, and only a tap switches it on again. A short cover (the
  // app switcher, the control centre) only pauses it. A system question (the first scan asks about
  // notifications) does not count as leaving.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background" && phaseRef.current === "live") {
        turnOff();
      } else if (shouldCover(state, systemPromptOpen())) {
        setTorch(false);
        setPicture(false);
      } else if (state === "active" && phaseRef.current === "live") {
        setView((n) => n + 1);
        setPicture(true);
      }
    });
    return () => sub.remove();
  }, [turnOff]);

  const failed = failure !== null;
  const waiting = phase === "taken" && !result && !failed;

  return (
    <View style={styles.screen}>
      {picture ? (
        <CameraView
          key={view}
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={onBarcode}
        />
      ) : null}
      <TopBar title={t("Scan a code")} onClose={onClose} />

      <View style={styles.middle}>
        {phase === "live" || waiting ? (
          <>
            <ScanFrame lit={waiting} shade={picture} />
            <View style={styles.words} accessibilityLiveRegion="polite">
              <Text style={styles.lead}>
                {waiting ? t("Adding the code…") : (hint ?? t("Point at the code on a card or phone."))}
              </Text>
              <Text style={styles.small}>{t("No photo or video is saved.")}</Text>
            </View>
          </>
        ) : result ? (
          <View style={[styles.words, styles.wordsBig]}>
            <View style={styles.badge}>
              <CheckIcon size={36} color={colors.bg} strokeWidth={2.6} />
            </View>
            <Text style={styles.big}>{result}</Text>
            <Text style={styles.small}>{t("If it was a card, you can throw it away.")}</Text>
          </View>
        ) : failure ? (
          <View style={[styles.words, styles.wordsBig]}>
            <Text style={styles.big}>{failure.text}</Text>
          </View>
        ) : phase === "off" ? (
          <View style={styles.words}>
            <Text style={styles.lead}>
              {blocked
                ? t("Camera access is off. Turn it on in Settings, or enter the code.")
                : t("The camera is off.")}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 20 }]}>
        {phase === "taken" ? (
          waiting ? null : (
            <>
              {result ? (
                <GradientButton label={t("Done")} onPress={onClose} style={styles.wide} />
              ) : failure?.retry ? (
                <GradientButton
                  label={t("Try again")}
                  onPress={() => {
                    if (codeRef.current !== null) {
                      void submit(codeRef.current);
                    }
                  }}
                  style={styles.wide}
                />
              ) : null}
              <PillButton label={t("Scan another")} onPress={() => void start()} />
            </>
          )
        ) : (
          <>
            {phase === "live" ? (
              <Pressable
                onPress={() => setTorch((on) => !on)}
                accessibilityRole="switch"
                accessibilityLabel={t("Light")}
                accessibilityState={{ checked: torch }}
                style={({ pressed }) => [styles.torch, torch && styles.torchOn, pressed && styles.pressed]}
              >
                <TorchIcon size={28} color={torch ? colors.bg : colors.text} />
              </Pressable>
            ) : phase === "off" ? (
              blocked ? (
                <GradientButton label={t("Open Settings")} onPress={() => void Linking.openSettings()} style={styles.wide} />
              ) : (
                <GradientButton label={t("Turn on camera")} onPress={() => void start()} style={styles.wide} />
              )
            ) : null}
            <PillButton label={t("Enter code instead")} onPress={onEnter} />
          </>
        )}
      </View>
    </View>
  );
}

interface EnterCodeProps {
  onClose: () => void;
  onScan: () => void;
  onSubscribed: ScanScreenProps["onSubscribed"];
}

function EnterCode({ onClose, onScan, onSubscribed }: EnterCodeProps) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);

  const onConnect = async () => {
    const code = text.trim();
    if (!code || lockRef.current) {
      return;
    }
    // Sauna reader codes are short numbers; anything else (link or card token) goes to the card parser.
    if (/^[\d\s-]{1,12}$/.test(code)) {
      setError(t("Sauna codes are coming soon. For now, paste a connect link or card code."));
      return;
    }
    if (!isAfterCareCode(code)) {
      setError(t("This is not an AfterCare code."));
      return;
    }
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const before = Date.now();
      const card = await subscribeToCard(code);
      onSubscribed(card, new Date(card.scannedAt).getTime() < before - 1000, true);
    } catch (e) {
      setError(describeError(e));
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <TopBar title={t("Enter a code")} onClose={onClose} />
      <ScrollView contentContainerStyle={styles.enter} keyboardShouldPersistTaps="handled">
        <TextInput
          value={text}
          onChangeText={(next) => {
            setText(next);
            setError(null);
          }}
          autoFocus
          placeholder={t("Link or code")}
          placeholderTextColor="rgba(156, 163, 175, 0.75)"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="go"
          onSubmitEditing={() => void onConnect()}
          style={[styles.input, error !== null && styles.inputError]}
          accessibilityLabel={t("Link or code")}
        />
        <Text style={[styles.help, error !== null && styles.helpError]} accessibilityLiveRegion="polite">
          {error ?? t("Paste the link someone shared with you.")}
        </Text>
        <GradientButton
          label={t("Connect")}
          busy={busy}
          disabled={!text.trim()}
          onPress={() => void onConnect()}
          style={styles.wide}
        />
        <PillButton label={t("Scan code instead")} onPress={onScan} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const FRAME = 248;
const SHADE = 1_200;

// Just outside the clear square, so they stay visible against white sheets.
const cornerPos = StyleSheet.create({
  tl: { top: -6, left: -6, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 20 },
  tr: { top: -6, right: -6, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 20 },
  bl: { bottom: -6, left: -6, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 20 },
  br: { bottom: -6, right: -6, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 20 },
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.bg, overflow: "hidden" },
  // A border wide enough to reach past every edge of the screen leaves the frame itself clear.
  shade: {
    position: "absolute",
    top: -SHADE,
    left: -SHADE,
    right: -SHADE,
    bottom: -SHADE,
    borderWidth: SHADE,
    borderRadius: SHADE + 14,
    borderColor: "rgba(10, 10, 16, 0.86)",
  },
  topBar: { zIndex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 14 },
  topSide: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, color: colors.text, fontFamily: fonts.semibold, fontSize: 17, textAlign: "center", textShadowColor: "rgba(0, 0, 0, 0.6)", textShadowRadius: 8 },
  middle: { flex: 1, alignItems: "center", justifyContent: "center", gap: 24, paddingHorizontal: 24 },
  frame: { width: FRAME, height: FRAME },
  beam: {
    position: "absolute",
    top: 0,
    left: 10,
    right: 10,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.teal,
    shadowColor: colors.teal,
    shadowOpacity: 0.9,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
  },
  corner: { position: "absolute", width: 34, height: 34, borderColor: "#ffffff" },
  cornerLit: { borderColor: colors.teal },
  words: { alignItems: "center", gap: 4 },
  wordsBig: { gap: 8 },
  lead: { color: colors.text, fontFamily: fonts.semibold, fontSize: 16, lineHeight: 23, textAlign: "center" },
  big: { ...type.sectionTitle, lineHeight: 31, textAlign: "center" },
  small: { color: colors.textSoft, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, textAlign: "center" },
  badge: {
    width: 68,
    height: 68,
    borderRadius: 34,
    marginBottom: 6,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.teal,
  },
  // Always as high as its two buttons, so the frame does not move from step to step.
  bottom: { zIndex: 1, minHeight: 170, alignItems: "center", justifyContent: "flex-end", gap: 16, paddingHorizontal: 24 },
  wide: { alignSelf: "stretch" },
  torch: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(244, 244, 246, 0.14)",
  },
  torchOn: { backgroundColor: "#ffffff" },
  pill: {
    minHeight: 50,
    borderRadius: 25,
    paddingVertical: 12,
    paddingHorizontal: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(244, 244, 246, 0.14)",
  },
  pillText: { color: colors.text, fontFamily: fonts.semibold, fontSize: 16 },
  pressed: { opacity: 0.6 },
  enter: { alignItems: "center", gap: 16, paddingTop: 28, paddingHorizontal: 24, paddingBottom: 24 },
  input: {
    alignSelf: "stretch",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.button,
    paddingVertical: 18,
    paddingHorizontal: 16,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 17,
  },
  inputError: { borderColor: colors.dangerBorder },
  help: { color: colors.textMuted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, textAlign: "center" },
  helpError: { color: colors.danger },
});
