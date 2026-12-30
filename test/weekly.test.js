import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore, instant, windows } from '../server/store.js';
import { ensureSchedule, offset, weekday } from '../server/schedule.js';
import { care } from '../server/care.js';
import { auth } from '../server/auth.js';
import { alerts } from '../server/alerts.js';

const start = '2027-01-03'; // Sunday
const admin = { id: 1, admin: 1 };
async function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: instant(start, '06:00') });
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  store.run("INSERT INTO users(id,name,admin) VALUES(1,'Test admin',1)");
  for (let i = 2; i <= 5; i++)
    store.run('INSERT INTO users(id,name,phone) VALUES(?,?,?)', i, 'Worker ' + i, '202555010' + i);
  const pushes = [];
  const notices = await alerts(store, { send: async (sub, data) => pushes.push(JSON.parse(data).body) });
  const app = care(store, notices);
  const act = async (id, path, b) =>
    app.update(path, { id, admin: id === 1 ? 1 : 0, name: 'Worker ' + id, rate: 2000 }, b);
  const state = async (id = 1, month = '') =>
    app.state({ id, admin: id === 1 ? 1 : 0 }, new URLSearchParams({ month }));
  const plan = async (b) => app.update('plan', admin, b);
  const byDay = (day) => store.one('SELECT * FROM schedule WHERE day=?', day);
  return { store, notices, pushes, act, state, plan, byDay };
}
const morning = { user: 2, day: start, kind: 'morning', ...windows.morning, weekdays: [0, 1, 3] };

test('Weekly assignments cover all fourteen slots, extend beyond 90 days and respect month boundaries', async (t) => {
  const { store, plan, state, act } = await fixture(t);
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
      await plan({ user, kind, day: start, ...windows[kind], weekdays });
    }
  }
  for (const month of ['2027-01', '2027-03', '2028-02', '2028-02']) {
    const schedule = (await state(1, month)).schedule;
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
  assert.ok((await state(2)).schedule.every((p) => p.user === 2));
  await assert.rejects(async () => act(2, 'plan', morning), /unavailable/);
  await assert.rejects(async () => plan(morning), /overlapping/);
});

test('Single exceptions survive expansion and edits to future dates; worked dates stay unchanged', async (t) => {
  const { plan, state, byDay, store, act } = await fixture(t);
  await plan(morning);
  const initial = byDay(start);
  await act(2, 'clock-in', { kind: 'morning' });
  assert.equal((await state(2)).active.plan, initial.id);
  await assert.rejects(async () => plan({ id: initial.id, remove: true, scope: 'following' }), /started/);
  await act(2, 'clock-out', { shift: (await state(2)).active.id });
  const second = byDay(offset(start, 1)),
    third = byDay(offset(start, 3)),
    fourth = byDay(offset(start, 7));
  await plan({ id: third.id, remove: true });
  await plan({ id: fourth.id, day: fourth.day, kind: 'morning', ...windows.morning, user: 4 });
  const changes = { ...morning, user: 3, scope: 'following', id: second.id, day: second.day, start: '08:00' };
  await plan(changes);
  await ensureSchedule(store, '2028-05-01');
  assert.equal(byDay(start).id, initial.id);
  assert.equal((await state(1, '2027-01')).shifts[0].plan, initial.id);
  assert.equal(byDay(second.day).user, 3);
  assert.equal(byDay(third.day), undefined);
  assert.equal(byDay(fourth.day).user, 4);
  const next = byDay(offset(start, 8));
  assert.equal(next.start, '08:00');
  await plan({ id: next.id, scope: 'following', remove: true });
  await ensureSchedule(store, '2029-01-01');
  assert.equal(byDay(next.day), undefined);
  assert.equal(byDay(fourth.day).user, 4);
  assert.ok(!store.one('SELECT 1 FROM schedule WHERE day>=?', next.day));
});

