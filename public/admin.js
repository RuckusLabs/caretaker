import {
  $,
  esc,
  icon,
  cap,
  kindIcon,
  money,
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
  timeFields,
  addDay,
} from './common.js';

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
function daily(e) {
  const s = e.record;
  const items = s
    ? s.tasks
    : [
        ...ui.data.templates[e.kind].map((title) => ({ title })),
        ...Object.entries(ui.data.optional).map(([activity, title]) => ({
          title,
          activity,
          scheduled: ui.data.routines[activity]?.includes(dow(e.day)),
        })),
      ];
  const checklist = items.filter(requiredTask);
  return `<article class="day-plan">
    <div class="row between"><strong>${esc(s?.name || e.name)}</strong>${shiftTag(e.kind)}</div>
    <small>${e.id ? 'Scheduled ' + range(e) : 'Unscheduled'}</small>
    ${e.series ? `<small class="repeat-caption">${icon('repeat')} Weekly · ${daysText([...e.weekdays].map(Number))}</small>` : ''}
    ${
      s
        ? `<p class="actual">${icon('clock-3')}${time(s.entered)} – ${s.exited ? time(s.exited) : 'In progress'}</p>`
        : `<button data-action="plan" data-id="${e.id}" class="text">${icon('pencil')} Edit shift</button>`
    }
    <details open><summary>${s ? checklist.filter((t) => t.done || t.covered).length + ' of ' + checklist.length + ' checked' : 'Planned checklist'}</summary>
      ${taskList(items)}</details>
    ${s?.notes ? `<p class="note"><b>Notes</b><br>${esc(s.notes)}</p>` : ''}
    ${s && !s.exited ? `<button class="text" data-action="end" data-id="${s.id}">Clock out caregiver</button>` : ''}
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
  const weekly = ui.calendarView === 'week';
  const firstDay = addDay(ui.day, -dow(ui.day));
  const shortDate = (day) => dayLabel(day, { month: 'short', day: 'numeric' });
  const label = weekly
    ? shortDate(firstDay) + ' – ' + shortDate(addDay(firstDay, 6))
    : dayLabel(first, { month: 'long', year: 'numeric' });
  const unit = weekly ? 'week' : 'month';
  const selected = list.filter((e) => e.day === ui.day);
  return (
    page(
      'Shift calendar',
      d.people.length
        ? `<button class="primary" data-action="plan">${icon('plus')} Add shift</button>`
        : addPerson,
    ) +
    `<div class="columns calendar-layout"><section class="card month">
      <div class="calendar-controls row between"><div class="view-switch" role="group" aria-label="Calendar view">
      <button data-action="calendarView" data-value="month" aria-pressed="${!weekly}">Month</button>
      <button data-action="calendarView" data-value="week" aria-pressed="${weekly}">Week</button></div>
      <select id="filter" aria-label="Filter by caregiver"><option value="0">All caregivers</option>${options(d.people, ui.filter)}</select></div>
      <div class="calendar-bar row between"><div class="row"><button class="secondary round" aria-label="Previous ${unit}" data-action="month" data-value="-1">${icon('chevron-left')}</button>
        <h2>${label}</h2>
        <button class="secondary round" aria-label="Next ${unit}" data-action="month" data-value="1">${icon('chevron-right')}</button></div>
        <button class="secondary" data-action="day" data-value="${d.day}">Today</button>
      </div>
      ${weekly ? weekTable(list, firstDay) : `<div class="calendar">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((n) => `<div class="dow">${n}</div>`).join('')}${cells}</div>`}
      <div class="legend row">${weekly ? '' : shiftTag('morning') + shiftTag('evening')}<small>Arizona time</small></div>
    </section><div class="stack"><section class="card day-panel"><h2>${dayLabel(ui.day)}</h2>
      ${selected.map(daily).join('') || empty(d.people.length ? 'No shifts for this day.' : 'Add a caregiver to schedule the first shift.')}
      ${d.people.length ? `<button data-action="plan" class="secondary wide">${icon('calendar-plus')} Schedule a shift</button>` : addPerson}</section>
      ${d.open
        .filter((s) => s.day !== ui.day)
        .map(
          (s) =>
            `<button class="secondary" data-action="day" data-value="${s.day}">${esc(s.name)} · On shift since ${shortDay(s.day)} ${icon('arrow-right')}</button>`,
        )
        .join('')}
    </div></div>`
  );
}
function team() {
  return (
    page('Caregivers', addPerson) +
    `<section class="card people">${
      ui.data.people
        .map(
          (p) => `
    <article><div class="row"><span class="circle">${esc(p.name[0])}</span><div><strong>${esc(p.name)}</strong>
      <small>${esc(p.phone.replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3'))} · ${money(p.rate)}/hr</small></div></div>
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
let dates;
function week(previous = false) {
  const day = ui.data.day;
  const start = addDay(day, -((new Date(day).getUTCDay() + 6) % 7) - (previous ? 7 : 0));
  dates = { start, end: previous ? addDay(start, 6) : day };
}
function report() {
  if (!dates) week();
  return (
    page('Hours & pay') +
    `<section class="card">
    <form class="report-bar" data-form="range">
      <label>From<input type="date" name="start" value="${dates.start}" required></label>
      <label>To<input type="date" name="end" value="${dates.end}" required></label>
      <button class="primary">Apply</button><button type="button" class="secondary" data-action="week">This week</button>
      <button type="button" class="secondary" data-action="week" data-value="last">Last week</button>
    </form><div id="results">Loading…</div></section>`
  );
}
export async function loadReport() {
  const results = $('#results');
  try {
    const shifts = await api('report?' + new URLSearchParams(dates));
    if (!shifts.length) {
      results.innerHTML = empty('No completed shifts for this period.');
      return;
    }
    const byUser = Object.groupBy(shifts, (s) => s.user);
    const sum = (rows, fn) => rows.reduce((total, s) => total + fn(s), 0);
    const pay = (rows) => money(sum(rows, (s) => s.rate * s.hours));
    results.innerHTML = `<div class="report-row"><b>Caregiver</b><b>Hours</b><b>Amount</b></div>
      ${Object.values(byUser)
        .map(
          (rows) => `<div class="report-row"><strong>${esc(rows.at(-1).name)}</strong>
        <span>${sum(rows, (s) => s.hours)}</span><span>${pay(rows)}</span></div>`,
        )
        .join('')}
      <div class="report-row"><b>Total</b><b>${sum(shifts, (s) => s.hours)}</b><b>${pay(shifts)}</b></div>
      <p>Each shift rounds to the nearest hour. Exactly 30 minutes rounds down.</p>
      <h3>Completed shifts</h3>${shifts
        .map(
          (
            s,
          ) => `<details><summary>${esc(s.name)} · ${shortDay(s.day)} · ${time(s.entered)} – ${time(s.exited)}</summary>
        <p>${duration(s.exited - s.entered)} · ${money(s.rate)}/hr · ${money(s.hours * s.rate)}</p>${taskList(s.tasks)}
        ${s.notes ? `<p class="note">${esc(s.notes)}</p>` : ''}</details>`,
        )
        .join('')}`;
  } catch (e) {
    results.textContent = e.message;
  }
}
export function admin() {
  return { calendar, team, lists, report }[ui.tab]();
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
  day: ({ value }) => selectDay(value),
  calendarView({ value }) {
    ui.calendarView = value;
    ui.redraw();
  },
  month({ value }) {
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
      user: ui.filter,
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
  async person(b) {
    const result = await ui.save('person', {
      ...b,
      id: Number(b.id) || null,
      rate: Math.round(Number(b.rate) * 100),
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
    return loadReport();
  },
});
