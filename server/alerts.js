import { Buffer } from 'node:buffer';
import { reviewLocations } from './location.js';
import { mailQueue } from './mail.js';
import webpush from 'web-push';
import { check, field } from './auth.js';
import { ensureSchedule } from './schedule.js';
import { instant, phoenix, windows } from './domain.js';

export async function alerts(
  store,
  { subject = 'mailto:admin@example.com', send = webpush.sendNotification, ...options } = {},
) {
  const mail = mailQueue(store, options);
  const { run, one, all } = store;
  if (!(await one("SELECT 1 FROM settings WHERE key='push'"))) {
    await run("INSERT INTO settings VALUES('push',?)", JSON.stringify(webpush.generateVAPIDKeys()));
  }
  const keys = JSON.parse((await one("SELECT value FROM settings WHERE key='push'")).value);
  async function deliver(record, body, notice) {
    try {
      await send(JSON.parse(record.subscription), JSON.stringify({ body, notice }), {
        vapidDetails: { subject, ...keys },
        TTL: 900,
        timeout: 10000,
      });
    } catch (error) {
      if ([404, 410].includes(error.statusCode))
        await run('DELETE FROM subscriptions WHERE endpoint=?', record.endpoint);
      else console.warn('Could not deliver a push alert', error.statusCode || 'network error');
    }
  }
  async function notify(id, body) {
    await run('INSERT INTO messages("user",body,created) VALUES(?,?,?)', id, body, Date.now());
    for (const sub of await all('SELECT * FROM subscriptions WHERE "user"=?', id)) await deliver(sub, body);
  }
  const titles = {
    normal: 'New caregiver message',
    shift_note: 'New shift note',
    urgent: 'Urgent feedback',
    supply: 'Supply request',
    missed: 'Missed check-in',
    location_outside: 'Shift outside the home radius',
    location_missing: 'Shift location missing',
  };
  const checkLocations = async (now) => reviewLocations(store, alertAdmin, now);
  async function alertAdmin(kind, detail, event, now, caregiver) {
    const alert = await mail.enqueue(kind, detail, event, now, caregiver);
    if (alert)
      for (const sub of await all('SELECT * FROM subscriptions WHERE "user"=?', alert.user))
        await deliver(sub, titles[kind] + '. Open Caretaker to review.', alert.message);
  }
  async function subscribe(id, b) {
    const endpoint = field(b.endpoint, 2000);
    if (b.disable) {
      await run('DELETE FROM subscriptions WHERE endpoint=? AND "user"=?', endpoint, id);
      return { ok: true };
    }
    const url = URL.parse(endpoint);
    check(
      url &&
        url.protocol === 'https:' &&
        !url.port &&
        !url.username &&
        !url.password &&
        /^(fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)$/.test(
          url.hostname,
        ),
      'Unsupported browser push service.',
    );
    const keys = { auth: field(b.keys?.auth, 32), p256dh: field(b.keys?.p256dh, 100) };
    check(
      Buffer.from(keys.auth, 'base64url').length === 16 && Buffer.from(keys.p256dh, 'base64url').length === 65,
      'Invalid notification subscription.',
    );
    check(
      (await one('SELECT count(*) n FROM subscriptions WHERE "user"=? AND endpoint<>?', id, endpoint)).n < 10,
      'Too many devices.',
    );
    await run(
      'INSERT INTO subscriptions VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET "user"=excluded."user",subscription=excluded.subscription',
      endpoint,
      id,
      JSON.stringify({ endpoint, keys }),
    );
    return { ok: true };
  }
  async function testPush(id, b) {
    const sub = await one(
      'SELECT * FROM subscriptions WHERE endpoint=? AND "user"=?',
      field(b.endpoint, 2000),
      id,
    );
    check(sub, 'Enable notifications on this device first.', 404);
    await deliver(sub, 'Test notification. Caretaker alerts are working on this device.');
    return { ok: true };
  }
  async function missed(now = Date.now()) {
    const plans = await all(
      `SELECT s.*,u.name,u.missed_alerts_from FROM schedule s JOIN users u ON u.id=s."user"
      WHERE u.missed_alerts_from IS NOT NULL AND s.day<=? AND NOT EXISTS(SELECT 1 FROM shifts WHERE plan=s.id)
      AND NOT EXISTS(SELECT 1 FROM outbox WHERE event='missed-'||s.id||'-'||s."user"||'-'||s.day||'-'||s.start)`,
      phoenix(now).day,
    );
    for (const p of plans) {
      const due = instant(p.day, p.start) + 30 * 60000;
      if (now < due || due < p.missed_alerts_from) continue;
      await alertAdmin(
        'missed',
        p.name +
          ' missed check-in for the ' +
          p.kind +
          ' shift on ' +
          p.day +
          ' at ' +
          p.start +
          ' (Arizona time).',
        ['missed', p.id, p.user, p.day, p.start].join('-'),
        now,
        p.user,
      );
    }
  }
  async function tick(now = Date.now()) {
    await ensureSchedule(store, phoenix(now).day);
    await missed(now);
    await checkLocations(now);
    await mail.flush(now);
    for (const plan of await all(
      `SELECT * FROM schedule s WHERE reminded=0 AND s.day<=?
      AND NOT EXISTS(SELECT 1 FROM shifts WHERE plan=s.id)`,
      phoenix(now + 900000).day,
    )) {
      const until = instant(plan.day, plan.start) - now;
      if (until > 15 * 60000) continue;
      await run('UPDATE schedule SET reminded=1 WHERE id=?', plan.id);
      if (until > 0) await notify(plan.user, 'Your ' + plan.kind + ' shift starts soon.');
    }
    for (const shift of await all(`SELECT s.*,p."end",u.clock_out_reminders_from FROM shifts s
      JOIN users u ON u.id=s."user" LEFT JOIN schedule p ON p.id=s.plan
      WHERE u.clock_out_reminders_from IS NOT NULL AND s.exited IS NULL AND s.reminded<2`)) {
      const end = instant(shift.day, shift.end || windows[shift.kind].end);
      const overdue = end + 15 * 60000;
      // The persisted stage also prevents a delayed tick from sending two alerts together.
      const stage = now >= overdue ? 2 : now >= end ? 1 : 0;
      const due = stage === 2 ? overdue : end;
      if (stage <= shift.reminded || due < shift.clock_out_reminders_from) continue;
      const claimed = await run(
        'UPDATE shifts SET reminded=? WHERE id=? AND exited IS NULL AND reminded<?',
        stage,
        shift.id,
        stage,
      );
      if (!claimed.changes || shift.entered >= due) continue;
      await notify(
        shift.user,
        stage === 2
          ? 'You’re still clocked in 15 minutes past your shift. Please clock out if you’ve finished.'
          : 'Your shift is ending. Remember to clock out when you finish.',
      );
    }
  }
  return {
    notify,
    subscribe,
    testPush,
    tick,
    missed,
    mail,
    alertAdmin,
    checkLocations,
    publicKey: keys.publicKey,
  };
}
