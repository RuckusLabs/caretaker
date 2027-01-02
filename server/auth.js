import { Buffer } from 'node:buffer';
import { randomBytes, randomInt, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
const token = () => randomBytes(32).toString('hex');
export const digest = (value) => createHash('sha256').update(value).digest('hex');
const minute = 60000;
const sessionSeconds = 30 * 24 * 3600;
export function check(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
export function field(value, max = 100) {
  check(typeof value === 'string' && value.trim() && value.length <= max, 'Check the required fields.');
  return value.trim();
}
export async function hash(value, salt = token()) {
  const key = await derive(value, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  return salt + ':' + key.toString('hex');
}
async function verify(value, encoded) {
  const candidate = await hash(value, encoded?.split(':')[0]);
  return !!encoded && timingSafeEqual(Buffer.from(candidate), Buffer.from(encoded));
}

export function auth(store, options) {
  const { run, one, transaction } = store;
  const cookieName = options.secure ? '__Host-caretaker' : 'caretaker';
  const cookie = (value, seconds) =>
    cookieName +
    '=' +
    value +
    '; HttpOnly; Path=/; SameSite=Strict; Max-Age=' +
    seconds +
    (options.secure ? '; Secure' : '');
  // Cookies span ports. Bind them to an origin-specific browser key as well.
  const sessionId = (req, value) => digest(value + ':' + (req.headers['x-caretaker-device'] || ''));
  // The static site runs on a separate origin. Isolate its sessions from cookies.
  const crossSite = (req) => !!options.webOrigin && req.headers.origin === options.webOrigin;
  const credential = (req) =>
    crossSite(req)
      ? req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1] || ''
      : (req.headers.cookie || '')
          .split(/; */)
          .find((c) => c.startsWith(cookieName + '='))
          ?.split('=')[1] || '';
  const key = (req) => sessionId(req, credential(req));
  async function userFor(req, res, resume) {
    const now = Date.now();
    const user = await one(
      `SELECT u.*,s.id AS session,s.expires AS session_end,s.announcement_through FROM sessions s JOIN users u ON u.id=s."user"
    WHERE s.id=? AND s.expires>? AND u.archived=0`,
      key(req),
      now,
    );
    if (!user) return;
    // Renew active devices at most once an hour, including old, still-valid sessions.
    const expires = now + sessionSeconds * 1000;
    if (user.session_end <= expires - 3600000) {
      await run('UPDATE sessions SET expires=? WHERE id=?', expires, user.session);
      if (!crossSite(req)) res.setHeader('Set-Cookie', cookie(credential(req), sessionSeconds));
    }
    // Reopening the app with a saved login should pick up new announcements
    // without interrupting a shift on a background poll.
    if (resume && !user.admin) {
      const { latest } = await one('SELECT coalesce(max(id),0) AS latest FROM announcements');
      if (latest > user.announcement_through) {
        await run('UPDATE sessions SET announcement_through=? WHERE id=?', latest, user.session);
        user.announcement_through = latest;
      }
    }
    return user;
  }
  const unclaimed = async () => !(await one('SELECT 1 FROM users WHERE admin=1'));
  async function limit(key, maximum) {
    await run('DELETE FROM limits WHERE expires<=?', Date.now());
    await run(
      `INSERT INTO limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=limits.attempts+1`,
      key,
      Date.now() + 15 * minute,
    );
    check(
      (await one('SELECT attempts FROM limits WHERE key=?', key)).attempts <= maximum,
      'Too many attempts. Try again in 15 minutes.',
      429,
    );
  }
  async function revoke(id) {
    await run('DELETE FROM sessions WHERE "user"=?', id);
    await run('DELETE FROM subscriptions WHERE "user"=?', id);
  }
  async function invite(id) {
    const code = String(randomInt(10000000, 100000000));
    await revoke(id);
    await run(
      'UPDATE users SET password=NULL,invitation=?,expires=? WHERE id=?',
      digest(code),
      Date.now() + 7 * 86400000,
      id,
    );
    return { code };
  }

  async function enter(path, b, req, res) {
    const ip =
      (options.proxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
    await limit('ip:' + ip, 80);
    if (options.secure)
      check(
        /^[a-f0-9-]{36}$/.test(req.headers['x-caretaker-device'] || ''),
        'Refresh Caretaker and try again.',
        403,
      );
    let user;
    if (path === 'admin-login') {
      const email = field(b.email, 254).toLowerCase();
      check(/^\S+@\S+\.\S+$/.test(email), 'Enter a valid email address.');
      check(typeof b.password === 'string' && b.password.length <= 256, 'Check your password.');
      if (await unclaimed()) {
        check(
          !options.secure || (options.setupKey && b.setupKey === options.setupKey),
          'Use the setup key from the server to create the first admin.',
          403,
        );
        check(b.password.length >= 12, 'Choose a password with at least 12 characters.');
        const password = await hash(b.password);
        check(await unclaimed(), 'This home already has an admin.', 409);
        await run('INSERT INTO users (name,email,password,admin) VALUES(?,?,?,1)', 'Admin', email, password);
        user = await one('SELECT * FROM users WHERE admin=1');
      } else {
        await limit('admin:' + digest(email), 8);
        user = await one('SELECT * FROM users WHERE admin=1 AND email=?', email);
        check(await verify(b.password, user?.password), 'Check your email and password.', 401);
        await run('DELETE FROM limits WHERE key=?', 'admin:' + digest(email));
      }
    } else {
      check(typeof b.last === 'string' && /^\d{4}$/.test(b.last), 'Enter four phone digits.');
      user = await one(
        'SELECT * FROM users WHERE substr(phone,length(phone)-3)=? AND archived=0 AND admin=0',
        b.last,
      );
      if (path === 'identify') {
        check(user, 'No match. Check the digits or ask your admin to add you.', 404);
        return { first: !user.password };
      }
      check(typeof b.pin === 'string' && /^\d{4}$/.test(b.pin), 'Enter a four-digit PIN.');
      await limit('pin:' + b.last, 6);
      const wrong = 'Check your phone digits and PIN.';
      check(user, wrong, 401);
      if (!user.password) {
        const invalid = 'This setup code is invalid or expired. Ask your admin for a new link.';
        check(
          typeof b.code === 'string' && digest(b.code) === user.invitation && user.expires > Date.now(),
          invalid,
          401,
        );
        const password = await hash(b.pin);
        check(
          (
            await run(
              `UPDATE users SET password=?,invitation=NULL,expires=NULL
          WHERE id=? AND password IS NULL AND invitation=? AND archived=0 AND expires>?`,
              password,
              user.id,
              user.invitation,
              Date.now(),
            )
          ).changes,
          invalid,
          401,
        );
      } else {
        check(
          (await verify(b.pin, user.password)) &&
            (await one('SELECT 1 FROM users WHERE id=? AND password=? AND archived=0', user.id, user.password)),
          wrong,
          401,
        );
      }
      await run('DELETE FROM limits WHERE key=?', 'pin:' + b.last);
    }
    const value = token();
    await run('DELETE FROM sessions WHERE expires<=? OR id=?', Date.now(), key(req));
    await run(
      `INSERT INTO sessions(id,"user",expires,announcement_through)
      SELECT ?,?,?,coalesce(max(id),0) FROM announcements`,
      sessionId(req, value),
      user.id,
      Date.now() + sessionSeconds * 1000,
    );
    if (crossSite(req)) return { ok: true, token: value };
    res.setHeader('Set-Cookie', cookie(value, sessionSeconds));
    return { ok: true };
  }
  async function leave(req, res) {
    await run('DELETE FROM sessions WHERE id=?', key(req));
    if (!crossSite(req)) res.setHeader('Set-Cookie', cookie('', 0));
    return { ok: true };
  }
  async function manage(b) {
    return transaction(async () => {
      const current = b.id && (await one('SELECT * FROM users WHERE id=? AND admin=0 AND archived=0', b.id));
      if (b.id) check(current, 'Caregiver not found.', 404);
      if (b.action === 'reset' && current) return invite(b.id);
      if (b.action === 'archive' && current) {
        check(
          !(await one('SELECT id FROM shifts WHERE "user"=? AND exited IS NULL', b.id)),
          'Clock out before removing this caregiver.',
        );
        await revoke(b.id);
        await run('UPDATE users SET archived=1,password=NULL,invitation=NULL WHERE id=?', b.id);
        await run(
          'DELETE FROM schedule WHERE "user"=? AND id NOT IN (SELECT plan FROM shifts WHERE plan IS NOT NULL)',
          b.id,
        );
        return { ok: true };
      }
      const name = field(b.name, 60);
      const phone = field(b.phone, 18).replace(/\D/g, '');
      check(phone.length === 10, 'Use a 10-digit phone number.');
      check(Number.isInteger(b.rate) && b.rate >= 0 && b.rate <= 1000000, 'Check the hourly rate.');
      for (const key of ['locationEnabled', 'missedCheckInAlerts', 'clockOutReminders']) {
        check(b[key] === undefined || typeof b[key] === 'boolean', 'Check the caregiver settings.');
      }
      // Preserve omitted switches on older admin pages and edits to unrelated fields.
      const enabled = Number(b.locationEnabled ?? current?.location_enabled ?? true);
      function alertsFrom(value, previous = 0) {
        if (value === undefined) return previous;
        return value ? (previous ?? Date.now()) : null;
      }
      const missedFrom = alertsFrom(b.missedCheckInAlerts, current?.missed_alerts_from);
      const remindersFrom = alertsFrom(b.clockOutReminders, current?.clock_out_reminders_from);
      check(
        !(await one(
          'SELECT 1 FROM users WHERE substr(phone,length(phone)-3)=? AND archived=0 AND id<>?',
          phone.slice(-4),
          current?.id ?? 0,
        )),
        'Another caregiver uses those last four digits. Use a different number.',
        409,
      );
      if (!current) {
        const id = (
          await run(
            'INSERT INTO users(name,phone,rate,location_enabled,missed_alerts_from,clock_out_reminders_from) VALUES(?,?,?,?,?,?)',
            name,
            phone,
            b.rate,
            enabled,
            missedFrom,
            remindersFrom,
          )
        ).lastInsertRowid;
        return invite(id);
      }
      await run(
        'UPDATE users SET name=?,phone=?,rate=?,location_enabled=?,missed_alerts_from=?,clock_out_reminders_from=? WHERE id=?',
        name,
        phone,
        b.rate,
        enabled,
        missedFrom,
        remindersFrom,
        b.id,
      );
      if (current.missed_alerts_from !== null && missedFrom === null) {
        await run(
          "UPDATE outbox SET canceled=? WHERE caregiver=? AND kind='missed' AND sent IS NULL AND canceled IS NULL",
          Date.now(),
          b.id,
        );
      }
      if (current.location_enabled && !enabled) {
        // Close any outstanding request before a late GPS reading or timeout can arrive.
        await run(
          `UPDATE location_checks SET status='disabled',needs_review=0
          WHERE status='pending' AND shift IN (SELECT id FROM shifts WHERE "user"=?)`,
          b.id,
        );
      }
      return current.phone !== phone ? await invite(b.id) : { ok: true };
    });
  }
  return { userFor, unclaimed, manage, enter, leave };
}