test('Inclusive end, no hidden overlaps, atomic rollback and archived users do not regenerate', async (t) => {
  const { plan, store, byDay } = await fixture(t);
  await assert.rejects(async () => plan({ ...morning, weekdays: [] }));
  await assert.rejects(async () => plan({ ...morning, weekdays: [7] }));
  await assert.rejects(async () => plan({ ...morning, until: '2026-12-31' }));
  await plan({ ...morning, until: offset(start, 7) });
  assert.equal(store.one('SELECT count(*) n FROM schedule').n, 4);
  const day = offset(start, 8);
  await plan({ ...morning, day });
  await assert.rejects(async () => plan({ ...morning, day: offset(start, 700), kind: 'evening' }), /overlapping/);
  await assert.rejects(
    async () => plan({ ...morning, weekdays: undefined, day: offset(start, 700) }),
    /overlapping/,
  );
  const original = byDay(day);
  await plan({ ...morning, day, user: 3 });
  await assert.rejects(
    async () => plan({ ...morning, user: 3, day, id: original.id, scope: 'following' }),
    /overlapping/,
  );
  assert.equal(store.one('SELECT id FROM schedule WHERE id=?', original.id).id, original.id);
  await auth(store, {}).manage({ id: 2, action: 'archive' });
  await ensureSchedule(store, '2029-05-01');
  assert.equal(store.one('SELECT count(*) n FROM schedule WHERE user=2').n, 0);
});
test('Recurring shifts trigger one start reminder and one missed check, with no extra alerts for skipped dates', async (t) => {
  const { notices, plan, state, byDay } = await fixture(t);
  await plan(morning);
  await plan({ id: byDay(offset(start, 1)).id, remove: true });
  await notices.tick(instant(start, '06:45'));
  await notices.tick(instant(start, '06:46'));
  assert.equal((await state(2)).messages.filter((m) => m.body.includes('starts soon')).length, 1);
  await notices.tick(instant(start, '07:29'));
  assert.equal((await state()).messages.length, 0);
  await notices.tick(instant(start, '07:30'));
  await notices.tick(instant(offset(start, 1), '07:30'));
  assert.equal((await state()).messages.length, 1);
});

test('Missed alerts can be muted per caregiver without replay or affecting pre-shift reminders', async (t) => {
  const { store, state, notices, plan, pushes } = await fixture(t);
  const edit = async (enabled) =>
    auth(store, {}).manage({
      id: 2,
      name: 'Worker 2',
      phone: '2025550102',
      rate: 2000,
      missedCheckInAlerts: enabled,
    });
  await edit(false);
  await plan(morning);
  await plan({ ...morning, user: 3, weekdays: undefined });
  store.run("INSERT INTO subscriptions VALUES ('admin',1,'{}')");
  await notices.tick(instant(start, '06:45'));
  assert.equal((await state(2)).messages.filter((m) => m.body.includes('starts soon')).length, 1);
  t.mock.timers.setTime(instant(start, '07:31'));
  await notices.tick();
  assert.equal(pushes.length, 1);
  assert.equal((await state()).messages.length, 1);
  assert.match((await state()).messages[0].body, /Worker 3 missed/);
  assert.equal((await state()).schedule.filter((p) => p.day === start).length, 2);
  await edit(true);
  await (await alerts(store)).tick();
  assert.equal((await state()).messages.length, 1);
  await notices.tick(instant(offset(start, 1), '07:30'));
  assert.equal(pushes.length, 2);
  assert.match((await state()).messages[0].body, /Worker 2 missed/);
});

test('Clock-out preferences apply to open shifts, including the follow-up, with no catch-up reminders', async (t) => {
  const { store, state, notices, plan, act, pushes } = await fixture(t);
  const edit = async (id, enabled) =>
    auth(store, {}).manage({
      id,
      name: 'Worker ' + id,
      phone: '202555010' + id,
      rate: 2000,
      clockOutReminders: enabled,
    });
  await plan({ ...morning, weekdays: undefined, end: '12:30' });
  for (const id of [2, 3, 4]) {
    store.run("INSERT INTO subscriptions VALUES (?,?,'{}')", 'client' + id, id);
    await act(id, 'clock-in', { kind: 'morning' });
  }
  await edit(2, false);
  await edit(3, false);
  await notices.tick(instant(start, '12:30'));
  await notices.tick(instant(start, '12:45'));
  assert.deepEqual(pushes, []);
  await notices.tick(instant(start, '13:00'));
  assert.equal(pushes.length, 1);
  assert.match(pushes[0], /ending/);
  await edit(4, false);
  t.mock.timers.setTime(instant(start, '13:16'));
  await notices.tick();
  await edit(2, true);
  await edit(3, true);
  await edit(4, true);
  assert.equal(store.one('SELECT count(*) n FROM subscriptions').n, 3);
  await (await alerts(store)).tick();
  assert.equal(pushes.length, 1);
  for (const id of [2, 3, 4]) {
    assert.ok((await state(id)).active);
    assert.equal((await state(id)).messages.filter((m) => m.body.includes('clock out')).length, id === 4 ? 1 : 0);
  }
  await act(2, 'clock-out', { shift: (await state(2)).active.id });
  await act(2, 'clock-in', { kind: 'evening' });
  await notices.tick(instant(start, '20:00'));
  await notices.tick(instant(start, '20:15'));
  assert.equal(pushes.length, 3);
  assert.match(pushes[2], /still clocked in/);
});

