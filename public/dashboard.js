import {
  ui,
  esc,
  content,
  icon,
  when,
  shortDay,
  dayLabel,
  range,
  time,
  money,
  kindIcon,
  cap,
  requiredTask,
  empty,
} from './common.js';
import { tr, shiftTitle } from './language.js';

export function handoffCard(h) {
  if (!h) return '';
  const count = h.tasks.length;
  const title = tr('Shift handoff', 'Entrega de turno');
  return `<section class="card handoff ${h.important ? 'priority' : ''}">
    <div class="row between"><h2>${icon('clipboard-list')} ${title}</h2>
    ${h.important ? `<span class="tag Out">${tr('Important', 'Importante')}</span>` : ''}</div>
    <small>${esc(h.name)} · ${shiftTitle(h.kind)} · ${shortDay(h.day)} · ${time(h.exited)}</small>
    ${h.body ? `<p class="note">${content(h.body)}</p>` : ''}
    ${
      count
        ? `<details class="handoff-tasks" ${ui.data.user.admin ? '' : 'open'}>
      <summary>${icon('list-checks')} ${tr('Left unchecked', 'Sin marcar')} · ${count}</summary>
      <div class="detail-body"><ul>${h.tasks.map((t) => `<li>${content(t)}</li>`).join('')}</ul>
      <small>${tr('From the previous shift. Your own checklist is separate.', 'Estas tareas son del turno anterior. Tu lista es independiente.')}</small></div></details>`
        : `<small class="handoff-clear">${icon('circle-check')} ${tr('Previous checklist completed', 'Se completó la lista anterior')}</small>`
    }
  </section>`;
}

const openDay = (day) => `data-action="reviewDay" data-value="${day}"`;
function coverage(d) {
  const next = d.dashboard.next;
  return `<div class="coverage">
    <section class="on-duty">
      <div class="metric-label"><i class="live-dot ${d.open.length ? '' : 'idle'}"></i> On shift now</div>
      ${
        d.open
          .map(
            (s) =>
              `<button ${openDay(s.day)}><span><b>${esc(s.name)}</b><small>${cap(s.kind)} · Since ${s.day === d.day ? '' : shortDay(s.day) + ' '}${time(s.entered)}</small></span>${icon('chevron-right')}</button>`,
          )
          .join('') || '<b>No one clocked in</b><small>New check-ins appear here.</small>'
      }
    </section>
    <section class="up-next">
      <div class="metric-label">${icon('clock-3')} Up next</div>
      ${
        next
          ? `<button ${openDay(next.day)}><span><b>${esc(next.name)}</b><small>${next.day === d.day ? 'Today' : shortDay(next.day)} · ${range(next)}</small></span>${icon('chevron-right')}</button>`
          : '<b>No upcoming shifts</b><button class="text" data-action="tab" data-value="calendar">Open calendar</button>'
      }
    </section>
  </div>`;
}

function dayEntries(d) {
  const shifts = d.shifts.filter((s) => s.day === d.day);
  const entries = d.dashboard.plans.map((p) => ({ ...p, record: shifts.find((s) => s.id === p.shift) }));
  for (const s of shifts) if (!s.plan) entries.push({ day: s.day, name: s.name, kind: s.kind, record: s });
  const start = (e) => (e.start ? Date.parse(e.day + 'T' + e.start + ':00-07:00') : e.record.entered);
  return entries.sort((a, b) => start(a) - start(b));
}

function today(entries, shiftStatus) {
  return `<section class="card dash-section">
    <div class="row between"><h2>Today’s shifts</h2><button class="text" ${openDay(ui.data.day)}>Full day ${icon('arrow-up-right')}</button></div>
    ${
      entries
        .map((e) => {
          const [label, tone] = shiftStatus(e);
          const tasks = e.record?.tasks.filter(requiredTask) || [];
          const remaining = tasks.filter((t) => !t.done && !t.covered);
          const done = tasks.length - remaining.length;
          return `<div class="dash-shift">
       <button class="dash-line" ${openDay(e.day)}>
        <span class="dash-symbol ${e.kind}">${kindIcon(e.kind)}</span>
        <span class="dash-main"><strong>${esc(e.name)}</strong><small>${cap(e.kind)} · ${e.start ? range(e) : 'Unscheduled'}</small></span>
        <span class="shift-status ${tone}">${label}</span></button>
       ${tasks.length ? `<div class="dash-meter"><progress aria-label="Tasks completed" max="${tasks.length}" value="${done}"></progress><small>${done}/${tasks.length} done</small></div>` : ''}
       ${remaining.length ? `<details class="handoff-tasks"><summary>${e.record.exited ? 'Unfinished' : 'Still to do'} · ${remaining.length}</summary><div class="detail-body"><ul>${remaining.map((t) => `<li>${esc(t.title)}</li>`).join('')}</ul></div></details>` : ''}
      </div>`;
        })
        .join('') || empty('No shifts scheduled today.')
    }
  </section>`;
}

