import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore, instant, windows } from '../server/store.js';
import { ensureSchedule, offset, weekday } from '../server/schedule.js';
import { care } from '../server/care.js';
import { auth } from '../server/auth.js';
import { alerts } from '../server/alerts.js';

const start = '2027-01-03'; // Sunday
const admin = { id: 1, admin: 1 };
function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: instant(start, '06:00') });
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  store.run("INSERT INTO users(id,name,admin) VALUES(1,'Test admin',1)");
  for (let i = 2; i <= 5; i++)
    store.run('INSERT INTO users(id,name,phone) VALUES(?,?,?)', i, 'Worker ' + i, '202555010' + i);
  const pushes = [];
  const notices = alerts(store, { send: async (sub, data) => pushes.push(JSON.parse(data).body) });
  const app = care(store, notices);
  const act = (id, path, b) =>
    app.update(path, { id, admin: id === 1 ? 1 : 0, name: 'Worker ' + id, rate: 2000 }, b);
  const state = (id = 1, month = '') => app.state({ id, admin: id === 1 ? 1 : 0 }, new URLSearchParams({ month }));
  const plan = (b) => app.update('plan', admin, b);
  const byDay = (day) => store.one('SELECT * FROM schedule WHERE day=?', day);
  return { store, notices, pushes, act, state, plan, byDay };
}
const morning = { user: 2, day: start, kind: 'morning', ...windows.morning, weekdays: [0, 1, 3] };

test('Weekly assignments cover all fourteen slots, extend beyond 90 days and respect month boundaries', (t) => {
  const { store, plan, state, act } = fixture(t);
  const week = [
    [2, 3],
    [3, 4],
    [3, 4],
    [3, 4],
    [3, 4],
    [2, 4],
    [2, 5],
  ];
  for (const [index, kind] of ['morning', 'evening'].entries()) {
    for (const user of new Set(week.map((row) => row[index]))) {
      const weekdays = week.flatMap((row, d) => (row[index] === user ? [d] : []));
      plan({ user, kind, day: start, ...windows[kind], weekdays });
    }
  }
  for (const month of ['2027-01', '2027-03', '2028-02', '2028-02']) {
    const schedule = state(1, month).schedule;
    assert.equal(weekday(schedule[0].day), 0);
    assert.equal(weekday(schedule.at(-1).day), 6);
    assert.equal(schedule.length % 14, 0);
    for (const [i, p] of schedule.entries()) {
      assert.equal(week[weekday(p.day)][i % 2], p.user);
      assert.equal(p.start, windows[p.kind].start);
      assert.ok(p.series);
    }
  }
  assert.equal(store.one('SELECT count(*) n FROM messages').n, 5);
  assert.ok(state(2).schedule.every((p) => p.user === 2));
  assert.throws(() => act(2, 'plan', morning), /unavailable/);
  assert.throws(() => plan(morning), /overlapping/);
});

test('Single exceptions survive expansion and edits to future dates; worked dates stay unchanged', (t) => {
  const { plan, state, byDay, store, act } = fixture(t);
  plan(morning);
  const initial = byDay(start);
  act(2, 'clock-in', { kind: 'morning' });
  assert.equal(state(2).active.plan, initial.id);
  assert.throws(() => plan({ id: initial.id, remove: true, scope: 'following' }), /started/);
  act(2, 'clock-out', { shift: state(2).active.id });
  const second = byDay(offset(start, 1)),
    third = byDay(offset(start, 3)),
    fourth = byDay(offset(start, 7));
  plan({ id: third.id, remove: true });
  plan({ id: fourth.id, day: fourth.day, kind: 'morning', ...windows.morning, user: 4 });
  const changes = { ...morning, user: 3, scope: 'following', id: second.id, day: second.day, start: '08:00' };
  plan(changes);
  ensureSchedule(store, '2028-05-01');
  assert.equal(byDay(start).id, initial.id);
  assert.equal(state(1, '2027-01').shifts[0].plan, initial.id);
  assert.equal(byDay(second.day).user, 3);
  assert.equal(byDay(third.day), undefined);
  assert.equal(byDay(fourth.day).user, 4);
  const next = byDay(offset(start, 8));
  assert.equal(next.start, '08:00');
  plan({ id: next.id, scope: 'following', remove: true });
  ensureSchedule(store, '2029-01-01');
  assert.equal(byDay(next.day), undefined);
  assert.equal(byDay(fourth.day).user, 4);
  assert.ok(!store.one('SELECT 1 FROM schedule WHERE day>=?', next.day));
});

