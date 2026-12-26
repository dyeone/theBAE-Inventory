// The Website list's own tabs (2026-12-25, operator: "for sale tab, under
// website, add new tab as Equator, Florain, sunnyspot, other species"). BAE
// only. They sort the list in this app; a plant's listing on the store is the
// same whichever tab it's in.
//
// A plant put in a tab by hand stays there (listingDetails.websiteTab, which
// only pool-set writes — api/_lib/websiteTab.js). The rest sort themselves by
// where they came from: the supplier on the plant (`source`, from its
// purchase order) or its consignment seller. Anything that's from none of the
// three is in Other species, so every website plant is in exactly one tab.
import { details } from './bulkEdit.js';

// ids: keep in step with WEBSITE_TABS in api/_lib/websiteTab.js.
export const WEBSITE_TABS = [
  { id: 'equator', label: 'Equator', from: /\bequator/i },
  { id: 'florain', label: 'Florain', from: /\bflor(ai|ia)n\b/i },   // its orders are spelled both ways
  { id: 'sunnyspot', label: 'Sunny Spot', from: /\bsunny\s*spot\b/i },
  { id: 'other', label: 'Other species' },
];
export const websiteTab = (id) => WEBSITE_TABS.find((t) => t.id === id) || null;

// The tab a plant is in. sellerById: Map of the brand's consignment sellers.
export function websiteTabOf(item, sellerById) {
  const byHand = websiteTab(details(item).websiteTab);
  if (byHand) return byHand.id;
  const from = [item?.source, sellerById?.get(item?.sellerId)?.name].map((s) => String(s || ''));
  return WEBSITE_TABS.find((t) => t.from && from.some((s) => t.from.test(s)))?.id || 'other';
}

// How many of these plants each tab has: Map id → count.
export function websiteTabCounts(items, sellerById) {
  const n = new Map(WEBSITE_TABS.map((t) => [t.id, 0]));
  for (const i of items || []) { const id = websiteTabOf(i, sellerById); n.set(id, n.get(id) + 1); }
  return n;
}

// "Florain 6 · Other species 44" — the tabs these plants are in, in tab order.
export function websiteTabSummary(items, sellerById) {
  const n = websiteTabCounts(items, sellerById);
  return WEBSITE_TABS.filter((t) => n.get(t.id)).map((t) => `${t.label} ${n.get(t.id)}`).join(' · ');
}
