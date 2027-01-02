import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { application } from '../server/http.js';
import { instant, openStore, phoenix } from '../server/store.js';

const admin = { email: 'test@example.org', password: 'isolated-test-account' };
const webOrigin = 'https://ruckuslabs.co';
const person = { name: 'Test One', phone: '2025550100', rate: 2300 };
const first = { last: '0100', pin: '0025' };
async function setup(t, options = {}) {
  const out = [];
  const app = await application({
    file: ':memory:',
    send: async (sub, payload) => out.push(JSON.parse(payload).body),
    ...options,
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.server.close());
  const root = 'http://localhost:' + app.server.address().port;
  function client(origin = root) {
    let cookie = '',
      token = '';
    const device = randomUUID();
    return async (path, data, status = 200) => {
      const res = await fetch(root + '/api/' + path, {
        method: data ? 'POST' : 'GET',
        headers: {
          origin,
          'content-type': 'application/json',
          cookie,
          authorization: 'Bearer ' + token,
          'x-caretaker-device': device,
        },
        body: data ? JSON.stringify(data) : undefined,
      });
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      const json = await res.json();
      if (json.token) token = json.token;
      assert.equal(res.status, status, path + ': ' + (json.error || 'unexpected status'));
      return json;
    };
  }
  return { ...app, root, out, client };
}
test('Upgrades carry forward known grocery dates and link existing missed alerts to the right caregiver', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'caretaker-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'demo.sqlite');
  const old = openStore(file);
  old.db.exec(`
    ALTER TABLE groceries DROP COLUMN verified;
    ALTER TABLE groceries DROP COLUMN removed;
    ALTER TABLE users DROP COLUMN missed_alerts_from;
    ALTER TABLE users DROP COLUMN clock_out_reminders_from;
    ALTER TABLE outbox DROP COLUMN caregiver;
    ALTER TABLE outbox DROP COLUMN canceled;
    INSERT INTO users(id,name,admin) VALUES(1,'Admin',1),(2,'One',0);
    INSERT INTO groceries(title,added,bought,user) VALUES('Milk',100,200,2),('Apples',100,NULL,2);
    INSERT INTO schedule(user,day,kind,start,end) VALUES(2,'2026-07-01','morning','07:00','13:00');
    INSERT INTO messages(user,body,created) VALUES(1,'Missed',100);
    INSERT INTO outbox(event,message,kind,created) VALUES('missed-1-2-2026-07-01-07:00',1,'missed',100);
  `);
  old.db.close();
  const store = openStore(file);
  t.after(() => store.db.close());
  assert.deepEqual(
    store.all('SELECT verified FROM groceries ORDER BY id').map((row) => row.verified),
    [200, null],
  );
  assert.equal(store.one('SELECT caregiver FROM outbox').caregiver, 2);
  assert.equal(store.one('SELECT missed_alerts_from FROM users WHERE id=2').missed_alerts_from, 0);
  assert.equal(store.one('SELECT clock_out_reminders_from FROM users WHERE id=2').clock_out_reminders_from, 0);
  assert.deepEqual(store.all('PRAGMA foreign_key_check'), []);
});
test('Public website uses scoped sessions, setup key and one-time invitation', async (t) => {
  const { client, root } = await setup(t, { secure: true, setupKey: 'test', webOrigin });
  const a = client(webOrigin),
    c = client(webOrigin);
  const res = await fetch(root + '/api/state', { method: 'OPTIONS', headers: { origin: webOrigin } });
  assert.equal(res.headers.get('access-control-allow-origin'), webOrigin);
  await client('https://example.org')('admin-login', admin, 403);
  await a('admin-login', admin, 403);
  await a('admin-login', { ...admin, setupKey: 'test' });
  assert.equal((await a('state')).user.admin, true);
  assert.equal((await c('state')).people, undefined);
  await c('person', person, 401);
  const { code } = await a('person', person);
  await a('person', { ...person, phone: '3035550100' }, 409);
  assert.deepEqual(await c('identify', { last: first.last }), { first: true });
  await c('login', first, 401);
  await c('login', { ...first, code });
  assert.deepEqual(await c('identify', { last: first.last }), { first: false });
  const state = await c('state');
  assert.equal(state.people, undefined);
  assert.equal(state.user.phone, undefined);
  await c('person', person, 403);
  await c('report?start=2026-01-01&end=2026-12-31', null, 403);
  await c('logout', {});
  assert.equal((await c('state')).user, undefined);
  await c('login', { ...first, pin: '5555', code }, 401);
  await c('login', first);
  const { id } = (await a('state')).people[0];
  const reset = await a('person', { id, action: 'reset' });
  assert.equal((await c('state')).user, undefined);
  await c('login', { ...first, code }, 401);
  await c('login', { ...first, code: reset.code });
});
test('Only admins can exempt a caregiver from both location checks and alerts', async (t) => {
  const { client, store, notifications, out } = await setup(t);
  const a = client(),
    c = client(),
    other = client();
  await a('admin-login', admin);
  await c('location-setting', null, 401);
  await c('login', { ...first, ...(await a('person', { ...person, locationEnabled: false })) });
  await other('login', {
    last: '0101',
    pin: '4567',
    ...(await a('person', { ...person, name: 'Second', phone: '2025550101' })),
  });
  const { user } = await c('state');
  assert.equal(user.locationEnabled, false);
  const edit = { ...person, id: user.id };
  await c('person', { ...edit, locationEnabled: true }, 403);
  await a('person', { ...edit, locationEnabled: 'false' }, 400);
  await a('person', { ...edit, rate: 2500 });
  assert.equal((await a('state')).people.find((p) => p.id === user.id).locationEnabled, false);
  assert.deepEqual(await c('location-setting'), { enabled: false });
  assert.deepEqual(await other('location-setting?user=' + user.id), { enabled: true });
  store.run("INSERT INTO subscriptions VALUES('test',1,'{}')");
  const { id: shift, locationEnabled } = await c('clock-in', {
    kind: 'morning',
    shareLocation: true,
    locationEnabled: true,
  });
  assert.equal(locationEnabled, false);
  const reading = { shift, latitude: 40, longitude: -70, accuracy: 8, timestamp: Date.now() };
  await c('location', { ...reading, phase: 'in' }, 409);
  const { active } = await c('state');
  await c('task', { shift, id: active.tasks[0].id, done: true });
  const end = await c('clock-out', { shift, notes: 'Shift complete', shareLocation: false });
  assert.equal(end.locationEnabled, false);
  await c('location', { ...reading, phase: 'out' }, 409);
  const record = (await a('state')).shifts.find((s) => s.id === shift);
  assert.deepEqual(record.locations, { in: 'disabled', out: 'disabled' });
  assert.ok(record.tasks[0].done && record.exited);
  assert.equal(record.notes, 'Shift complete');
  for (const phase of ['in', 'out']) {
    const entry = await a('location-details', { shift, phase });
    assert.equal(entry.needs_review, 0);
    for (const field of ['latitude', 'longitude', 'accuracy', 'radius', 'distance', 'received'])
      assert.equal(entry[field], null);
  }
  await notifications.tick(Date.now() + 20 * 60000);
  assert.deepEqual(out, ['New shift note. Open Caretaker to review.']);
  assert.equal((await a('inbox')).messages[0].kind, 'shift_note');
  assert.equal(store.one('SELECT count(*) n FROM outbox WHERE canceled IS NULL').n, 0);
  await other('clock-in', { kind: 'morning', locationEnabled: false, shareLocation: false });
  assert.equal((await a('state')).messages[0].kind, 'location_missing');
  assert.equal(out.length, 2);
});

