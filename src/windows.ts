// Which saved contacts a Notify should reach.
//
// The user is never asked "who". It follows from the infection and the last
// date they are sure they were healthy:
//   - last negative test known: contacts saved since that day, and before it
//     for as long as the infection can stay hidden from a test (`windowDays` in
//     advice.ts): someone met shortly before the test may have caught it, or
//     passed it on, without the test showing it. Never further back than the
//     standard lookback;
//   - known, but the infection has no such waiting time in our sources: the
//     test cannot safely rule anyone out, so the standard lookback;
//   - not known: the standard lookback period for that infection, counted
//     back from today (a freshly received positive result is assumed).
// In every case nothing goes back further than the server keeps contacts.
// Contacts already notified about the same infection are skipped.
//
// A "contact" is one stored card token. The scan time stands in for the
// encounter time (spec 3.3, `activated_at`): scans happen 0 to 24 hours after
// the encounter, so no extra date is asked from the user.

import { adviceFor } from "./advice";
import { MAX_CONTACTS_PER_CAMPAIGN } from "./senderLimit";
import type { CardRecord } from "./storage/secureStore";

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Server subscriptions expire after 6 months, so older contacts cannot be reached. Keep in step with the backend's SUBSCRIPTION_TTL_DAYS. */
export const MAX_AGE_DAYS = 180;

// Partner notification lookback, counted back from the positive result. We
// launch in Germany, so DSTIG is the primary source; where it gives no period,
// IUSTI is used. Both agree where they overlap. Values above MAX_AGE_DAYS are
// cut to it when contacts are selected.
//
// Sources:
//   [DSTIG]  Deutsche STI-Gesellschaft, "Leitfaden STI-Therapie", 5th edition,
//            September 2026, table 3 "Partner*innenmanagement, Abstinenz und ToC":
//            https://dstig.de/wp-content/uploads/2026/09/DSTIG-Leitfaden_Aufl05_2026_09_NEU.pdf
//   [AWMF]   S2k guideline "Sexuell uebertragbare Infektionen (STI) - Beratung,
//            Diagnostik, Therapie" (059-006), section 5.4; it names no periods
//            and refers to the guidelines per infection:
//            https://register.awmf.org/de/leitlinien/detail/059-006
//   [IUSTI]  IUSTI 2024 European guidelines for the management of partners of
//            persons with sexually transmitted infections, table 1:
//            https://files.magicapp.org/guideline/7f8e15c7-071b-45a8-9b33-6fd65f31da17/published_guideline_8829-1_1.pdf
//
// Herpes and HPV are not offered at all: neither source recommends notifying
// past partners (IUSTI 2024, page 6).
// Hepatitis A, B and C have no fixed period in either source ("according to
// the estimated time of infection") and use the fallback in lookbackDays().
export const LOOKBACK_DAYS: Readonly<Record<string, number>> = {
  // [DSTIG] 3 months. [IUSTI] 3 months.
  gonorrhoea: 90,
  // [DSTIG] 6 months. [IUSTI] 6 months.
  chlamydia: 180,
  // [DSTIG] examine partners of the last 3 months; notify partners since the likely
  // time of infection, up to 2 years, possibly lifetime partners. [IUSTI] 3 months to
  // 2 years by stage. Capped to MAX_AGE_DAYS in practice.
  syphilis: 730,
  // [IUSTI] 3 months in recent infection, or since the last negative test. [DSTIG] gives no period.
  hiv: 90,
  // [DSTIG] "focus on current partners in closed dyadic or manageable sexual networks".
  // [IUSTI] "current partner(s)". Neither gives a number. OUR ASSUMPTION: 30 days.
  mycoplasma: 30,
  // [DSTIG] "above all current partners, in part a look back at the last few weeks"
  // (no number). [IUSTI] 2 months, which is the value used.
  trichomoniasis: 60,
  // [IUSTI] 21 days from last contact.
  mpox: 21,
  // [IUSTI] 1 week before symptom onset.
  shigella: 7,
  // [IUSTI] 2 months before diagnosis.
  scabies: 60,
  // [IUSTI] 3 months before diagnosis.
  lice: 90,
};

/** Used for infections without their own value: the most common infections' period. */
export function lookbackDays(sti: string): number {
  const days = Object.prototype.hasOwnProperty.call(LOOKBACK_DAYS, sti) ? LOOKBACK_DAYS[sti] : undefined;
  return days ?? Math.max(LOOKBACK_DAYS.gonorrhoea ?? 90, LOOKBACK_DAYS.chlamydia ?? 180);
}

