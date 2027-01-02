import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore, instant } from '../server/store.js';
import { care } from '../server/care.js';
import { alerts } from '../server/alerts.js';

async function setup(t) {
  t.mock.timers.enable({ apis: ['Date'], now: instant('2027-01-04', '07:30') });
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  const users = [
    null,
    { id: 1, admin: 1, name: 'Admin' },
    { id: 2, name: 'River', admin: 0 },
    { id: 3, name: 'Sky', admin: 0 },
  ];
  for (const u of users.slice(1)) {
    u.rate = 2250;
    u.location_enabled = 0;
    store.run(
      'INSERT INTO users(id,name,admin,rate,location_enabled) VALUES(?,?,?,?,0)',
      u.id,
      u.name,
      u.admin,
      u.rate,
    );
  }
  const notices = await alerts(store, { send: async () => {}, mailKey: 'demo' });
  const app = care(store, notices);
  const state = (id = 1) => app.state(users[id], new URLSearchParams());
  const act = (id, path, b) => app.update(path, users[id], b);
  const tick = (time) => t.mock.timers.setTime(instant('2027-01-04', time));
  return { store, state, act, tick, report: () => app.report('2027-01-01', '2027-01-04'), notices };
}

test('Dashboard separates current and upcoming coverage and handoff shows only shared information on the next active shift', async (t) => {
  const { state, act, tick, store } = await setup(t);
  await act(1, 'plan', { day: '2027-01-04', user: 2, kind: 'morning', start: '07:00', end: '12:00' });
  await act(1, 'plan', { day: '2027-01-04', user: 3, kind: 'evening', start: '16:00', end: '19:00' });
  const { id: shift } = await act(2, 'clock-in', { kind: 'morning' });
  const current = await state();
  assert.equal(current.open[0].name, 'River');
  assert.equal(current.dashboard.next.name, 'Sky');
  assert.equal(current.dashboard.plans[0].shift, shift);
  const item = (await state(2)).active.tasks[0];
  await act(2, 'task', { shift, id: item.id, done: true });
  tick('12:00');
  await assert.rejects(() => act(2, 'clock-out', { shift, important: true }), /Enter a handoff/);
  assert.equal((await state(2)).active.id, shift);
  await act(2, 'clock-out', { shift, handoff: 'Set out towels', important: true, notes: 'For admin only' });
  assert.equal((await state(3)).handoff, null);
  const admin = await state();
  assert.equal(admin.handoff.body, 'Set out towels');
  assert.equal(admin.shifts[0].notes, 'For admin only');
  assert.equal(admin.messages.filter((m) => m.kind === 'shift_note').length, 1);
  assert.deepEqual(admin.dashboard.pay, { count: 1, amount: 9000, start: '2027-01-04' });
  tick('16:00');
  await act(3, 'clock-in', { kind: 'evening' });
  const incoming = await state(3);
  assert.equal(incoming.dashboard, undefined);
  assert.equal(incoming.paymentMethods, undefined);
  assert.equal(incoming.handoff.important, 1);
  assert.equal(incoming.handoff.body, 'Set out towels');
  assert.equal(incoming.handoff.name, 'River');
  assert.ok(!JSON.stringify(incoming).includes('For admin only'));
  assert.ok(!incoming.handoff.tasks.includes(item.title));
  assert.ok(!incoming.handoff.tasks.includes('Do laundry'));
  assert.ok(incoming.handoff.tasks.includes('Change bed sheets'));
  assert.equal(
    incoming.active.tasks.every((t) => !t.done),
    true,
  );
  await act(1, 'edit-completed', {
    id: shift,
    revision: 0,
    notes: 'Private',
    start: '07:30',
    end: '12:00',
    endDay: '2027-01-04',
    handoff: 'Updated',
    important: false,
  });
  assert.equal((await state(3)).handoff.body, 'Updated');
  await act(1, 'remove-completed', { id: shift, revision: 1 });
  assert.equal((await state(3)).handoff, null);
  assert.equal((await state()).dashboard.pay.amount, 0);
  assert.equal(store.one('SELECT count(*) n FROM shift_payments').n, 0);
});

