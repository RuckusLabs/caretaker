import { randomUUID } from 'node:crypto';
import { check } from './auth.js';
import { phoenix } from './domain.js';
import { paidHours } from './payroll.js';
import { date } from './schedule.js';

export const paymentMethods = ['Cash', 'Check', 'Zelle', 'Venmo', 'PayPal', 'Bank transfer', 'Other'];
const changed = 'The shifts or payments changed. Refresh and review the latest totals.';
const amount = (s) => paidHours(s) * s.rate;

// Include historical work without guessing whether it was paid outside the app.
export async function unrecorded(store) {
  const shifts = await store.all(`SELECT s.day,s.entered,s.exited,s.rate FROM shifts s
    WHERE s.exited IS NOT NULL AND s.removed IS NULL
    AND NOT EXISTS (SELECT 1 FROM shift_payments p WHERE p.shift=s.id AND p.voided IS NULL)
    ORDER BY s.day`);
  const work = shifts.filter((s) => amount(s) > 0);
  return { start: work[0]?.day || null, count: work.length, amount: work.reduce((sum, s) => sum + amount(s), 0) };
}

export async function recordPayment(store, admin, b) {
  const { entries, method, paidOn } = b;
  check(
    Array.isArray(entries) &&
      entries.length > 0 &&
      entries.length <= 250 &&
      entries.every((row) => Number.isSafeInteger(row?.id)) &&
      new Set(entries.map((row) => row.id)).size === entries.length,
    'Select up to 250 different shifts.',
  );
  check(paymentMethods.includes(method), 'Choose a payment method.');
  const now = Date.now();
  check(date(paidOn) <= phoenix(now).day, 'Payment date cannot be in the future.');
  return store.transaction(async () => {
    const rows = await store.all(
      `SELECT s.id,s.revision,s.rate,s.entered,s.exited FROM shifts s
      WHERE s."user"=? AND s.id IN (${entries.map(() => '?').join(',')}) AND s.removed IS NULL AND s.exited IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM shift_payments p WHERE p.shift=s.id AND p.voided IS NULL)`,
      b.user ?? 0,
      ...entries.map((row) => row.id),
    );
    check(rows.length === entries.length, changed, 409);
    const receipt = randomUUID();
    for (const s of rows) {
      const requested = entries.find((row) => row.id === s.id);
      const cents = amount(s);
      check(requested.revision === s.revision && requested.amount === cents && cents > 0, changed, 409);
      check(phoenix(s.exited).day <= paidOn, 'Choose a payment date on or after the last clock-out.');
      await store.run(
        `INSERT INTO shift_payments(shift,receipt,amount,paid_on,method,recorded,recorded_by)
        VALUES(?,?,?,?,?,?,?)`,
        s.id,
        receipt,
        cents,
        paidOn,
        method,
        now,
        admin.id,
      );
    }
    return { ok: true };
  });
}

export async function undoPayment(store, b) {
  check(typeof b.receipt === 'string' && b.receipt.length === 36, 'Select the payment to correct.');
  const result = await store.run(
    'UPDATE shift_payments SET voided=? WHERE shift=? AND receipt=? AND voided IS NULL',
    Date.now(),
    b.shift ?? 0,
    b.receipt,
  );
  check(result.changes, changed, 409);
  return { ok: true };
}
