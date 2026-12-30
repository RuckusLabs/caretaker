// Compare complete names. Keep quantities, accents, and different product names distinct.
export const groceryKey = (title) => title.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();

export function priorPurchase(items, title) {
  const key = groceryKey(title);
  const matches = items.filter((item) => groceryKey(item.title) === key);
  // A second submission after someone has already put it back is a no-op.
  if (!matches.some((item) => item.bought != null || item.verified != null)) return null;
  return (
    matches.find((item) => item.bought == null) || matches.sort((a, b) => b.bought - a.bought || b.id - a.id)[0]
  );
}
