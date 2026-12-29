import { check, field } from './auth.js';

export function announcements(store) {
  const { one, all, run, transaction } = store;
  // A session can see only announcements published before it was created.
  // Acknowledgement belongs to the person and carries across all their devices.
  function next(user) {
    return (
      one(
        `SELECT a.id,a.title,a.body,a.created FROM announcements a
      JOIN announcement_recipients r ON r.announcement=a.id
      WHERE r.user=? AND r.acknowledged IS NULL AND a.ended IS NULL AND a.id<=?
      ORDER BY a.id LIMIT 1`,
        user.id,
        user.announcement_through ?? 0,
      ) ?? null
    );
  }
  function list() {
    return all('SELECT * FROM announcements WHERE ended IS NULL ORDER BY id DESC').map((a) => ({
      ...a,
      recipients: all(
        `SELECT u.name,r.acknowledged,u.archived FROM announcement_recipients r
        JOIN users u ON r.user=u.id WHERE r.announcement=? ORDER BY u.name`,
        a.id,
      ),
    }));
  }
  function publish(b) {
    const body = field(b.body, 2000);
    check(b.title == null || typeof b.title === 'string', 'Enter a title.');
    const title = b.title?.trim() ? field(b.title, 100) : 'Message from your admin';
    check(
      b.audience === 'all' || (b.audience === 'one' && Number.isSafeInteger(b.user)),
      'Choose who should see this announcement.',
    );
    return transaction(() => {
      const recipients = all(
        'SELECT id FROM users WHERE archived=0 AND admin=0 AND (? OR id=?)',
        Number(b.audience === 'all'),
        b.user ?? 0,
      );
      check(recipients.length, 'Choose an active caregiver.');
      const id = run(
        'INSERT INTO announcements(title,body,created,audience) VALUES(?,?,?,?)',
        title,
        body,
        Date.now(),
        b.audience,
      ).lastInsertRowid;
      for (const person of recipients)
        run('INSERT INTO announcement_recipients(announcement,user) VALUES(?,?)', id, person.id);
      return { id, count: recipients.length };
    });
  }
  function end(b) {
    check(
      run('UPDATE announcements SET ended=? WHERE id=? AND ended IS NULL', Date.now(), b.id ?? 0).changes,
      'This announcement is no longer active.',
      404,
    );
    return { ok: true };
  }
  function acknowledge(user, b) {
    // Allow a second device or a caregiver with an already open, retired notice to dismiss it.
    check(
      run(
        `UPDATE announcement_recipients SET acknowledged=coalesce(acknowledged,?)
      WHERE user=? AND announcement=? AND announcement<=?`,
        Date.now(),
        user.id,
        b.id ?? 0,
        user.announcement_through ?? 0,
      ).changes,
      'Announcement unavailable.',
      404,
    );
    return { ok: true };
  }
  return { next, list, publish, end, acknowledge };
}
