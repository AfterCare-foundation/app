// The "violet lamp" look, on a calm near-black: one soft violet light.
// Dark neutrals carry everything. Violet is light and selection. Teal is only the scanner and
// "done". One gradient button per screen, ink blue to violet.

export const colors = {
  /** Behind the logo and at the top of every screen. */
  bg: "#0a0a10",
  /** The lower half of a screen, where it turns a lighter grey. */
  bgMiddle: "#0e0d14",
  bgLow: "#111019",
  bgEnd: "#0a0a10",
  /** Text fields. */
  surface: "rgba(255, 255, 255, 0.07)",
  border: "rgba(255, 255, 255, 0.1)",
  borderStrong: "rgba(255, 255, 255, 0.18)",
  /** The second button. */
  button: "#1e1c27",
  /** The second button inside a panel, where the background is lighter. */
  buttonOnPanel: "#2a2736",
  /** An option that can be picked, and the picked one. */
  option: "#1e1c27",
  optionPicked: "#5b4bb0",
  /** The bottom bar and other tracks. */
  bar: "#16151d",
  barActive: "rgba(150, 112, 245, 0.22)",
  /** Words and buttons on the camera picture. */
  onPicture: "rgba(22, 21, 27, 0.86)",
  text: "#f7f7f9",
  textMuted: "#a9a8b2",
  textSoft: "#d5d4dc",
  violet: "#7d47e0",
  violetLight: "#a78bfa",
  teal: "#2dd4bf",
  danger: "#ff8f8f",
  dangerTint: "rgba(248, 113, 113, 0.16)",
  dangerBorder: "rgba(248, 113, 113, 0.5)",
} as const;

/** The main action. White is easy to read across the whole of it. */
export const actionGradient = {
  colors: ["#6a4fd0", "#35418a"],
  start: { x: 0, y: 0.3 },
  end: { x: 1, y: 0.7 },
} as const;

/** Grey glass with a little of the violet light on the right. */
export const panelGradient = {
  colors: ["rgba(255, 255, 255, 0.055)", "rgba(140, 105, 230, 0.08)"],
  start: { x: 0, y: 0.2 },
  end: { x: 0.9, y: 0.8 },
} as const;

/** The light around the main action. */
export const actionGlow = {
  shadowColor: "#845cf0",
  shadowOpacity: 0.2,
  shadowRadius: 16,
  shadowOffset: { width: 0, height: 2 },
} as const;

export const fonts = {
  regular: "Poppins-Regular",
  semibold: "Poppins-SemiBold",
} as const;

export const radius = {
  panel: 24,
  card: 32,
  button: 22,
  buttonSmall: 18,
  chip: 999,
} as const;

/**
 * Type scale.
 *   headline      the one message of a screen
 *   sectionTitle  a heading inside a longer screen
 *   slideTitle    a question or smaller heading
 *   slideDesc     running text
 *   cardTitle     title inside a panel
 *   cardDesc      text inside a panel
 */
export const type = {
  headline: {
    fontFamily: fonts.semibold,
    fontSize: 34,
    lineHeight: 42,
    letterSpacing: -1,
    color: colors.text,
  },
  sectionTitle: {
    fontFamily: fonts.semibold,
    fontSize: 24,
    lineHeight: 32,
    letterSpacing: -0.6,
    color: colors.text,
  },
  slideTitle: {
    fontFamily: fonts.semibold,
    fontSize: 20,
    lineHeight: 28,
    letterSpacing: -0.4,
    color: colors.text,
  },
  slideDesc: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22.5,
    color: colors.textSoft,
  },
  cardTitle: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    lineHeight: 23,
    letterSpacing: -0.2,
    color: colors.text,
  },
  cardDesc: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 19,
    color: colors.textMuted,
  },
} as const;
