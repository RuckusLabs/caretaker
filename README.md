# Caretaker

[Caregiver check-in](https://ruckuslabs.co/caretaker/) · [Admin sign-in](https://ruckuslabs.co/caretaker/admin.html)

Caretaker runs one household on Arizona time. The web interface is a progressive web app. A Node service stores records in SQLite and handles authentication, timestamps, scheduling, Web Push and delayed email notifications.

## Using the app

1. Sign in as the admin. Under **Caregivers**, add each person's name, phone number and hourly rate. Send their one-time invitation privately. Each caregiver needs a distinct phone suffix. Links expire in seven days. A new invitation or a PIN reset revokes previous sessions and notification subscriptions.
2. Use **Calendar** to assign morning and evening shifts. Select a date and caregiver to see planned tasks, actual hours and completion times. The default hours are 7 AM to 1 PM and 4 PM to 8 PM. A shift can be scheduled at different times within the same Arizona day.
3. Caregivers open their invitation, enter their last four phone digits and choose a four-digit PIN. On a return visit they enter the same digits and PIN. A caregiver can clock in outside their scheduled window. An open shift follows the caregiver across devices and survives sign-out.
4. Tapping a task records server time. Tapping it again clears it while the shift is open. Bath and litter are optional tasks. Their latest completion times appear under **Household** along with shared supply levels and a grocery list. An incomplete checklist never prevents clock-out.
5. **Checklists** edits the default task lists for future shifts. **Hours & pay** uses the rate stored at clock-in and rounds each shift to the nearest hour, with exactly 30 minutes rounded down.

## Notifications

Open the bell on a personal device to enable Web Push. On iPhone or iPad, first add the site to the Home Screen and open it from there. Notifications stay enabled after sign-out until disabled. A caregiver gets assignment changes, a reminder 15 minutes before a planned shift and a clock-out reminder at its end.

The admin receives an in-app alert and optional Web Push for urgent feedback, urgent shift notes, explicit supply requests, stock changing to Low or Out, and a scheduled shift without a check-in after 30 minutes. Open the individual alert to mark it read. Viewing the notification list leaves other alerts unread. After 15 minutes unread, the service queues a generic email to the admin. A missed shift therefore becomes eligible for email 45 minutes after its planned start. The worker checks every 30 seconds and rechecks unread status before releasing email to the delivery job. The message details stay inside the app.

Delivery depends on the host, network, browser permissions, GitHub Actions and Resend. It can be delayed. Use direct contact for emergencies.

## Local development

Use Node 24 or newer and npm.

```sh
npm ci
npm test
npm start
```

Open http://localhost:4781/admin.html for local setup. A fresh local database accepts the first admin registration from the loopback app. The tests use in-memory databases and simulated push and email transports.

## Deployment

The static UI lives at /caretaker/ on the Ruckus Labs site. The root HTML files in this repository redirect old bookmarks. Files under legacy/ and supabase/ describe the retired prototype. Its Supabase data and weekly job are separate from the current app.

- Run server/index.js as a single persistent process. Set PUBLIC_URL to the HTTPS origin of its reverse proxy and WEB_ORIGIN to the static site's origin. Keep the process bound to 127.0.0.1 behind the local TLS proxy. Only set TRUST_PROXY=1 when that proxy controls the final forwarded client IP.
- DATA_DIR must point to a private writable directory outside the published assets. Set SETUP_KEY_FILE to a protected file containing a random bootstrap secret. Remote first-admin registration requires this key. For local provisioning, run scripts/create-admin.mjs with DATA_DIR set, supplying the email and phone via standard input. It creates an owner-only password file once. Transfer it to a password manager and store the secret securely.
- Run `PUBLIC_URL=https://api.example.org node scripts/build-site.mjs dist` and publish the contents of dist/ at /caretaker/. Only the allowlisted assets are copied. The site requests no indexing and includes a 1200 × 630 link preview. It relies on authentication for private data.
- Set PUSH_CONTACT to a valid contact URL or mailto URI. The database stores VAPID keys. Keep them stable when migrating hosts.
- For alerts, set MAIL_KEY_FILE to a separate random secret file. Set matching GitHub Actions secrets CARETAKER_MAIL_KEY, CARETAKER_MAIL_URL (the HTTPS origin plus /api/mail), RESEND_API_KEY and FROM_EMAIL. The service uses an authenticated GitHub CLI to dispatch caretaker-alerts.yml. A manual run defaults to verification only. The verification job has no Resend credentials. Automatic delivery retries with a stable provider idempotency key.
- For a consistent backup use SQLite's online backup command on caretaker.sqlite. Protect backups like the live database. Never publish private settings, passwords, SQLite files or their WAL files.

The production Mac runs a separate installation under its user's Library/Application Support/Caretaker/app via the local.ruckuslabs.caretaker launch agent. Keep the Mac awake, signed in and connected to the internet. Source changes require updating that installation and restarting the service. GitHub Pages deploys the UI from the ruckuslabs.co repository.