test('Inclusive end, no hidden overlaps, atomic rollback and archived users do not regenerate', (t) => {
  const { plan, store, byDay } = fixture(t);
  assert.throws(() => plan({ ...morning, weekdays: [] }));
  assert.throws(() => plan({ ...morning, weekdays: [7] }));
  assert.throws(() => plan({ ...morning, until: '2026-12-31' }));
  plan({ ...morning, until: offset(start, 7) });
  assert.equal(store.one('SELECT count(*) n FROM schedule').n, 4);
  const day = offset(start, 8);
  plan({ ...morning, day });
  assert.throws(() => plan({ ...morning, day: offset(start, 700), kind: 'evening' }), /overlapping/);
  assert.throws(() => plan({ ...morning, weekdays: undefined, day: offset(start, 700) }), /overlapping/);
  const original = byDay(day);
  plan({ ...morning, day, user: 3 });
  assert.throws(() => plan({ ...morning, user: 3, day, id: original.id, scope: 'following' }), /overlapping/);
  assert.equal(store.one('SELECT id FROM schedule WHERE id=?', original.id).id, original.id);
  auth(store, {}).manage({ id: 2, action: 'archive' });
  ensureSchedule(store, '2029-05-01');
  assert.equal(store.one('SELECT count(*) n FROM schedule WHERE user=2').n, 0);
});
test('Recurring shifts trigger one start reminder and one missed check, with no extra alerts for skipped dates', (t) => {
  const { notices, plan, state, byDay } = fixture(t);
  plan(morning);
  plan({ id: byDay(offset(start, 1)).id, remove: true });
  notices.tick(instant(start, '06:45'));
  notices.tick(instant(start, '06:46'));
  assert.equal(state(2).messages.filter((m) => m.body.includes('starts soon')).length, 1);
  notices.tick(instant(start, '07:29'));
  assert.equal(state().messages.length, 0);
  notices.tick(instant(start, '07:30'));
  notices.tick(instant(offset(start, 1), '07:30'));
  assert.equal(state().messages.length, 1);
});

test('Missed alerts can be muted per caregiver without replay or affecting pre-shift reminders', (t) => {
  const { store, state, notices, plan, pushes } = fixture(t);
  const edit = (enabled) =>
    auth(store, {}).manage({
      id: 2,
      name: 'Worker 2',
      phone: '2025550102',
      rate: 2000,
      missedCheckInAlerts: enabled,
    });
  edit(false);
  plan(morning);
  plan({ ...morning, user: 3, weekdays: undefined });
  store.run("INSERT INTO subscriptions VALUES ('admin',1,'{}')");
  notices.tick(instant(start, '06:45'));
  assert.equal(state(2).messages.filter((m) => m.body.includes('starts soon')).length, 1);
  t.mock.timers.setTime(instant(start, '07:31'));
  notices.tick();
  assert.equal(pushes.length, 1);
  assert.equal(state().messages.length, 1);
  assert.match(state().messages[0].body, /Worker 3 missed/);
  assert.equal(state().schedule.filter((p) => p.day === start).length, 2);
  edit(true);
  alerts(store).tick();
  assert.equal(state().messages.length, 1);
  notices.tick(instant(offset(start, 1), '07:30'));
  assert.equal(pushes.length, 2);
  assert.match(state().messages[0].body, /Worker 2 missed/);
});

