import { LinearGradient } from "expo-linear-gradient";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from "react-native";

import { actionGlow, actionGradient, colors, fonts, radius } from "../theme";
import { useShortScreen } from "../useShortScreen";

interface GradientButtonProps {
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  busy?: boolean;
  style?: ViewStyle;
  accessibilityLabel?: string;
}

/** The main action of a screen, in the brand gradient with a soft glow. One per screen. */
export function GradientButton({ label, onPress, disabled = false, busy = false, style, accessibilityLabel }: GradientButtonProps) {
  const inactive = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy }}
      style={({ pressed }) => [styles.main, !inactive && actionGlow, pressed && styles.pressed, inactive && styles.disabled, style]}
    >
      <LinearGradient {...actionGradient} style={styles.gradient}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.label}>{label}</Text>}
      </LinearGradient>
    </Pressable>
  );
}

interface GhostButtonProps {
  label: string;
  onPress?: () => void;
  /** Inside a panel: a lighter fill, so it still reads as a button. */
  onPanel?: boolean;
  /** Only as wide as its words. For the camera, where a wide button would cover the picture. */
  compact?: boolean;
  style?: ViewStyle;
}

/** The second action: as wide as the main one, but without its light, so it stays quiet. */
export function GhostButton({ label, onPress, onPanel = false, compact = false, style }: GhostButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.ghost, onPanel && styles.ghostOnPanel, compact && styles.ghostCompact, pressed && styles.pressed, style]}
    >
      <Text style={styles.ghostLabel}>{label}</Text>
    </Pressable>
  );
}

interface ActionRowProps {
  title: string;
  subtitle: string;
  icon: ReactNode;
  onPress: () => void;
  /** The main action, in the brand gradient. */
  highlighted?: boolean;
}

/** A wide home action: icon, title and one line. */
export function ActionRow({ title, subtitle, icon, onPress, highlighted = false }: ActionRowProps) {
  const short = useShortScreen();
  const content = (
    <>
      {icon}
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={[styles.rowSubtitle, highlighted && styles.rowSubtitleOnGradient]}>{subtitle}</Text>
      </View>
    </>
  );
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${subtitle}`}
      style={({ pressed }) => [styles.rowWrap, highlighted && actionGlow, pressed && styles.pressed]}
    >
      {highlighted ? (
        <LinearGradient {...actionGradient} style={[styles.row, short && styles.rowShort]}>
          {content}
        </LinearGradient>
      ) : (
        <View style={[styles.row, styles.rowPlain, short && styles.rowShort]}>{content}</View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  main: { borderRadius: radius.button },
  gradient: {
    borderRadius: radius.button,
    minHeight: 60,
    paddingVertical: 14,
    paddingHorizontal: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { color: "#fff", fontFamily: fonts.semibold, fontSize: 17, textAlign: "center" },
  pressed: { opacity: 0.86, transform: [{ scale: 0.98 }] },
  disabled: { opacity: 0.5 },
  ghost: {
    alignSelf: "stretch",
    minHeight: 56,
    borderRadius: radius.button,
    backgroundColor: colors.button,
    paddingVertical: 11,
    paddingHorizontal: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  ghostOnPanel: { minHeight: 50, borderRadius: radius.buttonSmall, backgroundColor: colors.buttonOnPanel },
  ghostCompact: { alignSelf: "center", minHeight: 48, borderRadius: radius.buttonSmall },
  ghostLabel: { color: colors.text, fontFamily: fonts.semibold, fontSize: 15, textAlign: "center" },
  rowWrap: { borderRadius: radius.panel },
  row: {
    minHeight: 80,
    borderRadius: radius.panel,
    paddingVertical: 14,
    paddingHorizontal: 22,
    flexDirection: "row",
    alignItems: "center",
    gap: 18,
  },
  rowShort: { minHeight: 64, paddingVertical: 9 },
  rowPlain: { backgroundColor: colors.button },
  rowText: { flex: 1 },
  rowTitle: { color: "#fff", fontFamily: fonts.semibold, fontSize: 18, lineHeight: 25, letterSpacing: -0.3 },
  rowSubtitle: { color: colors.textMuted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 19 },
  rowSubtitleOnGradient: { color: "#fff" },
});
