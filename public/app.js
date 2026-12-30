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
  recentCare,
  empty,
} from './common.js';
import { admin, loadReport, refreshShiftLabels } from './admin.js';
import { groceries } from './groceries.js';

const main = $('main');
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
const registration =
  'serviceWorker' in navigator ? navigator.serviceWorker.register('./sw.js').catch(() => null) : null;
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
    `<a class="admin-link" href="${adminPath ? './' : './admin.html'}">${icon(adminPath ? 'arrow-left' : 'shield-check')}${adminPath ? 'Caregiver sign in' : setup ? 'Set up admin' : 'Admin sign in'}</a>`;
  const title = adminPath
    ? setup
      ? 'Set up admin'
      : 'Admin sign in'
    : last
      ? first
        ? 'Create your PIN'
        : 'Enter your PIN'
      : 'Caregiver check-in';
  document.title = title + ' · Caretaker';
  const intro = adminPath
    ? setup
      ? 'Create your administrator account, then invite your caregivers.'
      : 'Manage schedules, checklists and the care team.'
    : last
      ? first
        ? 'Choose a four-digit PIN to use on future visits.'
        : 'Sign in with your four-digit PIN for the number ending in ' + last + '.'
      : 'Enter the last 4 digits of your phone number.';
  main.innerHTML = `<div class="entry">
    <div class="picture" role="img" aria-label="A calico and a fluffy dark tabby sitting together at Elsie’s garden door"></div>
    <section class="login-box">
      ${dateLine()}<h1>${title}</h1><p class="intro">${esc(intro)}</p>
      <form data-form="login">
        ${
          adminPath
            ? `<label>Email address<input name="email" type="email" autocomplete="username" required></label>
          <label>Password<input type="password" name="password" autocomplete="${setup ? 'new' : 'current'}-password" required ${setup ? 'minlength="12" placeholder="At least 12 characters"' : ''}></label>
          ${setup && keyRequired ? '<label>Server setup key<input type="password" name="setupKey" required></label>' : ''}`
            : last
              ? `${first && !code ? '<label>Setup code<input name="code" placeholder="8 digits from your admin" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" required></label>' : ''}
          ${first ? '<strong>New PIN</strong>' : ''}${digits('pin', first ? 'New PIN' : 'PIN', true)}
          ${first ? '<strong>Confirm PIN</strong>' + digits('confirm', 'Confirm PIN', true) : ''}`
              : digits('last', 'Last 4 phone digits')
        }
        <div class="error" role="alert"></div>
        <button class="primary wide">${setupAdmin ? 'Create admin account' : adminPath ? 'Sign in' : last ? (first ? 'Save PIN and sign in' : 'Sign in') : 'Continue'}${icon('arrow-right')}</button>
      </form>
      ${
        adminPath
          ? ''
          : last
            ? `<button class="text" data-action="back">${icon('arrow-left')} Use a different number</button>`
            : `<div class="help">${icon('lock-keyhole')}<span><b>First time?</b> ${code ? 'Your invitation is ready. Create your PIN next.' : 'You’ll set up a PIN with your invitation.'}</span></div>`
      }
    </section></div>`;
  if (last) main.querySelector('input')?.focus({ preventScroll: true });
  fitLogin();
}
document.addEventListener('input', (e) => {
  if (!e.target.matches('.digits input')) return;
  const input = e.target;
  input.value = input.value.replace(/\D/g, '');
  input.parentElement.querySelectorAll('.digit').forEach((box, i) => {
    box.textContent = input.value[i] ? (input.dataset.secret === 'true' ? '•' : input.value[i]) : '';
    box.classList.toggle('current', i === Math.min(input.value.length, 3));
  });
  if (input.name === 'pin' && first && input.value.length === 4) $('[name="confirm"]').focus();
});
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
      if (first && b.pin !== b.confirm) throw new Error('The PINs don’t match. Please try again.');
      await api('login', { last, pin: b.pin, code: b.code || code });
    }
    last = code = '';
    await refresh();
  },
  async stock(b) {
    await ui.save('stock', b, 'Supply updated');
  },
  async feedback(b) {
    await ui.save('feedback', b, b.category === 'normal' ? 'Feedback saved' : 'Admin alert queued');
  },
  async finish(b) {
    const result = await punch('out', { shift: ui.data.active.id, notes: b.notes.trim(), urgent: !!b.urgent });
    if (!result) return;
    dialog.close();
    await api('logout', {});
    clearInterval(timer);
    ui.data = null;
    header.innerHTML = brand;
    main.innerHTML = `<section class="card summary"><div class="circle">${icon('check')}</div><h1>Shift complete</h1>
      <p>${cap(result.kind)} shift · ${time(result.entered)} – ${time(result.exited)}</p>
      ${result.receipt ? `<p>${result.receipt}</p>` : ''}<h2>${duration(result.exited - result.entered)}</h2><a href="./" class="primary">Done</a></section>`;
    setTimeout(() => location.replace('./'), 30000);
  },
});

