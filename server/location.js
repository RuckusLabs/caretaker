import { check } from './auth.js';

const feetPerMeter = 1 / 0.3048;
const deadline = 60000;
const validPoint = (p) =>
  Number.isFinite(p?.latitude) &&
  Math.abs(p.latitude) <= 90 &&
  Number.isFinite(p.longitude) &&
  Math.abs(p.longitude) <= 180;

function measure(point, home) {
  if (!home) return { status: 'saved', distance: null, radius: null };
  const rad = (degrees) => (degrees * Math.PI) / 180;
  const a =
    Math.sin(rad(point.latitude - home.latitude) / 2) ** 2 +
    Math.cos(rad(home.latitude)) *
      Math.cos(rad(point.latitude)) *
      Math.sin(rad(point.longitude - home.longitude) / 2) ** 2;
  const distance = 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, a))) * feetPerMeter;
  const radius = home.radius;
  // A reading that straddles the boundary does not establish which side it was on.
  const error = point.accuracy + home.accuracy;
  const status = distance + error <= radius ? 'inside' : distance - error > radius ? 'outside' : 'uncertain';
  return { status, distance: Math.round(distance), radius };
}

export function locations(store) {
  const { one, run, all, transaction } = store;
  const home = async () => JSON.parse((await one("SELECT value FROM settings WHERE key='home'"))?.value || 'null');
  async function saveHome(b) {
    check(validPoint(b), 'Enter a valid latitude and longitude.');
    check(
      Number.isInteger(b.radius) && b.radius >= 53 && b.radius <= 25 * 5280,
      'Choose a radius between 0.01 and 25 miles.',
    );
    const accuracy = b.accuracy ?? 0;
    check(
      Number.isFinite(accuracy) && accuracy >= 0 && accuracy < b.radius,
      'This reading is too imprecise. Try again near a window or enter the coordinates manually.',
    );
    const site = { latitude: b.latitude, longitude: b.longitude, accuracy, radius: b.radius };
    return transaction(async () => {
      await run(
        "INSERT INTO settings VALUES ('home',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        JSON.stringify(site),
      );
      // Only the initial setup fills in missing comparisons. Preserve later historical results.
      for (const p of await all("SELECT * FROM location_checks WHERE status='saved'")) {
        const result = measure(p, site);
        await run(
          'UPDATE location_checks SET status=?,distance=?,radius=? WHERE shift=? AND phase=?',
          result.status,
          result.distance,
          result.radius,
          p.shift,
          p.phase,
        );
      }
      return site;
    });
  }
  // The shift time is committed first. Waiting for GPS must not change hours or block clock-out.
  async function begin(shift, phase, sharing, user) {
    // The authenticated account controls eligibility, regardless of the device's request.
    let status = 'unknown';
    if (user.admin) status = 'admin';
    else if (user.location_enabled === 0) status = 'disabled';
    else if (sharing === true) status = 'pending';
    else if (sharing === false) status = 'skipped';
    const enabled = status !== 'admin' && status !== 'disabled';
    await run(
      'INSERT INTO location_checks(shift,phase,status,needs_review) VALUES(?,?,?,?)',
      shift,
      phase,
      status,
      Number(enabled),
    );
    return enabled;
  }
  async function submit(id, b) {
    const now = Date.now();
    check(['in', 'out'].includes(b.phase), 'Choose a clock event.');
    const event = await one(
      `SELECT coalesce(s.original_entered,s.entered) AS entered, coalesce(s.original_exited,s.exited) AS exited
      FROM shifts s JOIN location_checks l ON s.id=l.shift
      WHERE s.removed IS NULL AND s."user"=? AND s.id=? AND l.phase=? AND l.status='pending'`,
      id,
      b.shift ?? 0,
      b.phase,
    );
    const at = b.phase === 'in' ? event?.entered : event?.exited;
    check(at && now >= at && now - at <= deadline, 'This location check is no longer open.', 409);
    let status = ['denied', 'unavailable', 'timeout'].includes(b.error) ? b.error : 'unavailable';
    let point = null,
      distance = null,
      radius = null;
    if (
      !b.error &&
      validPoint(b) &&
      Number.isFinite(b.accuracy) &&
      b.accuracy > 0 &&
      b.accuracy <= 40000000 &&
      Number.isFinite(b.timestamp) &&
      b.timestamp >= at - 15000 &&
      b.timestamp <= now + 15000
    ) {
      point = { latitude: b.latitude, longitude: b.longitude, accuracy: Math.ceil(b.accuracy * feetPerMeter) };
      ({ status, distance, radius } = measure(point, await home()));
    }
    await run(
      `UPDATE location_checks SET status=?,latitude=?,longitude=?,accuracy=?,distance=?,radius=?,received=?
          WHERE shift=? AND phase=? AND status='pending'`,
      status,
      point?.latitude ?? null,
      point?.longitude ?? null,
      point?.accuracy ?? null,
      distance,
      radius,
      now,
      b.shift,
      b.phase,
    );
    return { saved: !!point };
  }
  async function summary(shift, now) {
    return Object.fromEntries(
      (await all('SELECT phase,status FROM location_checks WHERE shift=?', shift.id)).map(({ phase, status }) => {
        const at =
          phase === 'in' ? (shift.original_entered ?? shift.entered) : (shift.original_exited ?? shift.exited);
        return [phase, status === 'pending' && now - at > deadline ? 'timeout' : status];
      }),
    );
  }
  async function details(b) {
    check(['in', 'out'].includes(b.phase), 'Choose a clock event.');
    const reading = await one(
      `SELECT l.* FROM location_checks l JOIN shifts s ON s.id=l.shift
      WHERE s.removed IS NULL AND l.shift=? AND l.phase=?`,
      b.shift ?? 0,
      b.phase,
    );
    check(reading, 'Location check not found.', 404);
    return reading;
  }
  return { home, saveHome, begin, submit, summary, details };
}

const reasons = {
  skipped: 'The caregiver chose not to share a location.',
  denied: 'Location permission was denied.',
  timeout: 'The location check timed out.',
  unavailable: 'The device did not provide a usable reading.',
  unknown: 'No location was shared.',
};
const localTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Phoenix',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

// Clock events set the flag in the same transaction as the time entry. The worker
// recovers interrupted requests, and the unique outbox event makes retries safe.
export async function reviewLocations(store, alertAdmin, now = Date.now()) {
  const events = await store.all(`SELECT c.shift,c.phase,c.status,c.radius,c.distance,s.name,
    CASE c.phase WHEN 'in' THEN coalesce(s.original_entered,s.entered) ELSE coalesce(s.original_exited,s.exited) END AS at
    FROM location_checks c JOIN shifts s ON s.id=c.shift WHERE c.needs_review=1 AND s.removed IS NULL`);
  for (const event of events) {
    const { shift, phase, at } = event;
    let status = event.status;
    if (status === 'pending') {
      if (now - at <= deadline) continue;
      status = 'timeout';
    }
    const outside = status === 'outside';
    if (outside || reasons[status]) {
      const summary = outside
        ? `The device was about ${Number((event.distance / 5280).toFixed(2))} miles from home, outside the ${Number((event.radius / 5280).toFixed(2))}-mile radius.`
        : reasons[status];
      await alertAdmin(
        outside ? 'location_outside' : 'location_missing',
        `${event.name} clocked ${phase} on ${localTime.format(at)} (Arizona time). ${summary}`,
        `location-${shift}-${phase}`,
        now,
      );
    }
    await store.run(
      'UPDATE location_checks SET status=?,needs_review=0 WHERE shift=? AND phase=?',
      status,
      shift,
      phase,
    );
  }
}