test('Location changes cancel outstanding requests and preserve historical readings', async (t) => {
  const { client, notifications } = await setup(t);
  const a = client(),
    c = client();
  await a('admin-login', admin);
  await c('login', { ...first, ...(await a('person', person)) });
  const { user } = await c('state');
  const setChecks = (locationEnabled) => a('person', { ...person, id: user.id, locationEnabled });
  const { id: shift } = await c('clock-in', { kind: 'morning', shareLocation: true });
  const reading = { latitude: 40, longitude: -70, accuracy: 10, timestamp: Date.now() };
  await setChecks(false);
  assert.deepEqual(await c('location-setting'), { enabled: false });
  await c('location', { shift, phase: 'in', ...reading }, 409);
  await setChecks(true);
  assert.deepEqual(await c('location-setting'), { enabled: true });
  await c('location', { shift, phase: 'in', ...reading }, 409);
  await c('clock-out', { shift, shareLocation: true });
  assert.deepEqual(await c('location', { shift, phase: 'out', ...reading }), { saved: true });
  await setChecks(false);
  await notifications.tick(Date.now() + 120000);
  const state = await a('state');
  assert.deepEqual(state.shifts[0].locations, { in: 'disabled', out: 'saved' });
  assert.equal((await a('location-details', { shift, phase: 'out' })).latitude, reading.latitude);
  assert.deepEqual(state.messages, []);
});

