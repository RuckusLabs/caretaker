import {
  $,
  esc,
  icon,
  cap,
  kindIcon,
  money,
  when,
  format,
  time,
  shortDay,
  dayLabel,
  range,
  duration,
  ui,
  dialog,
  modal,
  toast,
  api,
  footer,
  shiftTag,
  empty,
  ask,
  taskList,
  requiredTask,
  locationChoice,
  recentCare,
  timeFields,
  addDay,
} from './common.js';
import { dashboard, attention } from './dashboard.js';

const options = (people, selected) =>
  people
    .map((p) => `<option value="${p.id}" ${selected === p.id ? 'selected' : ''}>${esc(p.name)}</option>`)
    .join('');
const person = (id) => ui.data.people.find((p) => p.id === Number(id));
const addPerson = `<button class="primary" data-action="person">${icon('plus')} Add caregiver</button>`;
const page = (title, actions = '') => `<div class="page-title row between"><h1>${title}</h1>${actions}</div>`;

const weekNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dow = (day) => new Date(day).getUTCDay();
const daysText = (values) => values.map((i) => weekNames[i].slice(0, 3)).join(', ');
function dayPicker(name, selected, legend) {
  return `<fieldset class="days"><legend>${legend}</legend><div>
    ${weekNames.map((n, i) => `<label><input type="checkbox" name="${name}" value="${i}" aria-label="${n}" ${selected.includes(i) ? 'checked' : ''}><span>${n.slice(0, 3)}</span></label>`).join('')}
    </div></fieldset>`;
}
function chosen(name) {
  return Array.from(document.querySelectorAll('input[name="' + name + '"]:checked'), (el) => Number(el.value));
}
function weekTable(list, start) {
  return `<div class="week-table"><div class="week-row headings"><span>Day</span>${shiftTag('morning')}${shiftTag('evening')}</div>
    ${weekNames
      .map((name, i) => {
        const day = addDay(start, i);
        return `<button class="week-row ${ui.day === day ? 'picked' : ''}" data-action="day" data-value="${day}" aria-pressed="${ui.day === day}">
        <span><b>${name.slice(0, 3)}<span class="long-day">${name.slice(3)}</span></b><small>${dayLabel(day, { month: 'short', day: 'numeric' })}</small></span>
        ${['morning', 'evening']
          .map(
            (k) =>
              `<span>${
                list
                  .filter((e) => e.day === day && e.kind === k)
                  .map(
                    (e) =>
                      `<span class="week-entry"><b>${esc(e.name)}</b><small>${e.id ? range(e).replaceAll(':00', '') : time(e.record.entered)}</small></span>`,
                  )
                  .join('') || '—'
              }</span>`,
          )
          .join('')}
      </button>`;
      })
      .join('')}</div>`;
}

function events() {
  const { schedule, shifts } = ui.data;
  return [
    ...schedule.map((p) => ({ ...p, record: shifts.find((s) => s.plan === p.id) })),
    ...shifts
      .filter((s) => !s.plan)
      .map((s) => ({ name: s.name, user: s.user, day: s.day, kind: s.kind, record: s })),
  ].filter((e) => !ui.filter || e.user === ui.filter);
}

const locations = {
  inside: ['In range', 'good'],
  outside: ['Out of range', 'bad'],
  uncertain: ['Uncertain', 'attention'],
  saved: ['Pin needed', 'attention'],
  pending: ['Checking…', ''],
  admin: ['Admin entry', ''],
  disabled: ['Location off', ''],
  denied: ['Denied', 'attention'],
  skipped: ['Not shared', ''],
  unavailable: ['Unavailable', 'attention'],
  timeout: ['Timed out', 'attention'],
  unknown: ['No reading', ''],
};
const distanceText = (ft) =>
  ft >= 528 ? Number((ft / 5280).toFixed(2)) + ' mi' : Math.round(ft).toLocaleString('en-US') + ' ft';
