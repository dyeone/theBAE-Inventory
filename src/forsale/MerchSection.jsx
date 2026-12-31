import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ImageOff, Loader2, Plus, RefreshCw } from 'lucide-react';
import { api } from '../api.js';
import { money } from './pools.js';
import { MerchSheet } from './MerchSheet.jsx';
import { badgeOf, stockText } from './merch.js';

// The Merch tab of theBAE Website: shirts, mugs, stickers — things with stock
// rather than one-off plants (api/_lib/merch.js). Nothing here goes on the
// store, or changes there, until someone makes it live on the product. The CEO
// edits and makes live what's there; admins also add, take off and delete. onCount(n): how many there are, for the tab.
export function MerchSection({ isAdmin, showToast, onCount }) {
  const [products, setProducts] = useState(null);
  const [connected, setConnected] = useState(true);
  const [error, setError] = useState(null);
  const [stockError, setStockError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);   // a product's no | 'new'

  const load = useCallback(async ({ stock = false } = {}) => {
    try {
      const r = await api.merchList({ stock });
      setProducts(r.products);
      setConnected(r.connected);
      setError(null);
      if (stock) setStockError(r.stockError);
      return r.products;
    } catch (e) {
      setError(e.message || 'Could not load the merch');
      return null;
    }
  }, []);
  // What's saved here first, then what sold on the store meanwhile.
  const refresh = useCallback(async () => {
    if (await load()) await load({ stock: true });
    setLoading(false);
  }, [load]);
  useEffect(() => { Promise.resolve().then(refresh); }, [refresh]);

  const n = products?.length;
  useEffect(() => { if (n != null) onCount(n); }, [n, onCount]);

  const onSaved = (p) => setProducts((cur) => {
    const list = cur || [];
    return list.some((x) => x.no === p.no) ? list.map((x) => (x.no === p.no ? p : x)) : [p, ...list];
  });
  const onDeleted = (no) => setProducts((cur) => (cur || []).filter((x) => x.no !== no));
  const product = open === 'new' ? null : products?.find((p) => p.no === open);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {isAdmin && (
          <button
            type="button" onClick={() => setOpen('new')} disabled={!products}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 active:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-40"
          >
            <Plus className="w-4 h-4" /> New merch
          </button>
        )}
        <button
          type="button" onClick={() => { setLoading(true); refresh(); }} disabled={loading} title="See what sold on the website"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-800 active:bg-gray-100 disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh stock
        </button>
      </div>

      {!connected && <Note>The website (Shopify) isn't connected, so merch can be saved here but not made live.</Note>}
      {error && <Note>{error}</Note>}
      {stockError && <Note>Couldn't read the stock from Shopify, so these numbers may be old: {stockError}</Note>}

      {!products ? (
        !error && <div className="py-10 flex justify-center text-gray-400"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : !products.length ? (
        <div className="text-center text-sm text-gray-500 bg-white border border-dashed border-gray-200 rounded-2xl py-10 px-4">
          {isAdmin ? 'No merch yet. Tap New merch to add a shirt, a mug, stickers…' : 'No merch yet. An admin adds it.'}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5">
          {products.map((p) => <MerchCard key={p.no} product={p} onClick={() => setOpen(p.no)} />)}
        </div>
      )}

      {(open === 'new' || product) && (
        <MerchSheet
          key={open} product={product} isAdmin={isAdmin} connected={connected} showToast={showToast}
          onSaved={onSaved} onDeleted={onDeleted} onReload={load} onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function Note({ children }) {
  return (
    <div className="flex gap-2 items-start bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3 py-2.5 text-sm">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

function MerchCard({ product: p, onClick }) {
  const badge = badgeOf(p);
  return (
    <button type="button" onClick={onClick} className="flex flex-col text-left bg-white border border-gray-200 rounded-2xl overflow-hidden active:bg-gray-50">
      <span className="relative block w-full aspect-square bg-gray-100">
        {p.photos[0]
          ? <img src={p.photos[0]} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
          : <span className="absolute inset-0 flex items-center justify-center text-gray-300"><ImageOff className="w-8 h-8" /></span>}
        <span className={`absolute top-1.5 left-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold ${badge.look}`}>{badge.text}</span>
      </span>
      <span className="block p-2.5 space-y-0.5">
        <span className="block text-sm font-semibold text-gray-900 line-clamp-2">{p.name}</span>
        <span className="block text-sm text-gray-900">{money(p.price)} <span className="text-gray-500">· {p.brand}</span></span>
        <span className="block text-xs text-gray-500">{stockText(p)}</span>
        {p.error && <span className="block text-xs text-red-700 line-clamp-2">{p.error}</span>}
      </span>
    </button>
  );
}