/** Latest time any contact was notified from this phone, or null. */
export function lastNotifiedAt(cards: readonly CardRecord[]): number | null {
  let latest: number | null = null;
  for (const card of cards) {
    if (card.notifiedAt === null) {
      continue;
    }
    const t = new Date(card.notifiedAt).getTime();
    if (latest === null || t > latest) {
      latest = t;
    }
  }
  return latest;
}

const norm = (value: string): string => value.trim().toLowerCase();

/** True when this contact needs nothing more for this infection. */
function alreadyTold(card: CardRecord, sti: string): boolean {
  return card.notifiedStis.some((told) => norm(told) === norm(sti));
}

export interface NotifyCriteria {
  /** The infection id that goes on the wire. */
  sti: string;
  /** Start of the day of the last negative test, or null when not known. */
  lastNegative: number | null;
}

/** Days an infection can stay hidden from a test, or null when our sources give none. */
const windowOf = (sti: string): number | null => adviceFor(sti)?.windowDays ?? null;

/** The moment contacts must be newer than. */
export function notifyFrom(criteria: NotifyCriteria, now: number = Date.now()): number {
  const floor = now - MAX_AGE_DAYS * DAY_MS;
  // The standard period is the longest anyone is looked back for, whatever the date picked:
  // a negative test that reaches back before it adds nothing, so the period starts at the later of the two.
  const standard = now - lookbackDays(criteria.sti) * DAY_MS;
  const window = windowOf(criteria.sti);
  const start =
    criteria.lastNegative === null || window === null
      ? standard
      : Math.max(standard, criteria.lastNegative - window * DAY_MS);
  return Math.max(floor, start);
}

/** Every contact inside the period and not yet told about this infection. */
function inPeriod(cards: readonly CardRecord[], criteria: NotifyCriteria, now: number): CardRecord[] {
  const from = notifyFrom(criteria, now);
  return cards.filter((card) => {
    const t = new Date(card.scannedAt).getTime();
    return t >= from && t <= now && !alreadyTold(card, criteria.sti);
  });
}

/** One contact and what to tell them: only the infections whose period they fall into. */
export interface Target {
  card: CardRecord;
  stis: string[];
}

/**
 * Whom one send reaches, newest contact first. Each infection has its own period and its own last
 * negative test, so with two infections a contact from four months ago may hear about chlamydia and
 * not about gonorrhoea. Everyone gets one alert, whatever it names.
 *
 * `more` = there are more contacts than one send may reach. The screen must say so: those told are
 * skipped the next time, so sending again reaches the rest.
 */
export function selectTargets(
  cards: readonly CardRecord[],
  criteria: readonly NotifyCriteria[],
  now: number = Date.now(),
): { targets: Target[]; more: boolean } {
  const found = new Map<string, Target>();
  for (const one of criteria) {
    for (const card of inPeriod(cards, one, now)) {
      const target = found.get(card.etHash) ?? { card, stis: [] };
      target.stis.push(one.sti);
      found.set(card.etHash, target);
    }
  }
  const all = [...found.values()].sort((a, b) => new Date(b.card.scannedAt).getTime() - new Date(a.card.scannedAt).getTime());
  return { targets: all.slice(0, MAX_CONTACTS_PER_CAMPAIGN), more: all.length > MAX_CONTACTS_PER_CAMPAIGN };
}

export type WindowBasis = "negative-test" | "test-reaches-further" | "no-window" | "standard";

/**
 * Why the notification period starts where it does:
 *   - "negative-test": the test, minus `window` days in which it could have missed an infection;
 *   - "test-reaches-further": the same, but that would go beyond the usual period, so that one is used;
 *   - "no-window": there is a test, but no waiting time to judge it by, so the usual period;
 *   - "standard": no test.
 * `days` is the usual period as applied; `capped` is true when the guideline period is longer than
 * the app can reach.
 */
export function windowBasis(
  criteria: NotifyCriteria,
  now: number = Date.now(),
): { basis: WindowBasis; days: number; capped: boolean; window: number } {
  const guideline = lookbackDays(criteria.sti);
  const days = Math.min(guideline, MAX_AGE_DAYS);
  const window = windowOf(criteria.sti);
  const rest = { days, capped: guideline > MAX_AGE_DAYS, window: window ?? 0 };
  if (criteria.lastNegative === null) {
    return { basis: "standard", ...rest };
  }
  if (window === null) {
    return { basis: "no-window", ...rest };
  }
  const narrows = criteria.lastNegative - window * DAY_MS > now - days * DAY_MS;
  return { basis: narrows ? "negative-test" : "test-reaches-further", ...rest };
}
