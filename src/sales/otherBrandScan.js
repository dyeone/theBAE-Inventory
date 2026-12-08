// Pre Sale scan of a SKU that isn't in this brand's list. The server lookup
// (items action=lookup) answers with `ours` — a plant of THIS brand the page
// hasn't loaded yet — or `item`, the other brand's plant with that SKU. A
// plant of the other brand is moved here (items action=transfer) and then
// staged, like the live scanner does — but only when the lineup would take
// it, so a plant is never moved just to be refused.
//
//   found      the lookup response ({ ours, item, brandName, transferable })
//   canMove    may this user move stock between brands (admins)
//   check      the tab's eligibleToAdd(item) → { ok, reason }
//
// → { kind: 'ours', item }            stage our own plant
//   { kind: 'move', item, from }      move it here, then stage it
//   { kind: 'blocked', message }      say why; nothing changes
//   { kind: 'none' }                  no plant with that SKU anywhere
export function otherBrandScan(found, { canMove = false, check = () => ({ ok: true }) } = {}) {
  if (found?.ours) return { kind: 'ours', item: found.ours };
  const item = found?.item;
  if (!item) return { kind: 'none' };
  const from = found.brandName || item.brandId || 'the other brand';
  const label = `${item.sku}${item.name ? ` (${item.name})` : ''}`;
  if (found.transferable === false) {
    const why = item.shipmentBoxId ? 'in a box there' : item.status;
    return { kind: 'blocked', message: `${label} is ${from}'s plant and can't move — it is ${why}` };
  }
  if (!canMove) return { kind: 'blocked', message: `${label} is ${from}'s plant — only an admin can move it to this brand` };
  // Judged as it will be once moved: un-staged (the move takes it out of
  // any lineup over there).
  const elig = check({ ...item, saleId: null });
  if (!elig.ok) return { kind: 'blocked', message: `${elig.reason} — left in ${from}` };
  return { kind: 'move', item, from };
}
