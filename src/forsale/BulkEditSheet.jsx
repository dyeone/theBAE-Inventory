import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { api } from '../api.js';
import { photosOf } from './pools.js';
import { savedRow } from './stock.js';
import { draftOf, readPrice, bulkChanges, isEdited } from './bulkEdit.js';

const CHUNK = 50;

// Select plants → Edit: price, quantity, listing name and team note for each, in one
// list (src/forsale/bulkEdit.js). "Set every price" fills the price boxes;
// nothing saves until Save. A website plant's listing keeps what was last
// confirmed; the server marks it as changed (onSaved asks for that at once).
// onClose(true) after everything saved; onClose() when closed without.
export function BulkEditSheet({ items, notesOn, showToast, onMerged, onSaved, onClose }) {
  const [drafts, setDrafts] = useState(() => new Map(items.map((i) => [i.id, draftOf(i)])));
  const [every, setEvery] = useState('');
  const [busy, setBusy] = useState(false);
  const opts = { notesOn };

  const { rows, errors } = useMemo(() => bulkChanges(items, drafts, { notesOn }), [items, drafts, notesOn]);
  const errorBy = useMemo(() => new Map(errors.map((e) => [e.id, e])), [errors]);

  const setField = (id, k, v) => setDrafts((cur) => {
    const next = new Map(cur);
    next.set(id, { ...next.get(id), [k]: v });
    return next;
  });

  const applyEvery = () => {
    const p = readPrice(every);
    if (p === '' || Number.isNaN(p)) { showToast('Type a price above $0 first', 'error'); return; }
    setDrafts((cur) => new Map([...cur].map(([id, d]) => [id, { ...d, price: String(p) }])));
  };

  const close = () => {
    if (busy) return;
    if (rows.length && !window.confirm(`Throw away ${rows.length} unsaved change${rows.length === 1 ? '' : 's'}?`)) return;
    onClose(false);
  };

  const save = async () => {
    if (busy || !rows.length) return;
    if (errors.length) {
      const e = errors[0];
      const it = items.find((i) => i.id === e.id);
      showToast(`${it?.saleCode || it?.sku || 'A plant'} ${e.reason}`, 'error');
      return;
    }
    setBusy(true);
    const done = [];
    try {
      for (let k = 0; k < rows.length; k += CHUNK) {
        const part = rows.slice(k, k + CHUNK);
        await api.upsertItems(part);
        done.push(...part);
        onMerged(part.map(savedRow));
      }
      showToast(`Saved ${done.length} plant${done.length === 1 ? '' : 's'}`);
      onSaved?.(done.map((r) => r.id));
      onClose(true);
    } catch (err) {
      if (done.length) onSaved?.(done.map((r) => r.id));
      const msg = /staffNote/.test(err.message || '') ? 'Notes need migration 0055 — run it in the Supabase SQL editor first' : (err.message || 'Could not save');
      showToast(done.length ? `Saved ${done.length} of ${rows.length} — ${msg}` : msg, 'error');
      // What's saved now matches its boxes; the rest stay to try again.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Edit ${items.length} plant${items.length === 1 ? '' : 's'}`} onClose={close} size="lg">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2">
          <span className="text-sm text-gray-700">Set every price to</span>
          <div className="relative w-28">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
            <input
              value={every} onChange={(e) => setEvery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') applyEvery(); }}
              inputMode="decimal" placeholder="0" aria-label="Price for every plant" className="input pl-6 text-base py-1.5"
            />
          </div>
          <button type="button" onClick={applyEvery} className="px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800 active:bg-gray-100">
            Fill in
          </button>
        </div>

        <div className="border border-gray-200 rounded-xl divide-y divide-gray-100">
          {items.map((i) => {
            const d = drafts.get(i.id);
            const err = errorBy.get(i.id);
            const edited = isEdited(i, d, opts);
            const cover = photosOf(i)[0];
            return (
              <div key={i.id} className={`flex gap-2.5 p-2.5 ${edited ? 'bg-amber-50 ring-1 ring-inset ring-amber-300' : ''}`}>
                {cover
                  ? <img src={cover} alt="" loading="lazy" className="w-14 h-14 rounded-lg object-cover shrink-0" />
                  : <div className="w-14 h-14 rounded-lg bg-gray-100 shrink-0" />}
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2">
                    {i.saleCode && <span className="shrink-0 px-1.5 py-0.5 rounded bg-gray-900 text-white font-mono font-bold text-xs">{i.saleCode}</span>}
                    <input
                      value={d.title} onChange={(e) => setField(i.id, 'title', e.target.value)} maxLength={120}
                      placeholder={i.name || 'Listing name'} aria-label={`Listing name of ${i.saleCode || i.sku}`}
                      className="input text-sm py-1.5 flex-1 min-w-0"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative w-28 shrink-0">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                      <input
                        value={d.price} onChange={(e) => setField(i.id, 'price', e.target.value)}
                        inputMode="decimal" placeholder="Price" aria-label={`Price of ${i.saleCode || i.sku}`}
                        className={`input pl-6 text-sm py-1.5 ${err?.field === 'price' ? 'border-red-400 bg-red-50' : ''}`}
                      />
                    </div>
                    <label className="relative w-20 shrink-0">
                      <span className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-500 text-xs">Qty</span>
                      <input
                        value={d.quantity} onChange={(e) => setField(i.id, 'quantity', e.target.value)}
                        inputMode="numeric" aria-label={`Quantity of ${i.saleCode || i.sku}`}
                        className={`input pl-8 text-sm py-1.5 ${err?.field === 'quantity' ? 'border-red-400 bg-red-50' : ''}`}
                      />
                    </label>
                    {notesOn ? (
                      <input
                        value={d.note} onChange={(e) => setField(i.id, 'note', e.target.value)} maxLength={1000}
                        placeholder="Team note" aria-label={`Team note on ${i.saleCode || i.sku}`}
                        className="input text-sm py-1.5 flex-1 basis-40 min-w-0"
                      />
                    ) : <span className="text-[11px] font-mono text-gray-400 truncate">{i.sku}</span>}
                  </div>
                  {err && <div className="text-[11px] text-red-700">{err.reason}</div>}
                </div>
              </div>
            );
          })}
        </div>

        <div className="sticky bottom-0 -mx-4 sm:-mx-5 -mb-4 sm:-mb-5 px-4 sm:px-5 py-3 bg-white border-t border-gray-200 space-y-1.5">
          <button
            type="button" onClick={save} disabled={busy || !rows.length || errors.length > 0}
            className="w-full py-3 rounded-xl bg-emerald-600 active:bg-emerald-700 text-white font-semibold disabled:opacity-40 flex items-center justify-center gap-2"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {errors.length ? `Fix ${errors.length} price${errors.length === 1 ? '' : 's'} or quantit${errors.length === 1 ? 'y' : 'ies'} first`
              : rows.length ? `Save ${rows.length} change${rows.length === 1 ? '' : 's'}` : 'No changes yet'}
          </button>
          <p className="text-[11px] text-gray-500 text-center">
            Price, quantity and name are for the listings (website and Palmstreet CSV); on the website they change once you confirm — a lower quantity right away. The team note is never shown to buyers.
          </p>
        </div>
      </div>
    </Modal>
  );
}
