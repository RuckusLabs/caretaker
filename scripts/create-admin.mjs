// Bootstrap the first account locally. Read contact information from standard input only.
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { check, hash } from '../server/auth.js';
import { openStore } from '../server/store.js';

process.umask(0o077);
const dir = process.env.DATA_DIR;
check(dir, 'Set DATA_DIR to the server data directory.');
const [email, phone] = readFileSync(0, 'utf8').trim().split(/\s+/);
check(/^\S+@\S+\.\S+$/.test(email) && /^\d{10}$/.test(phone), 'Supply the admin email and 10 digit phone.');
const db = openStore(resolve(dir, 'caretaker.sqlite'));
const password = randomBytes(24).toString('base64url');
const encoded = await hash(password);
db.transaction(() => {
  check(!db.one('SELECT id FROM users WHERE admin=1'), 'An admin already exists.');
  db.run(
    'INSERT INTO users(name,phone,email,password,admin) VALUES(?,?,?,?,1)',
    'Admin',
    phone,
    email.toLowerCase(),
    encoded,
  );
  writeFileSync(resolve(dir, 'Caretaker Admin Password.txt'), password + '\n', { mode: 0o600, flag: 'wx' });
});
db.db.close();