test('Payments are admin-only and atomic across selected shifts. A stale correction cannot reverse a replacement payment', async (t) => {
  const { act, store, state, report } = await setup(t);
  for (const id of [1, 2, 3]) {
    const day = '2027-01-0' + id;
    store.run(
      `INSERT INTO shifts(id,"user",day,kind,name,rate,entered,exited)
    VALUES(?,?,?,'morning','Demo',2000,?,?)`,
      id,
      id === 3 ? 3 : 2,
      day,
      instant(day, '07:00'),
      instant(day, '09:30'),
    );
  }
  const entries = [1, 2].map((id) => ({ id, revision: 0, amount: 4000 }));
  const payment = { user: 2, paidOn: '2027-01-04', method: 'Cash', entries };
  const pay = (changes = {}) => act(1, 'record-payment', { ...payment, ...changes });
  await assert.rejects(() => act(2, 'record-payment', payment), /unavailable/);
  await assert.rejects(() => pay({ method: 'unknown' }), /method/);
  await assert.rejects(() => pay({ paidOn: '2027-01-05' }), /future/);
  await assert.rejects(() => pay({ paidOn: '2027-01-01' }), /clock-out/);
  await assert.rejects(() => pay({ entries: [entries[0], entries[0]] }), /different/);
  for (const patch of [{ amount: 1 }, { revision: 1 }, { id: 3 }, { id: 42 }])
    await assert.rejects(() => pay({ entries: [entries[0], { ...entries[1], ...patch }] }), /changed/);
  assert.equal((await state()).dashboard.pay.amount, 12000);
  await pay();
  const rows = await report();
  assert.equal(rows[0].method, 'Cash');
  assert.equal(rows[0].receipt, rows[1].receipt);
  assert.equal(rows[2].receipt, null);
  assert.equal((await state()).dashboard.pay.amount, 4000);
  await assert.rejects(() => pay(), /changed/);
  await assert.rejects(() => act(1, 'edit-completed', { id: 1, revision: 0 }), /marked paid/);
  await assert.rejects(() => act(1, 'remove-completed', { id: 1, revision: 0 }), /marked paid/);
  const undo = { shift: 1, receipt: rows[0].receipt };
  await assert.rejects(() => act(2, 'undo-payment', undo), /unavailable/);
  await act(1, 'undo-payment', undo);
  assert.equal((await state()).dashboard.pay.amount, 8000);
  await pay({ method: 'Check', entries: [entries[0]] });
  await assert.rejects(() => act(1, 'undo-payment', undo), /changed/);
  assert.equal((await report())[0].method, 'Check');
  assert.equal((await report())[1].method, 'Cash');
  assert.equal(store.one('SELECT count(*) n FROM shift_payments WHERE voided IS NOT NULL').n, 1);
});

test('Low and Out restore purchases in place for either role and match fixed supply names in both languages', async (t) => {
  const { state, act, store, tick } = await setup(t);
  await act(2, 'grocery', { title: 'Pañales' });
  const old = (await state()).groceries[0];
  await act(2, 'grocery', { id: old.id, bought: true });
  tick('08:00');
  const low = { item: 'Diapers', level: 'Low' };
  const restored = await act(2, 'stock', low);
  assert.equal(restored.shopping.restored, true);
  const result = await act(1, 'stock', { ...low, level: 'Out' });
  assert.equal(result.shopping.alreadyNeeded, true);
  await act(2, 'stock', low);
  await act(1, 'stock', { item: 'Gloves', level: 'Low' });
  await act(2, 'stock', { item: 'Wet wipes', level: 'Out' });
  await act(2, 'stock', { item: 'Groceries', level: 'Low' });
  await act(2, 'stock', { item: 'Wet wipes', level: 'Stocked' });
  const list = (await state(3)).groceries;
  assert.deepEqual(
    list.map((i) => i.title),
    ['Wet wipes', 'Gloves', 'Pañales'],
  );
  assert.equal(list[2].verified, instant('2027-01-04', '07:30'));
  assert.equal(list[2].id, old.id);
  assert.equal(list[2].bought, null);
  await act(1, 'remove-grocery', { id: old.id });
  await act(1, 'stock', low);
  assert.notEqual((await state()).groceries[0].id, old.id);
  assert.equal(store.one('SELECT count(*) n FROM groceries WHERE removed IS NOT NULL').n, 1);
});
