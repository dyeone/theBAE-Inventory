import { useState } from 'react';
import { AlertCircle, Plus, Trash2, Loader2, Sprout, UserPlus } from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { NewSellerForm } from './NewSellerForm.jsx';
import { nextSkuForCode, nextSkuForSeller } from '../constants.js';

// Intake a batch of plants INTO our inventory for one sale event. Each row
// becomes N inventory items (expanded by quantity), pre-attached to the sale
// (saleId), so they land straight in the event's lineup and Palmstreet export.
// Two modes:
//   seller set  — consignment: rows carry sellerId + commissionPct and the
//                 server mints <SELLERCODE>-<VARIETY>-<n> SKUs.
//   seller null — OUR OWN plants: quick-create with a Cost column instead of
//                 commission; normal <VARIETY>-<n> SKUs.
// The server assigns the authoritative SKU on save — the preview here is
// approximate.
//
// destination ('Palmstreet' / 'the website') instead of a sale: the For Sale
// tab's New plants (2026-12-18, operator: "here i need a place to add new
// plants"). The plants go in no event; the tab puts them in its list and
// codes them, so labels print from there (with the code), and whose plants
// they are is picked here (onSellerChange) — a seller who isn't on the list
// yet can be added right there (onSellerAdded). onIntake gets { media } — go on
// to their photos or not. destination can also be a function of the varieties
// in the rows: on the Website list the type of plant decides the tab a new
// plant lands in. startVariety: the variety rows start on (that tab's).
//
// We deliberately reuse the normal item shape (type:'plant', status:'available')
// rather than the 0032 'consigned' status: that status means WE handed a plant
// out; here plants are handed to US (or are ours to begin with).

