import { check, field } from './auth.js';
import { optional, phoenix, supplies, templates, windows } from './store.js';

function date(value) {
  check(
    typeof value === 'string' &&
      /^20\d\d-\d\d-\d\d$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().startsWith(value),
    'Choose a valid date.',
  );
  return value;
}
function kind(value) {
  check(Object.hasOwn(windows, value), 'Choose morning or evening.');
  return value;
}

export function care(store, alerts) {
  const { one, all, run, transaction } = store;
  const tasks = (id) => all('SELECT * FROM tasks WHERE shift=? ORDER BY id', id);
  const open = (id) => one('SELECT id,day,entered,kind,plan FROM shifts WHERE user=? AND exited IS NULL', id);
  function state(user, query) {
    const now = Date.now(),
      { day, time } = phoenix(now);
    const status = {
      now,
      day,
      time,
      windows,
      optional,
      supplies,
      user: { name: user.name, id: user.id, admin: !!user.admin },
      pushKey: alerts.publicKey,
      messages: all(
        `SELECT m.*,o.id AS mail,o.kind,o.sent,o.attempts FROM messages m LEFT JOIN outbox o ON o.message=m.id
        WHERE m.user=? ORDER BY m.id DESC LIMIT 100`,
        user.id,
      ),
      devices: all('SELECT endpoint FROM subscriptions WHERE user=?', user.id).map((s) => s.endpoint),
      latest: Object.fromEntries(
        Object.keys(optional).map((key) => [
          key,
          one(
            `SELECT done, name FROM tasks
        JOIN shifts ON shift=shifts.id WHERE activity=? AND done IS NOT NULL ORDER BY done DESC LIMIT 1`,
            key,
          ) ?? null,
        ]),
      ),
      stock: all('SELECT item,level,note,updated,name FROM stock JOIN users ON users.id=stock.user'),
      groceries: all(
        'SELECT id,title,added,bought FROM groceries WHERE bought IS NULL OR bought>? ORDER BY bought IS NOT NULL, id DESC',
        now - 7 * 86400000,
      ),
    };
    if (!user.admin) {
      const active = open(user.id);
      status.active = active ? { ...active, tasks: tasks(active.id) } : null;
      status.schedule = all(
        `SELECT p.*,s.entered,s.exited FROM schedule p LEFT JOIN shifts s ON s.plan=p.id
        WHERE p.user=? AND p.day>=? ORDER BY p.day,p.start LIMIT 60`,
        user.id,
        day,
      );
      status.history = all(
        `SELECT id,day,kind,entered,exited FROM shifts WHERE user=? AND exited IS NOT NULL ORDER BY entered DESC LIMIT 10`,
        user.id,
      );
    } else {
      const month = query.get('month') || day.slice(0, 7);
      date(month + '-01');
      status.templates = templates(store);
      status.people = all(`SELECT id,name,phone,rate,password IS NOT NULL AS enrolled,expires
        FROM users WHERE admin=0 AND archived=0 ORDER BY name`);
      status.schedule = all(
        `SELECT s.*,u.name FROM schedule s JOIN users u ON u.id=s.user
        WHERE substr(day,1,7)=? ORDER BY day,start`,
        month,
      );
      status.shifts = all('SELECT * FROM shifts WHERE substr(day,1,7)=? ORDER BY entered', month).map((s) => ({
        ...s,
        tasks: tasks(s.id),
      }));
      status.open = all('SELECT id,name,day,kind,entered FROM shifts WHERE exited IS NULL');
    }
    return status;
  }
  function plan(b) {
    const current = b.id && one('SELECT * FROM schedule WHERE id=?', b.id);
    if (b.id) {
      check(
        current && !one('SELECT id FROM shifts WHERE plan=?', b.id),
        'This shift is already started or removed.',
        409,
      );
      if (b.remove) {
        run('DELETE FROM schedule WHERE id=?', b.id);
        alerts.notify(current.user, 'A shift on ' + current.day + ' was canceled.');
        return { ok: true };
      }
    }
    check(one('SELECT id FROM users WHERE id=? AND admin=0 AND archived=0', b.user ?? 0), 'Choose a caregiver.');
    date(b.day);
    kind(b.kind);
    check(
      [b.start, b.end].every((t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) &&
        b.start < b.end,
      'End time must follow start time on the same day.',
    );
    check(
      !one(
        `SELECT 1 FROM schedule WHERE user=? AND day=? AND id<>?
      AND (kind=? OR (end>? AND start<?))`,
        b.user,
        b.day,
        b.id || 0,
        b.kind,
        b.start,
        b.end,
      ),
      'This caregiver has an overlapping shift or the same shift type that day.',
      409,
    );
    const values = [b.user, b.day, b.kind, b.start, b.end];
    if (current) {
      run('UPDATE schedule SET user=?,day=?,kind=?,start=?,end=?,reminded=0 WHERE id=?', ...values, b.id);
      if (current.user !== b.user) alerts.notify(current.user, 'A shift on ' + current.day + ' was reassigned.');
    } else run('INSERT INTO schedule(user,day,kind,start,end) VALUES(?,?,?,?,?)', ...values);
    alerts.notify(
      b.user,
      'Your ' + b.kind + ' shift on ' + b.day + ' was ' + (current ? 'updated.' : 'scheduled.'),
    );
    return { ok: true };
  }
  function clockIn(user, b) {
    const now = Date.now(),
      { day } = phoenix(now);
    kind(b.kind);
    check(!open(user.id), 'You are already clocked in.', 409);
    const plan = one(
      `SELECT id FROM schedule WHERE day=? AND user=? AND kind=?
      AND NOT EXISTS(SELECT 1 FROM shifts WHERE plan=schedule.id)`,
      day,
      user.id,
      b.kind,
    );
    const id = run(
      `INSERT INTO shifts(user,day,kind,plan,name,rate,entered) VALUES(?,?,?,?,?,?,?)`,
      user.id,
      day,
      b.kind,
      plan?.id ?? null,
      user.name,
      user.rate,
      now,
    ).lastInsertRowid;
    for (const title of templates(store)[b.kind]) run('INSERT INTO tasks(shift,title) VALUES(?,?)', id, title);
    for (const [key, title] of Object.entries(optional))
      run('INSERT INTO tasks(shift,title,activity) VALUES(?,?,?)', id, title, key);
    return { id };
  }
  function update(path, user, b) {
    if (path === 'subscribe') return alerts.subscribe(user.id, b);
    if (path === 'seen') {
      if (!user.admin) run('UPDATE messages SET seen=1 WHERE user=?', user.id);
      else {
        const item = one('SELECT * FROM messages WHERE user=? AND id=?', user.id, b.id ?? 0);
        check(item, 'Notification unavailable.', 404);
        run('UPDATE messages SET seen=1 WHERE user=? AND id=?', user.id, item.id);
        return item;
      }
    } else if (path === 'stock') {
      check(
        supplies.includes(b.item) && ['Stocked', 'Low', 'Out'].includes(b.level),
        'Select a supply and level.',
      );
      const old = one('SELECT level FROM stock WHERE item=?', b.item);
      run(
        'INSERT OR REPLACE INTO stock VALUES(?,?,?,?,?)',
        b.item,
        b.level,
        b.note ? field(b.note, 140) : '',
        Date.now(),
        user.id,
      );
      if (old?.level !== b.level && b.level !== 'Stocked') {
        if (!user.admin)
          alerts.alertAdmin(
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
    } else if (path === 'feedback' && !user.admin) {
      const message = field(b.message, 2000);
      check(['urgent', 'supply', 'normal'].includes(b.category), 'Choose a feedback category.');
      const admin = one('SELECT id FROM users WHERE admin=1');
      if (b.category === 'normal') {
        run(
          'INSERT INTO messages(user,body,created) VALUES(?,?,?)',
          admin.id,
          'Feedback from ' + user.name + ' — ' + message,
          Date.now(),
        );
      } else {
        const label = b.category === 'urgent' ? 'Urgent feedback' : 'Supply request';
        alerts.alertAdmin(b.category, label + ' from ' + user.name + ' — ' + message);
      }
    } else if (path === 'grocery') {
      if (b.id) {
        check(typeof b.bought === 'boolean', 'Check the item status.');
        check(
          run('UPDATE groceries SET bought=?,user=? WHERE id=?', b.bought ? Date.now() : null, user.id, b.id)
            .changes,
          'Item not found.',
          404,
        );
      } else run('INSERT INTO groceries(title,added,user) VALUES(?,?,?)', field(b.title, 80), Date.now(), user.id);
    } else if (user.admin && path === 'plan') return plan(b);
    else if (user.admin && path === 'template') {
      kind(b.kind);
      check(
        Array.isArray(b.items) && b.items.length >= 1 && b.items.length <= 40,
        'Enter 1 to 40 tasks, one per line.',
      );
      run('UPDATE templates SET items=? WHERE kind=?', JSON.stringify(b.items.map((t) => field(t, 120))), b.kind);
    } else if (path === 'clock-in' && !user.admin) {
      alerts.missed();
      return transaction(() => clockIn(user, b));
    } else if (['task', 'clock-out'].includes(path) && (!user.admin || path === 'clock-out')) {
      const shift = one('SELECT * FROM shifts WHERE id=? AND exited IS NULL', b.shift ?? 0);
      check(shift && (user.admin || shift.user === user.id), 'This shift is not active for you.', 409);
      if (path === 'task') {
        check(typeof b.done === 'boolean', 'Check the task status.');
        check(
          run(
            `UPDATE tasks SET done=CASE WHEN ? THEN coalesce(done,?) ELSE NULL END
          WHERE shift=? AND id=?`,
            Number(b.done),
            Date.now(),
            shift.id,
            b.id ?? 0,
          ).changes,
          'Task not found.',
          404,
        );
      } else {
        const exited = Date.now();
        const notes = b.notes ? field(b.notes, 3000) : '';
        if (b.urgent) check(notes, 'Enter a note for the urgent alert.');
        run('UPDATE shifts SET notes=?,exited=? WHERE id=?', notes, exited, shift.id);
        if (b.urgent && !user.admin)
          alerts.alertAdmin('urgent', 'Urgent shift note from ' + user.name + ' — ' + notes, 'shift-' + shift.id);
        return { entered: shift.entered, exited, kind: shift.kind };
      }
    } else check(false, 'Action unavailable.', 403);
    return { ok: true };
  }
  function report(start, end) {
    date(start);
    date(end);
    check(start <= end, 'Choose an end date on or after the start date.');
    return all(
      `SELECT s.*,u.phone FROM shifts s JOIN users u ON u.id=s.user
      WHERE s.day BETWEEN ? AND ? AND s.exited IS NOT NULL ORDER BY s.entered`,
      start,
      end,
    ).map((s) => ({ ...s, tasks: tasks(s.id), hours: Math.floor((s.exited - s.entered + 1799999) / 3600000) }));
  }
  return { state, update, report };
}
