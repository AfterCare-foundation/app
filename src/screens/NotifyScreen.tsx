// Notify partners. Not tied to one card and nobody is picked by hand: the
// infections and the last negative tests decide who is reached (see windows.ts).
// One question per screen: what, then one date per infection, then the check.
// Infections found together are reported together: one confirmation, and one alert
// per contact that names only the infections whose period they fall into.
// Contacts are never counted on screen.

import { useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { dayMonth, rich, t } from "../i18n";
import { GradientButton } from "../components/Buttons";
import { Calendar } from "../components/Calendar";
import { Chip } from "../components/Chip";

import { SubHeader } from "../components/Chrome";
import { HoldToConfirm } from "../components/HoldToConfirm";
import { ReportedText } from "../components/ExposureCard";
import { STI_OPTIONS, chipText, stiLabel } from "../sti";
import { Panel } from "../components/Panel";
import { describeError, notifyContacts, type NotifyOutcome } from "../flows";
import { saveTest, type CardRecord, type TestRecord } from "../storage/secureStore";
import { startOfLocalDay } from "../testRules";
import { colors, fonts, type } from "../theme";
import { notifyFrom, selectTargets, windowBasis, type NotifyCriteria } from "../windows";

/** More than this in one send gets long to check; the rest can go in a second one. */
const MAX_INFECTIONS = 3;

const COMMON = STI_OPTIONS.filter((option) => option.common);
const MORE = STI_OPTIONS.filter((option) => !option.common);

function formatDay(ms: number, withYear = false): string {
  const d = new Date(ms);
  return dayMonth(d, withYear || d.getFullYear() !== new Date().getFullYear());
}

/** Why the period of one infection starts where it does. */
function reasonFor(criteria: NotifyCriteria): string {
  const { basis, capped, window, days } = windowBasis(criteria);
  if (basis === "negative-test") {
    return t("A test can miss an infection from the {window} days before it, so those contacts are included. Your negative test rules out anyone earlier.", { window });
  }
  if (basis === "test-reaches-further") {
    return capped
      ? t("A test can miss an infection from the {window} days before it. Adding those goes further back than we can reach, so we use all {days} days.", { window, days })
      : t("A test can miss an infection from the {window} days before it. Adding those goes past the usual {days} days, so we use the usual period.", { window, days });
  }
  if (basis === "no-window") {
    return t("We don't know how long a test can miss this infection, so your negative test rules nobody out. We go back the usual {days} days.", { days });
  }
  return capped
    ? t("No test date, so we go back as far as we can reach: {days} days.", { days })
    : t("No test date, so we go back the usual {days} days.", { days });
}

interface NotifyScreenProps {
  cards: CardRecord[];
  /** Tests the user recorded: the newest one for the infection is where the contact period starts. */
  tests: TestRecord[];
  /** The infection of a positive result just entered: chosen from the start. */
  initialSti?: string;
  onBack: () => void;
  /** Opens the scanner: a card not scanned yet is a partner who cannot be told. */
  onScan: () => void;
  onSent: (outcome: NotifyOutcome) => void;
}

export function NotifyScreen({ cards, tests, initialSti, onBack, onScan, onSent }: NotifyScreenProps) {
  // Ids from sti.ts. Nothing is sent before one is picked: the infection is always named.
  const [picked, setPicked] = useState<readonly string[]>(
    initialSti !== undefined && STI_OPTIONS.some((option) => option.id === initialSti) ? [initialSti] : [],
  );
  const toggle = (id: string) => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : now.length < MAX_INFECTIONS ? [...now, id] : now));
  const [moreOpen, setMoreOpen] = useState(false);
  // Dates picked here, per infection; null is "I'm not sure". Without one, the stored test is used.
  const [dates, setDates] = useState<Readonly<Record<string, number | null>>>({});
  // The date picked last. People are mostly tested for several infections at once, so it fills in for
  // every infection that has no date of its own.
  const [sharedMs, setSharedMs] = useState<number | null>(null);
  // In the order of the list. `storedMs` is the newest negative test stored for the infection. Contacts count from there, less
  // the infection's waiting time; those from before an earlier positive were already told (marked on their cards), and a positive
  // entered in the To-do tab is the result being reported, so neither is used as a starting point.
  const infections = useMemo(
    () =>
      STI_OPTIONS.filter((option) => picked.includes(option.id)).map(({ id }) => {
        const latest = tests
          .filter((x) => x.sti === id && x.result === "negative")
          .reduce<string | null>((a, x) => (a === null || x.testedAt > a ? x.testedAt : a), null);
        const storedMs = latest === null ? null : startOfLocalDay(new Date(latest).getTime());
        const own = dates[id];
        // Start of the day of the last test; null = not known.
        return { sti: id, name: stiLabel(id), storedMs, lastNegative: own !== undefined ? own : (storedMs ?? sharedMs) };
      }),
    [picked, tests, dates, sharedMs],
  );
  const { targets, more: tooMany } = useMemo(() => selectTargets(cards, infections), [cards, infections]);
  const single = infections.length === 1 ? infections[0]! : null;
  // A date entered or changed here is kept as the last test.
  const changed = infections.filter((x) => x.lastNegative !== null && x.lastNegative !== x.storedMs);
  /** The infection whose calendar is open. */
  const [calendarFor, setCalendarFor] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  /** A phone like the iPhone SE: the question stays on one line. */
  const narrow = useWindowDimensions().width < 390;
  // 0 = what, 1 to n = the date for the nth infection, n + 1 = the last check.
  const [step, setStep] = useState(0);
  const go = (to: number) => {
    setCalendarFor(null);
    setError(null);
    setStep(to);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      if (__DEV__) {
        // Infections, dates and scan times only (no hashes or tokens), to see where the contacts came from.
        for (const x of infections) {
          const hit = targets.filter((target) => target.stis.includes(x.sti));
          console.log(
            `[notify] ${x.sti}, from ${new Date(notifyFrom(x)).toISOString()}, last negative ${x.lastNegative === null ? "unknown" : new Date(x.lastNegative).toISOString()}: scanned at ${hit.map((target) => target.card.scannedAt.slice(0, 16)).join(", ")}`,
          );
        }
      }
      const outcome = await notifyContacts(targets, infections.map((x) => x.sti));
      // A changed date becomes the stored test (a negative, taken before today's result).
      for (const x of changed) {
        await saveTest(x.sti, "negative", new Date(x.lastNegative as number).toISOString());
      }
      onSent(outcome);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const reached = (sti: string) => targets.some((target) => target.stis.includes(sti));

  if (infections.length > 0 && step > infections.length) {
    return (
      <View style={styles.flex}>
        <SubHeader title={t("Notify Partners|title")} onBack={() => go(infections.length)} />
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.sectionTitle}>{t("Send this notification?")}</Text>
          <Panel style={styles.cardBox}>
            {infections.map((x, i) => (
              <View key={x.sti} style={i > 0 && styles.nextInfection}>
                <Text style={styles.cardLabel}>{x.name}</Text>
                <Text style={styles.cardMeta}>
                  {reached(x.sti) ? t("Contacts since {date}", { date: formatDay(notifyFrom(x)) }) : t("No contacts to notify")}
                </Text>
              </View>
            ))}
          </Panel>
          <Panel style={styles.preview}>
            <Text style={styles.previewLabel}>{t("They will see")}</Text>
            <Text style={styles.previewLock}>{t("You have a new message. Open the app to read it.")}</Text>
            {infections.filter((x) => reached(x.sti)).map((x) => (
              <Text key={x.sti} style={styles.previewIn}>
                {rich('Inside the app: "{text}"', { text: <ReportedText sti={x.sti} /> })}
              </Text>
            ))}
            {single === null ? (
              <Text style={styles.previewIn}>{t("Each contact hears only about the infections that concern them.")}</Text>
            ) : null}
          </Panel>
          {tooMany ? (
            <Text style={styles.sectionHint}>
              {t("You have more contacts than one send can reach. The most recent ones come first. Send again afterwards to reach the rest.")}
            </Text>
          ) : null}
          <Pressable
            onPress={onScan}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={`${t("Any cards left to scan?")} ${t("Do that first")}. ${t("Opens the camera")}`}
            style={styles.cancel}
          >
            <Text style={styles.leftover}>
              {t("Any cards left to scan?")} <Text style={styles.leftoverLink}>{t("Do that first")}</Text>
            </Text>
          </Pressable>
          <Text style={styles.warning}>{t("This cannot be undone.")}</Text>
          <HoldToConfirm label={t("Confirm")} busy={busy} onConfirm={() => void send()} />
          <Pressable onPress={() => go(infections.length)} accessibilityRole="button" style={styles.cancel}>
            <Text style={styles.cancelText}>{t("Go back")}</Text>
          </Pressable>
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ScrollView>
      </View>
    );
  }

  const current = infections[step - 1];
  if (current !== undefined) {
    const { sti, name, storedMs, lastNegative } = current;
    const last = step === infections.length;
    // The date was picked for another infection: say so, because this one may have been tested on another day.
    const carried = dates[sti] === undefined && storedMs === null && lastNegative !== null;
    const next = () => {
      // A date entered or changed here is kept as the last test, so make sure it is right.
      if (last && changed.length > 0) {
        Alert.alert(
          changed.length === 1 ? t("Is this date right?") : t("Are these dates right?"),
          changed
            .map((x) => t("Your last negative {sti} test: {date}.", { sti: x.name, date: formatDay(x.lastNegative as number, true) }))
            .join("\n"),
          [
            { text: t("Go back"), style: "cancel" },
            { text: t("Yes, continue"), onPress: () => go(step + 1) },
          ],
        );
        return;
      }
      go(step + 1);
    };
    return (
      <View style={styles.flex}>
        <SubHeader title={single !== null ? t("Notify Partners|title") : name} onBack={() => go(step - 1)} />
        <ScrollView key={sti} contentContainerStyle={[styles.content, styles.fill]}>
          <View style={styles.question}>
          <Text style={[styles.questionTitle, narrow && styles.questionNarrow]}>
            {rich("When were you last {negative}?", { negative: <Text style={styles.underline}>{t("negative")}</Text> })}
          </Text>
          {/* On a small phone the calendar needs the room. */}
          {narrow && calendarFor === sti ? null : (
            <Text style={styles.questionHint}>
              {rich(
                storedMs !== null
                  ? "Your last negative test for {sti}, as saved on this phone. Change it if it is wrong."
                  : carried
                    ? "Your last negative test for {sti}. Same date as before: change it if it was another day."
                    : "Date of your last negative test for {sti}. It helps to work out who to notify.",
                { sti: <Text style={styles.underline}>{name}</Text> },
              )}
            </Text>
          )}
          <View style={styles.tiles}>
            {storedMs === null ? (
              <Chip
                tile
                label={t("I'm not sure")}
                selected={lastNegative === null}
                onPress={() => {
                  setDates((now) => ({ ...now, [sti]: null }));
                  setCalendarFor(null);
                }}
              />
            ) : null}
            <Chip
              tile
              label={lastNegative === null ? t("Pick a date") : formatDay(lastNegative, true)}
              selected={lastNegative !== null}
              onPress={() => setCalendarFor((open) => (open === sti ? null : sti))}
            />
          </View>
          {calendarFor === sti ? (
            <Calendar
              value={lastNegative}
              onPick={(ms) => {
                setSharedMs(ms);
                setDates((now) => ({ ...now, [sti]: ms }));
                setCalendarFor(null);
              }}
            />
          ) : null}
          {calendarFor === sti ? null : (
            <Panel style={styles.cardBox}>
              <Text style={styles.cardLabel}>
                {reached(sti) ? t("Contacts since {date} will be notified", { date: formatDay(notifyFrom(current)) }) : t("No contacts to notify")}
              </Text>
              {reached(sti) ? (
                <>
                  <Text style={styles.cardMeta}>{reasonFor(current)}</Text>
                  <Text style={styles.cardMeta}>
                    {t(
                      sti === "mycoplasma"
                        ? "Sources: international STI guidelines, only approximate here (see Info)."
                        : "Sources: international STI guidelines (see Info).",
                    )}
                  </Text>
                </>
              ) : null}
            </Panel>
          )}
          </View>
        </ScrollView>
        {/* Below the list, so it is always in view. Only the last infection needs somebody to notify: another one
            may still reach contacts. Grey while the calendar is open and no day is picked. */}
        <View style={[styles.footer, { paddingBottom: insets.bottom + 18 }]}>
          <GradientButton label={t("Continue")} disabled={(calendarFor === sti && lastNegative === null) || (last && targets.length === 0)} onPress={next} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      <SubHeader title={t("Notify Partners|title")} onBack={onBack} />
      <ScrollView contentContainerStyle={[styles.content, styles.fill]}>
        <View style={styles.question}>
        <Text style={[styles.questionTitle, narrow && styles.questionNarrow]}>{t("What did you test positive for?")}</Text>
        <Text style={styles.questionHint}>{t("Up to {max} at once. For more, send another notification afterwards.", { max: MAX_INFECTIONS })}</Text>
        <View style={styles.tiles}>
          {/* Always in the same order, so nothing moves under the finger while several are picked. */}
          {[...COMMON, ...MORE.filter((option) => moreOpen || picked.includes(option.id))].map((option) => (
            <Chip
              tile
              key={option.id}
              label={chipText(option)}
              multiple
              selected={picked.includes(option.id)}
              disabled={picked.length >= MAX_INFECTIONS && !picked.includes(option.id)}
              onPress={() => toggle(option.id)}
            />
          ))}
          {/* Last in the list, so "Less" is where the eye ends up after the expanded chips. */}
          <Chip tile label={moreOpen ? t("Less") : t("More…")} selected={false} onPress={() => setMoreOpen(!moreOpen)} />
        </View>

        <Panel style={styles.note}>
          <Text style={styles.noteTitle}>{t("Private by design")}</Text>
          <Text style={styles.noteText}>{t("The infection is encrypted on this phone. The server cannot read it.")}</Text>
        </Panel>
        </View>
      </ScrollView>
      <View style={[styles.footer, { paddingBottom: insets.bottom + 18 }]}>
        <GradientButton label={t("Continue")} disabled={infections.length === 0} onPress={() => go(1)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 32,
    gap: 14,
  },
  fill: { flexGrow: 1, paddingBottom: 14 },
  footer: { paddingHorizontal: 16, paddingTop: 10 },
  // A question and its answers sit in the middle, the button at the bottom, in reach of the thumb.
  question: { flexGrow: 1, justifyContent: "center", gap: 18 },
  questionTitle: { ...type.sectionTitle },
  questionNarrow: { fontSize: 22, lineHeight: 30 },
  questionHint: { ...type.slideDesc, marginTop: -10 },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  cardBox: {
    padding: 20,
    gap: 4,
  },
  cardLabel: {
    ...type.cardTitle,
  },
  cardMeta: {
    ...type.cardDesc,
  },
  nextInfection: { marginTop: 10 },
  sectionTitle: {
    ...type.slideTitle,
    color: colors.text,
    marginTop: 4,
  },
  underline: {
    textDecorationLine: "underline",
  },
  sectionHint: {
    ...type.cardDesc,
    marginTop: -6,
  },
  preview: {
    padding: 20,
    gap: 6,
  },
  previewLabel: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 11.5,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  previewLock: {
    color: colors.text,
    fontFamily: fonts.semibold,
    fontSize: 14.5,
  },
  previewIn: {
    color: colors.textSoft,
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 19,
  },
  leftover: {
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 14,
    textAlign: "center",
  },
  leftoverLink: {
    fontFamily: fonts.semibold,
    textDecorationLine: "underline",
  },
  warning: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 13,
    textAlign: "center",
  },
  cancel: {
    alignItems: "center",
    paddingVertical: 6,
  },
  cancelText: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 14,
    textDecorationLine: "underline",
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.regular,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: "center",
  },
  note: { padding: 20, gap: 2 },
  noteTitle: { ...type.cardTitle },
  noteText: { ...type.cardDesc },
});
