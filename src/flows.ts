// What the screens call: scan a card, notify contacts, pull the inbox, keep the push token and
// language current, and "Delete my data". The v3 work lives in matching.ts; the old v1 identity
// (DeviceIdentity) is still passed around until Chunk 8 removes it.

import { getLang, t } from "./i18n";
import { ApiError, V2Error, V3Error } from "./api/client";
import {
  eraseAllData,
  pullInbox as pullInboxV3,
  registerDevice,
  retryPendingSends,
  scanCard,
  sendAlerts,
  type NotifyHooks,
  type NotifyOutcome,
  type RetryResult,
} from "./matching";
import { SenderLimitError } from "./senderLimit";
import { ADVICE, retestDueStage } from "./advice";
import {
  CutoverPendingError,
  genericAlert,
  type InboxPull,
  type InboxStatus,
  type PullStats,
} from "./routing";
import { CUTOVER_PENDING, senderLimitText, v2ErrorText, v3ErrorText } from "./errorCopy";
import { contactBeforePositive } from "./alertRules";
import { coverage, isCovered, judgeEntry, testCheck, windowPassed, type TestResult } from "./testRules";
import { requestPushToken } from "./push";
import { cancelRetestReminder } from "./reminders";
import { UNSPECIFIED_STI } from "./sti";
import {
  cardToken,
  listCards,
  saveSent,
  dismissRetest,
  listAlerts,
  listSent,
  listTests,
  closeAlert,
  markAlertNoAction,
  saveAlert,
  saveTest,
  setAlertTestCheck,
  loadOrCreateDevice,
  clearLocalData,
  setWipePending,
  clearWipePending,
  isWipePending,
  updateCard,
  type AlertRecord,
  type CardRecord,
  type DeviceIdentity,
} from "./storage/secureStore";

export { ApiError };

/**
 * Scan or paste, or the code this phone just created -> join the card on v3 and store it (see
 * `scanCard`). First contact is the moment to ask for notification permission, so the real token
 * is requested here; without one the registration keeps the last accepted token or a stub.
 */
export async function subscribeToCard(device: DeviceIdentity, scanned: string): Promise<CardRecord> {
  const token = await requestPushToken(true);
  return scanCard(scanned, { token, platform: device.platform, lang: getLang() });
}

export type { NotifyOutcome } from "./matching";

/** What follows the first alert of a Notify tap reaching the server: the local bookkeeping. */
const notifyHooks: NotifyHooks = {
  async afterFirstDelivery(sti) {
    await saveSent(sti);
    await settleRetests(sti);
    await settleUnreadAlerts(sti);
  },
};

/**
 * One tap of Notify for a whole group of contacts: one campaign, one request per contact, each
 * alert encrypted with that contact's own card key (see `sendAlerts`). Throws `SenderLimitError`
 * when the sender limit is reached, before anything is built or sent. Contacts who have not scanned
 * their card yet get a saved alert that goes out once they have; expired connections are left out.
 */
export async function notifyContacts(
  _device: DeviceIdentity,
  contacts: readonly CardRecord[],
  sti: string,
): Promise<NotifyOutcome> {
  if (contacts.length === 0) {
    throw new Error(t("No contacts to notify."));
  }
  return sendAlerts(contacts, sti, notifyHooks);
}

/**
 * Sends the saved alerts that can go out now: those that could not reach the server earlier (with
 * the bodies they were saved with) and those whose partner has scanned since. Call at launch, when
 * the app comes to the front, after each inbox check and every few minutes while it is open.
 */
export function retryPendingNotifications(): Promise<RetryResult> {
  return retryPendingSends(notifyHooks);
}

/**
 * The user has just told their contacts about an infection, so they tested positive for it: a
 * retest reminder for an earlier alert about the same infection no longer applies. Hides the
 * reminders and cancels the scheduled notifications, for alerts opened or not. Alerts that
 * arrive later are new exposures and get their own. An unknown infection type names no infection, so it
 * settles nothing.
 */
/**
 * Turns every retest that has come due into an ordinary unread alert: it shows on Home exactly
 * like a new alert, with the same text, and joins the To-do list once seen. Nothing marks it
 * as a retest in the UI. The stage is then dismissed on the alert it follows, so each stage
 * fires once. Returns how many alerts were raised. Call when the app opens or comes to the front.
 */