test('Sunday bath, Monday sheets, Wednesday combined prompt, once per shift and household day', async (t) => {
  const { act, state } = await fixture(t);
  const scheduled = async (id) =>
    (await state(id)).active.tasks.filter((t) => t.scheduled && !t.done && !t.covered).map((t) => t.activity);
  for (const [n, expected] of [
    [0, ['bath']],
    [1, ['sheets']],
    [2, []],
    [3, ['bath', 'sheets']],
  ]) {
    t.mock.timers.setTime(instant(offset(start, n), '07:00'));
    await act(2, 'clock-in', { kind: 'morning' });
    const s = (await state(2)).active;
    assert.deepEqual(await scheduled(2), expected);
    assert.equal(s.routine_seen, 0);
    await assert.rejects(async () => act(3, 'routine-seen', { shift: s.id }), /active/);
    await act(2, 'routine-seen', { shift: s.id });
    assert.equal((await state(2)).active.routine_seen, 1);
    if (n === 3)
      await act(2, 'task', { shift: s.id, id: s.tasks.find((t) => t.activity === 'bath').id, done: true });
    await act(2, 'clock-out', { shift: s.id });
  }
  t.mock.timers.setTime(instant(offset(start, 3), '16:00'));
  await act(3, 'clock-in', { kind: 'evening' });
  assert.deepEqual(await scheduled(3), ['sheets']);
  const s = (await state(3)).active;
  const bath = s.tasks.find((t) => t.activity === 'bath');
  assert.equal(bath.covered.name, 'Worker 2');
  assert.equal(bath.done, null);
  await assert.rejects(async () => act(3, 'routines', { bath: [], sheets: [] }), /unavailable/);
  await act(1, 'routines', { bath: [4], sheets: [] });
  assert.deepEqual(await scheduled(3), ['sheets']);
  await act(3, 'clock-out', { shift: s.id });
  t.mock.timers.setTime(instant(offset(start, 4), '07:00'));
  await act(3, 'clock-in', { kind: 'morning' });
  assert.deepEqual(await scheduled(3), ['bath']);
});

test('Only the open shift gets a second clock-out reminder at its own end plus 15 minutes', async (t) => {
  const { plan, act, state, store, notices, pushes } = await fixture(t);
  await plan({ ...morning, end: '12:25' });
  await plan({ ...morning, user: 3, end: '12:25' });
  store.run("INSERT INTO subscriptions VALUES('test',2,'{}')");
  for (const id of [2, 3]) await act(id, 'clock-in', { kind: 'morning' });
  const cutoff = instant(start, '12:40');
  await notices.tick(cutoff - 900001);
  assert.deepEqual(pushes, []);
  await notices.tick(cutoff - 900000);
  assert.match(pushes[0], /ending/);
  await act(3, 'clock-out', { shift: (await state(3)).active.id });
  await notices.tick(cutoff - 1);
  assert.equal(pushes.length, 1);
  await notices.tick(cutoff);
  await notices.tick(cutoff + 30000);
  await (await alerts(store)).tick(cutoff + 60000);
  assert.equal(pushes.length, 2);
  assert.match(pushes[1], /still clocked in/);
  assert.ok((await state(2)).active);
  for (const id of [1, 2, 3]) {
    assert.equal(
      (await state(id)).messages.filter((m) => m.body.includes('still clocked in')).length,
      id === 2 ? 1 : 0,
    );
  }
  // The three unlocated clock events alert the admin. The overdue reminder only goes to the caregiver.
  assert.deepEqual(
    store.all('SELECT kind FROM outbox').map((m) => m.kind),
    Array(3).fill('location_missing'),
  );
});

test('A delayed check sends only the follow-up and ignores clock-ins after the cutoff', async (t) => {
  const { act, state, notices } = await fixture(t);
  await act(2, 'clock-in', { kind: 'evening' });
  t.mock.timers.setTime(instant(start, '20:20'));
  await act(3, 'clock-in', { kind: 'evening' });
  await notices.tick();
  await notices.tick();
  assert.equal((await state(2)).messages.length, 1);
  assert.match((await state(2)).messages[0].body, /still clocked in/);
  assert.equal((await state(3)).messages.length, 0);
});

