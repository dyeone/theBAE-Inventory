import { useState } from 'react';
import { Check, Globe, Loader2 } from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { listingName } from './bulkEdit.js';
import { money, photosOf, videosOf } from './pools.js';
import { isUp } from './publish.js';

// Confirm plants for the website (operator, 2026-12-25: "everything need to be
// manually confirmed then be live on website"). Every plant that's ready —
// not up yet, or up with changes the store doesn't have — with exactly what
// buyers will see. Nothing is ticked for them unless they picked the plants
// themselves (picked: ids); only ticked ones go up.
// labelsOf(item): { species, brand } or null. onPublish(items) → true when done.
export function PublishSheet({ items, picked, labelsOf, onPublish, onClose }) {
  const [ticked, setTicked] = useState(() => new Set(picked || []));
  const [busy, setBusy] = useState(false);
  const list = items.filter((i) => ticked.has(i.id));
  const all = items.length > 0 && list.length === items.length;
  const toggle = (id) => setTicked((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const publish = async () => {
    if (busy || !list.length) return;
    setBusy(true);
    try {
      if (await onPublish(list)) onClose(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Confirm for the website" onClose={() => { if (!busy) onClose(false); }} size="lg">
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm">
          <p className="flex-1 text-gray-600">Check each plant and tick it. Only ticked plants go on the website.</p>
          {items.length > 1 && (
            <button type="button" disabled={busy} onClick={() => setTicked(all ? new Set() : new Set(items.map((i) => i.id)))} className="shrink-0 text-xs font-semibold text-gray-700 underline">
              {all ? 'Untick all' : `Tick all ${items.length}`}
            </button>
          )}
        </div>
        <ul className="space-y-1.5">
          {items.map((i) => {
            const on = ticked.has(i.id);
            const labels = labelsOf(i);
            const photos = photosOf(i);
            const videos = videosOf(i).length;
            return (
              <li key={i.id}>
                <button
                  type="button" disabled={busy} onClick={() => toggle(i.id)} aria-pressed={on}
                  className={`w-full flex items-center gap-3 p-2 rounded-xl border-2 text-left disabled:opacity-60 ${on ? 'border-emerald-500 bg-emerald-50' : 'border-gray-200 bg-white active:bg-gray-50'}`}
                >
                  <img src={photos[0]} alt="" loading="lazy" className="w-16 h-16 rounded-lg object-cover bg-gray-100 shrink-0" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold text-gray-900 line-clamp-2">
                      <span className="font-mono">{i.saleCode}</span> {listingName(i)}
                    </span>
                    <span className="block text-sm text-gray-900">
                      {money(i.listingPrice)}
                      {labels && <span className="text-gray-600"> · {[labels.species, labels.brand].filter(Boolean).join(' · ')}</span>}
                    </span>
                    <span className="block text-[11px] text-gray-500">
                      {photos.length} photo{photos.length === 1 ? '' : 's'}{videos ? ` · ${videos} video${videos === 1 ? '' : 's'}` : ''}
                      {isUp(i) && <span className="font-semibold text-amber-700"> · already live, has changes</span>}
                    </span>
                  </span>
                  <span className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 ${on ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-gray-300'}`}>
                    {on && <Check className="w-4 h-4" strokeWidth={3} />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="sticky bottom-0 -mx-4 sm:-mx-5 -mb-4 sm:-mb-5 px-4 sm:px-5 py-3 bg-white border-t border-gray-200">
          <button
            type="button" onClick={publish} disabled={busy || !list.length}
            className="w-full py-3 rounded-xl bg-emerald-600 active:bg-emerald-700 text-white font-semibold disabled:opacity-40 flex items-center justify-center gap-2"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
            {busy ? 'Putting them on the website…' : list.length ? `Confirm ${list.length} — go live` : 'Tick plants to confirm'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