test('Clock-out preferences apply to open shifts, including the follow-up, with no catch-up reminders', (t) => {
  const { store, state, notices, plan, act, pushes } = fixture(t);
  const edit = (id, enabled) =>
    auth(store, {}).manage({
      id,
      name: 'Worker ' + id,
      phone: '202555010' + id,
      rate: 2000,
      clockOutReminders: enabled,
    });
  plan({ ...morning, weekdays: undefined, end: '12:30' });
  for (const id of [2, 3, 4]) {
    store.run("INSERT INTO subscriptions VALUES (?,?,'{}')", 'client' + id, id);
    act(id, 'clock-in', { kind: 'morning' });
  }
  edit(2, false);
  edit(3, false);
  notices.tick(instant(start, '12:30'));
  notices.tick(instant(start, '12:45'));
  assert.deepEqual(pushes, []);
  notices.tick(instant(start, '13:00'));
  assert.equal(pushes.length, 1);
  assert.match(pushes[0], /ending/);
  edit(4, false);
  t.mock.timers.setTime(instant(start, '13:16'));
  notices.tick();
  edit(2, true);
  edit(3, true);
  edit(4, true);
  assert.equal(store.one('SELECT count(*) n FROM subscriptions').n, 3);
  alerts(store).tick();
  assert.equal(pushes.length, 1);
  for (const id of [2, 3, 4]) {
    assert.ok(state(id).active);
    assert.equal(state(id).messages.filter((m) => m.body.includes('clock out')).length, id === 4 ? 1 : 0);
  }
  act(2, 'clock-out', { shift: state(2).active.id });
  act(2, 'clock-in', { kind: 'evening' });
  notices.tick(instant(start, '20:00'));
  notices.tick(instant(start, '20:15'));
  assert.equal(pushes.length, 3);
  assert.match(pushes[2], /still clocked in/);
});

test('Sunday bath, Monday sheets, Wednesday combined prompt, once per shift and household day', (t) => {
  const { act, state } = fixture(t);
  const scheduled = (id) =>
    state(id)
      .active.tasks.filter((t) => t.scheduled && !t.done && !t.covered)
      .map((t) => t.activity);
  for (const [n, expected] of [
    [0, ['bath']],
    [1, ['sheets']],
    [2, []],
    [3, ['bath', 'sheets']],
  ]) {
    t.mock.timers.setTime(instant(offset(start, n), '07:00'));
    act(2, 'clock-in', { kind: 'morning' });
    const s = state(2).active;
    assert.deepEqual(scheduled(2), expected);
    assert.equal(s.routine_seen, 0);
    assert.throws(() => act(3, 'routine-seen', { shift: s.id }), /active/);
    act(2, 'routine-seen', { shift: s.id });
    assert.equal(state(2).active.routine_seen, 1);
    if (n === 3) act(2, 'task', { shift: s.id, id: s.tasks.find((t) => t.activity === 'bath').id, done: true });
    act(2, 'clock-out', { shift: s.id });
  }
  t.mock.timers.setTime(instant(offset(start, 3), '16:00'));
  act(3, 'clock-in', { kind: 'evening' });
  assert.deepEqual(scheduled(3), ['sheets']);
  const s = state(3).active;
  const bath = s.tasks.find((t) => t.activity === 'bath');
  assert.equal(bath.covered.name, 'Worker 2');
  assert.equal(bath.done, null);
  assert.throws(() => act(3, 'routines', { bath: [], sheets: [] }), /unavailable/);
  act(1, 'routines', { bath: [4], sheets: [] });
  assert.deepEqual(scheduled(3), ['sheets']);
  act(3, 'clock-out', { shift: s.id });
  t.mock.timers.setTime(instant(offset(start, 4), '07:00'));
  act(3, 'clock-in', { kind: 'morning' });
  assert.deepEqual(scheduled(3), ['bath']);
});

test('Only the open shift gets a second clock-out reminder at its own end plus 15 minutes', (t) => {
  const { plan, act, state, store, notices, pushes } = fixture(t);
  plan({ ...morning, end: '12:25' });
  plan({ ...morning, user: 3, end: '12:25' });
  store.run("INSERT INTO subscriptions VALUES('test',2,'{}')");
  for (const id of [2, 3]) act(id, 'clock-in', { kind: 'morning' });
  const cutoff = instant(start, '12:40');
  notices.tick(cutoff - 900001);
  assert.deepEqual(pushes, []);
  notices.tick(cutoff - 900000);
  assert.match(pushes[0], /ending/);
  act(3, 'clock-out', { shift: state(3).active.id });
  notices.tick(cutoff - 1);
  assert.equal(pushes.length, 1);
  notices.tick(cutoff);
  notices.tick(cutoff + 30000);
  alerts(store).tick(cutoff + 60000);
  assert.equal(pushes.length, 2);
  assert.match(pushes[1], /still clocked in/);
  assert.ok(state(2).active);
  for (const id of [1, 2, 3]) {
    assert.equal(state(id).messages.filter((m) => m.body.includes('still clocked in')).length, id === 2 ? 1 : 0);
  }
  // The three unlocated clock events alert the admin. The overdue reminder only goes to the caregiver.
  assert.deepEqual(
    store.all('SELECT kind FROM outbox').map((m) => m.kind),
    Array(3).fill('location_missing'),
  );
});