test('Shared care history includes sheets and completed laundry, without counting partial laundry steps', async (t) => {
  const { act, state, store } = await fixture(t);
  await act(1, 'template', { kind: 'morning', items: ['Start laundry', 'Wash clothes', 'Put away laundry'] });
  await act(2, 'clock-in', { kind: 'morning' });
  const { id: shift, tasks } = (await state(2)).active;
  assert.equal(tasks.filter((t) => t.activity === 'laundry').length, 1);
  assert.equal(tasks[1].activity, 'laundry');
  const check = (task, done = true) => act(2, 'task', { shift, id: task.id, done });
  await check(tasks[0]);
  await check(tasks[2]);
  assert.equal((await state(3)).latest.laundry, null);
  await check(tasks[1]);
  await check(tasks.find((t) => t.activity === 'sheets'));
  const { latest } = await state(1);
  assert.equal(latest.sheets.name, 'Worker 2');
  assert.equal(latest.laundry.name, 'Worker 2');
  assert.equal(latest.laundry.done, Date.now());
  store.run('UPDATE tasks SET activity=NULL WHERE id=?', tasks[1].id);
  assert.deepEqual((await state(3)).latest.laundry, latest.laundry);
  await check(tasks[1], false);
  assert.equal((await state(3)).latest.laundry, null);
  await act(3, 'clock-in', { kind: 'evening' });
  assert.equal((await state(3)).active.tasks.find((t) => t.activity === 'laundry').required, 0);
});

test('Last bath and litter show who did each task, including custom checklists, across shifts and after undo', async (t) => {
  const { act, state, store } = await fixture(t);
  for (const kind of ['morning', 'evening']) {
    await act(1, 'template', {
      kind,
      items: ['Clean cat litter box', 'Give a bath', 'Clean bathroom', 'Buy cat litter'],
    });
    const tasks = (await state()).checklists[kind];
    assert.equal(tasks.filter((t) => t.activity === 'bath').length, 1);
    assert.equal(tasks.filter((t) => t.activity === 'litter').length, 1);
    assert.ok(!tasks[2].activity && !tasks[3].activity);
  }
  const doTask = async (id, activity, done = true) => {
    const shift = (await state(id)).active;
    const task = shift.tasks.find((t) => t.activity === activity);
    await act(id, 'task', { shift: shift.id, id: task.id, done });
  };
  await act(2, 'clock-in', { kind: 'morning' });
  const morningShift = (await state(2)).active;
  assert.equal(morningShift.tasks.filter((t) => t.activity === 'litter').length, 1);
  assert.equal(morningShift.tasks[0].required, 1);
  assert.equal(morningShift.tasks[0].scheduled, 0);
  await doTask(2, 'bath');
  await doTask(2, 'litter');
  const first = (await state(3)).latest;
  assert.equal(first.litter.name, 'Worker 2');
  assert.equal(first.bath.done, Date.now());
  await act(2, 'clock-out', { shift: morningShift.id });
  store.run("UPDATE users SET name='Updated name' WHERE id=2");
  t.mock.timers.setTime(instant(start, '16:00'));
  await act(3, 'clock-in', { kind: 'evening' });
  const evening = (await state(3)).active;
  assert.equal(evening.tasks[0].covered, undefined);
  assert.equal(evening.tasks[1].covered.name, 'Worker 2');
  await doTask(3, 'litter');
  for (const id of [1, 2, 3, 4]) {
    const { latest } = await state(id);
    assert.equal(latest.litter.name, 'Worker 3');
    assert.equal(latest.litter.done, Date.now());
    assert.equal(latest.bath.name, 'Worker 2');
    assert.deepEqual(Object.keys(latest.litter).sort(), ['done', 'name']);
  }
  await doTask(3, 'litter', false);
  assert.deepEqual((await state()).latest, first);
  await doTask(3, 'litter');
  await act(3, 'clock-out', { shift: evening.id });
  assert.equal((await state(4)).latest.litter.name, 'Worker 3');
});

