import { readFileSync } from 'node:fs';
export const files = new Map();
function asset(name, path) {
  files.set('/' + name, readFileSync(new URL('../' + path, import.meta.url)));
}
for (const name of [
  'index.html',
  'app.js',
  'admin.js',
  'dashboard.js',
  'common.js',
  'groceries.js',
  'grocery-match.js',
  'language.js',
  'messages.js',
  'translate.js',
  'style.css',
  'sw.js',
  'manifest.webmanifest',
  'elsie.webp',
  'share.jpg',
  'mark.svg',
  'arch-48.png',
  'icon-192.png',
  'icon-512.png',
  'cats-48.png',
  'cats-180.png',
  'cats-192.png',
  'cats-512.png',
])
  asset(name, 'public/' + name);
asset('chevron-down.svg', 'node_modules/lucide-static/icons/chevron-down.svg');
asset('detect.js', 'node_modules/tinyld/dist/tinyld.normal.browser.js');
for (const file of ['translator-worker.js', 'bergamot-translator-worker.js', 'bergamot-translator-worker.wasm'])
  asset(file, 'node_modules/@browsermt/bergamot-translator/worker/' + file);
for (const font of ['fraunces', 'dm-sans'])
  asset(
    font + '.woff2',
    'node_modules/@fontsource-variable/' + font + '/files/' + font + '-latin-wght-normal.woff2',
  );
const icons = JSON.parse(readFileSync(new URL('../node_modules/lucide-static/icon-nodes.json', import.meta.url)));
const svg = (names) =>
  '<svg xmlns="http://www.w3.org/2000/svg">' +
  names
    .map((name) => {
      const nodes = icons[name];
      if (!nodes) throw new Error('Icon missing ' + name);
      const paths = nodes
        .map(
          ([tag, attrs]) =>
            '<' +
            tag +
            ' ' +
            Object.entries(attrs)
              .map(([key, value]) => key + '="' + value + '"')
              .join(' ') +
            '/>',
        )
        .join('');
      return '<symbol viewBox="0 0 24 24" id="' + name + '">' + paths + '</symbol>';
    })
    .join('') +
  '</svg>';
files.set(
  '/icons.svg',
  svg(
    'arrow-right arrow-left arrow-up-right arrow-up-down arrow-up arrow-down grip-vertical check chevron-left chevron-right chevron-down map-pin locate-fixed megaphone sun sunrise moon repeat bed-double washing-machine clock-3 bell bell-ring bell-off calendar-days calendar-plus list-checks log-out heart lock-keyhole shield-check user-round users-round plus x bath cat shopping-basket shopping-cart pencil settings trash package circle-check copy key-round clipboard-list house heart-handshake timer play square-check-big inbox archive refresh-cw smartphone milk hand'.split(
      ' ',
    ),
  ),
);