export async function raiseDueRetests(now: number = Date.now()): Promise<number> {
  const alerts = await listAlerts();
  const cards = await listCards();
  const tests = await listTests();
  let raised = 0;
  for (const alert of alerts) {
    if (!alert.sti || alert.retestOf || alert.noAction || alert.closedAt || !alert.acknowledgedAt) {
      continue;
    }
    const scannedAt = cards.find((c) => c.etHash === alert.etHash)?.scannedAt ?? null;
    if (
      alert.testCheck?.kind === "positive" ||
      (alert.testCheck?.kind === "negative" && windowPassed(alert.sti, alert.testCheck.testedAt, scannedAt))
    ) {
      continue; // a positive result, or a negative taken after the window, needs no retest
    }
    const due = retestDueStage(alert.sti, scannedAt, alert.acknowledgedAt, alert.retestDismissedDays ?? 0, now, alert.retestDelayMs ?? 0);
    if (due === null) {
      continue;
    }
    const unread = (await listAlerts()).some((a) => a.sti === alert.sti && !a.acknowledgedAt);
    // A test recorded since (from another alert or Notify) may already cover this exposure.
    const coveredNow = isCovered(coverage(alert.sti, scannedAt, tests));
    if (!unread && !coveredNow) {
      // Dated at the scheduled time, and carrying the original payload: it looks like the alert again.
      await saveAlert(
        { alert: genericAlert(), enc: alert.enc, etHash: alert.etHash, sti: alert.sti, retestOf: alert.id },
        new Date(due.at).toISOString(),
      );
      raised += 1;
    }
    await dismissRetest(alert.id, due.days);
    await cancelRetestReminder(alert.id, due.days);
  }
  return raised;
}

/**
 * An alert nobody has opened yet, for an infection the user has just notified contacts about, came
 * through a card scanned before now: it needs no action any more.
 */
async function settleUnreadAlerts(sti: string): Promise<void> {
  if (sti === UNSPECIFIED_STI) {
    return;
  }
  const sent = await listSent();
  const cards = await listCards();
  for (const alert of await listAlerts()) {
    if (alert.sti !== sti || alert.acknowledgedAt || alert.noAction || alert.retestOf) {
      continue;
    }
    const scannedAt = cards.find((c) => c.etHash === alert.etHash)?.scannedAt ?? null;
    if (contactBeforePositive(alert.sti, scannedAt, sent)) {
      await markAlertNoAction(alert.id);
    }
  }
}

/**
 * "I've been tested recently" on one alert: stores the test and works out, once, what it says about
 * this alert. Other alerts are left as they are. When it covers the contact, the retest stages of
 * the exposure are dismissed and their reminders cancelled; other unread retest alerts for it go.
 */
export async function recordTestForAlert(
  alertId: string,
  sti: string,
  result: TestResult,
  testedAt: string,
): Promise<{ accepted: boolean; covered: boolean; notBefore?: string }> {
  await saveTest(sti, result, testedAt);
  const alerts = await listAlerts();
  const alert = alerts.find((a) => a.id === alertId);
  if (!alert) {
    return { accepted: false, covered: false };
  }
  const scannedAt = (await listCards()).find((c) => c.etHash === alert.etHash)?.scannedAt ?? null;
  // One free try per exposure, on the original alert only: a retest never gets one, and neither
  // does an exposure where something has been judged already.
  const key = alert.retestOf ?? alert.id;
  const firstTry = !alert.retestOf && !alerts.some((a) => (a.retestOf ?? a.id) === key && a.testCheck);
  const check = judgeEntry({ sti, result, testedAt }, alert.receivedAt, scannedAt, firstTry);
  if (check === null) {
    return { accepted: false, covered: false, notBefore: alert.receivedAt }; // too early a date: it stays on the list
  }
  await setAlertTestCheck(alert.id, check);
  if (!isCovered(check)) {
    return { accepted: true, covered: false }; // not covered: stays on the list, the retest reminders go on
  }
  const originalId = alert.retestOf ?? alert.id;
  for (const other of alerts) {
    // An unread retest stays on Home until the user presses OK; it just turns into "No action needed".
    if (other.id !== alert.id && other.retestOf === originalId && !other.acknowledgedAt) {
      await setAlertTestCheck(other.id, check);
    }
  }
  // A positive result, or a negative taken after the window, needs no retest. Any other test that
  // clears the alert leaves them running, and the user is not told. Only one entry can clear an
  // alert, so this shows one yes/no about the contact day at most.
  const concluded = check.kind === "positive" || (check.kind === "negative" && windowPassed(sti, check.testedAt, scannedAt));
  const stages = concluded ? (ADVICE[sti]?.retestDays ?? []) : [];
  if (stages.length > 0) {
    await dismissRetest(originalId, Math.max(...stages));
    for (const days of stages) {
      await cancelRetestReminder(originalId, days);
    }
  }
  return { accepted: true, covered: true };
}

/** The user removes an exposure from the To-do list without a result: no more retests for it. */
export async function closeExposure(alert: AlertRecord): Promise<void> {
  const originalId = alert.retestOf ?? alert.id;
  for (const other of await listAlerts()) {
    if (other.id === originalId || other.retestOf === originalId) {
      await closeAlert(other.id);
    }
  }
  const stages = alert.sti ? (ADVICE[alert.sti]?.retestDays ?? []) : [];
  if (stages.length > 0) {
    await dismissRetest(originalId, Math.max(...stages));
    for (const days of stages) {
      await cancelRetestReminder(originalId, days);
    }
  }
}