// HTML date and time inputs use local wall time, even for an admin traveling outside Arizona.
const arizona = (ms) => new Date(ms - 7 * 3600000).toISOString();
const dateValue = (ms) => arizona(ms).slice(0, 10);
const timeValue = (ms) => arizona(ms).slice(11, 16);
const stampLabel = (ms) => format(ms, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function completedActions(s) {
  if (s.paid_on)
    return `<div class="row between completed-actions"><small>Paid · ${shortDay(s.paid_on)}</small>
    ${
      ui.tab === 'report'
        ? `<button class="text" data-action="undoPayment" data-id="${s.id}">Undo paid status</button>`
        : `<button class="text" data-action="payDay" data-value="${s.day}">View payment ${icon('arrow-up-right')}</button>`
    }</div>`;
  return `<div class="row between completed-actions">
    <button class="text" data-action="editCompleted" data-id="${s.id}">${icon('pencil')} Edit shift</button>
    <button class="text red" data-action="removeCompleted" data-id="${s.id}">${icon('trash')} Remove shift</button>
  </div>`;
}
function punchTime(s, phase) {
  const stamp = phase === 'in' ? s.entered : s.exited;
  const status = s.locations?.[phase] || 'unknown';
  const [label, tone] = locations[status] || locations.unknown;
  const place = `<span class="row check-place ${tone}">${icon('map-pin')}${label}</span>`;
  const linked = ['inside', 'outside', 'uncertain', 'saved'].includes(status);
  return `<div><small>Clock ${phase}</small><b>${stamp ? time(stamp) : '—'}</b>
  ${stamp && dateValue(stamp) !== s.day ? `<small>${shortDay(dateValue(stamp))}</small>` : ''}
  ${stamp ? (linked ? `<button class="place-link" data-action="locationDetails" data-id="${s.id}" data-value="${phase}" aria-label="Clock ${phase} location, ${label}">${place}</button>` : place) : '<small>Still on shift</small>'}</div>`;
}
function shiftStatus(e) {
  const s = e.record;
  const now = ui.data.now;
  const at = (hhmm) => Date.parse(e.day + 'T' + hhmm + ':00-07:00');
  if (s?.exited) return ['Clocked out', 'good'];
  if (s) {
    const due = at(e.end || ui.data.windows[e.kind].end) + 900000;
    return now >= due && s.entered < due ? ['Clock-out due', 'attention'] : ['On shift', 'good'];
  }
  if (now >= at(e.start) + 1800000) return ['Missed check-in', 'bad'];
  if (now >= at(e.start)) return ['Awaiting check-in', 'attention'];
  return ['Scheduled', ''];
}
const eventKey = (e) => (e.id ? 'plan-' + e.id : 'shift-' + e.record.id);
export function refreshShiftLabels() {
  const byKey = new Map(events().map((e) => [eventKey(e), e]));
  for (const el of document.querySelectorAll('[data-shift-status]')) {
    const event = byKey.get(el.dataset.shiftStatus);
    if (!event) continue;
    const [label, tone] = shiftStatus(event);
    el.className = 'shift-status ' + tone;
    el.textContent = label;
  }
}
export function refreshAttention() {
  const panel = $('#attention');
  if (panel) panel.outerHTML = attention(ui.data, shiftStatus);
}
function daily(e, full = false) {
  const s = e.record;
  const items = s
    ? s.tasks
    : ui.data.checklists[e.kind].map((task) => ({
        ...task,
        scheduled: ui.data.routines[task.activity]?.includes(dow(e.day)),
      }));
  const checklist = items.filter(requiredTask);
  const done = checklist.filter((t) => t.done || t.covered);
  const todo = checklist
    .filter((t) => !t.done && !t.covered)
    .sort((a, b) => (b.scheduled || 0) - (a.scheduled || 0));
  const extras = items.filter((t) => !requiredTask(t));
  const taskSection = (title, tasks, style = '') =>
    tasks.length
      ? `<section class="task-section ${style}"><h4>${title} · ${tasks.length}</h4>${taskList(tasks)}</section>`
      : '';
  const [label, tone] = shiftStatus(e);
  const name = esc(s?.name || e.name);
  const timeRange = e.id ? range(e).replaceAll(':00', '') : 'Unscheduled';
  const count = s ? `${done.length} of ${checklist.length} done` : `${checklist.length} tasks`;
  const notes = shiftNotes(s);
  const details =
    taskSection(s ? (s.exited ? 'Unfinished' : 'To do') : 'Planned', todo, s ? 'remaining' : '') +
    taskSection(
      'Completed',
      done.sort((a, b) => (a.done || a.covered.done) - (b.done || b.covered.done)),
    ) +
    taskSection(
      'Extra tasks logged',
      extras.filter((t) => t.done),
    ) +
    (extras.some((t) => !t.done)
      ? `<details class="optional-tasks"><summary>${icon('plus')} As needed</summary><div class="detail-body">${taskList(extras.filter((t) => !t.done))}</div></details>`
      : '');
  const recurring =
    e.series && full
      ? `<small class="repeat-caption">${icon('repeat')} Weekly · ${daysText([...e.weekdays].map(Number))}</small>`
      : '';
  const actions = !s
    ? `<button class="text" data-action="plan" data-id="${e.id}">${icon('pencil')} Edit shift</button>`
    : !s.exited
      ? `<button class="text" data-action="end" data-id="${s.id}">Clock out caregiver</button>`
      : completedActions(s);
  return `<article class="day-plan ${full ? 'card full-shift' : 'brief-shift'}">
    <div class="row between shift-label">${shiftTag(e.kind)}<span data-shift-status="${eventKey(e)}" class="shift-status ${tone}">${label}</span></div>
    <div class="shift-person row between"><h3>${name}</h3><span>${timeRange}</span></div>
    ${recurring}
    ${s ? `<div class="punches">${punchTime(s, 'in')}${punchTime(s, 'out')}</div>` : ''}
    ${s?.exited ? `<small class="worked">Time worked · ${duration(s.exited - s.entered)}${s.revision ? ' · Edited by admin' : ''}</small>` : ''}
    <div class="row between task-meter"><b>${s ? 'Checklist' : 'Planned checklist'}</b><span>${count}</span></div>
    ${s ? `<progress aria-label="Checklist progress" value="${done.length}" max="${checklist.length}"></progress>` : ''}
    ${full ? notes + details : `<details class="shift-details"><summary>${icon('list-checks')} Tasks${notes ? ' & notes' : ''}</summary><div class="detail-body">${notes}${details}</div></details>`}
    ${actions}
  </article>`;
}

function calendar() {
  const d = ui.data;
  const list = events(),
    first = ui.month + '-01';
  const count = new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0)).getUTCDate();
  const offset = new Date(first).getUTCDay();
  const cells = Array.from({ length: Math.ceil((count + offset) / 7) * 7 }, (_, idx) => {
    const day = addDay(first, idx - offset);
    const entries = list.filter((e) => e.day === day);
    if (!day.startsWith(ui.month)) return `<div class="other">${Number(day.slice(-2))}</div>`;
    return `<button aria-label="${dayLabel(day)}, ${entries.length} shifts" class="cell ${day === ui.day ? 'picked' : ''} ${day === d.day ? 'today' : ''}" data-action="day" data-value="${day}">
      <b>${Number(day.slice(-2))}</b><div class="markers">${entries
        .slice(0, 3)
        .map(
          (e) =>
            `<span class="chip ${e.kind}">${kindIcon(e.kind)}<span>${esc(e.name.split(' ')[0])}</span></span>`,
        )
        .join('')}
      ${entries.length > 3 ? `<small>+${entries.length - 3}</small>` : ''}</div></button>`;
  }).join('');
  const unit = ui.calendarView || 'month';
  const weekly = unit === 'week';
  const dayMode = unit === 'day';
  const firstDay = addDay(ui.day, -dow(ui.day));
  const shortDate = (day) => dayLabel(day, { month: 'short', day: 'numeric' });
  const label = dayMode
    ? dayLabel(ui.day)
    : weekly
      ? shortDate(firstDay) + ' – ' + shortDate(addDay(firstDay, 6))
      : dayLabel(first, { month: 'long', year: 'numeric' });
  const selected = list
    .filter((e) => e.day === ui.day)
    .sort((a, b) => (a.start || d.windows[a.kind].start).localeCompare(b.start || d.windows[b.kind].start));
  const headline = page(
    'Shift calendar',
    `<div class="row schedule-actions">
    <button class="secondary" data-action="home">${icon('map-pin')}${d.hasHome ? 'Home location' : 'Set home location'}</button>
    ${d.people.length ? `<button class="primary" data-action="plan">${icon('plus')} Add shift</button>` : addPerson}</div>`,
  );
  const controls = `<div class="calendar-controls row between"><div class="view-switch" role="group" aria-label="Calendar view">
    ${['month', 'week', 'day'].map((v) => `<button data-action="calendarView" data-value="${v}" aria-pressed="${unit === v}">${cap(v)}</button>`).join('')}</div>
    <select id="filter" aria-label="Filter by caregiver"><option value="0">All caregivers</option>${options(d.people, ui.filter)}</select></div>
    <div class="calendar-bar row between"><div class="row"><button class="secondary round" aria-label="Previous ${unit}" data-action="month" data-value="-1">${icon('chevron-left')}</button>
    <h2>${label}</h2>
    <button class="secondary round" aria-label="Next ${unit}" data-action="month" data-value="1">${icon('chevron-right')}</button></div>
    <button class="secondary" data-action="day" data-value="${d.day}">Today</button></div>`;
  const emptyDay = empty(
    d.people.length ? 'No shifts for this day.' : 'Add a caregiver to schedule the first shift.',
  );
  const open = d.open
    .filter((s) => s.day !== ui.day && (!ui.filter || ui.filter === s.user))
    .map(
      (s) =>
        `<button class="secondary open-shift" data-action="day" data-value="${s.day}">${esc(s.name)} · On shift since ${shortDay(s.day)} ${icon('arrow-right')}</button>`,
    )
    .join('');
  if (dayMode)
    return (
      headline +
      `<section class="card day-controls">${controls}<small>Arizona time · ${selected.length} shift${selected.length === 1 ? '' : 's'}</small></section>
    ${ui.day === d.day ? recentCare(true) : ''}
    <div class="day-cards">${selected.map((e) => daily(e, true)).join('') || emptyDay}</div>${open}`
    );
  return (
    headline +
    `<div class="columns calendar-layout"><section class="card month">
    ${controls}
    ${weekly ? weekTable(list, firstDay) : `<div class="calendar">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((n) => `<div class="dow">${n}</div>`).join('')}${cells}</div>`}
    <div class="legend row">${weekly ? '' : shiftTag('morning') + shiftTag('evening')}<small>Arizona time</small></div>
    </section><div class="stack"><section class="card day-panel">
      <h2>${dayLabel(ui.day)}</h2>
      <button class="text full-day" data-action="calendarView" data-value="day">View full day ${icon('arrow-right')}</button>
      ${selected.map((e) => daily(e)).join('') || emptyDay}
      ${d.people.length ? `<button data-action="plan" class="secondary wide">${icon('calendar-plus')} Schedule a shift</button>` : addPerson}
    </section>${open}</div></div>`
  );
}