test('Schedules, both task lists, server time, isolation, shared stock, groceries and historical rates', async (t) => {
  const { client, store } = await setup(t);
  const a = client(),
    c = client(),
    other = client();
  await a('admin-login', admin);
  await c('login', { ...first, ...(await a('person', person)) });
  await other('login', {
    last: '0101',
    pin: '5511',
    ...(await a('person', { ...person, name: 'Two', phone: '2025550101' })),
  });
  const { day, user } = await c('state');
  const plan = { user: user.id, day, kind: 'morning', start: '07:15', end: '13:30' };
  await a('plan', plan);
  await a('plan', { ...plan, kind: 'evening' }, 409);
  await a('plan', { ...plan, kind: 'evening', start: '18:00', end: '21:30' });
  const schedule = (await c('state')).schedule;
  assert.equal(schedule.length, 2);
  assert.equal((await other('state')).schedule.length, 0);
  await c('clock-in', { kind: 'morning' });
  await c('clock-in', { kind: 'morning' }, 409);
  const { active } = await c('state');
  assert.equal(active.plan, schedule[0].id);
  await a('plan', { id: active.plan, remove: true }, 409);
  const task = { id: active.tasks.find((t) => t.activity === 'bath').id, shift: active.id, done: true };
  await other('task', task, 409);
  const before = Date.now();
  await c('task', { ...task, timestamp: 1 });
  const bath = (await other('state')).latest.bath.done;
  assert.ok(bath >= before && bath <= Date.now());
  await c('task', task);
  assert.equal((await c('state')).latest.bath.done, bath);
  await c('task', { ...task, done: false });
  assert.equal((await c('state')).latest.bath, null);
  await c('task', task);
  await c('task', { ...task, id: active.tasks.find((t) => t.activity === 'litter').id });
  await c('stock', { item: 'Wet wipes', level: 'Low', note: '1 pack' });
  await other('grocery', { title: 'Apples' });
  const item = (await c('state')).groceries[0];
  await c('grocery', { id: item.id, bought: true });
  const shared = await other('state');
  assert.ok(shared.groceries.find((row) => row.id === item.id).bought);
  assert.equal(shared.groceries[0].title, 'Wet wipes');
  assert.equal(shared.stock[0].note, '1 pack');
  assert.ok(shared.latest.litter.done);
  await a('template', { kind: 'morning', items: ['New item'] });
  await a('person', { ...person, id: user.id, rate: 1500 });
  await other('clock-out', { shift: active.id }, 409);
  store.run('UPDATE shifts SET entered=entered-5400500 WHERE id=?', active.id);
  await c('clock-out', { shift: active.id, notes: 'Sample note' });
  await c('task', task, 409);
  const [row] = await a('report?start=' + day + '&end=' + day);
  assert.equal(row.rate, 2300);
  assert.equal(row.hours, 2);
  assert.equal(row.notes, 'Sample note');
  assert.equal(row.tasks[0].title, active.tasks[0].title);
  await c('clock-in', { kind: 'evening' });
  const evening = (await c('state')).active;
  assert.notEqual(evening.tasks[0].title, active.tasks[0].title);
  assert.equal((await a('state')).shifts.length, 2);
});
test('Alerts use opt-in subscriptions and reminders fire once per shift', async (t) => {
  const { client, out, notifications } = await setup(t);
  const a = client(),
    c = client();
  await a('admin-login', admin);
  await c('login', { ...first, ...(await a('person', person)) });
  const { day, user } = await c('state');
  const sub = {
    endpoint: 'https://fcm.googleapis.com/test',
    keys: { auth: Buffer.alloc(16).toString('base64url'), p256dh: Buffer.alloc(65).toString('base64url') },
  };
  await c('subscribe', { ...sub, endpoint: 'https://example.org' }, 400);
  await c('subscribe', sub);
  await a('plan', { day, user: user.id, kind: 'morning', start: '07:00', end: '13:00' });
  await notifications.tick(instant(day, '06:45'));
  await notifications.tick(instant(day, '06:46'));
  assert.equal(out.length, 2);
  assert.match(out[1], /starts soon/);
  await c('subscribe', { ...sub, disable: true });
  await a('plan', { day, user: user.id, kind: 'evening', start: '16:00', end: '20:00' });
  assert.equal(out.length, 2);
  assert.equal((await c('state')).messages.length, 3);
});
test('Invalid attempts are rate limited and day boundaries follow Phoenix', async (t) => {
  const { client } = await setup(t);
  const c = client();
  for (let i = 0; i < 6; i++) await c('login', first, 401);
  await c('login', first, 429);
  assert.equal(phoenix(Date.parse('2026-12-29T06:59:00Z')).day, '2026-12-28');
});

test('Only admins may set reminder preferences, and omitted settings are preserved', async (t) => {
  const { client } = await setup(t);
  const a = client(),
    c = client();
  await a('admin-login', admin);
  const prefs = { missedCheckInAlerts: false, clockOutReminders: false, locationEnabled: false };
  await c('login', { ...first, ...(await a('person', { ...person, ...prefs })) });
  const { user } = await c('state');
  assert.equal(user.clockOutReminders, false);
  assert.equal(user.missedCheckInAlerts, undefined);
  const edit = { ...person, id: user.id };
  await c('person', { ...edit, missedCheckInAlerts: true }, 403);
  await a('person', { ...edit, clockOutReminders: 'off' }, 400);
  await a('person', { ...edit, missedCheckInAlerts: 0 }, 400);
  await a('person', { ...edit, rate: 2020 });
  const saved = (await a('state')).people[0];
  for (const key of Object.keys(prefs)) assert.equal(saved[key], false);
  await a('person', { ...edit, clockOutReminders: true });
  const updated = (await a('state')).people[0];
  assert.equal(updated.clockOutReminders, true);
  assert.equal(updated.missedCheckInAlerts, false);
  assert.equal(updated.locationEnabled, false);
  assert.equal((await c('state')).user.clockOutReminders, true);
});

test('Old missed check-in emails never dispatch, even after re-enabling alerts', async (t) => {
  let dispatches = 0;
  const { client, notifications, store } = await setup(t, {
    mailKey: 'testing',
    dispatch: (cb) => {
      dispatches++;
      cb();
    },
  });
  const a = client();
  await a('admin-login', admin);
  await a('person', person);
  await a('person', { ...person, name: 'Test Two', phone: '2025550101' });
  const people = (await a('state')).people;
  const day = '2098-04-01';
  for (const p of people) {
    assert.ok(p.missedCheckInAlerts && p.clockOutReminders);
    await a('plan', { day, user: p.id, kind: 'morning', start: '08:00', end: '11:00' });
  }
  const cutoff = instant(day, '08:30');
  await notifications.tick(cutoff);
  // Simulate pending email from the previous release.
  store.run("UPDATE outbox SET canceled=NULL WHERE kind='missed'");
  const edit = { ...person, id: people[0].id };
  await a('person', { ...edit, missedCheckInAlerts: false });
  await a('person', { ...edit, missedCheckInAlerts: true });
  const inbox = (await a('state')).messages;
  assert.equal(inbox.length, 2);
  assert.ok(inbox.find((m) => m.body.includes('Test One')).canceled);
  const second = inbox.find((m) => m.body.includes('Test Two'));
  assert.equal(second.canceled, null);
  const due = cutoff + 900000;
  await notifications.tick(due);
  assert.equal(dispatches, 0);
  const pending = async () =>
    (await notifications.mail.exchange('Bearer testing', {}, due)).pending.map((m) => m.id);
  assert.deepEqual(await pending(), []);
  await a('person', {
    ...person,
    name: 'Test Two',
    phone: '2025550101',
    id: people[1].id,
    missedCheckInAlerts: false,
  });
  assert.deepEqual(await pending(), []);
  await notifications.tick(due + 3600000);
  assert.equal(dispatches, 0);
});

