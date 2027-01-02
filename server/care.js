import { check, field } from './auth.js';
import { findGrocery } from '../public/grocery-match.js';
import { checklist, instant, laundryLabels, optional, phoenix, supplies, templates, windows } from './domain.js';

import { announcements } from './announcements.js';
import { paidHours } from './payroll.js';
import { changeCompletedShift, saveHandoff } from './completed.js';
import { paymentMethods, recordPayment, undoPayment, unrecorded } from './payments.js';
import { locations } from './location.js';
import { date, days, kind, offset, weekday, savePlan, ensureSchedule } from './schedule.js';

export function care(store, alerts) {
  const { one, all, run, transaction } = store;
  const location = locations(store);
  const notices = announcements(store);
  const routines = async () => JSON.parse((await one("SELECT value FROM settings WHERE key='routines'")).value);
  const tasks = async (id) => all('SELECT * FROM tasks WHERE shift=? ORDER BY id', id);
  // Show a same-day completion from another shift without assigning credit to the wrong caregiver.
  async function shiftTasks(shift) {
    const start = instant(shift.day, '00:00');
    const end = Math.min(start + 86400000, shift.exited ? shift.exited + 1 : Infinity);
    return Promise.all(
      (await tasks(shift.id)).map(async (t) => {
        if (!t.scheduled || t.done) return t;
        const covered = await one(
          `SELECT t.done,s.name FROM tasks t JOIN shifts s ON s.id=t.shift
        WHERE s.removed IS NULL AND t.activity=? AND t.done>=? AND t.done<? AND t.shift<>? ORDER BY t.done DESC,t.id DESC LIMIT 1`,
          t.activity,
          start,
          end,
          shift.id,
        );
        return covered ? { ...t, covered } : t;
      }),
    );
  }
  const open = async (id) =>
    one('SELECT id,day,entered,kind,plan,routine_seen FROM shifts WHERE "user"=? AND exited IS NULL', id);
  async function lastHandoff() {
    // Share only the explicit handoff and unfinished checklist, never private shift notes.
    const source = await one(`SELECT s.id,s.day,s.name,s.kind,s.exited,h.body,h.important FROM shifts s
      LEFT JOIN handoffs h ON h.shift=s.id WHERE s.exited IS NOT NULL AND s.removed IS NULL
      ORDER BY s.exited DESC,s.id DESC LIMIT 1`);
    if (!source) return null;
    const tasks = (await shiftTasks(source))
      .filter((t) => (t.required || !t.activity || t.scheduled) && !t.done && !t.covered)
      .map((t) => t.title);
    const { id, ...handoff } = source;
    return { ...handoff, tasks };
  }
  async function dashboard(day, time) {
    const plans = await all(
      `SELECT p.id,p.day,p.kind,p.start,p."end",u.name,s.id AS shift FROM schedule p
      JOIN users u ON u.id=p."user" LEFT JOIN shifts s ON s.plan=p.id
      WHERE p.day=? ORDER BY p.start,p.id`,
      day,
    );
    const next = await one(
      `SELECT p.day,p.kind,p.start,p."end",u.name FROM schedule p JOIN users u ON u.id=p."user"
      WHERE (p.day>? OR (p.day=? AND p.start>?)) AND NOT EXISTS(SELECT 1 FROM shifts s WHERE s.plan=p.id)
      ORDER BY p.day,p.start,p.id LIMIT 1`,
      day,
      day,
      time,
    );
    return { plans, next: next || null, pay: await unrecorded(store) };
  }
  const inbox = async (id) => ({
    messages: await all(
      `SELECT m.*,o.id AS mail,o.kind,o.sent,o.attempts,o.canceled FROM messages m LEFT JOIN outbox o ON o.message=m.id
        WHERE m."user"=? AND m.deleted IS NULL ORDER BY m.id DESC LIMIT 100`,
      id,
    ),
    devices: (await all('SELECT endpoint FROM subscriptions WHERE "user"=?', id)).map((s) => s.endpoint),
  });
  async function state(user, query) {
    const now = Date.now(),
      { day, time } = phoenix(now);
    const month = (user.admin && query.get('month')) || day.slice(0, 7);
    const first = date(month + '-01');
    const last = offset(offset(first, 31).slice(0, 7) + '-01', -1);
    const from = offset(first, -weekday(first)),
      to = offset(last, 6 - weekday(last));
    await ensureSchedule(store, day, to);
    const status = {
      routines: await routines(),
      now,
      day,
      time,
      windows,
      optional,
      supplies,
      user: { name: user.name, id: user.id, admin: !!user.admin },
      pushKey: alerts.publicKey,
      ...(await inbox(user.id)),
      latest: Object.fromEntries(
        await Promise.all(
          Object.keys(optional).map(async (key) => {
            // Existing custom laundry tasks predate the activity tag. Include their original timestamps.
            const legacy = key === 'laundry' ? laundryLabels : [];
            const match = legacy.length
              ? `OR (activity IS NULL AND lower(trim(title)) IN (${legacy.map(() => '?').join(',')}))`
              : '';
            const latest = await one(
              `SELECT done, name FROM tasks JOIN shifts ON shift=shifts.id
               WHERE shifts.removed IS NULL AND (activity=? ${match}) AND done IS NOT NULL
               ORDER BY done DESC,tasks.id DESC LIMIT 1`,
              key,
              ...legacy,
            );
            return [key, latest ?? null];
          }),
        ),
      ),
      stock: await all('SELECT item,level,note,updated,name FROM stock JOIN users ON users.id=stock."user"'),
      groceries: await all(
        `SELECT id,title,added,bought,verified FROM groceries WHERE removed IS NULL
        ORDER BY bought IS NOT NULL, CASE WHEN bought IS NULL THEN coalesce(sort_id,id) ELSE id END DESC`,
      ),
    };
    if (!user.admin) {
      status.user.locationEnabled = user.location_enabled !== 0;
      status.user.clockOutReminders = user.clock_out_reminders_from !== null;
      status.announcement = await notices.next(user);
      const active = await open(user.id);
      status.active = active ? { ...active, tasks: await shiftTasks(active) } : null;
      status.handoff = active ? await lastHandoff() : null;
      status.schedule = await all(
        `SELECT p.*,s.entered,s.exited FROM schedule p LEFT JOIN shifts s ON s.plan=p.id
        WHERE p."user"=? AND p.day>=? ORDER BY p.day,p.start LIMIT 60`,
        user.id,
        day,
      );
      status.history = await all(
        `SELECT id,day,kind,entered,exited FROM shifts WHERE "user"=? AND exited IS NOT NULL AND removed IS NULL ORDER BY entered DESC LIMIT 10`,
        user.id,
      );
    } else {
      status.paymentMethods = paymentMethods;
      status.dashboard = await dashboard(day, time);
      status.handoff = await lastHandoff();
      status.announcements = await notices.list();
      status.hasHome = !!(await location.home());
      status.templates = await templates(store);
      status.checklists = Object.fromEntries(
        Object.entries(status.templates).map(([kind, items]) => [kind, checklist(items)]),
      );
      status.people = (
        await all(`SELECT id,name,phone,rate,password IS NOT NULL AS enrolled,expires,location_enabled,
          missed_alerts_from,clock_out_reminders_from FROM users WHERE admin=0 AND archived=0 ORDER BY name`)
      ).map(({ location_enabled, missed_alerts_from, clock_out_reminders_from, ...person }) => ({
        ...person,
        locationEnabled: !!location_enabled,
        missedCheckInAlerts: missed_alerts_from !== null,
        clockOutReminders: clock_out_reminders_from !== null,
      }));
      status.schedule = await all(
        `SELECT s.*,u.name,w.weekdays,w.until_day FROM schedule s JOIN users u ON u.id=s."user"
        LEFT JOIN weekly_series w ON w.id=s.series
        WHERE s.day BETWEEN ? AND ? ORDER BY s.day,s.start`,
        from,
        to,
      );
      status.shifts = await Promise.all(
        (
          await all(
            `SELECT s.*,h.body AS handoff,h.important,p.paid_on FROM shifts s
             LEFT JOIN handoffs h ON h.shift=s.id LEFT JOIN shift_payments p ON p.shift=s.id AND p.voided IS NULL
             WHERE s.removed IS NULL AND s.day BETWEEN ? AND ? ORDER BY s.entered`,
            from,
            to,
          )
        ).map(async (s) => ({
          ...s,
          locations: await location.summary(s, now),
          tasks: await shiftTasks(s),
        })),
      );
      status.open = await all(`SELECT s.id,s.name,s.day,s.kind,s.entered,p."end" FROM shifts s
        LEFT JOIN schedule p ON p.id=s.plan WHERE s.exited IS NULL ORDER BY s.entered`);
    }
    return status;
  }
  async function plan(b) {
    const { day, notices } = await transaction(async () => savePlan(store, b));
    for (const [user, body] of notices) await alerts.notify(user, body);
    return { ok: true, day };
  }
  async function clockIn(user, b) {
    const now = Date.now(),
      { day } = phoenix(now);
    kind(b.kind);
    check(!(await open(user.id)), 'You are already clocked in.', 409);
    const plan = await one(
      `SELECT id FROM schedule WHERE day=? AND "user"=? AND kind=?
      AND NOT EXISTS(SELECT 1 FROM shifts WHERE plan=schedule.id)`,
      day,
      user.id,
      b.kind,
    );
    const id = (
      await run(
        `INSERT INTO shifts("user",day,kind,plan,name,rate,entered) VALUES(?,?,?,?,?,?,?)`,
        user.id,
        day,
        b.kind,
        plan?.id ?? null,
        user.name,
        user.rate,
        now,
      )
    ).lastInsertRowid;
    const locationEnabled = await location.begin(id, 'in', b.shareLocation, user);
    const settings = await routines();
    for (const task of checklist((await templates(store))[b.kind])) {
      await run(
        'INSERT INTO tasks(shift,title,activity,scheduled,required) VALUES(?,?,?,?,?)',
        id,
        task.title,
        task.activity,
        Number(settings[task.activity]?.includes(weekday(day)) || false),
        task.required,
      );
    }
    return { id, locationEnabled };
  }
  async function setGroceryBought(user, id, checked) {
    check(typeof checked === 'boolean', 'Check the item status.');
    const bought = checked ? Date.now() : null;
    const result = await run(
      `UPDATE groceries SET bought=CASE WHEN CAST(? AS BIGINT) IS NULL THEN NULL ELSE coalesce(bought,?) END,
         verified=coalesce(bought,?,verified),"user"=?
       WHERE id=? AND removed IS NULL`,
      bought,
      bought,
      bought,
      user.id,
      id,
    );
    check(result.changes, 'This item was already removed.', 404);
    return { ok: true };
  }
  async function addGrocery(user, title, translatedId) {
    // Check the current household list inside the write transaction. Another
    // device may have bought or restored the item since this form was opened.
    const items = await all('SELECT id,title,bought FROM groceries WHERE removed IS NULL');
    let existing = findGrocery(items, title);
    if (!existing && translatedId != null) {
      // A translated label is only a hint. Recheck its saved name against the current list.
      const original = items.find((item) => item.id === translatedId);
      check(original, 'This item was already removed.', 404);
      existing = findGrocery(items, original.title);
    }
    if (existing) {
      if (existing.bought == null) return { ok: true, alreadyNeeded: true };
      await setGroceryBought(user, existing.id, false);
      return { ok: true, restored: true };
    }
    await run('INSERT INTO groceries(title,added,"user") VALUES(?,?,?)', title, Date.now(), user.id);
    return { ok: true };
  }
  async function reorderGroceries({ original, order }) {
    check(Array.isArray(original) && Array.isArray(order), 'Invalid grocery order.');
    const ids = new Set(order);
    check(
      order.length >= 2 &&
        order.length === original.length &&
        ids.size === order.length &&
        new Set(original).size === original.length &&
        original.every((id) => Number.isSafeInteger(id) && id > 0 && ids.has(id)),
      'Invalid grocery order.',
    );
    return transaction(async () => {
      // Only exchange the existing sort keys. A new item still lands first and
      // a temporarily checked item retains its place if it is unchecked.
      const slots = (
        await all(
          'SELECT id,coalesce(sort_id,id) AS position FROM groceries WHERE removed IS NULL AND bought IS NULL ORDER BY position DESC',
        )
      ).filter((row) => ids.has(row.id));
      check(
        slots.length === original.length && slots.every((row, i) => row.id === original[i]),
        'The grocery list changed. Review the latest list and try again.',
        409,
      );
      for (const [i, id] of order.entries()) {
        if (slots[i].id !== id) await run('UPDATE groceries SET sort_id=? WHERE id=?', slots[i].position, id);
      }
      return { ok: true };
    });
  }
  async function update(path, user, b) {
    if (user.admin && path === 'record-payment') return recordPayment(store, user, b);
    if (user.admin && path === 'undo-payment') return undoPayment(store, b);
    if (user.admin && (path === 'edit-completed' || path === 'remove-completed'))
      return changeCompletedShift(store, b, path === 'remove-completed');
    if (path === 'grocery-order') return reorderGroceries(b);
    if (path === 'announce' && user.admin) return notices.publish(b);
    if (path === 'announcement-frequency' && user.admin) return notices.frequency(b);
    if (path === 'end-announcement' && user.admin) return notices.end(b);
    if (path === 'acknowledge' && !user.admin) return notices.acknowledge(user, b);
    if (path === 'home' && user.admin) return (await location.home()) || {};
    if (path === 'set-home' && user.admin) return location.saveHome(b);
    if (path === 'location-details' && user.admin) return location.details(b);
    if (path === 'location' && !user.admin) {
      const result = await location.submit(user.id, b);
      await alerts.checkLocations();
      return result;
    }
    if (path === 'routines' && user.admin) {
      const settings = { bath: days(b.bath, true), sheets: days(b.sheets, true) };
      await run("UPDATE settings SET value=? WHERE key='routines'", JSON.stringify(settings));
      return settings;
    }
    if (path === 'routine-seen' && !user.admin) {
      check(
        (
          await run(
            'UPDATE shifts SET routine_seen=1 WHERE id=? AND "user"=? AND exited IS NULL',
            b.shift ?? 0,
            user.id,
          )
        ).changes,
        'This shift is no longer active.',
        409,
      );
      return { ok: true };
    }
    if (path === 'subscribe') return alerts.subscribe(user.id, b);
    if (path === 'test-push' && user.admin) return alerts.testPush(user.id, b);
    if (path === 'delete-notification' && user.admin) {
      // Preserve the event key in the outbox so recurring checks cannot reissue it.
      check(
        Number.isSafeInteger(b.id) &&
          (
            await run(
              'UPDATE messages SET deleted=? WHERE "user"=? AND id=? AND deleted IS NULL',
              Date.now(),
              user.id,
              b.id,
            )
          ).changes,
        'Notification unavailable.',
        404,
      );
      return { ok: true };
    }
    if (path === 'seen') {
      if (!user.admin) await run('UPDATE messages SET seen=1 WHERE "user"=?', user.id);
      else {
        const item = await one(
          'SELECT * FROM messages WHERE "user"=? AND id=? AND deleted IS NULL',
          user.id,
          b.id ?? 0,
        );
        check(item, 'Notification unavailable.', 404);
        await run('UPDATE messages SET seen=1 WHERE "user"=? AND id=?', user.id, item.id);
        return item;
      }
    } else if (path === 'stock') {
      check(
        supplies.includes(b.item) && ['Stocked', 'Low', 'Out'].includes(b.level),
        'Select a supply and level.',
      );
      const result = await transaction(async () => {
        const old = await one('SELECT level FROM stock WHERE item=?', b.item);
        await run(
          'INSERT INTO stock VALUES(?,?,?,?,?) ON CONFLICT(item) DO UPDATE SET level=excluded.level,note=excluded.note,updated=excluded.updated,"user"=excluded."user"',
          b.item,
          b.level,
          b.note ? field(b.note, 140) : '',
          Date.now(),
          user.id,
        );
        const shopping = b.level !== 'Stocked' && b.item !== 'Groceries' ? await addGrocery(user, b.item) : null;
        return { changed: old?.level !== b.level, shopping };
      });
      if (result.changed && b.level !== 'Stocked') {
        if (!user.admin)
          await alerts.alertAdmin(
            'supply',
            user.name +
              ' reported ' +
              b.item.toLowerCase() +
              ' as ' +
              b.level.toLowerCase() +
              '. ' +
              (b.note || ''),
          );
      }
      return { ok: true, shopping: result.shopping };
    } else if (path === 'feedback' && !user.admin) {
      const message = field(b.message, 2000);
      check(['urgent', 'supply', 'normal'].includes(b.category), 'Choose a feedback category.');
      const label = { normal: 'Feedback', urgent: 'Urgent feedback', supply: 'Supply request' }[b.category];
      await alerts.alertAdmin(b.category, label + ' from ' + user.name + ' — ' + message);
    } else if (path === 'remove-grocery' && user.admin) {
      // Keep the original ID and sort position reserved, even on older devices with a stale list.
      check(
        (await run('UPDATE groceries SET removed=? WHERE id=? AND removed IS NULL', Date.now(), b.id ?? 0))
          .changes,
        'This item was already removed.',
        404,
      );
    } else if (path === 'grocery') {
      if (b.id) return setGroceryBought(user, b.id, b.bought);
      return transaction(() => addGrocery(user, field(b.title, 80), b.translatedId));
    } else if (user.admin && path === 'plan') return plan(b);
    else if (user.admin && path === 'template') {
      kind(b.kind);
      check(
        Array.isArray(b.items) && b.items.length >= 1 && b.items.length <= 40,
        'Enter 1 to 40 tasks, one per line.',
      );
      await run(
        'UPDATE templates SET items=? WHERE kind=?',
        JSON.stringify(b.items.map((t) => field(t, 120))),
        b.kind,
      );
    } else if (path === 'clock-in' && !user.admin) {
      await ensureSchedule(store, phoenix(Date.now()).day);
      await alerts.missed();
      const result = await transaction(async () => clockIn(user, b));
      await alerts.checkLocations();
      return result;
    } else if (['task', 'clock-out'].includes(path) && (!user.admin || path === 'clock-out')) {
      const shift = await one('SELECT * FROM shifts WHERE id=? AND exited IS NULL', b.shift ?? 0);
      check(shift && (user.admin || shift.user === user.id), 'This shift is not active for you.', 409);
      if (path === 'task') {
        check(typeof b.done === 'boolean', 'Check the task status.');
        check(
          (
            await run(
              `UPDATE tasks SET done=CASE WHEN ?=1 THEN coalesce(done,?) ELSE NULL END
          WHERE shift=? AND id=?`,
              Number(b.done),
              Date.now(),
              shift.id,
              b.id ?? 0,
            )
          ).changes,
          'Task not found.',
          404,
        );
      } else {
        const exited = Date.now();
        const notes = b.notes ? field(b.notes, 3000) : '';
        const handoff = b.handoff ? field(b.handoff, 1500) : '';
        check(b.important === undefined || typeof b.important === 'boolean', 'Check the handoff.');
        if (b.urgent) check(notes, 'Enter a note for the urgent alert.');
        const locationEnabled = await transaction(async () => {
          if (handoff || b.important) await saveHandoff(store, shift.id, handoff, b.important ?? false);
          await run('UPDATE shifts SET notes=?,exited=? WHERE id=?', notes, exited, shift.id);
          return location.begin(shift.id, 'out', b.shareLocation, user);
        });
        await alerts.checkLocations();
        if ((notes || handoff) && !user.admin)
          await alerts.alertAdmin(
            b.urgent ? 'urgent' : 'shift_note',
            (b.urgent ? 'Urgent shift note' : 'Shift note') +
              ' from ' +
              user.name +
              ' — ' +
              [notes, handoff && (b.important ? 'Important handoff' : 'Handoff') + ' · ' + handoff]
                .filter(Boolean)
                .join('\n\n'),
            'shift-' + shift.id,
          );
        return { entered: shift.entered, exited, kind: shift.kind, locationEnabled };
      }
    } else check(false, 'Action unavailable.', 403);
    return { ok: true };
  }
  async function report(start, end) {
    date(start);
    date(end);
    check(start <= end, 'Choose an end date on or after the start date.');
    return Promise.all(
      (
        await all(
          `SELECT s.*,u.phone,h.body AS handoff,h.important,p.receipt,p.paid_on,p.method,p.amount AS paid FROM shifts s JOIN users u ON u.id=s."user"
          LEFT JOIN handoffs h ON h.shift=s.id LEFT JOIN shift_payments p ON p.shift=s.id AND p.voided IS NULL
      WHERE s.day BETWEEN ? AND ? AND s.exited IS NOT NULL AND s.removed IS NULL ORDER BY s.entered`,
          start,
          end,
        )
      ).map(async (s) => ({
        ...s,
        tasks: await shiftTasks(s),
        hours: paidHours(s),
      })),
    );
  }
  return { state, inbox, update, report };
}
