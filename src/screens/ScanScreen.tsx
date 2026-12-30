// Scan a code, or enter it. The enter view exists for people without a camera and for the iOS
// simulator, which has none.
//
// The camera fills the screen and reads a code by itself, anywhere in the picture. People scan each
// other's phones in the bedroom, so it starts only after a tap that says so ("Opens the camera"), the
// screen says that nothing is saved, and it runs only while someone is aiming: it is gone, with its
// picture, at the first code, on the enter view, after a minute, and when the app is left. No picture
// is ever taken.
//
// At home with a stack of cards, "Scan more" keeps the camera on from code to code until "Done". It is
// a tap of its own, so that a phone scanned in the bedroom never leaves the camera running.

import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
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
import { GhostButton, GradientButton } from "../components/Buttons";
import { SubHeader } from "../components/Chrome";
import { CheckIcon, TorchIcon } from "../components/Icons";
import { V3Error } from "../api/client";
import { describeError, subscribeToCard } from "../flows";
import { shouldCover } from "../lockPolicy";
import { CAMERA_IDLE_MS, HINT_MS, isAfterCareCode, judge, type Settled } from "../scanRules";
import type { CardRecord } from "../storage/secureStore";
import { duringSystemPrompt, systemPromptOpen } from "../systemPrompt";
import { actionGradient, colors, fonts, radius, type } from "../theme";

interface ScanScreenProps {
  /** A code from a link that opened the app: added at once, and the camera stays off. */
  code?: string;
  onBack: () => void;
  /** `typed`: the code was entered by hand, not scanned. */
  /** The other way to add a code: let someone scan yours. */
  onShowCode: () => void;
  onSubscribed: (card: CardRecord, alreadyKnown: boolean, typed: boolean) => void;
}

/** `starting` = waiting for the camera permission; `taken` = a code was read and the camera is gone. */
type Phase = "starting" | "live" | "off" | "taken";

/** Fades out at both ends, as on the website. */
const BEAM = ["rgba(139, 92, 246, 0)", "#8b5cf6", colors.teal, "rgba(45, 212, 191, 0)"] as const;

const CORNERS = ["tl", "tr", "bl", "br"] as const;

/**
 * The frame to aim with; a code is read anywhere in the picture. The line is the one from the
 * website's scan step. It is left out when the phone is set to reduce motion.
 */
function ScanFrame() {
  const sweep = useRef(new Animated.Value(0)).current;
  const [still, setStill] = useState(false);
  // Starts with the camera and has no pauses, so the line is there from the first moment.
  useEffect(() => {
    const move = (toValue: number) =>
      Animated.timing(sweep, { toValue, duration: 2200, easing: Easing.inOut(Easing.ease), useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([move(1), move(0)]));
    loop.start();
    void AccessibilityInfo.isReduceMotionEnabled().then(setStill);
    return () => loop.stop();
  }, [sweep]);

  return (
    <View style={styles.frame}>
      {CORNERS.map((c) => (
        <View key={c} style={[styles.corner, cornerPos[c]]} />
      ))}
      <Animated.View
        style={[
          styles.beam,
          {
            opacity: still ? 0 : 1,
            transform: [{ translateY: sweep.interpolate({ inputRange: [0, 1], outputRange: [10, FRAME - 12] }) }],
          },
        ]}
      >
        <LinearGradient colors={BEAM} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.flex} />
      </Animated.View>
    </View>
  );
}

/** Header, something in the middle, buttons at the bottom. Scrolls when the text is set very large. */
function CentredScreen({ title, onBack, buttons, children }: { title: string; onBack: () => void; buttons: ReactNode; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.flex}>
      <SubHeader title={title} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.fill} keyboardShouldPersistTaps="handled">
        <View style={styles.centre}>{children}</View>
        <View style={[styles.buttons, { paddingBottom: insets.bottom + 18 }]}>{buttons}</View>
      </ScrollView>
    </View>
  );
}

