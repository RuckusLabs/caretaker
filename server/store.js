import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { activityFor } from './domain.js';
export * from './domain.js';
const chores = ['Refill cat food and water', 'Wipe down surfaces', 'Check supplies and groceries'];
const defaults = {
  morning: [
    'Help with washing and dressing',
    'Prepare breakfast and a drink',
    'Start laundry',
    ...chores,
    'Set out lunch or a snack',
  ],
  evening: [
    'Prepare dinner and a drink',
    'Help with evening hygiene',
    'Put away laundry',
    ...chores,
    'Settle in for bed with water and a charged phone',
  ],
};

export function openStore(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, email TEXT UNIQUE,
      rate INTEGER DEFAULT 0 NOT NULL, password TEXT, invitation TEXT, expires INTEGER,
      admin INTEGER DEFAULT 0 NOT NULL, archived INTEGER DEFAULT 0 NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS phone_suffix ON users(substr(phone,-4)) WHERE archived=0;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS limits (
      key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL,
      created INTEGER NOT NULL, audience TEXT NOT NULL, ended INTEGER
    );
    CREATE TABLE IF NOT EXISTS announcement_recipients (
      announcement INTEGER NOT NULL REFERENCES announcements, user INTEGER NOT NULL REFERENCES users,
      acknowledged INTEGER, PRIMARY KEY(announcement,user)
    );
    CREATE INDEX IF NOT EXISTS pending_announcements ON announcement_recipients(user,announcement) WHERE acknowledged IS NULL;
    CREATE TABLE IF NOT EXISTS announcement_dismissals (
      session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      announcement INTEGER NOT NULL REFERENCES announcements(id),
      PRIMARY KEY(session,announcement)
    );
    CREATE TABLE IF NOT EXISTS templates (kind TEXT PRIMARY KEY, items TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS weekly_series (
      id INTEGER PRIMARY KEY, user INTEGER NOT NULL REFERENCES users,
      kind TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, weekdays TEXT NOT NULL,
      first_day TEXT NOT NULL, until_day TEXT, generated_to TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS weekly_skips (
      series INTEGER NOT NULL REFERENCES weekly_series, day TEXT NOT NULL, PRIMARY KEY(series,day)
    );
    CREATE TABLE IF NOT EXISTS schedule (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user INTEGER NOT NULL REFERENCES users, day TEXT NOT NULL,
      kind TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, reminded INTEGER DEFAULT 0,
      UNIQUE(user, day, kind)
    );
    CREATE TABLE IF NOT EXISTS shifts (
      id INTEGER PRIMARY KEY, user INTEGER NOT NULL REFERENCES users, day TEXT NOT NULL, kind TEXT NOT NULL,
      plan INTEGER UNIQUE REFERENCES schedule, name TEXT NOT NULL, rate INTEGER NOT NULL,
      entered INTEGER NOT NULL, exited INTEGER, notes TEXT DEFAULT '', reminded INTEGER DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_open ON shifts(user) WHERE exited IS NULL;
    CREATE TABLE IF NOT EXISTS handoffs (
      shift INTEGER PRIMARY KEY REFERENCES shifts(id),
      body TEXT NOT NULL,
      important INTEGER NOT NULL CHECK (important IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS shift_payments (
      shift INTEGER NOT NULL REFERENCES shifts(id),
      receipt TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0),
      paid_on TEXT NOT NULL,
      method TEXT NOT NULL,
      recorded INTEGER NOT NULL,
      recorded_by INTEGER NOT NULL REFERENCES users(id),
      voided INTEGER,
      PRIMARY KEY(shift,receipt)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS current_payment ON shift_payments(shift) WHERE voided IS NULL;
    CREATE TABLE IF NOT EXISTS location_checks (
      shift INTEGER NOT NULL REFERENCES shifts, phase TEXT NOT NULL CHECK(phase IN ('in','out')),
      status TEXT NOT NULL, latitude REAL, longitude REAL, accuracy INTEGER,
      distance INTEGER, radius INTEGER, received INTEGER, PRIMARY KEY(shift,phase)
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY, shift INTEGER NOT NULL REFERENCES shifts, title TEXT NOT NULL,
      activity TEXT, done INTEGER
    );
    CREATE INDEX IF NOT EXISTS tasks_by_shift ON tasks(shift);
    CREATE TABLE IF NOT EXISTS stock (
      item TEXT PRIMARY KEY, level TEXT NOT NULL, note TEXT NOT NULL, updated INTEGER NOT NULL,
      user INTEGER NOT NULL REFERENCES users
    );
    CREATE TABLE IF NOT EXISTS groceries (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, added INTEGER NOT NULL, bought INTEGER,
      user INTEGER NOT NULL REFERENCES users
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, user INTEGER NOT NULL REFERENCES users, body TEXT NOT NULL, created INTEGER NOT NULL,
      seen INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS messages_by_user ON messages(user,created);
    CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY, event TEXT NOT NULL UNIQUE, message INTEGER NOT NULL REFERENCES messages,
      kind TEXT NOT NULL, created INTEGER NOT NULL, sent INTEGER, attempts INTEGER DEFAULT 0, retry INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS subscriptions (
      endpoint TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users, subscription TEXT NOT NULL
    );
  `);
  // Additive migrations leave existing clock-ins and task snapshots intact.
  function column(table, name, definition) {
    if (
      !db
        .prepare('PRAGMA table_info(' + table + ')')
        .all()
        .some((c) => c.name === name)
    )
      db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + name + ' ' + definition);
  }
  column('users', 'location_enabled', 'INTEGER NOT NULL DEFAULT 1 CHECK(location_enabled IN (0,1))');
  // NULL disables an alert. A new start time prevents replaying missed alerts after re-enabling it.
  column('users', 'missed_alerts_from', 'INTEGER DEFAULT 0');
  column('users', 'clock_out_reminders_from', 'INTEGER DEFAULT 0');
  column('outbox', 'caregiver', 'INTEGER REFERENCES users(id)');
  column('outbox', 'canceled', 'INTEGER');
  // Older pending alerts encoded the caregiver in the schedule event key.
  db.exec(`UPDATE outbox SET caregiver=s.user FROM schedule AS s
    WHERE outbox.kind='missed' AND caregiver IS NULL AND sent IS NULL
      AND event='missed-'||s.id||'-'||s.user||'-'||s.day||'-'||s.start`);
  column('sessions', 'announcement_through', 'INTEGER NOT NULL DEFAULT 0');
  column('announcements', 'persistent', 'INTEGER NOT NULL DEFAULT 0');
  column('messages', 'deleted', 'INTEGER');
  column('groceries', 'sort_id', 'INTEGER');
  column('groceries', 'removed', 'INTEGER');
  column('groceries', 'verified', 'INTEGER');
  db.exec('UPDATE groceries SET verified=bought WHERE verified IS NULL AND bought IS NOT NULL');
  // Only new clock events should generate location notifications.
  column('location_checks', 'needs_review', 'INTEGER NOT NULL DEFAULT 0');
  db.exec('CREATE INDEX IF NOT EXISTS location_review ON location_checks(needs_review) WHERE needs_review=1');
  column('schedule', 'series', 'INTEGER REFERENCES weekly_series');
  column('tasks', 'scheduled', 'INTEGER NOT NULL DEFAULT 0');
  column('tasks', 'required', 'INTEGER NOT NULL DEFAULT 0');
  column('shifts', 'routine_seen', 'INTEGER NOT NULL DEFAULT 0');
  column('shifts', 'revision', 'INTEGER NOT NULL DEFAULT 0');
  column('shifts', 'original_entered', 'INTEGER');
  column('shifts', 'original_exited', 'INTEGER');
  column('shifts', 'removed', 'INTEGER');
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS occurrence ON schedule(series,day) WHERE series IS NOT NULL;
    CREATE INDEX IF NOT EXISTS schedule_day ON schedule(day);
    CREATE INDEX IF NOT EXISTS activity_time ON tasks(activity,done) WHERE done IS NOT NULL;`);
  const store = {
    db,
    run: (sql, ...args) => db.prepare(sql).run(...args),
    one: (sql, ...args) => db.prepare(sql).get(...args),
    all: (sql, ...args) => db.prepare(sql).all(...args),
    async transaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn();
        db.exec('COMMIT');
        return result;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
  // Link older custom checklist entries to the same history without changing any timestamps.
  if (!store.one("SELECT 1 FROM settings WHERE key='linked_tasks'")) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const { title } of store.all('SELECT DISTINCT title FROM tasks WHERE activity IS NULL')) {
        const activity = activityFor(title);
        if (activity)
          store.run('UPDATE tasks SET activity=?,required=1 WHERE activity IS NULL AND title=?', activity, title);
      }
      store.run("INSERT INTO settings VALUES('linked_tasks','1')");
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  for (const [kind, items] of Object.entries(defaults)) {
    store.run('INSERT OR IGNORE INTO templates VALUES (?,?)', kind, JSON.stringify(items));
  }
  store.run(
    'INSERT OR IGNORE INTO settings VALUES(?,?)',
    'routines',
    JSON.stringify({ bath: [0, 3], sheets: [1, 3] }),
  );
  return store;
}
