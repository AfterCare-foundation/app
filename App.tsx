import { useFonts } from "expo-font";
import { DarkTheme, NavigationContainer, useNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState, Linking, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { resolveChoice, setLang, t, type Choice } from "./src/i18n";
import { apiBaseUrl, health } from "./src/api/client";
import { useAppLock } from "./src/appLock";
import { openWeb } from "./src/openWeb";
import { Screen, TabBar, type Glow, type Tab } from "./src/components/Chrome";
import { formatDate, OpenAdvice, stiTitle } from "./src/components/ExposureCard";
import {
  currentPushToken,
  describeError,
  pullInbox,
  retryPendingNotifications,
  raiseDueRetests,
  closeExposure,
  recordTestForAlert,
  deleteAllData,
  resumePendingWipe,
  syncLanguage,
  syncPushToken,
  type InboxStatus,
  type PullStats,
  type NotifyOutcome,
} from "./src/flows";
import { DELETE_LATER, onItsWayText, sendPendingText } from "./src/errorCopy";
import { cancelAllRetestReminders, scheduleRetestReminders } from "./src/reminders";
import {
  clearDeliveredPushes,
  installNotificationHandler,
  onPushTokenChange,
  onPushWake,
  openNotificationSettings,
  pushIsBlocked,
  pushSupported,
} from "./src/push";
import { TodoScreen, type Celebration } from "./src/screens/TodoScreen";
import { InfoScreen } from "./src/screens/InfoScreen";
import { SettingsScreen } from "./src/screens/SettingsScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { LockScreen, PrivacyCover } from "./src/screens/LockScreen";
import { GenerateScreen } from "./src/screens/GenerateScreen";
import { NotifyScreen } from "./src/screens/NotifyScreen";
import { ScanScreen } from "./src/screens/ScanScreen";
import { TestedScreen } from "./src/screens/TestedScreen";
import {
  acknowledgeAlert,
  clearLocalData,
  resetOldDataOnce,
  listAlerts,
  listCards,
  listSent,
  listTests,
  deleteTests,
  loadLanguageChoice,
  saveLanguageChoice,
  type AlertRecord,
  type CardRecord,
  type SentRecord,
  type TestRecord,
} from "./src/storage/secureStore";
import { codeInLink } from "./src/scanRules";
import { UNSPECIFIED_STI } from "./src/sti";
import { needsNoRetest, type TestResult } from "./src/testRules";
import { openGroups, openPepLine, untested, type TodoGroup } from "./src/todo";
import { colors, fonts } from "./src/theme";

interface CardLink {
  code: string;
  /** Tells two scans of the same card apart. */
  at: number;
}

type Route =
  | { name: "home" }
  /** `link`: a card was scanned with the phone's own camera, which opened the app. */
  | { name: "scan"; link?: CardLink }
  | { name: "generate" }
  | { name: "notify"; sti?: string }
  | { name: "tested"; alerts: AlertRecord[]; from?: Celebration };

installNotificationHandler();

const Stack = createNativeStackNavigator();
/** Where the glow sits on each screen that slides over the tabs. */
const DETAIL_GLOW: Record<Route["name"], Glow> = {
  home: "form",
  scan: "result",
  generate: "code",
  notify: "form",
  tested: "form",
};

const NAV_THEME = { ...DarkTheme, colors: { ...DarkTheme.colors, background: colors.bg, card: colors.bg } };

/** Marks an alert as seen and schedules its retest reminders, counted from the day its card was saved. */
async function openAlert(alert: AlertRecord): Promise<void> {
  const opened = await acknowledgeAlert(alert.id);
  if (!opened || opened.retestOf || opened.noAction) {
    return; // a retest alert has no retest of its own; one that needs no action has none either
  }
  const cards = await listCards();
  const scannedAt = cards.find((c) => c.etHash === opened.etHash)?.scannedAt ?? null;
  if (opened.sti && needsNoRetest(opened.sti, opened.testCheck, scannedAt)) {
    return; // as in raiseDueRetests: any other test may have been too early, so the reminder stays
  }
  await scheduleRetestReminders(opened, scannedAt);
}

const INBOX_POLL_MS = 4000;
// Alerts that could not reach the server are tried again this often while the app is open (agreed with the founders).
const PENDING_RETRY_MS = 5 * 60 * 1000;
const HEALTH_POLL_MS = 15000;

const TEST_FINDER_URL = "https://testfinder.info/";

export default function App() {
  const [fontsLoaded] = useFonts({
    [fonts.regular]: require("./assets/fonts/Poppins-Regular.ttf"),
    [fonts.semibold]: require("./assets/fonts/Poppins-SemiBold.ttf"),
  });

  // False until the one-time reset and any unfinished "Delete my data" are done and the records are loaded.
  const [ready, setReady] = useState(false);
  const [cards, setCards] = useState<CardRecord[]>([]);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [sent, setSent] = useState<SentRecord[]>([]);
  const [tests, setTests] = useState<TestRecord[]>([]);
  // The lock has nothing to protect on a fresh install; null until the first load is done.
  const [dataLoaded, setDataLoaded] = useState(false);
  const [route, setRoute] = useState<Route>({ name: "home" });
  const routeRef = useRef(route);
  routeRef.current = route;
  const lastDetail = useRef<Route>({ name: "home" });
  // Set by the retry effect below; the inbox check calls it after collecting new partners.
  const retryPendingRef = useRef<() => void>(() => undefined);
  const navigation = useNavigationContainerRef<{ Main: undefined; Detail: undefined }>();
  const [tab, setTab] = useState<Tab>("home");
  // The stack follows `route`: a sub-screen is pushed over the tabs, and removed when the route is home again.
  useEffect(() => {
    if (!navigation.isReady()) {
      return;
    }
    const onDetail = navigation.getCurrentRoute()?.name === "Detail";
    if (route.name !== "home" && !onDetail) {
      navigation.navigate("Detail");
    } else if (route.name === "home" && onDetail) {
      navigation.goBack();
    }
  }, [route, navigation]);
  const todoGroups = useMemo(() => openGroups(alerts), [alerts]);
  // A row ticked off in the To-do list, shown where it was while it animates away.
  const [celebrate, setCelebrate] = useState<Celebration | null>(null);
  // The language is read by `t()` while rendering; this state only makes the app render again when it changes.
  const [, setLangTick] = useState(0);
  const chooseLanguage = useCallback((choice: Choice) => {
    setLang(resolveChoice(choice));
    setLangTick((n) => n + 1);
    void saveLanguageChoice(choice);
    if (ready) {
      void syncLanguage();
    }
  }, [ready]);
  const lock = useAppLock(dataLoaded ? cards.length + alerts.length + sent.length + tests.length > 0 : null);
  const [serverOk, setServerOk] = useState<boolean | null>(null);
  const [inboxStatus, setInboxStatus] = useState<InboxStatus | null>(null);
  const [pullStats, setPullStats] = useState<PullStats | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((text: string, ms = 6000) => {
    setMessage(text);
    if (messageTimer.current) {
      clearTimeout(messageTimer.current);
    }
    messageTimer.current = setTimeout(() => setMessage(null), ms);
  }, []);

  const reloadSeq = useRef(0);
  const reload = useCallback(async () => {
    const seq = ++reloadSeq.current;
    const [nextCards, nextAlerts, nextSent, nextTests] = await Promise.all([
      listCards(),
      listAlerts(),
      listSent(),
      listTests(),
    ]);
    if (seq !== reloadSeq.current) {
      return; // a newer reload started meanwhile; its data is fresher
    }
    setCards(nextCards.filter((c) => !c.joinPending)); // a scan still unanswered is not a contact yet
    setAlerts(nextAlerts);
    setSent(nextSent);
    setTests(nextTests);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const savedLanguage = await loadLanguageChoice();
      setLang(resolveChoice(savedLanguage));
      setLangTick((n) => n + 1);
      // Data from builds before v3 cannot be carried over (the server dropped those tables), so
      // it is removed once, silently, before anything else reads it.
      if (await resetOldDataOnce()) {
        void cancelAllRetestReminders();
      }
      // A "Delete my data" that was cut off earlier is finished before anything is shown.
      if (await resumePendingWipe()) {
        void cancelAllRetestReminders();
      }
      if (cancelled) {
        return;
      }
      setReady(true);
      await reload();
      setDataLoaded(true);
      // Tell the server if the OS handed out a new push token since the last launch. The same
      // registration carries the language the push text is written in; a failure is retried at
      // the next launch.
      await syncPushToken(await currentPushToken());
      void syncLanguage();
    })();
    return () => {
      cancelled = true;
    };
  }, [reload, say]);

  // Notifications switched off for AfterCare: checked on open, on coming to the front, and after a scan.
  const [pushBlocked, setPushBlocked] = useState(false);
  const checkPush = useCallback(() => void pushIsBlocked().then(setPushBlocked), []);
  // The scanner starts the camera as it opens, so it must not open by itself after unlocking.
  useEffect(() => {
    if (lock.locked) {
      setRoute((now) => (now.name === "scan" ? { name: "home" } : now));
    }
  }, [lock.locked]);

  // A card scanned with the phone's own camera opens the app with the card's link. The code waits here
  // until the app is in front, its data is loaded and it is unlocked; then it is added like a scan.
  const [link, setLink] = useState<CardLink | null>(null);
  const [inFront, setInFront] = useState(AppState.currentState === "active");
  useEffect(() => {
    const take = (url: string | null) => {
      const code = codeInLink(url);
      if (code !== null) {
        setLink({ code, at: Date.now() });
      }
    };
    void Linking.getInitialURL().then(take);
    const links = Linking.addEventListener("url", ({ url }) => take(url));
    const states = AppState.addEventListener("change", (state) => setInFront(state === "active"));
    return () => {
      links.remove();
      states.remove();
    };
  }, []);
  useEffect(() => {
    if (link !== null && inFront && dataLoaded && !lock.locked) {
      setLink(null);
      setRoute({ name: "scan", link });
    }
  }, [link, inFront, dataLoaded, lock.locked]);

  // No phone code or biometrics: the app cannot lock itself. Warn, but do not block.
  const noPasscode = lock.noPasscode && cards.length + alerts.length + sent.length + tests.length > 0;
  useEffect(() => {
    if (noPasscode) {
      say(t("For your privacy, set a device passcode. Without one, anyone who picks up your phone can open AfterCare."), 10000);
    }
  }, [noPasscode, say]);

  // A retest that has come due becomes an ordinary unread alert. Checked on open and on coming to the front.
  const raiseRetests = useCallback(
    () => void raiseDueRetests().then((raised) => (raised > 0 ? reload() : undefined)),
    [reload],
  );
  useEffect(() => {
    checkPush();
    raiseRetests();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        raiseRetests();
        checkPush();
      }
    });
    return () => sub.remove();
  }, [checkPush, raiseRetests]);

  // The OS replacing the push token: tell the server.
  useEffect(() => {
    if (!ready) {
      return;
    }
    return onPushTokenChange((token) => {
      void syncPushToken(token);
    });
  }, [ready]);

  // Server reachability.
  useEffect(() => {
    let active = true;
    const check = async () => {
      const ok = await health();
      if (active) {
        setServerOk(ok);
      }
    };
    void check();
    const id = setInterval(() => void check(), HEALTH_POLL_MS);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  // The server's mailbox. A push only wakes the app, so the messages are fetched when the app
  // opens or comes to the front and when a push arrives or is tapped. Without real push
  // (Expo Go, Android) a timer keeps asking while the app is open.
  useEffect(() => {
    if (!ready) {
      return;
    }
    let active = true;
    let inFlight = false;
    const poll = async () => {
      if (inFlight || AppState.currentState !== "active") {
        return;
      }
      inFlight = true;
      try {
        const result = await pullInbox();
        if (!active) {
          return;
        }
        setInboxStatus(result.status);
        setPullStats(result.stats);
        if (result.joined !== undefined) {
          await reload(); // a scan whose answer was lost has now gone through
          say(t("Code added."));
        }
        if (result.received.length > 0) {
          await reload();
          void clearDeliveredPushes();
          const first = result.received[0];
          say(
            first?.sti
              ? t("New alert: {sti}.", { sti: stiTitle(first.sti) })
              : t("New alert. No card on this phone could open the details."),
          );
        }
      } finally {
        inFlight = false;
      }
      // The inbox check collects partners who scanned since: their saved alerts can go out now.
      if (active) {
        retryPendingRef.current();
      }
    };
    void poll();
    const id = pushSupported ? null : setInterval(() => void poll(), INBOX_POLL_MS);
    const stopWake = onPushWake(() => void poll());
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void poll();
      }
    });
    return () => {
      active = false;
      if (id) {
        clearInterval(id);
      }
      stopWake();
      sub.remove();
    };
  }, [ready, reload, say]);

  // Alerts saved but not yet sent (busy server, no connection): tried
  // again at launch, when the app comes to the front, after each inbox check and every few minutes
  // while it is open. Agreed with the founders.
  useEffect(() => {
    if (!ready) {
      return;
    }
    let active = true;
    let inFlight = false;
    const retry = async () => {
      if (inFlight || AppState.currentState !== "active") {
        return;
      }
      inFlight = true;
      try {
        const result = await retryPendingNotifications();
        if (active && result.sent + result.left > 0) {
          await reload();
          if (result.pending === 0) {
            say(result.left > 0 ? onItsWayText() : t("Your partners have been notified. Thanks for taking care of them."), 9000);
          }
        }
      } finally {
        inFlight = false;
      }
    };
    retryPendingRef.current = () => void retry();
    void retry();
    const id = setInterval(() => void retry(), PENDING_RETRY_MS);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void retry();
      }
    });
    return () => {
      active = false;
      retryPendingRef.current = () => undefined;
      clearInterval(id);
      sub.remove();
    };
  }, [ready, reload, say]);

  const onSubscribed = useCallback(
    async (card: CardRecord, alreadyKnown: boolean, typed: boolean) => {
      await reload();
      checkPush();
      if (!typed) {
        return; // the scan screen stays, with the result and "Scan more"
      }
      setRoute({ name: "home" });
      say(alreadyKnown ? t("You already have this code.") : t("Code added."));
    },
    [reload, say, checkPush],
  );

  const onSent = useCallback(
    async (outcome: NotifyOutcome) => {
      await reload();
      setRoute({ name: "home" });
      if (__DEV__) {
        // Development log only. Counts are never shown in the UI.
        console.log(
          `[notify] sent ${outcome.sent}, left with the card ${outcome.left}, pending ${outcome.pending}, waiting ${outcome.waiting}, expired ${outcome.expired}`,
        );
      }
      // Someone still to scan: their alert waits with the card. One that could not go out at all comes first.
      say(
        outcome.pending > 0
          ? sendPendingText()
          : outcome.left + outcome.waiting > 0
            ? onItsWayText()
            : outcome.sent === 0
              ? t("Your partners could not be reached. Their connections may have expired.")
              : t("Your partners have been notified. Thanks for taking care of them."),
        9000,
      );
    },
    [reload, say],
  );

  const onAcknowledge = useCallback(
    async (alert: AlertRecord) => {
      await openAlert(alert);
      await reload();
      // European Test Finder (ECDC, run from the Capital Region of Denmark).
      void openWeb(TEST_FINDER_URL);
    },
    [reload],
  );

  const onDismissAlert = useCallback(
    async (alert: AlertRecord) => {
      await openAlert(alert);
      await reload();
    },
    [reload],
  );

  const onSaveTest = useCallback(
    async (alerts: AlertRecord[], result: TestResult, testedAt: string, from?: Celebration) => {
      let accepted = 0;
      let covered = 0;
      let notBefore = "";
      for (const alert of alerts) {
        const outcome = await recordTestForAlert(alert.id, alert.sti as string, result, testedAt);
        accepted += outcome.accepted ? 1 : 0;
        covered += outcome.covered ? 1 : 0;
        if (outcome.notBefore && outcome.notBefore > notBefore) {
          notBefore = outcome.notBefore;
        }
      }
      await reload();
      setRoute({ name: "home" });
      say(t("Test saved."));
      // The tick animation is for a row that leaves the list: every alert on it was covered.
      if (from && covered === alerts.length && alerts.length === from.group.alerts.length) {
        setCelebrate(from);
      }
      if (accepted === 0) {
        const from = notBefore || alerts.reduce((a, x) => (x.receivedAt > a ? x.receivedAt : a), "");
        Alert.alert(
          t("That date is too early"),
          t("A test counts for this alert only if it was taken on or after {date}. An earlier one may have been too soon after the contact to show an infection. The alert stays on your list.", { date: formatDate(from) }),
        );
      }
      // A positive result is the moment to warn the people met since the last test.
      if (result === "positive") {
        Alert.alert(t("Notify your partners?"), t("You can let your partners know. They will not learn who you are."), [
          { text: t("Not now"), style: "cancel" },
          { text: t("Notify partners"), onPress: () => setRoute({ name: "notify", sti: alerts[0]?.sti ?? undefined }) },
        ]);
      }
    },
    [reload, say],
  );

  const onRemoveTodo = useCallback(
    async (group: TodoGroup) => {
      for (const alert of group.alerts) {
        await closeExposure(alert);
      }
      await reload();
    },
    [reload],
  );

  const onDeleteTests = useCallback(async () => {
    await deleteTests();
    await reload();
    say(t("Your test results were deleted."));
  }, [reload, say]);

  const onDeleteData = useCallback(async () => {
    if (!ready) {
      return;
    }
    try {
      await deleteAllData();
    } catch {
      // The marker stays: part of the server data may already be gone, so the deletion is
      // finished at the next launch rather than left half done.
      Alert.alert(t("Could not delete your data yet"), t(DELETE_LATER));
      return;
    }
    void cancelAllRetestReminders();
    // A phone with no cards is not registered (flows.syncPushToken); the next scan registers a
    // fresh device id.
    await reload();
    setTab("home");
    say(t("Your data was deleted."));
  }, [ready, reload, say]);

  const onResetInstall = useCallback(() => {
    Alert.alert(
      "Reset this install?",
      "Removes the device id, cards, and alerts from this phone. The server keeps its rows; this is only for development.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset",
          style: "destructive",
          onPress: async () => {
            // Local only, like deleting the app on Android: the server rows expire after 180 days
            // unseen. The sender log stays, as it does across a reinstall on iOS.
            await clearLocalData();
            void cancelAllRetestReminders();
            await reload();
            say("Fresh install. A new device id is made at the next scan.");
          },
        },
      ],
    );
  }, [reload, say]);

  if (!fontsLoaded || !ready) {
    return (
      <Screen glow="form">
        <View style={styles.center}>
          <Text style={styles.loading}>{fontsLoaded ? t("Preparing your device key…") : ""}</Text>
        </View>
      </Screen>
    );
  }

  // Locked (or still deciding): nothing private is drawn. The inbox keeps being fetched meanwhile.
  if (lock.locked) {
    return (
      <SafeAreaProvider>
        <Screen glow="form">
          <StatusBar style="light" />
          <LockScreen onUnlock={() => void lock.unlock()} />
          {lock.covered ? <PrivacyCover /> : null}
        </Screen>
      </SafeAreaProvider>
    );
  }

  // The screen that slides over the tabs. While it slides away the route is already "home", so it
  // keeps showing the last one instead of the tab underneath.
  if (route.name !== "home") {
    lastDetail.current = route;
  }
  const detail = lastDetail.current;

  let detailBody = null;
  if (detail.name === "scan") {
    detailBody = (
      // A new link starts the screen afresh, also when it is open already.
      <ScanScreen
        key={detail.link?.at ?? "camera"}
        code={detail.link?.code}
        onBack={() => setRoute({ name: "home" })}
        onShowCode={() => setRoute({ name: "generate" })}
        onSubscribed={onSubscribed}
      />
    );
  } else if (detail.name === "generate") {
    detailBody = (
      <GenerateScreen onBack={() => setRoute({ name: "home" })} onGenerated={() => void reload()} />
    );
  } else if (detail.name === "tested") {
    const testedAlerts = detail.alerts;
    const testedSti = testedAlerts[0]?.sti ?? null;
    detailBody = testedSti ? (
      <TestedScreen
        sti={testedSti}
        existing={tests.filter((x) => x.sti === testedSti)}
        advice={
          detail.from ? (
            <OpenAdvice sti={testedSti} pep={openPepLine([detail.from.group], cards)} onFindTest={() => void openWeb(TEST_FINDER_URL)} />
          ) : undefined
        }
        onBack={() => setRoute({ name: "home" })}
        onSave={(result, testedAt) => void onSaveTest(testedAlerts, result, testedAt, detail.from)}
        onRemove={
          detail.from
            ? () => {
                const group = (detail.from as Celebration).group;
                setRoute({ name: "home" });
                void onRemoveTodo(group);
              }
            : undefined
        }
      />
    ) : null;
  } else if (detail.name === "notify") {
    detailBody = (
      <NotifyScreen cards={cards} tests={tests} initialSti={detail.sti} onBack={() => setRoute({ name: "home" })} onScan={() => setRoute({ name: "scan" })} onSent={onSent} />
    );
  }

  let body;
  if (tab === "todo") {
    body = (
      <TodoScreen
        groups={todoGroups}
        cards={cards}
        celebrate={celebrate}
        onCelebrated={() => setCelebrate(null)}
        tests={tests}
        onTested={(group) => setRoute({ name: "tested", alerts: untested(group), from: { group, index: todoGroups.findIndex((g) => g.sti === group.sti) } })}
        onRemove={(group) => void onRemoveTodo(group)}
      />
    );
  } else if (tab === "info") {
    body = <InfoScreen />;
  } else if (tab === "settings") {
    body = (
      <SettingsScreen
        serverOk={serverOk}
        serverUrl={apiBaseUrl()}
        inboxStatus={inboxStatus}
        pullStats={pullStats}
        onDeleteData={onDeleteData}
        hasTests={tests.length > 0}
        onDeleteTests={onDeleteTests}
        onResetInstall={onResetInstall}
        onChooseLanguage={chooseLanguage}
      />
    );
  } else {
    body = (
      <HomeScreen
        cards={cards}
        alerts={alerts}
        onTested={(alert) => setRoute({ name: "tested", alerts: [alert] })}
        message={message}
        openAlerts={todoGroups.length > 0}
        openPep={openPepLine(todoGroups, cards)}
        onShowOpen={() => {
          // One open infection: straight to its advice. More: the list.
          const only = todoGroups.length === 1 ? todoGroups[0] : undefined;
          if (only && only.sti !== UNSPECIFIED_STI) {
            setRoute({ name: "tested", alerts: untested(only), from: { group: only, index: 0 } });
          } else {
            setTab("todo");
          }
        }}
        pushBlocked={pushBlocked}
        onOpenSettings={openNotificationSettings}
        onScan={() => setRoute({ name: "scan" })}
        onNotify={() => setRoute({ name: "notify" })}
        onFindTest={() => void openWeb(TEST_FINDER_URL)}
        onAcknowledge={onAcknowledge}
        onDismiss={onDismissAlert}
      />
    );
  }

  // Tabs change at once, as on iOS. The other screens use the system stack: they slide in from the
  // right and can be swiped back. `route` stays the single source of truth; the stack follows it.
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <NavigationContainer
        ref={navigation}
        theme={NAV_THEME}
        // At launch and after unlocking, a card's link can ask for its screen before the stack exists.
        onReady={() => {
          if (routeRef.current.name === "scan" && navigation.getCurrentRoute()?.name !== "Detail") {
            navigation.navigate("Detail");
          }
        }}
      >
        <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
          <Stack.Screen name="Main">
            {() => (
              <Screen glow={tab === "home" ? "home" : "tab"}>
                <View style={styles.body}>{body}</View>
                <TabBar active={tab} onSelect={setTab} todoCount={todoGroups.length} />
              </Screen>
            )}
          </Stack.Screen>
          <Stack.Screen
            name="Detail"
            listeners={{ beforeRemove: () => setRoute((current) => (current.name === "home" ? current : { name: "home" })) }}
          >
            {() => (
              <Screen glow={DETAIL_GLOW[detail.name]}>
                <View style={styles.body}>{detailBody}</View>
              </Screen>
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
      {lock.covered ? <PrivacyCover /> : null}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  loading: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 14,
  },
});
