// What became of the plants a wholesale order brought in, per order and per
// order line. Counts only — never a price or a cost.
//   sold    — sold, shipped or delivered
//   left    — still here to sell (available, acclimating, in a live or listed)
//   moved   — transferred to the other brand
//   removed — deleted, or a TC that was converted into a plant
//   received — what the consultant's percentage is of: everything but `moved`
const SOLD = new Set(['sold', 'shipped', 'delivered']);

export function tallySold(rows, brandId) {
  const progress = {};
  const lines = {};
  const at = (map, key) => map[key] || (map[key] = { received: 0, sold: 0, left: 0, moved: 0, removed: 0 });
  for (const { lineId, item, line } of rows) {
    if (!item || !line) continue;
    const kind = item.brandId !== brandId ? 'moved'
      : item.deletedAt || item.status === 'converted' ? 'removed'
      : SOLD.has(item.status) ? 'sold' : 'left';
    for (const t of [at(progress, line.purchaseOrderId), at(lines, lineId)]) {
      t[kind] += 1;
      if (kind !== 'moved') t.received += 1;
    }
  }
  return { progress, lines };
}
