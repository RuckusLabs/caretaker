// Only public language files are downloaded. Translation and its in-memory
// cache live in this tab for the current session. Never cache private strings on disk.
const pair = { from: 'en', to: 'es' };
let worker,
  ready,
  sequence = 0,
  session = 0;
const pending = new Map();
const translations = new Map();

function stop() {
  worker?.terminate();
  worker = ready = null;
  for (const { reject } of pending.values()) reject(new Error('Translation unavailable'));
  pending.clear();
}
export function clearTranslations() {
  session++;
  translations.clear();
  stop();
}
function call(name, ...args) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(stop, 60000);
    pending.set(id, {
      resolve: (result) => {
        clearTimeout(timeout);
        resolve(result);
      },
      reject: (error) => {
        clearTimeout(timeout);
        reject(error);
      },
    });
    worker.postMessage({ id, name, args });
  });
}

async function load(file) {
  const response = await fetch(new URL(file, import.meta.url), {
    cache: 'force-cache',
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw Error('Language pack unavailable');
  return response.arrayBuffer();
}
async function start() {
  worker = new Worker(new URL('./translator-worker.js', import.meta.url));
  const current = worker;
  worker.onerror = () => {
    if (current === worker) stop();
  };
  worker.onmessage = ({ data: { id, result, error } }) => {
    const item = pending.get(id);
    pending.delete(id);
    if (error) item?.reject(new Error('Translation failed'));
    else item?.resolve(result);
  };
  try {
    const [model, shortlist, vocab] = await Promise.all([
      load('./model.enes.intgemm.alphas.bin'),
      load('./lex.50.50.enes.s2t.bin'),
      load('./vocab.esen.spm'),
      call('initialize', {}),
    ]);
    if (current !== worker) throw Error('Session ended');
    await call('loadTranslationModel', pair, { model, shortlist, vocabs: [vocab] });
  } catch (error) {
    if (current === worker) stop();
    throw error;
  }
}
const grocery = new Map(
  Object.entries({
    milk: 'Leche',
    bread: 'Pan',
    eggs: 'Huevos',
    apples: 'Manzanas',
    bananas: 'Plátanos',
    tea: 'Té',
    rice: 'Arroz',
    soap: 'Jabón',
    'cat food': 'Comida para gatos',
    'cat litter': 'Arena para gatos',
    'paper towels': 'Toallas de papel',
    'toilet paper': 'Papel higiénico',
    'wet wipes': 'Toallitas húmedas',
    water: 'Agua',
    coffee: 'Café',
    chicken: 'Pollo',
    butter: 'Mantequilla',
    cheese: 'Queso',
    laundry: 'Lavar la ropa',
    litter: 'Arena para gatos',
  }),
);

async function translate(source) {
  const visit = session;
  const { detect } = await import('./detect.js');
  if (visit !== session) return source;
  // Treat individual lines separately so a bilingual announcement stays readable.
  const lines = source.split(/(\n+)/);
  const texts = [],
    indexes = [];
  for (const [i, line] of lines.entries()) {
    const value = line.trim();
    if (!/[a-z]/i.test(value) || /^(https?:\/\/|www\.)\S+$/i.test(value)) continue;
    const known = grocery.get(value.toLowerCase());
    if (known) {
      lines[i] = known;
      continue;
    }
    if (detect(value, { only: ['en', 'es'] }) === 'es') continue;
    indexes.push(i);
    texts.push({ text: value, html: false, qualityScores: false });
  }
  if (texts.length) {
    await (ready ??= start());
    const results = await call('translate', { models: [pair], texts });
    indexes.forEach((i, index) => {
      const text = results[index].target.text.trim();
      // Keep the original when an instruction's numbers were lost or changed.
      const numbers = (s) => s.match(/\d+/g)?.join('|');
      if (text && numbers(text) === numbers(lines[i])) lines[i] = text;
    });
  }
  return lines.join('');
}
function cached(source) {
  if (!translations.has(source)) {
    if (translations.size >= 200) translations.delete(translations.keys().next().value);
    const task = translate(source).catch((error) => {
      if (translations.get(source) === task) translations.delete(source);
      throw error;
    });
    translations.set(source, task);
  }
  return translations.get(source);
}
export async function translateDisplayed(root) {
  const nodes = Array.from(root.querySelectorAll('[data-translate]'));
  if (!nodes.length) return;
  const status = root.querySelector('.translation-status');
  if (status) status.textContent = 'Traduciendo en este dispositivo…';
  let failed = false,
    changed = false;
  await Promise.all(
    nodes.map(async (node) => {
      node.removeAttribute('data-translate');
      const source = node.textContent;
      try {
        const result = await cached(source);
        if (node.isConnected && result !== source) {
          changed = true;
          node.textContent = result;
          node.title = source;
        }
      } catch {
        failed = true;
      }
      node.removeAttribute('aria-busy');
      const row = node.closest('.grocery-order li');
      row?.querySelectorAll('[data-move]').forEach((button) => {
        button.setAttribute(
          'aria-label',
          `Mover ${node.textContent} hacia ${button.dataset.move === 'up' ? 'arriba' : 'abajo'}`,
        );
      });
    }),
  );
  if (status?.isConnected)
    status.textContent = failed
      ? 'No se pudo traducir todo. Se muestra el texto original.'
      : changed
        ? 'Traducción automática. Pulsa 🇺🇸 EN para ver el original.'
        : '';
}
