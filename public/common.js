import { label, spanish, tr } from './language.js';
import { translateDisplayed } from './translate.js';

export const $ = (selector) => document.querySelector(selector);
export const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="./icons.svg#${name}"></use></svg>`;
export const brand = `<a class="brand" href="./"><img src="./cats-192.png?v=cats2" alt="">Caretaker</a>`;
// Only explicit read-only fields are translated. Keep inputs and API values untouched.
export function content(text) {
  if (!spanish() || label(text) !== text) return esc(label(text));
  return `<span data-translate aria-busy="true">${esc(text)}</span>`;
}
export const translationStatus = () =>
  spanish() ? '<small class="translation-status" role="status"></small>' : '';
export const cap = (s) => s[0].toUpperCase() + s.slice(1);
export const kindIcon = (k) => icon(k === 'morning' ? 'sun' : 'moon');
export const money = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export const format = (value, options) =>
  new Date(value).toLocaleString(tr('en-US', 'es-MX'), { timeZone: 'America/Phoenix', ...options });
export const time = (ms) => format(ms, { hour: 'numeric', minute: '2-digit' });
export const hour = (str) => time('2026-01-01T' + str + ':00-07:00');
export const dayLabel = (iso, opts = { weekday: 'long', month: 'long', day: 'numeric' }) =>
  format(iso + 'T12:00:00-07:00', opts);
export const shortDay = (iso) => dayLabel(iso, { weekday: 'short', month: 'short', day: 'numeric' });
export const range = (p) => hour(p.start) + ' – ' + hour(p.end);
export const today = () => format(Date.now(), { weekday: 'long', month: 'long', day: 'numeric' });
export const duration = (ms) => {
  const min = Math.floor(Math.max(0, ms) / 60000);
  return min < 1
    ? tr('Under a minute', 'Menos de un minuto')
    : (min >= 60 ? Math.floor(min / 60) + 'h ' : '') + (min % 60) + 'm';
};
export const ago = (ms) => {
  const min = Math.floor((Date.now() - ms) / 60000);
  if (spanish()) {
    if (min < 1) return 'Ahora mismo';
    if (min < 60) return 'Hace ' + min + ' min';
    if (min < 1440) return 'Hace ' + Math.floor(min / 60) + ' h';
    const days = Math.floor(min / 1440);
    return 'Hace ' + days + (days === 1 ? ' día' : ' días');
  }
  return min < 1
    ? 'Just now'
    : min < 60
      ? min + 'm ago'
      : min < 1440
        ? Math.floor(min / 60) + 'h ago'
        : Math.floor(min / 1440) + 'd ago';
};
export const when = (ms) =>
  `<time title="${format(ms, { dateStyle: 'medium', timeStyle: 'short' })}" data-since="${ms}">${ago(ms)}</time>`;
export const dateLine = () => `<div class="date">${icon('calendar-days')}${today()}</div>`;
export const dialog = $('dialog');
export const ui = { data: null, tab: '', month: '', day: '', filter: 0, actions: {}, forms: {} };
export function modal(title, html) {
  dialog.innerHTML = `<div class="row between"><h2 id="dialog-title">${esc(title)}</h2>
    <button type="button" class="bare round" data-action="close" aria-label="${tr('Close', 'Cerrar')}">${icon('x')}</button></div>${html}<div class="error" role="alert"></div>`;
  if (spanish()) translateDisplayed(dialog);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
let tid;
export function toast(text) {
  clearTimeout(tid);
  $('#toast').textContent = label(text);
  $('#toast').hidden = false;
  tid = setTimeout(() => ($('#toast').hidden = true), 4000);
}
const apiHost = $('meta[name="caretaker-api"]')?.content || '';
const apiRegion = $('meta[name="caretaker-region"]')?.content;
const storageKey = 'caretaker-session';
// One account per browser profile. Never submit a stale tab's form as a
// different user after a sign-out or account change in another tab.
let activeToken;
if (apiHost) {
  activeToken = localStorage.getItem(storageKey);
  if (!activeToken && sessionStorage.getItem(storageKey)) {
    activeToken = sessionStorage.getItem(storageKey);
    localStorage.setItem(storageKey, activeToken);
  }
  sessionStorage.removeItem(storageKey);
  window.addEventListener('storage', (event) => {
    if ((event.key === storageKey || event.key === null) && localStorage.getItem(storageKey) !== activeToken)
      location.reload();
  });
}
export async function api(path, data, signal) {
  const device = localStorage.getItem('caretaker-device') || crypto.randomUUID();
  localStorage.setItem('caretaker-device', device);
  const headers = { 'X-Caretaker-Device': device };
  const token = activeToken;
  if (apiHost && token) headers.Authorization = 'Bearer ' + token;
  const url = new URL(apiHost + '/api/' + path, location.origin);
  if (apiRegion) url.searchParams.set('forceFunctionRegion', apiRegion);
  const res = await fetch(
    url,
    data
      ? {
          signal,
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }
      : { headers },
  );
  const result = await res.json();
  if (apiHost && token === activeToken && token === localStorage.getItem(storageKey)) {
    if (result.token) {
      activeToken = result.token;
      localStorage.setItem(storageKey, activeToken);
    } else if (
      (res.ok && (path === 'logout' || (path.startsWith('state') && !result.user))) ||
      (res.status === 401 && ui.data?.user)
    ) {
      localStorage.removeItem(storageKey);
      activeToken = null;
    }
  }
  if (!res.ok) {
    if (res.status === 401 && ui.data?.user) location.replace(ui.data.user.admin ? './admin.html' : './');
    throw Object.assign(new Error(result.error), { status: res.status });
  }
  return result;
}
export const footer = (
  text = 'Save changes',
  danger = false,
) => `<div class="row actions"><button type="button" class="secondary" data-action="close">${tr('Cancel', 'Cancelar')}</button>
  <button class="${danger ? 'danger' : 'primary'}">${esc(text)}</button></div>`;
export const shiftTag = (kind) => `<span class="tag ${kind}">${kindIcon(kind)}${label(cap(kind))}</span>`;
export const empty = (text) => `<p class="empty">${esc(text)}</p>`;
export const addDay = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
export const requiredTask = (t) => t.required || !t.activity || t.scheduled;
export function taskList(tasks) {
  return tasks
    .map((t) => {
      const completed = t.done || t.covered?.done;
      const label = completed ? time(completed) : t.scheduled ? 'Scheduled' : !requiredTask(t) ? 'As needed' : '—';
      return `<div class="task-line ${completed ? 'finished' : ''}">${icon(completed ? 'circle-check' : 'clock-3')}
      <span>${esc(t.title)}${t.covered ? `<small>Logged by ${esc(t.covered.name)}</small>` : ''}</span><small>${label}</small></div>`;
    })
    .join('');
}
export function ask(title, text, button, fn) {
  ui.forms.confirm = fn;
  modal(title, `<form data-form="confirm"><p>${esc(text)}</p>${footer(button, true)}</form>`);
}
export const timeFields = (
  plan,
) => `<div class="split"><label>Starts<input type="time" name="start" value="${plan.start}" required></label>
  <label>Ends<input type="time" name="end" value="${plan.end}" required></label></div>`;

// One reading per explicit user action. Some browsers leave permission prompts open
// beyond the geolocation timeout, so also bound the wait for the whole request.
function getPosition() {
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish({ error: 'timeout' }), 15000);
    function finish(result) {
      clearTimeout(timer);
      resolve(result);
    }
    try {
      if (!navigator.geolocation) return finish({ error: 'unavailable' });
      navigator.geolocation.getCurrentPosition(
        ({ coords, timestamp }) =>
          finish({
            latitude: coords.latitude,
            longitude: coords.longitude,
            accuracy: coords.accuracy,
            timestamp,
          }),
        (err) => finish({ error: err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable' }),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
      );
    } catch {
      finish({ error: 'unavailable' });
    }
  });
}

export function recentCare(compact = false) {
  return `<div class="pair recent-care ${compact ? 'care-strip' : ''}">${Object.entries({
    bath: [tr('Last bath', 'Último baño'), 'bath'],
    litter: [tr('Cat litter cleaned', 'Arenero limpio'), 'cat'],
    sheets: [tr('Sheets changed', 'Cambio de sábanas'), 'bed-double'],
    laundry: [tr('Laundry', 'Ropa lavada'), 'washing-machine'],
  })
    .map(([key, [title, symbol]]) => {
      const log = ui.data.latest[key];
      const date = log
        ? format(log.done, {
            month: 'short',
            day: 'numeric',
            ...(format(log.done, { year: 'numeric' }) !== format(ui.data.now, { year: 'numeric' })
              ? { year: 'numeric' }
              : {}),
          })
        : '';
      return `<div>
      <span class="circle">${icon(symbol)}</span>
      <div><p>${title}</p>
      ${
        log
          ? `<strong>${esc(log.name)}</strong>
        <small>${when(log.done)} · ${date} ${tr('at', 'a las')} ${time(log.done)}</small>`
          : `<span class="no-entry">${tr('Not yet logged', 'Sin registro')}</span>`
      }
      </div></div>`;
    })
    .join('')}</div>`;
}

// Keep the underlying shift notes and settings form intact if the user goes back.
// Run the actual browser request directly on the confirmation tap, including on iOS.
function permissionChoice({ symbol, title, description, detail, yes, no, request, skip }) {
  return new Promise((resolve, reject) => {
    const prompt = document.createElement('dialog');
    prompt.className = 'permission-choice';
    prompt.setAttribute('aria-labelledby', 'why-title');
    prompt.innerHTML = `<div class="row between"><span class="circle">${icon(symbol)}</span>
      <button class="bare round" type="button" aria-label="${tr('Cancel', 'Cancelar')}">${icon('x')}</button></div>
      <h2 id="why-title">${title}</h2><p>${description}</p><small>${detail}</small>
      <button type="button" class="primary wide">${yes}</button>
      <button type="button" class="secondary wide">${no}</button>`;
    document.body.append(prompt);
    prompt.addEventListener(
      'close',
      () => {
        prompt.remove();
        resolve(null);
      },
      { once: true },
    );
    prompt.querySelector('.bare').onclick = () => prompt.close();
    prompt.querySelector('.secondary').onclick = () => {
      resolve(skip ?? null);
      prompt.close();
    };
    prompt.querySelector('.primary').onclick = () => {
      try {
        resolve(request());
      } catch (err) {
        reject(err);
      } finally {
        prompt.close();
      }
    };
    prompt.showModal();
  });
}
export function locationChoice(phase) {
  const home = phase === 'home';
  const action = phase === 'in' ? 'entrada' : 'salida';
  return permissionChoice({
    symbol: 'map-pin',
    title: home ? 'Set the home pin?' : tr('Why share your location?', '¿Por qué compartir tu ubicación?'),
    description: home
      ? 'Use your location once to set the center of the home area. Only continue if you’re at the home.'
      : tr(
          `When you clock ${phase}, your location helps your admin check that you’re at the home.`,
          `Al registrar tu ${action}, tu ubicación ayuda al administrador a verificar que estás en la casa.`,
        ),
    detail: home
      ? 'You can review the pin before saving.'
      : tr(
          'Caretaker saves one reading with your shift. There’s no background tracking. Your admin is alerted if you’re outside the home area or no reading is received.',
          'Caretaker guarda tu ubicación solo en ese momento. No te rastrea en segundo plano. El administrador recibe un aviso si estás fuera de la zona o si no se recibe tu ubicación.',
        ),
    yes: home
      ? 'Use my location'
      : tr(`Clock ${phase} & share location`, `Registrar ${action} y compartir ubicación`),
    no: home
      ? 'Enter coordinates myself'
      : tr(`Clock ${phase} without location`, `Registrar ${action} sin ubicación`),
    request: () => ({ position: getPosition() }),
    skip: home ? null : { position: null },
  });
}
export function reminderText() {
  const start = tr(
    'Get schedule updates and a reminder 15 minutes before your shift.',
    'Recibe avisos de cambios de horario y un recordatorio 15 minutos antes de tu turno.',
  );
  return ui.data.user.clockOutReminders === false
    ? start
    : start +
        tr(
          ' We’ll also remind you at shift end and 15 minutes later if you’re still clocked in.',
          ' También te avisaremos al terminar el turno y 15 minutos después si aún no registras tu salida.',
        );
}
export function notificationChoice(admin) {
  return permissionChoice({
    symbol: 'bell-ring',
    title: admin
      ? 'Get care alerts?'
      : tr('Want shift reminders?', '¿Quieres recibir recordatorios de tus turnos?'),
    description: admin
      ? 'Get alerts about caregiver messages, shift notes, missed check-ins, location issues and supply requests.'
      : reminderText(),
    detail: tr(
      'Use your own device. Alerts stay on after sign-out. You can turn them off anytime using the bell.',
      'Usa tu propio dispositivo. Los avisos siguen activos al cerrar sesión. Para desactivarlos, toca la campana.',
    ),
    yes: tr('Enable notifications', 'Activar notificaciones'),
    no: tr('Not now', 'Ahora no'),
    request: () => Notification.requestPermission(),
  });
}
