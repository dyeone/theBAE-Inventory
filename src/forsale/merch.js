// How a merch product reads on screen, and its form (MerchSection, MerchSheet).
export const MERCH_BRANDS = ['theBAE', 'BoyGardening'];   // keep in step with api/_lib/merch.js
export const MAX_MERCH_PHOTOS = 10;
export const MAX_SIZES = 20;
export const COMMON_SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'];

export const stockOf = (p) => p.sizes.reduce((n, s) => n + s.stock, 0);

export function badgeOf(p) {
  if (p.state === 'new') return { text: 'Not live', look: 'bg-gray-900/75 text-white' };
  if (p.state === 'off') return { text: 'Taken off', look: 'bg-gray-900/75 text-white' };
  if (p.state === 'changed') return { text: 'Live · has changes', look: 'bg-amber-100 text-amber-900' };
  return stockOf(p) ? { text: 'Live', look: 'bg-green-100 text-green-900' } : { text: 'Live · sold out', look: 'bg-red-100 text-red-900' };
}

// "24 in stock · S 4, M 10, L 10"
export function stockText(p) {
  const total = `${stockOf(p)} in stock`;
  return p.sizes.some((s) => s.label) ? `${total} · ${p.sizes.map((s) => `${s.label} ${s.stock}`).join(', ')}` : total;
}

let made = 0;
const newSize = (label) => ({ key: `new-${++made}`, id: null, label, stock: '', seen: 0 });

// The form: everything as typed. A size remembers the stock it was shown
// with (`seen`), so saving sends a change and not a stale total.
export const formOf = (p) => ({
  name: p?.name || '',
  brand: p?.brand || MERCH_BRANDS[0],
  price: p?.price != null ? String(p.price) : '',
  description: p?.description || '',
  photos: p?.photos || [],
  sizes: p ? p.sizes.map((s) => ({ key: s.id, id: s.id, label: s.label, stock: String(s.stock), seen: s.stock })) : [newSize('')],
});

export const hasSizes = (form) => form.sizes.length > 1 || !!form.sizes[0].label || !!form.sizes[0].named;

// The first size takes over the one stock number; more are added after it.
// label '' = one to type.
export function addSize(form, label) {
  if (!hasSizes(form)) return { ...form, sizes: [{ ...form.sizes[0], label, named: true }] };
  return { ...form, sizes: [...form.sizes, { ...newSize(label), named: true }] };
}
// Taking away the last one leaves one stock number.
export function removeSize(form, key) {
  if (form.sizes.length > 1) return { ...form, sizes: form.sizes.filter((s) => s.key !== key) };
  return { ...form, sizes: [{ ...form.sizes[0], label: '', named: false }] };
}

// What's wrong with it, or null.
export function formProblem(form) {
  if (!form.name.trim()) return 'Give it a name';
  if (form.price.trim() && !(Number(form.price) >= 0)) return 'That price isn\'t a number';
  if (form.sizes.some((s) => s.stock.trim() && !/^\d+$/.test(s.stock.trim()))) return 'Stock has to be a whole number';
  if (hasSizes(form)) {
    const labels = form.sizes.map((s) => s.label.trim().toLowerCase());
    if (labels.some((l) => !l)) return 'Every size needs a name';
    if (new Set(labels).size !== labels.length) return 'Two sizes have the same name';
  }
  return null;
}

export const forSaving = (form) => ({
  name: form.name, brand: form.brand, description: form.description, photos: form.photos,
  price: form.price.trim() ? Number(form.price) : null,
  sizes: form.sizes.map((s) => ({ id: s.id, label: s.label, stock: Number(s.stock || 0), seen: s.seen })),
});

export const sameForm = (a, b) => JSON.stringify(forSaving(a)) === JSON.stringify(forSaving(b));