const caregiverSettings = [
  {
    key: 'locationEnabled',
    symbol: 'map-pin',
    title: 'Location checks',
    detail: 'Ask for location at clock-in and clock-out. Alert the admin if missing or out of range.',
  },
  {
    key: 'missedCheckInAlerts',
    symbol: 'bell-ring',
    title: 'Missed check-in alerts',
    detail: 'Notify the admin in the app and by push after 30 minutes. No email.',
  },
  {
    key: 'clockOutReminders',
    symbol: 'clock-3',
    title: 'Clock-out reminders',
    detail: 'Remind this caregiver at shift end and 15 minutes later if still clocked in.',
  },
];
function caregiverSwitches(p) {
  return `<div class="caregiver-settings">${caregiverSettings
    .map(
      ({ key, symbol, title, detail }) => `
    <label>
      <span id="${key}-label" class="row">${icon(symbol)} ${title}</span>
      <input type="checkbox" role="switch" name="${key}" aria-labelledby="${key}-label" aria-describedby="${key}-help" ${p?.[key] === false ? '' : 'checked'}>
      <small id="${key}-help">${detail}</small>
    </label>`,
    )
    .join('')}</div>`;
}
function team() {
  return (
    page('Caregivers', addPerson) +
    `<section class="card people">${
      ui.data.people
        .map(
          (p) => `
    <article><div class="row"><span class="circle">${esc(p.name[0])}</span><div><strong>${esc(p.name)}</strong>
      <small>${esc(p.phone.replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3'))} · ${money(p.rate)}/hr</small>
      ${caregiverSettings
        .filter(({ key }) => p[key] === false)
        .map(({ title, symbol }) => `<small class="row check-place">${icon(symbol)} ${title} off</small>`)
        .join('')}</div></div>
      <span class="tag ${p.enrolled ? 'Stocked' : ''}">${p.enrolled ? 'PIN set' : p.expires < Date.now() ? 'Invite expired' : 'Invited'}</span>
      <div class="row"><button class="secondary" data-action="reset" data-id="${p.id}">${icon('key-round')}${p.enrolled ? 'Reset PIN' : 'New invite'}</button>
      <button class="secondary" data-action="person" data-id="${p.id}">${icon('pencil')} Edit</button></div></article>`,
        )
        .join('') || empty('Add each caregiver here to get their private setup link.')
    }</section>`
  );
}
function lists() {
  return (
    page('Checklists') +
    `<form class="card routine-settings" data-form="routines">
      <div class="row between"><h2>Care reminders</h2><button class="primary">Save days</button></div>
      <p>On selected days, these tasks appear at clock-in and count toward checklist progress. Once logged, they won’t prompt again that day. Clear all days to keep a task optional.</p>
      <div class="columns equal">
        ${dayPicker('bath', ui.data.routines.bath, icon('bath') + ' Bath')}
        ${dayPicker('sheets', ui.data.routines.sheets, icon('bed-double') + ' Change bed sheets')}
      </div>
    </form>
    <p>Enter one shift task per line. All checklist changes apply to new clock-ins.</p>
    <div class="columns equal">${Object.entries(ui.data.templates)
      .map(
        ([kind, items]) => `<form data-form="template" class="card">
      <h2 class="row">${kindIcon(kind)}${cap(kind)}</h2><input type="hidden" name="kind" value="${kind}">
      <textarea aria-label="${kind} tasks" name="items" rows="12" required>${esc(items.join('\n'))}</textarea>
      <button class="primary">Save ${kind} checklist</button></form>`,
      )
      .join('')}</div>`
  );
}
function shiftNotes(s) {
  const note = (title, text) =>
    text ? `<div class="shift-note"><b>${title}</b><p class="note">${esc(text)}</p></div>` : '';
  return (
    note(s?.important ? 'Important handoff' : 'Shift handoff', s?.handoff) +
    note('Private note to admin', s?.notes)
  );
}
let dates,
  payFilter = 'all';
export function reportWeek(start) {
  payFilter = 'all';
  dates = { start, end: addDay(start, 6) };
  ui.tab = 'report';
}
let reportShifts = [];
function completedShift(id) {
  const shifts = ui.tab === 'report' ? reportShifts : ui.data.shifts;
  return shifts.find((s) => s.id === Number(id) && s.exited);
}
function week(previous = false) {
  payFilter = 'all';
  const day = ui.data.day;
  const start = addDay(day, -((new Date(day).getUTCDay() + 6) % 7) - (previous ? 7 : 0));
  dates = { start, end: previous ? addDay(start, 6) : day };
}
function report() {
  if (!dates) week();
  return (
    page('Hours & pay') +
    `<section class="card">
    <p>Last week’s hours and pay are emailed to the admin on Mondays at 7:15 AM Arizona time.</p>
    <form class="report-bar" data-form="range">
      <label>From<input type="date" name="start" value="${dates.start}" required></label>
      <label>To<input type="date" name="end" value="${dates.end}" required></label>
      <button class="primary">Apply</button><button type="button" class="secondary" data-action="week">This week</button>
      <button type="button" class="secondary" data-action="week" data-value="last">Last week</button>
    </form><div id="results">
      <div class="care-loading" role="status">
        <svg width="56" height="60" aria-hidden="true"><use href="#caretaker-loading"/></svg>
        Loading hours &amp; pay…
      </div>
    </div></section>`
  );
}
const sum = (rows, fn) => rows.reduce((total, s) => total + fn(s), 0);
const cost = (s) => s.rate * s.hours;
const unpaid = (s) => !s.paid_on && cost(s) > 0;
const paidDate = (day) => dayLabel(day, { dateStyle: 'medium' });
function personBalance(rows) {
  const due = sum(rows.filter(unpaid), cost);
  const person = rows.at(-1);
  return `<div class="person-balance">
    <div><strong>${esc(person.name)}</strong><small>${sum(rows, (s) => s.hours)} hr · ${money(sum(rows, cost))} total</small></div>
    <div><b>${due ? money(due) + ' due' : sum(rows, cost) > 0 ? 'Paid in full' : 'Nothing due'}</b><small>${money(sum(rows, (s) => s.paid || 0))} recorded paid</small></div>
    ${due ? `<button class="secondary" data-action="recordPayment" data-id="${person.user}">${icon('check')} Record payment</button>` : '<span></span>'}
    </div>`;
}
function paymentDetails() {
  const rows = reportShifts.filter((s) => payFilter === 'all' || (payFilter === 'paid' ? s.paid_on : unpaid(s)));
  return `<div class="row between pay-filter"><h3>Completed shifts</h3>
    <div class="view-switch" role="group" aria-label="Payment status">
      ${['all', 'unpaid', 'paid'].map((f) => `<button data-action="payFilter" data-value="${f}" aria-pressed="${payFilter === f}">${cap(f)}</button>`).join('')}
    </div></div>
    ${
      rows
        .map(
          (s) => `<details class="report-shift">
      <summary>${kindIcon(s.kind)}<span>${esc(s.name)} · ${shortDay(s.day)}
      <small>${time(s.entered)} – ${dateValue(s.exited) === s.day ? time(s.exited) : stampLabel(s.exited)}</small>
      <small class="${s.paid_on ? 'paid-mark' : ''}">${s.paid_on ? `Paid ${paidDate(s.paid_on)} · ${esc(s.method)}` : unpaid(s) ? 'No payment recorded' : 'Nothing due'}</small></span>
      <b>${money(cost(s))}</b></summary>
      <div class="detail-body"><small>${duration(s.exited - s.entered)} worked · ${money(s.rate)}/hr${s.revision ? ' · Edited by admin' : ''}</small>
      ${completedActions(s)}${taskList(s.tasks)}${shiftNotes(s)}</div></details>`,
        )
        .join('') || empty('No ' + payFilter + ' shifts for this period.')
    }`;
}
let reportRequest = 0;
export async function loadReport() {
  const results = $('#results');
  const request = ++reportRequest;
  try {
    const shifts = await api('report?' + new URLSearchParams(dates));
    if (!results.isConnected || request !== reportRequest) return;
    reportShifts = shifts;
    if (!shifts.length) {
      results.innerHTML = empty('No completed shifts for this period.');
      return;
    }
    const byUser = Object.groupBy(shifts, (s) => s.user);
    results.innerHTML = `<div class="pay-overview">
       <div><small>${sum(shifts, (s) => s.hours)} billable hours</small><strong>${money(sum(shifts, cost))}</strong></div>
       <div><small>Recorded paid</small><strong>${money(sum(shifts, (s) => s.paid || 0))}</strong></div>
       <div><small>Outstanding</small><strong>${money(sum(shifts.filter(unpaid), cost))}</strong></div>
      </div>
      ${Object.values(byUser).map(personBalance).join('')}
      <small class="pay-help">Each completed shift rounds to the nearest hour. Exactly 30 minutes rounds down. Check older payments before treating an unrecorded balance as due.</small>
      <div id="pay-details">${paymentDetails()}</div>`;
  } catch (e) {
    if (request === reportRequest) results.textContent = e.message;
  }
}
function selectedEntries() {
  return Array.from(dialog.querySelectorAll('[name=entry]:checked'), (box) => completedShift(box.value));
}
function showPayment(user) {
  const due = reportShifts.filter((s) => s.user === user && unpaid(s));
  modal(
    'Record payment',
    `<form data-form="payment">
    <input type="hidden" name="user" value="${user}">
    <p><strong>${esc(due.at(-1).name)}</strong> · Select the shifts you already paid. This only records a payment. No money will be sent.</p>
    <div class="pay-entries">${due
      .map(
        (s) => `<label><input type="checkbox" name="entry" value="${s.id}" checked>
      <span>${paidDate(s.day)}<small>${cap(s.kind)} · ${s.hours} hr</small></span><b>${money(cost(s))}</b></label>`,
      )
      .join('')}</div>
    <div class="row between pay-amount">Amount paid <strong id="payment-total" aria-live="polite"></strong></div>
    <label>Paid on<input type="date" name="paidOn" max="${ui.data.day}" value="${ui.data.day}" required></label>
    <label>Payment method<select name="method" required><option value="">Choose a method</option>
      ${ui.data.paymentMethods.map((name) => `<option>${esc(name)}</option>`).join('')}</select></label>
    ${footer('Mark as paid')}</form>`,
  );
  function calculate() {
    const selected = selectedEntries();
    $('#payment-total').textContent = money(sum(selected, cost));
    const form = dialog.querySelector('form');
    form.elements.paidOn.min = selected.length ? dateValue(Math.max(...selected.map((s) => s.exited))) : '';
    form.querySelector('.primary').disabled = selected.length === 0;
  }
  dialog.querySelector('.pay-entries').addEventListener('change', calculate);
  calculate();
}
Object.assign(ui.actions, {
  payBalance() {
    const start = ui.data.dashboard.pay.start;
    if (start) {
      dates = { start, end: ui.data.day };
      payFilter = 'unpaid';
    } else week();
    return ui.actions.tab({ value: 'report' });
  },
  payDay({ value }) {
    dates = { start: value, end: value };
    payFilter = 'paid';
    return ui.actions.tab({ value: 'report' });
  },
  payFilter({ value }) {
    payFilter = value;
    $('#pay-details').innerHTML = paymentDetails();
  },
  recordPayment({ id }) {
    showPayment(Number(id));
  },
  undoPayment({ id }) {
    const s = completedShift(id);
    ask(
      'Undo paid status?',
      `Remove ${money(s.paid)} from the amount recorded for ${s.name} on ${paidDate(s.day)}? Only this shift will show as unpaid. This does not reverse a money transfer.`,
      'Undo paid status',
      () => ui.save('undo-payment', { shift: s.id, receipt: s.receipt }, 'Payment record reversed'),
    );
  },
});
ui.forms.payment = ({ user, paidOn, method }) => {
  const entries = selectedEntries().map((s) => ({ id: s.id, revision: s.revision, amount: cost(s) }));
  return ui.save('record-payment', { user: Number(user), paidOn, method, entries }, 'Payment recorded');
};

export function admin() {
  if (ui.tab === 'dashboard') return dashboard(shiftStatus);
  return { calendar, team, lists, announcements, report }[ui.tab]();
}

function invitation(code) {
  modal(
    'Private invitation',
    `<p>Send this link privately to the caregiver. It works once and expires in seven days.</p>
    <label>Setup link<input id="invite" readonly value="${new URL('./', location.href).href}#invite=${code}"></label>
    <button class="primary wide" data-action="copy">${icon('copy')} Copy invitation link</button>
    <p>They can also enter the setup code <strong>${code}</strong> after their last four phone digits.</p>`,
  );
}
async function selectDay(value) {
  const changed = ui.month !== value.slice(0, 7);
  ui.day = value;
  ui.month = value.slice(0, 7);
  if (changed) await ui.refresh();
  else ui.redraw();
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'filter') {
    ui.filter = Number(e.target.value);
    ui.redraw();
  }
  const form = e.target.form;
  if (form?.dataset.form === 'plan' && ['scope', 'repeat', 'day'].includes(e.target.name)) {
    const fields = form.elements;
    const repeating = fields.scope ? fields.scope.value === 'following' : fields.repeat.value === 'weekly';
    form.querySelector('.repeat-days').hidden = !repeating;
    fields.until.disabled = !repeating;
    fields.day.readOnly = fields.scope?.value === 'following';
    if (fields.day.readOnly) fields.day.value = fields.day.defaultValue;
    if (fields.day.value) {
      fields.until.min = fields.day.value;
      if (!fields.scope && (e.target.name === 'day' || !chosen('weekdays').length))
        form
          .querySelectorAll('[name="weekdays"]')
          .forEach((el) => (el.checked = Number(el.value) === dow(fields.day.value)));
    }
    const remove = $('dialog [data-action="remove"]');
    if (remove)
      remove.textContent =
        fields.scope?.value === 'following' ? 'Remove this and following shifts' : 'Remove shift';
  }
  if (e.target.name === 'kind' && e.target.tagName === 'SELECT') {
    const times = ui.data.windows[e.target.value];
    for (const key of ['start', 'end']) e.target.form.elements[key].value = times[key];
  }
});
Object.assign(ui.actions, {
  async reviewDay({ value }) {
    ui.tab = 'calendar';
    ui.filter = 0;
    ui.calendarView = 'day';
    await selectDay(value);
    window.scrollTo(0, 0);
  },
  async day({ value }) {
    await selectDay(value);
    if (window.matchMedia('(max-width: 900px)').matches) $('.day-panel')?.scrollIntoView({ block: 'start' });
  },
  calendarView({ value }) {
    ui.calendarView = value;
    ui.redraw();
    window.scrollTo(0, 0);
  },
  month({ value }) {
    if (ui.calendarView === 'day') return selectDay(addDay(ui.day, Number(value)));
    if (ui.calendarView === 'week') return selectDay(addDay(ui.day, Number(value) * 7));
    const first = ui.month + '-01';
    const target = addDay(first, value === '1' ? 31 : -1);
    return selectDay(target.slice(0, 7) + '-01');
  },
  week({ value }) {
    week(value === 'last');
    ui.redraw();
  },
  plan({ id }) {
    const d = ui.data;
    const p = d.schedule.find((p) => p.id === Number(id)) || {
      user: ui.tab === 'dashboard' ? 0 : ui.filter,
      day: ui.day,
      kind: 'morning',
      ...d.windows.morning,
    };
    modal(
      id ? 'Edit shift' : 'Schedule a shift',
      `<form data-form="plan">
      <input type="hidden" name="id" value="${id || ''}">
      ${
        p.series
          ? `<label>Apply changes to<select name="scope"><option value="one">This shift only</option>
        ${p.day >= d.day ? '<option value="following">This and following shifts</option>' : ''}</select></label>`
          : ''
      }
      <label>Caregiver<select name="user" required><option value="">Select a caregiver</option>${options(d.people, p.user)}</select></label>
      <div class="split"><label>Date<input type="date" name="day" value="${p.day}" required></label>
      <label>Shift<select name="kind">${['morning', 'evening'].map((k) => `<option value="${k}" ${p.kind === k ? 'selected' : ''}>${cap(k)}</option>`).join('')}</select></label></div>
      ${timeFields(p)}<small>Arizona time</small>
      ${p.series ? '' : `<label>Repeats<select name="repeat"><option value="once">Does not repeat</option><option value="weekly">Weekly</option></select></label>`}
      <div class="repeat-days" hidden>
        ${dayPicker('weekdays', p.series ? [...p.weekdays].map(Number) : [dow(p.day)], 'Repeat on')}
        <label>Repeat through (optional)<input type="date" name="until" value="${p.until_day || ''}" min="${p.day}" disabled></label>
        <small>Leave blank to repeat every week without an end date.</small>
      </div>
      ${footer(id ? 'Save changes' : 'Schedule shift')}</form>
      ${id ? `<button class="text red" data-action="remove" data-id="${id}">Remove shift</button>` : ''}`,
    );
  },
  remove({ id }) {
    const scope = $('dialog [name="scope"]')?.value;
    const p = ui.data.schedule.find((s) => s.id === Number(id));
    const following = scope === 'following';
    ask(
      following ? 'End recurring shifts?' : 'Remove shift?',
      following
        ? 'Remove this shift and all following dates in this series starting ' +
            shortDay(p.day) +
            '? Individual exceptions stay in place.'
        : 'Remove only the ' + p.kind + ' shift on ' + shortDay(p.day) + '?',
      'Remove',
      () =>
        ui.save(
          'plan',
          { id: Number(id), remove: true, scope },
          following ? 'Recurring shifts ended' : 'Shift removed',
        ),
    );
  },
  editCompleted({ id }) {
    const s = completedShift(id);
    modal(
      'Edit completed shift',
      `<form data-form="completed">
      <input type="hidden" name="id" value="${s.id}">
      <input type="hidden" name="revision" value="${s.revision}">
      <p><strong>${esc(s.name)} · ${cap(s.kind)}</strong><br>${dayLabel(s.day, { dateStyle: 'medium' })} · Arizona time</p>
      <div class="split">
        <label>Clock-in<input type="time" name="start" value="${timeValue(s.entered)}" required></label>
        <label>Clock-out<input type="time" name="end" value="${timeValue(s.exited)}" required></label>
      </div>
      <label>Clock-out date<input type="date" name="endDay" min="${s.day}" max="${ui.data.day}" value="${dateValue(s.exited)}" required></label>
      <label>Handoff for the next caregiver<textarea name="handoff" rows="2" maxlength="1500">${esc(s.handoff)}</textarea></label>
      <label class="row"><input type="checkbox" name="important" ${s.important ? 'checked' : ''}>Highlight as important</label>
      <label>Private note to admin<textarea name="notes" rows="3" maxlength="3000">${esc(s.notes)}</textarea></label>
      ${s.revision ? `<small>Original times · ${stampLabel(s.original_entered)} – ${stampLabel(s.original_exited)}</small>` : ''}
      <small>Hours and pay update for this shift only. Checklist times and location readings stay as recorded.</small>
      ${footer()}</form>`,
    );
  },
  removeCompleted({ id }) {
    const s = completedShift(id);
    ask(
      'Remove completed shift?',
      `Remove ${s.name}’s ${s.kind} shift on ${dayLabel(s.day, { dateStyle: 'medium' })} from the calendar, history and pay? Its checklist will stop counting toward household records. Other shifts stay in place. You can’t undo this in the app.`,
      'Remove',
      () => ui.save('remove-completed', { id: s.id, revision: s.revision }, 'Completed shift removed'),
    );
  },
  end({ id }) {
    ask(
      'Clock out now?',
      'This ends the caregiver’s open shift at the current time and preserves their checklist.',
      'Clock out',
      () => ui.save('clock-out', { shift: Number(id), notes: 'Clocked out by admin.' }, 'Shift closed'),
    );
  },
  person({ id }) {
    const p = person(id);
    modal(
      id ? 'Edit caregiver' : 'Add caregiver',
      `<form data-form="person">
      <input type="hidden" name="id" value="${id || ''}">
      <label>Full name<input name="name" maxlength="60" required value="${esc(p?.name)}"></label>
      <label>Phone number<input name="phone" type="tel" maxlength="18" placeholder="(555) 555-1234" required value="${esc(p?.phone)}"></label>
      <small>${p ? 'Changing this number resets their PIN.' : 'Last four digits must be unique.'}</small>
      <label>Hourly rate ($)<input name="rate" type="number" step="0.01" min="0" required value="${p ? p.rate / 100 : 0}"></label>
      ${caregiverSwitches(p)}
      ${footer(id ? 'Save changes' : 'Create invitation')}</form>
      ${p ? `<button class="text red" data-action="archive" data-id="${id}">Remove caregiver</button>` : ''}`,
    );
  },
  async copy() {
    await navigator.clipboard.writeText($('#invite').value);
    $('dialog [data-action="copy"]').textContent = 'Copied';
  },
  reset({ id }) {
    ask(
      'Create a new invitation?',
      'This signs them out and invalidates their old PIN and previous links.',
      'Create link',
      async () => invitation((await ui.save('person', { id: Number(id), action: 'reset' })).code),
    );
  },
  archive({ id }) {
    ask(
      'Remove caregiver?',
      'Their access and unworked shifts will be removed. Completed records will stay available.',
      'Remove',
      async () => {
        ui.filter = 0;
        await ui.save('person', { id: Number(id), action: 'archive' }, 'Caregiver removed');
      },
    );
  },
});
Object.assign(ui.forms, {
  async completed(b) {
    await ui.save(
      'edit-completed',
      { ...b, id: Number(b.id), revision: Number(b.revision), important: !!b.important },
      'Completed shift updated',
    );
  },
  async person(b) {
    const result = await ui.save('person', {
      ...b,
      id: Number(b.id) || null,
      rate: Math.round(Number(b.rate) * 100),
      ...Object.fromEntries(caregiverSettings.map(({ key }) => [key, !!b[key]])),
    });
    if (result.code) invitation(result.code);
    else toast('Saved changes');
  },
  async plan(b) {
    const repeating = b.repeat === 'weekly' || b.scope === 'following';
    const result = await api('plan', {
      ...b,
      user: Number(b.user),
      id: Number(b.id) || null,
      weekdays: repeating ? chosen('weekdays') : undefined,
    });
    b.day = result.day || b.day;
    dialog.close();
    if (ui.filter) ui.filter = Number(b.user);
    ui.day = b.day;
    ui.month = b.day.slice(0, 7);
    await ui.refresh();
    toast('Schedule saved');
  },
  async routines() {
    ui.data.routines = await api('routines', { bath: chosen('bath'), sheets: chosen('sheets') });
    toast('Reminder days saved');
  },
  async template(b) {
    await api('template', {
      kind: b.kind,
      items: b.items
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    });
    toast(cap(b.kind) + ' checklist saved');
  },
  range(b) {
    dates = b;
    payFilter = 'all';
    return loadReport();
  },
});

