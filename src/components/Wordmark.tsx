// "AfterCare" in Poppins 600. Plain white: the colour is in the logo next to it.

import { StyleSheet, Text } from "react-native";

import { colors, fonts } from "../theme";

export function Wordmark({ fontSize = 31 }: { fontSize?: number }) {
  return (
    <Text
      accessibilityRole="header"
      // It is part of the logo, so it keeps its size next to it.
      allowFontScaling={false}
      style={[styles.name, { fontSize, lineHeight: fontSize * 1.4, letterSpacing: -0.03 * fontSize }]}
    >
      AfterCare
    </Text>
  );
}

const styles = StyleSheet.create({
  name: { color: colors.text, fontFamily: fonts.semibold },
});
