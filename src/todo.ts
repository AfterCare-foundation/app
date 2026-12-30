// The To-do list: one item per exposure that still needs the user to act. Plain TypeScript so the
// tests can run it.
//
// An alert and the retests raised after it are one exposure (a retest alert points back with
// `retestOf`). The exposure is open while its newest alert has been seen and nothing closed it:
//   - the contact needs no action (`noAction`);
//   - a recorded test covers it (`testCheck`, judged once, see testRules.ts);
//   - the user removed it (`closedAt`).
// A test that covers the exposure takes it off the list. One that does not (taken too early) leaves it
// there with its date, and it takes no further test until a retest alert arrives (see judgeEntry for the one free try per exposure). An alert not yet seen stays on Home as the card; it joins the list once the user has seen it.

import { pepLine } from "./advice";
import { isCovered } from "./testRules";
import type { AlertRecord, CardRecord } from "./storage/secureStore";

export function exposureKey(alert: AlertRecord): string {
  return alert.retestOf ?? alert.id;
}

/** The alert to show for each open exposure, newest first. */
export function openItems(alerts: readonly AlertRecord[]): AlertRecord[] {
  const groups = new Map<string, AlertRecord[]>();
  for (const alert of alerts) {
    const key = exposureKey(alert);
    groups.set(key, [...(groups.get(key) ?? []), alert]);
  }
  const items: AlertRecord[] = [];
  for (const members of groups.values()) {
    if (members.some((a) => a.noAction || a.closedAt)) {
      continue;
    }
    const latest = members.reduce((a, b) => (b.receivedAt > a.receivedAt ? b : a));
    // A covering test closes the exposure until a newer alert (a retest) arrives.
    if (isCovered(latest.testCheck)) {
      continue;
    }
    if (latest.acknowledgedAt && latest.sti) {
      items.push(latest);
    }
  }
  return items.sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1));
}

/** One row of the list: every open exposure to one infection. */
export interface TodoGroup {
  sti: string;
  /** The open alerts, newest first. */
  alerts: AlertRecord[];
}

/**
 * Open exposures grouped by infection, the infection with the newest alert first. A test entered on the row applies to the
 * alerts that have no test check yet (each is judged once), and the row only shows that something is
 * open for the infection, not how many contacts or when.
 */
export function openGroups(alerts: readonly AlertRecord[]): TodoGroup[] {
  const groups = new Map<string, AlertRecord[]>();
  for (const alert of openItems(alerts)) {
    const sti = alert.sti as string;
    groups.set(sti, [...(groups.get(sti) ?? []), alert]);
  }
  // The infection with the newest alert first, so a new alert moves its row to the top. The same
  // arrival time (rare) falls back to the infection id, to keep the order steady.
  const newest = (g: TodoGroup): string => g.alerts.reduce((m, x) => (x.receivedAt > m ? x.receivedAt : m), "");
  return [...groups.entries()]
    .map(([sti, members]) => ({ sti, alerts: members }))
    .sort((a, b) => (newest(a) === newest(b) ? (a.sti < b.sti ? -1 : 1) : newest(a) < newest(b) ? 1 : -1));
}

/** The row follows up an earlier alert: one of its alerts is a retest. */
export function isRetest(group: TodoGroup): boolean {
  return group.alerts.some((a) => a.retestOf !== undefined);
}

/**
 * The alerts a test entered on the row applies to: all of them. One that an earlier test did not
 * clear takes another test, which must be dated later than the last one (see recordTestForAlert).
 */
export function untested(group: TodoGroup): AlertRecord[] {
  return group.alerts;
}

/** A test has already been entered on the row and did not clear it. */
export function judged(group: TodoGroup): boolean {
  return group.alerts.some((a) => a.testCheck !== undefined);
}

/**
 * The prevention line (PEP, vaccine) that still applies to an open exposure, or null. A seen alert
 * leaves Home for the To-do list, and the time limit on this advice keeps running there, so both
 * places ask again. Give it one group for that row, or all groups for Home.
 */
export function openPepLine(
  groups: readonly TodoGroup[],
  cards: readonly Pick<CardRecord, "etHash" | "scannedAt">[],
  now: number = Date.now(),
): string | null {
  for (const { sti, alerts } of groups) {
    for (const alert of alerts) {
      // A recorded test, even an early one, does not take the offer away.
      const scannedAt = cards.find((c) => c.etHash === alert.etHash)?.scannedAt ?? null;
      const line = pepLine(sti, scannedAt, now);
      if (line !== null) {
        return line;
      }
    }
  }
  return null;
}
