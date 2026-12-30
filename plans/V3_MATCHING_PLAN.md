# Plan: the app on the v3 matching contract

Status: **All eight chunks built (v3 crypto and client; local data, sender limit, one-time reset; device registration; scan and pairing; inbox; notify with the sender limit, pending sends and alerts saved for partners who have not scanned yet; Delete my data, and the v1/v2 code removed with a guard test, all wired in), 2026-12-18; the rest is plan.** Written 2026-12-18 against `../backend` at `780bdfe`
(README "How a card becomes a notification", `docs/CRYPTO.md` §2 and §5). Supersedes
`V2_ROUTING_PLAN.md`: the server no longer has `/v2` or v1 routes, so v2.1 Chunks 6–8 are dropped.

Questions are marked **Q1–Q6**; decisions and what is still open are listed at the end.

## What changes for the app

The server now holds no link between the two people on a card once both have confirmed. The
consequences for the phone:

| Before (v2.1) | v3 |
|---|---|
| No phone identity; per-card slots proven by `slot_secret` | One `device_id` + `device_credential` per install, registered with `POST /v3/devices` |
| The server pairs the two slots of a card for 180 days | The card is only a meeting point: each phone leaves a **box** (`device_id`, `inbox_id`, locked with `match_key`); the partner takes it, stores it and confirms; the card row is then deleted |
| Notify proven by the sender's slot; server limits 2/day, 4/30 days per slot | Notify has **no sender credential**. The server counts no sender. **The app is the only sender limit.** |
| Inbox per card slot | A fresh **inbox** (`inbox_id`, `inbox_secret`) per pairing, created before the scan |
| Partner's seal key from a key box | Partner's `device_id` + `inbox_id` from the box |

The first phone on a card is **not woken** when the partner scans (`v3_flow.join_card` sends no
push). It learns of the pairing only by polling `POST /v3/cards/pickup`.

## Chunks

Each chunk: own commits, `npm test` and `npm run typecheck` green, README in step.

### Chunk 1 — v3 crypto and client (not wired)

- `src/crypto/v3.ts`: HKDF with the v3 labels (`aftercare/v3/route`, `/match`, `/msg`),
  `pickupSecret(install_secret, route_id)` (`aftercare/v3/pickup`, salt = raw route_id bytes),
  `sealBox` / `openBox` (JSON `{"device_id","inbox_id"}` in that order, zero-padded to 256 bytes,
  AES-256-GCM with `match_key`, fresh nonce, 380 chars), and the message payload with `msg_key`
  (same §2 plaintext and padding as now).
- `openBox` refuses anything that is not exactly that JSON, two 64-hex values, then zeros.
- Test vectors: every value in CRYPTO.md §5.6, byte for byte, including the box.
- `src/api/client.ts`: typed calls for the nine `/v3` routes and a `V3Error` with the fixed
  `detail` words (`device_mismatch`, `unknown_inbox`, `unknown_card`, `code_in_use`,
  `campaign_already_used`, `busy`). One delivery per `v3Notify` call is enforced in the type.

### Chunk 2 — local data and the reset from v2

- New stored values, each with its purpose and its place in "Delete my data":
  - `device`: `device_id`, `device_credential`, the push token, platform and language last
    accepted by the server, and the UTC day of the last `/v3/devices`.
  - per card: `route_id`, own inbox (`inbox_id`, `inbox_secret`), the partner's `device_id` and
    `inbox_id` once the box arrived, and a state: `waiting` → `paired` (box stored, not yet
    confirmed) → `done`; `expired` when the inbox is gone.
  - the sender log (Chunk 6) and pending sends (Chunk 5).
- `install_secret` stays (it derives `pickup_secret`).
- One-time reset at the first launch of the v3 app on a phone with v2 data: v2 cards, partner
  keys and slots can't move to v3 (the server dropped those tables). Wipe the local data once
  (the sender log excepted), silently, with no notice, and remove the v1→v2 cutover code and its
  marker (**Q3**, decided).

### Chunk 3 — register and keep the device fresh

- `POST /v3/devices` at launch, at most once per UTC day, and whenever the push token or the
  language changes. Store the new token/language only after `200`.
