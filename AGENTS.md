# Working on Caretaker

Read [README.md](README.md) for the caregiver and admin workflows. The app serves one household. All schedule dates and displayed times use America/Phoenix, even on a device in another time zone.

## Source map

- Edit the PWA in `public/`. The signed-in shell is in `app.js`. Admin calendar, payroll and profile controls are in `admin.js`. Shared grocery controls are in `groceries.js`. Shared formatting, dialogs and permission prompts are in `common.js`.
- `server/http.js` handles HTTP and session boundaries. `auth.js` manages identities and caregiver settings. `care.js` builds role-specific state, applies actions and calculates reports. Enforce permission checks on the server for every action.
- `server/store.js` opens SQLite and applies migrations on startup. Use additive, repeatable migrations and test upgrades with synthetic older records. Use server timestamps and integer cents.
- `server/schedule.js` manages weekly series and exceptions. For temporary coverage, change only the requested occurrences. Check the adjacent dates and the next regular rotation. Keep real assignments in the private database.
- `server/completed.js` corrects completed time entries and removes individual occurrences. Check the revision before writing. Preserve original punches for location checks, the rate snapshot and task timestamps. Removed shifts must stay out of reports, household activity, caregiver history and pending location reviews. Keep the exception for a removed weekly occurrence.
- `server/location.js`, `alerts.js` and `mail.js` handle location checks, reminders and email. Treat each caregiver's location, missed check-in and clock-out settings independently. Preserve event deduplication, the 15-minute grace period and cancellation checks at dispatch. Use simulated push and mail for tests.
- Keep grocery verification separate from the current checkmark. Unchecking preserves the last verified date. Only admins can remove entries. Filter removed items from reads, updates and reorder validation.
- The root HTML files redirect old bookmarks. The Supabase prototype, legacy client and weekly email job are retired.

## Privacy and data

This is a public repository. Use fictional data in tests, documentation and screenshots. Keep personal details, contact information, schedules, home coordinates, session tokens, invitation codes, care records, credentials, SQLite files and backups out of Git and public assets. Avoid logging private API responses. Keep noindex directives and authenticated access in place. Never use live household records as test fixtures.

## Check changes

1. Use Node 24 or newer. Install with `npm ci` when needed. Run `npm test` and `git diff --check`. Cover both user roles, stale submissions and relevant date boundaries.
2. For UI work, run `npm start` against a fresh local data directory without production mail or push settings. Test the affected paths at a small phone width and on desktop, including Cancel, validation and refresh.
3. Update the README for user-facing changes. Update these instructions when the project layout, release steps or data rules change.

## Release

The source repository, static site and running service are separate. Check the active branches and outstanding changes before publishing. Preserve unrelated work.

1. Before a live schema change, use SQLite's online backup to a private location and verify the backup with `PRAGMA integrity_check`. Compare installed files with the last release before copying changed server or public files to the Mac installation described in the README.
2. Restart the `local.ruckuslabs.caretaker` launch agent to load code and assets. Check the unauthenticated API state endpoint and database integrity. Release compatible API changes before the UI that depends on them.
3. Build with `PUBLIC_URL=https://api.example.org node scripts/build-site.mjs ../ruckuslabs.co/caretaker`, substituting the configured HTTPS API origin. The builder versions the modules and CSS and copies only assets listed in `server/assets.js`. Review the generated diff in the site repository.
4. Push the source and generated site changes to their respective tracked branches. Check the Pages deployment, the public caregiver and admin entry points, and the deployed asset versions. Keep deployments and verification separate from real sign-ins, notifications and schedule edits.
