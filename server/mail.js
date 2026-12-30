import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { check } from './auth.js';

const grace = 15 * 60000;
export function mailQueue(store, { mailKey, dispatch } = {}) {
  const { run, all, one } = store;
  const launch =
    dispatch ||
    ((callback) =>
      execFile(
        'gh',
        ['workflow', 'run', 'caretaker-alerts.yml', '-f', 'verify_only=false', '--repo', 'RuckusLabs/caretaker'],
        { timeout: 30000 },
        callback,
      ));
  let running = false;
  function flush(now = Date.now()) {
    if (running || !mailKey) return;
    const pending = all(
      `SELECT o.id,o.attempts FROM outbox o JOIN messages m ON m.id=o.message
       WHERE o.sent IS NULL AND o.canceled IS NULL AND m.seen=0 AND m.deleted IS NULL AND o.created<=? AND o.retry<=? ORDER BY o.id LIMIT 20`,
      now - grace,
      now,
    );
    if (!pending.length) return;
    for (const item of pending) {
      const wait = Math.min(60, 5 * 2 ** Math.min(item.attempts, 4));
      run('UPDATE outbox SET retry=?,attempts=attempts+1 WHERE id=?', now + wait * 60000, item.id);
    }
    running = true;
    launch((error) => {
      running = false;
      if (error) console.warn('Email dispatch failed. Automatic retry scheduled.');
    });
  }
  function enqueue(kind, body, event = randomUUID(), now = Date.now(), caregiver = null) {
    if (one('SELECT id FROM outbox WHERE event=?', event)) return;
    const admin = one('SELECT id FROM users WHERE admin=1');
    if (!admin) return;
    return store.transaction(() => {
      const message = run(
        'INSERT INTO messages(user,body,created) VALUES(?,?,?)',
        admin.id,
        body,
        now,
      ).lastInsertRowid;
      run(
        'INSERT INTO outbox(event,message,kind,created,caregiver) VALUES(?,?,?,?,?)',
        event,
        message,
        kind,
        now,
        caregiver,
      );
      return { user: admin.id, message };
    });
  }
  // Only the recipient and category are made available to the delivery job.
  function exchange(auth, b, now = Date.now()) {
    check(mailKey && auth === 'Bearer ' + mailKey, 'Forbidden.', 403);
    if (b.verifyOnly) return { ok: true };
    if (b.ack) {
      check(Number.isSafeInteger(b.ack), 'Invalid message.');
      run('UPDATE outbox SET sent=? WHERE id=? AND sent IS NULL', Date.now(), b.ack);
      return { ok: true };
    }
    const pending = all(
      `SELECT o.id,o.kind,u.email FROM outbox o JOIN messages m ON m.id=o.message JOIN users u ON u.id=m.user AND u.admin=1
      WHERE o.sent IS NULL AND o.canceled IS NULL AND m.seen=0 AND m.deleted IS NULL AND o.created<=? ORDER BY o.id LIMIT 20`,
      now - grace,
    );
    return { pending };
  }
  return { flush, enqueue, exchange };
}