- `403 device_mismatch` means the server lost or never had this id with this credential: make a
  new `device_id` and credential and register again. **Every partner holds the old `device_id`**,
  so they can no longer wake this phone (their messages still land in the inboxes, which the app
  still reads). Say so in the README; no user-facing text unless the founders want one.
- Replaces `syncPushToken`, `syncLanguage` and every `/update-push-id` use.

### Chunk 4 — scan and pairing

Scan (and Create, which joins its own generated code the same way):
1. Make sure the device is registered (Chunk 3).
2. New `inbox_id` + `inbox_secret`, `POST /v3/inboxes`. Store them with the card first, so a
   crash leaves an inbox the phone knows about.
3. `POST /v3/cards {route_id, pickup_secret, box}`.
   - `waiting` → card stored as `waiting`.
   - `paired` + box → open it, store the partner's address, then `POST /v3/cards/confirm`, then
     mark `done`. A box that does not open is not stored and not confirmed.
   - `paired` + `null` → treat as `paired`, keep picking up.
   - `409 code_in_use` → existing "This code is already in use." No card stored. The inbox just
     made is useless: delete it through Delete my data's list only (there is no single-inbox delete).
   - `503 busy` → nothing stored on the server; a clear "try again later".
- Pickup: for every `waiting` or `paired` card, `POST /v3/cards/pickup` (one card per request)
  on app open, on foreground and on the inbox timer. Box → store, confirm, `done`.
  `403 unknown_card` on a card that has its partner stored = the swap is done.
  `403 unknown_card` on a `waiting` card = the card expired (180 days) → `expired`.
- Pickup is a poll: the first phone finds out only when the app is open. The UI keeps showing
  "Waiting for the other person to scan" until then.

### Chunk 5 — inbox

- `POST /v3/inbox` with the inboxes of all non-expired cards (≤ 100 per request; see **Q5**).
- Each message names its `inbox_id`, so the card is known: decrypt with that card's `msg_key`
  only. Drop what does not open. Keep the dedupe (message id + STI) and the 3-per-card-per-24h
  limit (`cardOverLimit`), which now matters more: the server deduplicates nothing.
- Save, then `POST /v3/inbox/confirm`, **one inbox per request** (a confirm is a write).
- `403 unknown_inbox` fails the whole request: probe each inbox alone (same idea as the v2
  probe), mark the dead ones `expired`, retry without them.
- A message that card's `msg_key` cannot open is junk and is confirmed (deleted) too, as the
  contract says to drop it: otherwise a flood of junk fills the 200-message page and hides real
  alerts. Messages for an inbox that was not asked about are ignored.
- Usage booleans `first_open_today` / `first_open_this_month` on the first request of a pull,
  as now.

### Chunk 6 — notify, and the app-side sender limit

Cards in state `done` (partner address stored) are sent at once. Cards still `waiting` or
`paired` get a saved alert without an address; it goes out once the pairing is done (decided
2026-12-18, see Q8).

**One Notify tap = one campaign** (one STI, all eligible contacts). On the wire it is one
`POST /v3/notify` per contact (CRYPTO.md §5.5; the server refuses more than one delivery with
`422`, backend `a6bd40a`), each with its own `campaign_id`.

1. Check the sender limit (below) **before** anything is built or sent.
2. Build every request: per contact a fresh message id and nonce, `d` = UTC send date, a new
   random `campaign_id`. Save them all as one **pending send** in the secure store before the
   first request.
3. Send one by one. `200` or `409 campaign_already_used` → that contact is sent: mark it
   notified, drop its request from the pending send. `503 busy` or a network failure → stop;
   the rest stay pending. Retries reuse the saved body and `campaign_id` byte for byte, and run
   every 5 minutes while the app is active, when it comes to the front, and on the next Notify
   tap. Retries stop 7 days after an alert's first request; an alert waiting for a scan is
   dropped 28 days after the tap (inside the 30 days the server keeps used campaign ids). Its
   contacts stay unmarked, so the next Notify includes them. Requests go back to back (Q7).
