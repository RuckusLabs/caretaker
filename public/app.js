import {
  $,
  esc,
  icon,
  brand,
  cap,
  kindIcon,
  time,
  shortDay,
  dayLabel,
  range,
  duration,
  ago,
  when,
  dateLine,
  ui,
  dialog,
  modal,
  toast,
  api,
  footer,
  shiftTag,
  requiredTask,
  locationChoice,
  notificationChoice,
  reminderText,
  recentCare,
  empty,
  content,
  translationStatus,
} from './common.js';
import { admin, loadReport, refreshShiftLabels, refreshAttention, reportWeek } from './admin.js';
import { handoffCard } from './dashboard.js';
import { groceries } from './groceries.js';
import {
  spanish,
  tr,
  label,
  shiftTitle,
  languageFor,
  selectLanguage,
  syncPushLanguage,
  flags,
} from './language.js';
import { spanishNotice } from './messages.js';
import { translateDisplayed, clearTranslations } from './translate.js';

const main = $('main');
function inboxText(body) {
  const translated = spanishNotice(body);
  return translated === body ? content(body) : esc(translated);
}
const header = $('header');
let code = new URLSearchParams(location.hash.slice(1)).get('invite') || '';
if (code) history.replaceState(null, '', location.pathname);
let last = '',
  first = false,
  choice = '',
  busy = false,
  revision = 0,
  timer;
const adminPath = location.pathname.split('/').at(-1).startsWith('admin');
languageFor(adminPath);
if (spanish()) $('.care-loading').lastChild.textContent = 'Abriendo Caretaker…';
const registration =
  'serviceWorker' in navigator
    ? navigator.serviceWorker.register('./sw.js', { type: 'module', updateViaCache: 'none' }).catch(() => null)
    : null;
const digits = (name, label, secret = false) => `<label class="digits"><span class="sr">${label}</span>
  <input type="${secret ? 'password' : 'text'}" aria-label="${label}" name="${name}" autocomplete="off" inputmode="numeric" maxlength="4" minlength="4" pattern="[0-9]{4}" required data-secret="${secret}">
  ${[0, 1, 2, 3].map(() => '<span class="digit" aria-hidden="true"></span>').join('')}</label>`;

// A phone keyboard may shrink the whole page or just the visible part of it.
let loginWidth, loginHeight;
function fitLogin() {
  const viewport = window.visualViewport;
  const body = document.body;
  if (!body.classList.contains('login')) return;
  // Keep the form steady between releasing an input and tapping Continue.
  const active = document.activeElement.matches('.login-box input') || body.classList.contains('typing');
  if (!active || loginWidth !== innerWidth) {
    loginWidth = innerWidth;
    loginHeight = innerHeight;
  }
  const height = viewport?.height ?? innerHeight;
  const typing = active && (viewport?.scale ?? 1) === 1 && Math.max(loginHeight, innerHeight) - height > 100;
  body.classList.toggle('typing', typing);
  if (typing) body.style.setProperty('--login-height', Math.ceil(height + (viewport?.offsetTop ?? 0)) + 'px');
  else body.style.removeProperty('--login-height');
}
window.visualViewport?.addEventListener('resize', fitLogin);
window.visualViewport?.addEventListener('scroll', fitLogin);
window.addEventListener('resize', fitLogin);