export function ScanScreen({ code, onBack, onShowCode, onSubscribed }: ScanScreenProps) {
  const [entering, setEntering] = useState(false);
  // Used once: back from the enter view, the camera starts as usual.
  const codeRef = useRef(code);
  const onEnter = () => {
    codeRef.current = undefined;
    setEntering(true);
  };
  /** Codes added or refused on this visit; kept here so a look at the enter view does not lose them. */
  const settled = useRef(new Map<string, Settled>()).current;
  return entering ? (
    <EnterCode onClose={onBack} onScan={() => setEntering(false)} onSubscribed={onSubscribed} />
  ) : (
    <Scanner code={codeRef.current} settled={settled} onClose={onBack} onEnter={onEnter} onShowCode={onShowCode} onSubscribed={onSubscribed} />
  );
}

interface ScannerProps {
  code?: string;
  settled: Map<string, Settled>;
  onClose: () => void;
  onEnter: () => void;
  onShowCode: () => void;
  onSubscribed: ScanScreenProps["onSubscribed"];
}

function Scanner({ code: linkCode, settled, onClose, onEnter, onShowCode, onSubscribed }: ScannerProps) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [phase, setPhase] = useState<Phase>(linkCode ? "taken" : "starting");
  /** The camera view is on the screen. */
  const [picture, setPicture] = useState(false);
  /** Counts up for every new camera view, which also restarts the idle minute. */
  const [view, setView] = useState(0);
  const [torch, setTorch] = useState(false);
  /** About a code in view that is not taken. */
  const [hint, setHint] = useState<string | null>(null);
  /** After "Scan more": the camera stays on from code to code. */
  const [several, setSeveral] = useState(false);
  /** New codes on this visit. Never shown: the app does not count partners for anyone. */
  const [added, setAdded] = useState(0);
  /** A code is on its way to the server while the camera stays on. */
  const [adding, setAdding] = useState(false);
  /** The code whose "scanned" note is showing. The camera goes on seeing it, which is no news. */
  const [fresh, setFresh] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  /** `retry` = the same code can be sent again without scanning it again. */
  const [failure, setFailure] = useState<{ text: string; retry: boolean } | null>(null);
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const askedRef = useRef(linkCode !== undefined);
  const codeRef = useRef<string | null>(linkCode ?? null);
  const severalRef = useRef(several);
  severalRef.current = several;
  /** The code added last. */
  const lastRef = useRef<string | null>(null);
  const freshRef = useRef<string | null>(null);
  freshRef.current = fresh;
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const blocked = permission?.granted === false && !permission.canAskAgain;

  const goLive = useCallback(() => {
    codeRef.current = null;
    setHint(null);
    setFresh(null);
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
      setResult(null);
      setFailure(null);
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

  /** `code`: it was just added, so it keeps this note for as long as it stays in view. */
  const showHint = useCallback((text: string, code: string | null = null) => {
    if (hintTimer.current) {
      clearTimeout(hintTimer.current);
    }
    hintTimer.current = setTimeout(() => {
      setHint(null);
      setFresh(null);
    }, HINT_MS);
    setHint(text);
    setFresh(code);
  }, []);

  const submit = useCallback(
    async (code: string) => {
      setFailure(null);
      try {
        const before = Date.now();
        const card = await subscribeToCard(code);
        const alreadyKnown = new Date(card.scannedAt).getTime() < before - 1000;
        settled.set(code, "added");
        lastRef.current = code;
        const text = alreadyKnown ? t("You already have this code.") : t("Code scanned");
        if (!alreadyKnown) {
          setAdded((n) => n + 1);
        }
        if (severalRef.current && phaseRef.current !== "taken") {
          codeRef.current = null; // ready for the next one
          showHint(text, alreadyKnown ? null : code);
        } else {
          setResult(text);
        }
        AccessibilityInfo.announceForAccessibility(text);
        onSubscribed(card, alreadyKnown, false);
      } catch (e) {
        const inUse = e instanceof V3Error && e.code === "code_in_use";
        if (inUse) {
          settled.set(code, "in_use");
        }
        const text = describeError(e);
        if (inUse && severalRef.current && phaseRef.current === "live") {
          codeRef.current = null;
          showHint(text);
        } else {
          // Nothing else is scanned until this one is through.
          setTorch(false);
          setPicture(false);
          setPhase("taken");
          setFailure({ text, retry: !inUse });
        }
        AccessibilityInfo.announceForAccessibility(text);
      } finally {
        setAdding(false);
      }
    },
    [onSubscribed, settled, showHint],
  );

  const sentRef = useRef(false);
  useEffect(() => {
    if (linkCode !== undefined && !sentRef.current) {
      sentRef.current = true;
      void submit(linkCode);
    }
  }, [linkCode, submit]);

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
      if (freshRef.current === data.trim()) {
        showHint(t("Code scanned"), freshRef.current);
        return;
      }
      const seen = judge(data, settled);
      if (severalRef.current && data.trim() === lastRef.current) {
        return; // the last card still lies there; the screen asks for the next one already
      }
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
      setFresh(null);
      if (severalRef.current) {
        setAdding(true);
      } else {
        setTorch(false);
        setPicture(false);
        setPhase("taken");
      }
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
  }, [phase, view, added, turnOff]);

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

  const waiting = phase === "taken" && result === null && failure === null;

  /** The camera went off by itself between two codes: say what was scanned. */
  const done = result ?? (several && phase === "off" && added > 0 ? t("Code scanned") : null);
  const many = several && added > 1;

  // Camera done or off: the message in the middle, the buttons in reach of the thumb.
  if (done !== null || failure !== null || phase === "off") {
    return (
      <CentredScreen
        title={t("Scan a code")}
        onBack={onClose}
        buttons={
          <>
            {done !== null ? (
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
            ) : failure ? null : blocked ? (
              <GradientButton label={t("Open Settings")} onPress={() => void Linking.openSettings()} style={styles.wide} />
            ) : (
              <GradientButton label={t("Turn on camera")} onPress={() => void start()} style={styles.wide} />
            )}
            {phase === "off" && done === null ? (
              <GhostButton label={t("Enter code instead")} onPress={onEnter} />
            ) : (
              <GhostButton
                label={t("Scan more")}
                onPress={() => {
                  setSeveral(true);
                  void start();
                }}
              />
            )}
            {done === null ? <GhostButton label={t("Show my code instead")} onPress={onShowCode} /> : null}
          </>
        }
      >
        {done !== null ? (
          <>
            <LinearGradient {...actionGradient} style={styles.badge}>
              <CheckIcon size={42} color="#fff" strokeWidth={2.4} />
            </LinearGradient>
            <Text style={styles.big}>{many ? t("Codes scanned") : done}</Text>
            <Text style={styles.text}>
              {many ? t("You can throw the scanned cards away.") : t("If it was a card, you can throw it away.")}
            </Text>
          </>
        ) : (
          <Text style={styles.text}>
            {failure !== null
              ? failure.text
              : blocked
                ? t("Camera access is off. Turn it on in Settings, or enter the code.")
                : t("The camera is off.")}
          </Text>
        )}
      </CentredScreen>
    );
  }

  return (
    <View style={styles.flex}>
      {picture ? (
        <>
          <CameraView
            key={view}
            style={StyleSheet.absoluteFill}
            facing="back"
            enableTorch={torch}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={onBarcode}
          />
          {/* Only behind the clock and the title; the picture itself is not dimmed. */}
          <LinearGradient
            pointerEvents="none"
            colors={["rgba(10, 10, 16, 0.86)", "rgba(10, 10, 16, 0.66)", "rgba(10, 10, 16, 0)"]}
            locations={[0, 0.6, 1]}
            style={[styles.top, { height: insets.top + 92 }]}
          />
        </>
      ) : null}
      <SubHeader title={t("Scan a code")} onBack={onClose} onPicture={picture} />

      {phase === "starting" ? null : (
        <>
          <View style={styles.middle}>
            <ScanFrame />
            <View style={[styles.words, picture && styles.onPicture]} accessibilityLiveRegion="polite">
              <Text style={styles.lead}>
                {waiting || adding
                  ? t("Adding the code…")
                  : fresh !== null
                    ? `✓ ${t("Code scanned")}`
                    : (hint ?? (several ? t("Point at the next code.") : t("Point at the code on a card or phone.")))}
              </Text>
              <Text style={styles.hint}>{t("No photo or video is saved.")}</Text>
            </View>
          </View>

          <View style={[styles.bottom, { paddingBottom: insets.bottom + 18 }]}>
            {waiting ? null : (
              <>
                {several ? null : (
                  <GhostButton label={t("Show my code instead")} onPress={onShowCode} compact style={styles.onPicture} />
                )}
                {/* One row for the light and what goes with it, so the words above stay clear on a small phone. */}
                <View style={styles.tools}>
                  <Pressable
                      onPress={() => setTorch((on) => !on)}
                      accessibilityRole="switch"
                      accessibilityLabel={t("Light")}
                      accessibilityState={{ checked: torch }}
                      style={({ pressed }) => [styles.torch, styles.onPicture, torch && styles.torchOn, pressed && styles.pressed]}
                    >
                      <TorchIcon size={26} color={torch ? colors.bg : colors.text} />
                    </Pressable>
                  {several ? null : <GhostButton label={t("Enter code instead")} onPress={onEnter} compact style={styles.onPicture} />}
                </View>
                {several ? <GradientButton label={t("Done")} busy={adding} onPress={onClose} style={styles.wide} /> : null}
              </>
            )}
          </View>
        </>
      )}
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
      <CentredScreen
        title={t("Enter a code")}
        onBack={onClose}
        buttons={
          <>
            <GradientButton
              label={t("Connect")}
              busy={busy}
              disabled={!text.trim()}
              onPress={() => void onConnect()}
              style={styles.wide}
            />
            <GhostButton label={t("Scan code instead")} onPress={onScan} />
          </>
        }
      >
        <TextInput
          value={text}
          onChangeText={(next) => {
            setText(next);
            setError(null);
          }}
          autoFocus
          placeholder={t("Link or code")}
          placeholderTextColor={colors.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="go"
          onSubmitEditing={() => void onConnect()}
          style={[styles.input, error !== null && styles.inputError]}
          accessibilityLabel={t("Link or code")}
        />
        <Text style={[styles.hint, error !== null && styles.error]} accessibilityLiveRegion="polite">
          {error ?? t("Paste the link someone shared with you.")}
        </Text>
      </CentredScreen>
    </KeyboardAvoidingView>
  );
}

