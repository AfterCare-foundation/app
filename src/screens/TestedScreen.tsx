// "I've been tested recently": the date and the result of the user's latest test for the infection an
// alert is about. It is kept on this phone only and decides whether an alert
// still needs a test (see testRules.ts). Any past date can be entered. The first test on an exposure may be dated before the alert; after that
// one from before the alert arrived is refused (see judgeEntry).

import { useState, type ReactNode } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { rich, t } from "../i18n";
import { GradientButton } from "../components/Buttons";
import { Calendar } from "../components/Calendar";
import { Chip } from "../components/Chip";
import { SubHeader } from "../components/Chrome";
import { Panel } from "../components/Panel";
import { formatDate, stiTitle } from "../components/ExposureCard";
import type { TestRecord } from "../storage/secureStore";
import type { TestResult } from "../testRules";
import { colors, fonts, type } from "../theme";

interface TestedScreenProps {
  sti: string;
  /** Tests already stored for this infection. */
  existing: TestRecord[];
  onBack: () => void;
  onSave: (result: TestResult, testedAt: string) => void;
  /** From the To-do list: take the item off it without a test. */
  onRemove?: () => void;
  /** From the To-do list: the alert's advice, above the form. */
  advice?: ReactNode;
}

export function TestedScreen({ sti, existing, onBack, onSave, onRemove, advice }: TestedScreenProps) {
  const [result, setResult] = useState<TestResult | null>(null);
  const [date, setDate] = useState<number | null>(null);

  const stored = result ? (existing.find((x) => x.result === result) ?? null) : null;
  const canSave = result !== null && date !== null;

  const name = stiTitle(sti);

  return (
    <View style={styles.flex}>
      <SubHeader title={t("Your recent test")} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {advice}
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {rich("Did you get tested for {sti}?", { sti: <Text style={styles.strong}>{name}</Text> })}
        </Text>
        <View style={styles.chips}>
          <Chip label={t("Yes, negative")} selected={result === "negative"} onPress={() => setResult("negative")} />
          <Chip label={t("Yes, positive")} selected={result === "positive"} onPress={() => setResult("positive")} />
        </View>
        {stored ? (
          <Text style={styles.hint}>
            {t("Saved: {date}. Saving replaces it.", { date: formatDate(stored.testedAt) })}
          </Text>
        ) : null}

        <Text style={[styles.sectionTitle, styles.spaced]}>{t("When was the test?")}</Text>
        <Calendar value={date} onPick={setDate} />

        <GradientButton
          label={t("Save")}
          style={styles.spaced}
          disabled={!canSave}
          onPress={() => {
            if (result !== null && date !== null) {
              Alert.alert(
                t("Is this right?"),
                t(
                  result === "positive"
                    ? "Positive {sti} test on {date}. Check the date: this alert is judged once, when you save, and a later change won't update it."
                    : "Negative {sti} test on {date}. Check the date: this alert is judged once, when you save, and a later change won't update it.",
                  { sti: name, date: formatDate(new Date(date).toISOString()) },
                ),
                [
                  { text: t("Go back"), style: "cancel" },
                  { text: t("Yes, save"), onPress: () => onSave(result, new Date(date).toISOString()) },
                ],
              );
            }
          }}
        />
        <Pressable onPress={onBack} accessibilityRole="button" style={styles.cancel}>
          <Text style={styles.cancelText}>{t("Cancel")}</Text>
        </Pressable>
        {onRemove ? (
          <Pressable
            onPress={() =>
              Alert.alert(t("Remove from list?"), t("You will not get reminders to test for it. Do this only if you do not need a test."), [
                { text: t("Keep it"), style: "cancel" },
                { text: t("Remove"), style: "destructive", onPress: onRemove },
              ])
            }
            accessibilityRole="button"
            style={styles.cancel}
          >
            <Text style={styles.cancelText}>{t("Remove from list")}</Text>
          </Pressable>
        ) : null}

        <Panel style={styles.note}>
          <Text style={styles.noteTitle}>{t("Private by design")}</Text>
          <Text style={styles.noteText}>{t("This stays on this phone. It is never sent to the server.")}</Text>
        </Panel>
        <Panel style={styles.note}>
          <Text style={styles.noteTitle}>{t("Entered by mistake?")}</Text>
          <Text style={styles.noteText}>{t('Settings has "Delete my test results".')}</Text>
        </Panel>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 32, gap: 14 },
  spaced: { marginTop: 14 },
  sectionTitle: { ...type.slideTitle, color: colors.text, marginTop: 4 },
  strong: { fontFamily: fonts.semibold },
  hint: { ...type.cardDesc },
  chips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  cancel: { alignSelf: "center", justifyContent: "center", minHeight: 44, paddingHorizontal: 12 },
  cancelText: { color: colors.textSoft, fontFamily: fonts.regular, fontSize: 15, textDecorationLine: "underline" },
  note: { padding: 20, gap: 2 },
  noteTitle: { ...type.cardTitle },
  noteText: { ...type.cardDesc },
});
