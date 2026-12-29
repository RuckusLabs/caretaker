// Only the public asset allowlist goes to the static host. Never copy the app directory.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { files } from '../server/assets.js';
const dest = resolve(process.argv[2] || 'dist');
const host = new URL(process.env.PUBLIC_URL);
if (host.protocol !== 'https:') throw Error('Set PUBLIC_URL to the HTTPS API origin.');
mkdirSync(dest, { recursive: true });
// Keep the entry point and its module imports together across static host cache updates.
const hash = createHash('sha256');
for (const name of ['/app.js', '/admin.js', '/common.js', '/groceries.js', '/style.css', '/icons.svg'])
  hash.update(files.get(name));
const version = hash.digest('hex').slice(0, 12);
for (const [name, source] of files) {
  const file = /\.(html|js)$/.test(name)
    ? source
        .toString()
        .replace(
          /\.\/(?:app\.js|admin\.js|common\.js|groceries\.js|style\.css|icons\.svg)(?=['"#])/g,
          '$&?v=' + version,
        )
    : source;
  if (name === '/index.html') {
    const html = file.toString().replace(
      '<title>',
      `<meta name="caretaker-api" content="${host.origin}">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' ${host.origin}; base-uri 'none'; form-action 'self'; object-src 'none'">
  <title>`,
    );
    for (const page of ['index.html', 'admin.html']) writeFileSync(resolve(dest, page), html);
  } else writeFileSync(resolve(dest, name.slice(1)), file);
}
const licenses = ['lucide-static', '@fontsource-variable/fraunces', '@fontsource-variable/dm-sans'].map(
  (name) => name + '\n' + readFileSync(new URL('../node_modules/' + name + '/LICENSE', import.meta.url), 'utf8'),
);
writeFileSync(resolve(dest, 'licenses.txt'), licenses.join('\n\n'));
