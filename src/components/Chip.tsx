import { Pressable, StyleSheet, Text } from "react-native";

import { colors, fonts, radius } from "../theme";

/** One of several options, of which one is picked. */
export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={[styles.chip, selected && styles.selected]}
    >
      <Text style={[styles.text, selected && styles.textSelected]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 44,
    justifyContent: "center",
    borderRadius: radius.chip,
    backgroundColor: colors.option,
    paddingVertical: 8,
    paddingHorizontal: 17,
  },
  selected: { backgroundColor: colors.optionPicked },
  text: { color: colors.text, fontFamily: fonts.regular, fontSize: 14 },
  textSelected: { fontFamily: fonts.semibold },
});
