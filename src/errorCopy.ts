// Every sentence the user can see because of a /v2 error or the cutover, in one place.
// The founders still decide the wording (plan Q3, Q4): swap the English text here and its
// German entry in i18n/de.ts. The English text is the translation key, so change both together.
// Callers pass these through `t()`. Nothing here ever holds a server detail, body or key.

import { t } from "./i18n";
import type { V2Error, V3Error } from "./api/client";
import type { SenderLimitError } from "./senderLimit";

// draft, Q4 (existing string)
const CODE_IN_USE = "This code is already in use.";
// draft, Q4 (existing string)
const SEND_LIMIT = "You have reached the limit for notifications for now.";
// draft, Q4
const BUSY = "AfterCare is busy right now. Try again in an hour.";
// draft, Q4
const NETWORK = "No connection. Check your internet and try again.";
// agreed: the sender limit, by which window is full
const SEND_LIMIT_DAY = "You've reached today's limit for notifications. Try again tomorrow.";
// agreed
const SEND_LIMIT_MONTH = "You've reached the limit for notifications. Try again in {days} days.";
// agreed (the monthly limit when the slot opens within a day)
const SEND_LIMIT_MONTH_TOMORROW = "You've reached the limit for notifications. Try again tomorrow.";
// agreed: shown when some contacts have not scanned their card yet; their alerts go out later
const ON_ITS_WAY = "Your alert is on its way. Anyone who hasn't scanned their card yet will get it as soon as they do.";
// agreed: shown when a send could not reach the server and will be retried
const SEND_PENDING = "Your alert is saved. It will be sent as soon as AfterCare can reach the server.";
// draft, Q4 (existing string)
const GENERIC = "Something went wrong";
// draft, Q4
const EXPIRED = "Some of your connections have expired and could not be told.";
// draft, Q4 (existing string)
const ALREADY_SENT = "This notification was already sent.";

// draft, founders: "Delete my data" could not finish; it is finished at the next launch
export const DELETE_LATER = "AfterCare could not reach the server. Your data will be deleted the next time you open the app.";

// draft, Q4
export const CUTOVER_NOTICE = "AfterCare has been updated. Please scan your connection cards again.";
// draft, Q4
export const CUTOVER_PENDING = "AfterCare is finishing an update. Connect to the internet and try again.";

/** Every English text this file can return, for the test that checks each has a German entry. */
export const ALL_COPY: readonly string[] = [
  CODE_IN_USE,
  SEND_LIMIT,
  BUSY,
  NETWORK,
  GENERIC,
  EXPIRED,
  ALREADY_SENT,
  SEND_PENDING,
  SEND_LIMIT_DAY,
  SEND_LIMIT_MONTH,
  SEND_LIMIT_MONTH_TOMORROW,
  ON_ITS_WAY,
  DELETE_LATER,
  CUTOVER_NOTICE,
  CUTOVER_PENDING,
];

/** What to show for a /v2 error. `context` is where the user was: a scan, or the background inbox. */
export function v2ErrorText(error: V2Error, context: "scan" | "inbox"): string {
  switch (error.code) {
    case "code_in_use":
      return t(CODE_IN_USE);
    case "send_limit":
      return t(SEND_LIMIT);
    case "busy":
      return t(BUSY);
    case "network":
      return t(NETWORK);
    case "campaign_already_used":
      return t(ALREADY_SENT);
    case "unknown_card":
      // On a scan a 403 is not a user-facing case; in the inbox it is resolved by probing, never shown.
      return context === "inbox" ? t(EXPIRED) : t(GENERIC);
    default:
      return t(GENERIC);
  }
}

/** What to show for a /v3 error. `context` is where the user was: a scan, or the background inbox. */
export function v3ErrorText(error: V3Error, context: "scan" | "inbox"): string {
  switch (error.code) {
    case "code_in_use":
      return t(CODE_IN_USE);
    case "busy":
      return t(BUSY);
    case "network":
      return t(NETWORK);
    case "campaign_already_used":
      return t(ALREADY_SENT);
    case "unknown_card":
    case "unknown_inbox":
      // Resolved by probing in the background; never a user-facing case on a scan.
      return context === "inbox" ? t(EXPIRED) : t(GENERIC);
    default:
      return t(GENERIC);
  }
}

/**
 * Shown when Notify is refused locally by the sender limit. The number of days tells someone holding
 * the unlocked phone roughly when an earlier send was (to the day, about 30 days back). Agreed
 * with the founders as worth it; the app is locked to everyone else.
 */
export function senderLimitText(error: SenderLimitError): string {
  switch (error.reason) {
    case "day":
      return t(SEND_LIMIT_DAY);
    case "month":
      return error.days <= 1 ? t(SEND_LIMIT_MONTH_TOMORROW) : t(SEND_LIMIT_MONTH, { days: error.days });
    default:
      return t(SEND_LIMIT);
  }
}

/** Shown after a send that could not reach the server for every contact; the rest is retried. */
export function sendPendingText(): string {
  return t(SEND_PENDING);
}

/** Shown after Notify when some contacts have not scanned their card yet; they get the alert later. */
export function onItsWayText(): string {
  return t(ON_ITS_WAY);
}
