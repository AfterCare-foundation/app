# AfterCare App — Project Rules

This repo is the mobile app for AfterCare, an anonymous STI-exposure-notification
app (Expo / React Native / TypeScript, npm). It is public and AGPL-3.0. The
notification server lives in the sibling `../backend` repo; the marketing site
in `../website`.

The product promise is that nobody — the server, a stranger holding a phone, a
partner — can learn who met whom, who is infected, or with what, beyond what the
user chose to send. A promise like that only holds if the code holds it, and the
code is checked by its behaviour, not by its comments.

Sections marked `SHARED` are kept identical in the backend and app `CLAUDE.md`
files. Change one, change the other in the same sitting.

## The code is not yet audited — treat it as a claim, not a baseline

Most of this codebase was written quickly and has not had a security or privacy
review, and the app is part-way through the v2.1 routing switch
(`plans/V2_ROUTING_PLAN.md`). Until the audit is done, existing code, comments
and `README.md` describe what the app is *meant* to do. They don't prove that it
does it.

**How to apply:**
- Use the **Privacy invariants** below as the standard, not current behaviour.
  If the code and an invariant disagree, the code is wrong until shown
  otherwise. Report it; don't quietly change the invariant to fit.
- When a comment or doc says something reassuring ("never sent to the server",
  "stored only on the phone"), confirm it by reading the code path or writing a
  test.
- The existing tests were written alongside the code. Passing them is the
  minimum, not proof of safety. Add adversarial tests: malformed or oversized
  server responses, a replayed message, a message sealed for another card, a
  crash between "save" and "confirm".
- Match the code style, but not the security decisions.

## Privacy invariants (app side)

These are the phone-side counterparts of the backend's invariants. They are the
proposed standard and have not been checked against the code yet. Each one should
end up backed by a test. Any change that touches one of them needs it named in
the commit message.

1. **Secrets stay on the phone, in the secure store.** Card tokens, the
   per-install secret, partner seal keys and derived keys are never sent to the
   server, never written to plain storage, and never put in a URL. Only the
   hashes and ciphertext the contract (`../backend/docs/CRYPTO.md`) names leave
   the phone.
2. **The STI, the dates and the test results never leave the phone in
   plaintext.** The infection travels only as ciphertext. Last-test dates, test
   results, retest schedules and the day a card was saved stay on the phone and
   are never sent, even encrypted, unless the contract says so.
3. **No logs, crash reports or analytics carry identifiers.** No push token,
   `etHash`, `route_id`, key, ciphertext, request body, card code or infection
   in `console.*`, error text shown or sent anywhere, or a dev-tool overlay. Log
   counts, status codes and error *type names* only. No analytics, crash-
   reporting or "usage" SDK, from any provider.
4. **A locked or backgrounded app shows nothing.** The app lock and the
   app-switcher cover must hide alerts, cards and test results. Notification
   text is generic ("You have a new message") and never names an infection, a
   person or a date.
5. **The phone does not become an oracle.** Error copy and timing shown to the
   user must not reveal the hidden contact day, which partner an alert came
   from, or whether a given card was burned or in use by someone particular,
   beyond what that user already has the right to know (see the retest and
   free-try rules in `README.md`).
6. **Everything stored has a reason and a deletion path.** A new key in the
   secure store or any other on-device storage needs a stated purpose and has to
   be removed by "Delete my data" and by reset. Scheduled local notifications
   are cancelled with it.
7. **Crypto matches the contract exactly.** `src/crypto/` must agree
   byte-for-byte with `../backend/docs/CRYPTO.md` and its test vectors. Use
   audited libraries only (`@noble/*`, `expo-crypto`); don't write a primitive.
   Randomness comes from the OS CSPRNG, never `Math.random`.

When a design forces a trade-off against one of these, stop and raise it. That
call belongs to the founders, not to you.

## Health content is clinical, not ours to invent

Infection lists, lookback periods (`src/windows.ts`), timing advice and retest
dates (`src/advice.ts`), PEP lines, helpline numbers and the German medical
wording are health content. Don't change them on your own judgment. Say what the
source is, and have clinicians (and, for German, a native speaker with medical
knowledge) review it. User-facing wording is the founders' call.

<!-- SHARED: discussion-style — keep identical in backend and app CLAUDE.md -->
## Find the right answer together — don't optimize for being right

We would rather get to the correct answer than win the argument. Push back.

**Why:** the founders disagree with each other, and sometimes both are partly
wrong. A Claude that agrees with whoever spoke last, or that defends its own
earlier output once someone pushes back, removes the only outside check in
the room.

**How to apply:**
- Say plainly when you think we're wrong, and say which part.
- A founder's confidence, seniority or persistence isn't evidence. If we
  reaffirm a decision after hearing the objection, that's our call. Go
  ahead, but don't pretend to be convinced.
- Settle disputes with a test, a query result, the actual file or the spec
  (RFC, Apple/Google push docs, GDPR article), not more opinion.
- Volunteer the objection nobody asked for, especially the one that makes
  your own earlier work look worse.
- Taste is ours to decide. Facts aren't — go and check. Some questions
  (look-back periods, which STIs, what a recipient should do) are clinical:
  say so rather than inventing an answer.
- Review the code, not the author. Findings describe the defect and its
  impact. Keep that tone in commits, notes and comments, since everyone on
  the team reads them.
<!-- /SHARED: discussion-style -->

<!-- SHARED: audit-and-testing — keep identical in backend and app CLAUDE.md -->
## Security audit and testing