test('Missed shift push at 30 min and ordinary messages never email. Urgent alerts retain their grace period', async (t) => {
  let dispatches = 0;
  const { client, notifications, out } = await setup(t, {
    mailKey: 'testing',
    dispatch: (cb) => {
      dispatches++;
      cb();
    },
  });
  const a = client(),
    c = client();
  await a('admin-login', admin);
  await c('login', { ...first, ...(await a('person', person)) });
  const { user, day: today } = await c('state');
  await a('subscribe', {
    endpoint: 'https://fcm.googleapis.com/test',
    keys: { auth: Buffer.alloc(16).toString('base64url'), p256dh: Buffer.alloc(65).toString('base64url') },
  });
  const day = '2098-04-01';
  await a('plan', { day, user: user.id, kind: 'morning', start: '08:15', end: '12:00' });
  const cutoff = instant(day, '08:45');
  await notifications.tick(cutoff - 1);
  assert.equal(dispatches, 0);
  assert.equal(out.length, 0);
  await notifications.tick(cutoff);
  await notifications.tick(cutoff + 60000);
  assert.equal(out.length, 1);
  assert.match(out[0], /Missed check-in/);
  await notifications.tick(cutoff + 900000 - 1);
  assert.equal(dispatches, 0);
  await notifications.tick(cutoff + 900000);
  assert.equal(dispatches, 0);
  const { mail } = notifications;
  await assert.rejects(async () => mail.exchange('Bearer incorrect', {}));
  const read = async (now = cutoff + 900000) => (await mail.exchange('Bearer testing', {}, now)).pending;
  assert.equal((await read(cutoff + 900000 - 1)).length, 0);
  assert.deepEqual(await mail.exchange('Bearer testing', { verifyOnly: true }), { ok: true });
  assert.deepEqual(await read(), []);
  assert.ok((await a('inbox')).messages[0].canceled);
  assert.equal((await read()).length, 0);
  await a('plan', { day: today, user: user.id, kind: 'evening', start: '23:58', end: '23:59' });
  const here = { latitude: 40, longitude: -70, accuracy: 15 };
  await a('set-home', { ...here, radius: 26400 });
  const { id: shift } = await c('clock-in', { kind: 'evening', shareLocation: true });
  await c('location', { shift, phase: 'in', timestamp: Date.now(), ...here });
  await notifications.tick(instant(today, '23:58') + 1800000);
  assert.equal(dispatches, 0);
  await c('feedback', { category: 'normal', message: 'Ordinary note' });
  assert.equal(dispatches, 0);
  await c('feedback', { category: 'urgent', message: 'Private detail' });
  await c('feedback', { category: 'supply', message: 'More gloves' });
  await c('stock', { item: 'Diapers', level: 'Low', note: 'two left' });
  await c('stock', { item: 'Diapers', level: 'Low', note: 'two left' });
  const { active } = await c('state');
  await c('clock-out', { shift: active.id, urgent: true, notes: 'Private note', shareLocation: true });
  await c('location', { shift, phase: 'out', timestamp: Date.now(), ...here });
  assert.equal(dispatches, 0);
  const messages = (await a('state')).messages;
  const urgent = messages.find((m) => m.body.includes('Private detail'));
  assert.equal((await read(Date.now())).length, 0);
  assert.equal(out.length, 6);
  assert.equal(out.filter((text) => text.startsWith('New caregiver message')).length, 1);
  assert.ok(!out.join(' ').includes('Ordinary note'));
  assert.ok(!out.join(' ').includes(person.name));
  assert.equal(urgent.seen, 0);
  await a('seen', {}, 404);
  await c('seen', { id: urgent.id });
  assert.equal((await read()).length, 4);
  await a('seen', { id: urgent.id });
  await mail.flush(Date.now() + 900000);
  assert.equal(dispatches, 1);
  assert.equal((await read()).length, 3);
  assert.deepEqual(
    (await read()).map((m) => m.kind),
    ['supply', 'supply', 'urgent'],
  );
  assert.ok(!JSON.stringify(await read()).includes('Private'));
  assert.ok((await a('state')).messages.some((m) => m.body.includes('Private detail')));
  assert.ok(!(await c('state')).messages.some((m) => m.body.includes('Private detail')));
});

