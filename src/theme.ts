// The "northern lights" look: a violet and teal glow over a night sky.
// Violet leads (buttons, selections). Teal is light: the glow, the end of the button gradient and
// the scanner. The deep blue stays in the background.

export const colors = {
  /** Behind the logo and at the top of every screen. */
  bg: "#0e0b1c",
  /** The lower half of a screen, where it fades into deep blue. */
  bgMiddle: "#17143a",
  bgLow: "#1b1a44",
  bgEnd: "#14122f",
  /** Text fields. */
  surface: "rgba(112, 84, 206, 0.22)",
  border: "rgba(255, 255, 255, 0.1)",
  borderStrong: "rgba(255, 255, 255, 0.18)",
  /** The second button. */
  button: "#42367a",
  /** The second button inside a panel, where the background is lighter. */
  buttonOnPanel: "#5a4a9e",
  /** An option that can be picked, and the picked one. */
  option: "#463a80",
  optionPicked: "#7f4fec",
  /** The bottom bar and other tracks. */
  bar: "#2a2356",
  barActive: "rgba(167, 139, 250, 0.26)",
  /** Words and buttons on the camera picture. */
  onPicture: "rgba(24, 17, 52, 0.86)",
  text: "#f7f7f9",
  textMuted: "#c6c3dc",
  textSoft: "#dcdaea",
  violet: "#7d47e0",
  violetLight: "#a78bfa",
  teal: "#2dd4bf",
  danger: "#ff8f8f",
  dangerTint: "rgba(248, 113, 113, 0.16)",
  dangerBorder: "rgba(248, 113, 113, 0.5)",
} as const;

/** The main action. The words sit on the violet part, where white is easy to read. */
export const actionGradient = {
  colors: ["#7f4fec", "#5a86dc", "#2cc4b2"],
  locations: [0.3, 0.74, 1],
  start: { x: 0, y: 0.3 },
  end: { x: 1, y: 0.7 },
} as const;

/** Tinted glass, blue-green to violet. */
export const panelGradient = {
  colors: ["rgba(56, 132, 160, 0.32)", "rgba(112, 84, 206, 0.3)"],
  start: { x: 0, y: 0.2 },
  end: { x: 0.9, y: 0.8 },
} as const;

/** The light around the main action. */
export const actionGlow = {
  shadowColor: "#845cf0",
  shadowOpacity: 0.55,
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
