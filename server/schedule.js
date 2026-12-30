import { check } from './auth.js';
import { phoenix, windows } from './domain.js';

const lastDate = '2099-12-31';
const conflicts = 'This caregiver has another shift of the same type or an overlapping shift.';
export const offset = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
export const weekday = (day) => new Date(day).getUTCDay();
export function date(value) {
  check(
    typeof value === 'string' &&
      /^20\d\d-\d\d-\d\d$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().startsWith(value),
    'Choose a valid date.',
  );
  return value;
}
export function kind(value) {
  check(typeof value === 'string' && Object.hasOwn(windows, value), 'Choose morning or evening.');
  return value;
}
export function days(values, allowEmpty = false) {
  check(
    Array.isArray(values) &&
      (allowEmpty || values.length) &&
      values.length <= 7 &&
      values.every((n) => Number.isInteger(n) && n >= 0 && n <= 6),
    'Select the days of the week.',
  );
  return [...new Set(values)].sort();
}
function nextDay(start, dow) {
  return offset(start, (dow - weekday(start) + 7) % 7);
}
async function exceptions(store, series) {
  return new Set((await store.all('SELECT day FROM weekly_skips WHERE series=?', series)).map((r) => r.day));
}

// Each occurrence has a permanent schedule ID for clock-ins, reminders and missed checks.
// A watermark avoids re-creating edited or deleted shifts when a new month is loaded.
async function extend(store, target) {
  const rows = await store.all(
    `SELECT w.* FROM weekly_series w JOIN users u ON u.id=w."user"
    WHERE u.archived=0 AND w.generated_to<? AND w.first_day<=?
    AND (w.until_day IS NULL OR w.generated_to<w.until_day)`,
    target,
    target,
  );
  if (!rows.length) return;
  const insert = async (...values) =>
    store.run('INSERT INTO schedule("user",day,kind,start,"end",series) VALUES(?,?,?,?,?,?)', ...values);
  for (const rule of rows) {
    const end = rule.until_day && rule.until_day < target ? rule.until_day : target;
    const skip = await exceptions(store, rule.id);
    for (const dow of rule.weekdays) {
      for (let day = nextDay(offset(rule.generated_to, 1), Number(dow)); day <= end; day = offset(day, 7)) {
        if (!skip.has(day)) await insert(rule.user, day, rule.kind, rule.start, rule.end, rule.id);
      }
    }
    await store.run('UPDATE weekly_series SET generated_to=? WHERE id=?', end, rule.id);
  }
}
export async function ensureSchedule(store, today, through = today) {
  const target = [offset(today, 90), through].sort().at(-1);
  if (
    !(await store.one(
      `SELECT 1 FROM weekly_series w JOIN users u ON u.id=w."user"
    WHERE u.archived=0 AND generated_to<? AND (until_day IS NULL OR generated_to<until_day) LIMIT 1`,
      target,
    ))
  )
    return;
  await store.transaction(async () => extend(store, target));
}

// Check both concrete bookings and the part of any other series beyond the watermark.
async function validateSeries(store, b, selected, until, skip) {
  const params = [b.user, b.day, until, b.kind, b.start, b.end];
  const booked = await store.all(
    `SELECT day FROM schedule WHERE "user"=? AND day>=? AND day<=?
    AND (kind=? OR ("end">? AND start<?)) ORDER BY day`,
    ...params,
  );
  const clash = booked.find((r) => selected.includes(weekday(r.day)) && !skip.has(r.day));
  check(!clash, conflicts + ' Check ' + clash?.day + '.', 409);
  for (const other of await store.all(
    `SELECT * FROM weekly_series WHERE "user"=? AND
    coalesce(until_day,'2099-12-31')>=? AND first_day<=? AND (kind=? OR ("end">? AND start<?))`,
    ...params,
  )) {
    const from = other.first_day > b.day ? other.first_day : b.day;
    const end = other.until_day && other.until_day < until ? other.until_day : until;
    const otherSkip = await exceptions(store, other.id);
    for (const dow of selected) {
      if (!other.weekdays.includes(String(dow))) continue;
      for (let day = nextDay(from, dow); day <= end; day = offset(day, 7)) {
        check(skip.has(day) || otherSkip.has(day), conflicts + ' Check ' + day + '.', 409);
      }
    }
  }
}

