// The Pre Sale lineup's order — one rule, shared by the tab and its tests.

// A plant's live lineup position (its lotNumber), or null if not yet numbered.
// lotNumber is stored as text, so parse it; only positive integers count.
export function lotNum(item) {
  const n = parseInt(item?.lotNumber, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Numbered plants first, in number order (that's the live lineup — 1..N).
// Un-numbered plants collect below in STAGING order: stagedAt (0042), the
// moment the plant joined the lineup, persisted across sessions and devices.
// Rows staged before the column existed read as epoch and keep the old
// placement (session rank — rank(id), -1 = staged before this session — then
// numeric-aware SKU order).
export function compareLineup(a, b, rank = () => -1) {
  const la = lotNum(a), lb = lotNum(b);
  if (la != null && lb != null) return la - lb;
  if (la != null) return -1;
  if (lb != null) return 1;
  const ta = a.stagedAt ? Date.parse(a.stagedAt) : 0;
  const tb = b.stagedAt ? Date.parse(b.stagedAt) : 0;
  if (ta !== tb) return ta - tb;
  const ra = rank(a.id), rb = rank(b.id);
  if (ra !== rb) return ra - rb;
  return (a.sku || '').localeCompare(b.sku || '', undefined, { numeric: true });
}

// New plants created straight into the lineup (New plant, a lineup sheet)
// join it NOW, like a scan: stamp stagedAt one millisecond apart in the order
// they were typed. Unstamped, they read as staged at epoch and sorted above
// every scanned plant — each New plant batch landed mid-list, after the
// earlier batches and before all the scans (2026-12-08).
export function stampStaged(payloads, now = Date.now()) {
  return payloads.map((p, idx) => (p.stagedAt ? p : { ...p, stagedAt: new Date(now + idx).toISOString() }));
}

// Renumber a whole lineup (2026-12-22, operator: "add the renumber all
// button") — the one exception to "numbers never change", for a lineup whose
// labels aren't printed and whose CSV isn't on Palmstreet yet. The order
// stays exactly as it is; only the numbers change: `start`, start+1, … down
// the list. `rows` are the lineup in order (compareLineup). `taken` maps a
// number to who else holds it (a sold plant, another sale this week): the
// new range must miss them all. Returns { patches (only rows whose number
// changes), first, last, clash: { n, why } | null } or { error }.
export function renumberPlan(rows, start, taken = new Map()) {
  const s = Number(start);
  if (!Number.isInteger(s) || s < 1) return { error: 'Enter a start number of 1 or more' };
  if (!rows.length) return { error: 'There are no plants to number' };
  const first = s, last = s + rows.length - 1;
  let clash = null;
  for (let n = first; n <= last && !clash; n++) if (taken.has(n)) clash = { n, why: taken.get(n) };
  const patches = rows
    .map((it, i) => ({ id: it.id, lotNumber: String(s + i) }))
    .filter((p, i) => lotNum(rows[i]) !== s + i);
  return { patches, first, last, clash };
}
