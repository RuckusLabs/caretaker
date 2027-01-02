import { PGlite } from '@electric-sql/pglite';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { postgresStore } from '../server/postgres.js';
import { handlers } from '../server/api.js';
import { instant, phoenix } from '../server/domain.js';
import { weekday } from '../server/schedule.js';

test('PostgreSQL runs private sign-in, schedules, task records, alerts, grocery changes and payroll', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const schema = readFileSync(
    new URL('../supabase/migrations/20261230010000_caretaker.sql', import.meta.url),
    'utf8',
  );
  await db.exec(
    'CREATE ROLE anon;CREATE ROLE authenticated;' + schema + 'SET search_path = caretaker,pg_catalog;',
  );
  await db.exec(
    readFileSync(
      new URL('../supabase/migrations/20270102163000_handoffs_and_payments.sql', import.meta.url),
      'utf8',
    ),
  );
  for (const relation of ['handoffs', 'shift_payments']) {
    const { rls, allowed } = await db
      .query(
        "SELECT relrowsecurity AS rls, has_table_privilege('authenticated', oid, 'SELECT') OR has_table_privilege('anon', oid, 'INSERT') AS allowed FROM pg_class WHERE oid=$1::regclass",
        ['caretaker.' + relation],
      )
      .then((result) => result.rows[0]);
    assert.equal(rls, true);
    assert.equal(allowed, false);
  }
  const store = postgresStore(async (sql, args) => {
    const r = await db.query(sql, args);
    return Object.assign(r.rows, { count: r.affectedRows });
  });
  assert.equal(
    (await store.one("select has_schema_privilege('anon','caretaker','USAGE') as access")).access,
    false,
  );
  await store.run("INSERT INTO settings VALUES('routines',?)", JSON.stringify({ bath: [0], sheets: [2] }));
  for (const k of ['morning', 'evening'])
    await store.run('INSERT INTO templates VALUES(?,?)', k, JSON.stringify(['Help with meals']));
  const webOrigin = 'https://example.org';
  const { api, notifications } = await handlers(store, { webOrigin, send: async () => {}, mailKey: 'test' });
  function client() {
    const headers = { origin: webOrigin, 'x-caretaker-device': randomUUID() };
    return async (path, b, query = {}) => {
      const result = await api(
        path,
        new URLSearchParams(query),
        { headers, socket: { remoteAddress: 'test' }, method: b ? 'POST' : 'GET' },
        {},
        b || {},
      );
      if (result.token) headers.authorization = 'Bearer ' + result.token;
      return result;
    };
  }
  const a = client(),
    c = client();
  await a('admin-login', { email: 'demo@example.org', password: 'synthetic-example' });
  const { code } = await a('person', { name: 'Demo', phone: '2025550153', rate: 2200 });
  const { day, people } = await a('state');
  const user = people[0].id;
  await a('person', {
    id: user,
    name: 'Demo',
    phone: '2025550153',
    rate: 2200,
    missedCheckInAlerts: false,
    clockOutReminders: false,
  });
  await a('announce', {
    title: 'Reminder',
    body: 'Welcome',
    audience: 'selected',
    users: [user],
    persistent: true,
  });
  const plan = { day, user, kind: 'morning', start: '07:00', end: '13:00', weekdays: [weekday(day)] };
  await a('plan', plan);
  await c('login', { last: '0153', pin: '5050', code });
  const notice = (await c('state')).announcement;
  await c('acknowledge', { id: notice.id });
  await a('announcement-frequency', { id: notice.id, persistent: false });
  await c('grocery', { title: 'Bread' });
  await c('grocery', { title: 'Tea' });
  assert.ok((await a('grocery', { title: ' TEA ' })).alreadyNeeded);
  const items = (await a('state')).groceries.map((i) => i.id);
  assert.equal(items.length, 2);
  await c('grocery-order', { order: items.toReversed(), original: items });
  await a('remove-grocery', { id: items[0] });
  await c('grocery', { id: items[1], bought: true });
  const oldPurchase = Date.now() - 365 * 86400000;
  await store.run('UPDATE groceries SET bought=?, verified=? WHERE id=?', oldPurchase, oldPurchase, items[1]);
  for (const read of [a, c]) {
    const { groceries } = await read('state');
    assert.deepEqual(
      groceries.map((item) => item.id),
      [items[1]],
    );
    assert.equal(groceries[0].bought, oldPurchase);
  }
  assert.ok((await c('grocery', { title: '  BREAD ' })).restored);
  assert.ok((await a('grocery', { title: 'bread' })).alreadyNeeded);
  const restored = (await a('state')).groceries[0];
  assert.equal(restored.id, items[1]);
  assert.equal(restored.bought, null);
  assert.equal(restored.verified, oldPurchase);
  await a('grocery', { id: restored.id, bought: true });
  const repurchased = (await c('state')).groceries[0];
  assert.ok(repurchased.bought > oldPurchase);
  assert.equal(repurchased.verified, repurchased.bought);
  await a('remove-grocery', { id: restored.id });
  assert.equal((await c('state')).groceries.length, 0);
  await c('stock', { item: 'Gloves', level: 'Low' });
  await c('stock', { item: 'Gloves', level: 'Stocked' });
  await a('set-home', { latitude: 33, longitude: -111, radius: 26400 });
  const { id } = await c('clock-in', { kind: 'morning', shareLocation: true });
  await c('location', {
    shift: id,
    phase: 'in',
    latitude: 33,
    longitude: -111,
    accuracy: 30,
    timestamp: Date.now(),
  });
  const active = (await c('state')).active;
  await c('task', { id: active.tasks.find((t) => t.activity === 'bath').id, shift: id, done: true });
  await c('clock-out', { shift: id, notes: 'All done', handoff: 'Check the supplies', important: true });
  assert.equal((await a('state')).handoff.body, 'Check the supplies');
  await notifications.tick();
  const done = (await a('state')).shifts[0];
  assert.equal(done.locations.in, 'inside');
  assert.equal((await c('state')).latest.bath.name, 'Demo');
  assert.equal(typeof done.entered, 'number');
  await a('edit-completed', {
    id,
    revision: 0,
    start: phoenix(done.entered).time,
    end: phoenix(done.exited).time,
    endDay: day,
    notes: 'Corrected',
  });
  const report = () => a('report', null, { start: day, end: day });
  assert.equal((await report())[0].notes, 'Corrected');
  await store.run('UPDATE shifts SET entered=exited-3600000 WHERE id=?', id);
  await a('record-payment', { user, paidOn: day, method: 'Check', entries: [{ id, amount: 2200, revision: 1 }] });
  const paid = (await report())[0];
  assert.equal(paid.paid, 2200);
  assert.equal((await a('state')).dashboard.pay.count, 0);
  await a('undo-payment', { shift: id, receipt: paid.receipt });
  assert.equal((await a('state')).dashboard.pay.amount, 2200);
  await c('stock', { item: 'Gloves', level: 'Low' });
  assert.ok((await a('state')).groceries.some((item) => item.title === 'Gloves' && !item.bought));
  await a('remove-completed', { id, revision: 1 });
  assert.deepEqual(Array.from(await report()), []);
  assert.equal((await c('state')).latest.bath, null);
  await notifications.tick(instant(day, '23:59'));
  assert.ok(
    (await notifications.mail.exchange('Bearer test', {}, Date.now() + 900001)).pending.some(
      (m) => m.kind === 'supply',
    ),
  );
  await c('logout', {});
  await c('login', { last: '0153', pin: '5050' });
  assert.equal((await c('state')).announcement, null);
  await c('feedback', { category: 'normal', message: 'Routine note' });
  assert.equal((await a('inbox')).messages[0].kind, 'normal');
  const monday = instant('2027-01-04', '07:15');
  const exchange = (input) => notifications.mail.exchange('Bearer test', input, monday);
  const { weekly } = await exchange({ weekly: true });
  assert.equal(weekly.start, '2026-12-28');
  await exchange({ weeklyAck: weekly.start });
  assert.equal((await exchange({ weekly: true })).weekly, null);
});