test('Announcements appear at the next login, are isolated by recipient, and stay acknowledged across devices', async (t) => {
  const { client, store, out } = await setup(t, { webOrigin });
  const adminClient = client(webOrigin),
    one = client(webOrigin),
    two = client(webOrigin),
    device = client(webOrigin);
  await adminClient('admin-login', admin);
  const invite = await adminClient('person', person);
  await one('login', { ...first, ...invite });
  const { user } = await one('state');
  const invited = await adminClient('person', { ...person, name: 'Worker Two', phone: '2025550101' });
  await one('announce', { audience: 'all', body: 'No' }, 403);
  await adminClient('announce', { audience: 'one', user: 9999, body: 'Invalid' }, 400);
  await adminClient('announce', { audience: 'all', body: ' ' }, 400);
  await adminClient('announce', { audience: 'any', body: 'Invalid' }, 400);
  const privateNote = await adminClient('announce', {
    audience: 'one',
    user: user.id,
    title: 'Shift note',
    body: 'Private note',
  });
  const everyone = await adminClient('announce', { audience: 'all', body: 'Hello team' });
  assert.equal(privateNote.count, 1);
  assert.equal(everyone.count, 2);
  assert.equal((await one('state')).announcement, null);
  await one('acknowledge', { id: privateNote.id }, 404);
  await one('end-announcement', { id: everyone.id }, 403);
  const secondLogin = { last: '0101', pin: '2222' };
  await two('login', { ...secondLogin, ...invited });
  const secondState = await two('state');
  assert.equal(secondState.announcement.body, 'Hello team');
  assert.doesNotMatch(JSON.stringify(secondState), /Private note|recipients|announcements/);
  await two('acknowledge', { id: privateNote.id }, 404);
  await two('acknowledge', { id: everyone.id });
  assert.equal((await two('state')).announcement, null);
  await one('logout', {});
  await one('login', first);
  assert.equal((await one('state')).announcement.title, 'Shift note');
  await one('logout', {});
  await one('login', first);
  assert.equal((await one('state')).announcement.body, 'Private note');
  await one('acknowledge', { id: privateNote.id });
  await device('login', first);
  assert.equal((await device('state')).announcement.id, everyone.id);
  await device('acknowledge', { id: everyone.id });
  assert.equal((await one('state')).announcement, null);
  const active = (await adminClient('state')).announcements;
  assert.equal(active.length, 2);
  assert.ok(active.every((a) => a.recipients.every((r) => r.acknowledged)));
  const retired = await adminClient('announce', { audience: 'all', body: 'Expired' });
  await adminClient('end-announcement', { id: retired.id });
  await two('logout', {});
  await two('login', secondLogin);
  assert.equal((await two('state')).announcement, null);
  assert.equal((await adminClient('state')).announcements.length, 2);
  assert.equal(store.one('SELECT count(*) n FROM outbox').n, 0);
  assert.equal(out.length, 0);
});

test('Only the admin can delete their own notifications and deletion cancels only that email', async (t) => {
  let dispatches = 0;
  const { client, notifications, store } = await setup(t, {
    mailKey: 'testing',
    dispatch: (done) => {
      dispatches++;
      done();
    },
  });
  const a = client(),
    otherDevice = client(),
    c = client();
  await a('admin-login', admin);
  await otherDevice('admin-login', admin);
  await c('login', { ...first, ...(await a('person', person)) });
  const day = '2098-04-01';
  await a('plan', { day, user: (await c('state')).user.id, kind: 'morning', start: '08:00', end: '13:00' });
  const cutoff = instant(day, '08:30');
  await notifications.tick(cutoff);
  const { id } = (await a('state')).messages.find((m) => m.kind === 'missed');
  const own = (await c('state')).messages[0].id;
  await c('delete-notification', { id }, 403);
  await c('delete-notification', { id: own }, 403);
  await a('delete-notification', { id: own }, 404);
  assert.equal((await a('state')).messages[0].seen, 0);
  await a('delete-notification', { id });
  await otherDevice('seen', { id }, 404);
  await otherDevice('delete-notification', { id }, 404);
  await notifications.tick(cutoff + 900000);
  assert.equal(dispatches, 0);
  assert.equal((await otherDevice('state')).messages.length, 0);
  assert.equal((await c('state')).messages[0].id, own);
  assert.equal(store.one('SELECT count(*) AS n FROM schedule').n, 1);
  await c('feedback', { category: 'urgent', message: 'Check this' });
  await c('feedback', { category: 'supply', message: 'Stock request' });
  await c('feedback', { category: 'normal', message: 'Regular feedback' });
  const [regular, supply, urgent] = (await a('state')).messages;
  await a('seen', { id: regular.id });
  await a('delete-notification', { id: regular.id });
  const due = cutoff + 900000;
  await notifications.mail.flush(due);
  assert.equal(dispatches, 1);
  await a('delete-notification', { id: urgent.id });
  const pending = (await notifications.mail.exchange('Bearer testing', {}, due)).pending;
  assert.deepEqual(
    pending.map((m) => m.kind),
    ['supply'],
  );
  assert.deepEqual(
    (await otherDevice('state')).messages.map((m) => [m.id, m.seen]),
    [[supply.id, 0]],
  );
});

test('Adding an item already needed is a no-op for both roles, including simultaneous adds and translated labels', async (t) => {
  const { client, store } = await setup(t);
  const a = client(),
    c = client();
  await a('admin-login', admin);
  await c('login', { ...first, ...(await a('person', person)) });
  const results = await Promise.all([
    a('grocery', { title: 'Paper towels' }),
    c('grocery', { title: '  PAPER   towels ' }),
  ]);
  assert.equal(results.filter((r) => r.alreadyNeeded).length, 1);
  const rows = () => store.all('SELECT * FROM groceries ORDER BY id');
  const before = rows();
  assert.equal(before.length, 1);
  assert.equal(before[0].verified, null);
  const id = before[0].id;
  assert.ok((await a('grocery', { title: 'Paper Towels' })).alreadyNeeded);
  assert.ok((await c('grocery', { title: 'Toallas de papel', translatedId: id })).alreadyNeeded);
  assert.deepEqual(rows(), before);
  await c('grocery', { id, bought: true });
  assert.ok((await c('grocery', { title: 'Toallas de papel', translatedId: id })).restored);
  await a('remove-grocery', { id });
  await c('grocery', { title: 'Toallas de papel', translatedId: id }, 404);
  assert.equal((await a('state')).groceries.length, 0);
});

