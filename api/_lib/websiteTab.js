// The For Sale tab's Website list has its own tabs (BAE —
// src/forsale/websiteTabs.js). The top row is the type of plant, read off its
// variety: nothing to store. Under Anthurium are Equator, Florain, Sunny Spot,
// BoyGardening and Others; those can be picked by hand, and the pick rides in
// listingDetails.websiteTab: no migration. pool-set is the only thing that
// writes it. The listing on the store carries both as its Species and Brand
// (speciesOf / brandOf below, sent by shopify.js).
import { supabase } from './supabase.js';

// Keep both in step with src/forsale/websiteTabs.js.
export const ANTHURIUM_TABS = ['equator', 'florain', 'sunnyspot', 'boygardening', 'other'];
export const isAnthurium = (row) => /^\s*anthurium/i.test(row?.variety || '');

// What the store calls them: Species is the type of plant, Brand the group —
// theBAE for Others (operator, 2026-12-25). Spelled as thebae.live spells
// them: its pages pick plants by these words.
const SPECIES = ['Anthurium', 'Begonia', 'Philodendron', 'Monstera', 'Alocasia'];
const BRANDS = { equator: 'Equator', florain: 'Florain', sunnyspot: 'Sunnyspot', boygardening: 'BoyGardening', other: 'theBAE' };
const FROM = { equator: /\bequator/i, florain: /\bflor(ai|ia)n\b/i, sunnyspot: /\bsunny\s*spot\b/i, boygardening: /\b(boy\s*gardening|nigel\s+con)\b/i };
export const LABELS = [...SPECIES, ...Object.values(BRANDS)];

export function speciesOf(row) {
  const v = String(row?.variety || '').trim();
  return SPECIES.find((s) => v.toLowerCase().startsWith(s.toLowerCase())) || v;
}
// Picked by hand (anthuriums), else its supplier or consignment seller, else
// theBAE. sellerById: Map of the brand's sellers.
export function brandOf(row, sellerById) {
  const byHand = isAnthurium(row) ? BRANDS[plain(row.listingDetails).websiteTab] : null;
  if (byHand) return byHand;
  const from = [row?.source, sellerById?.get(row?.sellerId)?.name].map((s) => String(s || ''));
  const id = Object.keys(FROM).find((k) => from.some((s) => FROM[k].test(s)));
  return BRANDS[id || 'other'];
}

const plain = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
const fail = (status, message) => { const e = new Error(message); e.status = status; return e; };

// Put the anthuriums among these plants (full rows) in a tab — the other
// types have none to pick — keeping the rest of their listing details: the
// listing name, the CEO's check. Each write is guarded on the row as read: a
// name or a check saved in between is read again, not lost.
export async function writeWebsiteTab(brandId, rows, tab, user) {
  const put = async (row) => {
    let r = row;
    for (let attempt = 0; attempt < 4; attempt++) {
      const d = plain(r.listingDetails);
      if (d.websiteTab === tab) return;
      let q = supabase.from('inventory_items')
        .update({ listingDetails: { ...d, websiteTab: tab }, modifiedAt: new Date().toISOString(), modifiedBy: user.displayName })
        .eq('brandId', brandId).eq('id', r.id);
      q = r.modifiedAt ? q.eq('modifiedAt', r.modifiedAt) : q.is('modifiedAt', null);
      const { data, error } = await q.select('id');
      if (error) throw fail(500, error.message);
      if (data?.length) return;
      const { data: now, error: rErr } = await supabase.from('inventory_items')
        .select('id, sku, "listingDetails", "modifiedAt"').eq('brandId', brandId).eq('id', r.id).maybeSingle();
      if (rErr) throw fail(500, rErr.message);
      if (!now) return;   // gone meanwhile — pool-set reports it as skipped
      r = now;
    }
    throw fail(409, `${r.sku || 'A plant'} is being changed on another screen — try again`);
  };
  const mine = rows.filter(isAnthurium);
  for (let k = 0; k < mine.length; k += 10) await Promise.all(mine.slice(k, k + 10).map(put));
}

// The generic save (POST /api/items) sends whole rows from the client's copy,
// and a copy from before the plant was put in its tab would drop it — the
// plant would quietly fall back to Others. So a save never changes the
// tab: what's stored goes back in, and a stale one is taken out. Changes the
// rows in place; if the stored tabs can't be read they're left as sent.
export async function keepWebsiteTabs(brandId, updates) {
  const saving = (updates || []).filter((u) => 'listingDetails' in u);
  const stored = new Map();
  for (let k = 0; k < saving.length; k += 200) {
    const { data, error } = await supabase.from('inventory_items').select('id, "listingDetails"')
      .eq('brandId', brandId).in('id', saving.slice(k, k + 200).map((u) => u.id))
      .not('listingDetails->>websiteTab', 'is', null);
    if (error) return;
    for (const r of data || []) stored.set(r.id, r.listingDetails.websiteTab);
  }
  for (const u of saving) {
    const tab = stored.get(u.id);
    if (tab) u.listingDetails = { ...plain(u.listingDetails), websiteTab: tab };
    else if ('websiteTab' in plain(u.listingDetails)) {
      const { websiteTab: _stale, ...rest } = u.listingDetails;
      u.listingDetails = rest;
    }
  }
}
