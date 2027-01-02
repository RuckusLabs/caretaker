import { check } from './auth.js';
import { phoenix } from './domain.js';
import { offset, weekday } from './schedule.js';

export const paidHours = (shift) => Math.floor((shift.exited - shift.entered + 1799999) / 3600000);
const dollars = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const line = ({ name, hours, amount }) =>
  `${name} · ${hours} ${hours === 1 ? 'hour' : 'hours'} · ${dollars(amount)}`;

async function summary(store, start) {
  const end = offset(start, 6);
  const shifts = await store.all(
    `SELECT s."user",s.name,s.rate,s.entered,s.exited,p.amount AS paid FROM shifts s
    LEFT JOIN shift_payments p ON p.shift=s.id AND p.voided IS NULL
    WHERE s.day BETWEEN ? AND ? AND s.removed IS NULL ORDER BY s.entered,s.id`,
    start,
    end,
  );
  const people = new Map();
  const total = { name: 'Total', hours: 0, amount: 0 };
  let open = 0;
  let paid = 0;
  for (const shift of shifts) {
    if (shift.exited == null) {
      open++;
      continue;
    }
    const person = people.get(shift.user) || { hours: 0, amount: 0 };
    person.name = shift.name.replace(/\s+/g, ' ');
    const hours = paidHours(shift);
    person.hours += hours;
    total.hours += hours;
    person.amount += hours * shift.rate;
    total.amount += hours * shift.rate;
    paid += shift.paid || 0;
    people.set(shift.user, person);
  }
  const lines = Array.from(people.values(), line);
  if (!lines.length) lines.push('No completed shifts this week.');
  if (open) lines.push('', `Still clocked in and excluded from pay totals · ${open}`);
  return [
    `Hours & pay · ${start} through ${end} (Arizona)`,
    '',
    ...lines,
    '',
    line(total),
    'Recorded paid · ' + dollars(paid),
    'No payment recorded · ' + dollars(total.amount - paid),
    '',
    'Each completed shift rounds to the nearest hour. Exactly 30 minutes rounds down.',
    'Review the latest hours and any corrections before paying.',
    'https://ruckuslabs.co/caretaker/admin.html#pay=' + start,
  ].join('\n');
}

// The delivery worker can request only the scheduled week. Keep the same
// payload on retry, then retain just the date once the provider accepts it.
export async function weeklyMail(store, input, now) {
  const { one, run } = store;
  const { day, time } = phoenix(now);
  const dow = weekday(day);
  const key = 'weekly_pay';
  const prior = JSON.parse((await one('SELECT value FROM settings WHERE key=?', key))?.value || 'null');
  const save = (value) =>
    run(
      'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      key,
      JSON.stringify(value),
    );
  if (input.weeklyAck !== undefined) {
    check(prior && prior.start === input.weeklyAck, 'Unknown report.');
    await save({ start: prior.start });
    return { ok: true };
  }
  // Tuesday permits catch-up after a delayed Monday run.
  if ((dow !== 1 && dow !== 2) || (dow === 1 && time < '07:15')) return { weekly: null };
  const start = offset(day, -7 - (dow - 1));
  if (prior?.start === start) return { weekly: prior.text ? prior : null };
  const admin = await one('SELECT email FROM users WHERE admin=1 AND archived=0');
  if (!admin?.email) return { weekly: null };
  const weekly = { start, email: admin.email, text: await summary(store, start) };
  await save(weekly);
  return { weekly };
}
