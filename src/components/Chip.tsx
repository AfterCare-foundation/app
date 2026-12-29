import { Pressable, StyleSheet, Text } from "react-native";

import { colors, fonts, radius } from "../theme";

/** One of several options, of which one is picked, or with `multiple` any number. */
export function Chip({ label, selected, onPress, multiple = false, disabled = false }: { label: string; selected: boolean; onPress: () => void; multiple?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={multiple ? "checkbox" : "radio"}
      accessibilityState={multiple ? { checked: selected, disabled } : { selected, disabled }}
      style={[styles.chip, selected && styles.selected, disabled && styles.disabled]}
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
  disabled: { opacity: 0.4 },
  selected: { backgroundColor: colors.optionPicked },
  text: { color: colors.text, fontFamily: fonts.regular, fontSize: 14 },
  textSelected: { fontFamily: fonts.semibold },
});