const FRAME = 260;

const cornerPos = StyleSheet.create({
  tl: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 24 },
  tr: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 24 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 24 },
  br: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 24 },
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  fill: { flexGrow: 1 },
  centre: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: 18, paddingVertical: 14 },
  buttons: { alignItems: "center", gap: 14, paddingHorizontal: 16 },
  wide: { alignSelf: "stretch" },
  badge: { width: 84, height: 84, borderRadius: 42, marginBottom: 14, alignItems: "center", justifyContent: "center" },
  big: { ...type.headline, textAlign: "center" },
  text: { ...type.slideDesc, textAlign: "center" },
  top: { position: "absolute", top: 0, left: 0, right: 0 },
  /** Backing for words and buttons on the camera picture, so they stay readable against white sheets. */
  onPicture: { backgroundColor: colors.onPicture },
  middle: { flex: 1, alignItems: "center", justifyContent: "center", gap: 24, paddingHorizontal: 16 },
  frame: { width: FRAME, height: FRAME },
  beam: {
    position: "absolute",
    top: 0,
    left: 10,
    right: 10,
    height: 2,
    shadowColor: colors.teal,
    shadowOpacity: 0.7,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  corner: { position: "absolute", width: 40, height: 40, borderColor: colors.teal },
  words: { alignItems: "center", gap: 4, borderRadius: radius.panel, paddingVertical: 10, paddingHorizontal: 16 },
  lead: { ...type.cardTitle, textAlign: "center" },
  hint: { color: colors.textSoft, fontFamily: fonts.regular, fontSize: 13.5, lineHeight: 20, textAlign: "center" },
  // Always as high as the torch and one button, so the frame does not move while a code is added.
  bottom: { minHeight: 164, alignItems: "center", justifyContent: "flex-end", gap: 20, paddingHorizontal: 16 },
  tools: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12 },
  torch: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  torchOn: { backgroundColor: colors.text },
  pressed: { opacity: 0.6 },
  input: {
    alignSelf: "stretch",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.panel,
    paddingVertical: 18,
    paddingHorizontal: 16,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 17,
  },
  inputError: { borderColor: colors.dangerBorder },
  error: { color: colors.danger },
});
