import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { t } from "../i18n";
import { ActionTile, GhostButton, GradientButton } from "../components/Buttons";
import { Panel } from "../components/Panel";
import { Header } from "../components/Chrome";
import { ExposureCard, HelplineBlock, TestFinderBlock } from "../components/ExposureCard";
import { BellIcon, QrIcon, ScanIcon } from "../components/Icons";
import type { AlertRecord, CardRecord } from "../storage/secureStore";
import { UNSPECIFIED_STI } from "../sti";
import { isCovered } from "../testRules";
import { colors, fonts, gradients, type } from "../theme";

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
  onAcknowledge,
  onDismiss,
  onTested,
}: HomeScreenProps) {
  const fresh = alerts.filter((a) => a.acknowledgedAt === null);
  const current = fresh[0] ?? null;
  const contactAt = current ? (cards.find((c) => c.etHash === current.etHash)?.scannedAt ?? null) : null;
  // An unknown infection type names no infection, so there is nothing to record a test against.
  const canRecordTest = current !== null && current.sti !== null && current.sti !== UNSPECIFIED_STI && !current.testCheck && !current.retestOf;

  return (
    <ScrollView
      contentContainerStyle={
        current ? [styles.content, styles.contentFill] : styles.content
      }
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
        <View style={styles.alertArea}>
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
              {fresh.length - 1 === 1
                ? t("1 more alert waiting")
                : t("{count} more alerts waiting", { count: fresh.length - 1 })}
            </Text>
          ) : null}
        </View>
      ) : openAlerts ? (
        <Panel tint="blue" style={styles.quiet}>
          <Text style={styles.quietTitle} accessibilityRole="header">{t("You have an open alert")}</Text>
          {openPep ? <Text style={styles.quietBody}>{openPep}</Text> : null}
          <Text style={styles.quietBody}>{t("It stays on your To-do list until you add a test result.")}</Text>
          <GhostButton label={t("See what to do")} onPress={onShowOpen} />
        </Panel>
      ) : (
        <Panel tint="teal" style={styles.quiet}>
          <View style={styles.quietIcon}>
            <BellIcon size={18} color={colors.teal} />
          </View>
          <Text style={styles.quietTitle} accessibilityRole="header">{t("No new alerts")}</Text>
          <Text style={styles.quietBody}>
            {cards.length === 0
              ? t("Add a code when you meet someone. If either of you tests positive later, one tap tells the other, anonymously.")
              : t("You will see it here if someone you connected with reports an STI.")}
          </Text>
        </Panel>
      )}

      {/* With an alert on screen nothing else is offered; the actions come back once it is dismissed. */}
      {current ? null : (
        <>
          {/* Used most: scanning someone's code, then making one. The first says that the camera opens, because it starts at once. */}
          <View style={styles.tiles}>
            <ActionTile
              highlighted
              title={t("Scan a code")}
              subtitle={t("Opens the camera")}
              onPress={onScan}
              icon={<ScanIcon size={20} color="#fff" />}
            />
            <ActionTile
              title={t("Show a code")}
              subtitle={t("No card needed")}
              onPress={onGenerate}
              icon={<QrIcon size={20} color={colors.teal} />}
            />
          </View>

          {/* Used rarely, so it sits apart from the everyday actions. */}
          <Panel tint="blue" style={styles.notifyBlock}>
            <Text style={styles.notifyTitle}>{t("Tested positive?")}</Text>
            <Text style={styles.notifyDesc}>
              {t("Let your partners know. They will not learn who you are.")}
            </Text>
            <GradientButton
              label={t("Notify partners")}
              colors={gradients.primary}
              onPress={onNotify}
            />
          </Panel>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 18,
    paddingBottom: 28,
    gap: 16,
  },
  // With an alert the card sits in the middle of the space under the logo.
  contentFill: {
    flexGrow: 1,
  },
  alertArea: {
    flex: 1,
    justifyContent: "center",
    gap: 28,
    paddingBottom: 48,
  },
  message: {
    backgroundColor: "rgba(45, 212, 191, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(45, 212, 191, 0.25)",
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  messageText: {
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 13.5,
    textAlign: "center",
  },
  warning: {
    backgroundColor: colors.dangerTint,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  warningText: {
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 13.5,
    textAlign: "center",
  },
  moreAlerts: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 12.5,
    textAlign: "center",
  },
  quiet: {
    padding: 20,
    alignItems: "center",
    gap: 8,
  },
  quietIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(45, 212, 191, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(45, 212, 191, 0.4)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  quietTitle: {
    ...type.slideTitle,
    color: colors.text,
  },
  quietBody: {
    ...type.slideDesc,
    color: colors.textSoft,
    textAlign: "center",
  },
  tiles: {
    flexDirection: "row",
    gap: 12,
  },
  sectionHead: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: 2,
  },
  sectionTitle: {
    ...type.sectionTitle,
  },
  sectionCount: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 13,
  },
  notifyBlock: {
    padding: 16,
    gap: 6,
  },
  notifyTitle: {
    ...type.cardTitle,
  },
  notifyDesc: {
    ...type.cardDesc,
    marginBottom: 8,
  },
  list: {
    gap: 8,
  },
  empty: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 13.5,
    paddingHorizontal: 2,
  },
  seenRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  seenText: {
    ...type.cardDesc,
    color: colors.textSoft,
  },
  seenTime: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 12.5,
  },
  footer: {
    paddingTop: 6,
    gap: 2,
  },
  footerLine: {
    color: "rgba(156, 163, 175, 0.6)",
    fontFamily: fonts.regular,
    fontSize: 11,
    textAlign: "center",
  },
});
