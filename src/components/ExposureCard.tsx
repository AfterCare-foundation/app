// The card from the hero mockup. The body line is the one place this app
// differs from the picture: it shows the decrypted STI type when a scanned
// token opens the payload, otherwise only the server's generic alert.

import { Linking, Pressable, StyleSheet, Text, View } from "react-native";

import type { AlertRecord } from "../storage/secureStore";
import { colors, fonts, type } from "../theme";
import { adviceFor, pepLine } from "../advice";
import { coveredReason, isCovered, type TestCheck } from "../testRules";
import { dayMonth, rich, t } from "../i18n";
import { findSti, stiLabel } from "../sti";
import { openWeb } from "../openWeb";
import { GhostButton, GradientButton } from "./Buttons";
import { Panel } from "./Panel";
import { useShortScreen } from "../useShortScreen";

/** Name for lists and chips: "Gonorrhoea", "HIV". Unknown or generic reads "Unspecified STI". */
export function stiTitle(sti: string): string {
  return findSti(sti) ? stiLabel(sti) : t("Unspecified STI");
}

/** The infection, in bold; underlines are kept for things that can be tapped. */
function Sti({ named }: { named: string | null }) {
  return named ? <Text style={styles.stiName}>{named}</Text> : <>{t("an STI")}</>;
}

/**
 * The alert sentence, as nested text so the infection can stand out. Disease names start
 * with a capital.
 */
export function ReportedText({ sti, urgent = false }: { sti: string; /** The PEP or vaccine line follows: it says to go today. */ urgent?: boolean }) {
  const named = findSti(sti) ? stiLabel(sti) : null;
  return (
    <>
      {rich(urgent ? "Someone you connected with has reported {sti}." : "Someone you connected with has reported {sti}. Get tested when you can.", { sti: <Sti named={named} /> })}
    </>
  );
}

/** The follow-up alert. Everyone gets it, so it says nothing about earlier tests or the contact. */
function RetestText({ sti }: { sti: string }) {
  const named = findSti(sti) ? stiLabel(sti) : null;
  return (
    <>
      {rich(
        "This follows the alert about {sti}. One test soon after contact can miss an infection, so get tested again when you can, even if you already have.",
        { sti: <Sti named={named} /> },
      )}
    </>
  );
}

/** "3 Oct 2026". */
export function formatDate(iso: string): string {
  return dayMonth(new Date(iso), true);
}

/** Why a test the user took covers this alert (see `coveredReason`). The contact day is never said. */
function TestedText({ sti, alert, check }: { sti: string; alert: AlertRecord; check: TestCheck }) {
  const named = findSti(sti) ? stiLabel(sti) : null;
  const reason = coveredReason(check, alert.receivedAt);
  const reminds = !alert.retestOf && (adviceFor(sti)?.retestDays?.length ?? 0) > 0;
  return (
    <>
      {rich(
        reason === "positive"
          ? "Someone you connected with has reported {sti}. You tested positive for it on {date}, after this contact, so {action}."
          : reason === "reliable"
            ? "Someone you connected with has reported {sti}. You tested negative for it on {date}. That was long enough after the contact for a reliable result, so {action}."
            : reminds
              ? "Someone you connected with has reported {sti}. You tested negative for it on {date}. If the contact was very recent, a test can miss an infection. The app will remind you if you need a second one."
              : "Someone you connected with has reported {sti}. You tested negative for it on {date}. If the contact was very recent, a test can miss an infection. Ask the clinic if you need a second one.",
        {
          sti: <Sti named={named} />,
          date: formatDate(check.testedAt),
          action: <Text style={styles.stiName}>{t("no further action is needed from you")}</Text>,
        },
      )}
    </>
  );
}

/** For an alert about a contact made before the user reported the same infection themselves. */
function NoActionText({ sti }: { sti: string }) {
  const named = findSti(sti) ? stiLabel(sti) : null;
  return (
    <>
      {rich("Someone you connected with has reported {sti}. The contact was before you reported it yourself, so this alert tells you nothing new and {action}.", {
        sti: <Sti named={named} />,
        action: <Text style={styles.stiName}>{t("no further action is needed from you")}</Text>,
      })}
    </>
  );
}

interface ExposureCardProps {
  alert: AlertRecord;
  /** The main button: mark the alert as seen. */
  onDone: () => void;
  /** The latest the contact can have been, for the prevention line only; null when unknown or too long ago. */
  contactAt?: string | null;
  /** "I've been tested recently": opens the test date form, once per alert. Omitted where it makes no sense. */
  onTested?: () => void;
}