test('Editing completed hours updates pay and history, preserving original readings, checklist and rate', async (t) => {
  const { store, act, plan, state, notices } = await fixture(t);
  await plan(morning);
  const entered = instant(start, '07:05') + 12345;
  t.mock.timers.setTime(entered);
  const { id } = await act(2, 'clock-in', { kind: 'morning', shareLocation: false });
  const bath = (await state(2)).active.tasks.find((t) => t.activity === 'bath');
  await act(2, 'task', { shift: id, id: bath.id, done: true });
  const exited = instant(start, '12:35') + 12346;
  t.mock.timers.setTime(exited);
  await act(2, 'clock-out', { shift: id, shareLocation: true, notes: 'Original' });
  const before = (await state()).shifts[0];
  const report = async () => (await care(store, notices).report(start, start))[0];
  const edit = async (change) =>
    act(1, 'edit-completed', {
      id,
      revision: 0,
      start: '07:05',
      end: '12:35',
      endDay: start,
      notes: 'Corrected',
      ...change,
    });
  assert.equal((await report()).hours, 6);
  for (const change of [
    { start: '06:80' },
    { endDay: '2027-02-30' },
    { notes: 42 },
    { notes: 'x'.repeat(3001) },
    { end: '06:00' },
    { end: '13:00' },
  ])
    await assert.rejects(async () => edit(change));
  assert.equal((await report()).notes, 'Original');
  await edit({ rate: 1, user: 3 });
  assert.equal((await report()).hours, 6);
  assert.equal((await report()).exited, exited);
  assert.equal((await report()).entered, entered);
  await assert.rejects(async () => edit({}), /changed/);
  await assert.rejects(async () => act(1, 'remove-completed', { id, revision: 0 }), /changed/);
  await edit({ revision: 1, start: '08:30', end: '11:45' });
  const after = (await state()).shifts[0];
  assert.equal(after.original_entered, entered);
  assert.equal(after.original_exited, exited);
  assert.equal(after.locations.out, 'pending');
  assert.equal(after.plan, before.plan);
  assert.deepEqual(before.tasks, after.tasks);
  assert.equal((await state(2)).history[0].exited, instant(start, '11:45'));
  assert.equal((await report()).entered, instant(start, '08:30'));
  assert.equal((await report()).notes, 'Corrected');
  assert.equal((await report()).hours, 3);
  assert.equal((await report()).rate, 2000);
  assert.equal((await report()).user, 2);
  assert.equal(
    (
      await act(2, 'location', {
        shift: id,
        phase: 'out',
        latitude: 30,
        longitude: -110,
        accuracy: 10,
        timestamp: exited,
      })
    ).saved,
    true,
  );
  t.mock.timers.setTime(instant(start, '16:00'));
  await act(2, 'clock-in', { kind: 'evening' });
  t.mock.timers.setTime(instant(start, '17:45'));
  await assert.rejects(async () => edit({ revision: 2, end: '16:30' }), /overlap/);
  assert.equal((await report()).hours, 3);
});

test('Removing a completed occurrence excludes it from reports and care history without regenerating it or sending missed alerts', async (t) => {
  const { store, act, plan, state, notices, byDay } = await fixture(t);
  await plan(morning);
  const original = byDay(start);
  const next = byDay(offset(start, 1));
  t.mock.timers.setTime(instant(start, '07:35'));
  const { id } = await act(2, 'clock-in', { kind: 'morning', shareLocation: false });
  const bath = (await state(2)).active.tasks.find((t) => t.activity === 'bath');
  await act(2, 'task', { shift: id, id: bath.id, done: true });
  t.mock.timers.setTime(instant(start, '13:00'));
  await act(2, 'clock-out', { shift: id, shareLocation: true, notes: 'Needs attention', urgent: true });
  assert.equal((await state(3)).latest.bath.done, instant(start, '07:35'));
  await act(3, 'clock-in', { kind: 'evening', shareLocation: true });
  const covered = async () => (await state(3)).active.tasks.find((t) => t.activity === 'bath').covered;
  assert.ok(await covered());
  const count = store.one('SELECT count(*) n FROM messages').n;
  await act(1, 'remove-completed', { id, revision: 0 });
  await assert.rejects(async () => act(1, 'location-details', { shift: id, phase: 'in' }), /not found/);
  await assert.rejects(
    async () => act(2, 'location', { shift: id, phase: 'out', error: 'denied' }),
    /no longer open/,
  );
  assert.deepEqual(await care(store, notices).report(start, start), []);
  assert.equal((await state(3)).latest.bath, null);
  assert.equal(await covered(), undefined);
  assert.equal((await state()).shifts.length, 1);
  assert.deepEqual((await state(2)).history, []);
  assert.ok(store.one('SELECT 1 FROM weekly_skips WHERE series=? AND day=?', original.series, start));
  await ensureSchedule(store, start, '2028-04-10');
  await notices.tick();
  assert.equal(byDay(start), undefined);
  assert.deepEqual(byDay(offset(start, 1)), next);
  assert.equal(store.one('SELECT count(*) n FROM messages').n, count);
  assert.deepEqual(
    store.all('SELECT kind FROM outbox WHERE canceled IS NULL').map((row) => row.kind),
    ['urgent'],
  );
});
