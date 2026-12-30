# Caretaker

[Caregiver check-in](https://ruckuslabs.co/caretaker/) · [Admin sign-in](https://ruckuslabs.co/caretaker/admin.html)

Caretaker runs one household on Arizona time. The web interface is a progressive web app. A Node service stores records in SQLite and handles authentication, timestamps, scheduling, Web Push and delayed email notifications.

## Using the app

1. Sign in as the admin. Under **Caregivers**, add each person's name, phone number and hourly rate. Send their one-time invitation privately. Each caregiver needs a distinct phone suffix. Links expire in seven days. A new invitation or a PIN reset revokes previous sessions and notification subscriptions.
2. Use **Calendar** to assign morning and evening shifts. Select a date and caregiver to see planned tasks, actual hours and completion times. The default hours are 7 AM to 1 PM and 4 PM to 8 PM. A shift can be scheduled at different times within the same Arizona day. Choose **Repeats → Weekly**, select weekdays and optionally set an inclusive end date. Switch to **Week** to see both shifts side by side. Edit or remove a single date or apply the change to that date and following shifts in the series. Earlier work and individual exceptions are preserved.
3. Caregivers open their invitation, enter their last four phone digits and choose a four-digit PIN. On a return visit they enter the same digits and PIN. A caregiver can clock in outside their scheduled window. An open shift follows the caregiver across devices and survives sign-out.
4. Tapping a task records server time. Tapping it again clears it while the shift is open. Bath, bed sheets and cat litter can be logged as needed. By default, baths are due on Sunday and Wednesday, and sheet changes on Monday and Wednesday. At clock-in, one popup lists any of these scheduled tasks still due. Earlier completions that day count toward the checklist and keep the original caregiver’s name and timestamp. Everyone signed in can see the most recent bath and litter cleaning under **Household**, including the caregiver’s name, date and time. The **Clean cat litter box** and **Give a bath** items in a custom checklist update those same records. Each shift still needs its own litter check. Undoing a check restores the previous completion. An incomplete checklist never prevents clock-out.
5. Under **Checklists → Care reminders**, select the days for each task or clear all days to make it optional. Changes to the reminders and shift checklists apply at the next clock-in. **Hours & pay** uses the rate stored at clock-in and rounds each shift to the nearest hour, with exactly 30 minutes rounded down.

## Shared grocery list

Under **Household → Grocery list**, tap **Reorder** when at least two items are still needed. Drag the handles or use the up and down arrows, then tap **Save order**. Admins and caregivers share the order. Cancel leaves it unchanged.

New items go to the top. Checking an item saves the server time and shows **Last verified** with the Arizona date for everyone. Purchased items stay below the active list for seven days. Unchecking restores the item to its saved position and keeps its verification date. Checking it again updates the date. For older entries, Caretaker uses a saved purchase time when available.

Admins can tap the trash icon beside a needed or purchased item and confirm **Remove** to take it off the list for everyone. Other items keep their positions. If someone removes, checks off or reorders an item during a reorder, Caretaker checks for conflicts and refreshes the list.

## Daily review and location

Choose **Calendar → Day** or **View full day** on a selected date. Each shift shows its scheduled hours, actual times, notes, unfinished tasks and completed items. The arrows step through adjacent days.

### Correct a completed shift

Admins can select a date in **Calendar** or expand a completed entry under **Hours & pay**.

- **Edit shift** lets you correct the clock-in time, clock-out date and time, and notes. The clock-in date, caregiver, shift type, hourly rate, checklist timestamps and location readings stay as recorded. The app marks the shift as edited, shows the original times in the editor and recalculates pay. For an overnight shift, choose the actual clock-out date. Hours cannot overlap another shift for that caregiver or extend into the future.
- **Remove shift** asks for confirmation. It removes that occurrence from the calendar, caregiver history and pay totals. The checklist no longer contributes to household history or same-day reminders. The rest of a weekly series stays in place. No new missed check-in is generated. Any queued location or missed check-in email for that occurrence is canceled. Urgent messages are preserved.

Removed shifts and grocery items remain in the private database. There is no undo in the app. If someone else changes a shift while you edit it, refresh and review the latest details before trying again.

### Location checks

Location checks are on by default. To exempt a caregiver, open **Caregivers → Edit**, turn off **Location checks** and save. The same switch is available when adding a caregiver. The app skips location prompts, readings and location alerts at both clock-in and clock-out. The daily view shows **Location off**. Previous readings stay in the shift history. Missed check-ins and shift reminders still work.

Under **Home location**, an admin enters a private pin or uses their current location while on site, then sets a radius in miles. When checks are on, the caregiver can share a single device reading at clock-in and clock-out or continue without one. Clock times are recorded independently of location permission, accuracy and network delays collecting that reading. There is no continuous location monitoring.

The admin can tap the result beneath a clock time to see distance, radius, reported accuracy and coordinates. A reading whose accuracy overlaps the boundary is uncertain. An in-range reading indicates proximity. It cannot prove someone is inside the home. Missing readings, denied permission and admin clock-outs are labeled separately. The first home setup compares any existing unclassified readings. Later changes preserve previous results.

Exact coordinates stay with the shift in the private database and its backups. Only the admin can retrieve them from the app. They are excluded from calendar summaries, payroll reports, notifications and email.

## Announcements

In **Announcements → New announcement**, check one or more names under **Show to**. Use **Select all** to start with the whole roster, then uncheck anyone you want to leave out. **Clear all** resets the selection. Check the count, enter a message and post it. Only the selected caregivers will see it at their next sign-in, including their first sign-in if they are still setting up. Each person acknowledges it independently. Adding someone to the roster later does not add them to an existing announcement. A current session will not be interrupted. Posting an announcement does not create a push alert or email.

**One time only** is the default. After **Got it**, the message stops on all devices. Choose **Every sign-in** to repeat until you end the announcement. **Got it** then dismisses it for that login and records the latest acknowledgement. Closing without acknowledging skips the message for this login only. Messages appear oldest first, before shift reminders.

Tap the frequency with the pencil on an announcement to change it. Turning on repeats includes people who already acknowledged it, starting at their next login. Switching back to one time keeps past acknowledgements. **End announcement** stops future delivery.

## Notifications

Under **Caregivers → Edit**, each profile has two independent switches. Both are on by default.

- **Missed check-in alerts** notify the admin after 30 minutes. Turning this off also cancels any missed check-in email still queued for that caregiver. The calendar still shows missed check-ins.
- **Clock-out reminders** notify the caregiver when the shift ends and again 15 minutes later if they are still clocked in. This also applies to unscheduled shifts.

Turning either switch back on resumes future reminders without sending old ones. Neither switch changes location checks, schedule updates, pre-shift reminders, urgent feedback or supply requests.

Open the bell on a personal device to enable Web Push. A short explanation appears before the device permission prompt. Choosing **Not now** leaves notifications off. The location prompt at each clock event also explains why a reading is requested and lets the caregiver continue without sharing. On iPhone or iPad, first add the site to the Home Screen and open it from there. Notifications stay enabled after sign-out until disabled. A caregiver gets assignment changes, a reminder 15 minutes before a planned shift and a clock-out reminder at its end. If still clocked in 15 minutes after the end, the caregiver gets one follow-up. Unscheduled shifts use the default end time. These reminders never clock anyone out automatically.

The admin receives an in-app alert and optional Web Push for urgent feedback, urgent shift notes, explicit supply requests, stock changing to Low or Out, and a scheduled shift without a check-in after 30 minutes. Each caregiver clock-in and clock-out also triggers an admin alert if the device is outside the configured radius or no usable location is received. The app distinguishes skipped sharing, denied permission, failed readings and timeouts. A reading that overlaps the boundary stays uncertain. If the device disconnects before sending a reading, the server waits one minute, then alerts on its next check. Admin-assisted clock-outs are exempt. These checks apply to new clock events only.

Open the individual alert to mark it read. Viewing the notification list leaves other alerts unread. After 15 minutes unread, the service queues a generic email to the admin. A missed shift therefore becomes eligible for email 45 minutes after its planned start. The worker checks every 30 seconds and rechecks unread status before releasing email to the delivery job. The message details stay inside the app.

Admins can delete an individual alert from the bell menu or its detail view. Confirming removes it from the inbox across devices and cancels email still waiting in the queue. Email already released for delivery cannot be recalled. The database keeps the original record and event key so the same alert cannot recur. Shift and supply records are unaffected.

Delivery depends on the host, network, browser permissions, GitHub Actions and Resend. It can be delayed. Use direct contact for emergencies.

The [app icon](docs/app-icon.md) is used for the home screen, browser tab, app header and Web Push.

## Local development

Use Node 24 or newer and npm.

```sh
npm ci
npm test
npm start
```

Open http://localhost:4781/admin.html for local setup. A fresh local database accepts the first admin registration from the loopback app. Tests use in-memory or temporary SQLite databases and simulated push and email transports. See [AGENTS.md](AGENTS.md) for the code map, data handling rules and release checks.

## Deployment

The static UI lives at /caretaker/ on the Ruckus Labs site. The root HTML files in this repository redirect old bookmarks. Files under legacy/ and supabase/ describe the retired prototype. Its Supabase data and weekly job are separate from the current app.

- Run server/index.js as a single persistent process. Set PUBLIC_URL to the HTTPS origin of its reverse proxy and WEB_ORIGIN to the static site's origin. Keep the process bound to 127.0.0.1 behind the local TLS proxy. Only set TRUST_PROXY=1 when that proxy controls the final forwarded client IP.
- DATA_DIR must point to a private writable directory outside the published assets. Set SETUP_KEY_FILE to a protected file containing a random bootstrap secret. Remote first-admin registration requires this key. For local provisioning, run scripts/create-admin.mjs with DATA_DIR set, supplying the email and phone via standard input. It creates an owner-only password file once. Transfer it to a password manager and store the secret securely.
- Run `PUBLIC_URL=https://api.example.org node scripts/build-site.mjs dist` and publish the contents of dist/ at /caretaker/. Only the allowlisted assets are copied. The site requests no indexing and includes a 1200 × 630 link preview. It relies on authentication for private data.
- Set PUSH_CONTACT to a valid contact URL or mailto URI. The database stores VAPID keys. Keep them stable when migrating hosts.
- For alerts, set MAIL_KEY_FILE to a separate random secret file. Set matching GitHub Actions secrets CARETAKER_MAIL_KEY, CARETAKER_MAIL_URL (the HTTPS origin plus /api/mail), RESEND_API_KEY and FROM_EMAIL. The service uses an authenticated GitHub CLI to dispatch caretaker-alerts.yml. A manual run defaults to verification only. The verification job has no Resend credentials. Automatic delivery retries with a stable provider idempotency key.
- For a consistent backup use SQLite's online backup command on caretaker.sqlite. Protect backups like the live database. Never publish private settings, passwords, SQLite files or their WAL files.

The production Mac runs a separate installation under its user's Library/Application Support/Caretaker/app via the local.ruckuslabs.caretaker launch agent. Keep the Mac awake, signed in and connected to the internet. Source changes require updating that installation and restarting the service. GitHub Pages deploys the UI from the ruckuslabs.co repository.
