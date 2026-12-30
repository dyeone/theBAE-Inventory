// How a merch product reads on screen, and its form (MerchSection, MerchSheet).
export const MERCH_BRANDS = ['theBAE', 'BoyGardening'];   // keep in step with api/_lib/merch.js
export const MAX_MERCH_PHOTOS = 10;
export const MAX_STOCKS = 50;   // colors × sizes
export const COMMON_COLORS = ['White', 'Black'];
export const COMMON_SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'];

export const stockOf = (p) => p.sizes.reduce((n, s) => n + s.stock, 0);

export function badgeOf(p) {
  if (p.state === 'new') return { text: 'Not live', look: 'bg-gray-900/75 text-white' };
  if (p.state === 'off') return { text: 'Taken off', look: 'bg-gray-900/75 text-white' };
  if (p.state === 'changed') return { text: 'Live · has changes', look: 'bg-amber-100 text-amber-900' };
  return stockOf(p) ? { text: 'Live', look: 'bg-green-100 text-green-900' } : { text: 'Live · sold out', look: 'bg-red-100 text-red-900' };
}

// "24 in stock · S 4, M 10, L 10", or by color when it comes in colors.
export function stockText(p) {
  const by = new Map();
  for (const s of p.sizes) { const k = s.color || s.label; if (k) by.set(k, (by.get(k) || 0) + s.stock); }
  const total = `${stockOf(p)} in stock`;
  return by.size ? `${total} · ${[...by].map(([k, n]) => `${k} ${n}`).join(', ')}` : total;
}

let made = 0;
const option = (name) => ({ key: `o${++made}`, name });
const EMPTY = { id: null, stock: '', seen: 0 };

// The form: everything as typed. `colors` and `sizes` are what a buyer picks
// from ([] = it doesn't come in them), and `cells` the stock of each color in
// each size. A cell remembers the stock it was shown with (`seen`), so saving
// sends a change and not a stale total.
export function formOf(p) {
  const list = (of) => [...new Set((p?.sizes || []).map(of).filter(Boolean))].map(option);
  const colors = list((s) => s.color);
  const sizes = list((s) => s.label);
  const cells = {};
  for (const s of p?.sizes || []) {
    const key = cellKey(colors.find((c) => c.name === s.color), sizes.find((x) => x.name === s.label));
    cells[key] = { id: s.id, stock: String(s.stock), seen: s.stock };
  }
  return {
    name: p?.name || '',
    brand: p?.brand || MERCH_BRANDS[0],
    price: p?.price != null ? String(p.price) : '',
    description: p?.description || '',
    photos: p?.photos || [],
    colors, sizes, cells,
  };
}

const cellKey = (color, size) => `${color?.key || ''}|${size?.key || ''}`;
export const cellOf = (form, color, size) => form.cells[cellKey(color, size)] || EMPTY;
export const setStock = (form, color, size, stock) => ({
  ...form, cells: { ...form.cells, [cellKey(color, size)]: { ...cellOf(form, color, size), stock } },
});
// The grid's rows (sizes) and columns (colors); null = the only one.
export const rowsOf = (form) => (form.sizes.length ? form.sizes : [null]);
export const columnsOf = (form) => (form.colors.length ? form.colors : [null]);
const allCells = (form) => columnsOf(form).flatMap((color) => rowsOf(form).map((size) => ({ color, size, ...cellOf(form, color, size) })));
export const formStock = (form) => allCells(form).reduce((n, c) => n + (Number(c.stock) || 0), 0);

// what: 'colors' | 'sizes'. The first one takes over the stock that's there
// (and taking the last one away gives it back); name '' = one to type.
const across = (form, what, from, to) => {
  const cells = { ...form.cells };
  const others = what === 'colors' ? rowsOf(form) : columnsOf(form);
  for (const o of others) {
    const key = (x) => (what === 'colors' ? cellKey(x, o) : cellKey(o, x));
    if (cells[key(from)]) { cells[key(to)] = cells[key(from)]; delete cells[key(from)]; }
  }
  return cells;
};
export function addOption(form, what, name) {
  const o = option(name);
  return { ...form, [what]: [...form[what], o], cells: form[what].length ? form.cells : across(form, what, null, o) };
}
export function removeOption(form, what, o) {
  const left = form[what].filter((x) => x.key !== o.key);
  return { ...form, [what]: left, cells: left.length ? form.cells : across(form, what, o, null) };
}
export const renameOption = (form, what, o, name) => ({ ...form, [what]: form[what].map((x) => (x.key === o.key ? { ...x, name } : x)) });
export const hasRoomFor = (form, what) => (form[what].length + 1) * (what === 'colors' ? rowsOf(form) : columnsOf(form)).length <= MAX_STOCKS;

// What's wrong with it, or null.
export function formProblem(form) {
  if (!form.name.trim()) return 'Give it a name';
  if (form.price.trim() && !(Number(form.price) >= 0)) return 'That price isn\'t a number';
  for (const [list, one] of [[form.colors, 'color'], [form.sizes, 'size']]) {
    const names = list.map((o) => o.name.trim().toLowerCase());
    if (names.some((n) => !n)) return `Every ${one} needs a name`;
    if (new Set(names).size !== names.length) return `Two ${one}s have the same name`;
  }
  if (allCells(form).some((c) => c.stock.trim() && !/^\d+$/.test(c.stock.trim()))) return 'Stock has to be a whole number';
  return null;
}

export const forSaving = (form) => ({
  name: form.name, brand: form.brand, description: form.description, photos: form.photos,
  price: form.price.trim() ? Number(form.price) : null,
  sizes: allCells(form).map((c) => ({ id: c.id, color: c.color?.name || '', label: c.size?.name || '', stock: Number(c.stock || 0), seen: c.seen })),
});

export const sameForm = (a, b) => JSON.stringify(forSaving(a)) === JSON.stringify(forSaving(b));