test('A delayed check sends only the follow-up and ignores clock-ins after the cutoff', (t) => {
  const { act, state, notices } = fixture(t);
  act(2, 'clock-in', { kind: 'evening' });
  t.mock.timers.setTime(instant(start, '20:20'));
  act(3, 'clock-in', { kind: 'evening' });
  notices.tick();
  notices.tick();
  assert.equal(state(2).messages.length, 1);
  assert.match(state(2).messages[0].body, /still clocked in/);
  assert.equal(state(3).messages.length, 0);
});

test('Last bath and litter show who did each task, including custom checklists, across shifts and after undo', (t) => {
  const { act, state, store } = fixture(t);
  for (const kind of ['morning', 'evening']) {
    act(1, 'template', {
      kind,
      items: ['Clean cat litter box', 'Give a bath', 'Clean bathroom', 'Buy cat litter'],
    });
    const tasks = state().checklists[kind];
    assert.equal(tasks.filter((t) => t.activity === 'bath').length, 1);
    assert.equal(tasks.filter((t) => t.activity === 'litter').length, 1);
    assert.ok(!tasks[2].activity && !tasks[3].activity);
  }
  const doTask = (id, activity, done = true) => {
    const shift = state(id).active;
    const task = shift.tasks.find((t) => t.activity === activity);
    act(id, 'task', { shift: shift.id, id: task.id, done });
  };
  act(2, 'clock-in', { kind: 'morning' });
  const morningShift = state(2).active;
  assert.equal(morningShift.tasks.filter((t) => t.activity === 'litter').length, 1);
  assert.equal(morningShift.tasks[0].required, 1);
  assert.equal(morningShift.tasks[0].scheduled, 0);
  doTask(2, 'bath');
  doTask(2, 'litter');
  const first = state(3).latest;
  assert.equal(first.litter.name, 'Worker 2');
  assert.equal(first.bath.done, Date.now());
  act(2, 'clock-out', { shift: morningShift.id });
  store.run("UPDATE users SET name='Updated name' WHERE id=2");
  t.mock.timers.setTime(instant(start, '16:00'));
  act(3, 'clock-in', { kind: 'evening' });
  const evening = state(3).active;
  assert.equal(evening.tasks[0].covered, undefined);
  assert.equal(evening.tasks[1].covered.name, 'Worker 2');
  doTask(3, 'litter');
  for (const id of [1, 2, 3, 4]) {
    const { latest } = state(id);
    assert.equal(latest.litter.name, 'Worker 3');
    assert.equal(latest.litter.done, Date.now());
    assert.equal(latest.bath.name, 'Worker 2');
    assert.deepEqual(Object.keys(latest.litter).sort(), ['done', 'name']);
  }
  doTask(3, 'litter', false);
  assert.deepEqual(state().latest, first);
  doTask(3, 'litter');
  act(3, 'clock-out', { shift: evening.id });
  assert.equal(state(4).latest.litter.name, 'Worker 3');
});

