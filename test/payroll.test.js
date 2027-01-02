import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openStore, instant } from '../server/store.js';
import { mailQueue } from '../server/mail.js';

test('Monday pay mail is admin-only, follows Arizona weeks and per-shift rounding, and retries exactly one report', async (t) => {
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  store.run("INSERT INTO users(id,name,email,admin) VALUES(1,'Admin','pay@example.org',1)");
  for (const id of [2, 3, 4]) store.run('INSERT INTO users(id,name,rate) VALUES(?,?,?)', id, 'Worker ' + id, 9000);
  const shift = (id, day, minutes, rate, removed = null) => {
    const entered = instant(day, '07:00');
    store.run(
      `INSERT INTO shifts("user",day,kind,name,rate,entered,exited,notes,removed)
    VALUES(?,?,'morning',?,?,?,?,'private note',?)`,
      id,
      day,
      'Worker ' + id,
      rate,
      entered,
      minutes === null ? null : entered + minutes * 60000,
      removed,
    );
  };
  shift(2, '2026-12-27', 120, 5000);
  shift(2, '2026-12-28', 90, 2250);
  shift(2, '2027-01-02', 91, 2425);
  shift(3, '2027-01-03', 180, 2100);
  shift(4, '2027-01-03', null, 3000);
  shift(4, '2027-01-03', 300, 4000, 1);
  shift(2, '2027-01-04', 100, 5000);
  const mail = mailQueue(store, { mailKey: 'test' });
  const due = Date.parse('2027-01-04T14:15:00Z');
  const request = (now = due, input = { weekly: true }) => mail.exchange('Bearer test', input, now);
  await assert.rejects(() => mail.exchange('Bearer wrong', { weekly: true }, due));
  assert.deepEqual(await request(due - 1), { weekly: null });
  assert.deepEqual(await request(due, { verifyOnly: true, weekly: true }), { ok: true });
  assert.deepEqual(await request(due, {}), { pending: [] });
  const { weekly } = await request();
  assert.equal(weekly.email, 'pay@example.org');
  assert.equal(weekly.start, '2026-12-28');
  assert.match(weekly.text, /2026-12-28 through 2027-01-03/);
  assert.ok(weekly.text.includes('Worker 2 · 3 hours · $71.00'));
  assert.ok(weekly.text.includes('Worker 3 · 3 hours · $63.00'));
  assert.ok(weekly.text.includes('Total · 6 hours · $134.00'));
  assert.match(weekly.text, /excluded from pay totals · 1/);
  assert.doesNotMatch(weekly.text, /Worker 4|private note/);
  shift(2, '2027-01-03', 60, 2500);
  assert.deepEqual((await request(due + 86400000)).weekly, weekly);
  await assert.rejects(() => request(due, { weeklyAck: 'wrong' }));
  await request(due, { weeklyAck: weekly.start });
  assert.deepEqual(await request(due + 15000), { weekly: null });
  assert.ok(!store.one("SELECT value FROM settings WHERE key='weekly_pay'").value.includes('Worker'));
  assert.equal((await request(due + 7 * 86400000)).weekly.start, '2027-01-04');
});

test('Delivery workflow drops legacy missed mail, delivers weekly and urgent mail independently and acknowledges successes', async () => {
  const workflow = readFileSync(new URL('../.github/workflows/caretaker-alerts.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes("cron: '15 14 * * 1'"));
  const code = workflow.split("node --input-type=module <<'JS'").at(-1).split('\n          JS')[0];
  const AsyncFunction = (async () => {}).constructor;
  const run = new AsyncFunction('fetch', 'process', 'console', code);
  const env = { QUEUE_URL: 'https://example.org/queue', QUEUE_KEY: 'demo', RESEND_API_KEY: 'demo' };
  for (const fail of [false, true]) {
    const deliveries = [],
      acks = [];
    const fake = async (url, options) => {
      const body = JSON.parse(options.body);
      if (url === env.QUEUE_URL) {
        if (body.weekly)
          return Response.json({ weekly: { email: 'admin@example.org', text: 'Report', start: '2026-12-28' } });
        if (body.ack || body.weeklyAck) {
          acks.push(body);
          return Response.json({ ok: true });
        }
        return Response.json({
          pending: ['missed', 'normal', 'urgent'].map((kind, id) => ({ kind, id, email: 'admin@example.org' })),
        });
      }
      assert.equal(url, 'https://api.resend.com/emails');
      assert.deepEqual(body.to, ['admin@example.org']);
      deliveries.push(options.headers['Idempotency-Key']);
      return new Response('', { status: fail && body.text === 'Report' ? 503 : 200 });
    };
    const result = run(fake, { env }, { log() {} });
    if (fail) await assert.rejects(result, /503/);
    else await result;
    assert.deepEqual(deliveries.sort(), ['caretaker-alert-v1-2', 'caretaker-pay-v1-2026-12-28']);
    assert.equal(
      acks.some((a) => a.ack === 2),
      true,
    );
    assert.equal(
      acks.some((a) => a.weeklyAck === '2026-12-28'),
      !fail,
    );
  }
});