export function attention(d, shiftStatus) {
  const entries = dayEntries(d);
  const items = [];
  for (const m of d.messages) {
    if (m.seen || !['urgent', 'location_missing', 'location_outside', 'supply'].includes(m.kind)) continue;
    const label = {
      urgent: 'Urgent message',
      location_missing: 'Location missing',
      location_outside: 'Outside home radius',
      supply: 'Supply request',
    }[m.kind];
    items.push({
      urgent: m.kind === 'urgent',
      action: `data-action="notice" data-id="${m.id}"`,
      title: label,
      detail: when(m.created),
    });
  }
  for (const e of entries) {
    if (!e.record && shiftStatus(e)[1] === 'bad')
      items.push({ action: openDay(e.day), title: 'Missed check-in', detail: esc(e.name) + ' · ' + range(e) });
  }
  for (const s of d.open) {
    const end = s.end || d.windows[s.kind].end;
    if (shiftStatus({ ...s, end, record: s })[1] === 'attention')
      items.push({
        action: openDay(s.day),
        title: 'Clock-out due',
        detail: esc(s.name) + ' · ' + shortDay(s.day),
      });
  }
  const unread = d.messages.filter((m) => !m.seen).length;
  const row = (
    i,
  ) => `<button class="dash-line" ${i.action}><span class="dash-symbol ${i.urgent ? 'urgent' : ''}">${icon(i.urgent ? 'bell-ring' : 'clock-3')}</span>
    <span class="dash-main">${i.title}<small>${i.detail}</small></span>${icon('chevron-right')}</button>`;
  items.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent));
  return `<section class="card dash-section" id="attention"><div class="row between"><h2>Needs attention</h2>${items.length ? `<span class="tag Low">${items.length}</span>` : ''}</div>
      ${items.slice(0, 4).map(row).join('') || '<p class="dash-clear">' + icon('circle-check') + ' No urgent updates</p>'}
      ${items.length > 4 ? `<details><summary>Show ${items.length - 4} more</summary><div class="detail-body">${items.slice(4).map(row).join('')}</div></details>` : ''}
      <button class="text dash-inbox" data-action="notifications">${icon('inbox')} Inbox · ${unread} unread ${icon('arrow-up-right')}</button>
  </section>`;
}
function supplies(d) {
  const low = d.stock.filter((s) => s.level !== 'Stocked');
  const count = d.groceries.filter((g) => !g.bought).length;
  return `<section class="card dash-section">
    <h2>Supplies</h2>
    ${low.map((s) => `<button class="dash-line" data-action="stock" data-value="${esc(s.item)}"><span class="dash-main">${esc(s.item)}</span><span class="tag ${esc(s.level)}">${esc(s.level)}</span>${icon('chevron-right')}</button>`).join('') || '<p class="dash-clear">' + icon('circle-check') + ' No low supplies reported</p>'}
    <button class="text dash-inbox" data-action="tab" data-value="house">${icon('shopping-cart')} Shopping list · ${count} to buy ${icon('arrow-up-right')}</button>
  </section>`;
}

export function dashboard(shiftStatus) {
  const d = ui.data,
    entries = dayEntries(d),
    pay = d.dashboard.pay;
  return `<div class="page-title row between"><div><div class="date">${icon('calendar-days')} ${dayLabel(d.day)}</div><h1>Dashboard</h1></div>
    <button class="primary" data-action="${d.people.length ? 'plan' : 'person'}">${icon('plus')} ${d.people.length ? 'Add shift' : 'Add caregiver'}</button></div>
    ${coverage(d)}
    <div class="columns dash-grid">
      <div class="stack">${today(entries, shiftStatus)}${handoffCard(d.handoff)}</div>
      <div class="stack">${attention(d, shiftStatus)}
       <section class="card dash-section dash-pay">
        <h2>Hours &amp; pay</h2><strong>${money(pay.amount)}</strong>
        <small>${pay.count ? `${pay.count} shift${pay.count === 1 ? '' : 's'} with no payment recorded · Since ${shortDay(pay.start)}` : 'No outstanding balance'}</small>
        <button class="text dash-inbox" data-action="payBalance">${pay.count ? 'Review unpaid shifts' : 'View hours & pay'} ${icon('arrow-up-right')}</button>
       </section>
       ${supplies(d)}</div>
    </div>`;
}