function login() {
  document.body.className = 'login';
  const { setup, keyRequired } = ui.data;
  const setupAdmin = adminPath && setup;
  header.innerHTML =
    brand +
    flags() +
    `<a class="admin-link" href="${adminPath ? './' : './admin.html'}">${icon(adminPath ? 'arrow-left' : 'shield-check')}${adminPath ? 'Caregiver sign in' : setup ? tr('Set up admin', 'Configurar administrador') : tr('Admin sign in', 'Acceso de admin')}</a>`;
  const title = adminPath
    ? setup
      ? 'Set up admin'
      : 'Admin sign in'
    : last
      ? first
        ? tr('Create your PIN', 'Crea tu PIN')
        : tr('Enter your PIN', 'Ingresa tu PIN')
      : tr('Caregiver check-in', 'Acceso de cuidadores');
  document.title = title + ' · Caretaker';
  const intro = adminPath
    ? setup
      ? 'Create your administrator account, then invite your caregivers.'
      : 'Manage schedules, checklists and the care team.'
    : last
      ? first
        ? tr(
            'Choose a four-digit PIN to use on future visits.',
            'Elige un PIN de cuatro dígitos para tus próximas visitas.',
          )
        : tr(
            'Sign in with your four-digit PIN for the number ending in ',
            'Ingresa tu PIN de cuatro dígitos para el número que termina en ',
          ) +
          last +
          '.'
      : tr('Enter the last 4 digits of your phone number.', 'Escribe los últimos 4 dígitos de tu teléfono.');
  main.innerHTML = `<div class="entry">
    <div class="picture" role="img" aria-label="${tr('A calico and a fluffy dark tabby sitting together at Elsie’s garden door', 'Dos gatos, uno tricolor y otro atigrado de pelo largo, en la puerta del jardín de Elsie')}"></div>
    <section class="login-box">
      ${dateLine()}<h1>${title}</h1><p class="intro">${esc(intro)}</p>
      <form data-form="login">
        ${
          adminPath
            ? `<label>Email address<input name="email" type="email" autocomplete="username" required></label>
          <label>Password<input type="password" name="password" autocomplete="${setup ? 'new' : 'current'}-password" required ${setup ? 'minlength="12" placeholder="At least 12 characters"' : ''}></label>
          ${setup && keyRequired ? '<label>Server setup key<input type="password" name="setupKey" required></label>' : ''}`
            : last
              ? `${first && !code ? `<label>${tr('Setup code', 'Código de registro')}<input name="code" placeholder="${tr('8 digits from your admin', '8 dígitos del administrador')}" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" required></label>` : ''}
          ${first ? `<strong>${tr('New PIN', 'Nuevo PIN')}</strong>` : ''}${digits('pin', first ? tr('New PIN', 'Nuevo PIN') : 'PIN', true)}
          ${first ? `<strong>${tr('Confirm PIN', 'Confirma tu PIN')}</strong>` + digits('confirm', tr('Confirm PIN', 'Confirma tu PIN'), true) : ''}`
              : digits('last', tr('Last 4 phone digits', 'Últimos 4 dígitos de tu teléfono'))
        }
        <div class="error" role="alert"></div>
        <button class="primary wide">${setupAdmin ? 'Create admin account' : adminPath ? 'Sign in' : last ? (first ? tr('Save PIN and sign in', 'Guardar PIN e ingresar') : tr('Sign in', 'Ingresar')) : tr('Continue', 'Continuar')}${icon('arrow-right')}</button>
      </form>
      ${
        adminPath
          ? ''
          : last
            ? `<button class="text" data-action="back">${icon('arrow-left')} ${tr('Use a different number', 'Usar otro número')}</button>`
            : `<div class="help">${icon('lock-keyhole')}<span><b>${tr('First time?', '¿Primera vez?')}</b> ${code ? tr('Your invitation is ready. Create your PIN next.', 'Tu invitación está lista. Ahora crea tu PIN.') : tr('You’ll set up a PIN with your invitation.', 'Con tu invitación podrás crear tu PIN.')}</span></div>`
      }
    </section></div>`;
  if (last) main.querySelector('input')?.focus({ preventScroll: true });
  fitLogin();
}
document.addEventListener('input', (e) => {
  if (e.target.matches('input,select,textarea')) e.target.setCustomValidity('');
  if (!e.target.matches('.digits input')) return;
  const input = e.target;
  input.value = input.value.replace(/\D/g, '');
  input.parentElement.querySelectorAll('.digit').forEach((box, i) => {
    box.textContent = input.value[i] ? (input.dataset.secret === 'true' ? '•' : input.value[i]) : '';
    box.classList.toggle('current', i === Math.min(input.value.length, 3));
  });
  if (input.name === 'pin' && first && input.value.length === 4) $('[name="confirm"]').focus();
});
// Native validation otherwise follows the browser UI language, even after switching.
document.addEventListener(
  'invalid',
  (e) => {
    if (!spanish()) return;
    const field = e.target;
    if (field.matches('.digits input')) field.setCustomValidity('Escribe los cuatro dígitos.');
    else if (field.name === 'code') field.setCustomValidity('Escribe los ocho dígitos del código.');
    else if (field.validity.valueMissing) field.setCustomValidity('Completa este campo.');
  },
  true,
);
Object.assign(ui.forms, {
  async login(b) {
    if (adminPath) await api('admin-login', b);
    else if (!last) {
      const result = await api('identify', b);
      first = result.first;
      last = b.last;
      login();
      return;
    } else {
      if (first && b.pin !== b.confirm)
        throw new Error(
          tr('The PINs don’t match. Please try again.', 'Los PIN no coinciden. Vuelve a intentarlo.'),
        );
      await api('login', { last, pin: b.pin, code: b.code || code });
    }
    last = code = '';
    await refresh();
  },
  async stock(b) {
    const { shopping } = await ui.save('stock', b);
    toast(
      !shopping
        ? tr('Supply updated', 'Suministro actualizado')
        : shopping.alreadyNeeded
          ? tr('Supply updated · Already on the list', 'Suministro actualizado · Ya está en la lista')
          : shopping.restored
            ? tr('Moved back to To buy', 'Volvió a Por comprar')
            : tr('Added to the shopping list', 'Se agregó a la lista de compras'),
    );
  },
  async feedback(b) {
    await ui.save('feedback', b, tr('Message sent to the admin', 'Mensaje enviado al administrador'));
  },
  async finish(b) {
    const handoff = b.handoff.trim(),
      notes = b.notes.trim();
    if (b.important && !handoff) throw new Error('Enter a handoff to mark it important.');
    if (b.urgent && !notes) throw new Error('Enter a note for the urgent alert.');
    const result = await punch('out', {
      shift: ui.data.active.id,
      notes,
      urgent: !!b.urgent,
      handoff,
      important: !!b.important,
    });
    if (!result) return;
    dialog.close();
    clearInterval(timer);
    ui.data.active = null;
    clearTranslations();
    header.innerHTML = brand;
    document.title = tr('Shift complete', 'Turno terminado') + ' · Caretaker';
    main.innerHTML = `<section class="card summary"><div class="circle">${icon('check')}</div><h1>${tr('Shift complete', 'Turno terminado')}</h1>
      <p>${shiftTitle(result.kind)} · ${time(result.entered)} – ${time(result.exited)}</p>
      ${result.receipt ? `<p>${result.receipt}</p>` : ''}<h2>${duration(result.exited - result.entered)}</h2><a href="./" class="primary">${tr('Done', 'Listo')}</a>
      <button class="text" data-action="logout">${tr('Sign out', 'Cerrar sesión')}</button></section>`;
    setTimeout(() => location.replace('./'), 30000);
  },
});

