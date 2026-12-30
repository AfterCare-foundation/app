// A box of grey glass, with a little of the violet light on the right.

import { LinearGradient } from "expo-linear-gradient";
import type { ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";

import { panelGradient, radius } from "../theme";

export function Panel({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return (
    <View style={[styles.panel, style]}>
      <LinearGradient {...panelGradient} style={StyleSheet.absoluteFill} pointerEvents="none" />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: radius.panel,
    overflow: "hidden",
  },
});
