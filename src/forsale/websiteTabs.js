// The Website list's own tabs in the For Sale tab (BAE only). A plant's
// listing on the store carries them as its Species and Brand (speciesOf,
// brandOf). Two rows (2026-12-25, operator: "should be anthurium, begonia,
// philodendron, monstera, under anthurium there will be equator, florain,
// sunnyspot and others", then "also alocasia"; BoyGardening added 2026-12-28):
//
// PLANT_TABS — the type of plant, read off its variety, so nobody picks it.
// Types without a tab of their own (Hoya …) are in Other plants,
// which only shows while something's in it.
//
// ANTHURIUM_TABS — under Anthurium, by where the plant came from. One put in
// a tab by hand stays there (listingDetails.websiteTab, which only pool-set
// writes — api/_lib/websiteTab.js). The rest sort themselves by the supplier
// on the plant (`source`, from its purchase order) or its consignment seller;
// anything from none of them is in Others.
//
// So every website plant is in exactly one place.
import { details } from './bulkEdit.js';

export const PLANT_TABS = [
  { id: 'anthurium', label: 'Anthurium' },
  { id: 'begonia', label: 'Begonia' },
  { id: 'philodendron', label: 'Philodendron' },
  { id: 'monstera', label: 'Monstera' },
  { id: 'alocasia', label: 'Alocasia' },
  { id: 'rest', label: 'Other plants' },
];
// ids: keep in step with ANTHURIUM_TABS in api/_lib/websiteTab.js.
export const ANTHURIUM_TABS = [
  { id: 'equator', label: 'Equator', brand: 'Equator', from: /\bequator/i },
  { id: 'florain', label: 'Florain', brand: 'Florain', from: /\bflor(ai|ia)n\b/i },   // its orders are spelled both ways
  { id: 'sunnyspot', label: 'Sunny Spot', brand: 'Sunnyspot', from: /\bsunny\s*spot\b/i },   // brand: as thebae.live spells it
  { id: 'boygardening', label: 'BoyGardening', brand: 'BoyGardening', from: /\b(boy\s*gardening|nigel\s+con)\b/i },   // the brand, not the BoyGardening Website list; seller Nigel Con's plants are its (operator, 2026-12-28)
  { id: 'other', label: 'Others', brand: 'theBAE' },
];
const pick = (tabs, id) => tabs.find((t) => t.id === id) || null;

export function plantTabOf(item) {
  const type = String(item?.variety || '').trim().toLowerCase();
  return PLANT_TABS.find((t) => type.startsWith(t.id))?.id || 'rest';
}
export const isAnthurium = (item) => plantTabOf(item) === 'anthurium';

function groupOf(item, sellerById) {
  const byHand = isAnthurium(item) ? pick(ANTHURIUM_TABS, details(item).websiteTab) : null;
  if (byHand) return byHand;
  const from = [item?.source, sellerById?.get(item?.sellerId)?.name].map((s) => String(s || ''));
  return ANTHURIUM_TABS.find((t) => t.from && from.some((s) => t.from.test(s))) || pick(ANTHURIUM_TABS, 'other');
}
const anthuriumTabOf = (item, sellerById) => groupOf(item, sellerById).id;

// The Species and Brand its listing on the store carries. The server works
// them out the same way when it sends them (api/_lib/websiteTab.js).
export function speciesOf(item) {
  const type = plantTabOf(item);
  return type === 'rest' ? String(item?.variety || '').trim() : pick(PLANT_TABS, type).label;
}
export const brandOf = (item, sellerById) => groupOf(item, sellerById).brand;

// A tab: { plant, sub, label }. sub is null for a type without tabs under it,
// and for Anthurium's own All. null = no such tab (the whole list).
export function websiteTab(plantId, subId = null) {
  const plant = pick(PLANT_TABS, plantId);
  if (!plant) return null;
  const sub = plant.id === 'anthurium' ? pick(ANTHURIUM_TABS, subId) : null;
  return { plant: plant.id, sub: sub?.id || null, label: sub ? `${plant.label} › ${sub.label}` : plant.label };
}

// The tab a plant is in. sellerById: Map of the brand's consignment sellers.
export const websiteTabOf = (item, sellerById) =>
  websiteTab(plantTabOf(item), isAnthurium(item) ? anthuriumTabOf(item, sellerById) : null);

// Does this plant show while that tab is open (null = the whole list)?
export const isInTab = (item, tab, sellerById) =>
  !tab || (plantTabOf(item) === tab.plant && (!tab.sub || anthuriumTabOf(item, sellerById) === tab.sub));

// How many of these plants each tab has, both rows: Map id → count.
export function websiteTabCounts(items, sellerById) {
  const n = new Map([...PLANT_TABS, ...ANTHURIUM_TABS].map((t) => [t.id, 0]));
  const add = (id) => n.set(id, n.get(id) + 1);
  for (const i of items || []) {
    const at = websiteTabOf(i, sellerById);
    add(at.plant);
    if (at.sub) add(at.sub);
  }
  return n;
}

const list = (tabs, n, sep) => tabs.filter((t) => n.get(t.id)).map((t) => `${t.label} ${n.get(t.id)}`).join(sep);

// "Florain 6 · Others 44" — where the anthuriums among these plants go.
export const anthuriumSummary = (items, sellerById) => list(ANTHURIUM_TABS, websiteTabCounts(items, sellerById), ' · ');

// "Anthurium › Florain 6, Others 44 · Begonia 2" — where all of them go.
export function websiteTabSummary(items, sellerById) {
  const n = websiteTabCounts(items, sellerById);
  const anthurium = list(ANTHURIUM_TABS, n, ', ');
  return [anthurium && `Anthurium › ${anthurium}`, list(PLANT_TABS.slice(1), n, ' · ')].filter(Boolean).join(' · ');
}