function numOrNull(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

let ROW_SEQ = 0;
const newRow = (commissionPct, varietyId = '') => ({
  key: `r${ROW_SEQ++}`,
  varietyId,
  name: '',
  quantity: 1,
  listingPrice: '',
  grossCost: '',
  commissionPct: commissionPct ?? '',
});

const NEW_SELLER = '__new';
// One add at a time into For Sale: each plant's code is its own write.
const MAX_FOR_SALE = 100;

export function SellerIntakeModal({ seller = null, sale, destination: goesTo = '', startVariety = '', sellers = [], onSellerChange, onSellerAdded, onReloadSellers, varieties = [], existingItems = [], isBae = false, onIntake, onClose, showToast }) {
  const isOwn = !seller;
  const defPct = seller?.defaultCommissionPct ?? '';
  // BAE sells anthuriums — every row starts on the Anthurium variety (the
  // dropdown stays editable). Folia's mixed catalog keeps the explicit pick.
  const startOn = startVariety && varieties.find(v => (v.name || '').trim().toLowerCase() === startVariety.toLowerCase());
  const defaultVarietyId = startOn ? startOn.id : isBae
    ? (varieties.find(v => (v.code || '').toUpperCase() === 'ANT')
        ?? varieties.find(v => /^anthurium/i.test(v.name || '')))?.id ?? ''
    : '';
  const [rows, setRows] = useState([newRow(defPct, defaultVarietyId)]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // Print each new plant's label (SKU barcode) right after adding — the pots
  // need labels before they can be scanned again. Defaults on for our own
  // quick-create; consignment intake keeps its old no-print default.
  const [printAfter, setPrintAfter] = useState(isOwn);

  const patch = (key, p) => setRows(rs => rs.map(r => (r.key === key ? { ...r, ...p } : r)));
  const addRow = () => setRows(rs => [...rs, newRow(defPct, defaultVarietyId)]);
  const removeRow = (key) => setRows(rs => (rs.length > 1 ? rs.filter(r => r.key !== key) : rs));

  const varietyById = new Map(varieties.map(v => [v.id, v]));
  const destination = typeof goesTo === 'function' ? goesTo(rows.map(r => varietyById.get(r.varietyId)?.name).filter(Boolean)) : goesTo;
  const skuPreview = (row) => {
    const v = varietyById.get(row.varietyId);
    if (!v?.code) return '—';
    return (isOwn
      ? nextSkuForCode(v.code, existingItems)
      : nextSkuForSeller(seller?.code, v.code, existingItems)) || '—';
  };

  // Same-plant memory: if this plant was added by this name before (same
  // seller in consignment mode; our own stock in own mode), keep last time's
  // price — and, for our own plants, the cost. Runs when the name field is
  // left; never clobbers a value already typed in the row.
  const itemTs = (i) => Date.parse(i?.createdAt || '') || parseInt(i?.id, 10) || 0;
  const prefillFromHistory = (key, name) => {
    const q = (name || '').trim().toLowerCase();
    if (!q || (!isOwn && !seller?.id)) return;
    const prev = existingItems
      .filter(i => (isOwn ? !i.sellerId : i.sellerId === seller.id)
        && (i.name || '').trim().toLowerCase() === q
        && ((i.listingPrice != null && i.listingPrice !== '')
          || (isOwn && i.grossCost != null && i.grossCost !== '')))
      .sort((a, b) => itemTs(b) - itemTs(a))[0];
    if (!prev) return;
    setRows(rs => rs.map(r => {
      if (r.key !== key) return r;
      const next = { ...r };
      let kept = false;
      if (String(r.listingPrice ?? '').trim() === '' && prev.listingPrice != null && prev.listingPrice !== '') {
        next.listingPrice = String(prev.listingPrice); kept = true;
      }
      if (isOwn && String(r.grossCost ?? '').trim() === '' && prev.grossCost != null && prev.grossCost !== '') {
        next.grossCost = String(prev.grossCost); kept = true;
      }
      return kept ? { ...next, keptFrom: prev.sku } : r;
    }));
  };

  // Another owner: their commission, and no price or cost carried over from
  // the previous owner's plants.
  const [addingSeller, setAddingSeller] = useState(false);
  const pickSeller = (s) => {
    setRows(rs => rs.map(r => ({
      ...r,
      commissionPct: s?.defaultCommissionPct ?? '',
      ...(r.keptFrom ? { listingPrice: '', grossCost: '', keptFrom: null } : {}),
    })));
    onSellerChange(s);
  };

  const totalUnits = rows.reduce((n, r) => n + Math.max(1, parseInt(r.quantity, 10) || 1), 0);

  const submit = async ({ media = false } = {}) => {
    setErr('');
    // Half-typed seller: these plants would go in under the previous owner.
    if (addingSeller) return setErr('Save or cancel the new seller first');
    const prepared = [];
    for (const r of rows) {
      const v = varietyById.get(r.varietyId);
      if (!v) return setErr('Pick a variety for every row');
      const name = r.name.trim();
      if (!name) return setErr('Every row needs a plant/species name');
      const qty = Math.max(1, parseInt(r.quantity, 10) || 1);
      const cost = isOwn ? numOrNull(r.grossCost) : null;
      const base = {
        type: 'plant',
        variety: v.name,
        name,
        listingPrice: numOrNull(r.listingPrice),
        ...(destination ? {} : { saleId: sale.id, lotKind: 'sale' }),
        status: 'available',
        quantity: 1,
        // Consignment plants carry no cost of ours (the seller owns it —
        // commission is the economics). Our own plants record the cost the
        // operator typed; the quick flow doesn't split gross vs net.
        ...(isOwn
          ? { grossCost: cost, cost, netCost: cost }
          : { sellerId: seller.id, commissionPct: numOrNull(r.commissionPct), grossCost: 0, netCost: 0 }),
      };
      for (let i = 0; i < qty; i++) prepared.push({ ...base });
    }
    if (prepared.length === 0) return setErr('Nothing to intake');
    if (destination && prepared.length > MAX_FOR_SALE) return setErr(`Add up to ${MAX_FOR_SALE} plants at a time`);
    setBusy(media ? 'media' : 'plain');
    try {
      await onIntake(prepared, destination ? { media } : { print: printAfter });
      // The For Sale tab says it itself, with the codes.
      if (!destination) showToast?.(`Added ${prepared.length} plant${prepared.length === 1 ? '' : 's'}${seller ? ` for ${seller.name}` : ''}`);
      onClose();
    } catch (e) {
      setErr(e.message || 'Intake failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={destination ? `New plants → ${destination}` : isOwn ? `Add our plants → ${sale?.name || 'sale'}` : `Add ${seller?.name || 'seller'}'s plants → ${sale?.name || 'sale'}`} onClose={onClose} size="xl">
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-xs text-gray-500 bg-emerald-50/60 rounded-lg px-3 py-2">
          <Sprout className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          {destination ? (
            <>New plants are created in the inventory with auto-assigned SKUs, go straight to {destination} and each get a code for their tag. For plants already in the inventory, use &ldquo;Scan plants&rdquo;.</>
          ) : isOwn ? (
            <>New plants are created in our inventory with auto-assigned SKUs and staged straight into this event.</>
          ) : (
            <>Plants are added to our inventory tagged to <span className="font-medium text-gray-700">{seller?.name}</span>
            {' '}(code <span className="font-mono">{seller?.code}</span>) and staged into this event. Labels &amp; SKUs carry the seller.</>
          )}
        </div>

        {err && (
          <div className="flex items-center gap-2 bg-red-50 text-red-700 text-xs px-3 py-2 rounded-lg">
            <AlertCircle className="w-4 h-4 flex-shrink-0" /> {err}
          </div>
        )}

        {destination && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
            <label className="flex items-center gap-2 flex-1 sm:flex-none min-w-0">
              <span className="shrink-0">Whose plants</span>
              <select
                value={seller?.id || ''} disabled={addingSeller || !!busy}
                onChange={(e) => (e.target.value === NEW_SELLER ? setAddingSeller(true) : pickSeller(sellers.find(x => x.id === e.target.value) || null))}
                className="input w-auto flex-1 sm:flex-none min-w-0"
              >
                <option value="">Ours</option>
                {sellers.map(s => <option key={s.id} value={s.id}>{s.name}{s.code ? ` (${s.code})` : ''} — consignment</option>)}
                <option value={NEW_SELLER}>+ New seller…</option>
              </select>
            </label>
            {!addingSeller && (
              <button
                type="button" onClick={() => setAddingSeller(true)} disabled={!!busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 font-medium text-amber-700 hover:bg-amber-50 rounded-lg disabled:opacity-40"
              >
                <UserPlus className="w-4 h-4" /> New seller
              </button>
            )}
          </div>
        )}
        {destination && addingSeller && (
          <NewSellerForm
            sellers={sellers}
            onAdded={(s) => {
              onSellerAdded(s);
              pickSeller(s);
              setAddingSeller(false);
              setErr('');
              showToast?.(`Seller ${s.name} (${s.code}) added`);
            }}
            onReload={onReloadSellers}
            onCancel={() => { setAddingSeller(false); setErr(''); }}
          />
        )}

        <div className="space-y-2">
          {/* Header (sm+) */}
          <div className="hidden sm:grid grid-cols-[1.4fr_1.4fr_0.6fr_0.8fr_0.7fr_auto] gap-2 px-1 text-[11px] font-semibold text-gray-500 uppercase tracking-wide">
            <span>Variety</span><span>Plant / species</span><span>Qty</span><span>Price</span><span>{isOwn ? 'Cost' : 'Comm %'}</span><span />
          </div>
          {rows.map(r => (
            <div key={r.key} className="grid grid-cols-2 sm:grid-cols-[1.4fr_1.4fr_0.6fr_0.8fr_0.7fr_auto] gap-2 items-center">
              <select
                value={r.varietyId}
                onChange={(e) => patch(r.key, { varietyId: e.target.value })}
                className="input"
              >
                <option value="">Variety…</option>
                {varieties.map(v => <option key={v.id} value={v.id}>{v.name} ({v.code})</option>)}
              </select>
              <input
                type="text" value={r.name}
                onChange={(e) => patch(r.key, {
                  name: e.target.value,
                  // A price/cost this row only has because of the old name
                  // goes with it — the new name re-prefills on blur. Hand-
                  // typed values (no keptFrom) stay put.
                  ...(r.keptFrom ? { listingPrice: '', grossCost: '', keptFrom: null } : {}),
                })}
                onBlur={() => prefillFromHistory(r.key, r.name)}
                className="input" placeholder="e.g. warocqueanum"
              />
              <input
                type="number" min="1" value={r.quantity}
                onChange={(e) => patch(r.key, { quantity: e.target.value })}
                className="input" placeholder="1"
              />
              <input
                type="number" step="0.01" value={r.listingPrice}
                onChange={(e) => patch(r.key, { listingPrice: e.target.value })}
                className="input" placeholder="$"
              />
              {isOwn ? (
                <input
                  type="number" step="0.01" min="0" value={r.grossCost}
                  onChange={(e) => patch(r.key, { grossCost: e.target.value })}
                  className="input" placeholder="$ cost"
                />
              ) : (
                <input
                  type="number" step="1" min="0" max="100" value={r.commissionPct}
                  onChange={(e) => patch(r.key, { commissionPct: e.target.value })}
                  className="input" placeholder="%"
                />
              )}
              <div className="flex items-center gap-2 justify-end col-span-2 sm:col-span-1">
                <span className="text-[11px] font-mono text-gray-400 sm:hidden">≈ {skuPreview(r)}</span>
                <button
                  onClick={() => removeRow(r.key)}
                  disabled={rows.length === 1}
                  className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg disabled:opacity-30"
                  title="Remove row"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="hidden sm:block col-span-full text-[11px] -mt-1 pl-1">
                <span className="font-mono text-gray-400">≈ {skuPreview(r)}</span>
                {r.keptFrom && (
                  <span className="text-amber-700">
                    {' · '}
                    {[
                      String(r.listingPrice ?? '').trim() !== '' ? `$${r.listingPrice}` : null,
                      isOwn && String(r.grossCost ?? '').trim() !== '' ? `cost $${r.grossCost}` : null,
                    ].filter(Boolean).join(' / ')} kept from last time ({r.keptFrom})
                  </span>
                )}
              </div>
            </div>
          ))}
          <button
            onClick={addRow}
            className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50 rounded-lg"
          >
            <Plus className="w-4 h-4" /> Add another
          </button>
        </div>

        {destination ? (
          <div className="pt-3 border-t border-gray-100 space-y-2">
            <button
              type="button" onClick={() => submit({ media: true })} disabled={!!busy}
              className="w-full py-3 rounded-xl bg-emerald-600 active:bg-emerald-700 text-white font-semibold disabled:opacity-40 flex items-center justify-center gap-2"
            >
              {busy === 'media' && <Loader2 className="w-4 h-4 animate-spin" />}
              Add {totalUnits} to {destination} · next: photos &amp; video
            </button>
            <button
              type="button" onClick={() => submit()} disabled={!!busy}
              className="w-full text-xs text-gray-500 underline disabled:opacity-40 disabled:no-underline flex items-center justify-center gap-1.5"
            >
              {busy === 'plain' && <Loader2 className="w-3 h-3 animate-spin" />}
              Just add {totalUnits === 1 ? 'it' : 'them'} — photos later
            </button>
          </div>
        ) : (
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-100">
          <div className="flex items-center gap-4 min-w-0">
            <span className="text-sm text-gray-500 flex-shrink-0">{totalUnits} plant{totalUnits === 1 ? '' : 's'} to add</span>
            <label className="flex items-center gap-1.5 text-sm text-gray-700 cursor-pointer select-none" title="Each new plant's label (SKU barcode) prints right after adding">
              <input
                type="checkbox"
                checked={printAfter}
                onChange={(e) => setPrintAfter(e.target.checked)}
                className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500"
              />
              Print labels
            </label>
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} disabled={!!busy} className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg">
              Cancel
            </button>
            <button
              onClick={() => submit()} disabled={!!busy}
              className="flex items-center gap-1.5 px-5 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-lg disabled:bg-gray-300"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sprout className="w-4 h-4" />} Add to event
            </button>
          </div>
        </div>
        )}
      </div>
    </Modal>
  );
}
