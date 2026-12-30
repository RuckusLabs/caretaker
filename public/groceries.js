import {
  $,
  ask,
  esc,
  format,
  icon,
  ui,
  when,
  empty,
  modal,
  footer,
  dialog,
  api,
  toast,
  content,
} from './common.js';
import { spanish, tr } from './language.js';
import { groceryKey, priorPurchase } from './grocery-match.js';

const needed = () => ui.data.groceries.filter((item) => !item.bought);

function groceryRow(i) {
  const purchased = i.bought || i.verified;
  const status = purchased
    ? tr('Last purchased ', 'Última compra · ') + format(purchased, { dateStyle: 'medium' })
    : tr('Added ', 'Agregado · ') + when(i.added);
  const remove = ui.data.user.admin
    ? `<button type="button" class="bare round remove-grocery" data-action="removeGrocery" data-id="${i.id}"
      aria-label="Delete ${esc(i.title)}" title="Delete item">${icon('trash')}</button>`
    : '';
  return `<div class="grocery-row">
    <button type="button" data-id="${i.id}" data-action="bought" aria-pressed="${!!i.bought}" class="task ${i.bought ? 'done' : ''}">
      <span class="box">${i.bought ? icon('check') : ''}</span>
      <span class="grocery-title">${content(i.title)}</span><small>${status}</small>
    </button>${remove}</div>`;
}

export function groceries() {
  const items = needed();
  const purchased = ui.data.groceries.filter((i) => i.bought).sort((a, b) => b.bought - a.bought);
  const group = (
    title,
    list,
    message,
    hint = '',
  ) => `<section class="grocery-group"><h3>${title} <span>${list.length}</span></h3>
    ${list.length && hint ? `<small>${hint}</small>` : ''}
    ${list.map(groceryRow).join('') || empty(message)}</section>`;
  const reorder =
    items.length > 1
      ? `<button type="button" class="text reorder-button" data-action="reorderGroceries">${icon('arrow-up-down')} ${tr('Reorder', 'Ordenar')}</button>`
      : icon('shopping-basket');
  return `<section class="card"><div class="row between grocery-heading"><h2>${tr('Grocery list', 'Lista de compras')}</h2>${reorder}</div>
    <form data-form="grocery" class="row grocery-add"><input placeholder="${tr('Add an item', 'Nuevo artículo')}" name="title" aria-label="${tr('Grocery item', 'Artículo')}" maxlength="80" required>
      <button type="submit" class="primary">${icon('plus')} ${tr('Add', 'Agregar')}</button></form>
    ${group(tr('To buy', 'Por comprar'), items, tr('Nothing to buy.', 'No hay compras pendientes.'))}
    ${group(
      tr('Purchased', 'Comprado'),
      purchased,
      tr('No purchases yet.', 'Aún no hay compras.'),
      tr(
        'Uncheck an item when you need it again. Items stay here until an admin deletes them.',
        'Desmarca un artículo cuando lo necesites de nuevo. Los artículos se quedan aquí hasta que el administrador los elimine.',
      ),
    )}</section>`;
}

// In Spanish the person may type the displayed translation. Prefer the saved
// name, and only use a translated match when it identifies one distinct item.
function translatedPurchase(title) {
  if (!spanish()) return null;
  const items = ui.data.groceries;
  const key = groceryKey(title);
  if (items.some((item) => groceryKey(item.title) === key)) return null;
  const ids = new Set();
  for (const node of document.querySelectorAll('.grocery-row .grocery-title')) {
    if (groceryKey(node.textContent) === key) ids.add(Number(node.closest('[data-id]').dataset.id));
  }
  const aliases = items.filter((item) => ids.has(item.id));
  if (new Set(aliases.map((item) => groceryKey(item.title))).size !== 1) return null;
  return priorPurchase(items, aliases[0].title);
}

async function changeGrocery(path, data, message) {
  const draft = $('.grocery-add input').value;
  try {
    await api(path, data);
  } catch (error) {
    if (error.status !== 404) throw error;
    message = error.message;
  }
  dialog.close();
  await ui.refresh();
  const input = $('.grocery-add input');
  if (input) input.value = draft;
  if (message) toast(message);
}

