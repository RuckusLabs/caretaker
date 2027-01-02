import { Buffer } from 'node:buffer';
import { auth, check } from './auth.js';
import { alerts } from './alerts.js';
import { care } from './care.js';

export async function body(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    check(size <= 24000, 'Request too large.', 413);
    parts.push(part);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(parts).toString());
  } catch {
    check(false, 'Invalid request.');
  }
  check(value && typeof value === 'object' && !Array.isArray(value), 'Invalid request.');
  for (const key of ['id', 'shift', 'user'])
    if (value[key] != null) check(Number.isSafeInteger(value[key]) && value[key] > 0, 'Invalid reference.');
  return value;
}

export async function handlers(store, options) {
  const login = auth(store, options);
  const notifications = await alerts(store, options);
  const service = care(store, notifications);
  async function api(path, query, req, res, b) {
    const get = req.method === 'GET';
    if (!get && path === 'mail') return notifications.mail.exchange(req.headers.authorization, b);
    if (!get && ['identify', 'login', 'admin-login'].includes(path)) return login.enter(path, b, req, res);
    if (!get && path === 'logout') return login.leave(req, res);
    const user = await login.userFor(req, res, get && path === 'state' && query.get('resume') === '1');
    if (path === 'state' && get) {
      if (!user) return { setup: await login.unclaimed(), keyRequired: options.secure };
      return service.state(user, query);
    }
    check(user, 'Please sign in again.', 401);
    if (get && path === 'inbox') return service.inbox(user.id);
    if (get && path === 'location-setting' && !user.admin) return { enabled: !!user.location_enabled };
    if (get && path === 'report') {
      check(user.admin, 'Admin access required.', 403);
      return service.report(query.get('start'), query.get('end'));
    }
    if (!get && path === 'person' && user.admin) return login.manage(b);
    if (!get) return service.update(path, user, b);
    check(false, 'Unknown endpoint.', 404);
  }
  return { api, notifications };
}
