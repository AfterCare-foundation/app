// Screen background, header, and the bottom bar.

import { useContext, useId, type ReactNode } from "react";
import { LinearGradient as Fade } from "expo-linear-gradient";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";

import { colors, fonts } from "../theme";
import { t } from "../i18n";
import { BackIcon, ChecklistIcon, GearIcon, HeartFilledIcon, InfoIcon } from "./Icons";
import { Logo } from "./Logo";
import { Wordmark } from "./Wordmark";

/** Where the glow sits: behind the most important thing on the screen. */
export type Glow = "home" | "tab" | "code" | "result" | "form";

/** Height of the glow as a part of the screen, and its strength: weaker where there is more to read. */
const GLOWS: Record<Glow, { y: number; strength: number; logo: boolean }> = {
  home: { y: 0.31, strength: 1, logo: true },
  tab: { y: 0.23, strength: 0.8, logo: true },
  code: { y: 0.29, strength: 1, logo: false },
  result: { y: 0.36, strength: 1, logo: false },
  form: { y: 0.1, strength: 0.62, logo: false },
};

interface LightSpec {
  id: string;
  colour: string;
  /** Opacity in the middle and halfway out; it is gone at the edge. */
  strength: number;
  half: number;
  /** Middle and reach, as parts of the screen's width and height. */
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

const percent = (part: number) => `${part * 100}%`;

/** The night sky behind every screen: violet light from the right, teal from the left, deep blue below. */
export function Screen({ children, glow = "home" }: { children: ReactNode; glow?: Glow }) {
  // The first loading screen is drawn outside the provider, where useSafeAreaInsets would throw.
  const insetTop = useContext(SafeAreaInsetsContext)?.top ?? 0;
  const { height } = useWindowDimensions();
  const { y, strength, logo } = GLOWS[glow];
  // The logo stands on plain dark: its violet half would vanish in the violet light.
  const dark = Math.min(0.3, (insetTop + HEADER_HEIGHT) / Math.max(height, 1));
  // Two screens can be drawn at once (one slides over the other), so their gradients need their own names.
  const own = useId().replace(/[^a-zA-Z0-9]/g, "");
  const lights: LightSpec[] = [
    { id: "water", colour: "#26809e", strength: 0.34, half: 0.17, cx: 0.08, cy: 0.8, rx: 1.07, ry: 0.39 },
    { id: "teal", colour: "#2dc4b6", strength: 0.54 * strength, half: 0.26 * strength, cx: 0.02, cy: y + 0.06, rx: 0.85, ry: 0.3 },
    { id: "violet", colour: "#744ed0", strength: 0.9 * strength, half: 0.42 * strength, cx: 0.98, cy: y, rx: 0.95, ry: 0.36 },
  ];
  return (
    <View style={styles.screen}>
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
        <Defs>
          <LinearGradient id={`sky${own}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0.14" stopColor={colors.bg} />
            <Stop offset="0.48" stopColor={colors.bgMiddle} />
            <Stop offset="0.78" stopColor={colors.bgLow} />
            <Stop offset="1" stopColor={colors.bgEnd} />
          </LinearGradient>
          {lights.map((l) => (
            <RadialGradient key={l.id} id={l.id + own} cx="0.5" cy="0.5" r="0.5" fx="0.5" fy="0.5">
              <Stop offset="0" stopColor={l.colour} stopOpacity={l.strength} />
              <Stop offset="0.5" stopColor={l.colour} stopOpacity={l.half} />
              <Stop offset="1" stopColor={l.colour} stopOpacity={0} />
            </RadialGradient>
          ))}
          <LinearGradient id={`top${own}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset={dark} stopColor={colors.bg} stopOpacity={1} />
            <Stop offset={dark + 0.06} stopColor={colors.bg} stopOpacity={0.72} />
            <Stop offset={dark + 0.18} stopColor={colors.bg} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#sky${own})`} />
        {lights.map((l) => (
          // A box around each light: its gradient fills the box, which makes it an ellipse.
          <Rect key={l.id} x={percent(l.cx - l.rx)} y={percent(l.cy - l.ry)} width={percent(2 * l.rx)} height={percent(2 * l.ry)} fill={`url(#${l.id}${own})`} />
        ))}
        {logo ? <Rect x="0" y="0" width="100%" height="100%" fill={`url(#top${own})`} /> : null}
      </Svg>
      {children}
    </View>
  );
}

const LOGO_SIZE = 45;
/** Space above the logo, the logo, and a little below. */
const HEADER_HEIGHT = 62;

export function Header() {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
      <Logo size={LOGO_SIZE} />
      <Wordmark />
    </View>
  );
}

export function SubHeader({ title, onBack, onPicture = false }: { title: string; onBack: () => void; /** Over the camera picture. */ onPicture?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.subHeader, { paddingTop: insets.top + 10 }]}>
      <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel={t("Back")} hitSlop={8} style={[styles.side, styles.backButton, onPicture && styles.backOnPicture]}>
        <BackIcon size={20} color={colors.text} />
      </Pressable>
      <Text style={styles.subTitle}>{title}</Text>
      <View style={styles.side} />
    </View>
  );
}

