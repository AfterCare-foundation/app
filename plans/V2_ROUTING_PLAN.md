# App switch to v2.1 routing — plan

Status: **Chunk 1 built (keys, seals, vectors; not wired). Chunk 2's API client built (typed `/v2` calls and `V2Error`). Chunks 3–5 built (local data, the cutover from v1, scan and inbox on v2); next: 6 (except the Q5 retry), 7, 8. Not for testers until Chunks 6 and 8.** Written 2026-11-06 against `backend/docs/CRYPTO.md` §4
(server side done and unpushed on backend `main`: `/v2/slots`, `/v2/slots/reseal`,
`/v2/notify`, `/v2/inbox`, `/v2/inbox/confirm`, `/v2/forget`). App baseline: `752ceff`
(fix-plan step 1.5: v2 padded messages, reader accepts v1 and v2).

**v2.1 key swap (2026-11-07, backend `ad49f93`, landed `fe6717b`; founders' decision
2026-11-07), taken into Chunks 1–2 and the chunks below.** Each phone seals its push address
with **its own key per card** (`ownSealKey`) and hands that key to its partner once, in a key
box locked with the card-derived `boxKey`. The server deletes the box when the partner
confirms, through the new `/v2/keys/confirm` (seven `/v2` calls now). A card plus a database
copy no longer opens the partner's push address. The shared, card-derived `sealKey` is gone.

CRYPTO.md is the contract and is read-only from this repo. Where this plan and CRYPTO.md
disagree, CRYPTO.md wins; stop and report the gap rather than work around it.

**Cutover, not migration (decided 2026-11-07, user).** The app is only tested internally, so
every tester updates to the v2 build and re-scans; stored v1 cards are **not** moved to v2.
The v2 build makes no v1 calls except a one-time cutover step (Chunk 3), so the app never needs
v1 and v2 at the same time. This drops the per-card migration, its pacing (old Q6) and the
moved-card lifetime question (old Q7), and answers Q1.

**Built:** Chunks 1–5 (Chunk 2 is the API client). **Waiting for the founders:** user-facing
error copy (Q3 tone, Q4 wording; draft strings live in `src/errorCopy.ts`) and the retry limit for
a pending send (Q5). **Can go next:** Chunks 7 and 8; Chunk 6 except its retry policy.

## How to run this plan

Chunks run in order, one commit or more each, every commit green (`npm test`,
`npm run typecheck`). **After each chunk and before the next one: a reflection gate.** Reread the
chunk's diff against its "bad ways" table, write down what turned out different from this plan
and any improvement it suggests, and fold that into the remaining chunks' design (edit this file
in the same commit) before moving on. The gates below already record what this planning pass
folded in. They are where the next ones go.

---

## 0. What the app does today (v1), for orientation

- One `DeviceIdentity` (credential + push token, `src/storage/secureStore.ts`); cards keyed by
  `etHash` = SHA-256(TOKEN); messages keyed with `enc_key` (`src/crypto/contract.ts`).
- `subscribeToCard` → `/subscribe`; `notifyContacts` → `/notify`, with per-card `skipped`
  reasons and a `resubscribe` second campaign; `pullInbox` → `/inbox` + `/inbox/confirm`;
  `syncPushToken` / `syncLanguage` → `/update-push-id`; `deleteAllData` → `DELETE` device, then
  `clearLocalData`, resumable through the `wipe.pending` marker (`src/flows.ts`).

---

## Chunk 1 — Keys and sealing (§4.1, §4.2, §4.5)

Pure functions in `src/crypto/` plus tests. No network, no storage.

- `routeId(token)`, `boxKey(token)`, `msgKey(token)`: HKDF-SHA256, IKM = 16 raw token bytes,
  salt absent, 32-byte output, `info` = `aftercare/v2/route` | `aftercare/v2/keybox` |
  `aftercare/v2/msg`. `@noble/hashes/hkdf` is already a dependency (no new package).
- `slotSecret(installSecret, routeIdBytes)`: HKDF(IKM = install_secret, salt = the **32 raw
  bytes** of route_id, info = `aftercare/v2/slot`). `slotHash` only in tests (the server
  computes it).
