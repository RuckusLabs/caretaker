import { check, field } from './auth.js';

export function announcements(store) {
  const { one, all, run, transaction } = store;
  // A session can see only announcements published before it was created.
  // One-time receipts follow the person. Persistent dismissals follow the login.
  async function next(user) {
    return (
      (await one(
        `SELECT a.id,a.title,a.body,a.created,a.persistent FROM announcements a
      JOIN announcement_recipients r ON r.announcement=a.id
      WHERE r."user"=? AND (r.acknowledged IS NULL OR a.persistent=1) AND a.ended IS NULL AND a.id<=?
      AND NOT EXISTS (SELECT 1 FROM announcement_dismissals WHERE session=? AND announcement=a.id)
      ORDER BY a.id LIMIT 1`,
        user.id,
        user.announcement_through ?? 0,
        user.session ?? '',
      )) ?? null
    );
  }
  async function list() {
    return Promise.all(
      (await all('SELECT * FROM announcements WHERE ended IS NULL ORDER BY id DESC')).map(async (a) => ({
        ...a,
        recipients: await all(
          `SELECT u.name,r.acknowledged,u.archived FROM announcement_recipients r
        JOIN users u ON r."user"=u.id WHERE r.announcement=? ORDER BY u.name`,
          a.id,
        ),
      })),
    );
  }
  async function publish(b) {
    const body = field(b.body, 2000);
    check(b.persistent === undefined || typeof b.persistent === 'boolean', 'Choose how often to show it.');
    check(b.title == null || typeof b.title === 'string', 'Enter a title.');
    const title = b.title?.trim() ? field(b.title, 100) : 'Message from your admin';
    // Older clients send "one" or "all". The picker sends the exact IDs shown
    // to the admin, even for Select all, so a roster change cannot widen delivery.
    const selected = b.audience === 'one' ? [b.user] : b.audience === 'selected' ? b.users : undefined;
    check(
      (b.audience === 'all' && b.users === undefined && b.user === undefined) ||
        (Array.isArray(selected) &&
          selected.length > 0 &&
          selected.every((id) => Number.isSafeInteger(id) && id > 0) &&
          new Set(selected).size === selected.length),
      'Choose one or more caregivers.',
    );
    return transaction(async () => {
      const active = new Set(
        (await all('SELECT id FROM users WHERE archived=0 AND admin=0')).map((row) => row.id),
      );
      const recipients = selected ?? [...active];
      check(
        recipients.length && recipients.every((id) => active.has(id)),
        'Choose active caregivers only. Refresh the roster if someone was removed.',
      );
      const audience =
        recipients.length === active.size && b.audience !== 'one'
          ? 'all'
          : recipients.length === 1
            ? 'one'
            : 'selected';
      const id = (
        await run(
          'INSERT INTO announcements(title,body,created,audience,persistent) VALUES(?,?,?,?,?)',
          title,
          body,
          Date.now(),
          audience,
          Number(b.persistent ?? false),
        )
      ).lastInsertRowid;
      for (const user of recipients)
        await run('INSERT INTO announcement_recipients(announcement,"user") VALUES(?,?)', id, user);
      return { id, count: recipients.length };
    });
  }
  async function frequency(b) {
    check(typeof b.persistent === 'boolean', 'Choose how often to show it.');
    return transaction(async () => {
      const current = await one('SELECT persistent FROM announcements WHERE id=? AND ended IS NULL', b.id ?? 0);
      check(current, 'This announcement is no longer active.', 404);
      if (!current.persistent && b.persistent) {
        // Do not interrupt someone already signed in when an old notice starts repeating.
        await run(
          `INSERT INTO announcement_dismissals(session,announcement)
          SELECT s.id,r.announcement FROM sessions s JOIN announcement_recipients r ON r."user"=s."user"
          WHERE r.announcement=? AND r.acknowledged IS NOT NULL ON CONFLICT DO NOTHING`,
          b.id,
        );
      }
      await run('UPDATE announcements SET persistent=? WHERE id=?', Number(b.persistent), b.id);
      return { ok: true };
    });
  }
  async function end(b) {
    check(
      (await run('UPDATE announcements SET ended=? WHERE id=? AND ended IS NULL', Date.now(), b.id ?? 0)).changes,
      'This announcement is no longer active.',
      404,
    );
    return { ok: true };
  }
  async function acknowledge(user, b) {
    return transaction(async () => {
      const notice = await one(
        `SELECT a.persistent FROM announcement_recipients r
        JOIN announcements a ON a.id=r.announcement
        WHERE r."user"=? AND a.id=? AND a.id<=?`,
        user.id,
        b.id ?? 0,
        user.announcement_through ?? 0,
      );
      check(notice, 'Announcement unavailable.', 404);
      const dismissal = await run(
        'INSERT INTO announcement_dismissals(session,announcement) VALUES(?,?) ON CONFLICT DO NOTHING',
        user.session,
        b.id,
      );
      if (dismissal.changes && b.dismissOnly !== true) {
        await run(
          `UPDATE announcement_recipients SET acknowledged=?
          WHERE "user"=? AND announcement=? AND (acknowledged IS NULL OR ?=1)`,
          Date.now(),
          user.id,
          b.id,
          notice.persistent,
        );
      }
      return { ok: true };
    });
  }
  return { next, list, publish, frequency, end, acknowledge };
}
