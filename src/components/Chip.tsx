import { Pressable, StyleSheet, Text } from "react-native";

import { colors, fonts, radius } from "../theme";

/** One of several options, of which one is picked, or with `multiple` any number. `tile`: large, two in a row. */
export function Chip({ label, selected, onPress, multiple = false, disabled = false, tile = false }: { label: string; selected: boolean; onPress: () => void; multiple?: boolean; disabled?: boolean; tile?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={multiple ? "checkbox" : "radio"}
      accessibilityState={multiple ? { checked: selected, disabled } : { selected, disabled }}
      style={[styles.chip, tile && styles.tile, selected && styles.selected, disabled && styles.disabled]}
    >
      <Text style={[styles.text, tile && styles.tileText, selected && styles.textSelected]}>{label}</Text>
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
  tile: { flexGrow: 1, flexBasis: "45%", minHeight: 56, alignItems: "center", borderRadius: radius.panel, paddingHorizontal: 10 },
  tileText: { fontSize: 16, lineHeight: 22, textAlign: "center" },
  disabled: { opacity: 0.4 },
  selected: { backgroundColor: colors.optionPicked },
  text: { color: colors.text, fontFamily: fonts.regular, fontSize: 14 },
  textSelected: { fontFamily: fonts.semibold },
});
