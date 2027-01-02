import { check } from './auth.js';
import { date } from './schedule.js';
import { instant, phoenix } from './domain.js';

// The editor displays minutes. Preserve seconds and milliseconds for untouched
// punches so a note correction cannot push a shift across a payroll threshold.
function punch(day, time, saved, original) {
  check(typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time), 'Choose a valid clock time.');
  for (const stamp of [saved, original]) {
    if (stamp == null) continue;
    const local = phoenix(stamp);
    if (local.day === day && local.time === time) return stamp;
  }
  return instant(day, time);
}

async function removeOccurrence(store, shift, now) {
  const { run, one } = store;
  // Reserve the shift ID. Old clients must never be able to modify a replacement
  // record, and a removed plan must never become a missed check-in.
  await run('UPDATE shifts SET removed=?,plan=NULL WHERE id=?', now, shift.id);
  await run('UPDATE location_checks SET needs_review=0 WHERE shift=?', shift.id);
  const cancel = async (event) =>
    run('UPDATE outbox SET canceled=? WHERE event=? AND sent IS NULL AND canceled IS NULL', now, event);
  await cancel('location-' + shift.id + '-in');
  await cancel('location-' + shift.id + '-out');
  if (!shift.plan) return;
  const plan = await one('SELECT * FROM schedule WHERE id=?', shift.plan);
  await cancel(['missed', plan.id, plan.user, plan.day, plan.start].join('-'));
  if (plan.series)
    await run('INSERT INTO weekly_skips(series,day) VALUES(?,?) ON CONFLICT DO NOTHING', plan.series, plan.day);
  await run('DELETE FROM schedule WHERE id=?', plan.id);
}

export async function changeCompletedShift(store, body, remove) {
  return store.transaction(async () => {
    const s = await store.one('SELECT * FROM shifts WHERE id=? AND removed IS NULL', body.id ?? 0);
    check(s?.exited != null, 'This completed shift is unavailable. Refresh and try again.', 409);
    check(s.revision === body.revision, 'This shift changed. Refresh and review it before trying again.', 409);
    check(
      !(await store.one('SELECT 1 FROM shift_payments WHERE shift=? AND voided IS NULL', s.id)),
      'This shift is marked paid. Undo the payment record in Hours & pay before changing the shift.',
      409,
    );
    const now = Date.now();
    if (remove) {
      await removeOccurrence(store, s, now);
      return { ok: true };
    }
    if (body.handoff !== undefined) {
      check(
        typeof body.handoff === 'string' && body.handoff.length <= 1500 && typeof body.important === 'boolean',
        'Check the handoff.',
      );
      await saveHandoff(store, s.id, body.handoff.trim(), body.important);
    }
    const entered = punch(s.day, body.start, s.entered, s.original_entered);
    const exited = punch(date(body.endDay), body.end, s.exited, s.original_exited);
    check(typeof body.notes === 'string' && body.notes.length <= 3000, 'Use up to 3,000 characters for notes.');
    if (entered !== s.entered || exited !== s.exited) {
      check(exited > entered, 'Clock-out must be after clock-in.');
      check(exited <= now, 'Clock-out cannot be in the future.');
      check(
        !(await store.one(
          `SELECT 1 FROM shifts WHERE "user"=? AND id<>? AND removed IS NULL
           AND entered<? AND (exited IS NULL OR exited>?)`,
          s.user,
          s.id,
          exited,
          entered,
        )),
        'These hours overlap another shift for this caregiver.',
        409,
      );
    }
    await store.run(
      `UPDATE shifts SET original_entered=coalesce(original_entered,entered),
       original_exited=coalesce(original_exited,exited), entered=?, exited=?, notes=?, revision=revision+1 WHERE id=?`,
      entered,
      exited,
      body.notes.trim(),
      s.id,
    );
    return { ok: true };
  });
}

export async function saveHandoff(store, id, body, important) {
  check(!important || body, 'Enter a handoff to mark it important.');
  if (!body) return store.run('DELETE FROM handoffs WHERE shift=?', id);
  return store.run(
    `INSERT INTO handoffs(shift,body,important) VALUES(?,?,?)
    ON CONFLICT(shift) DO UPDATE SET body=excluded.body,important=excluded.important`,
    id,
    body,
    Number(important),
  );
}