const adminTabs = [
  ['dashboard', 'Dashboard', 'house'],
  ['calendar', 'Calendar', 'calendar-days'],
  ['announcements', 'Announcements', 'megaphone'],
  ['team', 'Caregivers', 'users-round'],
  ['lists', 'Checklists', 'list-checks'],
  ['house', 'Household', 'shopping-cart'],
  ['report', 'Hours & pay', 'clock-3'],
];
function nav() {
  const d = ui.data;
  const tabs = d.user.admin
    ? adminTabs
    : [
        ['shift', tr('My shift', 'Mi turno')],
        ['schedule', tr('Schedule', 'Horario')],
        ['house', tr('Household', 'Hogar')],
      ];
  if (!tabs.some((t) => t[0] === ui.tab)) ui.tab = tabs[0][0];
  document.title = tabs.find((t) => t[0] === ui.tab)[1] + ' · Caretaker';
  header.innerHTML =
    brand +
    `<nav class="${d.user.admin ? 'admin-nav' : ''}">${tabs.map(([id, title]) => `<button class="${ui.tab === id ? 'selected' : ''}" data-action="tab" data-value="${id}" ${ui.tab === id ? 'aria-current="page"' : ''}>${title}</button>`).join('')}${d.user.admin ? `<button data-action="more" class="more-nav ${!['dashboard', 'calendar'].includes(ui.tab) ? 'selected' : ''}">More ${icon('chevron-down')}</button>` : ''}</nav>
    <div class="row account">${flags()}<button data-action="notifications" class="round secondary ${d.messages.some((m) => !m.seen) ? 'unread' : ''}" aria-label="${tr('Notifications', 'Notificaciones')}">${icon('bell')}</button>
    <button class="secondary" data-action="logout" aria-label="${tr('Sign out', 'Cerrar sesión')}">${icon('log-out')}<span>${tr('Sign out', 'Cerrar sesión')}</span></button></div>`;
  const navBar = header.querySelector('nav'),
    selected = navBar.querySelector('.selected');
  if (navBar.scrollWidth > navBar.clientWidth) navBar.scrollLeft = selected.offsetLeft - navBar.offsetLeft - 20;
}

function overview() {
  const d = ui.data;
  return `<section class="card overview"><div class="between row"><h2>${tr('Household', 'Hogar')}</h2>${ui.tab !== 'house' ? `<button class="text" data-action="tab" data-value="house">${tr('View all', 'Ver todo')} ${icon('arrow-up-right')}</button>` : ''}</div>
    ${recentCare()}
    <h3>${tr('Supply levels', 'Suministros')}</h3>
    ${d.supplies
      .map((item) => {
        const record = d.stock.find((r) => r.item === item);
        return `<button class="stock-row" data-action="stock" data-value="${item}"><span>${label(item)}
        ${record ? `<small>${when(record.updated)} · ${esc(record.name)}</small>` : ''}
        ${record?.note ? `<small class="note">${content(record.note)}</small>` : ''}</span>
        <span class="tag ${record?.level || ''}">${label(record?.level || 'Update')}</span>${icon('chevron-right')}</button>`;
      })
      .join('')}
    ${d.user.admin ? '' : `<button class="secondary wide" data-action="feedback" data-value="supply">${tr('Request supplies', 'Pedir suministros')}</button>`}</section>`;
}
function household() {
  return `<div class="page-title">${dateLine()}<h1>${tr('Household', 'Hogar')}</h1></div><div class="columns equal">${overview()}${groceries()}</div>`;
}

function plans(list) {
  return (
    list
      .map(
        (
          p,
        ) => `<div class="plan-row"><div><strong>${shortDay(p.day)}</strong><small>${range(p)}${p.series ? tr(' · Weekly', ' · Semanal') : ''}</small></div>
    ${shiftTag(p.kind)}${p.entered ? `<small>${p.exited ? tr('Complete', 'Terminado') : tr('In progress', 'En curso')}</small>` : ''}</div>`,
      )
      .join('') || empty(tr('No shifts scheduled.', 'No hay turnos programados.'))
  );
}
function schedule() {
  return `<div class="page-title">${dateLine()}<h1>${tr('My schedule', 'Mi horario')}</h1></div><div class="columns equal">
    <section class="card"><h2>${tr('Upcoming shifts', 'Próximos turnos')}</h2>${plans(ui.data.schedule.filter((p) => !p.exited))}</section>
    <section class="card"><h2>${tr('Recent shifts', 'Turnos recientes')}</h2>${
      ui.data.history
        .map(
          (s) => `<div class="plan-row"><div><strong>${shortDay(s.day)}</strong>
        <small>${time(s.entered)} – ${time(s.exited)}</small></div>${shiftTag(s.kind)}<b>${duration(s.exited - s.entered)}</b></div>`,
        )
        .join('') || empty(tr('No shifts completed yet.', 'Aún no hay turnos terminados.'))
    }</section></div>`;
}
function clockControls(phase) {
  const button = phase === 'in' ? 'type="button" data-action="start"' : 'type="submit"';
  const label =
    phase === 'in'
      ? tr('Clock in', 'Registrar entrada')
      : ui.data.user.locationEnabled
        ? tr('Continue', 'Continuar')
        : tr('Clock out', 'Registrar salida');
  return `<div class="clock-controls">
    <button class="primary wide" ${button}>${icon(phase === 'in' ? 'clock-3' : 'log-out')} ${label}</button>
    <small class="locating" role="status"></small>
  </div>`;
}
async function punch(phase, body) {
  // A caregiver may have left the page open while an admin changed this setting.
  const { enabled } = await api('location-setting');
  if (!enabled) return api('clock-' + phase, body);
  const selection = await locationChoice(phase);
  if (!selection) return null;
  const { position } = selection;
  const shareLocation = !!position;
  const progress = $('.clock-controls .locating');

  const result = await api('clock-' + phase, { ...body, shareLocation });
  if (result.locationEnabled === false) return result;
  if (!position) return { ...result, receipt: tr('Location not shared', 'Ubicación no compartida') };
  progress.textContent = tr(
    `Clocked ${phase}. Checking location…`,
    `${phase === 'in' ? 'Entrada' : 'Salida'} registrada. Verificando ubicación…`,
  );
  let saved = false;
  try {
    const reading = await position;
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 10000);
    try {
      ({ saved } = await api('location', { shift: result.id ?? body.shift, phase, ...reading }, timeout.signal));
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // The clock event is already saved. Do not prompt the caregiver to clock in or out again.
  }
  return {
    ...result,
    receipt: saved
      ? tr('Location saved', 'Ubicación guardada')
      : tr('Location unavailable', 'Ubicación no disponible'),
  };
}

