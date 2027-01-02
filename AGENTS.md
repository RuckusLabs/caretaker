# Working on Caretaker

Read [README.md](README.md) for the caregiver and admin workflows. The app serves one household. All schedule dates and displayed times use America/Phoenix, even on a device in another time zone.

## Source map

- Edit the PWA in `public/`. The signed-in shell is in `app.js`. Admin calendar, payroll and profile controls are in `admin.js`. Shared grocery controls are in `groceries.js`. Shared formatting, dialogs and permission prompts are in `common.js`.
- Keep caregiver copy bilingual with `language.js` and shift notices in `messages.js`. Admin screens and admin pushes stay in English. Use `content()` for read-only caregiver text. Translate on-device in `translate.js`, insert results as text and keep the original available. Never translate stored values, identifiers, form submissions or names. Keep care text out of third-party services and persistent translation caches.
- Use `npm run model` for the pinned Spanish model before local translation checks and static builds. Keep the worker and language files on the same origin. Test the Spanish invitation, announcements, stock codes, a missing model and switching back to English.
- `supabase/functions/caretaker/index.js` serves production. `server/http.js` serves local development. Both use `server/api.js` for routing and session boundaries. `auth.js` manages identities and caregiver settings. `care.js` builds role-specific state, applies actions and calculates reports. Enforce permission checks on the server for every action.
- `server/postgres.js` binds SQL parameters on a single PostgreSQL transaction per request. The Edge Function takes a transaction lock for this household and sends Web Push after commit. `server/store.js` provides the local SQLite store. `server/domain.js` holds shared rules. Await database calls, keep queries compatible with both stores and test schema changes with synthetic records. Use server timestamps and integer cents.
- `server/schedule.js` manages weekly series and exceptions. For temporary coverage, change only the requested occurrences. Check the adjacent dates and the next regular rotation. Keep real assignments in the private database.
- `server/completed.js` corrects completed time entries and removes individual occurrences. Check the revision before writing. Preserve original punches for location checks, the rate snapshot and task timestamps. Removed shifts must stay out of reports, household activity, caregiver history and pending location reviews. Keep the exception for a removed weekly occurrence.
- `server/location.js`, `alerts.js` and `mail.js` handle location checks, reminders and email. Treat each caregiver's location, missed check-in and clock-out settings independently. Every caregiver message and nonempty shift note triggers a generic admin push with its inbox ID. Missed check-ins, regular messages and ordinary notes are push and inbox only. Retain event keys and enforce the email allowlist both at enqueue and dispatch. Only urgent, supply and location notices escalate after 15 minutes unread. Use simulated push and mail for tests.
- Keep sessions bound to the device. Clock-out preserves login. Explicit logout, credential changes, archival and inactivity expiry must invalidate the appropriate sessions. Reopen saved logins with `resume=1` to pick up new announcements.
- `server/payroll.js` shares rounding with Hours & pay. Keep the Monday 07:15 Arizona schedule in `caretaker-alerts.yml`, use completed shifts from the prior Monday through Sunday and pin the delivery recipient to the admin. Keep reports and credentials out of logs, preserve stable retry keys and use verification-only checks in production.
- `public/dashboard.js` renders the admin overview and the bilingual handoff. Serve the most recent handoff and unfinished required tasks to active caregivers only. Never copy private notes, payroll, coordinates or past feedback into the handoff. Preserve the separate private note field on older submissions.
- `server/payments.js` records completed shifts in integer cents. Require an admin, one caregiver per batch, current shift revisions and a unique active payment per shift. A reversal targets the exact receipt and shift. Keep paid shifts locked until the record is reversed. Never initiate a transfer or guess whether historical work was paid.
- Saving Low or Out for gloves, diapers or wet wipes uses the same grocery matching inside the stock transaction. Keep the bilingual whole-name aliases in `public/grocery-match.js`.
- Keep all groceries on the shared list until an admin deletes them. Never expire purchased items by age. Unchecking restores the saved sort position and preserves the last purchase date. Filter removed items from reads, updates and reorder validation.
- Use `public/grocery-match.js` for whole-name matching on both sides. Check the current list inside the household write transaction. A match in To buy always takes priority and returns `alreadyNeeded` without changing the row. Otherwise uncheck the most recent matching purchase, preserving the original title, verification time and sort key.
- Show the last bath, litter cleaning, sheet change and completed laundry across the household. Starting laundry and putting it away are separate tasks. Keep the same server timestamps and attribution when switching languages.
- The root HTML files redirect old bookmarks. Keep the retired client and prototype SQL in `legacy/` separate from the current Supabase migrations. Leave the legacy weekly email job disabled.

## Privacy and data

This is a public repository. Use fictional data in tests, documentation and screenshots. Keep personal details, contact information, schedules, home coordinates, session tokens, invitation codes, care records, credentials, SQLite files and backups out of Git and public assets. Avoid logging private API responses. Keep noindex directives and authenticated access in place. Never use live household records as test fixtures.

## Check changes

1. Use Node 24 or newer. Install with `npm ci` when needed. Run `npm test` and `git diff --check`. Cover both user roles, stale submissions and relevant date boundaries.
2. For UI work, run `npm start` against a fresh local data directory without production mail or push settings. Test the affected paths at a small phone width and on desktop, including Cancel, validation and refresh.
3. Update the README for user-facing changes. Update these instructions when the project layout, release steps or data rules change.

## Release

1. Production runs entirely on Supabase, GitHub Pages and GitHub Actions. Follow the [release instructions](README.md#release-changes). Verify the project reference, account and branch before deployment. Keep database changes in new files under `supabase/migrations/`. Back up the private schema before changes. Never reset a production project or point it at a local SQLite file.
2. Preserve the private schema, row-level security and denied browser grants. Caretaker validates its own device-bound sessions. Keep privileged endpoints separate from browser requests. The worker uses Vault and the mail queue uses a separate shared secret.
3. Run all tests, including the PostgreSQL integration test. Deploy compatible Edge Function changes first. Verify production Cron and a recent successful worker HTTP response. Use the workflow's verification-only mode for mail checks.
4. Rebuild the PWA with the HTTPS function base path and matching region. Review the versioned assets, CSP and both sign-in pages in the website repository. Push both repositories when publishing. Wait for GitHub Pages, then verify the live app reaches Supabase without a local service or tunnel.