Object.assign(ui.forms, {
  async grocery(b) {
    const match = translatedPurchase(b.title);
    const restored = tr('Back on the shopping list', 'De nuevo en la lista de compras');
    const listed = tr('Already on the shopping list', 'Ya está en la lista de compras');
    if (match) {
      await ui.save('grocery', { id: match.id, bought: false }, match.bought ? restored : listed);
      return;
    }
    const result = await ui.save('grocery', b);
    toast(
      result.restored ? restored : result.alreadyNeeded ? listed : tr('Added to groceries', 'Artículo agregado'),
    );
  },
  async groceryOrder() {
    const list = $('.grocery-order');
    const original = needed().map((item) => item.id);
    const order = Array.from(list.children, (row) => Number(row.dataset.id));
    if (original.every((id, i) => order[i] === id)) return dialog.close();
    const draft = $('.grocery-add input').value;
    list.inert = true;
    let message = tr('Grocery order saved for everyone', 'Se guardó el orden para todos');
    try {
      await api('grocery-order', { original, order });
    } catch (error) {
      if (error.status !== 409) throw error;
      message = error.message;
    } finally {
      list.inert = false;
    }
    dialog.close();
    await ui.refresh();
    $('.grocery-add input').value = draft;
    $('.reorder-button')?.focus({ preventScroll: true });
    toast(message);
  },
});
Object.assign(ui.actions, {
  bought({ id }) {
    const item = ui.data.groceries.find((i) => i.id === Number(id));
    return changeGrocery('grocery', { id: item.id, bought: !item.bought });
  },
  removeGrocery({ id }) {
    const item = ui.data.groceries.find((i) => i.id === Number(id));
    ask('Delete grocery item?', `Delete “${item.title}” from the shared list for everyone?`, 'Delete', () =>
      changeGrocery('remove-grocery', { id: item.id }, 'Grocery item deleted'),
    );
  },
  reorderGroceries() {
    modal(
      tr('Reorder groceries', 'Ordenar la lista de compras'),
      `<form data-form="groceryOrder">
      <p>${tr('Drag the handles or tap the arrows. Everyone will see the saved order.', 'Arrastra los artículos o usa las flechas. Todos verán el nuevo orden cuando lo guardes.')}</p>
      <ol class="grocery-order" aria-label="${tr('Items to buy', 'Artículos por comprar')}">
        ${needed()
          .map(
            (item) => `<li data-id="${item.id}">
          <span class="grocery-grip" aria-hidden="true">${icon('grip-vertical')}</span>
          <span class="grocery-name">${content(item.title)}</span>
          ${['up', 'down'].map((dir) => `<button type="button" class="round" data-move="${dir}" aria-label="${tr('Move', 'Mover')} ${esc(item.title)} ${tr(dir, dir === 'up' ? 'hacia arriba' : 'hacia abajo')}">${icon('arrow-' + dir)}</button>`).join('')}
        </li>`,
          )
          .join('')}
      </ol>
      <div class="sr" role="status"></div>
      ${footer(tr('Save order', 'Guardar orden'))}
    </form>`,
    );
    wireOrder($('.grocery-order'));
  },
});

function wireOrder(list) {
  const status = list.nextElementSibling;
  function update(row) {
    for (const li of list.children) {
      li.querySelector('[data-move="up"]').disabled = li === list.firstElementChild;
      li.querySelector('[data-move="down"]').disabled = li === list.lastElementChild;
    }
    if (row) {
      const index = Array.from(list.children).indexOf(row);
      status.textContent = `${row.querySelector('.grocery-name').textContent}, ${tr('position', 'posición')} ${index + 1} ${tr('of', 'de')} ${list.children.length}`;
    }
  }
  update();

  let drag;
  list.onclick = (event) => {
    const button = event.target.closest('[data-move]');
    if (!button || drag || button.disabled) return;
    const row = button.closest('li');
    const up = button.dataset.move === 'up';
    if (up) row.previousElementSibling.before(row);
    else row.nextElementSibling.after(row);
    update(row);
    (button.disabled ? row.querySelector('button:enabled') : button).focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
  };

  // Capture on the stationary list. Moving the row itself would lose pointer capture.
  list.onpointerdown = (event) => {
    if (drag || event.button !== 0 || !event.isPrimary || !event.target.closest('.grocery-grip')) return;
    event.preventDefault();
    const row = event.target.closest('li');
    list.setPointerCapture(event.pointerId);
    drag = {
      row,
      after: row.nextElementSibling,
      pointer: event.pointerId,
      y: event.clientY,
      offset: event.clientY - row.getBoundingClientRect().top,
    };
    row.classList.add('dragging');
  };
  function place() {
    if (!drag || !dialog.open || !list.isConnected) return;
    cancelAnimationFrame(drag.frame);
    const { row, y, offset } = drag;
    const bounds = list.getBoundingClientRect();
    const previous = list.scrollTop;
    const edge = y - Math.max(bounds.top + 32, Math.min(bounds.bottom - 32, y));
    if (edge) list.scrollTop += Math.sign(edge) * Math.min(12, Math.ceil(Math.abs(edge) / 3));
    if (list.scrollTop !== previous) drag.frame = requestAnimationFrame(place);

    row.style.transform = '';
    // Keep the floating row inside the viewport. Otherwise the transformed
    // last row can extend the scrollable area while the pointer is below it.
    const top = Math.max(bounds.top, Math.min(y - offset, bounds.bottom - row.offsetHeight));
    const bottom = top + row.offsetHeight;
    const middle = (el) => el.getBoundingClientRect().top + el.offsetHeight / 2;
    while (row.previousElementSibling && top < middle(row.previousElementSibling))
      row.previousElementSibling.before(row);
    while (row.nextElementSibling && bottom > middle(row.nextElementSibling)) row.nextElementSibling.after(row);
    row.style.transform = `translateY(${top - row.getBoundingClientRect().top}px)`;
  }
  list.onpointermove = (event) => {
    if (event.pointerId !== drag?.pointer) return;
    drag.y = event.clientY;
    place();
  };
  list.onpointerup =
    list.onpointercancel =
    list.onlostpointercapture =
      (event) => {
        if (event.pointerId !== drag?.pointer) return;
        const { row, after, frame } = drag;
        drag = null;
        cancelAnimationFrame(frame);
        if (event.type !== 'pointerup') list.insertBefore(row, after);
        row.style.transform = '';
        row.classList.remove('dragging');
        update(row);
      };
}