test('Adding a past purchase reuses the same row and keeps its name, date and saved position', async (t) => {
  const { client, store } = await setup(t);
  const a = client(),
    c = client();
  await a('admin-login', admin);
  await c('login', { ...first, ...(await a('person', person)) });
  for (const title of ['Whole Milk', 'Tea', 'Milk']) await a('grocery', { title });
  await c('grocery-order', { original: [3, 2, 1], order: [2, 1, 3] });
  const list = async (who) => (await who('state')).groceries;
  await c('grocery', { id: 1, bought: true });
  const purchased = (await list(a)).at(-1);
  const responses = await Promise.all([
    a('grocery', { title: '  whole   MILK ' }),
    c('grocery', { title: 'Whole milk' }),
  ]);
  assert.equal(responses.filter((r) => r.restored).length, 1);
  assert.equal(responses.filter((r) => r.alreadyNeeded).length, 1);
  const current = await list(c);
  assert.deepEqual(
    current.map((i) => i.id),
    [2, 1, 3],
  );
  assert.deepEqual(current[1], { ...purchased, bought: null, verified: purchased.bought });
  await c('grocery', { id: 1, bought: true });
  await c('grocery', { title: 'Whole Milk 2%' });
  assert.equal((await list(a)).at(-1).id, 1);
  await a('remove-grocery', { id: 1 });
  await c('grocery', { title: 'Whole milk' });
  assert.deepEqual(
    (await list(a)).map((i) => i.id),
    [5, 4, 2, 3],
  );
  assert.equal(store.one('SELECT bought FROM groceries WHERE id=5').bought, null);
});

test('When older purchases have the same name, only the most recent one returns to To buy', async (t) => {
  const { client, store } = await setup(t);
  const a = client();
  await a('admin-login', admin);
  for (const date of [300, 100, 200]) {
    store.run('INSERT INTO groceries(title,added,bought,"user") VALUES(?,?,?,1)', 'Café', date - 10, date);
  }
  await a('grocery', { title: 'CAFE\u0301' });
  const rows = (await a('state')).groceries;
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((r) => r.bought),
    [null, 200, 100],
  );
  assert.equal(rows[0].verified, 300);
});

test('Shared grocery order preserves purchases, additions and other people’s edits', async (t) => {
  const { client, store } = await setup(t);
  const a = client(),
    c = client();
  await a('admin-login', admin);
  await c('login', { ...first, ...(await a('person', person)) });
  const ids = async (who) => (await who('state')).groceries.map((i) => i.id);
  for (const title of ['Carrots', 'Cereal', 'Baby carrots', 'Bananas']) await c('grocery', { title });
  const original = await ids(a);
  assert.deepEqual(original, [4, 3, 2, 1]);
  const order = [2, 4, 1, 3];
  const fields = () => store.all('SELECT id,title,added,bought,user FROM groceries ORDER BY id');
  const snapshot = fields();
  await client()('grocery-order', { original, order }, 401);
  await a('grocery-order', { original, order });
  assert.deepEqual(fields(), snapshot);
  assert.deepEqual(await ids(c), order);
  await c('grocery-order', { original, order: original }, 409);
  await a('grocery-order', { original: order, order: [2, 2, 1, 3] }, 400);
  await a('grocery-order', { original: order, order: [2, 4, 1, 12] }, 400);
  await a('grocery-order', { original: order, order: [2, 4, 1] }, 400);
  await a('grocery-order', { original: [2, 4, 1, 9], order: [9, 4, 1, 2] }, 409);
  assert.deepEqual(await ids(c), order);
  await a('grocery', { title: 'Tea' });
  await c('grocery-order', { original: order, order: [4, 2, 1, 3] });
  assert.deepEqual(await ids(a), [5, 4, 2, 1, 3]);
  const before = await ids(c);
  await a('grocery', { id: 2, bought: true });
  const oldPurchase = Date.now() - 90 * 86400000;
  store.run('UPDATE groceries SET bought=?, verified=? WHERE id=2', oldPurchase, oldPurchase);
  await c('grocery-order', { original: before, order: before.toReversed() }, 409);
  assert.deepEqual(await ids(a), [5, 4, 1, 3, 2]);
  const purchased = fields()[1];
  await a('grocery-order', { original: [5, 4, 1, 3], order: [3, 1, 4, 5] });
  assert.deepEqual(await ids(c), [3, 1, 4, 5, 2]);
  assert.deepEqual(fields()[1], purchased);
  await c('grocery', { id: 2, bought: false });
  assert.deepEqual(await ids(a), [3, 1, 2, 4, 5]);
  assert.equal((await a('state')).groceries[2].verified, oldPurchase);
  assert.equal(store.one('SELECT count(DISTINCT coalesce(sort_id,id)) n FROM groceries').n, 5);
});

