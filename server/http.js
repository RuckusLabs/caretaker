import { createServer } from 'node:http';
import { extname } from 'node:path';
import { openStore } from './store.js';
import { check } from './auth.js';
import { body, handlers } from './api.js';
import { files } from './assets.js';
import { modelAssets } from '../scripts/spanish-model.mjs';
for (const [path, bytes] of modelAssets()) files.set(path, bytes);
const types = {
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.spm': 'application/octet-stream',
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
export async function application(options) {
  const store = openStore(options.file);
  const { api, notifications } = await handlers(store, options);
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
        const payload = req.method === 'GET' ? {} : await body(req);
        const result = await api(pathname.slice(5), searchParams, req, res, payload);
        res.end(JSON.stringify(result));
      } else {
        const file = ['/', '/admin', '/admin.html'].includes(pathname) ? '/index.html' : pathname;
        check(files.has(file), 'Page not found.', 404);
        res.setHeader('Content-Type', types[extname(file)]);
        if (file === '/translator-worker.js')
          res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'");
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
  const interval = setInterval(async () => notifications.tick(), 30000);
  interval.unref();
  server.on('close', () => {
    clearInterval(interval);
    store.db.close();
  });
  return { server, store, notifications };
}