let pin;
function pinValues() {
  const form = $('dialog form[data-form="home"]');
  return { latitude: form.elements.latitude.value, longitude: form.elements.longitude.value };
}
function accuracyLabel() {
  const p = pinValues();
  const same = Number(p.latitude) === pin.latitude && Number(p.longitude) === pin.longitude;
  const accuracy = same ? pin.accuracy || 0 : 0;
  $('#pin-accuracy').textContent = accuracy
    ? 'Device accuracy ±' + distanceText(accuracy)
    : 'Enter decimal coordinates or use your location while at the home.';
  return accuracy;
}
document.addEventListener('input', (e) => {
  if (e.target.form?.dataset.form === 'home' && ['latitude', 'longitude'].includes(e.target.name)) accuracyLabel();
});
Object.assign(ui.actions, {
  async home() {
    pin = await api('home', {});
    modal(
      'Home location',
      `<form data-form="home">
      <p>Check how close caregivers are when they clock in and out. Only the admin can see the saved coordinates.</p>
      <button type="button" class="secondary wide" data-action="locate">${icon('locate-fixed')} Use my current location</button>
      <div class="split">
        <label>Latitude<input type="number" name="latitude" step="any" min="-90" max="90" required value="${pin.latitude ?? ''}"></label>
        <label>Longitude<input type="number" name="longitude" step="any" min="-180" max="180" required value="${pin.longitude ?? ''}"></label>
      </div>
      <small id="pin-accuracy" role="status"></small>
      <label>Radius in miles<input type="number" name="radius" min="0.01" max="25" step="0.01" value="${pin.radius ? Number((pin.radius / 5280).toFixed(2)) : 5}" required></label>
      <small>When a reading overlaps the boundary, it’s marked uncertain. Changes apply to future checks.</small>
      ${footer('Save location')}</form>`,
    );
    accuracyLabel();
  },
  async locate() {
    const form = $('dialog form[data-form="home"]');
    const choice = await locationChoice('home');
    if (!choice) return;
    $('#pin-accuracy').textContent = 'Getting your location…';
    const r = await choice.position;
    if (!dialog.open || !form.isConnected) return;
    if (r.error) {
      accuracyLabel();
      throw new Error('Couldn’t get a location. Check your browser permission or enter the coordinates.');
    }
    pin = { latitude: r.latitude, longitude: r.longitude, accuracy: Math.ceil(r.accuracy / 0.3048) };
    form.elements.latitude.value = pin.latitude;
    form.elements.longitude.value = pin.longitude;
    accuracyLabel();
  },
  async locationDetails({ id, value }) {
    const shift = ui.data.shifts.find((s) => s.id === Number(id));
    const r = await api('location-details', { shift: shift.id, phase: value });
    const original =
      value === 'in' ? (shift.original_entered ?? shift.entered) : (shift.original_exited ?? shift.exited);
    const [label, tone] = locations[r.status];
    const coord = `${r.latitude.toFixed(6)}, ${r.longitude.toFixed(6)}`;
    modal(
      'Clock-' + value + ' location',
      `<p>${esc(shift.name)} · ${stampLabel(original)}${shift.revision ? ' · Original reading' : ''}</p>
    <div class="check-place row location-heading ${tone}">${icon('map-pin')} ${label}</div>
    <dl class="position-info">
      ${
        r.distance === null
          ? ''
          : `<div><dt>Distance from home</dt><dd>${distanceText(r.distance)}</dd></div>
      <div><dt>Radius at check</dt><dd>${distanceText(r.radius)}</dd></div>`
      }
      <div><dt>Phone accuracy</dt><dd>±${distanceText(r.accuracy)}</dd></div>
      <div><dt>Coordinates</dt><dd>${coord}</dd></div>
    </dl>
    <small>${r.status === 'saved' ? 'Set the home location to compare this reading.' : r.status === 'uncertain' ? 'The accuracy range crosses the boundary.' : 'Location is an estimate from the caregiver’s device.'}</small>
    <button class="secondary wide" data-action="close">Done</button>`,
    );
  },
});
ui.forms.home = async (b) => {
  await ui.save(
    'set-home',
    {
      latitude: Number(b.latitude),
      longitude: Number(b.longitude),
      accuracy: accuracyLabel(),
      radius: Math.round(Number(b.radius) * 5280),
    },
    'Home location saved',
  );
};

