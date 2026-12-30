import { useRef, useState } from 'react';
import { AlertTriangle, Globe, ImagePlus, Loader2, Plus, X } from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { api } from '../api.js';
import { isImageFile, photoForUpload } from './media.js';
import { useFileDrop } from './useFileDrop.js';
import {
  COMMON_COLORS, COMMON_SIZES, MAX_MERCH_PHOTOS, MERCH_BRANDS, addOption, badgeOf, cellOf, columnsOf, formOf, formProblem, formStock, forSaving,
  hasRoomFor, removeOption, renameOption, rowsOf, sameForm, setStock,
} from './merch.js';

const field = 'w-full px-3 py-2.5 rounded-lg border border-gray-300 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500';

// One merch product, or a new one (product null). Saving keeps it here only;
// "Make live" (admins) saves and puts it on the store exactly as shown.
// onReload(): read the list again → products, after the store said no.
export function MerchSheet({ product: given, isAdmin, connected, showToast, onSaved, onDeleted, onReload, onClose }) {
  const [product, setProduct] = useState(given);
  const [form, setForm] = useState(() => formOf(given));
  const [busy, setBusy] = useState(null);   // 'save' | 'live' | 'off' | 'delete'
  const [error, setError] = useState(given?.error || null);
  const [sending, setSending] = useState(0);
  const pickRef = useRef(null);
  const roomRef = useRef(MAX_MERCH_PHOTOS - form.photos.length);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const dirty = !sameForm(form, formOf(product));
  const problem = formProblem(form);
  const live = product?.state === 'live' || product?.state === 'changed';
  const missing = [!(Number(form.price) > 0) && 'a price', !form.photos.length && 'a photo'].filter(Boolean);
  const locked = !!busy || sending > 0;

  const take = (p) => {
    setProduct(p);
    setForm(formOf(p));
    roomRef.current = MAX_MERCH_PHOTOS - p.photos.length;
    onSaved(p);
  };

  const addPhotos = async (files) => {
    if (busy) return;
    const images = files.filter(isImageFile);
    if (images.length < files.length) showToast('Only photos can go here. The rest were skipped', 'error');
    const fit = images.slice(0, Math.max(0, roomRef.current));
    if (fit.length < images.length) showToast(`The most is ${MAX_MERCH_PHOTOS} photos`, 'error');
    roomRef.current -= fit.length;
    setSending((n) => n + fit.length);
    for (const file of fit) {
      try {
        const { fileBase64, contentType } = await photoForUpload(file);
        const url = await api.merchPhoto({ fileBase64, contentType });
        setForm((f) => ({ ...f, photos: [...f.photos, url] }));
      } catch (e) {
        roomRef.current += 1;
        showToast(e.message || 'A photo didn\'t upload', 'error');
      } finally {
        setSending((n) => n - 1);
      }
    }
  };
  const dragging = useFileDrop(addPhotos);
  const removePhoto = (url) => { roomRef.current += 1; setForm((f) => ({ ...f, photos: f.photos.filter((u) => u !== url) })); };
  const makeCover = (url) => setForm((f) => ({ ...f, photos: [url, ...f.photos.filter((u) => u !== url)] }));

  const store = async () => {
    const p = await api.merchSave({ no: product?.no, rev: product?.rev, product: forSaving(form) });
    take(p);
    return p;
  };
  const run = async (what, fn) => {
    if (busy) return;
    setBusy(what);
    setError(null);
    try { await fn(); } catch (e) { setError(e.message || 'That didn\'t work. Try again'); } finally { setBusy(null); }
  };

  const save = () => run('save', async () => {
    const p = await store();
    showToast(live ? 'Saved here. The website still shows the old version' : `${p.name} saved`);
    if (!live) onClose();
  });
  const makeLive = () => run('live', async () => {
    const p = dirty || !product ? await store() : product;
    try {
      take(await api.merchPublish({ no: p.no, rev: p.rev }));
    } catch (e) {
      // It may have sold, or been changed elsewhere: show it as it is now.
      const now = (await onReload())?.find((x) => x.no === p.no);
      if (now) take(now);
      throw e;
    }
    showToast(`${p.name} is live on the website`);
    onClose();
  });
  const takeOff = () => {
    if (!window.confirm(`Take ${product.name} off the website? It stays here.`)) return;
    run('off', async () => { take(await api.merchOff(product.no)); showToast(`${product.name} is off the website`); });
  };
  const remove = () => {
    if (!window.confirm(`Delete ${product.name}?${live ? ' It comes off the website too.' : ''} This can't be undone.`)) return;
    run('delete', async () => { await api.merchDelete(product.no); onDeleted(product.no); showToast(`${product.name} deleted`); onClose(); });
  };
  const close = () => {
    if (locked) return;
    if (dirty && !window.confirm('Close without saving your changes?')) return;
    onClose();
  };

  const badge = product && badgeOf(product);
  const canLive = isAdmin && connected && (!live || dirty || product.state === 'changed' || product.error);

  return (
    <Modal title={product ? product.name : 'New merch'} onClose={close} size="lg">
      <div className="space-y-4">
        {badge && <span className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold ${badge.look}`}>{badge.text}</span>}

        <div>
          <Label hint={form.photos.length > 1 ? 'Tap a photo to make it the cover' : null}>Photos <Soft>{form.photos.length + sending}/{MAX_MERCH_PHOTOS}</Soft></Label>
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
            {form.photos.map((url, i) => (
              <div key={url} className="relative aspect-square rounded-xl overflow-hidden bg-gray-100">
                <button type="button" disabled={!!busy || i === 0} onClick={() => makeCover(url)} aria-label={i ? `Make photo ${i + 1} the cover` : 'Cover photo'} className="absolute inset-0">
                  <img src={url} alt="" className="w-full h-full object-cover" />
                </button>
                {i === 0 && <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-semibold pointer-events-none">Cover</span>}
                <button type="button" disabled={!!busy} onClick={() => removePhoto(url)} aria-label={`Remove photo ${i + 1}`} className="absolute top-1 right-1 p-1.5 rounded-full bg-black/70 text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {sending > 0 && (
              <div className="aspect-square rounded-xl bg-gray-100 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-gray-600">
                <Loader2 className="w-5 h-5 animate-spin" /> {sending} to go
              </div>
            )}
            {form.photos.length + sending < MAX_MERCH_PHOTOS && (
              <button
                type="button" disabled={!!busy} onClick={() => pickRef.current?.click()}
                className={`aspect-square rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 text-emerald-700 ${dragging ? 'border-emerald-500 bg-emerald-100' : 'border-emerald-300 bg-emerald-50/50'}`}
              >
                <ImagePlus className="w-6 h-6" />
                <span className="text-xs font-semibold">{dragging ? 'Drop photos' : 'Add photos'}</span>
              </button>
            )}
          </div>
          <input ref={pickRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { const files = [...e.target.files]; e.target.value = ''; addPhotos(files); }} />
        </div>

        <label className="block">
          <Label>Name</Label>
          <input value={form.name} disabled={!!busy} onChange={(e) => set({ name: e.target.value })} maxLength={120} placeholder="Red Queen T-shirt" className={field} />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <Label>Price ($)</Label>
            <input value={form.price} disabled={!!busy} onChange={(e) => set({ price: e.target.value })} inputMode="decimal" placeholder="35" className={field} />
          </label>
          <label className="block">
            <Label>Brand</Label>
            <select value={form.brand} disabled={!!busy} onChange={(e) => set({ brand: e.target.value })} className={`${field} bg-white`}>
              {MERCH_BRANDS.map((b) => <option key={b}>{b}</option>)}
            </select>
          </label>
        </div>

        <label className="block">
          <Label>Description</Label>
          <textarea value={form.description} disabled={!!busy} onChange={(e) => set({ description: e.target.value })} rows={3} placeholder="What buyers read on the website" className={field} />
        </label>

        <Options what="colors" one="color" common={COMMON_COLORS} form={form} setForm={setForm} disabled={!!busy} />
        <Options what="sizes" one="size" common={COMMON_SIZES} form={form} setForm={setForm} disabled={!!busy} />
        <div>
          <Label>Stock</Label>
          <StockGrid form={form} setForm={setForm} disabled={!!busy} />
          {live && <p className="text-xs text-gray-500 mt-2">Sales on the website come off these numbers by themselves.</p>}
        </div>

        {isAdmin && product && (
          <div className="flex gap-4 text-sm font-semibold">
            {live && <button type="button" disabled={locked} onClick={takeOff} className="py-1 text-gray-700 underline disabled:opacity-40">{busy === 'off' ? 'Taking it off…' : 'Take off the website'}</button>}
            <button type="button" disabled={locked} onClick={remove} className="py-1 text-red-700 underline disabled:opacity-40">{busy === 'delete' ? 'Deleting…' : 'Delete'}</button>
          </div>
        )}

        <div className="sticky bottom-0 -mx-4 sm:-mx-5 -mb-4 sm:-mb-5 px-4 sm:px-5 py-3 bg-white border-t border-gray-200 space-y-2">
          {error && (
            <p role="alert" className="flex gap-2 items-start text-sm text-red-800">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> <span className="min-w-0 break-words">{error}</span>
            </p>
          )}
          <p className="text-xs text-gray-600">{footnote({ problem: dirty && problem, isAdmin, connected, live, missing, dirty, state: product?.state, stock: formStock(form) })}</p>
          <div className="flex gap-2">
            <button
              type="button" onClick={save} disabled={locked || !!problem || !dirty}
              className={`flex-1 py-3 rounded-xl font-semibold disabled:opacity-40 flex items-center justify-center gap-2 ${isAdmin ? 'border border-gray-300 text-gray-900 active:bg-gray-100' : 'bg-emerald-600 active:bg-emerald-700 text-white'}`}
            >
              {busy === 'save' && <Loader2 className="w-4 h-4 animate-spin" />} Save
            </button>
            {isAdmin && (
              <button
                type="button" onClick={makeLive} disabled={locked || !!problem || missing.length > 0 || !canLive}
                className="flex-1 py-3 rounded-xl bg-emerald-600 active:bg-emerald-700 text-white font-semibold disabled:opacity-40 flex items-center justify-center gap-2"
              >
                {busy === 'live' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
                {live ? 'Update website' : 'Make live'}
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

// The colors, or the sizes, it comes in: each a name to type over, and the
// usual ones to tap.
function Options({ what, one, common, form, setForm, disabled }) {
  const used = new Set(form[what].map((o) => o.name.trim().toLowerCase()));
  const add = (name) => setForm((f) => addOption(f, what, name));
  const chip = 'inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-dashed border-gray-300 text-sm font-semibold text-gray-700 active:bg-gray-100 disabled:opacity-40';
  return (
    <div>
      <Label>{what === 'colors' ? 'Colors' : 'Sizes'}{!form[what].length && <Soft> · tap the ones it comes in, or leave empty</Soft>}</Label>
      <div className="flex flex-wrap items-center gap-1.5">
        {form[what].map((o) => (
          <span key={o.key} className="inline-flex items-center rounded-lg border border-emerald-500 bg-emerald-50 focus-within:ring-2 focus-within:ring-emerald-500">
            <input
              value={o.name} disabled={disabled} autoFocus={!o.name} maxLength={40} placeholder={`Name the ${one}`} aria-label={one === 'color' ? 'Color' : 'Size'}
              onChange={(e) => setForm((f) => renameOption(f, what, o, e.target.value))}
              style={{ width: `${o.name ? Math.max(3, o.name.length + 2) : 16}ch` }}
              className="max-w-[14rem] pl-3 py-2 bg-transparent text-base sm:text-sm font-semibold text-gray-900 focus:outline-none"
            />
            <button type="button" disabled={disabled} onClick={() => setForm((f) => removeOption(f, what, o))} aria-label={`Remove ${o.name || `this ${one}`}`} className="p-2.5 text-gray-600">
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
        ))}
        {hasRoomFor(form, what) && (
          <>
            {common.filter((n) => !used.has(n.toLowerCase())).map((n) => <button key={n} type="button" disabled={disabled} onClick={() => add(n)} className={chip}>{n}</button>)}
            <button type="button" disabled={disabled} onClick={() => add('')} className={chip}><Plus className="w-3.5 h-3.5" /> Other</button>
          </>
        )}
      </div>
    </div>
  );
}

// How many there are: a row for each size, a column for each color.
function StockGrid({ form, setForm, disabled }) {
  const rows = rowsOf(form);
  const columns = columnsOf(form);
  return (
    <div className="overflow-x-auto -mx-1 px-1 pb-1">
      <table className="border-separate border-spacing-x-1.5 border-spacing-y-1.5 -ml-1.5">
        {columns[0] && (
          <thead>
            <tr>
              {rows[0] && <td />}
              {columns.map((c) => <th key={c.key} scope="col" className="w-24 max-w-24 truncate text-left text-xs font-semibold text-gray-700">{c.name || '…'}</th>)}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((r) => (
            <tr key={r?.key || 'only'}>
              {r && <th scope="row" className="max-w-32 truncate pr-2 text-left text-sm font-semibold text-gray-800">{r.name || '…'}</th>}
              {columns.map((c) => (
                <td key={c?.key || 'only'}>
                  <input
                    value={cellOf(form, c, r).stock} disabled={disabled} inputMode="numeric" placeholder="0"
                    aria-label={['Stock', c?.name, r?.name].filter(Boolean).join(' ')}
                    onChange={(e) => setForm((f) => setStock(f, c, r, e.target.value))} className={`${field} !w-24`}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function footnote({ problem, isAdmin, connected, live, missing, dirty, state, stock }) {
  if (problem) return problem;
  if (!isAdmin) return 'Changes are saved here. An admin puts them on the website.';
  if (!connected) return 'The website isn\'t connected, so this can only be saved.';
  if (missing.length) return `It needs ${missing.join(' and ')} before it can go live.`;
  if (live && !dirty && state === 'live') return 'The website shows exactly this.';
  if (!stock) return 'There is no stock, so the website will show it as sold out.';
  return live ? 'The website keeps the old version until you tap Update website.' : 'Save keeps it here only. Make live puts it on the website.';
}

const Soft = ({ children }) => <span className="font-normal text-gray-500">{children}</span>;
const Label = ({ children, hint }) => (
  <span className="flex items-baseline justify-between mb-1 text-xs font-semibold text-gray-600">
    <span>{children}</span>{hint && <Soft>{hint}</Soft>}
  </span>
);
