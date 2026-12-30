import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { t } from "../i18n";
import { ActionRow, GhostButton } from "../components/Buttons";
import { Header, useTabBarSpace } from "../components/Chrome";
import { ExposureCard, HelplineBlock, TestFinderBlock } from "../components/ExposureCard";
import { ChecklistIcon, ScanIcon } from "../components/Icons";
import type { AlertRecord, CardRecord } from "../storage/secureStore";
import { UNSPECIFIED_STI } from "../sti";
import { isCovered } from "../testRules";
import { colors, fonts, type } from "../theme";
import { useShortScreen } from "../useShortScreen";

interface HomeScreenProps {
  cards: CardRecord[];
  alerts: AlertRecord[];
  /** Tests the user recorded; they can make an alert pointless. */
  message: string | null;
  /** Alerts already seen that still need a test: Home must not look as if nothing is waiting. */
  openAlerts: boolean;
  /** Their prevention line, while it can still help. */
  openPep: string | null;
  onShowOpen: () => void;
  /** Notifications are off for AfterCare, so alerts cannot reach this phone. */
  pushBlocked: boolean;
  onOpenSettings: () => void;
  onScan: () => void;
  onGenerate: () => void;
  onNotify: () => void;
  onFindTest: () => void;
  onAcknowledge: (alert: AlertRecord) => void;
  onDismiss: (alert: AlertRecord) => void;
  /** Open the form for the date and result of a test for the alert's infection. */
  onTested: (alert: AlertRecord) => void;
}

