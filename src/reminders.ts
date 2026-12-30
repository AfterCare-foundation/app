// Local retest reminders: notifications the phone schedules for itself. Nothing goes to the
// server. The text is the same generic text a real alert push shows, so a reminder looks like a new
// alert; the infection is named only inside the app.

import * as Notifications from "expo-notifications";

import { t } from "./i18n";
import { retestNotifications } from "./advice";
import { pushSupported } from "./push";
import { listHeldAlerts, type AlertRecord } from "./storage/secureStore";

const body = () => t("You have a new message. Open the app to read it.");

const idFor = (alertId: string, days: number) => `retest-${alertId}-${days}`;

/** Schedules a notification for each retest stage still ahead. Call right after an alert is opened. */
export async function scheduleRetestReminders(alert: AlertRecord, scannedAt: string | null): Promise<void> {
  if (!pushSupported || !alert.sti || !alert.acknowledgedAt) {
    return;
  }
  const items = retestNotifications(alert.sti, scannedAt, alert.acknowledgedAt, alert.retestDelayMs ?? 0);
  for (const item of items) {
    if (item.days <= (alert.retestDismissedDays ?? 0)) {
      continue; // already settled, for example by notifying partners about the same infection
    }
    try {
      await Notifications.scheduleNotificationAsync({
        identifier: idFor(alert.id, item.days),
        content: { title: "AfterCare", body: body() },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(item.at) },
      });
    } catch {
      // Not fatal: the Home card still shows when the app is opened.
    }
  }
}

export async function cancelRetestReminder(alertId: string, days: number): Promise<void> {
  if (!pushSupported) {
    return;
  }
  try {
    await Notifications.cancelScheduledNotificationAsync(idFor(alertId, days));
  } catch {
    // Nothing to cancel.
  }
}

/**
 * An alert that came with a scan is held back on this phone for a while (matching.ts). The server
 * sends no push for it, so the phone schedules its own, with the text of any other alert. Safe to
 * call again: the same alert keeps one notification.
 */
export async function scheduleHeldAlerts(now: number = Date.now()): Promise<void> {
  if (!pushSupported) {
    return;
  }
  for (const held of await listHeldAlerts()) {
    const at = new Date(held.dueAt);
    if (at.getTime() <= now) {
      continue;
    }
    try {
      await Notifications.scheduleNotificationAsync({
        identifier: `held-${held.id}`,
        content: { title: "AfterCare", body: body(), sound: true },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
      });
    } catch {
      // Not fatal: the alert still shows when the app is opened.
    }
  }
}

/** For deleting data and resetting the install. Everything scheduled locally goes: retest reminders and held alerts. */
export async function cancelAllRetestReminders(): Promise<void> {
  if (!pushSupported) {
    return;
  }
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    // Nothing to cancel.
  }
}