export function ExposureCard({ alert, onDone, contactAt = null, onTested }: ExposureCardProps) {
  const tested = alert.testCheck;
  const okay = alert.noAction || isCovered(tested);
  const recent = !alert.noAction && tested !== undefined && isCovered(tested) && coveredReason(tested, alert.receivedAt) === "recent";
  // Worked out when the alert is shown, so the deadline reflects the time that has passed.
  const pep = alert.sti && !okay ? pepLine(alert.sti, contactAt) : null;
  // The line breaks in these texts were made for a centred card; here the words run on.
  const headline = (recent ? t("No action for now") : okay ? t("No action needed") : alert.retestOf ? t("Time to get\ntested again") : t("You may have been\nexposed to an STI")).replace("\n", " ");
  const short = useShortScreen();
  return (
    <View style={styles.card}>
      <Text style={[styles.headline, short && styles.headlineShort]} accessibilityRole="header">
        {headline}
      </Text>
      <Text style={styles.body}>
        {alert.sti ? (
          alert.noAction ? (
            <NoActionText sti={alert.sti} />
          ) : tested && isCovered(tested) ? (
            <TestedText sti={alert.sti} alert={alert} check={tested} />
          ) : alert.retestOf ? (
            <RetestText sti={alert.sti} />
          ) : (
            <ReportedText sti={alert.sti} urgent={pep !== null} />
          )
        ) : (
          alert.alert
        )}
      </Text>
      {pep ? <Text style={styles.prevention}>{pep}</Text> : null}
      {!okay && !alert.retestOf ? (
        <Text style={styles.calm}>
          <Text style={styles.calmLead}>{t("Exposure does not mean infection.")}</Text>
          {alert.sti === "hiv" ? "\n" + t("Most exposures do not lead to HIV, and treatment today works very well.") : ""}
        </Text>
      ) : null}
      <GradientButton label={okay || !alert.sti ? t("Done") : t("Add to To-do list")} onPress={onDone} style={styles.button} />
      {tested && !okay ? (
        <Text style={styles.lastTest}>
          {t("Your test on {date} does not clear this alert. It was before the contact, or too soon after it to be reliable. Get tested when you can.", { date: formatDate(tested.testedAt) })}
        </Text>
      ) : onTested && !tested && !alert.noAction ? (
        <GhostButton label={t("I've been tested recently")} onPress={onTested} style={styles.second} />
      ) : null}
    </View>
  );
}

/**
 * What an open alert said, for someone who has already pressed the main button or "Find a test": shown above
 * the test form reached from the To-do list, so the advice and the helplines can be read again.
 */
export function OpenAdvice({ sti, pep, onFindTest }: { sti: string; pep: string | null; onFindTest: () => void }) {
  return (
    <View style={styles.advice}>
      <Text style={styles.body}>
        <ReportedText sti={sti} urgent={pep !== null} />
      </Text>
      {pep ? <Text style={styles.prevention}>{pep}</Text> : null}
      {sti === "hiv" ? <HelplineBlock /> : null}
      <TestFinderBlock onFindTest={onFindTest} />
    </View>
  );
}

/** Pointer to the test finder, kept apart from the alert because most people already know what to do. */
export function TestFinderBlock({
  onFindTest,
  onDismiss,
}: {
  onFindTest: () => void;
  /** Shown where the block can be hidden. */
  onDismiss?: () => void;
}) {
  return (
    <Panel style={styles.finder}>
      <Text style={styles.finderTitle} accessibilityRole="header">{t("Need a test?")}</Text>
      <Text style={styles.finderText}>
        {t("AfterCare is not a medical service. To find a place to get tested, we recommend using the European Test Finder.")}
      </Text>
      <GhostButton onPanel label={t("Find a test")} onPress={onFindTest} />
      {onDismiss ? (
        <Pressable
          onPress={onDismiss}
          accessibilityRole="button"
          hitSlop={8}
          style={styles.finderDismiss}
        >
          <Text style={styles.finderDismissText}>{t("Dismiss")}</Text>
        </Pressable>
      ) : null}
    </Panel>
  );
}

/**
 * Anonymous phone counselling by the German AIDS-Hilfe, for an HIV alert. The numbers are the
 * Aidshilfe's own: 0180 33 19411 across Germany, 030 19411 for the Berlin AIDS-Hilfe. The phone
 * only opens its dialer; nothing is sent from the app, and no location is read.
 */
export function HelplineBlock() {
  const call = (number: string) => void Linking.openURL(`tel:${number}`);
  return (
    <Panel style={styles.finder}>
      <Text style={styles.finderTitle} accessibilityRole="header">{t("Want to talk to someone?")}</Text>
      <Text style={styles.finderText}>
        {t("The AIDS-Hilfe offers anonymous counselling by phone, and a chat for gay and bisexual men.")}
      </Text>
      <GhostButton onPanel label={t("Germany: 0180 33 19411")} onPress={() => call("01803319411")} />
      <GhostButton onPanel label={t("Berlin: 030 19411")} onPress={() => call("03019411")} />
      <GhostButton onPanel label={t("Gay Health Chat (online)")} onPress={() => void openWeb("https://www.gayhealthchat.de/")} />
      <Text style={styles.helplineHours}>
        {t("Germany: Mon–Fri 9–21, Sat and Sun 12–14. Berlin: daily 16–22. Chat: daily 17–20.")}
      </Text>
    </Panel>
  );
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** "3 Oct, 00:12", with the year only when it is not the current one. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return `${dayMonth(d, d.getFullYear() !== new Date().getFullYear())}, ${formatTime(iso)}`;
}

const styles = StyleSheet.create({
  advice: { gap: 12 },
  card: { gap: 12, paddingHorizontal: 6 },

  headline: { ...type.headline, fontSize: 32, lineHeight: 40 },
  headlineShort: { fontSize: 26, lineHeight: 33 },
  body: { ...type.slideDesc },
  prevention: { ...type.slideDesc, color: colors.text },
  finder: { padding: 20, gap: 8 },
  calm: { ...type.slideDesc },
  lastTest: { ...type.cardDesc, color: colors.textSoft },
  calmLead: { fontFamily: fonts.semibold, color: colors.text },
  stiName: {
    fontFamily: fonts.semibold,
  },
  helplineHours: { ...type.cardDesc, fontSize: 12, textAlign: "center" },
  finderDismiss: {
    alignSelf: "center",
    paddingTop: 6,
  },
  finderDismissText: {
    color: colors.textMuted,
    fontFamily: fonts.semibold,
    fontSize: 14,
  },
  finderTitle: {
    ...type.cardTitle,
  },
  finderText: {
    ...type.cardDesc,
    marginBottom: 8,
  },
  second: { marginHorizontal: -6 },
  button: { alignSelf: "stretch", marginTop: 10, marginHorizontal: -6 },
});
