// The app-side sender limit. The v3 server has no sender credential and keeps no sender counts,
// so this is the only brake on how often one phone sends alerts. It holds back the official
// app only: a modified app or a script can call /v3/notify directly.
//
// Plain TypeScript so the tests can run it. The values are the ones the old server enforced
// (NOTIFY_MAX_CAMPAIGNS_PER_DAY 3, NOTIFY_MAX_CAMPAIGNS 6 per 30 days, NOTIFY_MAX_CONTACTS_PER_CAMPAIGN 100).

/** A campaign is one tap of Notify: one infection, every contact it reaches. */
export const MAX_CAMPAIGNS_PER_DAY = 3;
export const MAX_CAMPAIGNS_PER_MONTH = 6;
export const MAX_CONTACTS_PER_CAMPAIGN = 100;

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
export const MONTH_MS = 30 * DAY_MS;

/**
 * The log keeps only whole hours (hours since 1970) of campaigns that got through: nothing about
 * the infection, the contacts or the minute. Rounding down means a send counts up to an hour less
 * than 24 hours or 30 days, never more.
 */
export type SenderLog = readonly number[];

export const toLogHour = (ms: number): number => Math.floor(ms / HOUR_MS);

/**
 * Drops entries more than 30 days from now in either direction: the old ones are expired, and a
 * clock that was set far ahead and then corrected must not lock the user out for longer than the
 * window itself.
 */
export function pruneLog(log: SenderLog, now: number): number[] {
  const limit = MONTH_MS / HOUR_MS;
  const here = toLogHour(now);
  return log.filter((h) => Number.isInteger(h) && Math.abs(here - h) <= limit).sort((a, b) => a - b);
}

export type SendCheck = { ok: true } | { ok: false; reason: "day" | "month" | "contacts" };

/** Whether one more campaign to `contacts` people may go out now. */
export function checkSend(log: SenderLog, now: number, contacts: number): SendCheck {
  if (contacts > MAX_CONTACTS_PER_CAMPAIGN) {
    return { ok: false, reason: "contacts" };
  }
  const kept = pruneLog(log, now);
  const here = toLogHour(now);
  const inDay = kept.filter((h) => here - h < DAY_MS / HOUR_MS).length;
  if (inDay >= MAX_CAMPAIGNS_PER_DAY) {
    return { ok: false, reason: "day" };
  }
  if (kept.length >= MAX_CAMPAIGNS_PER_MONTH) {
    return { ok: false, reason: "month" };
  }
  return { ok: true };
}

/** The log with one more campaign, pruned. Call when a campaign's first request was accepted. */
export function withCampaign(log: SenderLog, now: number): number[] {
  return pruneLog([...pruneLog(log, now), toLogHour(now)], now);
}

/** Notify was refused locally before anything was built or sent. `reason` is for the log, never shown. */
export class SenderLimitError extends Error {
  readonly reason: "day" | "month" | "contacts";

  constructor(reason: "day" | "month" | "contacts") {
    super(`sender limit: ${reason}`);
    this.name = "SenderLimitError";
    this.reason = reason;
  }
}
