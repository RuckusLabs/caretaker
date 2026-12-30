import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore, instant } from '../server/store.js';
import { care } from '../server/care.js';
import { alerts } from '../server/alerts.js';

const home = { latitude: 40, longitude: -70, radius: 5 * 5280 };
const day = '2027-01-03';
async function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: instant(day, '07:00') });
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  store.run("INSERT INTO users(id,name,admin) VALUES(1,'Admin',1),(2,'Worker',0),(3,'Other',0)");
  const notices = await alerts(store, options);
  const app = care(store, notices);
  const user = (id) => ({ id, admin: id === 1, name: 'Demo', rate: 2000 });
  const act = async (id, path, b = {}) => app.update(path, user(id), b);
  const state = async (id) => app.state(user(id), new URLSearchParams());
  const enter = async (shareLocation = true) => (await act(2, 'clock-in', { shareLocation, kind: 'morning' })).id;
  const sample = (shift, phase = 'in', overrides = {}) => ({
    shift,
    phase,
    latitude: 40.001,
    longitude: -70,
    accuracy: 10,
    timestamp: Date.now(),
    ...overrides,
  });
  const details = async (shift, phase = 'in') => act(1, 'location-details', { shift, phase });
  return { app, act, state, enter, sample, details, notices, store };
}

test('Location checks are optional, one per clock event and limited to the owner and admin', async (t) => {
  const { act, state, sample, enter, details, app } = await setup(t);
  await act(1, 'set-home', home);
  const shift = await enter();
  const point = sample(shift);
  await assert.rejects(async () => act(3, 'location', point), /no longer/);
  await assert.rejects(async () => act(2, 'location', sample(shift, 'out')), /no longer/);
  for (const path of ['home', 'set-home', 'location-details']) {
    await assert.rejects(async () => act(2, path, point), /unavailable/);
  }
  await assert.rejects(async () => act(1, 'location', point), /unavailable/);
  await t.mock.timers.tick(9000);
  assert.deepEqual(await act(2, 'location', point), { saved: true });
  await assert.rejects(async () => act(2, 'location', point), /no longer/);
  assert.equal((await details(shift)).latitude, point.latitude);
  assert.equal((await details(shift)).status, 'inside');
  assert.equal((await details(shift)).accuracy, 33);
  assert.ok(Math.abs((await details(shift)).distance - 365) <= 1);
  assert.equal((await state(2)).active.entered, instant(day, '07:00'));
  t.mock.timers.setTime(instant(day, '13:00'));
  await act(2, 'clock-out', { shift, shareLocation: true });
  await act(2, 'location', sample(shift, 'out', { latitude: 40.1, status: 'inside' }));
  assert.equal((await details(shift, 'out')).status, 'outside');
  assert.deepEqual((await state(1)).shifts[0].locations, { in: 'inside', out: 'outside' });
  for (const payload of [await state(1), await state(2), await state(3), await app.report(day, day)]) {
    assert.doesNotMatch(JSON.stringify(payload), /latitude|longitude|40\.001/);
  }
  assert.doesNotMatch(JSON.stringify(await state(2)), /locations|hasHome/);
  assert.deepEqual(
    (await state(1)).messages.map((m) => m.kind),
    ['location_outside'],
  );
});

test('A five-mile boundary includes uncertainty and changing the home preserves prior checks', async (t) => {
  const { act, enter, sample, details } = await setup(t);
  const shift = await enter();
  const latitude = home.latitude + (((5 * 1609.344) / 6371000) * 180) / Math.PI;
  await act(2, 'location', sample(shift, 'in', { latitude }));
  assert.equal((await details(shift)).status, 'saved');
  await act(1, 'set-home', home);
  assert.equal((await details(shift)).status, 'uncertain');
  assert.equal((await details(shift)).distance, 26400);
  await act(1, 'set-home', { ...home, radius: 5280 });
  assert.equal((await details(shift)).radius, 26400);
  assert.equal((await details(shift)).status, 'uncertain');
  assert.equal((await act(1, 'home')).radius, 5280);
  for (const overrides of [
    { latitude: -91 },
    { longitude: 181 },
    { accuracy: 26400 },
    { radius: 0 },
    { radius: '5280' },
  ])
    await assert.rejects(async () => act(1, 'set-home', { ...home, ...overrides }));
  assert.equal((await act(1, 'home')).radius, 5280);
});

test('Skipping, denying, timing out, and admin clock-out save times without inventing coordinates', async (t) => {
  const { act, state, enter, sample, details } = await setup(t);
  await act(1, 'set-home', home);
  const first = await enter(false);
  assert.equal((await details(first)).status, 'skipped');
  await assert.rejects(async () => act(2, 'location', sample(first)), /no longer/);
  await act(1, 'clock-out', { shift: first, shareLocation: true });
  assert.equal((await details(first, 'out')).status, 'admin');
  const second = await enter();
  await act(2, 'location', sample(second, 'in', { error: 'denied' }));
  assert.equal((await details(second)).status, 'denied');
  assert.equal((await details(second)).latitude, null);
  await act(2, 'clock-out', { shift: second, shareLocation: true });
  await t.mock.timers.tick(60001);
  await assert.rejects(async () => act(2, 'location', sample(second, 'out')), /no longer/);
  assert.equal((await state(1)).shifts.find((s) => s.id === second).locations.out, 'timeout');
  assert.equal((await state(2)).history.length, 2);
  for (const bad of [
    { latitude: -121 },
    { longitude: 183 },
    { timestamp: Date.now() - 300000 },
    { accuracy: 0 },
    { accuracy: '1' },
  ]) {
    const shift = await enter();
    assert.deepEqual(await act(2, 'location', sample(shift, 'in', bad)), { saved: false });
    assert.equal((await details(shift)).latitude, null);
    assert.equal((await details(shift)).status, 'unavailable');
    await act(2, 'clock-out', { shift });
  }
});

