import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Search, X, Loader2, ChevronRight } from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { CameraScanner } from '../packing/CameraScanner.jsx';
import { isForSale, money } from './pools.js';
import { findBySaleCode } from './saleCode.js';

// Step 1 of adding plants: scan their tags (camera or the bench scanner) or
// search by SKU / name, collect a list, add them to the pool in one go —
// each gets its short code on the way in. Step 2 (MediaWalkthrough, opened by
// the tab) goes through them one by one for photos, video and price.
// target: the list they join — 'palmstreet', or 'website' (an admin adding
// on the Website tab: they go straight onto the website). webTab: the tab of
// that list that's open (websiteTabs.js), null = none; tabOf(item): the one a
// plant is in, or would go in (null for a brand without them). With one of
// the Anthurium tabs open, anthuriums go in it — ones on the website in
// another of them move here when they're scanned. Another type of plant still
// joins the website, in its own tab, and the sheet says so.
// The camera keeps going: after each tag it reopens for the next one (the
// scanner itself is one-shot — see CameraScanner) with the last result in a
// strip on top, until the person taps its X. startScanning (the tab's
// "Scan plants" button) opens it straight away on a phone/tablet; on a
// desktop the box is focused for the bench scanner instead.
const isTouch = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
const REOPEN_MS = 450;
export function AddPlantsSheet({ items, target = 'palmstreet', webTab = null, tabOf = null, startScanning = false, onAdd, onClose, showToast }) {
  const toWeb = target === 'website';
  const place = webTab?.label || (toWeb ? 'the website' : 'Palmstreet');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState([]);       // ids, newest first
  const [camera, setCamera] = useState(() => startScanning && isTouch());
  const [last, setLast] = useState(null);         // { tone: ok|info|error, text } — the last scan
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const reopenRef = useRef(0);
  useEffect(() => () => clearTimeout(reopenRef.current), []);

  const byId = useMemo(() => new Map((items || []).map((i) => [i.id, i])), [items]);

  // The bench scanner types into whatever has focus: focus the box on open
  // and after the camera closes — but not on a phone, where it would pop
  // the keyboard over the sheet.
  useEffect(() => {
    if (camera) return;
    if (!isTouch()) inputRef.current?.focus();
  }, [camera]);

  // The other Anthurium tab a plant would move here from ('' = it isn't).
  const movesFrom = (i) => {
    if (!webTab?.sub || i.salePool !== 'shopify') return '';
    const at = tabOf(i);
    return at.plant === webTab.plant && at.sub !== webTab.sub ? at.label : '';
  };
  // Another type of plant than the open tab's: where it goes ('' = in here).
  const goesTo = (i) => (webTab && tabOf(i).plant !== webTab.plant ? tabOf(i).label : '');

  // Why a plant can't be picked, or '' when it can.
  const blocker = (i) => {
    if (!isForSale(i)) return i.shipmentBoxId ? 'is in a shipping box' : `is ${i.status}`;
    if (i.salePool) {
      const onWeb = i.salePool === 'shopify';
      if (movesFrom(i)) return '';
      if (onWeb === toWeb) return toWeb ? `is already on the website${tabOf ? ` (${tabOf(i).label})` : ''}` : 'is already on the Palmstreet list';
      return onWeb ? 'is on the Website list — move it from there' : 'is on the Palmstreet list — move it from there';
    }
    return '';
  };

  // Pick one plant → the result line ({ tone, text }).
  const pick = (i) => {
    const why = blocker(i);
    if (why) return { tone: 'error', text: `${i.saleCode || i.sku} ${why}` };
    const n = picked.length + (picked.includes(i.id) ? 0 : 1);
    if (picked.includes(i.id)) return { tone: 'info', text: `${i.sku} is already picked · ${n} picked` };
    setPicked((p) => (p.includes(i.id) ? p : [i.id, ...p]));
    const from = movesFrom(i);
    const to = goesTo(i);
    return { tone: 'ok', text: `✓ ${i.sku}${i.name ? ` ${i.name}` : ''}${from ? ` · moves here from ${from}` : to ? ` · goes in ${to}` : ''} · ${n} picked` };
  };

  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    return (items || [])
      .filter((i) => isForSale(i))
      .filter((i) => [i.sku, i.name, i.variety, i.saleCode, i.listingDetails?.title]
        .some((f) => String(f || '').toLowerCase().includes(s)))
      .slice(0, 60);
  }, [items, q]);

  // A scan / Enter: exact SKU or plant code first, else (typed only — never
  // for a camera read) the only search hit.
  const resolve = (raw, { fromCamera = false } = {}) => {
    const s = String(raw || '').trim();
    if (!s) return;
    const lower = s.toLowerCase();
    const hit = (items || []).find((i) => !i.deletedAt && String(i.sku || '').toLowerCase() === lower)
      || findBySaleCode(items, s);
    const several = !hit && !fromCamera && matches.length > 1;
    const r = hit ? pick(hit)
      : (!fromCamera && matches.length === 1) ? pick(matches[0])
      : several ? { tone: 'info', text: `${matches.length} plants match "${s}" — tap the one you want` }
      : { tone: 'error', text: `No plant "${s}"` };
    setLast(r);
    if (fromCamera) return;
    // Picked → clear the box. Otherwise leave the text selected: the bench
    // scanner's next read replaces it instead of running onto the end.
    if (r.tone !== 'error' && !several) setQ('');
    else requestAnimationFrame(() => inputRef.current?.select());
  };
  const onCameraScan = (text) => {
    resolve(text, { fromCamera: true });
    clearTimeout(reopenRef.current);
    reopenRef.current = setTimeout(() => setCamera(true), REOPEN_MS);
  };
  const tapRow = (i) => {
    const r = pick(i);
    if (r.tone === 'error') showToast(r.text, 'error');
  };


  const add = async (media) => {
    if (!picked.length) return;
    setBusy(media ? 'media' : 'plain');
    try {
      const ok = await onAdd(picked, { media });
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  const pickedItems = picked.map((id) => byId.get(id)).filter(Boolean);
  // Nothing but moves from other Website tabs: no codes, tags or photos to do.
  const onlyMoves = pickedItems.length > 0 && pickedItems.every((i) => !!movesFrom(i));
  // Other types of plant among them, by the tab they go in: Map label → count.
  const elsewhere = pickedItems.map(goesTo).filter(Boolean).reduce((m, to) => m.set(to, (m.get(to) || 0) + 1), new Map());

  return (
    <Modal title={`Add plants to ${place}${webTab ? ' (website)' : ''}`} onClose={onClose} size="lg">
      <div className="space-y-3">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); resolve(q); } }}
              placeholder="Scan a tag, or type SKU / name"
              className="input pl-9 text-base"
              autoCapitalize="off" autoCorrect="off" spellCheck={false}
            />
          </div>
          <button
            type="button" onClick={() => { setLast(null); setCamera(true); }}
            className="px-3 rounded-lg bg-gray-900 text-white flex items-center gap-1.5 text-sm font-semibold"
          >
            <Camera className="w-4 h-4" /> Camera
          </button>
        </div>

        {last && (
          <div role="status" className={`text-sm font-medium rounded-lg px-3 py-2 ${last.tone === 'error' ? 'bg-red-50 text-red-800' : last.tone === 'ok' ? 'bg-emerald-50 text-emerald-900' : 'bg-gray-100 text-gray-700'}`}>
            {last.text}
          </div>
        )}

        {matches.length > 0 && (
          <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-64 overflow-y-auto">
            {matches.map((i) => {
              const why = blocker(i);
              const on = picked.includes(i.id);
              return (
                <button
                  key={i.id} type="button" disabled={!!why}
                  onClick={() => (on ? setPicked((p) => p.filter((x) => x !== i.id)) : tapRow(i))}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-left ${on ? 'bg-emerald-50' : ''} disabled:opacity-50`}
                >
                  <input type="checkbox" readOnly checked={on} disabled={!!why} className="shrink-0" />
                  {i.imageUrl ? <img src={i.imageUrl} alt="" className="w-9 h-9 rounded object-cover shrink-0" /> : <div className="w-9 h-9 rounded bg-gray-100 shrink-0" />}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-gray-900 truncate">{i.name}</div>
                    <div className="text-[11px] text-gray-500 truncate">
                      <span className="font-mono">{i.sku}</span>{why ? ` · ${why.replace(/^is /, '')}` : ` · ${money(i.listingPrice)}`}{movesFrom(i) ? ` · in ${movesFrom(i)} now` : !why && goesTo(i) ? ` · goes in ${goesTo(i)}` : ''}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <div>
          <div className="text-xs font-semibold text-gray-600 mb-1">
            {pickedItems.length ? `${pickedItems.length} picked` : 'Nothing picked yet — scan tags (the camera keeps going until you close it) or search above.'}
          </div>
          {pickedItems.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {pickedItems.map((i) => (
                <span key={i.id} className="inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-full bg-gray-100 text-xs text-gray-800">
                  <span className="font-mono">{i.sku}</span>
                  <button type="button" aria-label={`Remove ${i.sku}`} onClick={() => setPicked((p) => p.filter((x) => x !== i.id))} className="p-0.5 rounded-full hover:bg-gray-200">
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {elsewhere.size > 0 && (
          <p className="text-xs text-gray-700 bg-gray-100 rounded-lg px-3 py-2">
            Goes in another tab (not {webTab.label.split(' › ')[0]}): <b>{[...elsewhere].map(([to, n]) => `${to} ${n}`).join(' · ')}</b>
          </p>
        )}

        <button
          type="button" onClick={() => add(!onlyMoves)} disabled={!!busy || !pickedItems.length}
          className="w-full py-3 rounded-xl bg-emerald-600 active:bg-emerald-700 text-white font-semibold disabled:opacity-40 flex items-center justify-center gap-2"
        >
          {(busy === 'media' || (busy && onlyMoves)) && <Loader2 className="w-4 h-4 animate-spin" />}
          {onlyMoves ? `Move ${pickedItems.length} to ${place}` : <>Add {pickedItems.length || ''} to {elsewhere.size ? 'the website' : place} · next: photos &amp; video</>}
          <ChevronRight className="w-4 h-4" />
        </button>
        {onlyMoves ? (
          <p className="text-[11px] text-gray-500 text-center">They keep their codes. Ones already live update once you confirm them.</p>
        ) : (
          <>
            <button
              type="button" onClick={() => add(false)} disabled={!!busy || !pickedItems.length}
              className="w-full text-xs text-gray-500 underline disabled:opacity-40 disabled:no-underline flex items-center justify-center gap-1.5"
            >
              {busy === 'plain' && <Loader2 className="w-3 h-3 animate-spin" />}
              Just add them — photos later
            </button>
            <p className="text-[11px] text-gray-500 text-center">
              Each plant gets a short code (like A12) for its tag. Next you'll go through them one by one: photos, video and a price each.
              {toWeb ? ' Nothing shows on the website until you confirm it.' : ''}
            </p>
          </>
        )}
      </div>
      {camera && (
        <CameraScanner
          title={`Scan plant tags · ${picked.length} picked`}
          status={last}
          hint="Point at a tag — the camera opens again for the next one. Tap X when you're done."
          onScan={onCameraScan}
          onClose={() => setCamera(false)}
        />
      )}
    </Modal>
  );
}