async function settleRetests(sti: string): Promise<void> {
  const stages = sti === UNSPECIFIED_STI ? [] : (ADVICE[sti]?.retestDays ?? []);
  if (stages.length === 0) {
    return;
  }
  for (const alert of await listAlerts()) {
    if (alert.sti !== sti) {
      continue;
    }
    if (alert.retestOf) {
      // A retest alert nobody has opened yet is no longer needed, but it stays on Home until the
      // user presses OK; it turns into "No action needed".
      if (!alert.acknowledgedAt) {
        await markAlertNoAction(alert.id);
      }
      continue;
    }
    await dismissRetest(alert.id, Math.max(...stages));
    for (const days of stages) {
      await cancelRetestReminder(alert.id, days);
    }
  }
}

/**
 * The push token the OS hands out right now, without prompting. Without real push (Expo Go,
 * Android, or notifications not allowed yet) it is the stored token, which never changes.
 */
export async function currentPushToken(device: DeviceIdentity): Promise<string> {
  return (await requestPushToken(false)) ?? device.pushToken;
}

/**
 * Keeps the server's copy of this phone's push token and language fresh (`POST /v3/devices`, see
 * `registerDevice` in matching.ts). Run at every launch and on every token refresh. `current` is
 * the token the OS reports now; one that is not a real push token (Expo Go, notifications off) is
 * ignored there. What the server accepted is stored only after it answered 200, so a failure is
 * simply tried again at the next launch. Returns the local identity, which this does not change.
 */
export async function syncPushToken(passed: DeviceIdentity, current: string): Promise<DeviceIdentity> {
  const device = await loadOrCreateDevice(); // the caller's copy may predate the first launch
  if (await hasCards()) {
    await registerDevice({ token: current, platform: device.platform, lang: getLang() });
  }
  return device;
}

/**
 * A phone with no card has nothing the server needs, so it is not registered: a scan registers it
 * first. Right after "Delete my data" this also keeps the same push token from showing up at once
 * under a new device id.
 */
async function hasCards(): Promise<boolean> {
  return (await listCards()).length > 0;
}

/**
 * Tells the server the language of the push text: the same registration with the token it
 * already holds. Failing is harmless: the next launch or language change tries again.
 */
export async function syncLanguage(device: DeviceIdentity): Promise<void> {
  try {
    if (await hasCards()) {
      await registerDevice({ token: null, platform: device.platform, lang: getLang() });
    }
  } catch {
    // retried later
  }
}

export type { InboxPull, InboxStatus, PullStats };

/**
 * Fetches the v3 inboxes, saves what a stored card can open, then confirms it. Pushes only wake
 * the app, so this runs on every app open, on a push, and on a timer when real push is not
 * available. The work and its ordering rules live in `matching.pullInbox`.
 */
export function pullInbox(): Promise<InboxPull> {
  return pullInboxV3();
}

export function describeError(error: unknown): string {
  if (error instanceof SenderLimitError) {
    return senderLimitText(error);
  }
  if (error instanceof V3Error) {
    return v3ErrorText(error, "scan");
  }
  if (error instanceof V2Error) {
    return v2ErrorText(error, "scan");
  }
  if (error instanceof CutoverPendingError) {
    return t(CUTOVER_PENDING);
  }
  if (error instanceof ApiError) {
    if (error.status === 409 && error.detail === "code_in_use") {
      return t("This code is already in use.");
    }
    if (error.status === 409 && error.detail === "campaign_already_used") {
      return t("This notification was already sent.");
    }
    if (error.status === 429 && /campaigns/i.test(error.detail)) {
      return t("You have reached the limit for notifications for now.");
    }
    if (error.status === 429 && /connections/i.test(error.detail)) {
      return t("You have added the most new codes allowed for today.");
    }
    if (error.status === 429) {
      return error.detail;
    }
    if (error.status === 403 && /credential/i.test(error.detail)) {
      return t("The server does not recognise this phone. Delete the app and install it again.");
    }
    if (error.status === 403) {
      return t("Refused. {detail}", { detail: error.detail });
    }
    return error.detail;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return t("Something went wrong");
}

/**
 * "Delete my data": the server first, then this phone (`matching.eraseAllData`). A marker is
 * written before the first request and removed only after the phone is wiped. If the app is
 * killed or the server cannot be reached, the marker stays and `resumePendingWipe` runs the
 * whole erase again at the next launch: every step is safe to repeat. A failure throws and
 * leaves the marker; the caller tells the user the deletion will be finished later.
 */
export async function deleteAllData(): Promise<void> {
  await setWipePending();
  await eraseAllData();
  await clearWipePending();
}

/** At launch: finishes a "Delete my data" that was interrupted. True when it did. Offline, it tries again next time. */
export async function resumePendingWipe(): Promise<boolean> {
  if (!(await isWipePending())) {
    return false;
  }
  try {
    await deleteAllData();
    return true;
  } catch {
    return false;
  }
}