- `ownSealKey(installSecret, routeIdBytes)`: same shape as `slotSecret`, `info` =
  `aftercare/v2/own-seal`. **Fixed per card and derived, never random**, so a re-share of the
  key box always carries the same key. Like `boxKey`, it is derived on demand and never stored.
- `sealPush(ownSealKey, {p, t, l})`: JSON keys in order `p,t,l`, zero-pad to 256, AES-256-GCM,
  380 chars. Throws if the JSON is over 256 bytes (token over 229 ios / 225 android).
- `makeKeyBox(boxKey, ownSealKey)` / `openKeyBox(boxKey, box)`: plaintext `{"k":"<64 hex>"}`
  (72 bytes, no whitespace), zero-padded to 256, AES-256-GCM, 380 Base64 characters. The reader
  is strict and canonical: exact 380-character standard Base64, zero padding, exactly the key
  `k` as 64 lowercase hex, and re-serializing `{k}` must equal the text.
- `encryptMessage(msgKey, …)` / `decryptMessage(msgKey, …)`: the 1.5 plaintext and reader,
  keyed with `msg_key` instead of `enc_key`. Share the padding and parsing code with 1.5; do
  not copy it.
- **Nonces:** the functions the app calls take no nonce and draw 12 fresh random bytes inside.
  The deterministic variants used by tests are named `…WithNonceForTesting` and a test greps
  `src/` (outside `src/crypto/`) to fail if anything imports them.

Tests (`test/contract.test.ts`, or a new `test/contract_v2.test.ts` if the file gets long):
every §4.5 value reproduced exactly (route_id, box_key, msg_key, slot_secret, own_seal_key,
slot_hash, the key box nonce, the 72-byte key box JSON + 184 zero bytes, `key_box`, the 91-byte
sealed JSON + 165 zero bytes, `sealed_push` sealed with `own_seal_key`), cross-checked against Node's own
`crypto.hkdfSync` and AES-GCM as the independent reference, as the v1 tests do today. Plus:
salt is bytes not hex (a hex salt gives a different secret); two cards give unrelated slot
secrets and own seal keys; two seals of the same input differ; length is always 380; over-long
token throws; `openKeyBox` refuses a wrong key, a 379/381-character box, non-zero padding, an
extra or duplicate JSON key, whitespace, uppercase hex and a short `k`; no `sealKey` export remains.

| Bad way | Why it's bad | Good way |
|---|---|---|
| Nonce as a parameter of the app-facing functions (the v1 pattern) | One caller passing a constant or reused nonce breaks AES-GCM for the phone's own key (and `boxKey` is shared by both phones) | Nonce drawn inside; deterministic variant test-only and import-guarded |
| A random own seal key, stored | Lost on a missed write, and a re-share then carries a key the partner lacks | Derive it from the install secret and route_id |
| Parse the key box loosely | A duplicate `k` slips through (`JSON.parse` keeps the last one), as do extra keys and whitespace | Canonical re-serialize check, plus exact length and zero padding |
| Salt = route_id hex string | Matches nothing on the server's vector; silently wrong only for v2 | Raw 32 bytes; a test proves hex salt fails the vector |
| Copy the 1.5 pad/parse code for v2 messages | Two readers drift | One padded-plaintext module, two keys |
| Only self-consistency tests | Both sides can be wrong the same way | Exact §4.5 vectors + Node `hkdfSync` reference |

**Gate 1 (folded in now):** the vector nonces in §4.5 tempt a "fixed nonce for tests" global.
Hence the import-guard test rather than a comment.

