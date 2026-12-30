import { application } from './http.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

process.umask(0o077);
const port = Number(process.env.PORT || 4781);
const origin = process.env.PUBLIC_URL && new URL(process.env.PUBLIC_URL).origin;
if (origin && !origin.startsWith('https://')) throw new Error('PUBLIC_URL must use HTTPS.');
const secure = !!origin;
const host = process.env.HOST || '127.0.0.1';
if (!secure && host !== '127.0.0.1')
  throw new Error('Configure an HTTPS origin before accepting remote requests.');
const file = resolve(process.env.DATA_DIR || 'data', 'caretaker.sqlite');
const { server, notifications } = await application({
  file,
  origin,
  secure,
  webOrigin: process.env.WEB_ORIGIN,
  setupKey: process.env.SETUP_KEY_FILE
    ? readFileSync(process.env.SETUP_KEY_FILE, 'utf8').trim()
    : process.env.SETUP_KEY,
  proxy: process.env.TRUST_PROXY === '1',
  mailKey: process.env.MAIL_KEY_FILE ? readFileSync(process.env.MAIL_KEY_FILE, 'utf8').trim() : undefined,
  subject: process.env.PUSH_CONTACT || origin || 'mailto:admin@example.com',
});
await notifications.tick();
server.listen(port, host, () => console.log('Caretaker is running at ' + (origin || 'http://localhost:' + port)));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