4. The campaign is entered in the sender log when its **first** request gets `200`/`409`, once.
   Retries of a pending campaign never count again.

**Sender limit** (taken from the old server defaults, `NOTIFY_MAX_CAMPAIGNS_PER_DAY`,
`NOTIFY_MAX_CAMPAIGNS`, `NOTIFY_RATE_LIMIT_DAYS`, `NOTIFY_MAX_CONTACTS_PER_CAMPAIGN` in
`backend` before `49eb14d`; values to confirm in **Q1**):

| Limit | Value |
|---|---|
| Campaigns per rolling 24 hours | 3 |
| Campaigns per rolling 30 days | 6 |
| Contacts per campaign | 100 |

- Stored in the most private form that still works: only the send times of campaigns that got
  through in the last 30 days, at most 6, nothing else (no STI, no contacts, no ids, no count of
  older sends). Expired entries are deleted on every read and write.
- Over the limit: Notify is disabled with the existing "You have reached the limit for
  notifications for now." No retry, no countdown (a countdown says when the earlier sends were).
- Kept in the secure store (the Keychain on iOS), so it survives "Delete my data" and, on iOS,
  a reinstall. On Android a reinstall loses it. The Delete my data text says the notification
  limit stays (**Q2**, decided).
- Only campaigns that got through count; failed attempts don't (**Q1**, decided).
- This is a brake on the honest app only. A modified app or a script calls `/v3/notify`
  directly with no limit. The server-side brakes are the hourly breakers, the recipient hold and
  the receiver's 3-per-card limit. Say so in the README; don't describe the app limit as
  protection against a determined attacker.

Remove `notifyContacts`' v1 body, `resubscribe`, the second campaign, `skipped` handling and the
`429` texts that no longer occur.

### Chunk 7 — Delete my data

Built against backend `dca4526` (CRYPTO.md §5.4–5.5). Order:
1. `setWipePending`.
2. `POST /v3/cards/withdraw` for every card whose pickup secret the phone holds and whose swap is
   not finished (`waiting`, or `paired` before the confirm), one per request. `403 unknown_card`
   = already gone = done. A card the partner has not scanned is reopened by this; one the
   partner has scanned stays burned and the partner's `pickup` returns `{"box": null}`.
3. `DELETE /v3/inboxes` for every inbox the phone knows, in batches of at most 100. A wrong
   secret or unknown id counts 0 and is no error, so a lost answer is resent as it was.
4. `DELETE /v3/devices` **last**, with `inboxes: []` (an inbox listed here that the server cannot
   prove fails the request and deletes nothing).
5. Only after 2–4 succeed: wipe the phone — cards, inboxes, partner addresses, alerts, tests,
   sent log, pending sends, usage flags, device id and credential, install secret, cancelled
   reminders. The sender log stays (Q2). Then `clearWipePending`.
6. Any other failure keeps the marker; `resumePendingWipe` runs the whole erase again at the
   next launch. No per-step progress is kept: every step is safe to repeat (a repeated withdraw
   gets `403 unknown_card`, a repeated inbox delete counts 0, a repeated device delete gets
   `403 device_mismatch`, all treated as done).
7. `403 device_mismatch` on step 4 = already gone = done.

Built 2026-12-18 (`eraseAllData` in `src/matching.ts`, tests in `test/erase_v3.test.ts`). Step 2
withdraws every non-expired card, done ones included, as the backend README asks ("every card
whose pickup secret the phone still holds"): a done card whose partner has not confirmed yet
still holds this phone's box. Also changed: a phone with no card is no longer registered, so
the same push token does not reappear under a new device id right after the delete.

Residual: rows whose secret the phone no longer holds expire after 180 days.

### Chunk 8 — remove v1/v2, guard test, docs

Built 2026-12-18.

- Deleted `src/routing.ts` (the v2 cutover and inbox), `src/crypto/v2.ts`, every v1 and v2 call
  and type in `src/api/client.ts` (the client now holds `/v3` and `GET /health`), `pushIdHash`,
  `encryptionKey`, the v1 and v2.1 encrypt and decrypt helpers, the v1 `DeviceIdentity` and the
  screens' `device` prop, the v2 partner-key and cutover records, `PullStats.keys*`, the "scan
  again" notice and its German, and the tests of all of these (`client_v2`, `contract_v2`,
  `cutover`, `inbox_v2`, `scan_v2`).
