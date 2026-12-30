// To-do: what still needs doing after an alert, one row per infection. Tapping a row opens the
// test form; the circle on the right is only the look of a checklist. When a test has been entered
// the row is ticked, then slides away and the rows below move up. Nothing is dated by the contact:
// rows say when the last alert arrived.

import { useEffect, useRef, useState } from "react";
import { Alert, Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { t } from "../i18n";
import { Header, useTabBarSpace } from "../components/Chrome";
import { formatDate, stiTitle } from "../components/ExposureCard";
import { Panel } from "../components/Panel";
import { UNSPECIFIED_STI } from "../sti";
import type { CardRecord, TestRecord } from "../storage/secureStore";
import { openPepLine, isRetest, judged, type TodoGroup } from "../todo";
import { colors, fonts, type } from "../theme";

/** A row just completed: ticked, then removed from where it was. */
export interface Celebration {
  group: TodoGroup;
  index: number;
}

const ROW_GAP = 10;

function Row({
  group,
  last,
  leaving,
  pep,
  onPress,
  onGone,
}: {
  group: TodoGroup;
  last: string | null;
  leaving: boolean;
  /** Prevention can still help for this infection. */
  pep: boolean;
  onPress: () => void;
  onGone: () => void;
}) {
  const arrived = group.alerts.reduce((a, x) => (x.receivedAt > a ? x.receivedAt : a), "");
  const tick = useRef(new Animated.Value(0)).current; // 0 empty circle, 1 ticked
  const slide = useRef(new Animated.Value(1)).current; // 1 in place, 0 slid out and invisible
  const collapse = useRef(new Animated.Value(1)).current; // 1 full height, 0 the gap has closed
  const [height, setHeight] = useState<number | null>(null);
  const gone = useRef(onGone);
  gone.current = onGone;

  useEffect(() => {
    if (!leaving) {
      return;
    }
    // Let the eye find the row first, tick it, hold a moment, slide it out faster and faster, and only
    // then close the gap, so the rows below move up under an empty space and nothing is cut off.
    Animated.sequence([
      Animated.delay(300),
      Animated.timing(tick, { toValue: 1, duration: 260, easing: Easing.out(Easing.back(2)), useNativeDriver: false }),
      Animated.delay(420),
      Animated.timing(slide, { toValue: 0, duration: 320, easing: Easing.in(Easing.cubic), useNativeDriver: false }),
      Animated.timing(collapse, { toValue: 0, duration: 240, easing: Easing.inOut(Easing.cubic), useNativeDriver: false }),
    ]).start(({ finished }) => {
      if (finished) {
        gone.current();
      }
    });
  }, [leaving, tick, slide, collapse]);

  const wrapper =
    leaving && height !== null
      ? {
          height: collapse.interpolate({ inputRange: [0, 1], outputRange: [0, height] }),
          marginBottom: collapse.interpolate({ inputRange: [0, 1], outputRange: [0, ROW_GAP] }),
          overflow: "hidden" as const,
        }
      : { marginBottom: ROW_GAP };
  const inner =
    leaving && height !== null
      ? {
          opacity: slide,
          transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [80, 0] }) }],
        }
      : undefined;

  return (
    <Animated.View style={wrapper} onLayout={(e) => (height === null ? setHeight(e.nativeEvent.layout.height) : undefined)}>
      <Animated.View style={inner}>
        <Pressable
          onPress={onPress}
          disabled={leaving}
          accessibilityRole="button"
          accessibilityLabel={t("{sti}, not tested yet. Alert received {date}", { sti: stiTitle(group.sti), date: formatDate(arrived) })}
        >
          <Panel style={styles.row}>
            <View style={styles.text}>
              <Text style={styles.sti}>{stiTitle(group.sti)}</Text>
              <Text style={styles.status}>{judged(group) ? t("Still needs a test") : isRetest(group) ? t("Retest: not tested yet") : t("Not tested yet")}</Text>
              <Text style={styles.meta}>
                {isRetest(group)
                  ? t("Reminder received {date}", { date: formatDate(arrived) })
                  : t("Last alert received {date}", { date: formatDate(arrived) })}
              </Text>
              {judged(group) ? <Text style={styles.meta}>{t("Your last test was before the contact, or too soon after it to be reliable.")}</Text> : null}
              {pep ? <Text style={styles.urgent}>{t("Preventive treatment may still help. Tap to read.")}</Text> : null}
              {last ? <Text style={styles.meta}>{t("Last test: {date}", { date: formatDate(last) })}</Text> : null}
            </View>
            <Animated.View
              style={[
                styles.box,
                { backgroundColor: tick.interpolate({ inputRange: [0, 1], outputRange: ["rgba(45,212,191,0)", colors.teal] }) },
                { borderColor: tick.interpolate({ inputRange: [0, 1], outputRange: [colors.violetLight, colors.teal] }) },
              ]}
            >
              <Animated.View style={{ opacity: tick, transform: [{ scale: tick.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }] }}>
                <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={colors.bg} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                  <Path d="m5 12.5 4.5 4.5L19 7.5" />
                </Svg>
              </Animated.View>
            </Animated.View>
          </Panel>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

export function TodoScreen({
  groups,
  tests,
  celebrate,
  onCelebrated,
  onTested,
  onRemove,
  cards,
}: {
  cards: CardRecord[];
  groups: TodoGroup[];
  /** The tests stored on this phone: the newest one for an infection is shown on its row. */
  tests: TestRecord[];
  /** A row to tick and remove: it is no longer in `groups`, so it is put back where it was. */
  celebrate: Celebration | null;
  onCelebrated: () => void;
  onTested: (group: TodoGroup) => void;
  onRemove: (group: TodoGroup) => void;
}) {
  const confirmRemove = (group: TodoGroup) => {
    Alert.alert(
      t("Remove from list?"),
      t("You will not get reminders to test for it. Do this only if you do not need a test."),
      [
        { text: t("Keep it"), style: "cancel" },
        { text: t("Remove"), style: "destructive", onPress: () => onRemove(group) },
      ],
    );
  };

  // A row that cannot take a test (unknown type) can only be removed.
  const act = (group: TodoGroup) =>
    group.sti !== UNSPECIFIED_STI ? onTested(group) : confirmRemove(group);

  const lastTest = (sti: string): string | null =>
    tests.filter((x) => x.sti === sti).reduce<string | null>((a, x) => (a === null || x.testedAt > a ? x.testedAt : a), null);

  const shown = [...groups];
  if (celebrate && !shown.some((g) => g.sti === celebrate.group.sti)) {
    shown.splice(Math.min(celebrate.index, shown.length), 0, celebrate.group);
  }

  const space = useTabBarSpace();

  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: space }]}>
      <Header />
      <Text style={styles.title} accessibilityRole="header">{t("To-do")}</Text>
      {shown.length === 0 ? (
        <Panel style={styles.empty}>
          <Text style={styles.emptyText}>{t("Nothing to do. Alerts that need a test will wait here until you add a result.")}</Text>
        </Panel>
      ) : (
        <View>
          {shown.map((group) => (
            <Row
              key={group.sti}
              group={group}
              last={lastTest(group.sti)}
              leaving={celebrate?.group.sti === group.sti}
              pep={openPepLine([group], cards) !== null}
              onPress={() => act(group)}
              onGone={onCelebrated}
            />
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 12 },
  title: { ...type.headline, marginTop: 64, paddingHorizontal: 6 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16, paddingVertical: 18, paddingHorizontal: 20 },
  text: { flex: 1, gap: 2 },
  sti: { ...type.cardTitle, fontSize: 18, lineHeight: 25 },
  status: { ...type.cardDesc, color: colors.text, fontSize: 14, lineHeight: 20 },
  urgent: { color: colors.text, fontFamily: fonts.semibold, fontSize: 13 },
  meta: { ...type.cardDesc },
  box: { width: 30, height: 30, borderRadius: 10, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  empty: { padding: 20 },
  emptyText: { ...type.slideDesc },
});