const frequencyField = (persistent = false) => `<label>How often
  <select name="frequency">
    <option value="once" ${persistent ? '' : 'selected'}>One time only</option>
    <option value="always" ${persistent ? 'selected' : ''}>Every sign-in</option>
  </select></label>`;

function announcements() {
  const list = ui.data.announcements || [];
  const add = ui.data.people.length
    ? `<button class="primary" data-action="newAnnouncement">${icon('plus')} New announcement</button>`
    : addPerson;
  return (
    page('Announcements', add) +
    `<p class="lead">One-time messages stop after “Got it.” Repeating messages appear at every sign-in until you end them.</p>
    <div class="news-list">${
      list
        .map((a) => {
          const count = a.recipients.filter((r) => r.acknowledged).length;
          const group = a.audience === 'all' ? 'All caregivers' : a.recipients.map((r) => esc(r.name)).join(', ');
          return `<article class="card news">
        <div class="row between"><span class="tag ${count === a.recipients.length ? 'Stocked' : ''}">${count} of ${a.recipients.length} acknowledged</span>
        <small>${when(a.created)}</small></div>
        <h2>${esc(a.title)}</h2><small>${group} · ${format(a.created, { month: 'short', day: 'numeric', year: 'numeric' })} · ${time(a.created)}</small>
        <button class="news-frequency" data-action="changeFrequency" data-id="${a.id}" aria-label="Change frequency for ${esc(a.title)}">${icon(a.persistent ? 'repeat' : 'megaphone')}${a.persistent ? 'Every sign-in' : 'One time only'}${icon('pencil')}</button>
        <p class="note">${esc(a.body)}</p>
        <details><summary>${icon('users-round')} Acknowledgments</summary><div class="detail-body">
          ${a.recipients.map((r) => `<div class="row between"><b>${esc(r.name)}</b><small>${r.acknowledged ? (a.persistent ? 'Last acknowledged · ' : 'Got it · ') + when(r.acknowledged) : r.archived ? 'Removed' : 'Waiting'}</small></div>`).join('')}
        </div></details>
        <button class="text" data-action="endAnnouncement" data-id="${a.id}">End announcement</button>
      </article>`;
        })
        .join('') ||
      `<section class="card news-empty"><span class="circle">${icon('megaphone')}</span><h2>No active announcements</h2>
    <p>${ui.data.people.length ? 'Create one for a caregiver or the whole team.' : 'Add a caregiver to get started.'}</p></section>`
    }</div>`
  );
}
function wireRecipients(group) {
  const boxes = [...group.querySelectorAll('input')];
  const toggle = group.querySelector('button');
  const count = group.querySelector('[role="status"]');
  function update() {
    const total = boxes.filter((box) => box.checked).length;
    count.textContent = `${total} of ${boxes.length} selected`;
    toggle.textContent = total === boxes.length ? 'Clear all' : 'Select all';
    boxes[0].setCustomValidity(total ? '' : 'Select at least one caregiver.');
  }
  toggle.onclick = () => {
    const select = !boxes.every((box) => box.checked);
    for (const box of boxes) box.checked = select;
    update();
  };
  group.onchange = update;
  update();
}

