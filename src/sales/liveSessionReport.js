// Lives started from the scan screen ("Start Live Mode") for brands in
// LIVE_SESSION_BRANDS: each is its own sale event and every plant listed is
// recorded (api/_lib/liveSession.js — keep the brand list identical). This
// file turns a recorded live + what its plants sold for into the report.
// Pure, no React: used by LiveReport.jsx and the node tests.

export const LIVE_SESSION_BRANDS = new Set(['bae-gin']);
export const PACE_BUCKET_MS = 15 * 60_000;

const SOLD = new Set(['sold', 'shipped', 'delivered']);
// Validate Sales stamps soldAt with the orders file's date (often date-only,
// i.e. UTC midnight), so a sale counts for this live within a day and a half
// either side of it — not when the plant sold at a later live.
const SOLD_SLACK_MS = 36 * 3600_000;

export const MODE_LABEL = { auction: 'Auction', buy_now: 'Buy Now', give_away: 'Giveaway' };

// "Live Tue Dec 23, 2:05 PM" in the operator's own time zone.
export function liveSaleName(d = new Date()) {
  const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '');
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `Live ${day}, ${time}`;
}

export function localYmd(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const ms = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : null; };

// One row per plant (a plant listed twice — an auction re-run — is one row),
// plus the totals the report's tiles show.
export function computeSessionReport(session, items = [], now = Date.now()) {
  const scans = (session?.scans || [])
    .map(s => ({ ...s, t: ms(s?.at) }))
    .filter(s => s.sku && s.t != null)
    .sort((a, b) => a.t - b.t);
  const ended = !!session?.endedAt;
  const t0 = ms(session?.startedAt) ?? scans[0]?.t ?? null;
  const lastScan = scans.length ? scans[scans.length - 1].t : null;
  const tEnd = ended
    ? ms(session.endedAt)
    : Math.max(lastScan ?? 0, ms(session?.lastActivityAt) ?? 0, t0 ?? 0) || null;
  const durationMs = t0 != null && tEnd != null ? Math.max(0, tEnd - t0) : 0;
  const itemById = new Map((items || []).map(i => [i.id, i]));

  const byPlant = new Map();
  for (const s of scans) {
    const key = s.itemId || `sku:${s.sku}`;
    let p = byPlant.get(key);
    if (!p) {
      p = {
        key, itemId: s.itemId || null, sku: s.sku, name: s.name || '', variety: s.variety || '',
        firstAt: s.t, lastAt: s.t, listings: 0, mode: null, price: null,
        live: 0, failed: 0, pending: 0, forced: false, error: null,
      };
      byPlant.set(key, p);
    }
    p.listings += 1;
    p.lastAt = s.t;
    p.mode = s.mode || p.mode;
    if (s.price != null) p.price = s.price;
    if (s.forced) p.forced = true;
    if (s.state === 'live') p.live += 1;
    else if (s.state === 'failed') { p.failed += 1; p.error = s.error || p.error; }
    else p.pending += 1;
  }

  const rows = [...byPlant.values()].map(p => {
    const item = p.itemId ? itemById.get(p.itemId) : null;
    const soldAt = ms(item?.soldAt);
    const isSold = !!item && SOLD.has(item.status) && !item.deletedAt;
    const inWindow = soldAt == null
      || (t0 != null && tEnd != null && soldAt >= t0 - SOLD_SLACK_MS && soldAt <= tEnd + SOLD_SLACK_MS);
    let result;
    // Pushed even though it was already marked sold: that sale wasn't this live's.
    if (p.forced && isSold) result = 'already_sold';
    else if (isSold && inWindow) result = 'sold';
    else if (p.live === 0 && p.pending === 0 && p.failed > 0) result = 'failed';
    else if (p.live === 0 && p.pending > 0) result = 'pending';
    else result = 'unsold';
    const salePrice = result === 'sold' ? (Number(item.salePrice) || 0) : null;
    return { ...p, result, salePrice, buyer: result === 'sold' ? (item.buyerUsername || null) : null, status: item?.status || null };
  }).sort((a, b) => a.firstAt - b.firstAt);

  const sold = rows.filter(r => r.result === 'sold');
  const gross = Math.round(sold.reduce((sum, r) => sum + (r.salePrice || 0), 0) * 100) / 100;
  const paid = sold.filter(r => r.salePrice > 0);
  const listedOk = rows.filter(r => r.result !== 'failed' && r.result !== 'already_sold');
  const byMode = { auction: 0, buy_now: 0, give_away: 0 };
  for (const s of scans) if (s.mode && s.mode in byMode) byMode[s.mode] += 1;
  const hours = durationMs / 3.6e6;

  const buckets = [];
  if (t0 != null && tEnd != null) {
    const n = Math.max(1, Math.ceil(Math.max(durationMs, 1) / PACE_BUCKET_MS));
    for (let i = 0; i < n; i++) buckets.push({ t: t0 + i * PACE_BUCKET_MS, count: 0, gross: 0 });
    for (const s of scans) {
      const i = Math.min(n - 1, Math.max(0, Math.floor((s.t - t0) / PACE_BUCKET_MS)));
      buckets[i].count += 1;
    }
  }

  return {
    ended,
    t0,
    tEnd,
    durationMs,
    rows,
    plants: rows.length,                                       // every plant scanned
    listedPlants: rows.filter(r => r.result !== 'failed').length,   // ...that made it onto Palmstreet
    listings: scans.length,
    byMode,
    failedListings: scans.filter(s => s.state === 'failed').length,
    pendingListings: scans.filter(s => s.state !== 'live' && s.state !== 'failed').length,
    soldCount: sold.length,
    gross,
    avgPrice: paid.length ? Math.round((paid.reduce((a, r) => a + r.salePrice, 0) / paid.length) * 100) / 100 : null,
    sellThrough: listedOk.length ? sold.length / listedOk.length : null,
    listingsPerHour: hours >= 0.1 ? scans.length / hours : null,
    // Until the orders file is validated nothing reads as sold — say "not
    // recorded yet", not "not sold".
    salesRecorded: sold.length > 0 || rows.some(r => r.result === 'already_sold'),
    buckets,
    now,
  };
}

const RESULT_TEXT = {
  sold: 'Sold',
  unsold: 'Not sold',
  failed: 'Listing failed',
  pending: 'Still listing',
  already_sold: 'Was already sold',
};

export function resultText(row, salesRecorded) {
  if (row.result === 'unsold' && !salesRecorded) return 'No sale recorded yet';
  if (row.result === 'sold' && row.mode === 'give_away' && !row.salePrice) return 'Given away';
  return RESULT_TEXT[row.result] || row.result;
}

// The plant table as CSV (Excel opens it). Buyer handles only for admins.
export function sessionReportCsv(report, { showBuyers = true } = {}) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const time = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const head = ['Listed at', 'SKU', 'Plant', 'Variety', 'How', 'Listed price', 'Times listed', 'Result', 'Sold for'];
  if (showBuyers) head.push('Buyer');
  const lines = [head.map(esc).join(',')];
  for (const r of report.rows) {
    const cells = [
      time(r.firstAt), r.sku, r.name, r.variety, MODE_LABEL[r.mode] || '', r.price ?? '',
      r.listings, resultText(r, report.salesRecorded), r.salePrice ?? '',
    ];
    if (showBuyers) cells.push(r.buyer ? `@${r.buyer}` : '');
    lines.push(cells.map(esc).join(','));
  }
  return lines.join('\n') + '\n';
}
