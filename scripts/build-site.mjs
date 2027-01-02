// Only the public asset allowlist goes to the static host. Never copy the app directory.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { files } from '../server/assets.js';
import { modelAssets } from './spanish-model.mjs';
for (const [path, bytes] of modelAssets(true)) files.set(path, bytes);
const dest = resolve(process.argv[2] || 'dist');
const host = new URL(process.env.PUBLIC_URL);
if (
  host.protocol !== 'https:' ||
  host.username ||
  host.password ||
  host.search ||
  host.hash ||
  !/^\/[a-z0-9_/-]*$/i.test(host.pathname)
)
  throw Error('Set PUBLIC_URL to the HTTPS API base path.');
const api = host.href.replace(/\/$/, '');
const region = process.env.FUNCTION_REGION || '';
if (!/^[a-z0-9-]*$/.test(region)) throw Error('Invalid function region.');
mkdirSync(dest, { recursive: true });
// Keep the entry point and its module imports together across static host cache updates.
const hash = createHash('sha256');
for (const [name, bytes] of files) if (/\.(js|css|wasm)$/.test(name) || name === '/icons.svg') hash.update(bytes);
const version = hash.digest('hex').slice(0, 12);
for (const [name, source] of files) {
  const file = /\.(html|js)$/.test(name)
    ? source
        .toString()
        .replace(
          /\.\/(?:(?:app|admin|dashboard|common|groceries|grocery-match|language|messages|translate|detect|translator-worker|sw)\.js|style\.css|icons\.svg)(?=['"#])/g,
          '$&?v=' + version,
        )
    : source;
  if (name === '/index.html') {
    const html = file.toString().replace(
      '<title>',
      `<meta name="caretaker-api" content="${api}">
  <meta name="caretaker-region" content="${region}">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' ${host.origin}; base-uri 'none'; form-action 'self'; object-src 'none'">
  <title>`,
    );
    for (const page of ['index.html', 'admin.html']) writeFileSync(resolve(dest, page), html);
  } else {
    const output = name === '/translator-worker.js' ? file.replace(/[ \t]+$/gm, '').trimEnd() + '\n' : file;
    writeFileSync(resolve(dest, name.slice(1)), output);
  }
}
const licenses = ['lucide-static', '@fontsource-variable/fraunces', '@fontsource-variable/dm-sans'].map(
  (name) => name + '\n' + readFileSync(new URL('../node_modules/' + name + '/LICENSE', import.meta.url), 'utf8'),
);
licenses.push('tinyld\n' + readFileSync(new URL('../node_modules/tinyld/license', import.meta.url), 'utf8'));
licenses.push(readFileSync(new URL('../docs/translation-license.txt', import.meta.url), 'utf8'));
writeFileSync(resolve(dest, 'licenses.txt'), licenses.join('\n\n').replaceAll('\r\n', '\n').trimEnd() + '\n');
