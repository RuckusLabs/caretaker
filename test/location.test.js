import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore, instant } from '../server/store.js';
import { care } from '../server/care.js';
import { alerts } from '../server/alerts.js';

const home = { latitude: 40, longitude: -70, radius: 5 * 5280 };
const day = '2027-01-03';
function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: instant(day, '07:00') });
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  store.run("INSERT INTO users(id,name,admin) VALUES(1,'Admin',1),(2,'Worker',0),(3,'Other',0)");
  const notices = alerts(store, options);
  const app = care(store, notices);
  const user = (id) => ({ id, admin: id === 1, name: 'Demo', rate: 2000 });
  const act = (id, path, b = {}) => app.update(path, user(id), b);
  const state = (id) => app.state(user(id), new URLSearchParams());
  const enter = (shareLocation = true) => act(2, 'clock-in', { shareLocation, kind: 'morning' }).id;
  const sample = (shift, phase = 'in', overrides = {}) => ({
    shift,
    phase,
    latitude: 40.001,
    longitude: -70,
    accuracy: 10,
    timestamp: Date.now(),
    ...overrides,
  });
  const details = (shift, phase = 'in') => act(1, 'location-details', { shift, phase });
  return { app, act, state, enter, sample, details, notices, store };
}

test('Location checks are optional, one per clock event and limited to the owner and admin', (t) => {
  const { act, state, sample, enter, details, app } = setup(t);
  act(1, 'set-home', home);
  const shift = enter();
  const point = sample(shift);
  assert.throws(() => act(3, 'location', point), /no longer/);
  assert.throws(() => act(2, 'location', sample(shift, 'out')), /no longer/);
  for (const path of ['home', 'set-home', 'location-details']) {
    assert.throws(() => act(2, path, point), /unavailable/);
  }
  assert.throws(() => act(1, 'location', point), /unavailable/);
  t.mock.timers.tick(9000);
  assert.deepEqual(act(2, 'location', point), { saved: true });
  assert.throws(() => act(2, 'location', point), /no longer/);
  assert.equal(details(shift).latitude, point.latitude);
  assert.equal(details(shift).status, 'inside');
  assert.equal(details(shift).accuracy, 33);
  assert.ok(Math.abs(details(shift).distance - 365) <= 1);
  assert.equal(state(2).active.entered, instant(day, '07:00'));
  t.mock.timers.setTime(instant(day, '13:00'));
  act(2, 'clock-out', { shift, shareLocation: true });
  act(2, 'location', sample(shift, 'out', { latitude: 40.1, status: 'inside' }));
  assert.equal(details(shift, 'out').status, 'outside');
  assert.deepEqual(state(1).shifts[0].locations, { in: 'inside', out: 'outside' });
  for (const payload of [state(1), state(2), state(3), app.report(day, day)]) {
    assert.doesNotMatch(JSON.stringify(payload), /latitude|longitude|40\.001/);
  }
  assert.doesNotMatch(JSON.stringify(state(2)), /locations|hasHome/);
  assert.deepEqual(
    state(1).messages.map((m) => m.kind),
    ['location_outside'],
  );
});

test('A five-mile boundary includes uncertainty and changing the home preserves prior checks', (t) => {
  const { act, enter, sample, details } = setup(t);
  const shift = enter();
  const latitude = home.latitude + (((5 * 1609.344) / 6371000) * 180) / Math.PI;
  act(2, 'location', sample(shift, 'in', { latitude }));
  assert.equal(details(shift).status, 'saved');
  act(1, 'set-home', home);
  assert.equal(details(shift).status, 'uncertain');
  assert.equal(details(shift).distance, 26400);
  act(1, 'set-home', { ...home, radius: 5280 });
  assert.equal(details(shift).radius, 26400);
  assert.equal(details(shift).status, 'uncertain');
  assert.equal(act(1, 'home').radius, 5280);
  for (const overrides of [
    { latitude: -91 },
    { longitude: 181 },
    { accuracy: 26400 },
    { radius: 0 },
    { radius: '5280' },
  ])
    assert.throws(() => act(1, 'set-home', { ...home, ...overrides }));
  assert.equal(act(1, 'home').radius, 5280);
});

test('Skipping, denying, timing out, and admin clock-out save times without inventing coordinates', (t) => {
  const { act, state, enter, sample, details } = setup(t);
  act(1, 'set-home', home);
  const first = enter(false);
  assert.equal(details(first).status, 'skipped');
  assert.throws(() => act(2, 'location', sample(first)), /no longer/);
  act(1, 'clock-out', { shift: first, shareLocation: true });
  assert.equal(details(first, 'out').status, 'admin');
  const second = enter();
  act(2, 'location', sample(second, 'in', { error: 'denied' }));
  assert.equal(details(second).status, 'denied');
  assert.equal(details(second).latitude, null);
  act(2, 'clock-out', { shift: second, shareLocation: true });
  t.mock.timers.tick(60001);
  assert.throws(() => act(2, 'location', sample(second, 'out')), /no longer/);
  assert.equal(state(1).shifts.find((s) => s.id === second).locations.out, 'timeout');
  assert.equal(state(2).history.length, 2);
  for (const bad of [
    { latitude: -121 },
    { longitude: 183 },
    { timestamp: Date.now() - 300000 },
    { accuracy: 0 },
    { accuracy: '1' },
  ]) {
    const shift = enter();
    assert.deepEqual(act(2, 'location', sample(shift, 'in', bad)), { saved: false });
    assert.equal(details(shift).latitude, null);
    assert.equal(details(shift).status, 'unavailable');
    act(2, 'clock-out', { shift });
  }
});