test('Editing completed hours updates pay and history, preserving original readings, checklist and rate', (t) => {
  const { store, act, plan, state, notices } = fixture(t);
  plan(morning);
  const entered = instant(start, '07:05') + 12345;
  t.mock.timers.setTime(entered);
  const { id } = act(2, 'clock-in', { kind: 'morning', shareLocation: false });
  const bath = state(2).active.tasks.find((t) => t.activity === 'bath');
  act(2, 'task', { shift: id, id: bath.id, done: true });
  const exited = instant(start, '12:35') + 12346;
  t.mock.timers.setTime(exited);
  act(2, 'clock-out', { shift: id, shareLocation: true, notes: 'Original' });
  const before = state().shifts[0];
  const report = () => care(store, notices).report(start, start)[0];
  const edit = (change) =>
    act(1, 'edit-completed', {
      id,
      revision: 0,
      start: '07:05',
      end: '12:35',
      endDay: start,
      notes: 'Corrected',
      ...change,
    });
  assert.equal(report().hours, 6);
  for (const change of [
    { start: '06:80' },
    { endDay: '2027-02-30' },
    { notes: 42 },
    { notes: 'x'.repeat(3001) },
    { end: '06:00' },
    { end: '13:00' },
  ])
    assert.throws(() => edit(change));
  assert.equal(report().notes, 'Original');
  edit({ rate: 1, user: 3 });
  assert.equal(report().hours, 6);
  assert.equal(report().exited, exited);
  assert.equal(report().entered, entered);
  assert.throws(() => edit({}), /changed/);
  assert.throws(() => act(1, 'remove-completed', { id, revision: 0 }), /changed/);
  edit({ revision: 1, start: '08:30', end: '11:45' });
  const after = state().shifts[0];
  assert.equal(after.original_entered, entered);
  assert.equal(after.original_exited, exited);
  assert.equal(after.locations.out, 'pending');
  assert.equal(after.plan, before.plan);
  assert.deepEqual(before.tasks, after.tasks);
  assert.equal(state(2).history[0].exited, instant(start, '11:45'));
  assert.equal(report().entered, instant(start, '08:30'));
  assert.equal(report().notes, 'Corrected');
  assert.equal(report().hours, 3);
  assert.equal(report().rate, 2000);
  assert.equal(report().user, 2);
  assert.equal(
    act(2, 'location', { shift: id, phase: 'out', latitude: 30, longitude: -110, accuracy: 10, timestamp: exited })
      .saved,
    true,
  );
  t.mock.timers.setTime(instant(start, '16:00'));
  act(2, 'clock-in', { kind: 'evening' });
  t.mock.timers.setTime(instant(start, '17:45'));
  assert.throws(() => edit({ revision: 2, end: '16:30' }), /overlap/);
  assert.equal(report().hours, 3);
});

test('Removing a completed occurrence excludes it from reports and care history without regenerating it or sending missed alerts', (t) => {
  const { store, act, plan, state, notices, byDay } = fixture(t);
  plan(morning);
  const original = byDay(start);
  const next = byDay(offset(start, 1));
  t.mock.timers.setTime(instant(start, '07:35'));
  const { id } = act(2, 'clock-in', { kind: 'morning', shareLocation: false });
  const bath = state(2).active.tasks.find((t) => t.activity === 'bath');
  act(2, 'task', { shift: id, id: bath.id, done: true });
  t.mock.timers.setTime(instant(start, '13:00'));
  act(2, 'clock-out', { shift: id, shareLocation: true, notes: 'Needs attention', urgent: true });
  assert.equal(state(3).latest.bath.done, instant(start, '07:35'));
  act(3, 'clock-in', { kind: 'evening', shareLocation: true });
  const covered = () => state(3).active.tasks.find((t) => t.activity === 'bath').covered;
  assert.ok(covered());
  const count = store.one('SELECT count(*) n FROM messages').n;
  act(1, 'remove-completed', { id, revision: 0 });
  assert.throws(() => act(1, 'location-details', { shift: id, phase: 'in' }), /not found/);
  assert.throws(() => act(2, 'location', { shift: id, phase: 'out', error: 'denied' }), /no longer open/);
  assert.deepEqual(care(store, notices).report(start, start), []);
  assert.equal(state(3).latest.bath, null);
  assert.equal(covered(), undefined);
  assert.equal(state().shifts.length, 1);
  assert.deepEqual(state(2).history, []);
  assert.ok(store.one('SELECT 1 FROM weekly_skips WHERE series=? AND day=?', original.series, start));
  ensureSchedule(store, start, '2028-04-10');
  notices.tick();
  assert.equal(byDay(start), undefined);
  assert.deepEqual(byDay(offset(start, 1)), next);
  assert.equal(store.one('SELECT count(*) n FROM messages').n, count);
  assert.deepEqual(
    store.all('SELECT kind FROM outbox WHERE canceled IS NULL').map((row) => row.kind),
    ['urgent'],
  );
});
