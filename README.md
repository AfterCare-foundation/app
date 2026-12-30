# AfterCare app

Mobile app for [AfterCare](https://after-care.eu/): anonymous STI exposure notification. People connect by scanning a paper card. Later, if someone tests positive, they can warn their connections without names, phone numbers or an account.

This repo is the **mobile app** (Expo / React Native / TypeScript). The notification server is a separate repo, [AfterCare backend](https://github.com/AfterCare-foundation/backend). Both are open source under [AGPL-3.0](LICENSE).

**Status:** club (paper card) flow only. In development, not production-ready. The app speaks the **v3 matching contract** only (plan: `plans/V3_MATCHING_PLAN.md`, all eight chunks built). Not yet done: a test on real devices with real pushes, and the founders' review of the draft wording. **Don't hand this build to testers before that.**

## v3 matching

The backend now forgets the link between two people as soon as both have scanned a card, swapped contact data and confirmed. The contract is `docs/CRYPTO.md` §5 in the backend repo. The app's plan, chunk by chunk, is `plans/V3_MATCHING_PLAN.md`. Every request the app makes is under `/v3/` (plus `GET /health` for the reachability line in Settings); `test/only_v3.test.ts` fails if any other path appears.

**What the model means for the phone**

- Each install has one **device id** and credential (random, kept in the secure store). The phone registers them with the server together with its push token and language (`POST /v3/devices`: at a new device, when the token or language changes, and at most once a UTC day otherwise). A phone **with no card is not registered**: it has nothing the server needs, and the first scan registers it. After "Delete my data" this also keeps the same push token from appearing at once under a new device id. The token itself cannot be changed on iOS, so a copy of the database from before the deletion and one from after a later scan can still be matched by it. Only what the server accepted is remembered. If the server has lost the device (`403 device_mismatch`, for example after 180 days unseen) the phone makes a new identity and registers that. Partners then hold the old id and can no longer wake it; their messages still wait in its inboxes and are fetched when the app opens.
- Each pairing has its own **inbox** (random id and secret). A card is only a meeting point: each phone leaves a **box** (its device id and inbox id, locked with a key only the two card holders can derive), takes the other's, stores it and confirms. After that the server holds nothing that links the two.
- The server **does not know who sends** a notification: notify carries no sender credential and the server keeps no sender counts. The app therefore carries its own limits, below.
- The app knows which card a message came through (each message names the inbox it landed in). That is by design; only the server must not know.

**Sender limit (app side).** At most **3 campaigns in any rolling 24 hours** and **6 in any rolling 30 days**, and at most 300 contacts per campaign (`src/senderLimit.ts`; the first two are the values the old server enforced). A campaign is one tap of Notify and counts only once its first request was accepted; failed attempts and retries do not count. Over the limit, Notify is refused locally before anything is built or sent.

- The log holds only **whole hours** of the campaigns sent in the last 30 days: no infection, no contacts, no ids, no minutes. Rounding down means a send never counts for longer than its window. Entries more than 30 days away in either direction are dropped, so a wrong clock can lock the user out for at most 30 days.
- It lives in the secure store, so on iOS it survives a reinstall (the Keychain keeps it); on Android a reinstall loses it. **"Delete my data" does not remove it**, so that deleting the data cannot be used to send again at once. The legal duty to erase covers what the server holds about the phone; this is a handful of hours kept on the phone itself.
- This stops only the official app. A modified app or a script can call `/v3/notify` directly. The server's brakes are the hourly circuit breakers, the recipient hold (a phone woken more than 5 times in 24 hours gets one push after an hour) and the receiving app's own limit of 3 messages per card per 24 hours.

**One-time reset.** Data from earlier builds (v1 and v2.1 cards, alerts, tests, identities) cannot be carried over, because the server dropped those tables. The first launch of a v3 build removes it silently, once (`resetOldDataOnce`, marker written last so a crash is retried). Language, app icon and the sender log are kept.

**Scanning and pairing (built).** A scan (or creating a code, which is the first scan) makes a fresh inbox for the pairing, stores it with the card first, then asks the server. The card is `waiting` until the partner scans. The second scanner gets the first one's box at once, stores it, then confirms. The **first scanner is not woken** when the partner scans, so the app asks for the partner's box (`collectPartners` in `src/matching.ts`, one card per request) when it opens, comes to the front, and with the inbox timer. When the server refuses a scan, no card stays on the phone and the empty inbox is removed again. When its **answer is lost**, the server may already have given our inbox id to the partner, so the card and inbox are kept (`joinPending`, not shown as a contact) and the same join is sent again on the next scan of that card or the next inbox check. A code this phone created but never showed is simply dropped; if the partner's box does not open, our box is taken back (`POST /v3/cards/withdraw`) and nothing is stored. A card whose server row is gone (expired after 180 days) is marked expired, and a card that is already paired is never sent again. After both phones confirmed, the server holds no row that links the two, and the card stays burned for a third person.

**Notify (built).** A tap of Notify is one campaign for up to three infections found together, for every contact whose connection has not expired (expired ones are left out and counted). A contact who has **not scanned their card yet** gets an alert too: it is left with the card on the server, still locked, and their scan hands it over.

1. The sender limit is checked first (`SenderLimitError`); nothing is built or saved if it is reached. The daily limit says "You've reached today's limit for notifications. Try again tomorrow."; the monthly one says how many days until a send is allowed again ("Try again in 12 days.", rounded up, so never a day too early). That number tells someone holding the unlocked phone roughly when an earlier send was; the founders accepted that.
2. Each alert is encrypted for its card (`msg_key`, the infection and the UTC date of the tap, kept when the alert goes out later) and **saved on the phone before anything is sent**, with its own campaign id (`send.<id>`, one record per contact). An alert for a partner who has not scanned has no address yet; it is left with the card instead.
3. One `POST /v3/notify` per contact with an address, **back to back** (founders' decision, plan Q7). The request carries the partner's device id and inbox id and nothing about the sender. For a contact who has not scanned, one `POST /v3/cards/alert` leaves the same payload with the card. If the server answers `scanned`, the partner was faster: the app collects their box and notifies them straight away.
4. `200`, or `409 campaign_already_used` (an earlier try of the same alert went through), means sent, and so does `left` from the card route: the card is marked notified and the saved alert is deleted. The campaign enters the sender log when its **first** alert is accepted, once, even if that is days after the tap. Later alerts of the same campaign never count again.
5. `503 busy`, a lost connection, or any other answer that says "try later" stops the send. Everything not yet sent stays saved and is **retried with the same body and campaign id** (never a new one, so a partner is never alerted twice) at launch, when the app comes to the front, after each inbox check (which is when new partners are collected), every 5 minutes while it is open, and on the next Notify tap for the same infection (which reuses the saved alerts). Retries stop **7 days after an alert's first request**; an alert that could be neither sent nor left (an older server) is dropped **28 days after the tap**. Either way its contact stays unmarked, so the next Notify includes them. 28 days keeps every retry inside the 30 days the server remembers a campaign id, so a lost answer can never lead to a second alert. While a campaign was never counted, the sender limit also holds back its alerts.
6. A body the server calls malformed (`422`, `413`) can never succeed and is dropped.

What the user sees after the tap: "Your partners have been notified. Thanks for taking care of them." when every alert went out; "Your alert is on its way. Anyone who hasn't scanned their card yet will get it after they do." when someone has still to scan (also when some went out already); "Your alert is saved. It will be sent as soon as AfterCare can reach the server." when the server could not be reached; "Your contacts could not be reached. Their connections may have expired." when every connection had expired.

**An alert for someone who scans late does not need the sender's phone.** It waits with the card (backend README, "Alerts left with a card") for up to 30 days. The second phone gets it in the answer to its scan, stores it still locked (`held.<id>`) before it confirms, and **holds it back for a random 2 to 24 hours**, so it does not appear at the moment of the scan. Then the phone shows it like any other alert, with its own local notification; the server sends no push for it. **Not held back:** an HIV or mpox alert while prevention can still help (PEP 72 hours, vaccine 14 days). The time counts from the day the *sender* saved the card, which is the latest the contact can have been. That day travels inside the encrypted alert (`by`), only for these two infections and only while the time has not run out; it is never shown. An older contact gets the normal delay, and no line about PEP or a vaccine. All alerts of one card share one delay. "Delete my data" on the sender's phone takes back alerts nobody has collected; on the receiving phone it removes the held ones and their notifications.

The saved alerts hold the partner's address and an encrypted payload, so they are in the secure store and are removed by "Delete my data".

**Delete my data (built).** In Settings. The server first, then the phone (`eraseAllData` in `src/matching.ts`, in the same queue as scans, inbox checks and sends, so none runs in between):

1. `POST /v3/cards/withdraw` for every card whose connection has not expired, one per request. This takes back this phone's box and pickup hash. A card nobody else has scanned can be used by others again; one the partner has scanned stays burned. `403 unknown_card` means already gone.
2. `DELETE /v3/inboxes` for every inbox the phone holds, at most 100 per request.
3. `DELETE /v3/devices` **last**, with `inboxes: []`. `403 device_mismatch` means already gone.
4. Only then the phone is wiped: cards, inboxes, partner addresses, alerts, tests, saved alerts, the device id and credential, the install secret, settings, and scheduled reminders. **The sender log stays** (above), and so does the one-time reset marker (it holds the word `matching`).

Every step is safe to repeat. A marker (`wipe.pending`) is written before the first request and removed after the wipe. If the server cannot be reached part-way, nothing on the phone is deleted, the user is told "AfterCare could not reach the server. Your data will be deleted the next time you open the app." (draft), and the whole erase runs again at the next launch. Rows whose secret the phone no longer holds cannot be removed by any route and expire after 180 days. Partners keep the alerts they already received; new ones from them land nowhere.

**What the phone stores, and what it sends.**

| On the phone (secure store) | Why | Removed by |
| --- | --- | --- |
| `match.device`: device id and credential (random), the token and language the server last accepted | to register and to prove it is the same phone | Delete my data |
| `install.secret`: 32 random bytes | the card's pickup secret derives from it, so nothing per card is stored for it | Delete my data |
| one record per card: the card's code, this phone's inbox id and secret, the partner's device and inbox id, the pairing state | to open the partner's messages and to notify | Delete my data, or removing the card |
| alerts, the "I notified people" log, test results, saved alerts and their taps | what the app is for; saved alerts hold the partner's address and an encrypted payload | Delete my data (saved alerts also expire after 7 and 28 days) |
| `sender.log`: whole hours of the campaigns sent in the last 30 days | the sender limit | **kept** by Delete my data; entries expire after 30 days |
| settings (language, icon), usage flags, the reset marker, the "delete in progress" marker | their own purpose | Delete my data (the reset marker stays: it only says that the one-time reset ran) |

| What the phone sends | To |
| --- | --- |
| device id, credential, push token, platform, language | `POST /v3/devices`; the token is the one thing Apple and Google need |
| a fresh inbox id and secret per pairing | `POST /v3/inboxes` |
| the card's `route_id`, a pickup secret derived from the install secret, and a **box** (device id and inbox id, encrypted with a key only the two card holders can derive) | `POST /v3/cards`, pickup, confirm, withdraw |
| a campaign id, the partner's device id and inbox id, and an encrypted alert | `POST /v3/notify`, one per contact; no sender credential |
| all of its inboxes with their secrets, and two "first open today / this month" flags, when due | `POST /v3/inbox`, then `POST /v3/inbox/confirm` per inbox |

Never sent: the card's code, a name, an infection in plain text, a test result, a date of contact, a location. The infection travels only inside the encrypted alert.

**What the design does not hide** (the founders should know these):

- **The server's router sees IP addresses** (Scalingo); the backend itself neither stores nor logs them. Whether the hosting agreement covers that is a founders' question.
- **A partner knows this phone's device id**, which sits in the box it received, and every partner of the same phone holds the same one. Two partners who compare notes can tell they met the same phone. The inbox ids differ per pairing, so they cannot link their own inboxes.
- **Alerts for one tap go out back to back**, so a copy of the server's database can show several inboxes receiving a message at the same moment (plan Q7: left as decided).
- **The sender limit stops only the official app**; a script can call `/v3/notify` directly. The server's own brakes are hourly circuit breakers, which one script can also use up (see the backend note on this).
- **An alert left with a card expires after 30 days.** A partner who scans later than that does not get it, and the sender is not told.
- **Rows whose secret the phone no longer holds** (after a lost install secret, say) cannot be removed by any route and expire on the server after 180 days.
- **iOS keeps the push token across "Delete my data"**, so a copy of the database from before the deletion and one from after a later scan could be matched by it.

## What the app does

- **Scan a code**: scan or enter a connection code from someone's card or phone. On Home, **I hooked up** opens it, with **Show my code instead** on the same screen; the camera starts with the screen and reads a code by itself, with a light button and **Enter code instead**. The camera fills the screen and a code is read anywhere in it (`src/scanRules.ts` decides which codes are taken). The screen says that nothing is saved. At the first AfterCare code the camera and its picture are gone and **Code scanned** appears, with **Done** and **Scan more**. **Scan more** is for a stack of cards: the camera then stays on from code to code until **Done**; other QR codes get a hint and are never sent anywhere. No photo or video is taken. The camera also goes off on the enter view, after a minute without a scan, and when the app is left; after that only a tap starts it again. The build asks for no microphone permission.
- **A card scanned with the phone's own camera**: the card's link opens the app, which adds the code and shows **Code scanned**, without using the camera. If the app is locked, Face ID comes first. Without the app, the link opens the website. For this iOS needs `associatedDomains` in `app.json` and the file `/.well-known/apple-app-site-association` on `after-care.eu` (website repo). Expo Go does not support it, so test it with a TestFlight build. Android is not set up yet.
- **Show a code**: show your own code to be scanned.
- **Notify partners**: after a positive test, warn the people you connected with. One question per screen: up to three infections, then, for each, the date of your last negative test (the date saved on the phone is offered, and changing it saves the new one; a date you pick also fills in for the others that have none; a confirmation asks if the dates are right). Each contact gets one alert that names only the infections whose period they fall into. The app works out whom to notify from that and sends the alerts straight away, one request per contact; if the server is busy or unreachable, the alert is saved on the phone and tried again (see the v3 section). You check a preview of what they will see on the confirmation screen.
- **App lock**: in an installed build (TestFlight, store) the whole app is behind Face ID, Touch ID or the phone code. It is asked once when the app opens and once when it comes back to the foreground after more than a minute away (`LOCK_AFTER_MS = 60_000` in `src/lockPolicy.ts`), whatever screen was open; a quick switch to another app and back asks nothing, and on iOS permission dialogs never count. While locked the screen shows only the large logo (the plain "A" icon when the Discreet icon is chosen); the prompt appears by itself and tapping the logo asks again. It is the system prompt; AfterCare stores nothing and has no app password. While the app is not in the foreground a plain cover hides it from the app switcher. On iOS the cover stays away while a system question the app asked is on the screen (`duringSystemPrompt` in `src/systemPrompt.ts`), and web links open over the app (`src/openWeb.ts`, needs a new build), so neither looks like leaving. Mail and phone links do leave the app. A phone with no code is warned ("set a device passcode") and nothing is locked. It locks only when there is something to protect (a card, an alert or a sent notification), so a fresh install opens without a Face ID prompt. Expo Go is never locked. It needs a new build, because it adds `expo-local-authentication` and the Face ID usage text.
- **Alerts**: if someone you connected with reports an infection, the app shows an alert. Several contacts reporting the same infection make one unread alert, about the contact that asks for more: one where PEP or a vaccine is still possible, otherwise the most recent (`asksForMore` in `src/incoming.ts`). Once seen, an alert waits on the To-do tab until it is resolved. If you have already notified contacts about the same infection and the card behind the alert was scanned before that notification (`src/alertRules.ts`), nothing is asked of you: Home shows "No action needed" with a line saying the contact appears to be from before your positive test, without the test finder or retest reminders, and the alert never joins the To-do list. The push itself still arrives, because the server cannot know. The alert card is short: who reported what, and "Get tested when you can". Only for HIV and mpox it adds one line about PEP or a vaccine while the 72-hour or 14-day deadline can still be met (`pepLine` in `src/advice.ts`). The rest of the timing advice is not shown on it. When a retest is due, the phone raises an ordinary unread alert (`raiseDueRetests` in `src/flows.ts`, on open and when the app comes to the front): a card on Home marked as a follow-up ("Time to get tested again": "This follows the alert about <infection>. One test soon after contact can miss an infection, so get tested again when you can, even if you already have.", the same for everyone), with the "Need a test?" block and no "I've been tested recently" button, dated at the scheduled reminder time and carrying the original alert's encrypted payload. An alert and its retests are one item on the To-do list. A retest alert has no retests of its own. The phone also schedules a local notification for it (`src/reminders.ts`, same generic text as a real alert push: "You have a new message. Open the app to read it."). Nothing goes to the server. Each opened alert gets a random delay of 0 to 72 hours, chosen when it is opened, that is added to the reminder times, so the time does not give the contact day away. Reminders never fire before 10:00 or after 20:00 local time. Deleting data and resetting the install cancel the notifications. So does notifying partners about the same infection afterwards: someone who tested positive does not need a retest (`settleRetests` in `src/flows.ts`; an unread retest alert is not deleted, it stays on Home as "No action needed" until the user presses Done, and so does one that a covering test makes unnecessary). It is worked out on the phone from the day the card was saved, when the alert is opened. That date is never shown and never sent to the server, and the alert text carries no retest date.
- **Every recommendation says why.** AfterCare is not a medical service, so a clinician must be able to read the reason and check it: which test and date, and whether it was late enough after the contact (`coveredReason` in `src/testRules.ts`). The reasons never say when the contact was. A negative test from the day an alert arrived or later gets one text for everyone ("If the contact was very recent, a test can miss an infection"), whatever the contact day. The one exception is roughly when: "in the last few days" (HIV) and "in the last two weeks" (mpox), because a clinic needs it to decide about PEP or the vaccine.
- **I've been tested recently**: on an alert, enter the date and result of your latest test for that infection (`src/screens/TestedScreen.tsx`, calendar in `src/components/Calendar.tsx`, our own, so it looks the same on Android; any past date can be entered; after the free try a date from before the alert arrived is refused with a message and the item stays; the arrival date is visible to the user, so the refusal reveals nothing). The phone keeps only the newest result per infection, on the phone only, never sent to the server, and uses it to decide how alerts are treated (`src/testRules.ts`): a test taken on the day the alert arrived or later always clears it (a positive, or a negative: "No action needed", no test finder), because that date is visible to the user and the test is necessarily after the contact, so it says nothing about the contact day. A positive, or a negative taken after the infection's window (`windowPassed`), ends the retest reminders; any other clearing test leaves them running, and the user is not told. Only one entry can clear an alert, so whether a retest follows is one yes/no about the contact day at most. Each exposure gets one free try, the first test entered on it, which may be dated before the alert arrived. It is judged once against the hidden contact day (`judgeEntry`): a positive after the contact, or a negative after the infection's window (`windowDays` in `src/advice.ts`), clears it; anything else does not (a test on or before the contact day, or a negative too soon after it). The alert then stays on the To-do list ("Still needs a test", with its last test), the card keeps the normal advice and test finder plus the line "Your test on <date> does not clear this alert. Get tested when you can." (it does not say why), and the row takes another test dated from the arrival day, which clears it. A retest alert is marked as one ("Time to get tested again"), has no "I've tested recently" button, never gets the free try, and accepts only tests from the day it arrived. A covering test closes the exposure only until a retest alert arrives; the retest then shows on the To-do list again. Each alert is judged against tests once (when it arrives, or by the first entry accepted on it) and keeps that result (`testCheck`), so changing dates can never be used to find out the contact day. The card then shows "Last test: <date>" instead of the button. The entry is confirmed with an "Is this right?" dialog. Settings has "Delete my test results" for a wrong entry; it affects new alerts only. There is no list of test results: only the latest per infection is kept.
- **To-do** (`src/screens/TodoScreen.tsx`, rules in `src/todo.ts`): one item per exposure that still needs action: an alert you have seen, not marked "No action needed", not covered by a test and not removed. The tab shows a count. While an item is open and no alert is unread, Home says "You have an open alert" instead of "No new alerts", and the test form reached from the list shows the alert's advice, the HIV helplines and the test finder above it. The PEP or vaccine line shows on Home, on the row's screen and as a short note on the row for as long as its deadline can still be met (`openPepLine` in `src/todo.ts`). An item shows the infection, when the alert arrived (never the contact day) and "Not tested yet" or "Last test: <date>", with "I've been tested recently" while no test has been entered on it. A row says "Not tested yet" ("Retest: not tested yet" when its newest alert is a retest; "Still needs a test" after a test that did not cover it) and when the last alert arrived ("Reminder received <date>" for a retest); tapping it opens the test form. Tapping anywhere on a row does the same as its circle; "Remove from list" is at the bottom of the test form. A covering test takes the row off the list with the tick animation, a too-early negative leaves it there with its date (it takes another, later test), and a positive result offers Notify partners. The row shows the newest stored test for the infection. **Remove** (with a confirmation) closes it without a result and stops its retest reminders. An alert and the retests raised after it are one item.
- **Test finder**: an alert points to the European Test Finder. The same link is on Info, which is always there.

Keys and connection codes stay on the phone (in the secure store). Only hashes and encrypted payloads are sent to the server. The cryptographic contract is documented in the backend repo (`docs/CRYPTO.md`, §5 for v3); the app side is in `src/crypto/` (`v3.ts`: the keys, the box and the messages; `contract.ts`: the padded message and the card code).

### How the matching code works, and why

- **Derived, not stored.** From the card's code and a random per-install secret the phone derives the card's `route_id`, pickup secret, match key and message key on demand (HKDF, `src/crypto/v3.ts`). Only the card record itself is stored. *Why:* less secret material at rest, and the server sees a route and a pickup secret, never the card.
- **One queue.** Registration, scanning, the inbox pull, notify and the erase run one at a time in `src/matching.ts`, so cards, flags and saved alerts never see a lost update. *Why:* a scan and a pull racing could mark a just-scanned card expired.
- **Store, then confirm.** A partner's box is saved before it is confirmed, and messages are saved before `/v3/inbox/confirm`. *Why:* the server deletes on confirm, so a crash in between would lose the contact or the alert for good. A card's inbox is also saved before the server hears of it, so a crash leaves an inbox that is removed again, not a pairing nobody can open.
- **Usage flags.** `first_open_today` and `first_open_this_month` go on the first inbox request of a pull, only when due, and are saved right after the request that carried them answers 200. *Why:* the phone does the deduplication, so the stats count days, not opens.
- **Expired cards.** If `/v3/inbox` answers 403, the app probes each inbox alone, marks only the ones that answer 403 as expired and retries. *Why:* one card older than 180 days must not stop every alert.
- **Junk is deleted too.** A message no card can open is confirmed (deleted) like the others. *Why:* otherwise a flood of junk into one inbox would fill the page and block real alerts.
- **Error wording** the user sees is all in `src/errorCopy.ts`, with German in `src/i18n/de.ts`. The founders still decide the wording.

## Who gets notified

Notify never asks "who". The infection and the date decide, and the rules are in `src/windows.ts`:

- With a date (last negative test): contacts saved since that day **and before it for as long as a test can miss the infection** (`windowDays` in `src/advice.ts`: gonorrhoea and chlamydia 14 days, HIV 45, syphilis 84), but never further back than the infection's standard lookback. An infection without such a figure (mycoplasma, mpox, hepatitis and the other infections after them) gets the standard period: the test rules nobody out. The screen says which rule applied, with the number of days. One question on the Info page names the main guidelines (`src/sources.ts`); every rule with its source is in [docs/medical-sources.md](docs/medical-sources.md). Subtracting them from the test date to choose contacts is our own reasoning.
- Without a date: a per-infection lookback counted back from today. The periods come from the German STI Society (DSTIG) and the IUSTI 2024 European partner-management guideline. Each value in `LOOKBACK_DAYS` names its source, and the links are in that file.
- Contacts already told about the same infection are skipped, and at most 300 contacts go in one send, the newest first. With more, the last screen before sending says so and asks to send again, which reaches the rest. That screen also asks for cards not scanned yet: their owners could not be told.
- Nothing is scheduled. The app sends each alert as soon as you confirm, and tries again only for alerts the server could not take. When a test becomes reliable is for the recipient's clinic to say.
- Herpes and HPV are not offered, because neither guideline recommends notifying past partners for them.

The server keeps each code for **6 months** (180 days), so contacts older than that can't be reached. `MAX_AGE_DAYS` in `src/windows.ts` must stay in step with the backend's `SUBSCRIPTION_TTL_DAYS`.

The infection list, lookback values and the timing advice in `src/advice.ts` is health content. Have them reviewed by clinicians before changing them.

## Requirements

- Node.js 20 or newer and npm
- The **Expo Go** app on your phone (App Store / Google Play), and/or Xcode (iOS Simulator) or Android Studio (emulator)

## Setup

```bash
npm install
```

### Pointing the app at a server

The app talks to the AfterCare backend. By default it uses `http://127.0.0.1:8000` (see `src/api/client.ts`). To use another server, for example a hosted dev one, create a git-ignored `.env.local` in this folder:

```bash
EXPO_PUBLIC_API_URL=https://your-dev-backend.example.com
```

Restart Metro after changing it (`npx expo start --clear`). `.env*` files are git-ignored, so don't commit server addresses or credentials.

**Plain http is for development only.** A development build (`__DEV__`) may use `http://`, so a backend on your own machine works. Every other build refuses any address that is not `https://` and sends nothing (`src/api/client.ts`): the requests carry the device credential and the inbox and pickup secrets. A build on EAS has two more locks (`app.config.js`, which Expo reads next to `app.json`): cleartext traffic on Android and the iOS localhost exceptions are switched off, and the build **stops with an error unless `EXPO_PUBLIC_API_URL` is set to an https address in the EAS environment** (set it as an EAS environment variable for the `preview` environment; don't put the address in `eas.json` or in git if it is not public). `test/transport.test.ts` covers the refusal.

To run the backend locally, follow the backend repo's README. A real phone can't reach `127.0.0.1` on your computer, so for phone testing use a hosted dev server or your computer's LAN address.

## Run and test with Expo Go

```bash
npm start
```

This starts Metro and prints a QR code. Then pick one:

### On a real phone

1. Install **Expo Go** and open it.
2. **Same Wi-Fi as your computer:** scan the QR code (iOS: the Camera app; Android: Expo Go), or enter `exp://<your-computer-LAN-IP>:8081` manually.
3. **Different network, or Wi-Fi that blocks device-to-device traffic** (office, guest, firewall): use a tunnel instead.

   ```bash
   npm install -g @expo/ngrok   # one time
   npx expo start --tunnel
   ```

   Open the printed `exp://….exp.direct` link in Expo Go. The link changes on every start. Keep the dev server running and the computer awake while testing.

The camera is needed for scanning cards. Allow the permission when asked. Without a camera you can paste a code instead.

### iOS Simulator

```bash
npm run ios
```

or press `i` in the Metro terminal. The simulator has **no camera**, so scanning only works by pasting a code.

### Android emulator

```bash
npm run android
```

or press `a` in the Metro terminal.

### Trying a full flow

You need two installs (two phones, or a phone and a simulator), one acting as each person:

1. On device A open **Show a code**. On device B open **Scan a code** and scan (or paste) it.
2. On device A choose **Notify partners**, pick an infection and a date, check the preview and confirm.
3. Device B gets an alert within a few seconds. The app polls the server while it is open.

### Troubleshooting

- **App won't open or shows a red error screen:** shake the device (or press `r` in Metro) to reload. If Metro seems stuck, run `npx expo start --clear`.
- **"Cannot reach server":** check `EXPO_PUBLIC_API_URL`, that the server is up, and that the phone has internet.
- **Phone can't find the LAN address:** a firewall or VPN may be blocking it. Use `--tunnel`.
- **Tunnel fails to start:** install `@expo/ngrok` (see above) and try again.
- **Changes don't show up:** Fast Refresh sometimes stalls. Reload the app, or close Expo Go and reopen the project link.

## Scripts

| Command | What it does |
| --- | --- |
| `npm start` | Start Metro / Expo dev server |
| `npm run ios` / `npm run android` | Start and open in a simulator / emulator |
| `npm test` | Unit tests (the v3 contract vectors, the v3 client, registration, pairing, inbox, notify, the sender limit and Delete my data against a model of the server and an in-memory store, the guard that the app calls only `/v3/`, notify windows, timing advice) |
| `npm run typecheck` | TypeScript check for the app and for the tests (the tests are checked with the same settings, except that indexing may be undefined) |

Run `npm test` and `npm run typecheck` before sending changes.

## Project layout

```
App.tsx            navigation and app-level state
src/screens/       Home, Add (Scan), Create (Generate), Notify, Tested (last test), To-do, Info, Settings
src/components/    shared UI (buttons, panels, logo, exposure card)
src/crypto/        hashing and encryption (must match the backend contract; v3.ts is the keys, boxes and messages, contract.ts the padded message and the card code)
src/storage/       secure on-device storage
src/api/           server client (typed /v3 calls and the health check)
src/matching.ts    the v3 flows through one queue (loads under plain Node, so it is tested): registration, pairing, inbox, notify, retries, Delete my data
src/senderLimit.ts the app-side sender limit (3 per 24 hours, 6 per 30 days, 300 contacts per campaign)
src/scanRules.ts   which scanned codes are taken
src/incoming.ts    what is saved and what is dropped when messages arrive (repeats, the per-card limit, junk)
src/errorCopy.ts   every sentence shown for a server error or a refused send
plans/             V3_MATCHING_PLAN.md: the v3 switch, chunk by chunk (V2_ROUTING_PLAN.md is its history)
src/sti.ts         list of infections shown in the app
src/windows.ts     which contacts to notify, lookback periods and their sources
src/testRules.ts   whether a recorded test covers an alert (once per alert)
src/advice.ts      timing advice and retest dates (one table per infection, with sources); the alert card shows only the PEP line
test/              unit tests
```

## Push notifications

iOS builds from EAS (`eas build --platform ios --profile testflight`) use real push through `expo-notifications` and the native APNs token (`src/push.ts`). Expo Go and Android keep a stub push token, because real push needs a build with the push entitlement, and ask the server's mailbox on a timer while the app is open. Android (FCM) is not set up. Don't commit Apple or Google credentials.

- **Permission:** iOS asks when the user first scans a code (`subscribeToCard`), not at launch. A short message explains why first, because iOS shows its own prompt only once. If notifications are off for AfterCare, Home shows a banner that opens iOS Settings. It is rechecked when the app comes to the front.
- **Mailbox:** a push is only a wake-up with generic lock-screen text. The messages wait on the server (30 days). The app calls `POST /v3/inbox` with all its inboxes (one request for up to 100) when it opens, comes to the front, or a push arrives or is tapped. Each message names the inbox it landed in, so only that card's key is tried. A message is saved on the phone, and only then confirmed (`POST /v3/inbox/confirm`, one inbox per request). A message its card cannot open is junk (only someone who knows the inbox id but not the card can send one) and is deleted too, so a flood of junk can never fill a page and hide a real alert. An inbox the server no longer knows is found by asking about each inbox alone, and its card is marked expired. See `pullInbox` in `src/matching.ts`; what is saved and what is dropped (repeats, the 3-per-card-per-24-hours limit) is in `src/incoming.ts`.
- **Dismissed pushes:** nothing is lost, because the ciphertext is in the mailbox, not in the push.
- **HIV helpline:** an open HIV alert shows a "Want to talk to someone?" block above the "Need a test?" block (`HelplineBlock` in `src/components/ExposureCard.tsx`): the Deutsche Aidshilfe number 0180 33 19411, the Berliner Aids-Hilfe 030 19411 and a link to the Gay Health Chat (gayhealthchat.de), with their opening hours. The buttons only open the dialer or the browser; nothing is sent and no location is read. No call costs are written, because they can change; check the numbers and hours against aidshilfe.de and berlin-aidshilfe.de before each release.
- **Language:** English and German (`src/i18n/`). `t("English text")` looks the text up in `src/i18n/de.ts` and falls back to English; dates use `dayMonth`. A fresh install follows the phone's language; Settings has a Language dropdown (English or Deutsch) whose pick is stored on the phone. The German medical wording must be reviewed by a native speaker with medical knowledge before release. The server picks the language of the lock-screen push from an optional `lang` ("en" or "de") sent with `/subscribe`, `/update-push-id` and, when the language changes, `syncLanguage` in `src/flows.ts` (an update with old and new id equal). The server never returns or logs it.
- **Token changes:** `registerDevice` in `src/matching.ts` sends the token and language with `POST /v3/devices` at launch, whenever the OS reports a new token or the language changes, and at most once a UTC day otherwise. Only what the server accepted is remembered, so a failure is retried at the next launch. Without a real token (Expo Go, notifications off) a stable stub is sent.
- **Code in use:** a card holds two phones, then it is burned. `409 code_in_use` on a scan is a final answer: no card is stored, the scan screen shows "This code is already in use." and does not send that code again (`refusedRef` in `src/screens/ScanScreen.tsx`). A card this phone already holds and is still waiting for its partner is sent again with the same inbox; a paired card is not sent again.
- **Notify:** see "Notify" in the v3 section: one request per contact, the sender limit, saved alerts and retries.
- **Reinstall:** codes live only on the phone. On Android they go with the app; on iOS the Keychain keeps them after the app is deleted (confirmed on TestFlight: to-do item and notifying a scanned partner both worked after a reinstall). A new phone starts fresh (`THIS_DEVICE_ONLY`). The Info FAQ matches this. The app cannot warn before it is deleted. The aim is that codes survive a reinstall on both platforms; a warning is added only if that cannot be done. "Delete my data" in Settings removes everything on the phone except the sender-limit log (see the v3 section).

## Security

Please don't report vulnerabilities in public issues. See [SECURITY.md](SECURITY.md).

## License

[AGPL-3.0](LICENSE)
