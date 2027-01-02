# Caretaker

[Caregiver check-in](https://ruckuslabs.co/caretaker/) · [Admin sign-in](https://ruckuslabs.co/caretaker/admin.html)

Caretaker runs one household on Arizona time. The web interface is a progressive web app. GitHub Pages serves the interface at `/caretaker/`. A Supabase Edge Function handles sign-in and records activity in private PostgreSQL tables. Supabase Cron drives reminders. GitHub Actions and Resend deliver eligible emails. No personal computer needs to stay online.

## Using the app

1. Sign in as the admin. Under **Caregivers**, add each person's name, phone number and hourly rate. Send their one-time invitation privately. Each caregiver needs a distinct phone suffix. Links expire in seven days. A new invitation or a PIN reset revokes previous sessions and notification subscriptions.
2. Use **Calendar** to assign morning and evening shifts. Select a date and caregiver to see planned tasks, actual hours and completion times. The default hours are 7 AM to 1 PM and 4 PM to 8 PM. A shift can be scheduled at different times within the same Arizona day. Choose **Repeats → Weekly**, select weekdays and optionally set an inclusive end date. Switch to **Week** to see both shifts side by side. Edit or remove a single date or apply the change to that date and following shifts in the series. Earlier work and individual exceptions are preserved.
3. Caregivers open their invitation, enter their last four phone digits and choose a four-digit PIN. Caregivers and admins stay signed in on that browser or Home Screen app after closing it or clocking out. The session renews during use and expires after about 30 days of inactivity. On shared devices, use **Sign out** before handing off the device. Signing out affects other tabs in the same browser profile. A caregiver can clock in outside their scheduled window. An open shift follows the caregiver across devices and survives sign-out.
4. Tap a task to record the server time. Tap it again to undo the check while the shift is open. By default, baths are due on Sunday and Wednesday, and sheet changes on Monday and Wednesday. At clock-in, a popup lists any of these scheduled tasks still due. Earlier completions that day count toward the checklist and keep the original caregiver’s name and timestamp. Each shift still needs its own litter check. An incomplete checklist never prevents clock-out.
5. Under **Checklists → Care reminders**, select the days for each task or clear all days to make it optional. Changes to the reminders and shift checklists apply at the next clock-in. **Hours & pay** uses the rate stored at clock-in and rounds each shift to the nearest hour, with exactly 30 minutes rounded down.

## Dashboard and shift handoff

The admin lands on **Dashboard**. See who is clocked in and who is next, open a day to check the roster, or expand the remaining tasks on a shift. **Needs attention** groups missed check-ins, late clock-outs and unread urgent, location and supply alerts. The inbox link opens all messages. The other cards link to Hours & pay and the shopping list. On small screens use **More** to reach additional admin tabs.

At clock-out, **Handoff for the next caregiver** is optional. **Highlight as important** draws attention to that handoff. **Private note to admin** is separate. Only a private note marked urgent triggers urgent email escalation. The admin receives one inbox alert and optional generic push per clock-out with either type of note. Existing private notes stay private.

After clock-in the caregiver sees the latest completed shift’s shared note, name, time and unfinished required or scheduled tasks. Tasks already covered on that shift are excluded. The new checklist stays independent. Spanish mode translates the shared text on the device. The admin can review prior handoffs by date.

## Weekly hours and pay

The admin email is scheduled for Monday at 7:15 AM Arizona time. It covers the previous Monday through Sunday, using each shift’s Arizona start date. The report lists hours and pay by caregiver, totals, and the count of open shifts excluded from payment. Removed shifts are excluded. Notes, phone numbers, task details and locations stay out of the email. The link opens that week in **Hours & pay**, including any corrections since the email was prepared. Review it before paying. Caretaker does not make payments.

### Record payments

Under **Hours & pay**, choose a work date range and select **Record payment** for a caregiver. Check the shifts the payment covered, enter the actual date and method, then choose **Mark as paid**. The amount is calculated from the selected shifts. Each shift is recorded in full. The payment date runs from the last selected clock-out through today in Arizona.

Use **Paid** to review methods and dates. Expand a shift and choose **Undo paid status** to correct a record before editing or removing that shift. This changes only the selected shift and keeps an audit record. No money moves. The dashboard balance includes all completed work with positive pay and no recorded payment. Older shifts start without payment records, so check your own records before paying. The weekly summary includes recorded and outstanding totals for its week.

## Caregiver languages

Choose **🇲🇽 ES** or **🇺🇸 EN** at the top of the caregiver sign-in page, the app or a sign-in announcement. The first visit follows the browser language. The device remembers a manual choice for future visits and caregiver reminders. The admin interface and admin alerts stay in English.

Spanish mode translates the interface, shift reminders and standard tasks. The first time a caregiver views custom English text, the app can download about 27 MB of language files. The device translates announcements, custom tasks, stock notes and grocery names locally using [Bergamot](https://github.com/browsermt/bergamot-translator) and the [Firefox English-to-Spanish model](https://github.com/mozilla/firefox-translations-models/tree/e7957fc407441a5e3e35bbcbf9d60d9b35764618/models/tiny/enes). No notes go to an outside translation service. Language detection and machine translation can make mistakes. Choose **EN** to check the original wording. If translation fails, the original remains visible. Names, editable values and stored records stay as entered.

## Household activity

Everyone signed in can see who last gave a bath, cleaned the litter box, changed the sheets and did laundry, with dates and times. Use **Give a bath**, **Clean cat litter box**, **Change bed sheets** or **Do laundry** on the checklist. These tasks also appear under **As needed** when absent from the regular list. Check **Do laundry** when the wash is complete. Starting a load or putting away clothes remains a separate step. Undoing a check restores the previous completion.

## Shared grocery list

Marking **Gloves**, **Diapers** or **Wet wipes** Low or Out puts the item in **To buy** for everyone. The same matching rules apply to automatic and manual additions, including the fixed Spanish names. Marking supplies Stocked leaves the shopping history alone. Checking a purchase records the date without changing household stock. The general Groceries stock level does not create a shopping item.

Under **Household → Grocery list**, tap **Reorder** when at least two items are still needed. Drag the handles or use the up and down arrows, then tap **Save order**. Admins and caregivers share the order. Cancel leaves it unchanged.

New items go to the top of **To buy**. Checking one moves it to **Purchased** and shows **Last purchased** with the Arizona date. Purchases appear newest first and stay on the shared list until an admin deletes them. When you need an item again, uncheck it to return it to its saved position in **To buy** with its last purchase date. Checking it again updates the date.

If an item is already in **To buy**, tapping **Add** shows “Already on the shopping list” and leaves the list unchanged. If the item is in **Purchased**, **Add** unchecks the most recent matching purchase and keeps its last purchase date and saved position. Capitalization and extra spaces don't matter. In Spanish, you can also enter the displayed translation when it matches one saved name.

Admins can tap the trash icon beside a needed or purchased item and confirm **Delete** to take it off the list for everyone. Other items keep their positions. If someone removes, checks off or reorders an item during a reorder, Caretaker checks for conflicts and refreshes the list.

## Daily review and location

Choose **Calendar → Day** or **View full day** on a selected date. Each shift shows its scheduled hours, actual times, notes, unfinished tasks and completed items. The arrows step through adjacent days.

### Correct a completed shift

Admins can select a date in **Calendar** or expand a completed entry under **Hours & pay**.

- **Edit shift** lets you correct the clock-in time, clock-out date and time, and notes. The clock-in date, caregiver, shift type, hourly rate, checklist timestamps and location readings stay as recorded. The app marks the shift as edited, shows the original times in the editor and recalculates pay. For an overnight shift, choose the actual clock-out date. Hours cannot overlap another shift for that caregiver or extend into the future.
- **Remove shift** asks for confirmation. It removes that occurrence from the calendar, caregiver history and pay totals. The checklist no longer contributes to household history or same-day reminders. The rest of a weekly series stays in place. No new missed check-in is generated. Any queued location email for that occurrence is canceled. Urgent messages are preserved.

Removed shifts and grocery items remain in the private database. There is no undo in the app. If someone else changes a shift while you edit it, refresh and review the latest details before trying again.

### Location checks

Location checks are on by default. To exempt a caregiver, open **Caregivers → Edit**, turn off **Location checks** and save. The same switch is available when adding a caregiver. The app skips location prompts, readings and location alerts at both clock-in and clock-out. The daily view shows **Location off**. Previous readings stay in the shift history. Missed check-ins and shift reminders still work.

Under **Home location**, an admin enters a private pin or uses their current location while on site, then sets a radius in miles. When checks are on, the caregiver can share a single device reading at clock-in and clock-out or continue without one. Clock times are recorded independently of location permission, accuracy and network delays collecting that reading. There is no continuous location monitoring.

The admin can tap the result beneath a clock time to see distance, radius, reported accuracy and coordinates. A reading whose accuracy overlaps the boundary is uncertain. An in-range reading indicates proximity. It cannot prove someone is inside the home. Missing readings, denied permission and admin clock-outs are labeled separately. The first home setup compares any existing unclassified readings. Later changes preserve previous results.

Exact coordinates stay with the shift in the private database and its backups. Only the admin can retrieve them from the app. They are excluded from calendar summaries, payroll reports, notifications and email.

## Announcements

In **Announcements → New announcement**, check one or more names under **Show to**. Use **Select all** to start with the whole roster, then uncheck anyone you want to leave out. **Clear all** resets the selection. Check the count, enter a message and post it. Only the selected caregivers will see it at their next sign-in, including their first sign-in if they are still setting up. Each person acknowledges it independently. Adding someone to the roster later does not add them to an existing announcement. Saved logins pick up new announcements when the app reloads or returns after 30 minutes in the background. Regular polling does not interrupt a shift. Posting an announcement does not create a push alert or email.

**One time only** is the default. After **Got it**, the message stops on all devices. Choose **Every sign-in** to repeat until you end the announcement. **Got it** then dismisses it for that login and records the latest acknowledgement. Closing without acknowledging skips the message for this login only. Messages appear oldest first, before shift reminders.

Tap the frequency with the pencil on an announcement to change it. Turning on repeats includes people who already acknowledged it, starting at their next login. Switching back to one time keeps past acknowledgements. **End announcement** stops future delivery.

## Notifications

Under **Caregivers → Edit**, each profile has two independent switches. Both are on by default.

- **Missed check-in alerts** notify the admin in the app and by optional push after 30 minutes. Missed check-ins never generate email. The calendar still shows missed check-ins.
- **Clock-out reminders** notify the caregiver when the shift ends and again 15 minutes later if they are still clocked in. This also applies to unscheduled shifts.

Turning either switch back on resumes future reminders without sending old ones. Neither switch changes location checks, schedule updates, pre-shift reminders, urgent feedback or supply requests.

Open the bell on a personal device to enable Web Push. A short explanation appears before the device permission prompt. Choosing **Not now** leaves notifications off. The location prompt at each clock event also explains why a reading is requested and lets the caregiver continue without sharing. On iPhone or iPad, first add the site to the Home Screen and open it from there. Notifications stay enabled after sign-out until disabled. A caregiver gets assignment changes, a reminder 15 minutes before a planned shift and a clock-out reminder at its end. If still clocked in 15 minutes after the end, the caregiver gets one follow-up. Unscheduled shifts use the default end time. These reminders never clock anyone out automatically.

On the admin device, open the bell to see whether notifications are on. Use **Send test notification** to check only that device. If the test does not appear, check notification permissions and Focus settings. Turn notifications off and back on in Caretaker to renew the subscription.

The admin receives an in-app alert and optional Web Push for every caregiver message and nonempty clock-out note, explicit supply requests, stock changing to Low or Out, and a scheduled shift without a check-in after 30 minutes. Each caregiver clock-in and clock-out also triggers an admin alert if the device is outside the configured radius or no usable location is received. The app distinguishes skipped sharing, denied permission, failed readings and timeouts. A reading that overlaps the boundary stays uncertain. If the device disconnects before sending a reading, the server waits one minute, then alerts on its next check. Admin-assisted clock-outs are exempt. These checks apply to new clock events only.

Open the individual alert to mark it read. Viewing the notification list leaves other alerts unread. Only urgent messages and notes, supply requests (including low or empty stock) and location alerts can trigger a generic email after 15 minutes unread. Regular messages and shift notes stay in the app with a generic push notification. Supabase checks for shift and location alerts every 30 seconds. GitHub Actions is scheduled to request eligible email every five minutes. The server rechecks unread status before releasing a notice. Delivery can take longer when a scheduled run is delayed. The message details stay inside the app.

Admins can delete an individual alert from the bell menu or its detail view. Confirming removes it from the inbox across devices and cancels email still waiting in the queue. Email already released for delivery cannot be recalled. The database keeps the original record and event key so the same alert cannot recur. Shift and supply records are unaffected.

Delivery depends on the host, network, browser permissions, GitHub Actions and Resend. It can be delayed. Use direct contact for emergencies.

The [app icon](docs/app-icon.md) is used for the home screen, browser tab, app header and Web Push.

## Local development

Use Node 24 or newer and npm.

```sh
npm ci
npm run model
npm test
npm start
```

`npm run model` downloads and verifies the public English-to-Spanish files in `.models/`. You can run tests without the pack. A production build requires all three verified files.

Open http://localhost:4781/admin.html for local setup. A fresh local database accepts the first admin registration from the loopback app. Tests use synthetic records in temporary SQLite databases and an embedded PostgreSQL instance. Push and email are simulated. Local SQLite data is separate from the hosted household. See [AGENTS.md](AGENTS.md) for the code map, data handling rules and release checks.

## Production

The [Caretaker project](https://supabase.com/dashboard/project/xeyxscyamgcpyyvcddlg) runs in `us-east-1`. The two GitHub repositories serve different purposes. This one holds the application and email workflow. [RuckusLabs/ruckuslabs.co](https://github.com/RuckusLabs/ruckuslabs.co) publishes the generated site. The HTML at this repository's root redirects old bookmarks. The prototype in `legacy/` and the old weekly email job are retired.

### Data and access

- The production API is `https://xeyxscyamgcpyyvcddlg.supabase.co/functions/v1/caretaker/api/`. Only the Edge Function connects to the private `caretaker` schema. Row-level security is enabled and browser roles have no direct access. Keep the schema outside the exposed Data API schemas.
- The function validates Caretaker's device-bound sessions. The platform JWT check is off because caregiver PINs and admin passwords use Caretaker's session format. The function checks the site origin and enforces permissions for each action. No service keys belong in the browser. Public admin registration is disabled.
- The deployed database already contains the household, checklist templates, notification keys and migration history. Preserve the VAPID keys and subscription records when restoring backups. Before a database change, take a private PostgreSQL backup and verify it. Never commit a live dump, credentials or personal details.
- The schema and worker migrations live in `supabase/migrations/`. Check migration history before applying new migrations. Verify a private backup, then preview with `supabase db push --remote="$PROJECT_REF" --skip-vault --dry-run`. Apply only reviewed migrations with `supabase db push --remote="$PROJECT_REF" --skip-vault` before deploying the function. Never rerun the initial installation against an existing household. A blank database needs private provisioning of the admin, templates and settings before it serves traffic.

### Release changes

Use the Supabase CLI signed into an account with access to the project. Verify the target, then deploy backend changes before publishing the UI. The commands below use Supabase CLI v3 and a sibling website checkout.

```sh
npm ci
npm run model
npm test
git diff --check
PROJECT_REF=xeyxscyamgcpyyvcddlg
supabase migration list --remote="$PROJECT_REF"
supabase functions deploy caretaker --remote="$PROJECT_REF" --use-api --no-verify-jwt
PUBLIC_URL="https://$PROJECT_REF.supabase.co/functions/v1/caretaker" FUNCTION_REGION=us-east-1 \
  node scripts/build-site.mjs ../ruckuslabs.co/caretaker
git -C ../ruckuslabs.co diff --stat -- caretaker
```

Publish the reviewed changes in both repositories. The builder copies the public asset allowlist, versions module URLs and generates a content security policy for the API origin. Check both sign-in links after the Pages deployment. A fresh signed-out state should report setup closed. Caretaker requests no indexing and includes a 1200 × 630 link preview.

### Alerts and monitoring

- Supabase Cron runs `caretaker-alerts` every 30 seconds through `pg_net`. Only the private job secret in Vault can authorize `/api/tick`. Check both Cron run results and HTTP status codes in `net._http_response`. A successful enqueue alone does not confirm delivery.
- The [alert workflow](https://github.com/RuckusLabs/caretaker/actions/workflows/caretaker-alerts.yml) polls `/api/mail`. Set the same random `CARETAKER_MAIL_KEY` in Edge Function secrets and GitHub Actions. Set the GitHub secret `CARETAKER_MAIL_URL` to the full HTTPS function URL ending in `/api/mail?forceFunctionRegion=us-east-1`. Keep `RESEND_API_KEY` and `FROM_EMAIL` in GitHub Actions. The alert queue returns only the destination, category and event ID. A separate weekly request in the same workflow receives the admin address and pay summary when due. The Monday job has a dedicated schedule. Regular runs can catch up through Tuesday. The worker reuses the same report and idempotency key on retries and keeps only the week’s start date after acknowledgement. Never log the recipient, report or request headers.
- Use `gh workflow run caretaker-alerts.yml --repo RuckusLabs/caretaker -f verify_only=true` to test connectivity without reading pending notices or sending email. Verify that the delivery job was skipped.
- Monitor the workflow on GitHub. [Scheduled runs can be delayed and public repositories can have schedules disabled after 60 days of inactivity](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule). Re-enable the alert workflow if necessary.
