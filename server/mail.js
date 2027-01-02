import { randomUUID } from 'node:crypto';
import { check } from './auth.js';
import { weeklyMail } from './payroll.js';

const grace = 15 * 60000;
// The outbox also records deduplication keys for push-only alerts. Filter at
// dispatch too, so missed check-ins from older releases can never be mailed.
const emailKinds = ['urgent', 'supply', 'location_outside', 'location_missing'];
const eligible = `o.kind IN (${emailKinds.map(() => '?').join(',')})
  AND o.sent IS NULL AND o.canceled IS NULL AND m.seen=0 AND m.deleted IS NULL AND o.created<=?`;
export function mailQueue(store, { mailKey, dispatch } = {}) {
  const { run, all, one } = store;
  const launch = dispatch;
  let running = false;
  async function flush(now = Date.now()) {
    if (!launch || running || !mailKey) return;
    const pending = await all(
      `SELECT o.id,o.attempts FROM outbox o JOIN messages m ON m.id=o.message
       WHERE ${eligible} AND o.retry<=? ORDER BY o.id LIMIT 20`,
      ...emailKinds,
      now - grace,
      now,
    );
    if (!pending.length) return;
    for (const item of pending) {
      const wait = Math.min(60, 5 * 2 ** Math.min(item.attempts, 4));
      await run('UPDATE outbox SET retry=?,attempts=attempts+1 WHERE id=?', now + wait * 60000, item.id);
    }
    running = true;
    launch((error) => {
      running = false;
      if (error) console.warn('Email dispatch failed. Automatic retry scheduled.');
    });
  }
  async function enqueue(kind, body, event = randomUUID(), now = Date.now(), caregiver = null) {
    if (await one('SELECT id FROM outbox WHERE event=?', event)) return;
    const admin = await one('SELECT id FROM users WHERE admin=1');
    if (!admin) return;
    return store.transaction(async () => {
      const message = (await run('INSERT INTO messages("user",body,created) VALUES(?,?,?)', admin.id, body, now))
        .lastInsertRowid;
      await run(
        'INSERT INTO outbox(event,message,kind,created,caregiver,canceled) VALUES(?,?,?,?,?,?)',
        event,
        message,
        kind,
        now,
        caregiver,
        emailKinds.includes(kind) ? null : now,
      );
      return { user: admin.id, message };
    });
  }
  // Alert polling never returns care text. Payroll is a separate, scheduled request.
  async function exchange(auth, b, now = Date.now()) {
    check(mailKey && auth === 'Bearer ' + mailKey, 'Forbidden.', 403);
    if (b.verifyOnly) return { ok: true };
    if (b.weekly === true || b.weeklyAck !== undefined) return weeklyMail(store, b, now);
    if (b.ack) {
      check(Number.isSafeInteger(b.ack), 'Invalid message.');
      await run('UPDATE outbox SET sent=? WHERE id=? AND sent IS NULL', Date.now(), b.ack);
      return { ok: true };
    }
    const pending = await all(
      `SELECT o.id,o.kind,u.email FROM outbox o JOIN messages m ON m.id=o.message JOIN users u ON u.id=m."user" AND u.admin=1
      WHERE ${eligible} ORDER BY o.id LIMIT 20`,
      ...emailKinds,
      now - grace,
    );
    return { pending };
  }
  return { flush, enqueue, exchange };
}
