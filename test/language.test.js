import test from 'node:test';
import assert from 'node:assert/strict';
import { spanishNotice } from '../public/messages.js';

test('Schedule and clock reminders use Spanish and keep the Arizona day', () => {
  assert.equal(
    spanishNotice('Weekly evening shifts on Mon, Wed, Fri starting 2026-04-06.'),
    'Turnos semanales por la tarde (lunes, miércoles, viernes) a partir del 6 de abril de 2026.',
  );
  assert.match(
    spanishNotice('Your morning shift on 2026-01-02 was updated.'),
    /actualizó tu turno de la mañana del 2 de enero/,
  );
  assert.match(spanishNotice('Your recurring schedule changed from 2026-01-02.'), /horario semanal/);
  assert.match(spanishNotice('A shift on 2026-01-02 was reassigned.'), /reasignó/);
  assert.match(spanishNotice('A shift on 2026-01-02 was canceled.'), /canceló/);
  assert.match(spanishNotice('Your evening shift starts soon.'), /tarde/);
  assert.match(
    spanishNotice('You’re still clocked in 15 minutes past your shift. Please clock out if you’ve finished.'),
    /15 minutos/,
  );
  assert.equal(spanishNotice('Unknown text.'), 'Unknown text.');
});

test('Push language applies only to caregiver reminders, even on a shared device', async () => {
  let locale = 'es',
    notification;
  const listeners = {},
    updates = [];
  globalThis.self = {
    clients: {
      matchAll: async () =>
        ['caretaker/admin.html', 'unrelated/'].map((path) => ({
          url: 'https://example.com/' + path,
          postMessage: (value) => updates.push(value),
        })),
    },
    addEventListener(name, fn) {
      listeners[name] = fn;
    },
    registration: {
      scope: 'https://example.com/caretaker/',
      showNotification(title, options) {
        notification = options;
      },
    },
  };
  globalThis.caches = {
    open: async () => ({
      match: async (url) => {
        assert.equal(url.pathname, '/caretaker/language');
        return new Response(locale);
      },
    }),
  };
  await import('../public/sw.js');
  const body = 'Your morning shift starts soon.';
  const push = async (notice) => {
    let result;
    listeners.push({
      data: { json: () => ({ body, notice }) },
      waitUntil(promise) {
        result = promise;
      },
    });
    await result;
    return notification;
  };
  assert.match((await push()).body, /mañana/);
  assert.equal((await push(23)).body, body);
  assert.equal(notification.data.notice, 23);
  assert.deepEqual(updates, [{ inbox: true }]);
  locale = 'en';
  assert.equal((await push()).body, body);
  delete globalThis.caches;
  assert.equal((await push()).body, body);
  delete globalThis.self;
});

test('Caregiver language leaves admin UI in English and groups grocery items by purchase date', async () => {
  globalThis.localStorage = { getItem: () => 'es' };
  globalThis.document = { documentElement: {}, querySelector: () => null };
  const { languageFor, flags, label } = await import('../public/language.js');
  const { ui, content, recentCare } = await import('../public/common.js');
  const { groceries } = await import('../public/groceries.js');
  const yesterday = Date.parse('2026-09-06T02:00:00Z');
  const today = yesterday + 86400000;
  ui.data = {
    user: { admin: false },
    latest: { laundry: { name: 'Sample', done: today } },
    now: today,
    groceries: [
      { id: 1, title: 'One', bought: null, verified: yesterday },
      { id: 2, title: 'Two', bought: yesterday },
      { id: 3, title: 'Three', bought: today },
    ],
  };
  languageFor(false);
  assert.match(flags(), /Español/);
  assert.equal(label('Wet wipes'), 'Toallitas húmedas');
  assert.match(content('<img src=x>'), /&lt;img src=x&gt;/);
  assert.equal(content('Do laundry'), 'Lavar la ropa');
  assert.match(recentCare(), /Cambio de sábanas.*Ropa lavada.*Sample/s);
  assert.match(groceries(), /Por comprar.*One.*Comprado.*Three.*Two/s);
  assert.doesNotMatch(groceries(), /removeGrocery/);
  ui.data.user.admin = true;
  languageFor(true);
  assert.equal(flags(), '');
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(label('Low'), 'Low');
  assert.equal(content('Do laundry'), 'Do laundry');
  const html = groceries();
  assert.match(
    html,
    /To buy.*One.*Last purchased Sep 5, 2026.*Purchased.*Three.*Last purchased Sep 6, 2026.*Two/s,
  );
  assert.equal(html.match(/removeGrocery/g).length, 3);
  languageFor(false);
  assert.equal(document.documentElement.lang, 'es-MX');
  delete globalThis.localStorage;
  delete globalThis.document;
});