function ready() {
  const d = ui.data,
    due = d.schedule.filter((p) => p.day === d.day && !p.entered);
  const next = due.find((p) => d.time < p.end) || due[0];
  if (!choice) choice = next?.kind || (d.time < '14:30' ? 'morning' : 'evening');
  return `<div class="card ready"><div class="banner"></div><div class="inset">
    <h2>${tr('Choose your shift', 'Elige tu turno')}</h2><div class="split shifts">
      ${Object.entries(d.windows)
        .map(([key, window]) => {
          const booked = due.find((p) => p.kind === key);
          return `<button type="button" data-action="choose" data-value="${key}" aria-pressed="${choice === key}">
          <span class="row">${kindIcon(key)}${label(cap(key))}</span><small>${range(booked || window)}</small>
          ${booked ? `<small>${tr('Scheduled', 'Programado')}</small>` : ''}</button>`;
        })
        .join('')}</div>
    ${clockControls('in')}
    </div></div><div class="card"><h2>${tr('Next shifts', 'Próximos turnos')}</h2>${plans(d.schedule.filter((p) => !p.entered).slice(0, 3))}</div>`;
}

let shownShift;
function routinePrompt(s) {
  if (!s || s.day !== ui.data.day || s.routine_seen || shownShift === s.id || dialog.open) return;
  const due = s.tasks.filter((t) => t.scheduled && !t.done && !t.covered);
  if (!due.length) return;
  shownShift = s.id;
  showReminders(due, s.day);
  onReminderClosed(s);
}
function showReminders(due, day) {
  modal(
    tr('Today’s care reminders', 'Recordatorios de hoy'),
    `${flags()}<p>${dayLabel(day)}</p>
    ${due
      .map(
        (
          t,
        ) => `<div class="reminder row"><span class="circle">${icon(t.activity === 'bath' ? 'bath' : 'bed-double')}</span>
      <strong>${content(t.title)}</strong></div>`,
      )
      .join('')}
    <p>${tr('Check off each task after you finish it. Everyone will see when it was done.', 'Marca cada tarea al terminarla. Todos verán cuándo se hizo.')}</p>
    <button class="primary wide" data-action="close">${tr('View checklist', 'Ver tareas')} ${icon('arrow-right')}</button>`,
  );
}
function onReminderClosed(s) {
  dialog.addEventListener(
    'close',
    () => {
      s.routine_seen = 1;
      api('routine-seen', { shift: s.id }).catch(() => {
        shownShift = null;
      });
    },
    { once: true },
  );
}
function active(s) {
  const tasks = s.tasks.filter(requiredTask).sort((a, b) => (b.scheduled || 0) - (a.scheduled || 0));
  const done = tasks.filter((t) => t.done || t.covered).length;
  const previous = (t) => {
    const log = ui.data.latest[t.activity];
    return !t.done && log && ['bath', 'litter', 'sheets', 'laundry'].includes(t.activity)
      ? `<small class="last-by">${tr('Last done by', 'Última vez por')} ${esc(log.name)} · ${when(log.done)}</small>`
      : '';
  };
  const task = (t) =>
    t.covered
      ? `<div class="task done"><span class="box">${icon('check')}</span><span>${content(t.title)}<small>${tr('Logged by', 'Registrado por')} ${esc(t.covered.name)}</small></span><small>${time(t.covered.done)}</small></div>`
      : `<button class="task ${t.done ? 'done' : ''}" role="checkbox" aria-checked="${!!t.done}" data-action="check" data-id="${t.id}">
    <span class="box">${t.done ? icon('check') : ''}</span><span>${content(t.title)}${previous(t)}</span>
    <small>${t.done ? time(t.done) : t.scheduled ? tr('Due today', 'Para hoy') : ''}</small></button>`;
  return `<section class="card work"><div class="row between"><div><div class="row">${kindIcon(s.kind)}<h2>${shiftTitle(s.kind)}</h2></div>
    <small>${tr('Clocked in at', 'Entrada a las')} ${time(s.entered)}</small></div><strong id="elapsed"></strong></div>
    <div class="row between"><h3>${tr('Checklist', 'Lista de tareas')}</h3><span>${done} ${tr('of', 'de')} ${tasks.length}</span></div>
    <progress value="${done}" max="${tasks.length}"></progress>
    ${tasks.map(task).join('')}
    ${s.tasks.some((t) => !requiredTask(t)) ? `<h3>${tr('As needed', 'Cuando sea necesario')}</h3><p>${tr('Check these off to share your name and the time with the household.', 'Cuando marques estas tareas, el equipo verá tu nombre y la hora.')}</p>` : ''}
    ${s.tasks
      .filter((t) => !requiredTask(t))
      .map(task)
      .join('')}
    <button class="primary wide" data-action="finish">${icon('log-out')} ${tr('Clock out', 'Registrar salida')}</button></section>`;
}
function shift() {
  const d = ui.data;
  return `<div class="page-title row between"><div>${dateLine()}<h1>${tr('Hello,', 'Hola,')} ${esc(d.user.name.split(' ')[0])}</h1></div>
      <button class="secondary" data-action="feedback">${icon('clipboard-list')} ${tr('Send feedback', 'Enviar mensaje')}</button></div>
    <div class="columns"><div class="stack">${d.active ? handoffCard(d.handoff) + active(d.active) : ready()}</div>${overview()}</div>`;
}
function tick() {
  if ($('#elapsed') && ui.data.active) {
    const seconds = Math.max(0, Math.floor((Date.now() - ui.data.active.entered) / 1000));
    $('#elapsed').textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
  }
  document.querySelectorAll('[data-since]').forEach((el) => (el.textContent = ago(Number(el.dataset.since))));
}
let presented;
function signInPrompts() {
  if (dialog.open) return;
  const message = ui.data.announcement;
  if (!message || presented === message.id) return routinePrompt(ui.data.active);
  presented = message.id;
  showAnnouncement(message);
  onAnnouncementClosed(message);
}
function showAnnouncement(message) {
  modal(
    tr('Announcement', 'Aviso'),
    `${flags()}<div class="announcement">
    <span class="circle">${icon('megaphone')}</span>
    <small>${tr('From your admin ·', 'Del administrador ·')} ${message.persistent ? tr('Every sign-in', 'Cada inicio de sesión') : when(message.created)}</small>
    <h3>${content(message.title)}</h3>
    <p class="note">${content(message.body)}</p>${translationStatus()}
    <button class="primary wide" data-action="acknowledge" data-id="${message.id}">${tr('Got it', 'Entendido')}</button></div>`,
  );
}
function onAnnouncementClosed(message) {
  // Closing without acknowledging leaves it for the next sign-in, but let
  // other messages through during this one.
  dialog.addEventListener(
    'close',
    async () => {
      if (dialog.open || ui.data?.announcement?.id !== message.id) return;
      try {
        await api('acknowledge', { id: message.id, dismissOnly: true });
        await refresh();
      } catch {
        routinePrompt(ui.data?.active);
      }
    },
    { once: true },
  );
}
function draw() {
  clearInterval(timer);
  languageFor(ui.data.user ? ui.data.user.admin : adminPath);
  if (!ui.data.user) return login();
  document.body.className = 'signed';
  document.body.style.removeProperty('--login-height');
  nav();
  main.innerHTML =
    ui.tab === 'house' ? household() : ui.data.user.admin ? admin() : ui.tab === 'schedule' ? schedule() : shift();
  if (spanish()) {
    main.insertAdjacentHTML('beforeend', translationStatus());
    translateDisplayed(main);
  }
  if (ui.tab === 'report') loadReport();
  if (ui.tab === 'shift') signInPrompts();
  tick();
  timer = setInterval(tick, 1000);
}
async function refresh(quiet = false, resume = false) {
  const id = ++revision;
  const params = new URLSearchParams();
  if (ui.month && ui.tab !== 'dashboard') params.set('month', ui.month);
  if (resume) params.set('resume', '1');
  const data = await api('state' + (params.size ? '?' + params : ''));
  if (id !== revision) return;
  if (ui.data?.user && ui.data.user.id !== data.user?.id) return location.reload();
  if (ui.data?.day !== data.day) choice = '';
  if (quiet && (busy || dialog.open || document.activeElement?.matches('input,textarea,select'))) return;
  if (
    quiet &&
    !(ui.tab === 'dashboard' && data.time !== ui.data.time) &&
    JSON.stringify({ ...data, now: 0, time: 0 }) === JSON.stringify({ ...ui.data, now: 0, time: 0 })
  ) {
    ui.data.now = data.now;
    ui.data.time = data.time;
    if (ui.tab === 'calendar') refreshShiftLabels();
    return;
  }
  ui.data = data;
  ui.day ||= data.day;
  ui.month ||= data.day?.slice(0, 7);
  if (ui.tab === 'dashboard') {
    ui.month = data.day?.slice(0, 7);
    ui.day = data.day;
  }
  const pay = location.hash.match(/^#pay=(20\d\d-\d\d-\d\d)$/)?.[1];
  if (data.user?.admin && pay && Number.isFinite(Date.parse(pay))) {
    reportWeek(pay);
    history.replaceState(null, '', location.pathname);
  }
  draw();
  if (!quiet && !data.user?.admin) syncPushLanguage();
  if (data.user?.admin && (location.hash === '#alerts' || /^#notice=\d+$/.test(location.hash))) {
    const id = Number(location.hash.split('=')[1]);
    history.replaceState(null, '', location.pathname);
    if (id) await ui.actions.notice({ id });
    else await ui.actions.notifications();
  }
}
ui.redraw = draw;
ui.refresh = refresh;
ui.save = async (path, b, message) => {
  const result = await api(path, b);
  dialog.close();
  await refresh();
  if (message) toast(message);
  return result;
};

Object.assign(ui.actions, {
  close: () => dialog.close(),
  language({ value }) {
    if (ui.data?.user?.admin || value === document.documentElement.lang.split('-')[0]) return;
    const values = [...main.querySelectorAll('input[name]')].map((input) => [input.name, input.value]);
    selectLanguage(value);
    if (!spanish()) clearTranslations();
    draw();
    for (const [name, text] of values) {
      const input = main.querySelector(`input[name="${name}"]`);
      if (!input) continue;
      input.value = text;
      if (text) input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (dialog.open && $('.announcement')) showAnnouncement(ui.data.announcement);
    else if (dialog.open && $('.reminder'))
      showReminders(
        ui.data.active.tasks.filter((t) => t.scheduled && !t.done && !t.covered),
        ui.data.active.day,
      );
    (dialog.open ? dialog : header)
      .querySelector(`[data-action="language"][data-value="${value}"]`)
      ?.focus({ preventScroll: true });
  },
  async acknowledge({ id }) {
    await api('acknowledge', { id: Number(id) });
    ui.data.announcement = null;
    dialog.close();
    await refresh();
  },
  back() {
    last = '';
    first = false;
    login();
  },
  async logout() {
    await api('logout', {});
    clearTranslations();
    location.replace(ui.data.user.admin ? './admin.html' : './');
  },
  more() {
    modal(
      'Admin menu',
      `<div class="admin-menu">${adminTabs
        .slice(2)
        .map(
          ([value, title, symbol]) =>
            `<button class="dash-line" data-action="tab" data-value="${value}">${icon(symbol)}<span class="dash-main">${title}</span>${icon(ui.tab === value ? 'check' : 'chevron-right')}</button>`,
        )
        .join('')}</div>`,
    );
  },
  async tab({ value }) {
    if (dialog.open) dialog.close();
    ui.tab = value;
    if (value === 'dashboard') await refresh();
    else draw();
    window.scrollTo(0, 0);
  },
  choose({ value }) {
    choice = value;
    draw();
  },
  async start() {
    const result = await punch('in', { kind: choice });
    if (!result) return;
    const { receipt } = result;
    await refresh();
    toast(
      receipt ? tr('Clocked in · ', 'Entrada registrada · ') + receipt : tr('Clocked in', 'Entrada registrada'),
    );
  },
  check({ id }) {
    const s = ui.data.active;
    const t = s.tasks.find((t) => t.id === Number(id));
    return ui.save('task', { shift: s.id, id: t.id, done: !t.done });
  },
  feedback({ value }) {
    modal(
      tr('Message the admin', 'Mensaje al administrador'),
      `<form data-form="feedback">
      <label>${tr('Type', 'Tipo')}<select name="category">
        <option value="normal">${tr('Feedback', 'Comentario')}</option><option value="urgent">${tr('Urgent feedback', 'Mensaje urgente')}</option>
        <option value="supply" ${value === 'supply' ? 'selected' : ''}>${tr('Supply request', 'Solicitud de suministros')}</option></select></label>
      <label>${tr('Message', 'Mensaje')}<textarea name="message" maxlength="2000" rows="4" required></textarea></label>
      <small>${tr('Every message alerts the admin. Urgent messages and supply requests also trigger an email if unopened after 15 minutes.', 'Cada mensaje avisa al administrador. Si no abre un mensaje urgente o una solicitud de suministros en 15 minutos, también recibirá un correo.')}</small>
      ${footer(tr('Send to admin', 'Enviar'))}</form>`,
    );
  },
  finish() {
    const count = ui.data.active.tasks.filter((t) => requiredTask(t) && !t.done && !t.covered).length;
    modal(
      tr('Clock out?', '¿Registrar salida?'),
      `<form data-form="finish"><p>${count ? tr(count + ' unfinished task' + (count === 1 ? '' : 's') + ' will stay unchecked. ', count === 1 ? 'Quedará 1 tarea sin marcar. ' : `Quedarán ${count} tareas sin marcar. `) : ''}${tr('Your checklist will be saved. You’ll stay signed in unless you sign out.', 'Se guardará tu lista de tareas. Tu sesión seguirá abierta hasta que la cierres.')}</p>
      <label>${tr('Handoff for the next caregiver', 'Nota para el siguiente turno')}<textarea maxlength="1500" name="handoff" rows="3" placeholder="${tr('What should the next caregiver know?', '¿Qué debe saber la siguiente persona?')}"></textarea></label>
      <small>${tr('Optional. Shared with the next caregiver and the admin, along with unfinished tasks.', 'Opcional. Se comparte con la persona del siguiente turno y el administrador, junto con las tareas sin marcar.')}</small>
      <label class="row"><input type="checkbox" name="important">${tr('Highlight as important', 'Marcar como importante')}</label>
      <label>${tr('Private note to admin', 'Nota privada para el administrador')}<textarea maxlength="3000" name="notes" rows="2" placeholder="${tr('Optional · Only the admin sees this', 'Opcional · Solo la verá el administrador')}"></textarea></label>
      <label class="row"><input type="checkbox" name="urgent">${tr('Mark private note as urgent', 'Marcar nota privada como urgente')}</label>${clockControls('out')}</form>`,
    );
  },
  stock({ value }) {
    const record = ui.data.stock.find((r) => r.item === value);
    modal(
      label(value),
      `<form data-form="stock"><input type="hidden" name="item" value="${value}">
      <label>${tr('Stock level', 'Cantidad disponible')}<select name="level" required><option value="">${tr('Choose a level', 'Elige una opción')}</option>
      ${['Stocked', 'Low', 'Out'].map((l) => `<option value="${l}" ${record?.level === l ? 'selected' : ''}>${label(l)}</option>`).join('')}</select></label>
      <label>${tr('Quantity or notes (optional)', 'Cantidad o notas (opcional)')}<input maxlength="140" name="note" placeholder="${tr('e.g. 2 packs left', 'Por ejemplo, quedan 2 paquetes')}" value="${esc(record?.note)}"></label>
      ${ui.data.user.admin ? '' : `<small>${tr('Marking a supply Low or Out alerts the admin.', 'Si eliges «Queda poco» o «Agotado», se avisará al administrador.')}</small>`}
      ${value === 'Groceries' ? '' : `<small>${tr('Low or Out also puts this item on the shopping list.', 'Si eliges «Queda poco» o «Agotado», se agrega a la lista de compras.')}</small>`}
      ${spanish() && record?.note ? `<p class="note">${content(record.note)}</p>` : ''}${record ? `<p>${tr('Last updated by', 'Último cambio por')} ${esc(record.name)} ${when(record.updated)}</p>` : ''}${footer(tr('Update stock', 'Guardar cambios'))}</form>`,
    );
  },
  async notifications() {
    Object.assign(ui.data, await api('inbox'));
    updateBell();
    const reg = await registration;
    const sub = await reg?.pushManager?.getSubscription().catch(() => null);
    const supported = reg?.pushManager && 'Notification' in window;
    const enabled =
      supported && Notification.permission === 'granted' && sub && ui.data.devices.includes(sub.endpoint);
    const alerts = ui.data.messages;
    modal(
      tr('Notifications', 'Notificaciones'),
      `<p>${ui.data.user.admin ? 'Get alerts for messages, shift notes, missed check-ins, location issues and supplies. Only urgent messages, supply requests and location alerts also trigger email after 15 minutes unread.' : reminderText()} ${tr('Enable only on a personal device. Alerts stay on after sign-out.', 'Activa los avisos solo en tu dispositivo personal. Seguirán activos al cerrar sesión.')}</p>
      ${
        ui.data.user.admin && supported
          ? enabled
            ? `<div class="push-test"><strong>${icon('circle-check')} Notifications on for this device</strong>
        <button class="wide primary" data-action="testPush">${icon('bell-ring')} Send test notification</button>
        <small role="status" id="test-result"></small></div>`
            : `<p><strong>Notifications are off on this device.</strong>${Notification.permission === 'denied' ? ' Allow notifications in your device settings, then reopen Caretaker.' : ''}</p>`
          : ''
      }
      ${
        supported
          ? `<button class="wide secondary" data-action="push" data-value="${enabled ? 'off' : 'on'}">${icon(enabled ? 'bell-off' : 'bell-ring')}${enabled ? tr('Turn off on this device', 'Desactivar en este dispositivo') : tr('Enable notifications', 'Activar notificaciones')}</button>`
          : `<p>${tr('On iPhone or iPad, add Caretaker to your Home Screen and open it there. Other devices need a browser that supports web push.', 'En iPhone o iPad, agrega Caretaker a la pantalla de inicio y ábrelo desde allí. En otros dispositivos, usa un navegador compatible con notificaciones.')}</p>`
      }
      <h3>${tr('Recent updates', 'Avisos recientes')}</h3><div id="inbox">${inboxRows(alerts)}</div>`,
    );
    if (!ui.data.user.admin) {
      await api('seen', {});
      alerts.forEach((a) => (a.seen = 1));
      updateBell();
    }
  },
  async testPush() {
    const sub = await (await registration)?.pushManager?.getSubscription();
    if (!sub) throw new Error('Enable notifications on this device first.');
    const { accepted } = await api('test-push', { endpoint: sub.endpoint });
    const result = $('#test-result');
    if (result)
      result.textContent =
        accepted === false
          ? 'The push service could not accept this test. Turn notifications off and back on here, then try again.'
          : 'Test sent. If nothing appears, check your device settings and Focus mode, then turn alerts off and back on here.';
  },
  async notice({ id }) {
    let item;
    try {
      item = await api('seen', { id: Number(id) });
    } catch (error) {
      if (error.status !== 404) throw error;
      await refresh();
      modal(
        'Notification unavailable',
        `<p>This notification is no longer in your inbox.</p>
        <button class="secondary wide" data-action="notifications">All notifications</button>`,
      );
      return;
    }
    const record = ui.data.messages.find((a) => a.id === item.id);
    if (record) record.seen = 1;
    updateBell();
    modal(
      'Notification',
      `<p class="note">${esc(item.body)}</p><small>${when(item.created)} · Opened</small>
       <button class="secondary wide" data-action="notifications">${icon('arrow-left')} All notifications</button>
       <button class="text remove-alert" data-action="deleteNotice" data-id="${item.id}" data-from="notice">${icon('trash')} Delete notification</button>`,
    );
  },
  deleteNotice({ id, from }) {
    modal(
      'Delete notification?',
      `<p>This removes the notification from your inbox on all devices and cancels any email still waiting in the queue.</p>
      <div class="row actions"><button class="secondary" data-action="${from === 'notice' ? 'notice' : 'notifications'}" data-id="${id}">Cancel</button>
      <button class="danger" data-action="confirmDeleteNotice" data-id="${id}">${icon('trash')} Delete</button></div>`,
    );
  },
  async confirmDeleteNotice({ id }) {
    try {
      await api('delete-notification', { id: Number(id) });
    } catch (error) {
      if (error.status !== 404) throw error;
    }
    // Dismiss any matching system notification still visible on this device.
    const reg = await registration;
    if (reg?.getNotifications) {
      const alerts = await reg.getNotifications().catch(() => []);
      for (const alert of alerts) if (alert.data?.notice === Number(id)) alert.close();
    }
    await refresh();
    await ui.actions.notifications();
  },
  async push({ value }) {
    const on = value === 'on';
    if (on) {
      const permission = await notificationChoice(ui.data.user.admin);
      if (permission === null) return;
      if (permission !== 'granted')
        throw new Error(
          tr(
            'To enable notifications later, allow them in your browser or device settings.',
            'Para activar las notificaciones más tarde, permítelas en los ajustes del navegador o del dispositivo.',
          ),
        );
    }
    const reg = await navigator.serviceWorker.ready;
    const current = await reg.pushManager.getSubscription();
    if (on) {
      const sub =
        current ||
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: ui.data.pushKey }));
      await ui.save('subscribe', sub.toJSON(), tr('Notifications enabled', 'Notificaciones activadas'));
    } else if (current) {
      await api('subscribe', { endpoint: current.endpoint, disable: true });
      await current.unsubscribe();
      dialog.close();
      await refresh();
      toast(tr('Notifications turned off', 'Notificaciones desactivadas'));
    }
  },
});
async function handle(button, action) {
  if (busy) return;
  busy = true;
  revision++;
  const error = dialog.open ? $('dialog .error') : $('main .error');
  if (error) error.textContent = '';
  if (button) button.disabled = true;
  try {
    await action();
  } catch (err) {
    const message = label(
      err.message === 'Failed to fetch' || err.message === 'Load failed'
        ? 'Connection lost. Reconnect and refresh to check what was saved.'
        : err.message,
    );
    if (error?.isConnected && (dialog.open || !dialog.contains(error))) error.textContent = message;
    else toast(message);
  } finally {
    busy = false;
    if (button) button.disabled = false;
  }
}
document.addEventListener('click', (e) => {
  const target = e.target.closest('[data-action]');
  if (target) handle(target, () => ui.actions[target.dataset.action](target.dataset));
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  handle(e.submitter, () => ui.forms[form.dataset.form](data));
});
function inboxRows(alerts) {
  return (
    alerts
      .map((a) => {
        if (!ui.data.user.admin)
          return `<div class="alert">${spanish() ? inboxText(a.body) : esc(a.body)}<small>${when(a.created)}</small></div>`;
        const title =
          {
            normal: 'Caregiver message',
            shift_note: 'Shift note',
            urgent: 'Urgent feedback',
            missed: 'Missed check-in',
            supply: 'Supply request',
            location_outside: 'Outside home radius',
            location_missing: 'Location missing',
          }[a.kind] || 'Feedback';
        const status = a.sent
          ? 'Email sent'
          : a.seen
            ? 'Opened'
            : ['normal', 'missed', 'shift_note'].includes(a.kind)
              ? 'Unread'
              : a.canceled
                ? 'Email canceled'
                : !a.mail
                  ? 'Unread'
                  : a.attempts
                    ? 'Email pending'
                    : 'Email at ' + time(a.created + 900000);
        return `<div class="row admin-alert">
              <button class="alert between" data-action="notice" data-id="${a.id}"><span>${!a.seen ? '● ' : ''}${title}<small>${when(a.created)} · ${status}</small></span>${icon('chevron-right')}</button>
              <button class="bare round remove-alert" data-action="deleteNotice" data-id="${a.id}" aria-label="Delete ${title} notification" title="Delete notification">${icon('trash')}</button>
            </div>`;
      })
      .join('') || empty(tr('You’re all caught up.', 'No hay novedades.'))
  );
}
function updateBell() {
  if (ui.tab === 'dashboard') refreshAttention();
  $('[data-action="notifications"]')?.classList.toggle(
    'unread',
    ui.data.messages.some((m) => !m.seen),
  );
}
let inboxRevision = 0;
async function refreshInbox() {
  const snapshot = ui.data;
  const id = revision;
  const request = ++inboxRevision;
  const result = await api('inbox');
  if (request !== inboxRevision || id !== revision || busy || snapshot !== ui.data) return;
  const changed = JSON.stringify(result.messages) !== JSON.stringify(snapshot.messages);
  Object.assign(ui.data, result);
  updateBell();
  const list = $('dialog[open] #inbox');
  if (list && changed) list.innerHTML = inboxRows(result.messages);
}
let hiddenAt;
function poll() {
  if (document.hidden) {
    hiddenAt ??= Date.now();
    return;
  }
  if (!ui.data?.user || $('.summary') || busy) return;
  const editing =
    dialog.open ||
    ui.tab === 'lists' ||
    ui.tab === 'report' ||
    $('input[name="title"]')?.value ||
    document.activeElement?.matches('input,textarea,select');
  if (editing && !ui.data.user.admin) return;
  const returning = hiddenAt && Date.now() - hiddenAt >= 30 * 60000;
  hiddenAt = undefined;
  (editing ? refreshInbox() : refresh(true, returning)).catch(() =>
    toast(tr('Couldn’t refresh. Check your connection.', 'No se pudo actualizar. Revisa tu conexión.')),
  );
}
setInterval(poll, 30000);
document.addEventListener('visibilitychange', poll);
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.inbox && ui.data?.user?.admin && !busy) {
    refreshInbox().catch(() => {}); // The next poll retries if offline.
    return;
  }
  if (!Number.isSafeInteger(e.data?.notice)) return;
  if (ui.data?.user?.admin) handle(null, () => ui.actions.notice({ id: e.data.notice }));
  else location.assign('./admin.html#notice=' + e.data.notice);
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
refresh(false, true).catch(() => {
  main.innerHTML = `<section class="card"><h2>${tr('Can’t reach Caretaker', 'No se pudo conectar con Caretaker')}</h2><p>${tr('Check your connection and try again.', 'Revisa tu conexión y vuelve a intentarlo.')}</p><a href="" class="primary">${tr('Reload', 'Volver a cargar')}</a></section>`;
});