test('Out-of-range and missing locations push privately per event with a 15-minute unread email grace', (t) => {
  const pushes = [];
  let dispatches = 0;
  const { store, act, enter, state, notices, sample } = setup(t, {
    mailKey: 'fake-mail-key',
    dispatch: (cb) => {
      dispatches++;
      cb();
    },
    send: async (sub, payload) => pushes.push(JSON.parse(payload)),
  });
  store.run("UPDATE users SET email='admin@example.org' WHERE admin=1");
  store.run("INSERT INTO subscriptions VALUES('sample',1,'{}')");
  act(1, 'set-home', home);
  const shift = enter();
  assert.equal(pushes.length, 0);
  act(2, 'location', sample(shift, 'in', { latitude: 40.1 }));
  assert.equal(pushes.length, 1);
  const checkIn = state(1).messages[0];
  assert.equal(checkIn.kind, 'location_outside');
  assert.match(checkIn.body, /Demo clocked in.*outside the 5-mile radius/);
  assert.equal(pushes[0].notice, checkIn.id);
  assert.doesNotMatch(pushes[0].body, /Demo|40\.1|miles/);
  const query = () => notices.mail.exchange('Bearer fake-mail-key', {}).pending;
  t.mock.timers.tick(60000);
  act(2, 'clock-out', { shift, shareLocation: false });
  const checkOut = state(1).messages[0];
  assert.equal(checkOut.kind, 'location_missing');
  assert.match(checkOut.body, /clocked out.*chose not to share/);
  assert.equal(pushes.length, 2);
  assert.equal(pushes[1].notice, checkOut.id);
  assert.equal(state(2).messages.length, 0);
  t.mock.timers.tick(14 * 60000 - 1);
  notices.tick();
  assert.equal(query().length, 0);
  assert.equal(dispatches, 0);
  act(1, 'seen', { id: checkIn.id });
  t.mock.timers.tick(60000);
  notices.tick();
  assert.equal(query().length, 0);
  assert.equal(dispatches, 0);
  t.mock.timers.tick(1);
  notices.tick();
  notices.tick();
  assert.equal(dispatches, 1);
  assert.deepEqual(
    query().map((m) => ({ ...m })),
    [{ id: checkOut.mail, kind: 'location_missing', email: 'admin@example.org' }],
  );
  assert.equal(pushes.length, 2);
  act(1, 'seen', { id: checkOut.id });
  assert.equal(query().length, 0);
});

test('Abandoned locations resolve once on restart. No retroactive or admin-assisted exceptions', (t) => {
  const { store, act, enter, state, notices, sample } = setup(t);
  act(1, 'set-home', home);
  const shift = enter();
  t.mock.timers.tick(59999);
  notices.tick();
  assert.equal(state(1).messages.length, 0);
  t.mock.timers.tick(2);
  const restarted = alerts(store);
  restarted.tick();
  assert.equal(state(1).messages.length, 1);
  assert.match(state(1).messages[0].body, /timed out/);
  assert.throws(() => act(2, 'location', sample(shift)), /no longer/);
  // Simulate a crash after enqueue but before clearing the review flag.
  store.run("UPDATE location_checks SET needs_review=1 WHERE shift=? AND phase='in'", shift);
  restarted.tick();
  act(1, 'clock-out', { shift });
  const old = store.run(
    "INSERT INTO shifts(user,day,kind,name,rate,entered,exited) VALUES(3,?,'morning','Prior',0,?,?)",
    day,
    Date.now() - 900000,
    Date.now(),
  ).lastInsertRowid;
  store.run("INSERT INTO location_checks(shift,phase,status) VALUES(?,'in','skipped')", old);
  restarted.tick();
  assert.equal(state(1).messages.length, 1);
});

test('An accurate in-range or ambiguous position is quiet. Each missing cause and outside clock-out alerts', (t) => {
  const { act, enter, state, notices, sample } = setup(t);
  act(1, 'set-home', home);
  const first = enter();
  act(2, 'location', sample(first));
  act(2, 'clock-out', { shift: first, shareLocation: true });
  act(2, 'location', sample(first, 'out', { latitude: 40.0724, accuracy: 100 }));
  assert.equal(state(1).messages.length, 0);
  for (const error of ['denied', 'unavailable', 'timeout']) {
    const shift = enter();
    act(2, 'location', sample(shift, 'in', { error }));
    assert.equal(state(1).messages[0].kind, 'location_missing');
    act(2, 'clock-out', { shift, shareLocation: true });
    act(2, 'location', sample(shift, 'out', { longitude: -69 }));
    assert.equal(state(1).messages[0].kind, 'location_outside');
    assert.match(state(1).messages[0].body, /clocked out/);
  }
  notices.tick();
  assert.equal(state(1).messages.length, 6);
});
