const key = 'caretaker-language';
let selected = navigator.language?.split('-')[0] === 'es' ? 'es' : 'en';
try {
  selected = localStorage.getItem(key) || selected;
} catch {
  /* Use the browser language. */
}
let admin = false;
export const spanish = () => !admin && selected === 'es';
export const tr = (en, es) => (spanish() ? es : en);

export function languageFor(isAdmin) {
  admin = !!isAdmin;
  document.documentElement.lang = tr('en', 'es-MX');
}
export function selectLanguage(value) {
  if (admin || !['en', 'es'].includes(value)) return;
  selected = value;
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Keep the choice for this visit. */
  }
  languageFor(false);
  syncPushLanguage();
}
// Service workers cannot use localStorage. Cache only the locale for this installation.
export async function syncPushLanguage() {
  if (admin) return;
  try {
    const cache = await caches.open('caretaker-preferences-v1');
    await cache.put(new URL('./language', import.meta.url), new Response(selected));
  } catch {
    /* Push can fall back to English if storage is unavailable. */
  }
}

export function flags() {
  if (admin) return '';
  return `<div class="language" role="group" aria-label="${tr('Language', 'Idioma')}">
  <button type="button" data-action="language" data-value="en" lang="en" aria-label="English" title="English" aria-pressed="${!spanish()}"><span aria-hidden="true">🇺🇸</span>EN</button>
  <button type="button" data-action="language" data-value="es" lang="es-MX" aria-label="Español" title="Español" aria-pressed="${spanish()}"><span aria-hidden="true">🇲🇽</span>ES</button></div>`;
}

const labels = new Map(
  Object.entries({
    Morning: 'Mañana',
    Evening: 'Tarde',
    Gloves: 'Guantes',
    Diapers: 'Pañales',
    'Wet wipes': 'Toallitas húmedas',
    Groceries: 'Despensa',
    Stocked: 'Suficiente',
    Low: 'Queda poco',
    Out: 'Agotado',
    Update: 'Actualizar',
    'Give a bath': 'Dar un baño',
    'Change bed sheets': 'Cambiar las sábanas',
    'Clean cat litter box': 'Limpiar el arenero',
    'Do laundry': 'Lavar la ropa',
    'Water the plants': 'Regar las plantas',
    'Wash clothes': 'Lavar la ropa',
    'Clean the litter box': 'Limpiar el arenero',
    'Change the sheets': 'Cambiar las sábanas',
    'Refill cat food and water': 'Rellenar los platos de comida y agua de los gatos',
    'Wipe down surfaces': 'Limpiar las superficies',
    'Check supplies and groceries': 'Revisar los suministros y la despensa',
    'Help with washing and dressing': 'Ayudar con el aseo y a vestirse',
    'Prepare breakfast and a drink': 'Preparar el desayuno y una bebida',
    'Start laundry': 'Poner una carga de ropa a lavar',
    'Set out lunch or a snack': 'Dejar listo el almuerzo o una colación',
    'Prepare dinner and a drink': 'Preparar la cena y una bebida',
    'Help with evening hygiene': 'Ayudar con el aseo de la noche',
    'Put away laundry': 'Guardar la ropa limpia',
    'Settle in for bed with water and a charged phone':
      'Ayudar a acostarse y dejar a la mano agua y el teléfono cargado',
    'Enter four phone digits.': 'Escribe los últimos cuatro dígitos de tu teléfono.',
    'No match. Check the digits or ask your admin to add you.':
      'No encontramos tu número. Revisa los dígitos o pide al administrador que te registre.',
    'Check your phone digits and PIN.': 'Revisa los dígitos de tu teléfono y tu PIN.',
    'Enter a four-digit PIN.': 'Escribe un PIN de cuatro dígitos.',
    'This setup code is invalid or expired. Ask your admin for a new link.':
      'El código no es válido o ya venció. Pide al administrador un enlace nuevo.',
    'Too many attempts. Try again in 15 minutes.': 'Demasiados intentos. Vuelve a intentarlo en 15 minutos.',
    'This item was already removed.': 'Ya se eliminó este artículo.',
    'The grocery list changed. Review the latest list and try again.':
      'La lista de compras cambió. Revísala y vuelve a intentarlo.',
    'Invalid grocery order.': 'El orden de la lista no es válido.',
    'Check the required fields.': 'Revisa los campos obligatorios.',
    'Please sign in again.': 'Vuelve a iniciar sesión.',
    'You are already clocked in.': 'Ya registraste tu entrada.',
    'This shift is no longer active.': 'Este turno ya no está activo.',
    'This shift is not active for you.': 'No tienes este turno activo.',
    'Enter a note for the urgent alert.': 'Escribe una nota para enviar la alerta urgente.',
    'Enter a handoff to mark it important.': 'Escribe una nota de entrega para marcarla como importante.',
    'Check the handoff.': 'Revisa la nota de entrega.',
    'Task not found.': 'No se encontró la tarea.',
    'Check the item status.': 'Revisa el estado del artículo.',
    'Check the task status.': 'Revisa el estado de la tarea.',
    'Select a supply and level.': 'Elige un suministro y la cantidad disponible.',
    'Choose a feedback category.': 'Elige el tipo de mensaje.',
    'Refresh Caretaker and try again.': 'Actualiza Caretaker y vuelve a intentarlo.',
    'Action unavailable.': 'Esta acción no está disponible.',
    'Unsupported browser push service.': 'Este navegador no admite las notificaciones.',
    'Invalid notification subscription.': 'No se pudieron activar las notificaciones.',
    'Too many devices.': 'Ya hay demasiados dispositivos registrados.',
    'Unable to save or load data. Please try again.':
      'No se pudieron guardar o cargar los datos. Vuelve a intentarlo.',
    'Connection lost. Reconnect and refresh to check what was saved.':
      'Se perdió la conexión. Vuelve a conectarte y actualiza la página para revisar qué se guardó.',
    'This announcement is no longer active.': 'Este aviso ya no está activo.',
    'Notification unavailable.': 'Esta notificación no está disponible.',
  }),
);
export const label = (text) => (spanish() ? (labels.get(text) ?? text) : text);
export const shiftTitle = (kind) =>
  kind === 'morning' ? tr('Morning shift', 'Turno de la mañana') : tr('Evening shift', 'Turno de la tarde');