// Caller owns the transaction. Deliver notifications only after commit.
export async function savePlan(store, b, today = phoenix(Date.now()).day) {
  const { one, run } = store;
  const current = b.id && (await one('SELECT * FROM schedule WHERE id=?', b.id));
  if (b.id)
    check(
      current && !(await one('SELECT id FROM shifts WHERE plan=?', b.id)),
      'This shift has already started or been removed.',
      409,
    );
  const following = b.scope === 'following';
  if (following) check(current?.series && current.day >= today, 'Select an upcoming repeating shift.', 409);
  if (b.remove) check(current, 'Choose a shift to remove.');
  const repeating = Array.isArray(b.weekdays);
  const notices = [];
  let skip = new Set();
  if (current?.series) {
    if (following) {
      check(
        !(await one(
          `SELECT 1 FROM shifts s JOIN schedule p ON s.plan=p.id WHERE p.series=? AND p.day>=?`,
          current.series,
          current.day,
        )),
        'This series includes a shift that has already started.',
        409,
      );
      check(b.remove || (repeating && b.day === current.day), 'Edit the series from the selected date.');
      skip = await exceptions(store, current.series);
      await run('UPDATE weekly_series SET until_day=? WHERE id=?', offset(current.day, -1), current.series);
      await run('DELETE FROM schedule WHERE series=? AND day>=?', current.series, current.day);
    } else {
      check(!repeating, 'Choose this and following shifts to change the repeat days.');
      await run('INSERT INTO weekly_skips(series,day) VALUES(?,?)', current.series, current.day);
    }
  }
  if (current && (b.remove || b.user !== current.user)) {
    await notices.push([
      current.user,
      following
        ? 'Your recurring schedule changed from ' + current.day + '.'
        : 'A shift on ' + current.day + ' was ' + (b.remove ? 'canceled.' : 'reassigned.'),
    ]);
  }
  if (b.remove) {
    if (!following) await run('DELETE FROM schedule WHERE id=?', current.id);
    return { notices };
  }
  check(
    await one('SELECT id FROM users WHERE id=? AND admin=0 AND archived=0', b.user ?? 0),
    'Choose a caregiver.',
  );
  date(b.day);
  kind(b.kind);
  check(
    [b.start, b.end].every((t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) && b.start < b.end,
    'End time must follow start time on the same day.',
  );
  let first = b.day;
  if (repeating) {
    const selected = days(b.weekdays);
    const until = b.until ? date(b.until) : lastDate;
    check(b.day >= today, 'Start repeating shifts today or later.');
    first = selected.map((dow) => nextDay(b.day, dow)).sort()[0];
    while (first <= until && skip.has(first))
      first = selected.map((dow) => nextDay(offset(first, 1), dow)).sort()[0];
    check(first <= until, 'Select at least one shift date within the repeat period.');
    if (current && !following) await run('DELETE FROM schedule WHERE id=?', current.id);
    await validateSeries(store, b, selected, until, skip);
    const series = (
      await run(
        `INSERT INTO weekly_series("user",kind,start,"end",weekdays,first_day,until_day,generated_to)
      VALUES(?,?,?,?,?,?,?,?)`,
        b.user,
        b.kind,
        b.start,
        b.end,
        selected.join(''),
        b.day,
        b.until || null,
        offset(b.day, -1),
      )
    ).lastInsertRowid;
    for (const day of skip)
      if (day >= b.day && day <= until) await run('INSERT INTO weekly_skips(series,day) VALUES(?,?)', series, day);
    await extend(store, [offset(today, 90), first].sort().at(-1));
    const names = selected.map((i) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]).join(', ');
    await notices.push([b.user, 'Weekly ' + b.kind + ' shifts on ' + names + ' starting ' + first + '.']);
  } else {
    await extend(store, b.day);
    check(
      !(await one(
        `SELECT 1 FROM schedule WHERE "user"=? AND day=? AND id<>?
      AND (kind=? OR ("end">? AND start<?))`,
        b.user,
        b.day,
        b.id || 0,
        b.kind,
        b.start,
        b.end,
      )),
      conflicts,
      409,
    );
    const values = [b.user, b.day, b.kind, b.start, b.end];
    if (current)
      await run(
        'UPDATE schedule SET "user"=?,day=?,kind=?,start=?,"end"=?,reminded=0,series=NULL WHERE id=?',
        ...values,
        b.id,
      );
    else await run('INSERT INTO schedule("user",day,kind,start,"end") VALUES(?,?,?,?,?)', ...values);
    await notices.push([
      b.user,
      'Your ' + b.kind + ' shift on ' + b.day + ' was ' + (current ? 'updated.' : 'scheduled.'),
    ]);
  }
  return { day: first, notices };
}
