// A month to pick a past day from, in the app's own look, the same on iPhone and Android. People
// remember a test as "a Tuesday three weeks ago", so weekdays are shown. One tap picks the day.
// Days after today cannot be picked. A tap on the month's name shows the months of the year, for
// dates further back.

import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { addMonths, monthIndex, monthOf, weeksOf, type Month } from "../calendar";
import { dayMonth, longMonths, shortMonths, t, weekdays } from "../i18n";
import { startOfLocalDay } from "../testRules";
import { colors, fonts } from "../theme";
import { ChevronIcon } from "./Icons";
import { Panel } from "./Panel";

const YEARS_BACK = 10;

function Arrow({ next, label, disabled, onPress }: { next?: boolean; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.arrow, next && styles.turned, pressed && styles.pressed, disabled && styles.off]}
    >
      <ChevronIcon size={18} color={colors.text} />
    </Pressable>
  );
}

/** `value` and `onPick`: the start of a local day in ms; null = none picked yet. */
export function Calendar({ value, onPick }: { value: number | null; onPick: (ms: number) => void }) {
  const today = startOfLocalDay(Date.now());
  const last = monthOf(today);
  const first: Month = { y: last.y - YEARS_BACK, m: 0 };
  const [shown, setShown] = useState<Month>(monthOf(value ?? today));
  const [months, setMonths] = useState(false);
  const step = months ? 12 : 1;
  const inRange = (month: Month) => monthIndex(month) >= monthIndex(first) && monthIndex(month) <= monthIndex(last);
  const turn = (by: number) => {
    const to = addMonths(shown, by);
    setShown(monthIndex(to) > monthIndex(last) ? last : monthIndex(to) < monthIndex(first) ? first : to);
  };
  const title = `${longMonths()[shown.m]} ${shown.y}`;

  return (
    <Panel style={styles.panel}>
      <View style={styles.head}>
        <Arrow
          label={months ? t("Previous year") : t("Previous month")}
          disabled={months ? shown.y <= first.y : !inRange(addMonths(shown, -1))}
          onPress={() => turn(-step)}
        />
        <Pressable
          onPress={() => setMonths(!months)}
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint={months ? t("Shows the days") : t("Shows all months")}
          accessibilityState={{ expanded: months }}
          style={({ pressed }) => [styles.title, pressed && styles.pressed]}
        >
          <Text style={styles.titleText}>{months ? shown.y : title}</Text>
          <View style={[styles.chevron, months && styles.chevronOpen]}>
            <ChevronIcon size={13} color={colors.violetLight} />
          </View>
        </Pressable>
        <Arrow
          next
          label={months ? t("Next year") : t("Next month")}
          disabled={months ? shown.y >= last.y : !inRange(addMonths(shown, 1))}
          onPress={() => turn(step)}
        />
      </View>

      {months ? (
        <View style={styles.months}>
          {shortMonths().map((name, m) => {
            const month = { y: shown.y, m };
            const picked = value !== null && monthIndex(monthOf(value)) === monthIndex(month);
            return (
              <Pressable
                key={name}
                disabled={!inRange(month)}
                onPress={() => {
                  setShown(month);
                  setMonths(false);
                }}
                accessibilityRole="button"
                accessibilityLabel={`${longMonths()[m]} ${shown.y}`}
                accessibilityState={{ selected: picked, disabled: !inRange(month) }}
                style={({ pressed }) => [styles.month, picked && styles.picked, pressed && styles.pressed]}
              >
                <Text style={[styles.dayText, picked && styles.pickedText, !inRange(month) && styles.off]}>{name}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <View>
          <View style={styles.week} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            {weekdays().map((name) => (
              <Text key={name} style={styles.weekday}>
                {name.slice(0, 2)}
              </Text>
            ))}
          </View>
          {weeksOf(shown).map((week, w) => (
            <View key={w} style={styles.week}>
              {week.map((day, i) => {
                if (day === null) {
                  return <View key={i} style={styles.day} />;
                }
                const ms = new Date(shown.y, shown.m, day).getTime();
                const picked = ms === value;
                const later = ms > today;
                return (
                  <Pressable
                    key={i}
                    disabled={later}
                    onPress={() => onPick(ms)}
                    accessibilityRole="button"
                    accessibilityLabel={`${weekdays()[i]}, ${dayMonth(new Date(ms), true)}${ms === today ? `, ${t("today")}` : ""}`}
                    accessibilityState={{ selected: picked, disabled: later }}
                    style={styles.day}
                  >
                    {({ pressed }) => (
                      <View style={[styles.dot, ms === today && styles.today, picked && styles.picked, pressed && styles.pressed]}>
                        <Text style={[styles.dayText, picked && styles.pickedText, later && styles.off]}>{day}</Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      )}
    </Panel>
  );
}

const DAY_H = 42;

const styles = StyleSheet.create({
  panel: { paddingHorizontal: 12, paddingVertical: 12, gap: 6 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  arrow: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  turned: { transform: [{ rotate: "180deg" }] },
  title: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 42, paddingHorizontal: 12, borderRadius: 21 },
  titleText: { color: colors.text, fontFamily: fonts.semibold, fontSize: 17, lineHeight: 24 },
  chevron: { transform: [{ rotate: "-90deg" }] },
  chevronOpen: { transform: [{ rotate: "90deg" }] },
  week: { flexDirection: "row" },
  weekday: { flex: 1, textAlign: "center", color: colors.textMuted, fontFamily: fonts.regular, fontSize: 12, lineHeight: 22 },
  day: { flex: 1, height: DAY_H, alignItems: "center", justifyContent: "center" },
  dot: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  today: { borderWidth: 1.5, borderColor: colors.violetLight },
  picked: { backgroundColor: colors.optionPicked, borderColor: colors.optionPicked },
  dayText: { color: colors.text, fontFamily: fonts.regular, fontSize: 16, lineHeight: 22 },
  pickedText: { fontFamily: fonts.semibold },
  // As tall as the weekday names and six weeks, so nothing jumps.
  months: { height: 22 + 6 * DAY_H, flexDirection: "row", flexWrap: "wrap", alignContent: "space-evenly" },
  month: { width: "33.33%", height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
  off: { opacity: 0.28 },
});
