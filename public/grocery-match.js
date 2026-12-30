// Compare complete names. Keep quantities, accents, and different product names distinct.
export const groceryKey = (title) => title.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();

export function findGrocery(items, title) {
  const key = groceryKey(title);
  let purchased = null;
  for (const item of items) {
    if (groceryKey(item.title) !== key) continue;
    // An existing To buy entry takes priority over any older purchases.
    if (item.bought == null) return item;
    if (
      !purchased ||
      item.bought > purchased.bought ||
      (item.bought === purchased.bought && item.id > purchased.id)
    )
      purchased = item;
  }
  return purchased;
}