test('Repeating announcements are per sign-in, with independent dismissals and changeable frequency', async (t) => {
  const { client, store } = await setup(t, { webOrigin });
  const a = client(webOrigin),
    c = client(webOrigin),
    d = client(webOrigin);
  await a('admin-login', admin);
  const invite = await a('person', person);
  const note = { audience: 'all', body: 'Example' };
  await a('announce', { ...note, persistent: 'false' }, 400);
  const firstNotice = await a('announce', note);
  const message = await a('announce', { ...note, persistent: true });
  const after = await a('announce', { ...note, body: 'Other note' });
  const next = async (who) => (await who('state')).announcement;
  await c('login', { ...first, ...invite });
  assert.equal((await next(c)).persistent, 0);
  await c('acknowledge', firstNotice);
  assert.equal((await next(c)).persistent, 1);
  await c('acknowledge', { id: message.id, dismissOnly: true });
  assert.equal((await next(c)).id, after.id);
  await c('acknowledge', after);
  assert.equal(await next(c), null);
  const adminItem = async (id) => (await a('state')).announcements.find((n) => n.id === id);
  assert.equal((await adminItem(message.id)).recipients[0].acknowledged, null);
  await d('login', first);
  assert.equal((await next(d)).id, message.id);
  await d('acknowledge', message);
  assert.ok((await adminItem(message.id)).recipients[0].acknowledged);
  assert.equal(await next(d), null);
  await c('logout', {});
  await c('login', first);
  assert.equal((await next(c)).id, message.id);
  assert.equal(await next(d), null);
  await c('acknowledge', message);
  assert.equal(await next(c), null);
  const freq = { id: firstNotice.id, persistent: true };
  await c('announcement-frequency', freq, 403);
  await a('announcement-frequency', { id: message.id }, 400);
  await a('announcement-frequency', freq);
  assert.equal(await next(c), null);
  await d('logout', {});
  await d('login', first);
  assert.equal((await next(d)).id, firstNotice.id);
  await d('acknowledge', firstNotice);
  assert.equal((await next(d)).id, message.id);
  await a('announcement-frequency', { ...freq, persistent: false });
  await a('end-announcement', message);
  await a('announcement-frequency', { id: message.id, persistent: true }, 404);
  await d('logout', {});
  await c('logout', {});
  assert.equal(store.one('SELECT count(*) n FROM announcement_dismissals').n, 0);
  await c('login', first);
  assert.equal(await next(c), null);
  assert.equal(store.one('SELECT count(*) n FROM outbox').n, 0);
});

test('Selected caregivers receive one shared announcement with private, independent receipts', async (t) => {
  const { client, store, out } = await setup(t, { webOrigin });
  const a = client(webOrigin),
    c = client(webOrigin),
    d = client(webOrigin),
    excluded = client(webOrigin);
  await a('admin-login', admin);
  const invites = [];
  for (const [index, name] of ['Ada', 'Bea', 'Cal', 'Dan'].entries()) {
    const phone = '202555011' + index;
    const invite = await a('person', { ...person, name, phone });
    invites.push({ ...invite, last: phone.slice(-4), pin: '1122' });
  }
  const { people, user: owner } = await a('state');
  const [ada, bea, cal, dan] = people.map((p) => p.id);
  await a('person', { id: dan, action: 'archive' });
  await c('login', invites[0]);
  const message = { audience: 'selected', users: [cal, ada], body: 'For two caregivers' };
  await c('announce', message, 403);
  for (const users of [[], null, ada, [ada, ada], [ada, dan], [ada, owner.id], [ada, 9999], [ada, '2']])
    await a('announce', { ...message, users }, 400);
  assert.equal((await a('state')).announcements.length, 0);
  const notice = await a('announce', message);
  assert.equal(notice.count, 2);
  assert.equal((await c('state')).announcement, null);
  const active = async () => (await a('state')).announcements.find((item) => item.id === notice.id);
  assert.deepEqual(
    (await active()).recipients.map((r) => r.name),
    ['Ada', 'Cal'],
  );
  await excluded('login', invites[1]);
  assert.equal((await excluded('state')).announcement, null);
  await excluded('acknowledge', { id: notice.id }, 404);
  await c('logout', {});
  await c('login', invites[0]);
  await d('login', invites[2]);
  for (const who of [c, d]) {
    const delivered = (await who('state')).announcement;
    assert.equal(delivered.id, notice.id);
    assert.equal(delivered.recipients, undefined);
  }
  await c('acknowledge', { id: notice.id });
  assert.equal((await c('state')).announcement, null);
  assert.equal((await d('state')).announcement.id, notice.id);
  assert.deepEqual(
    (await active()).recipients.map((r) => !!r.acknowledged),
    [true, false],
  );
  await d('acknowledge', { id: notice.id });
  await a('announcement-frequency', { id: notice.id, persistent: true });
  for (const [index, who] of [c, excluded, d].entries()) {
    await who('logout', {});
    await who('login', invites[index]);
    assert.equal((await who('state')).announcement?.id, index === 1 ? undefined : notice.id);
  }
  await a('end-announcement', { id: notice.id });
  const solo = await a('announce', { ...message, users: [bea] });
  const everyone = await a('announce', { ...message, users: [cal, bea, ada] });
  assert.equal(solo.count, 1);
  assert.equal(everyone.count, 3);
  assert.deepEqual(
    (await a('state')).announcements.map((n) => n.audience),
    ['all', 'one'],
  );
  assert.equal(store.one('SELECT count(*) n FROM outbox').n, 0);
  assert.equal(out.length, 0);
});