export type Tab = "home" | "todo" | "info" | "settings";

const BAR_HEIGHT = 64;

/** Room to leave at the end of a tab's content, so it can be scrolled clear of the floating bar. */
export function useTabBarSpace(): number {
  return BAR_HEIGHT + Math.max(useSafeAreaInsets().bottom - 8, 12) + 20;
}

/** The floating bar. The screen turns dark behind it, so the bar stands out and content fades away under it. */
export function TabBar({ active, onSelect, todoCount = 0 }: { active: Tab; onSelect: (tab: Tab) => void; todoCount?: number }) {
  const insets = useSafeAreaInsets();
  const items: Array<{ key: Tab; label: string; icon: (color: string) => ReactNode }> = [
    { key: "home", label: t("Home"), icon: (c) => <HeartFilledIcon size={22} color={c} /> },
    { key: "todo", label: t("To-do"), icon: (c) => <ChecklistIcon size={22} color={c} /> },
    { key: "info", label: t("Info"), icon: (c) => <InfoIcon size={22} color={c} /> },
    { key: "settings", label: t("Settings"), icon: (c) => <GearIcon size={22} color={c} /> },
  ];
  return (
    <View style={[styles.barArea, { paddingBottom: Math.max(insets.bottom - 8, 12) }]} pointerEvents="box-none">
      <Fade colors={["rgba(14, 11, 28, 0)", "rgba(14, 11, 28, 0.88)", colors.bg]} locations={[0, 0.4, 0.75]} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <View style={styles.tabBar}>
        {items.map((item) => {
        const isActive = item.key === active;
        const color = isActive ? colors.text : colors.textMuted;
        return (
          <Pressable
            key={item.key}
            onPress={() => onSelect(item.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            style={[styles.tabItem, isActive && styles.tabItemActive]}
          >
            <View>
              {item.icon(color)}
              {item.key === "todo" && todoCount > 0 ? (
                <View style={styles.badge} accessibilityLabel={t("{count} open", { count: todoCount })}>
                  <Text style={styles.badgeText}>{todoCount > 9 ? "9+" : todoCount}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.tabLabel, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>{item.label}</Text>
          </Pressable>
        );
      })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 6,
    paddingBottom: 9,
  },
  subHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  side: { width: 44, height: 44 },
  backButton: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 22,
    backgroundColor: "rgba(167, 139, 250, 0.18)",
  },
  backOnPicture: { backgroundColor: colors.onPicture },
  subTitle: {
    color: colors.text,
    fontFamily: fonts.semibold,
    fontSize: 18,
    letterSpacing: -0.3,
  },
  barArea: { position: "absolute", left: 0, right: 0, bottom: 0, paddingTop: 28, paddingHorizontal: 16 },
  tabBar: {
    flexDirection: "row",
    minHeight: BAR_HEIGHT,
    padding: 5,
    borderRadius: 32,
    backgroundColor: colors.bar,
  },
  tabItem: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2, borderRadius: 27 },
  tabItemActive: { backgroundColor: colors.barActive },
  badge: {
    position: "absolute",
    top: -5,
    right: -10,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    backgroundColor: colors.violetLight,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: colors.bg, fontFamily: fonts.semibold, fontSize: 10 },
  tabLabel: {
    fontFamily: fonts.regular,
    fontSize: 10.5,
  },
});