test('Out-of-range and missing locations push privately per event with a 15-minute unread email grace', async (t) => {
  const pushes = [];
  let dispatches = 0;
  const { store, act, enter, state, notices, sample } = await setup(t, {
    mailKey: 'fake-mail-key',
    dispatch: (cb) => {
      dispatches++;
      cb();
    },
    send: async (sub, payload) => pushes.push(JSON.parse(payload)),
  });
  store.run("UPDATE users SET email='admin@example.org' WHERE admin=1");
  store.run("INSERT INTO subscriptions VALUES('sample',1,'{}')");
  await act(1, 'set-home', home);
  const shift = await enter();
  assert.equal(pushes.length, 0);
  await act(2, 'location', sample(shift, 'in', { latitude: 40.1 }));
  assert.equal(pushes.length, 1);
  const checkIn = (await state(1)).messages[0];
  assert.equal(checkIn.kind, 'location_outside');
  assert.match(checkIn.body, /Demo clocked in.*outside the 5-mile radius/);
  assert.equal(pushes[0].notice, checkIn.id);
  assert.doesNotMatch(pushes[0].body, /Demo|40\.1|miles/);
  const query = async () => (await notices.mail.exchange('Bearer fake-mail-key', {})).pending;
  await t.mock.timers.tick(60000);
  await act(2, 'clock-out', { shift, shareLocation: false });
  const checkOut = (await state(1)).messages[0];
  assert.equal(checkOut.kind, 'location_missing');
  assert.match(checkOut.body, /clocked out.*chose not to share/);
  assert.equal(pushes.length, 2);
  assert.equal(pushes[1].notice, checkOut.id);
  assert.equal((await state(2)).messages.length, 0);
  await t.mock.timers.tick(14 * 60000 - 1);
  await notices.tick();
  assert.equal((await query()).length, 0);
  assert.equal(dispatches, 0);
  await act(1, 'seen', { id: checkIn.id });
  await t.mock.timers.tick(60000);
  await notices.tick();
  assert.equal((await query()).length, 0);
  assert.equal(dispatches, 0);
  await t.mock.timers.tick(1);
  await notices.tick();
  await notices.tick();
  assert.equal(dispatches, 1);
  assert.deepEqual(
    (await query()).map((m) => ({ ...m })),
    [{ id: checkOut.mail, kind: 'location_missing', email: 'admin@example.org' }],
  );
  assert.equal(pushes.length, 2);
  await act(1, 'seen', { id: checkOut.id });
  assert.equal((await query()).length, 0);
});

test('Abandoned locations resolve once on restart. No retroactive or admin-assisted exceptions', async (t) => {
  const { store, act, enter, state, notices, sample } = await setup(t);
  await act(1, 'set-home', home);
  const shift = await enter();
  await t.mock.timers.tick(59999);
  await notices.tick();
  assert.equal((await state(1)).messages.length, 0);
  await t.mock.timers.tick(2);
  const restarted = await alerts(store);
  await restarted.tick();
  assert.equal((await state(1)).messages.length, 1);
  assert.match((await state(1)).messages[0].body, /timed out/);
  await assert.rejects(async () => act(2, 'location', sample(shift)), /no longer/);
  // Simulate a crash after enqueue but before clearing the review flag.
  store.run("UPDATE location_checks SET needs_review=1 WHERE shift=? AND phase='in'", shift);
  await restarted.tick();
  await act(1, 'clock-out', { shift });
  const old = store.run(
    "INSERT INTO shifts(user,day,kind,name,rate,entered,exited) VALUES(3,?,'morning','Prior',0,?,?)",
    day,
    Date.now() - 900000,
    Date.now(),
  ).lastInsertRowid;
  store.run("INSERT INTO location_checks(shift,phase,status) VALUES(?,'in','skipped')", old);
  await restarted.tick();
  assert.equal((await state(1)).messages.length, 1);
});

test('An accurate in-range or ambiguous position is quiet. Each missing cause and outside clock-out alerts', async (t) => {
  const { act, enter, state, notices, sample } = await setup(t);
  await act(1, 'set-home', home);
  const first = await enter();
  await act(2, 'location', sample(first));
  await act(2, 'clock-out', { shift: first, shareLocation: true });
  await act(2, 'location', sample(first, 'out', { latitude: 40.0724, accuracy: 100 }));
  assert.equal((await state(1)).messages.length, 0);
  for (const error of ['denied', 'unavailable', 'timeout']) {
    const shift = await enter();
    await act(2, 'location', sample(shift, 'in', { error }));
    assert.equal((await state(1)).messages[0].kind, 'location_missing');
    await act(2, 'clock-out', { shift, shareLocation: true });
    await act(2, 'location', sample(shift, 'out', { longitude: -69 }));
    assert.equal((await state(1)).messages[0].kind, 'location_outside');
    assert.match((await state(1)).messages[0].body, /clocked out/);
  }
  await notices.tick();
  assert.equal((await state(1)).messages.length, 6);
});
