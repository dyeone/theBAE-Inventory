import { useEffect, useMemo, useRef, useState } from 'react';
import { Printer, Trash2, RefreshCw, Loader2, Globe, ArrowRight, Check } from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { api } from '../api.js';
import { MediaEditor } from './MediaEditor.jsx';
import { onWebsite, listBadge, listOf, money, openEvents, isWebsiteSale, photosOf, videosOf } from './pools.js';
import { bulkChanges, draftOf, listingName, readPrice } from './bulkEdit.js';
import { confirmation, confirmRow } from './confirm.js';
import { EventChoices } from './EventChoices.jsx';
import { isUp } from './publish.js';
import { MAX_STOCK, readStock, savedRow, stockChange, stockOf } from './stock.js';
import { WebsiteTabChoices } from './WebsiteTabChoices.jsx';
import { canGoLive } from '../sales/liveStatus.js';

const TONE_TEXT = { ok: 'text-green-700', wait: 'text-gray-600', warn: 'text-amber-700', error: 'text-red-700' };

// One plant's For Sale details: its photos and videos (shoot or pick on the
// phone — they upload in the background), name, price, the team's note, the
// list it's on (move it to another — on or off a website is admins only — and
// what its listing is doing), its sale event, and tag.
// lists: the brand's lists (pools.js listsFor).
// canWebsite: may put on / take off a website's list (the CEO can't,
// 2026-11-20, but does make live what's on it).
// webTab: the website list's tab it's in (websiteTabs.js); null = not on a
// website list, or a brand without them. The type of plant decides it; under
// Anthurium an admin can pick.
// onPublish([item]): put it on the website as it stands — the
// person's confirmation, the only way anything goes up or changes there.
// labels: { species, brand } its listing on the store carries; null with webTab.
// notesOn: migration 0055 is in (staffNote exists).
// review: the CEO's version (2026-12-18) — confirm the name, the price and the
// sale event, then on to the next plant: { by, left, hasNext, onNext }. null =
// the admin's version.
export function PlantSheet({
  item, lists, sales, openSaleIds, onPublish, pausedSaleIds, shopifyConnected, canWebsite, webTab = null, labels = null, notesOn, showToast, uploads,
  review, onClose, onMerged, onSyncShopify, onPrintLabel, onSetPool, onEventAssign, onEventUnassign,
}) {
  const [name, setName] = useState(listingName(item));
  const [nameBusy, setNameBusy] = useState(false);
  const [price, setPrice] = useState(item.listingPrice != null && Number(item.listingPrice) > 0 ? String(item.listingPrice) : '');
  const [priceBusy, setPriceBusy] = useState(false);
  // The quantity box: what's typed, and the stock it was typed over — a sale
  // meanwhile moves the box along unless something else was typed.
  const [stock, setStock] = useState({ typed: null });
  const [stockBusy, setStockBusy] = useState(false);
  const [note, setNote] = useState(item.staffNote || '');
  const [noteBusy, setNoteBusy] = useState(false);
  const savedNote = useRef(item.staffNote || '');
  const [poolBusy, setPoolBusy] = useState(null);   // the list it's moving to ('out' = out of For Sale)
  const [liveBusy, setLiveBusy] = useState(false);
  const [tabBusy, setTabBusy] = useState(null);   // the Anthurium tab being saved
  const [eventBusy, setEventBusy] = useState(null);
  const [noEvent, setNoEvent] = useState(false);   // "No event" tapped on a plant that's in none
  const [confirmBusy, setConfirmBusy] = useState(false);

  const web = onWebsite(item);          // on the store the sync runs
  const at = listOf(item, lists);
  const onSite = !!at?.site;
  const followShopify = () => { if (web) onSyncShopify([item.id]); };
  const events = useMemo(() => openEvents(sales), [sales]);
  const openEvent = item.saleId && openSaleIds.has(item.saleId) ? events.find((s) => s.id === item.saleId) || null : null;
  const badge = listBadge(item, pausedSaleIds, shopifyConnected);
  // Statuses a sale event takes (api/_lib/pool.js EVENT_STATUSES).
  const eventable = canGoLive(item.status);

  // Into an event (moving it out of the one it's in, on purpose), or out.
  const pickEvent = async (saleId) => {
    if (saleId === null) setNoEvent(true);
    if (saleId === (openEvent?.id ?? null)) return;
    const code = item.saleCode || item.sku;
    if (openEvent && item.lotNumber && !window.confirm(`${code} is #${item.lotNumber} in ${openEvent.name}'s lineup. ${saleId ? 'Move it' : 'Take it out'} anyway?`)) return;
    setEventBusy(saleId ?? 'none');
    try {
      if (saleId) await onEventAssign(saleId, [item.id], { move: true });
      else await onEventUnassign(openEvent.id, [item.id]);
    } finally {
      setEventBusy(null);
    }
  };

  const confirmed = confirmation(item, openSaleIds);
  // No event isn't assumed: a plant in none needs "No event" tapped (or
  // confirmed that way before).
  const eventChosen = !!openEvent || noEvent || !!confirmed;

  // The listing name (both stores, the tag); the inventory's own name stays.
  const saveName = async () => {
    const { rows: [row] } = bulkChanges([item], new Map([[item.id, { ...draftOf(item), title: name }]]));
    if (!name.trim() || !row || nameBusy) return;
    setNameBusy(true);
    try {
      await api.upsertItems([row]);
      onMerged([row]);
      setName(listingName({ ...item, ...row }));
      showToast('Name saved');
      followShopify();
    } catch (err) {
      showToast(err.message || 'Could not save the name', 'error');
    } finally {
      setNameBusy(false);
    }
  };

  const confirm = async () => {
    const { row, error } = confirmRow(item, { title: name, price }, { openSaleIds, by: review.by });
    if (error) { showToast(error, 'error'); return; }
    setConfirmBusy(true);
    try {
      await api.upsertItems([row]);
      onMerged([row]);
      followShopify();
      showToast(`${item.saleCode || item.sku} confirmed`);
      review.onNext();
    } catch (err) {
      showToast(err.message || 'Could not save — try again', 'error');
      setConfirmBusy(false);
    }
  };

  const savePrice = async () => {
    const v = parseFloat(price);
    if (!Number.isFinite(v) || v <= 0) { showToast('Enter a price above $0', 'error'); return; }
    const rounded = Math.round(v * 100) / 100;
    setPriceBusy(true);
    try {
      await api.upsertItems([{ id: item.id, listingPrice: rounded }]);
      onMerged([{ id: item.id, listingPrice: rounded }]);
      showToast(`Price ${money(rounded)}`);
      followShopify();
    } catch (err) {
      showToast(err.message || 'Could not save the price', 'error');
    } finally {
      setPriceBusy(false);
    }
  };

  const inStock = stockOf(item);
  const quantity = stock.typed ?? String(inStock);
  const stockDirty = quantity.trim() !== String(inStock);
  const saveStock = async () => {
    const n = readStock(quantity);
    if (Number.isNaN(n)) { showToast(`Quantity must be a whole number from 1 to ${MAX_STOCK}`, 'error'); return; }
    if (n === inStock) { setStock({ typed: null }); return; }
    setStockBusy(true);
    try {
      const row = { id: item.id, ...stockChange(item, n) };
      await api.upsertItems([row]);
      onMerged([savedRow(row)]);
      setStock({ typed: null });
      showToast(`${n} in stock`);
      followShopify();
    } catch (err) {
      showToast(err.message || 'Could not save the quantity', 'error');
    } finally {
      setStockBusy(false);
    }
  };

  // The note saves on Save, when the box loses focus, and when the sheet
  // closes with it unsaved. Never exported — not in the Palmstreet CSV, not
  // on the website.
  const saveNote = async () => {
    const v = note.trim();
    if (v === savedNote.current.trim() || !notesOn) return;
    const before = savedNote.current;
    savedNote.current = v;
    setNoteBusy(true);
    try {
      await api.upsertItems([{ id: item.id, staffNote: v || null }]);
      onMerged([{ id: item.id, staffNote: v || null }]);
      showToast(v ? 'Note saved' : 'Note cleared');
    } catch (err) {
      savedNote.current = before;
      showToast(/staffNote/.test(err.message || '') ? 'Notes need migration 0055 — run it in the Supabase SQL editor first' : (err.message || 'Could not save the note'), 'error');
    } finally {
      setNoteBusy(false);
    }
  };
  const noteDirty = note.trim() !== (item.staffNote || '').trim();
  const saveNoteRef = useRef(saveNote);
  useEffect(() => { saveNoteRef.current = saveNote; });
  useEffect(() => () => { saveNoteRef.current(); }, []);

  const setPool = async (pool) => {
    if (pool === item.salePool) return;
    if (pool === null && !window.confirm(`Take ${item.saleCode || item.sku} out of For Sale?${web ? ' It comes off the website too.' : ''}`)) return;
    setPoolBusy(pool ?? 'out');
    try {
      await onSetPool([item.id], pool);
      if (pool === null) onClose();
    } finally {
      setPoolBusy(null);
    }
  };

  const pickTab = async (id) => {
    if (id === webTab.sub) return;
    setTabBusy(id);
    try {
      await onSetPool([item.id], item.salePool, { websiteTab: id });
    } finally {
      setTabBusy(null);
    }
  };

  const goLive = async () => {
    setLiveBusy(true);
    try { await onPublish([item]); } finally { setLiveBusy(false); }
  };

  const priceDirty = price !== '' && Number(price) !== Number(item.listingPrice);
  const nameDirty = name.replace(/\s+/g, ' ').trim() !== listingName(item);

  const uploading = uploads.jobs.some((j) => j.itemId === item.id);
  // Why it can't be confirmed for the website this second.
  const notYet = stockDirty ? 'Save the quantity first.' : nameDirty || priceDirty ? (review ? 'Confirm the name and price below first.' : 'Save the name and price first.') : uploading ? 'Photos or videos are still uploading.' : '';

  // The boxes, in the order each role works in (see the return below).
  const noteBlock = (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1">
        Note <span className="font-normal text-gray-400">· for the team, never shown to buyers</span>
      </label>
      {notesOn ? (
        <>
          <textarea
            value={note} onChange={(e) => setNote(e.target.value)} onBlur={saveNote}
            rows={2} maxLength={1000} placeholder="Anything the team should know about this plant"
            className="input text-base resize-y"
          />
          {(noteDirty || noteBusy) && (
            <div className="mt-1.5 flex justify-end">
              <button
                type="button" onClick={saveNote} disabled={noteBusy}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-sm font-semibold disabled:opacity-50"
              >
                {noteBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save note'}
              </button>
            </div>
          )}
        </>
      ) : (
        <p className="text-xs text-gray-500">Notes need migration <b>0055_plant_videos_notes</b> — run it in the Supabase SQL editor.</p>
      )}
    </div>
  );
  // The other lists it can go to; a website's are an admin's call, both ways.
  const movesTo = at ? lists.filter((l) => l !== at && (canWebsite || (!l.site && !onSite))) : [];
  const moves = movesTo.length > 0 && (
    <div className="grid sm:grid-cols-2 gap-2">
      {movesTo.map((l) => (
        <button
          key={l.id} type="button" disabled={!!poolBusy || liveBusy || !!tabBusy} onClick={() => setPool(l.pool)}
          className="flex items-center justify-center gap-1.5 py-2.5 rounded-lg border-2 border-gray-200 text-sm font-semibold text-gray-700 active:bg-gray-50 disabled:opacity-50"
        >
          {poolBusy === l.pool ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />} Move to {l.label}
        </button>
      ))}
    </div>
  );
  const liveButton = badge?.confirm && (
    <div className="space-y-1.5">
      <button
        type="button" disabled={liveBusy || !!poolBusy || !!tabBusy || confirmBusy || !!notYet} onClick={goLive}
        className="w-full flex items-center justify-center gap-1.5 py-3 rounded-lg bg-emerald-600 active:bg-emerald-700 text-sm font-semibold text-white disabled:opacity-50"
      >
        {liveBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
        {liveBusy ? 'Putting it on the website…' : isUp(item) ? 'Update it on the website' : 'Make live on the website'}
      </button>
      {notYet && <p className="text-xs text-amber-700">{notYet}</p>}
    </div>
  );
  const websiteBlock = (
    <div>
      <div className="text-xs font-semibold text-gray-600 mb-1">List <span className="font-normal text-gray-500">·</span> <span className="text-gray-900">{at?.label || 'none'}</span>{canWebsite && webTab && <span className="font-normal text-gray-500"> · {webTab.label}</span>}</div>
      {labels && (
        <dl className="mb-2 grid grid-cols-2 gap-1.5">
          {[['Species', labels.species], ['Brand', labels.brand]].map(([k, v]) => (
            <div key={k} className="min-w-0 px-3 py-1.5 rounded-lg bg-gray-50 border border-gray-200">
              <dt className="text-[11px] text-gray-500">{k}</dt>
              <dd className="text-sm font-semibold text-gray-900 truncate">{v || '—'}</dd>
            </div>
          ))}
        </dl>
      )}
      {!canWebsite ? (
        <div className="space-y-2">
          <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
            {onSite ? `On the ${at.label} list${webTab ? `, in ${webTab.label}` : ''}.` : 'Not on a website list.'} <span className="text-gray-500">Only an admin can {onSite ? 'take it off' : 'put it on one'}.</span>
          </p>
          {moves}
        </div>
      ) : (
        <div className="space-y-2">
          {webTab?.sub && <WebsiteTabChoices value={webTab.sub} busy={tabBusy} disabled={!!poolBusy || liveBusy} onPick={pickTab} />}
          {liveButton}
          {moves}
          {web && isUp(item) && <p className="text-xs text-gray-500">Moving it takes it off {at.label} right away.</p>}
        </div>
      )}
      {badge && (
        <div className={`mt-2 text-xs ${TONE_TEXT[badge.tone]} flex items-start gap-2`}>
          <span className="font-semibold shrink-0">{badge.label}.</span>
          <span className="flex-1">{badge.detail}</span>
          {web && shopifyConnected && (
            <button type="button" onClick={() => onSyncShopify([item.id])} className="shrink-0 inline-flex items-center gap-1 text-gray-600 underline">
              <RefreshCw className="w-3 h-3" /> Check
            </button>
          )}
        </div>
      )}
    </div>
  );
  const eventHints = (
    <>
      {openEvent && isWebsiteSale(openEvent) && !onSite && (
        <p className="mt-1.5 text-xs text-indigo-700">In a website sale — {canWebsite ? 'move it to the website\'s list above and confirm it' : 'an admin needs to put it on the website'} so it's listed there.</p>
      )}
      {openEvent && !isWebsiteSale(openEvent) && web && (
        <p className="mt-1.5 text-xs text-amber-700">Hidden on the website while it's in {openEvent.name}.</p>
      )}
    </>
  );
  const infoBlock = (
    <div className="text-xs text-gray-500 space-y-0.5">
      <div>SKU <span className="font-mono text-gray-700">{item.sku}</span> · {item.status}{item.variety ? ` · ${item.variety}` : ''}</div>
      {item.saleCode && <div>Code <span className="font-mono font-bold text-gray-800">{item.saleCode}</span> — on the tag and in every listing title, so the packer can find this pot.</div>}
    </div>
  );
  const actionsBlock = (
    <div className="flex gap-2 pt-1">
      <button
        type="button" onClick={() => onPrintLabel(item)}
        className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg border border-gray-300 text-sm font-semibold text-gray-800 active:bg-gray-100"
      >
        <Printer className="w-4 h-4" /> Print tag
      </button>
      {(canWebsite || !onSite) && (
        <button
          type="button" disabled={!!poolBusy} onClick={() => setPool(null)}
          className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-red-200 text-sm font-semibold text-red-700 active:bg-red-50 disabled:opacity-50"
        >
          <Trash2 className="w-4 h-4" /> Remove
        </button>
      )}
    </div>
  );
  const nameInput = (
    <input
      type="text" value={name} maxLength={120} aria-label="Name" disabled={confirmBusy}
      onChange={(e) => setName(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && !review) saveName(); }}
      className="input text-base flex-1 min-w-0"
    />
  );
  const priceInput = (
    <div className="relative flex-1">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">$</span>
      <input
        type="number" inputMode="decimal" min="0" step="1" value={price} aria-label="Price" disabled={confirmBusy}
        onChange={(e) => setPrice(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !review) savePrice(); }}
        className="input pl-7 text-base" placeholder="0"
      />
    </div>
  );
  const quantityBlock = (
    <div>
      <div className="text-xs font-semibold text-gray-600 mb-1">Quantity <span className="font-normal text-gray-500">· how many you have to sell</span></div>
      <div className="flex gap-2">
        <button
          type="button" aria-label="One less" disabled={stockBusy || !(readStock(quantity) > 1)}
          onClick={() => setStock({ typed: String(readStock(quantity) - 1) })}
          className="w-11 rounded-lg border border-gray-300 text-lg font-semibold text-gray-700 active:bg-gray-100 disabled:opacity-40"
        >
          −
        </button>
        <input
          type="text" inputMode="numeric" value={quantity} aria-label="Quantity" disabled={stockBusy}
          onChange={(e) => setStock({ typed: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Enter') saveStock(); }}
          className="input text-base text-center w-20"
        />
        <button
          type="button" aria-label="One more" disabled={stockBusy || !(readStock(quantity) < MAX_STOCK)}
          onClick={() => setStock({ typed: String(readStock(quantity) + 1) })}
          className="w-11 rounded-lg border border-gray-300 text-lg font-semibold text-gray-700 active:bg-gray-100 disabled:opacity-40"
        >
          +
        </button>
        {(stockDirty || stockBusy) && (
          <button
            type="button" onClick={saveStock} disabled={stockBusy}
            className="px-5 rounded-lg bg-emerald-600 active:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-40"
          >
            {stockBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save'}
          </button>
        )}
      </div>
      {inStock > 1 && <p className="mt-1 text-xs text-gray-500">Each one that sells takes one off, and the listing stays up until the last.</p>}
    </div>
  );
  const title = `${item.saleCode ? `${item.saleCode} · ` : ''}${listingName(item) || item.sku}`;

  // The CEO: look at the plant, then 1 name, 2 price, 3 sale event, Confirm.
  // Everything else on the plant is folded away below.
  if (review) {
    const missing = !name.trim() ? 'Enter the name' : !(readPrice(price) > 0) ? 'Enter a price' : !eventChosen ? 'Pick a sale event' : stockDirty ? 'Save the quantity first' : '';
    const leave = (go) => {
      if ((nameDirty || priceDirty || stockDirty) && !window.confirm('Leave without saving? What you typed here won\'t be saved.')) return;
      go();
    };
    return (
      <Modal title={title} onClose={() => leave(onClose)} size="lg">
        <div className="space-y-5">
          <PlantPhotos item={item} />
          <Step n={1} label="Name" done={!!name.trim()}>{nameInput}</Step>
          <Step n={2} label="Price" done={readPrice(price) > 0}>{priceInput}</Step>
          <Step n={3} label="Sale event" done={eventChosen}>
            <EventChoices events={events} value={eventChosen ? openEvent?.id ?? null : undefined} busy={eventBusy} disabled={confirmBusy} onPick={pickEvent} />
            {eventHints}
          </Step>
          {quantityBlock}
          {liveButton}

          <details className="border-t border-gray-100 pt-3">
            <summary className="text-sm font-medium text-gray-600 cursor-pointer select-none">More — photos, note, website, tag</summary>
            <div className="space-y-4 pt-3">
              <MediaEditor item={item} uploads={uploads} showToast={showToast} onMerged={onMerged} onChanged={followShopify} />
              {noteBlock}
              {websiteBlock}
              {infoBlock}
              {actionsBlock}
            </div>
          </details>

          <div className="sticky bottom-0 -mx-4 sm:-mx-5 -mb-4 sm:-mb-5 px-4 sm:px-5 py-3 bg-white border-t border-gray-200">
            <div className="text-xs text-gray-500 mb-2 text-center">
              {confirmed ? `Confirmed${confirmed.by ? ` by ${confirmed.by}` : ''} · ${dayOf(confirmed.at)}` : `${review.left} left to confirm`}
            </div>
            <div className="flex gap-2">
              {review.hasNext && (
                <button
                  type="button" disabled={confirmBusy} onClick={() => leave(review.onNext)}
                  className="px-4 py-3 rounded-xl border border-gray-300 text-sm font-semibold text-gray-700 active:bg-gray-100 disabled:opacity-50"
                >
                  Skip
                </button>
              )}
              <button
                type="button" disabled={confirmBusy || !!eventBusy || !!missing} onClick={confirm}
                className="flex-1 flex items-center justify-center gap-1.5 py-3 rounded-xl bg-emerald-600 active:bg-emerald-700 text-white font-semibold disabled:opacity-40"
              >
                {confirmBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : !missing && <Check className="w-4 h-4" strokeWidth={3} />}
                {missing || (review.hasNext ? 'Confirm & next' : 'Confirm')}
              </button>
            </div>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={title} onClose={onClose} size="lg">
      <div className="space-y-4">
        {confirmed && (
          <p className="flex items-center gap-1.5 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            <Check className="w-4 h-4 shrink-0" strokeWidth={3} /> Name, price and sale event confirmed{confirmed.by ? ` by ${confirmed.by}` : ''} · {dayOf(confirmed.at)}
          </p>
        )}
        <MediaEditor item={item} uploads={uploads} showToast={showToast} onMerged={onMerged} onChanged={followShopify} />

        <div>
          <div className="text-xs font-semibold text-gray-600 mb-1">Name <span className="font-normal text-gray-400">· on the tag and in every listing</span></div>
          <div className="flex gap-2">
            {nameInput}
            {(nameDirty || nameBusy) && (
              <button
                type="button" onClick={saveName} disabled={nameBusy || !name.trim()}
                className="px-5 rounded-lg bg-emerald-600 active:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-40"
              >
                {nameBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save'}
              </button>
            )}
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-gray-600 mb-1">Price</div>
          <div className="flex gap-2">
            {priceInput}
            {(priceDirty || priceBusy) && (
              <button
                type="button" onClick={savePrice} disabled={priceBusy}
                className="px-5 rounded-lg bg-emerald-600 active:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-40"
              >
                {priceBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save'}
              </button>
            )}
          </div>
        </div>

        {quantityBlock}
        {noteBlock}
        {websiteBlock}

        <div>
          <div className="text-xs font-semibold text-gray-600 mb-1">Sale event</div>
          {eventable ? (
            <EventChoices events={events} value={openEvent?.id ?? null} busy={eventBusy} onPick={pickEvent} />
          ) : (
            <p className="text-xs text-gray-500">A plant that's {item.status} can't go in a sale event — make it available first.</p>
          )}
          {eventHints}
        </div>

        {infoBlock}
        {actionsBlock}
      </div>
    </Modal>
  );
}

const dayOf = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

// One numbered thing to check; the number turns green once it's filled in.
function Step({ n, label, done, children }) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-1.5">
        <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${done ? 'bg-emerald-600 text-white' : 'bg-gray-200 text-gray-700'}`}>{n}</span>
        <span className="text-sm font-semibold text-gray-900">{label}</span>
      </div>
      {children}
    </div>
  );
}

// The plant's photos and videos big enough to tell which plant it is.
function PlantPhotos({ item }) {
  const photos = photosOf(item);
  const videos = videosOf(item);
  if (!photos.length && !videos.length) {
    return <div className="rounded-xl border border-dashed border-gray-300 py-8 text-center text-sm text-gray-500">No photo yet</div>;
  }
  return (
    <div className="flex gap-2 overflow-x-auto">
      {photos.map((url) => (
        <a key={url} href={url} target="_blank" rel="noreferrer" title="Open full size" className="shrink-0">
          <img src={url} alt="" className="h-64 max-w-[80vw] sm:max-w-sm rounded-xl object-cover bg-gray-100" />
        </a>
      ))}
      {videos.map((url) => <video key={url} src={url} controls playsInline preload="metadata" className="h-64 rounded-xl bg-gray-900 shrink-0" />)}
    </div>
  );
}