test('Grocery verification survives unchecking. Only admins can remove an item from the shared list', async (t) => {
  const { client, store } = await setup(t);
  const a = client(),
    c = client();
  await a('admin-login', admin);
  await c('login', { ...first, ...(await a('person', person)) });
  for (const title of ['Brown rice', 'Soap', 'Rice']) await c('grocery', { title });
  const list = async (who) => (await who('state')).groceries;
  const [item] = await list(a);
  const { id } = item;
  assert.equal(item.verified, null);
  const start = Date.now();
  await c('grocery', { id, bought: true, verified: 1 });
  const verified = (await list(a)).at(-1);
  assert.equal(verified.verified, verified.bought);
  assert.ok(verified.verified >= start);
  await a('grocery', { id, bought: true });
  assert.equal((await list(c)).at(-1).verified, verified.bought);
  await a('grocery', { id, bought: false });
  assert.equal((await list(c))[0].verified, verified.bought);
  await c('grocery-order', { original: [3, 2, 1], order: [2, 3, 1] });
  await client()('remove-grocery', { id }, 401);
  await c('remove-grocery', { id }, 403);
  await a('remove-grocery', { id });
  await a('remove-grocery', { id }, 404);
  await c('grocery-order', { original: [2, 3, 1], order: [1, 3, 2] }, 409);
  await c('grocery', { title: 'Rice' });
  assert.deepEqual(
    (await list(a)).map((i) => i.id),
    [4, 2, 1],
  );
  await c('grocery', { id, bought: true }, 404);
  store.run('UPDATE groceries SET verified=1 WHERE id=1');
  await c('grocery', { id: 1, bought: true });
  assert.ok((await list(a)).at(-1).verified >= start);
  await a('remove-grocery', { id: 1 });
  assert.deepEqual(
    (await list(c)).map((i) => i.id),
    [4, 2],
  );
});

test('Completed shift changes require an admin and never act on an open shift', async (t) => {
  const { client } = await setup(t);
  const a = client(),
    c = client();
  await a('admin-login', admin);
  await c('login', { ...first, ...(await a('person', person)) });
  const { id } = await c('clock-in', { kind: 'morning' });
  const ref = { id, revision: 0 };
  for (const action of ['edit-completed', 'remove-completed']) {
    await client()(action, ref, 401);
    await a(action, ref, 409);
  }
  await c('clock-out', { shift: id });
  await c('edit-completed', ref, 403);
  await c('remove-completed', ref, 403);
  await a('remove-completed', { id }, 409);
  await a('remove-completed', ref);
  assert.deepEqual((await c('state')).history, []);
  const next = await c('clock-in', { kind: 'morning' });
  assert.notEqual(next.id, id);
  await a('remove-completed', ref, 409);
});

test('Device sessions renew on use, resume announcements, expire when idle and honor sign-out', async (t) => {
  const { client, store, root } = await setup(t, { webOrigin });
  const a = client(webOrigin),
    c = client(webOrigin);
  const { token } = await a('admin-login', admin);
  await c('login', { ...first, ...(await a('person', person)) });
  const day = 86400000;
  const sessions = () => store.all('SELECT expires FROM sessions');
  assert.equal(sessions().length, 2);
  assert.ok(sessions().every((s) => s.expires >= Date.now() + 29 * day));
  const wrongDevice = await fetch(root + '/api/state', {
    headers: { origin: webOrigin, authorization: 'Bearer ' + token, 'x-caretaker-device': randomUUID() },
  });
  assert.equal((await wrongDevice.json()).user, undefined);
  store.run('UPDATE sessions SET expires=?', Date.now() + 60000);
  const notice = await a('announce', { audience: 'all', body: 'New after login' });
  assert.equal((await c('state')).announcement, null);
  assert.equal((await c('state?resume=1')).announcement.id, notice.id);
  await c('acknowledge', { id: notice.id });
  assert.equal((await c('state?resume=1')).announcement, null);
  assert.ok(sessions().every((s) => s.expires >= Date.now() + 29 * day));
  await a('logout', {});
  assert.equal((await a('state')).user, undefined);
  assert.equal(sessions().length, 1);
  store.run('UPDATE sessions SET expires=?', Date.now() - 1);
  assert.equal((await c('state?resume=1')).user, undefined);
  await c('inbox', null, 401);
});

test('Admin push opens the matching private message and device tests only reach the enrolled endpoint', async (t) => {
  const sent = [];
  const { client, notifications } = await setup(t, {
    mailKey: 'demo',
    send: async (sub, data) => sent.push([sub.endpoint, JSON.parse(data)]),
  });
  const a = client(),
    c = client();
  await a('admin-login', admin);
  await c('login', { ...first, ...(await a('person', { ...person, locationEnabled: false })) });
  const keys = { auth: Buffer.alloc(16).toString('base64url'), p256dh: Buffer.alloc(65).toString('base64url') };
  const phone = { endpoint: 'https://web.push.apple.com/demo', keys };
  const other = { endpoint: 'https://fcm.googleapis.com/other', keys };
  await a('subscribe', phone);
  await c('subscribe', other);
  await c('test-push', phone, 403);
  await a('test-push', other, 404);
  await a('test-push', phone);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], phone.endpoint);
  assert.match(sent[0][1].body, /Test notification/);
  assert.equal((await a('inbox')).messages.length, 0);
  await c('feedback', { category: 'normal', message: 'private feedback' });
  const { id: shift } = await c('clock-in', { kind: 'morning' });
  await c('clock-out', { shift, notes: 'private shift note' });
  const { messages } = await a('inbox');
  assert.deepEqual(
    messages.map((m) => m.kind),
    ['shift_note', 'normal'],
  );
  assert.equal(sent.length, 3);
  for (const [index, [endpoint, payload]] of sent.slice(1).entries()) {
    assert.equal(endpoint, phone.endpoint);
    assert.equal(payload.notice, messages[1 - index].id);
    assert.ok(!payload.body.includes('private'));
    assert.ok(!payload.body.includes(person.name));
    assert.match((await a('seen', { id: payload.notice })).body, /private/);
  }
  assert.equal((await c('inbox')).messages.length, 0);
  assert.deepEqual((await notifications.mail.exchange('Bearer demo', {}, Date.now() + 3600000)).pending, []);
});
