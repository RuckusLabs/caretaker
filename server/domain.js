export const windows = {
  morning: { start: '07:00', end: '13:00' },
  evening: { start: '16:00', end: '20:00' },
};
export const supplies = ['Gloves', 'Diapers', 'Wet wipes', 'Groceries'];
export const optional = {
  bath: 'Give a bath',
  sheets: 'Change bed sheets',
  litter: 'Clean cat litter box',
  laundry: 'Do laundry',
};
// Starting or putting away a load doesn't establish when the wash was done.
export const laundryLabels = [
  'laundry',
  'do laundry',
  'do the laundry',
  'wash clothes',
  'wash the clothes',
  'wash laundry',
  'laundry done',
  'finish laundry',
];
// Only match whole task names. Wiping the bathroom or buying litter is not a completion.
export function activityFor(title) {
  const label = title
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, '')
    .replace(/\s+/g, ' ');
  if (/^(give (a |the )?bath|bath|bathe)$/.test(label)) return 'bath';
  if (/^(clean|scoop|change|take out|empty) (the )?(cat )?litter( box)?$/.test(label)) return 'litter';
  if (/^change (the )?(bed )?sheets$/.test(label)) return 'sheets';
  if (laundryLabels.includes(label)) return 'laundry';
  return null;
}

export function checklist(items) {
  const tasks = items.map((title) => ({ title, activity: activityFor(title), required: 1 }));
  for (const [activity, title] of Object.entries(optional)) {
    if (!tasks.some((t) => t.activity === activity)) tasks.push({ title, activity, required: 0 });
  }
  return tasks;
}
// The household runs on Arizona time (UTC−07 year-round), including for visiting admins.
export function phoenix(ms) {
  const local = new Date(ms - 7 * 3600000).toISOString();
  return { day: local.slice(0, 10), time: local.slice(11, 16) };
}
export const instant = (day, time) => Date.parse(day + 'T' + time + ':00-07:00');
export async function templates(store) {
  return Object.fromEntries(
    (await store.all('SELECT * FROM templates')).map((t) => [t.kind, JSON.parse(t.items)]),
  );
}