function nav() {
  const d = ui.data;
  const tabs = d.user.admin
    ? [
        ['calendar', 'Calendar'],
        ['announcements', 'Announcements'],
        ['team', 'Caregivers'],
        ['lists', 'Checklists'],
        ['house', 'Household'],
        ['report', 'Hours & pay'],
      ]
    : [
        ['shift', 'My shift'],
        ['schedule', 'Schedule'],
        ['house', 'Household'],
      ];
  if (!tabs.some((t) => t[0] === ui.tab)) ui.tab = tabs[0][0];
  document.title = tabs.find((t) => t[0] === ui.tab)[1] + ' · Caretaker';
  header.innerHTML =
    brand +
    `<nav>${tabs.map(([id, title]) => `<button class="${ui.tab === id ? 'selected' : ''}" data-action="tab" data-value="${id}" ${ui.tab === id ? 'aria-current="page"' : ''}>${title}</button>`).join('')}</nav>
    <div class="row account"><button data-action="notifications" class="round secondary ${d.messages.some((m) => !m.seen) ? 'unread' : ''}" aria-label="Notifications">${icon('bell')}</button>
    <button class="secondary" data-action="logout" aria-label="Sign out">${icon('log-out')}<span>Sign out</span></button></div>`;
}

function overview() {
  const d = ui.data;
  return `<section class="card overview"><div class="between row"><h2>Household</h2>${ui.tab !== 'house' ? `<button class="text" data-action="tab" data-value="house">View all ${icon('arrow-up-right')}</button>` : ''}</div>
    ${recentCare()}
    <div class="last-sheets row">${icon('bed-double')}<span>Sheets changed</span>
    <b>${d.latest.sheets ? when(d.latest.sheets.done) : 'No record'}</b></div>
    <h3>Supply levels</h3>
    ${d.supplies
      .map((item) => {
        const record = d.stock.find((r) => r.item === item);
        return `<button class="stock-row" data-action="stock" data-value="${item}"><span>${item}
        ${record ? `<small>${when(record.updated)} · ${esc(record.name)}</small>` : ''}
        ${record?.note ? `<small class="note">${esc(record.note)}</small>` : ''}</span>
        <span class="tag ${record?.level || ''}">${record?.level || 'Update'}</span>${icon('chevron-right')}</button>`;
      })
      .join('')}
    ${d.user.admin ? '' : '<button class="secondary wide" data-action="feedback" data-value="supply">Request supplies</button>'}</section>`;
}
function household() {
  return `<div class="page-title">${dateLine()}<h1>Household</h1></div><div class="columns equal">${overview()}${groceries()}</div>`;
}