Object.assign(ui.actions, {
  newAnnouncement() {
    modal(
      'New announcement',
      `<form data-form="announce">
      <div class="recipients" role="group" aria-labelledby="show-to">
        <div class="row"><b id="show-to">Show to</b><small role="status"></small>
          <button type="button" class="text">Select all</button></div>
        <div class="recipient-options">
          ${ui.data.people.map((p) => `<label><input type="checkbox" name="recipient" value="${p.id}"><span>${esc(p.name)}</span></label>`).join('')}
        </div>
      </div>
      ${frequencyField()}
      <label>Title (optional)<input name="title" maxlength="100" placeholder="Message from your admin"></label>
      <label>Message<textarea required name="body" rows="5" maxlength="2000" placeholder="What should they know?"></textarea></label>
      <small>Appears at sign-in or when the caregiver reopens the app. No push notification or email will be sent.</small>
      ${footer('Post announcement')}</form>`,
    );
    wireRecipients(dialog.querySelector('.recipients'));
  },
  changeFrequency({ id }) {
    const item = ui.data.announcements.find((a) => a.id === Number(id));
    modal(
      'Change frequency',
      `<form data-form="frequency">
      <p>${esc(item.title)}</p>
      <input type="hidden" name="id" value="${item.id}">
      ${frequencyField(item.persistent)}
      <small>“Every sign-in” repeats until you end the announcement. “One time only” keeps past acknowledgments.</small>
      ${footer('Save changes')}</form>`,
    );
  },
  endAnnouncement({ id }) {
    ask(
      'End announcement?',
      'This removes the announcement from the active list and stops it appearing at sign-in.',
      'End announcement',
      () => ui.save('end-announcement', { id: Number(id) }, 'Announcement ended'),
    );
  },
});
ui.forms.frequency = (b) =>
  ui.save(
    'announcement-frequency',
    { id: Number(b.id), persistent: b.frequency === 'always' },
    'Frequency updated',
  );
ui.forms.announce = async ({ frequency, title, body }) => {
  await ui.save(
    'announce',
    {
      title,
      body,
      persistent: frequency === 'always',
      audience: 'selected',
      users: chosen('recipient'),
    },
    'Posted for next sign-in',
  );
};