- Kept on purpose: the three legacy storage keys (`device`, `v2pk.*`, `cutover.v2`) as names only,
  so the one-time reset can tell an old install from a new one and remove what is left.
- `test/only_v3.test.ts`: a full lifetime (register, scan, pair, collect, notify, retry, inbox,
  health, erase) must make only requests whose whole path matches `/v3/<name>[/<name>]`, or
  `GET /health`; the pattern is tested against look-alikes; and the source is read so that only
  the API client calls `fetch` and names only such paths. `/health` is the one exception to
  "not under /v3": it is the reachability line in Settings.
- The test project's type check had never covered the tests (it inherited the app's `exclude`).
  It does now (`test/tsconfig.json`), with indexing allowed to be undefined.
- README brought into step: the model, what the phone stores and sends, the sender limit, and
  what the design does not hide.

## Things the founders should know (not blockers)

- **The box carries the same `device_id` to every partner.** Two people who both met this
  user and compare their phones see the same `device_id` and learn they share a partner. Anyone
  who holds it can also wake the phone (up to the hold). A per-pairing device id would need a
  server change (several push ids per phone). Worth a decision before release.
- **Burst of requests on Notify.** Ten contacts means ten `/v3/notify` requests from one IP within
  a second. The server stores nothing that links them, but Scalingo's router sees the IP and the
  timing (README "Client IPs"). Spacing them out trades speed for that (**Q4**).
- **The inbox fetch lists all of a phone's inboxes in one request.** Nothing is stored, but
  the server process sees them together for that request. Fetching one inbox per request costs
  more requests and still comes from one IP (**Q5**).

## Questions and decisions

- **Q1 — decided:** 3 campaigns per rolling 24 hours, 6 per rolling 30 days, 100 contacts (300 since 2026-12-29) per
  campaign. A campaign counts when its first request is accepted; unsuccessful ones don't count.
- **Q2 — decided:** "Delete my data" erases the server data and everything on the phone except
  the sender log: cards, inboxes, partner addresses, alerts, tests, sent log, device identity,
  install secret. The sender log stays, in the secure store (Keychain on iOS, so it survives a
  reinstall there), in the form above. The legal duty covers the server's data; to be confirmed
  by whoever handles GDPR.
- **Q3 — decided:** automatic one-time local wipe on phones with v2 data, silently, no notice.
- **Q4 — decided:** back to back. Retry pending sends every 5 minutes while active, at foreground,
  after each inbox check and on the next tap; stop 7 days after an alert's first request.
- **Q5 — decided:** one inbox request with all of the phone's inboxes, after a push or on open.
- **Q6 — resolved:** the backend added `POST /v3/cards/withdraw` and `DELETE /v3/inboxes` and
  renamed its tables (`dca4526`). Chunk 7 above uses them.
- **Q7 — decided: back to back** (2026-12-18). The question was: space out the per-contact notify requests with random delays? The
  backend (README "One delivery per request") says a database copy still shows consecutive
  transaction ids and adjacent rows for back-to-back requests, so "these inboxes got a message
  at the same time" stays visible. Random delays (for example seconds to minutes between sends,
  or a whole send spread over an hour) trade slower alerts for a bit more privacy, and with few
  users there is little other traffic to land in between. Q4's "back to back" was decided before
  this was known.
- **Q8 — replaced (2026-12-29):** the alert now waits with the card on the server (README, "An alert for someone who scans late"). Before that, **decided (2026-12-18):** contacts who have not scanned yet get a saved alert that goes out
  once they have, for 28 days from the tap. The user is told "Your alert is on its way. Anyone
  who hasn't scanned their card yet will get it as soon as they do." rather than nothing (so
  nobody assumes a partner already knows). The limit refusal names the wait: "tomorrow" for the
  day, "in N days" for the month. Open: delivery needs the sender to open the app; background
  refresh (`expo-background-task`) or a silent push on pairing (backend) would close the gap.