function plans(list) {
  return (
    list
      .map(
        (
          p,
        ) => `<div class="plan-row"><div><strong>${shortDay(p.day)}</strong><small>${range(p)}${p.series ? ' · Weekly' : ''}</small></div>
    ${shiftTag(p.kind)}${p.entered ? `<small>${p.exited ? 'Complete' : 'In progress'}</small>` : ''}</div>`,
      )
      .join('') || empty('No shifts scheduled.')
  );
}
function schedule() {
  return `<div class="page-title">${dateLine()}<h1>My schedule</h1></div><div class="columns equal">
    <section class="card"><h2>Upcoming shifts</h2>${plans(ui.data.schedule.filter((p) => !p.exited))}</section>
    <section class="card"><h2>Recent shifts</h2>${
      ui.data.history
        .map(
          (s) => `<div class="plan-row"><div><strong>${shortDay(s.day)}</strong>
        <small>${time(s.entered)} – ${time(s.exited)}</small></div>${shiftTag(s.kind)}<b>${duration(s.exited - s.entered)}</b></div>`,
        )
        .join('') || empty('No shifts completed yet.')
    }</section></div>`;
}
function clockControls(phase) {
  const button = phase === 'in' ? 'type="button" data-action="start"' : 'type="submit"';
  const label = phase === 'in' ? 'Clock in' : ui.data.user.locationEnabled ? 'Continue' : 'Clock out';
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
  if (!position) return { ...result, receipt: 'Location not shared' };
  progress.textContent = `Clocked ${phase}. Checking location…`;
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
  return { ...result, receipt: saved ? 'Location saved' : 'Location unavailable' };
}

function ready() {
  const d = ui.data,
    due = d.schedule.filter((p) => p.day === d.day && !p.entered);
  const next = due.find((p) => d.time < p.end) || due[0];
  if (!choice) choice = next?.kind || (d.time < '14:30' ? 'morning' : 'evening');
  return `<div class="card ready"><div class="banner"></div><div class="inset">
    <h2>Choose your shift</h2><div class="split shifts">
      ${Object.entries(d.windows)
        .map(([key, window]) => {
          const booked = due.find((p) => p.kind === key);
          return `<button type="button" data-action="choose" data-value="${key}" aria-pressed="${choice === key}">
          <span class="row">${kindIcon(key)}${cap(key)}</span><small>${range(booked || window)}</small>
          ${booked ? '<small>Scheduled</small>' : ''}</button>`;
        })
        .join('')}</div>
    ${clockControls('in')}
    </div></div><div class="card"><h2>Next shifts</h2>${plans(d.schedule.filter((p) => !p.entered).slice(0, 3))}</div>`;
}