export function HomeScreen({
  cards,
  alerts,
  message,
  openAlerts,
  openPep,
  onShowOpen,
  pushBlocked,
  onOpenSettings,
  onScan,
  onGenerate,
  onNotify,
  onFindTest,
  onAcknowledge,
  onDismiss,
  onTested,
}: HomeScreenProps) {
  const space = useTabBarSpace();
  const short = useShortScreen();
  // What is unfolded under the buttons: the two ways to add a code, or where to get help.
  const [open, setOpen] = useState<"code" | "help" | null>(null);
  const toggle = (part: "code" | "help") => setOpen((now) => (now === part ? null : part));
  const fresh = alerts.filter((a) => a.acknowledgedAt === null);
  const current = fresh[0] ?? null;
  const scannedAt = current ? (cards.find((c) => c.etHash === current.etHash)?.scannedAt ?? null) : null;
  const contactAt = current?.contactBy !== undefined ? current.contactBy : scannedAt;
  // Nothing below the message: it sits in the middle, in the light.
  const alone = current !== null && (Boolean(current.noAction) || isCovered(current.testCheck));
  // An unknown infection type names no infection, so there is nothing to record a test against.
  const canRecordTest = current !== null && current.sti !== null && current.sti !== UNSPECIFIED_STI && !current.testCheck && !current.retestOf;

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: space }]}
      keyboardShouldPersistTaps="handled"
    >
      <Header />

      {pushBlocked ? (
        <Pressable onPress={onOpenSettings} accessibilityRole="button" style={styles.warning}>
          <Text style={styles.warningText}>
            {t("Notifications are off. You will not be told if someone reports an exposure. Tap to turn them on.")}
          </Text>
        </Pressable>
      ) : null}

      {message ? (
        <View style={styles.message}>
          <Text style={styles.messageText}>{message}</Text>
        </View>
      ) : null}

      {current ? (
        <View style={[styles.alertArea, alone && styles.alertAlone]}>
          <ExposureCard
            alert={current}
            onDone={() => onDismiss(current)}
            contactAt={contactAt}
            onTested={canRecordTest ? () => onTested(current) : undefined}
          />
          {current.sti === "hiv" && !current.noAction && !isCovered(current.testCheck) ? <HelplineBlock /> : null}
          {current.noAction || isCovered(current.testCheck) ? null : <TestFinderBlock onFindTest={() => onAcknowledge(current)} />}
          {fresh.length > 1 ? (
            <Text style={styles.moreAlerts}>
              {/* No number: it would be about how many partners reported something. */}
              {fresh.length === 2 ? t("Another alert is waiting") : t("More alerts are waiting")}
            </Text>
          ) : null}
        </View>
      ) : openAlerts ? (
        <View style={[styles.quiet, short && styles.quietShort]}>
          <Text style={styles.quietTitle} accessibilityRole="header">{t("You have an open alert")}</Text>
          {openPep ? <Text style={styles.quietBody}>{openPep}</Text> : null}
          <Text style={styles.quietBody}>{t("It stays on your To-do list until you add a test result.")}</Text>
          <GhostButton label={t("See what to do")} onPress={onShowOpen} />
        </View>
      ) : (
        <View style={[styles.quiet, short && styles.quietShort]}>
          <View style={styles.status}>
            <View style={styles.statusDot} />
            <Text style={styles.statusText}>{t("No new alerts")}</Text>
          </View>
          <Text style={[styles.quietTitle, short && styles.quietTitleShort]} accessibilityRole="header">
            {t("What happened?")}
          </Text>
          <Text style={styles.quietBody}>
            {cards.length === 0
              ? t("Add a code when you meet someone. If either of you tests positive later, one tap tells the other, anonymously.")
              : t("You will see it here if someone you connected with reports an STI.")}
          </Text>
        </View>
      )}

      {/* With an alert on screen nothing else is offered; the actions come back once it is dismissed. */}
      {current ? null : (
        <>
          {/* In the user's own words. The ways to do it unfold only when asked for. */}
          <ActionRow
            highlighted
            title={t("I hooked up")}
            subtitle={t("Scan or show a code")}
            onPress={() => toggle("code")}
            icon={<ScanIcon size={26} color="#fff" />}
          />
          {open === "code" ? (
            <View style={styles.choices}>
              {/* The camera starts at once, and the button says so. */}
              <GhostButton label={t("Scan a code")} onPress={onScan} />
              <GhostButton label={t("Show a code")} onPress={onGenerate} />
            </View>
          ) : null}
          <ActionRow
            title={t("I tested positive")}
            subtitle={t("Tell your partners, anonymously")}
            onPress={onNotify}
            icon={<ChecklistIcon size={26} color="#fff" />}
          />
          <Pressable
            onPress={() => toggle("help")}
            accessibilityRole="button"
            accessibilityState={{ expanded: open === "help" }}
            style={styles.helpLink}
          >
            <Text style={styles.helpLinkText}>{t("Clinics, testing and help")}</Text>
          </Pressable>
          {open === "help" ? (
            <>
              <TestFinderBlock onFindTest={onFindTest} />
              <HelplineBlock />
            </>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    // Fills the screen, so the message sits just above the buttons, in the light.
    flexGrow: 1,
    paddingHorizontal: 16,
    gap: 10,
  },
  alertArea: {
    flexGrow: 1,
    justifyContent: "flex-end",
    gap: 14,
  },
  alertAlone: { justifyContent: "center" },
  message: {
    backgroundColor: "rgba(45, 212, 191, 0.16)",
    borderRadius: 16,
    paddingVertical: 11,
    paddingHorizontal: 16,
  },
  messageText: {
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 13.5,
    lineHeight: 20,
  },
  warning: {
    backgroundColor: colors.dangerTint,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: 16,
    paddingVertical: 11,
    paddingHorizontal: 16,
  },
  warningText: {
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 13.5,
    lineHeight: 20,
  },
  moreAlerts: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 13,
    textAlign: "center",
  },
  quiet: {
    flexGrow: 1,
    justifyContent: "flex-end",
    gap: 8,
    paddingTop: 16,
    paddingHorizontal: 6,
    paddingBottom: 16,
  },
  quietTitle: { ...type.headline },
  quietTitleShort: { fontSize: 26, lineHeight: 33 },
  quietShort: { gap: 4, paddingTop: 8, paddingBottom: 8 },
  quietBody: { ...type.slideDesc },
  status: { flexDirection: "row", alignItems: "center", gap: 8 },
  statusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.teal },
  statusText: { color: colors.teal, fontFamily: fonts.semibold, fontSize: 12, letterSpacing: 1.6, textTransform: "uppercase" },
  choices: { gap: 8 },
  helpLink: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  helpLinkText: { color: colors.violetLight, fontFamily: fonts.semibold, fontSize: 14.5, textAlign: "center" },
});
