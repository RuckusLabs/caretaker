import { createServer } from 'node:http';
import { extname } from 'node:path';
import { openStore } from './store.js';
import { auth, check } from './auth.js';
import { alerts } from './alerts.js';
import { care } from './care.js';

import { files } from './assets.js';
const types = {
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};
async function body(req) {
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

export function application(options) {
  const store = openStore(options.file);
  const login = auth(store, options);
  const notifications = alerts(store, options);
  const service = care(store, notifications);
  async function api(path, query, req, res) {
    const get = req.method === 'GET';
    const b = get ? {} : await body(req);
    if (!get && path === 'mail') return notifications.mail.exchange(req.headers.authorization, b);
    if (!get && ['identify', 'login', 'admin-login'].includes(path)) return login.enter(path, b, req, res);
    if (!get && path === 'logout') return login.leave(req, res);
    const user = login.userFor(req);
    if (path === 'state' && get) {
      if (!user) return { setup: login.unclaimed(), keyRequired: options.secure };
      return service.state(user, query);
    }
    check(user, 'Please sign in again.', 401);
    if (get && path === 'location-setting' && !user.admin) return { enabled: !!user.location_enabled };
    if (get && path === 'report') {
      check(user.admin, 'Admin access required.', 403);
      return service.report(query.get('start'), query.get('end'));
    }
    if (!get && path === 'person' && user.admin) return login.manage(b);
    if (!get) return service.update(path, user, b);
    check(false, 'Unknown endpoint.', 404);
  }
  const server = createServer(async (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, noimageindex');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      const origin = options.origin || 'http://localhost:' + req.socket.localPort;
      const alt = 'http://127.0.0.1:' + req.socket.localPort;
      const expected = !options.secure && req.headers.host === new URL(alt).host ? alt : origin;
      check(req.headers.host === new URL(expected).host, 'Invalid host.', 403);
      const { pathname, searchParams } = new URL(req.url, expected);
      if (pathname.startsWith('/api/')) {
        const web = !!options.webOrigin && req.headers.origin === options.webOrigin;
        if (web) {
          res.setHeader('Access-Control-Allow-Origin', options.webOrigin);
          res.setHeader('Vary', 'Origin');
          if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Caretaker-Device');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
            res.setHeader('Access-Control-Max-Age', '600');
            res.writeHead(204);
            res.end();
            return;
          }
        }
        check(
          req.method === 'GET' ||
            (req.method === 'POST' &&
              (req.headers.origin === expected || web || (pathname === '/api/mail' && !req.headers.origin)) &&
              req.headers['content-type'] === 'application/json'),
          'Invalid request origin.',
          403,
        );
        const result = await api(pathname.slice(5), searchParams, req, res);
        res.end(JSON.stringify(result));
      } else {
        const file = ['/', '/admin', '/admin.html'].includes(pathname) ? '/index.html' : pathname;
        check(files.has(file), 'Page not found.', 404);
        res.setHeader('Content-Type', types[extname(file)]);
        if (['.webp', '.png', '.woff2'].includes(extname(file)))
          res.setHeader('Cache-Control', 'public,max-age=86400');
        res.end(files.get(file));
      }
    } catch (error) {
      if (!error.status) console.error('Request failed:', error.code || error.name);
      res.writeHead(error.status || 500);
      res.end(
        JSON.stringify({ error: error.status ? error.message : 'Unable to save or load data. Please try again.' }),
      );
    }
  });
  const interval = setInterval(() => notifications.tick(), 30000);
  interval.unref();
  server.on('close', () => {
    clearInterval(interval);
    store.db.close();
  });
  return { server, store, notifications };
}