let shownShift;
function routinePrompt(s) {
  if (!s || s.day !== ui.data.day || s.routine_seen || shownShift === s.id || dialog.open) return;
  const due = s.tasks.filter((t) => t.scheduled && !t.done && !t.covered);
  if (!due.length) return;
  shownShift = s.id;
  modal(
    'Today’s care reminders',
    `<p>${dayLabel(s.day)}</p>
    ${due
      .map(
        (
          t,
        ) => `<div class="reminder row"><span class="circle">${icon(t.activity === 'bath' ? 'bath' : 'bed-double')}</span>
      <strong>${esc(t.title)}</strong></div>`,
      )
      .join('')}
    <p>Check off each task after you finish it. Everyone will see when it was done.</p>
    <button class="primary wide" data-action="close">View checklist ${icon('arrow-right')}</button>`,
  );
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
    return !t.done && log && ['bath', 'litter'].includes(t.activity)
      ? `<small class="last-by">Last done by ${esc(log.name)} · ${when(log.done)}</small>`
      : '';
  };
  const task = (t) =>
    t.covered
      ? `<div class="task done"><span class="box">${icon('check')}</span><span>${esc(t.title)}<small>Logged by ${esc(t.covered.name)}</small></span><small>${time(t.covered.done)}</small></div>`
      : `<button class="task ${t.done ? 'done' : ''}" role="checkbox" aria-checked="${!!t.done}" data-action="check" data-id="${t.id}">
    <span class="box">${t.done ? icon('check') : ''}</span><span>${esc(t.title)}${previous(t)}</span>
    <small>${t.done ? time(t.done) : t.scheduled ? 'Due today' : ''}</small></button>`;
  return `<section class="card work"><div class="row between"><div><div class="row">${kindIcon(s.kind)}<h2>${cap(s.kind)} shift</h2></div>
    <small>Clocked in at ${time(s.entered)}</small></div><strong id="elapsed"></strong></div>
    <div class="row between"><h3>Checklist</h3><span>${done} of ${tasks.length}</span></div>
    <progress value="${done}" max="${tasks.length}"></progress>
    ${tasks.map(task).join('')}
    ${s.tasks.some((t) => !requiredTask(t)) ? '<h3>As needed</h3><p>Check these off to share your name and the time with the household.</p>' : ''}
    ${s.tasks
      .filter((t) => !requiredTask(t))
      .map(task)
      .join('')}
    <button class="primary wide" data-action="finish">${icon('log-out')} Clock out</button></section>`;
}
function shift() {
  const d = ui.data;
  return `<div class="page-title row between"><div>${dateLine()}<h1>Hello, ${esc(d.user.name.split(' ')[0])}</h1></div>
      <button class="secondary" data-action="feedback">${icon('clipboard-list')} Send feedback</button></div>
    <div class="columns"><div class="stack">${d.active ? active(d.active) : ready()}</div>${overview()}</div>`;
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
  modal(
    'Announcement',
    `<div class="announcement">
    <span class="circle">${icon('megaphone')}</span>
    <small>From your admin · ${message.persistent ? 'Every sign-in' : when(message.created)}</small>
    <h3>${esc(message.title)}</h3>
    <p class="note">${esc(message.body)}</p>
    <button class="primary wide" data-action="acknowledge" data-id="${message.id}">Got it</button></div>`,
  );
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
  if (!ui.data.user) return login();
  document.body.className = 'signed';
  document.body.style.removeProperty('--login-height');
  nav();
  main.innerHTML =
    ui.tab === 'house' ? household() : ui.data.user.admin ? admin() : ui.tab === 'schedule' ? schedule() : shift();
  if (ui.tab === 'report') loadReport();
  if (ui.tab === 'shift') signInPrompts();
  tick();
  timer = setInterval(tick, 1000);
}
async function refresh(quiet = false) {
  const id = ++revision;
  const data = await api('state' + (ui.month ? '?month=' + ui.month : ''));
  if (id !== revision) return;
  if (ui.data?.user && ui.data.user.id !== data.user?.id) return location.reload();
  if (ui.data?.day !== data.day) choice = '';
  if (quiet && (busy || dialog.open || document.activeElement?.matches('input,textarea,select'))) return;
  if (quiet && JSON.stringify({ ...data, now: 0, time: 0 }) === JSON.stringify({ ...ui.data, now: 0, time: 0 })) {
    ui.data.now = data.now;
    ui.data.time = data.time;
    if (ui.tab === 'calendar') refreshShiftLabels();
    return;
  }
  ui.data = data;
  ui.day ||= data.day;
  ui.month ||= data.day?.slice(0, 7);
  draw();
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
    location.replace(ui.data.user.admin ? './admin.html' : './');
  },
  tab({ value }) {
    ui.tab = value;
    draw();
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
    toast(receipt ? 'Clocked in · ' + receipt : 'Clocked in');
  },
  check({ id }) {
    const s = ui.data.active;
    const t = s.tasks.find((t) => t.id === Number(id));
    return ui.save('task', { shift: s.id, id: t.id, done: !t.done });
  },
  feedback({ value }) {
    modal(
      'Message the admin',
      `<form data-form="feedback">
      <label>Type<select name="category">
        <option value="normal">Feedback</option><option value="urgent">Urgent feedback</option>
        <option value="supply" ${value === 'supply' ? 'selected' : ''}>Supply request</option></select></label>
      <label>Message<textarea name="message" maxlength="2000" rows="4" required></textarea></label>
      <small>Urgent feedback and supply requests alert the admin now. If unopened after 15 minutes, we’ll also send an email.</small>
      ${footer('Send to admin')}</form>`,
    );
  },
  finish() {
    const count = ui.data.active.tasks.filter((t) => requiredTask(t) && !t.done && !t.covered).length;
    modal(
      'Clock out?',
      `<form data-form="finish"><p>${count ? count + ' unfinished task' + (count === 1 ? '' : 's') + ' will stay unchecked. ' : ''}Your checklist will be saved and you’ll be signed out.</p>
      <label>Shift notes (optional)<textarea maxlength="3000" name="notes" rows="4" placeholder="Anything your admin should know?"></textarea></label>
      <label class="row"><input type="checkbox" name="urgent">Urgent feedback · Alert the admin</label>${clockControls('out')}</form>`,
    );
  },
  stock({ value }) {
    const record = ui.data.stock.find((r) => r.item === value);
    modal(
      value,
      `<form data-form="stock"><input type="hidden" name="item" value="${value}">
      <label>Stock level<select name="level" required><option value="">Choose a level</option>
      ${['Stocked', 'Low', 'Out'].map((l) => `<option ${record?.level === l ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Quantity or notes (optional)<input maxlength="140" name="note" placeholder="e.g. 2 packs left" value="${esc(record?.note)}"></label>
      ${ui.data.user.admin ? '' : '<small>Marking a supply Low or Out alerts the admin.</small>'}
      ${record ? `<p>Last updated by ${esc(record.name)} ${when(record.updated)}</p>` : ''}${footer('Update stock')}</form>`,
    );
  },
  async notifications() {
    const reg = await registration;
    const sub = await reg?.pushManager?.getSubscription();
    const enabled = sub && ui.data.devices.includes(sub.endpoint);
    const supported = reg?.pushManager && 'Notification' in window;
    const alerts = ui.data.messages;
    modal(
      'Notifications',
      `<p>${ui.data.user.admin ? 'Open each alert to review it. Missed check-ins, location alerts, urgent feedback and supply requests trigger an email if unopened after 15 minutes.' : 'Get schedule changes and reminders 15 minutes before your shift, at the end, and 15 minutes later if you’re still clocked in.'} Enable only on a personal device. Alerts stay on after sign-out.</p>
      ${
        supported
          ? `<button class="wide secondary" data-action="push" data-value="${enabled ? 'off' : 'on'}">${icon(enabled ? 'bell-off' : 'bell-ring')}${enabled ? 'Turn off on this device' : 'Enable notifications'}</button>`
          : '<p>On iPhone or iPad, add Caretaker to your Home Screen and open it there. Other devices need a browser that supports web push.</p>'
      }
      <h3>Recent updates</h3>${
        alerts
          .map((a) => {
            if (!ui.data.user.admin)
              return `<div class="alert">${esc(a.body)}<small>${when(a.created)}</small></div>`;
            const title =
              {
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
          .join('') || empty('You’re all caught up.')
      }`,
    );
    if (!ui.data.user.admin) {
      await api('seen', {});
      alerts.forEach((a) => (a.seen = 1));
      $('.unread')?.classList.remove('unread');
    }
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
    if (ui.data.messages.every((a) => a.seen)) $('.unread')?.classList.remove('unread');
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
        throw new Error('To enable notifications later, allow them in your browser or device settings.');
    }
    const reg = await navigator.serviceWorker.ready;
    const current = await reg.pushManager.getSubscription();
    if (on) {
      const sub =
        current ||
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: ui.data.pushKey }));
      await ui.save('subscribe', sub.toJSON(), 'Notifications enabled');
    } else if (current) {
      await api('subscribe', { endpoint: current.endpoint, disable: true });
      await current.unsubscribe();
      dialog.close();
      await refresh();
      toast('Notifications turned off');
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
    const message =
      err.message === 'Failed to fetch'
        ? 'Connection lost. Reconnect and refresh to check what was saved.'
        : err.message;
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
function poll() {
  if (
    document.hidden ||
    !ui.data?.user ||
    busy ||
    dialog.open ||
    ui.tab === 'lists' ||
    ui.tab === 'report' ||
    $('input[name="title"]')?.value
  )
    return;
  refresh(true).catch(() => toast('Couldn’t refresh. Check your connection.'));
}
setInterval(poll, 30000);
document.addEventListener('visibilitychange', poll);
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (!Number.isSafeInteger(e.data?.notice)) return;
  if (ui.data?.user?.admin) handle(null, () => ui.actions.notice({ id: e.data.notice }));
  else location.assign('./admin.html#notice=' + e.data.notice);
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
refresh().catch(() => {
  main.innerHTML =
    '<section class="card"><h2>Can’t reach Caretaker</h2><p>Check your connection and try again.</p><a href="" class="primary">Reload</a></section>';
});