**Gate 1 (built, 2026-11-06):** what turned out different:
- `random.ts` loads `expo-crypto` lazily (plain Node can't import it) and has one
  `setRandomSourceForTesting` hook. The guard test covers it (it ends in `ForTesting`).
- Keys return raw bytes, so a hex salt is a type error and fails at runtime (64 bytes ≠ 32).
  Callers hex with `bytesToHex` when building API bodies (Chunks 4–7).
- `decryptMessage` throws on a v1 plaintext: under `msg_key` only the padded v2 form is honest.
  Chunk 5 decrypts v2 inbox items with `decryptMessage` only, never `decryptAlert`.
- The import guard normalizes Windows path separators and asserts it really scanned
  `flows.ts` and skipped `crypto/v2.ts`, so it can't pass vacuously.
- `contract.ts` gained `padPlaintext`, `sealPaddedWithKey`, `encryptAlertWithKey`; v1 is unchanged.
- Fresh worktrees need `npm ci` before tests run.

**Gate 1 (key swap built, 2026-11-07):** `sealKey` and its vector are gone (the notes above
describe the build as it was then). `contract.ts` gained `openSealedWithKey`, shared by
`decryptAlertWithKey` and `openKeyBox`. `openKeyBox` checks a strict 380-character standard
Base64 pattern first, because `base64ToBytes` strips whitespace and accepts URL-safe Base64.

---

## Chunk 2 — API client and error mapping (§4.3)

`src/api/client.ts`: request/response types for the seven `/v2` calls, mirroring
`backend/app/models.py` (`V2JoinRequest`, `V2ResealRequest`, `V2NotifyRequest`,
`V2InboxRequest`, `V2ConfirmRequest`, `V2KeysConfirmRequest`, `V2ForgetRequest`). Bodies refuse unknown fields, so
send exactly the listed keys and omit optional booleans when false.

Errors become a typed value, not regex on `detail`:

| Server answer | App meaning | What the user sees (draft copy, see Q4) |
|---|---|---|
| 403 `unknown_card` | One or more cards in the request are not proven (slot expired, or never joined). Nothing changed. | Not shown directly: Chunk 6 finds the card and retries without it. If a card is dropped: "Some of your connections have expired and could not be told." |
| 409 `code_in_use` (scan) | Card full or burned | "This code is already in use." (existing string) |
| 409 `campaign_already_used` (notify) | The earlier send with this id went through | Success screen, as if just sent |
| 429 `send_limit` | A card is over 2/day or 4/30 days. Whole request refused, nothing stored. | Should not happen (Chunk 6 pre-checks). If it does: "You have reached the limit for notifications for now." (existing string) |
| 503 `busy` | Global limit this hour. Nothing stored. | "AfterCare is busy right now. Your alert has not been sent yet. Try again in an hour." (see Q5) |
| 413 / 422 | App bug | "Something went wrong" (dev log only, never the body) |
| Network error / timeout | Outcome unknown | Notify: kept as pending (Chunk 6). Others: retried at the next trigger. |

| Bad way | Why it's bad | Good way |
|---|---|---|
| Keep `describeError`'s regexes on `detail` | v2 details are fixed codes; regex invites false matches between v1 and v2 | `V2Error` union by `(status, detail)` |
| Show 403 `unknown_card` as "Refused" | Blames the user for an expired slot; reveals nothing useful | Resolve in the flow (Chunk 6) |
| Log request bodies on failure | Bodies hold slot secrets and seal keys | Log status and code only, `__DEV__` only |

**Gate 2 (folded in now):** 403 and 429 are raised inside the server's notify transaction
(`v2_flow.run_notify`), so the campaign claim rolls back. The same `campaign_id` is safe to
reuse after dropping a card. Chunk 6 relies on this; pinned by the server's
`tests/test_v2_notify.py` (403 and 429 cases).

**Gate 2 (client built, 2026-11-06):** what turned out different:
- `expo-constants` loads lazily inside `apiBaseUrl`; v1's `request` and `v2Request` share a
  private `send`, and v1's error text and logs are unchanged.
- Every card and delivery is copied field by field (`pickCard` etc.), so extra input fields
  never reach the body.
- `v2Reseal` and `v2Forget` take one card; a list is a compile error (`tsc -p test` checks it).
- `v2Inbox` throws `unexpected` when a 200 lacks `notifications` or `cards` arrays.
- `V2Error.code` is mapped on exact `(status, detail)`; 413 and 422 map on status alone.
- No timeout yet; Chunk 6 decides. Error copy still waits for Q4.
- Tests need `globalThis.__DEV__` defined (bare `__DEV__` throws in plain Node).

**Gate 2 (key swap built, 2026-11-07):** `V2JoinCard` (required `key_box`) and `V2ResealCard`
(optional `key_box`, sent only when it is a string) mirror the server models, so a join without a
box is a type error. `partner_key_box: string | null` is passed through as is. `v2ConfirmKeys`
posts cards to `/v2/keys/confirm` and returns `{status: "ok"}`.

---

## Chunk 3 — Local data and the one-time cutover

- `install_secret`: 32 random bytes, SecureStore, created once. Kept under its own key, not
  inside `DeviceIdentity`, so code that rewrites the identity can't drop it.
- Card storage keeps `etHash` as the **local** id (`card.<etHash>` keys and `AlertRecord.etHash`
  stay as they are). `route_id`, `slot_secret`, `box_key`, `msg_key` and the own seal key are
  derived from the token and `install_secret` when needed, not stored. Every card stored by the
  v2 build is a v2 card, so no per-card v1/v2 state is needed.
- **Cutover**, once, at the first launch of the v2 build when v1 data is present (a stored v1
  `DeviceIdentity` that has `subscribedAt`, or any stored card), behind a marker so a crash
  resumes it:
  1. Pull the v1 inbox one last time and save what opens (today's `pullInbox`), so an alert
     sent shortly before the update isn't lost.
  2. v1 `DELETE` device (403 or 404 = done), so the server drops this phone's v1 subscriptions.
  3. Delete the v1 cards and the v1 `DeviceIdentity` on the phone. Keep alerts, tests and the
     sent log (they are local history and drive retest reminders); `AlertRecord.etHash` may
     then point at no card, which the app already allows (`etHash: string | null`).
  4. Show once: "AfterCare has been updated. Please scan your connection cards again." (draft,
     Q4).
  A failure in 1 or 2 (offline) leaves the marker; the app retries at the next launch and
  doesn't offer scanning until the cutover is done, so no v2 card is mixed with v1 leftovers.
- Partner seal key: one 32-byte key per card, in SecureStore through `src/storage/secureStore.ts`
  (like the app's other secrets), under its own prefix `v2pk.<etHash>`, **not** inside
  `CardRecord`. The phone's own seal key and the `boxKey` are derived on demand and never stored.
- Usage-flag state: last UTC day `first_open_today` was sent, last UTC month
  `first_open_this_month` was sent, and whether this install has sent `new_install`. Set only
  after the request carrying the flag succeeded.

| Bad way | Why it's bad | Good way |
|---|---|---|
| Wipe v1 data without the last v1 inbox pull | An alert sent just before the update is lost | Pull, then `DELETE` device, then wipe |
| Wipe the phone's cards before v1 `DELETE` device | Offline → the server keeps v1 subscriptions until they expire, and the phone can't prove them | Server first, phone after (the "Delete my data" order) |
| Reuse "Delete my data" wholesale for the cutover | It also deletes alerts, tests and the sent log, which testers still need | A cutover step that keeps local history |
| Rename storage to `route_id` keys | Every reader changes for nothing | Keep `etHash` as the local id; derive the v2 values |
| Send `new_install` on the first v2 join of an updated phone | Inflates the installs stat by every tester | Only on an install that never had v1 data (Q2) |

**Gate 3 (folded in now):** iOS Keychain items usually survive an uninstall; Android Keystore
does not. Re-scan after an Android reinstall therefore makes a new secret and gets 409. Android
isn't shipped yet; listed as Q8 and a Check, not designed around.

**Gate 3 (built, 2026-11-11):** what turned out different:
- `secureStore.ts` loads `expo-secure-store` and `react-native` lazily and routes every read and
  write through one backend. `setStoreBackendForTesting` swaps in a Map; the ForTesting guard
  allows that one name in that one file and asserts it is defined there. `randomUuid` builds a v4
  UUID from the test random source when one is set. Shared harness: `test/support.ts`.
- `loadOrCreateDevice` still needs `react-native` (for the platform), so tests build a
  `DeviceIdentity` by hand. `routing.ts` never calls it.
- `src/routing.ts` holds the cutover and, later, join and inbox. One queue (`serial`) runs them
  one at a time, so the usage flags, card fields and the marker never see a lost update.
  `flows.ts` can't load under Node (it imports `push.ts`), so the Node-safe flows live in
  `routing.ts` and `flows.ts` re-exports its types.
- `cutover.v2` holds the step still to run: `pull` → `delete` → `local` → `done`, plus `notice`.
  Starting it with v1 data sets `newInstall: "never"`, so an update never counts as a new install
  (Q2). `takeCutoverNotice()` returns true once, even when a later inbox pull finished the cutover.
  `App.tsx` runs `runCutover()` before `loadOrCreateDevice()`.
- While a cutover is pending, `syncPushToken` and `syncLanguage` may still call v1
  `/update-push-id` (the device still has `subscribedAt`). That keeps v1 delivery alive until the
  last pull. After the cutover the identity is gone and they never call v1. Chunks 7 and 9 replace them.
- `clearLocalData` now removes `v2pk.*` for indexed cards, but not `install.secret`,
  `usage.flags` or `cutover.v2`: deleting the secret before `/v2/forget` would leave slots on the
  server for 180 days. Chunk 8 owns that order.
- The v1 `saveMessages` copy stayed in `flows.ts` through the Chunk 3 and 4 commits (the edit
  hook refused its removal twice); Chunk 5 removed it with the v1 pull.

---

## Chunk 4 — Scan → `/v2/slots`

`subscribeToCard` becomes: parse → derive keys → `sealPush` with `ownSealKey` and the current
token and language → `makeKeyBox(boxKey, ownSealKey)` → `POST /v2/slots` with `sealed_push` and
`key_box` → `saveCard`. `new_install: true` on the first
successful join of this install only (Q2). Re-scanning a card the phone already holds is a
normal 200 (sealed push replaced, expiry not extended).

| Bad way | Why it's bad | Good way |
|---|---|---|
| Queue scans offline and send them later together | Batches them (§4.4) | A scan fails visibly when offline, like today |
| Seal with the box key or a card key | A card plus a database copy opens the push address | Seal with `ownSealKey` only; the box key only locks the key box |
| Save the card before the server answered | A 409 card would sit on the phone as a contact that can never send | Save after 200, as today |
| Re-scan as a way to refresh the push token | Expiry isn't extended, and reseal is the documented path | Reseal (Chunk 7) |

**Gate 4 (built, 2026-11-11):** what turned out different:
- The work is `routing.joinCard(scanned, {pushToken, platform, lang})`, run inside the queue; it
  checks the cutover first and throws `CutoverPendingError` while it is pending. `flows.subscribeToCard`
  keeps only the push permission and `syncPushToken`, then calls it. Reason: `flows.ts` can't load
  under Node, so the real join is testable only in `routing.ts`.
- `subscribeToCard` no longer calls v1 `/subscribe` and no longer sets `subscribedAt`, so after
  the cutover `syncPushToken` and `syncLanguage` never call v1.
- `new_install` is the `usage.flags` field `newInstall` (`due` / `sent` / `never`), spent only after
  a 200. A phone with v1 data gets `never` at the cutover (Q2).
- A re-scan clears `expiredAt` (the join made a live slot again).
- The install secret is created by the first join, never by a failed read: a Keychain read that
  throws fails that join and the next one tries again.
- A push-token or language change does not reach v2 until Chunk 7. Until then a scan seals the
  token current at that moment, and a later token change leaves the sealed address stale.
- Tests: `test/scan_v2.test.ts` (409 stores no card, one install secret for two joins, key box
  opens to the own seal key, the box key does not open the push seal, `new_install` once).

---

## Chunk 5 — Inbox on v2

`pullInbox` sends `/v2/inbox {cards: stored cards' (route_id, slot_secret)}`, with
`first_open_today` / `first_open_this_month` when due. Decrypt each `enc` with each stored
card's `msg_key` with `decryptMessage` (keys derived once per pull, as today). Store `connected` per card from the
response. Confirm with `/v2/inbox/confirm` after saving, same paging (200) and round cap.

Key boxes: for each card whose response entry has a non-null `partner_key_box`: `openKeyBox(boxKey,
box)`, then **store** the key (`v2pk.<etHash>`), and only then call `/v2/keys/confirm`, **one
card per request** (see T4). A box seen again after confirming (the partner re-shared) overwrites
the stored key and is confirmed again (§4.4).
Dedupe by the message `id` inside the plaintext plus STI (stronger than `enc`, which differs
per card when one sender reaches us through several codes).

The v1 inbox is pulled only once, in the cutover (Chunk 3); `pullInbox` calls `/v2` only.

| Bad way | Why it's bad | Good way |
|---|---|---|
| One `/v2/inbox` per card | N requests every open, and they arrive together anyway; inbox writes no slot rows, so batching it links nothing in the database | One request with all stored cards (1–100) |
| Let one expired card's 403 break the whole inbox forever | Any slot past 180 days would stop all alerts | On 403: find the unproven card with one-card `/v2/inbox` probes (they change nothing), mark it expired, retry |
| Send the usage flags on every open | Breaks the "phone deduplicates" promise (N1) and inflates stats | Local last-sent day/month, set after success |
| Try `enc_key` and `msg_key` on every message | Twice the work; hides which path a message came from | v1 inbox → `enc_key`, v2 inbox → `msg_key` |
| Confirm before storing the key | A crash in between loses the key for good: the server already deleted the box | Store, then confirm |
| Confirm a box that didn't open | The partner key is gone from the server and nothing is stored | Don't store or confirm; dev-log the code only |
| Ignore a box seen again | A stale key stays after a re-share | Overwrite the stored key and confirm again |
| Confirm all cards that had a box in one request | Lines this phone's cards up in a backup (the §4.4 reason for one card per request) | One card per `/v2/keys/confirm` |
| Run the v2 inbox while v1 cards are stored | The v2 server answers 403 for every v1 card, so all are marked expired | Pull only after the cutover is done; a pending cutover answers `offline` with no `/v2` call |
| Scan and pull write shared state (flags, cards, marker) in parallel | Lost updates: a probe marks a card expired just after a re-scan cleared it, or a flag write erases `newInstall` | One queue in `routing.ts` for cutover, join and pull |

**Gate 5 (folded in now):** `connected` is the only per-card delivery signal v2 gives (the
notify response is counts only). Chunk 6 uses it.

**Gate 5 (built, 2026-11-11):** what turned out different:
- **This build is not for testers.** Notify still calls v1 `/notify` with a v1 identity the
  cutover deletes, so Notify fails until Chunk 6. "Delete my data" still runs the v1 `DELETE` and
  forgets no v2 card until Chunk 8 (and `clearLocalData` keeps `install.secret`, by design).
- `pullInboxV2` is in `routing.ts`, inside the queue; `flows.pullInbox()` takes no argument now
  and the v1 pull and the `pulling` chain are gone. `InboxPull.cutoverFinished` makes `App.tsx`
  reload and show the notice through `takeCutoverNotice()` (once).
- The alert field for the message id is `messageId` (the card said `msgId`). Dedupe: same
  `messageId` and STI, then same `enc` and STI, then an unread alert with the same STI.
- A pending cutover answers `offline` and makes no `/v2` call.
- Over 100 cards: groups of 100, each with its own request, confirm and (after a 403) probes.
  Flags go on the first group's request only and are saved as soon as the flag-bearing
  `/v2/inbox` request (the first call, or the retry after probes) answers 200, before key boxes,
  confirms or further pages. If no such request succeeds (for example every card is 403), the
  flags stay due.
- 403 rule: probe each card alone (no flags), mark only those that answer 403, then retry the
  group once. A network error during probes marks nothing. If no probe finds a card, the pull
  is `unavailable`.
- A key box is processed in the first response of a group only. A write failure for the key, or
  a box that does not open, skips the confirm; the server keeps the box and sends it again.
  A failed key confirm, network included, is dev-logged (code only) and the pull carries on to
  save and confirm the messages.
- `PullStats` gained `keysStored` and `keysUnreadable` (counts).
- Known limit: the pull stops at the first failing group; groups after it wait for the next pull.
- Tests: `test/inbox_v2.test.ts` (store-then-confirm order, one card per confirm, unopened box,
  re-sent box, one 403 card, usage flags per day and month, dedupe, 101 cards, pull racing a scan).

---

## Chunk 6 — Notify on v2

1. Refresh `connected` (an inbox pull) just before building the send.
2. Deliveries go **only to connected, unexpired cards** that are under the per-card
   limit by the phone's own count (2 per UTC day, 4 per 30 days, recorded per card when a send
   succeeds) and that hold a stored partner key. Each delivery's `seal_key` is the hex of the
   **partner's stored key** (`v2pk.<etHash>`), never this phone's own. A card without one is not
   sendable and counts as `waiting`. Unconnected cards count as `waiting` locally, as today's
   "nobody has scanned these cards yet". Reason: the server bumps the sender's counter before checking for a
   partner, so a delivery to an unconnected card spends budget and stores nothing.
3. One `campaign_id`, fresh nonce and message id per delivery, `d` = UTC send date.
4. Before sending, persist the exact body as a pending send (SecureStore already holds the
   tokens these keys come from). Network failure or 503 → keep it pending; retry with **the
   same body and the same `campaign_id`** (§4.4) at the next app open / user tap (Q5).
   200 or 409 `campaign_already_used` → mark cards notified, delete the pending send.
5. 403 `unknown_card` → probe to find the card(s) (Chunk 5), mark them expired, rebuild the
   body without them, keep the `campaign_id` (Gate 2), send once more. 429 → drop the card(s)
   the local count says are nearest the limit, same way; if still 429, stop and show the
   limit message.
6. Remove `resubscribe` and the second campaign from the v2 path; they existed for v1's
   `not_subscribed`.

| Bad way | Why it's bad | Good way |
|---|---|---|
| New `campaign_id` on retry | Can send twice if the first one landed | Same id; 409 = sent |
| Fresh nonces on retry of the same campaign | The body changes; harmless for GCM but makes the retry a different message (double alerts if the first landed) | Replay the stored body byte for byte |
| Send to every card and read `waiting` | Spends the partner-protection budget for nothing; can't say which card waited | Connected cards only |
| Let the server's 429 be the limit check | One over-limit card refuses the whole send for everyone else | Local pre-check per card |
| Mark cards notified on 503 | It wasn't sent | Only on 200 / 409 |
| Notify with your own key | The server can't open the partner's seal, so the alert is lost | The partner's stored key |

**Gate 6 (folded in now):** a pending send held for hours conflicts with the README's "sent
immediately" wording and with "Never retry a failed push yourself" (§1, a v1 rule about pushes,
not bodies). Both need the founders' answer to Q5 and a README update in this chunk.

---

## Chunk 7 — Reseal on push token or language change

`syncPushToken` and `syncLanguage` call `/v2/slots/reseal` for stored cards with a fresh seal
per card with the same `ownSealKey` and normally **no** `key_box`; the stored token changes
only after success, as today. Sending a `key_box` is a re-share and reopens the window until the
partner confirms; the key is derived, so a re-share always carries the same key. Replaces
`/update-push-id`.

| Bad way | Why it's bad | Good way |
|---|---|---|
| One reseal request with all cards | One transaction updates every slot of this phone together: the backup link §4.4 avoids | One card per request (§4.4) |
| Build one seal and a nonce once, loop over cards | Tempts reusing the nonce; each card has its own own seal key anyway | `sealPush` per card, nonce inside |
| Send `key_box` on every reseal | Keeps the card + database window open | Only to share again |
| Reseal on every launch | Needless writes that line up this phone's slots in time | Only on a real token or language change |

**Gate 7:** to be written after building.

---

## Chunk 8 — "Delete my data"

Order, with the existing `wipe.pending` marker extended by per-card progress:

1. Write the marker.
2. `/v2/forget` for every card, one card per request (§4.4), recording each confirmed card.
   403 `unknown_card` counts as done (already gone).
3. If the cutover (Chunk 3) hasn't finished yet, finish its v1 `DELETE` device first; 403 or
   404 counts as done. Otherwise no v1 call.
4. **Only after 2 and 3 are confirmed:** `clearLocalData` (now also `install_secret`, every
   `v2pk.` partner key, the usage-flag state and pending sends), then clear the marker.

Any other failure leaves the marker, and `resumePendingWipe` continues from the recorded
progress at the next launch. Delete `install_secret` last: without it the phone can no longer
prove its slots, so a premature delete would leave them on the server for 180 days.

| Bad way | Why it's bad | Good way |
|---|---|---|
| Wipe the phone, then call forget "in the background" | Offline → the server keeps slots and mailbox for 180/30 days and the phone can no longer prove them | Server first, phone after confirmation (Phase 4 rule in the fix plan) |
| Forget all cards in one request | Burned routes written in one transaction link the phone's cards in a backup | One per request |
| Treat 403 as failure | A card that already expired would block the wipe forever | 403 = done |
| Leave partner keys in the Keychain | They survive an iOS reinstall and still open partners' push addresses | Delete them with the cards |

**Gate 8:** to be written after building.

---

## Chunk 9 — v1 removal and the order of release

The v2 build removes `/subscribe`, `/notify`, `resubscribe`, `/update-push-id` and the regular
v1 inbox pull. The only v1 calls left are the cutover's last v1 inbox pull and v1 `DELETE`
device (Chunk 3), and both treat 404 as "done", so the app keeps working after step 2.9 removes
v1. The v1 message reader (1.5 transition) is a separate decision, not tied to routing.

A v2 sender can't reach a tester still on an old build (no slot, nothing stored, `waiting`).
That's acceptable only because every tester updates (decision above); tell testers to update
and re-scan together.

Release order: server migrations 008, 009, 010 and **011** (`011_v2_key_box.sql`, the key-box
column) run, **then** the v2 server code is deployed → v2 build to TestFlight → every
tester updates and re-scans → backend 2.9 removes v1 (the cutover calls then answer 404, which
is fine) → a later app build deletes the cutover code.

---

## Open technical points (for the user / backend, not founders)

- **T1. Resolved** (backend `b54716e`): §4.4 now says reseal and forget go one card per request.
- **T2. Resolved** (backend `b54716e`): §2 vector prose corrected to 81 + 175 bytes. The app
  test's comment about the old prose can go in Chunk 1.
- **T3. Resolved:** the server's `tests/test_v2_notify.py` already checks that a 403 or 429
  leaves the `campaign_id` unused and sendable again.

- **T4. Answered (backend, 2026-11-07):** yes, `/v2/keys/confirm` goes one card per request;
  CRYPTO.md §4.4 now says so (one request's partner rows are written in one transaction).
- **T5. Open (backend):** a phone that lost a partner key (failed write, Keychain restore) has
  no way to ask for a re-share, since the server deleted the box on confirm. Separately: a
  `/v2/forget` deletes the box left for the forgetting phone (CRYPTO.md §4, Key box), but a
  phone that drops a card *without* forget (e.g. uninstall) leaves the partner's box until the
  slot expires (180 days). Ask the backend whether that window is acceptable.

## Questions for the founders (clinical or product; no answer assumed)

- **Q1. Rollout. Answered (user, 2026-11-07):** internal testing only, so every tester updates
  and re-scans; no migration and no per-card v1 fallback. Comes back if the app reaches outside
  testers before v2 ships.
- **Q2. What counts as an install** for `new_install`: a reinstall that kept its Keychain
  secret, yes or no? Rec (technical, for the day boundary only): "today" / "this month" are
  UTC, because the server files the counts by UTC day. The install definition is still open.
- **Q3. A scan refused with `code_in_use`.** The server gives one answer for a full card and a
  burned one, so the cause can be a third phone, a partner who deleted their data, or this
  phone having lost its install secret; the app can't tell which. Rec: always show it, in
  neutral words ("This code can no longer be used"), suggesting new cards; never suggest the
  card was copied. The tone is the founders' call.
- **Q4. Wording** for each error the user can see (draft copy in Chunk 2), German included.
- **Q5. A send that hit "busy" or a lost connection:** retry automatically at the next app open,
  or only when the user taps again? How long may a pending alert wait before it's dropped? This
  changes the README's "sent immediately" promise. Rec: retry automatically with a visible "not
  sent yet" state, and give up after about 7 days with a "try again" button; the hard limit is
  well under the server's ~30 days of remembering used campaign ids (past that, a resend would
  go out twice instead of answering 409). The stored body holds partner seal keys and slot
  secrets: SecureStore only, deleted on success, give-up or "Delete my data".
- **Q6, Q7. Dropped (2026-11-07):** both were about moving v1 cards, which the cutover replaces.
  A card joined fresh on v2 starts the server's 180 days at the scan, as v1 did.
- **Q8. Android reinstall** loses the install secret, so the user loses their cards (re-scan
  gives "already in use"). Acceptable for the Android launch, or does that need a design?
- **Q9. The send date `d`** now arrives with every v2 message. Should the recipient's alert show
  it, or stay as today (arrival date only)? This is a clinical-communication question; the app
  must not present it as an exposure date either way.

## Checks (need a device)

- [ ] Check: SecureStore `install_secret` survives an iOS uninstall/reinstall (TestFlight build).
- [ ] Check: a real APNs token seals under 256 bytes and passes `is_valid_push_token`.
- [ ] Check: Expo Go / stub tokens (`stub-ios-<uuid>`): what `/v2/slots` and a later notify do
      with them. v1 already rejects them by format; the server can't see inside a seal at join.