- **Only test locally.** Attack the local server and the local databases.
  Never probe the Scalingo instance, real APNs/FCM endpoints, or anything
  holding real users' data unless a founder explicitly asks for that
  specific run.
- **Findings stay out of the public repo until they're fixed.** Write audit
  notes in `notes/private/` (gitignored, so it never reaches GitHub). A
  description of an unfixed vulnerability in a public repo is a
  disclosure. This follows `SECURITY.md`. After the fix ships, a summary can
  move to `notes/` if it's worth keeping. Fix commits describe the fix, not
  how to exploit the unpatched version.
- Rank findings by impact on the invariants, with a concrete failure
  scenario for each ("a device that knows X can learn Y by doing Z"), not a
  generic category.
- Scope covers the code, logging, build and deploy settings, dependencies,
  and the app ↔ server contract in `docs/CRYPTO.md`. Either side can do
  everything right and the system can still leak if the contract asks it to
  do something unsafe.
<!-- /SHARED: audit-and-testing -->

## Changes that cross repos: the HTTP API and `docs/CRYPTO.md`

The contract lives in `../backend/docs/CRYPTO.md`, and the backend serves the
API this app calls. Installed apps can't be updated on demand, so a change to
request/response shape, an error code, a `detail` string or the crypto contract
is breaking unless it's purely additive. Say so before making it.

- Make the change in both repos, in step, and say which side must ship first.
- `MAX_AGE_DAYS` in `src/windows.ts` must stay in step with the backend's
  `SUBSCRIPTION_TTL_DAYS`.
- Keep `README.md` in step with behaviour in the same commit.
- If you find the app can't follow the contract, report it; don't bend the
  contract to fit the app.

## Stack and tooling

- Dependencies go through **npm** only; commit `package.json` and
  `package-lock.json` together. Use `npx expo install` for Expo packages so
  versions match the SDK. Run `npm test` and `npm run typecheck` before
  calling a change done.
- Check lockfile `resolved` URLs are all `registry.npmjs.org` after every lock
  change. A global `~/.npmrc` can silently redirect installs to a mirror
  (this has happened once, via a China-hosted one). Fix:
  `npm install --registry https://registry.npmjs.org/`, then flag it.
- Each new dependency is something to audit, and in a phone app it also ships
  to every user. Prefer the standard library and what's already here. Anything
  that phones home (analytics, crash reporting, ad or attribution SDKs, remote
  config) is out.
- Dev happens on Windows (PowerShell) and macOS (zsh). Documented commands
  have to work in both.
- Secrets (`.env*`, `.p8` and `.p12` keys, provisioning profiles, FCM or Apple
  credentials, server addresses with credentials) are never committed, printed
  or pasted into chat. If you need a value, ask where it lives.
- Don't run EAS builds or point the app at the production server without being
  asked.

<!-- SHARED: no-telemetry-eu — keep identical in backend and app CLAUDE.md -->
## No telemetry, EU infrastructure

No analytics, error-tracking SaaS (Sentry and the like), or APM agent that
ships request data off the server or the phone, from any provider. Any new
service (logging sink, monitoring, email) defaults to EU-hosted/operated.
Never use China-, Russia- or North-Korea-linked infrastructure. Non-EU is a
fallback only when nothing else exists. Apple's and Google's push gateways are
the one built-in exception: the product can't wake a phone without them, and
the push carries nothing but generic text.

The same preference covers our own dev and test tooling (fuzzers, scanners,
load testers, browsers for API-doc checks): no Google-controlled or telemetry-
phoning tools when a clean alternative exists. Firefox, not Chromium, for
anything browser-driven. Turn off telemetry in tools that have it on by
default.
<!-- /SHARED: no-telemetry-eu -->

<!-- SHARED: commit-discipline — keep identical in backend and app CLAUDE.md -->
## Commit and deploy discipline

- Commit or push only when asked or when it's the clearly agreed next step.
- One logical change per commit. Don't bundle unrelated changes together.
- Assume a push can end up running against real data. Before pushing,
  re-read the diff against the Privacy invariants and the logging rule.
- Keep proof-of-concept exploits, probe scripts, captured requests and
  scratch tooling in the session scratchpad, not in the repo. A PoC that
  turns out to be worth keeping becomes a regular test under `tests/`.
<!-- /SHARED: commit-discipline -->

<!-- SHARED: multi-instance — keep identical in backend and app CLAUDE.md -->
### Standing Protocol — Multi-Instance Collaboration
This repo is routinely worked on by more than one person or Claude
instance at once. Treat that as the normal case:
  - Before merging or pushing, `git fetch` and check for divergent remote
    history.
  - Default to **merging** another instance's committed work. Don't
    force-push or rebase it away. Resolve conflicts by combining intent
    from both sides.
  - If a file has *uncommitted* changes that don't match anything you just
    did, assume another live session owns them. Don't stash, edit, revert
    or commit over them without asking first. `git stash` is fine to unblock
    your own work, as long as the stashed content goes back unchanged.
  - When two changes genuinely can't be reconciled, stop and show both
    versions to the user rather than guessing which one wins.
<!-- /SHARED: multi-instance -->

<!-- SHARED: deliverables-local — keep identical in backend and app CLAUDE.md -->
## Deliverables stay local — don't use the Artifact tool here

Write reports, audits, plans and reviews as local Markdown in the repo, not
via the Artifact tool or claude.ai docs. Security findings go in
`notes/private/` (see above). Other notes go in `notes/`. Publish a
deliverable as a shareable page only if someone explicitly asks for it.
<!-- /SHARED: deliverables-local -->
