// Compare complete names. Keep quantities, accents, and different product names distinct.
export const groceryKey = (title) => title.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();

// Only the three fixed supply names share a key across languages.
const supplyNames = new Map([
  ['guantes', 'gloves'],
  ['pañales', 'diapers'],
  ['toallitas húmedas', 'wet wipes'],
]);
const matchingKey = (title) => {
  const name = groceryKey(title);
  return supplyNames.get(name) ?? name;
};

export function findGrocery(items, title) {
  const key = matchingKey(title);
  let purchased = null;
  for (const item of items) {
    if (matchingKey(item.title) !== key) continue;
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
