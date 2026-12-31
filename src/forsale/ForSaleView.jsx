import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, Search, Download, RefreshCw, Printer, Store, CalendarDays, LayoutGrid, AlertTriangle, Loader2, X, HardDrive, Camera, Film,
  CheckSquare, Globe, ArrowRight, Pencil, Trash2, ScanLine, CheckCheck, Folder, Megaphone, Copy,
} from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { SellerIntakeModal } from '../sales/SellerIntakeModal.jsx';
import { EventChoices } from './EventChoices.jsx';
import { PublishSheet } from './PublishSheet.jsx';
import { isUp, publishAll, pushAllQuestion } from './publish.js';
import { WebsiteTabChoices } from './WebsiteTabChoices.jsx';
import { WebsiteTabs } from './WebsiteTabs.jsx';
import { MerchSection } from './MerchSection.jsx';
import { api } from '../api.js';
import { PlantCard } from './PlantCard.jsx';
import { PlantSheet } from './PlantSheet.jsx';
import { AddPlantsSheet } from './AddPlantsSheet.jsx';
import { BulkEditSheet } from './BulkEditSheet.jsx';
import { SaleCalendar } from './SaleCalendar.jsx';
import { MediaWalkthrough } from './MediaWalkthrough.jsx';
import { useMediaUploads } from './useMediaUploads.js';
import { useFileDrop } from './useFileDrop.js';
import { namedForOthers } from './videosByName.js';
import { VideosByNameSheet } from './VideosByNameSheet.jsx';
import { confirmation } from './confirm.js';
import { IN_POOL, ON_WEBSITE, isForSale, poolItems, listsFor, listOf, onWebsite, facebookPost, openSaleIdSet, pauseSaleIdSet, openEvents, readiness, photosOf, videosOf, shopifyBadge } from './pools.js';
import { exportPoolToPalmstreet, exportSelectedToPalmstreet, exportPalmstreetCsv } from '../sales/palmstreetExport.js';
import { ANTHURIUM_TABS, PLANT_TABS, anthuriumSummary, brandOf, isAnthurium, isInTab, plantTabOf, speciesOf, websiteTab, websiteTabOf, websiteTabSummary } from './websiteTabs.js';
import { parseSeriesCode, nextSeries, seriesMax, seriesCode, codeRange, sortByCode, compareByCode } from './saleCode.js';

const SYNC_EVERY_MS = 2 * 60 * 1000;

function useStored(key, fallback, allowed) {
  const [v, setV] = useState(() => {
    try { const s = localStorage.getItem(key); return s && (!allowed || allowed.includes(s)) ? s : fallback; } catch { return fallback; }
  });
  const set = useCallback((x) => { setV(x); try { localStorage.setItem(key, x); } catch { /* private mode */ } }, [key]);
  return [v, set];
}

// The tab's lists (2026-12-18, operator: "add another tab within the for
// sale tab, so one tab for palmstreet one tab for the website only, and
// both should have the function to bulk edit, remove etc"), and since
// 2026-12-27 one for BoyGardening's website, 2026-12-29 one for Facebook. A plant in the pool is on exactly
// one (pools.js listsFor). Calendar is the last tab.
const TABS = ['palmstreet', 'website', 'boygardening', 'facebook', 'calendar'];
const inForSale = (i) => !!i.salePool && isForSale(i);
const withAll = (tabs) => ['all', ...tabs.map((t) => t.id)];

const FILTERS = {
  palmstreet: [
    { id: 'all', label: 'All' },
    { id: 'photo', label: 'Needs photo' },
    { id: 'video', label: 'Needs video' },
    { id: 'price', label: 'Needs price' },
  ],
  website: [
    { id: 'all', label: 'All' },
    { id: 'notlive', label: 'Not live yet' },
    { id: 'photo', label: 'Needs photo' },
    { id: 'video', label: 'No video' },   // it can go live without one
    { id: 'price', label: 'Needs price' },
  ],
};
// Nothing is live on these to filter by.
FILTERS.boygardening = FILTERS.website.filter((f) => f.id !== 'notlive');
FILTERS.facebook = FILTERS.palmstreet;

// The For Sale tab: plants ready to sell, in ONE pool (2026-11-19), each
// with its short code, several photos and videos, and a note for the team.
// Its lists: Palmstreet (the CSV, sale events), the brand's website (the
// Shopify store) and, for BAE, BoyGardening's website (not connected: plants
// wait there) and Facebook (the tab writes the post to paste). Select plants on any → Edit (price, listing name, note), Sale
// event, Tags, Remove, or move them to another list. BAE's website lists have
// tabs of their own by type of plant, and
// under Anthurium by where they come from (websiteTabs.js): anthuriums added
// on one of those go in it. Which plants are on a website's list is an admin's
// call (the CEO runs the rest of the tab, 2026-11-20, makes live what's on it,
// 2026-12-31, and confirms each plant's name, price
// and event, 2026-12-18 — confirm.js).
// Plus a calendar of sale events to put plants into. Phone first. Adding plants goes straight on to their photos
// (MediaWalkthrough); every upload runs in the tab's background uploader
// (useMediaUploads). Nothing goes on the website, or changes there, until
// someone confirms it (2026-12-25): PublishSheet, or the button in PlantSheet.
export function ForSaleView({ items, sales, isBae, isAdmin, userName, varieties, sellers, onSellerAdded, onReloadSellers, showToast, onItemsMerged, onPrintLabels, onSaveSale }) {
  // 'pools' (before the two lists) opens on Palmstreet.
  const [storedView, setViewRaw] = useStored('forsale.view', 'palmstreet', TABS);
  const lists = listsFor(isBae);
  const view = storedView === 'calendar' || lists.some((l) => l.id === storedView) ? storedView : 'palmstreet';
  const list = lists.find((l) => l.id === view) || lists[0];   // the open list (the calendar counts as Palmstreet)
  const tab = list.id;
  const websiteName = lists.find((l) => l.pool === ON_WEBSITE).label;
  // The website lists' open tab: the type of plant, and the one under Anthurium.
  const [plantView, setPlantView] = useStored('forsale.websiteTab', 'all', [...withAll(PLANT_TABS), 'merch']);
  const [anthView, setAnthView] = useStored('forsale.anthuriumTab', 'all', withAll(ANTHURIUM_TABS));
  // Merch is a tab of theBAE Website only; on the other website list it's All.
  const merchTab = isBae && tab === 'website';
  const onMerch = merchTab && plantView === 'merch';
  const [merchCount, setMerchCount] = useState(null);
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState(() => new Set());
  const [moving, setMoving] = useState(null);   // the list they're moving to | 'webtab' | 'event' | 'remove' while a bulk change runs
  const [tabFor, setTabFor] = useState(null);   // bulk "which Anthurium tab" picker: the website list they're moving to | 'webtab' (change it)
  const [tabKey, setTabKey] = useState(null);   // the tab being saved there ('auto' = sort them)
  const [eventFor, setEventFor] = useState(false);   // bulk "Sale event" picker open
  const [editing, setEditing] = useState(false);     // bulk Edit open
  const [bulkKey, setBulkKey] = useState(null);       // the event being saved there ('none' = No event)
  const [eventFilter, setEventFilter] = useState('');  // '' any · 'none' · a sale id
  const [status, setStatus] = useState(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);       // New plants open
  const [newSeller, setNewSeller] = useState(null);       // whose: a consignment seller, or null = ours
  const [stranded, setStranded] = useState(null);         // { ids, to, websiteTab } new plants that didn't get into For Sale
  const [openId, setOpenId] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [justAdded, setJustAdded] = useState([]);
  const [justVerb, setJustVerb] = useState('Added');   // what the print prompt says happened
  const [pushing, setPushing] = useState(null);         // { done, total } while "Make all live" runs
  const [publishing, setPublishing] = useState(null);   // { picked: ids | null } while confirming for the website
  const [renumbering, setRenumbering] = useState(false);
  const [byName, setByName] = useState(null);   // files for "Videos by name" ([] = opened empty)
  const [walk, setWalk] = useState(null);   // plant ids going through photos & video
  const syncingRef = useRef(false);
  const pendingRef = useRef(new Set());   // plants to sync once the running sync ends

  const shopifyOn = !!status?.shopify?.configured;
  // Tags always print in code order (A1, A2, A3 …) so the packer can peel
  // them off in the order the pots stand, whatever order the list shows.
  const printTags = useCallback((its) => onPrintLabels(sortByCode(its)), [onPrintLabels]);
  const canWebsite = !!isAdmin;   // on and off the website lists; the server checks too (api/_lib/pool.js)
  // Migration 0055: several videos per plant + the team note (assumed in
  // until the status read says otherwise — the server copes either way).
  const notesOn = status?.notesMigrated !== false;
  const openSaleIds = useMemo(() => openSaleIdSet(sales), [sales]);
  const pausedSaleIds = useMemo(() => pauseSaleIdSet(sales), [sales]);
  const events = useMemo(() => openEvents(sales), [sales]);
  const saleById = useMemo(() => new Map((sales || []).map((s) => [s.id, s])), [sales]);
  const byId = useMemo(() => new Map((items || []).map((i) => [i.id, i])), [items]);
  const sellerById = useMemo(() => new Map((sellers || []).map((s) => [s.id, s])), [sellers]);
  const tabOf = useCallback((i) => websiteTabOf(i, sellerById), [sellerById]);
  // The species and brand a website plant's listing carries (BAE).
  const onSiteList = (i) => !!listOf(i, lists)?.site;
  const labelsOf = (i) => (isBae && onSiteList(i) ? { species: speciesOf(i), brand: brandOf(i, sellerById) } : null);
  // The website tab that's open, or null: All, another list, or a brand
  // without them.
  const webTab = useMemo(() => (isBae && list.site ? websiteTab(plantView, anthView) : null), [isBae, list, plantView, anthView]);
  const byIdRef = useRef(byId);
  useEffect(() => { byIdRef.current = byId; });

  // A failed status read keeps the last good one (a blip must not switch
  // the Shopify sync off until the tab is reopened).
  const loadStatus = useCallback(async () => {
    try { setStatus(await api.poolStatus()); } catch (e) { setStatus((prev) => (prev ? { ...prev, error: e.message } : { migrated: true, shopify: null, error: e.message })); }
  }, []);
  useEffect(() => {
    let alive = true;
    api.poolStatus()
      .then((r) => { if (alive) setStatus(r); })
      .catch((e) => { if (alive) setStatus((prev) => (prev ? { ...prev, error: e.message } : { migrated: true, shopify: null, error: e.message })); });
    return () => { alive = false; };
  }, []);

  // Shopify, both ways. A full pass loops while the server says listings
  // are still behind (it works in time-boxed batches).
  const runSync = useCallback(async ({ itemIds, force = false, quiet = false } = {}) => {
    if (!shopifyOn) return;
    if (syncingRef.current) {
      // A plant changed while a sync runs: queue it, don't drop it.
      for (const id of itemIds || []) pendingRef.current.add(id);
      return;
    }
    syncingRef.current = true;
    setSyncing(true);
    try {
      let prevRemaining = Infinity;
      for (let round = 0; round < 8; round++) {
        const r = await api.poolSync({ itemIds, force: force && round === 0 });
        if (r.items?.length) onItemsMerged(r.items);
        if (!quiet && r.orders?.error) showToast(`Shopify orders: ${r.orders.error}`, 'error');
        if (!quiet && r.listing?.error) showToast(`Shopify listings: ${r.listing.error}`, 'error');
        const sold = r.orders?.soldIds?.length || 0;
        if (sold) showToast(`Shopify: ${sold} plant${sold === 1 ? '' : 's'} sold — boxes are on the Shipping tab`);
        // Another full round only while it's still making headway.
        const L = r.listing || {};
        const stuck = !L.processed || L.busy || (L.errors?.length || 0) >= L.processed || !(L.remaining < prevRemaining);
        if (itemIds || !(L.remaining > 0) || stuck) break;
        prevRemaining = L.remaining;
      }
      await loadStatus();
    } catch (e) {
      if (!quiet) showToast(e.message || 'Shopify sync failed', 'error');
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      if (pendingRef.current.size) {
        const ids = [...pendingRef.current];
        pendingRef.current.clear();
        setTimeout(() => runSyncRef.current?.({ itemIds: ids, quiet: true }), 0);
      }
    }
  }, [shopifyOn, onItemsMerged, showToast, loadStatus]);
  const runSyncRef = useRef(null);
  useEffect(() => { runSyncRef.current = runSync; }, [runSync]);

  // After a Website plant's photo / video / price edits: ask the server whether
  // its listing is behind now (it doesn't change until confirmed).
  const itemsRef = useRef(items);
  useEffect(() => { itemsRef.current = items; });
  const followShopify = useCallback((id) => {
    const it = (itemsRef.current || []).find((i) => i.id === id);
    if (onWebsite(it)) runSyncRef.current?.({ itemIds: [id], quiet: true });
  }, []);
  // Before migration 0053 the server can't keep a plant's photo list, so
  // don't show one this session only to lose it on reload.
  const photosMigratedRef = useRef(true);
  useEffect(() => { photosMigratedRef.current = status?.photosMigrated !== false; });
  const mergeMedia = useCallback((rows) => onItemsMerged(photosMigratedRef.current
    ? rows : rows.map(({ photoUrls: _drop, ...r }) => r)), [onItemsMerged]);
  const queue = useMediaUploads({ onMerged: mergeMedia, onSettled: followShopify, showToast, multiVideo: notesOn });
  // Videos named by plant code can be dropped anywhere here. Dropped on an
  // open plant but named for others, they go by their names too (true = taken).
  const uploads = {
    ...queue,
    takeByName: (clips, item) => {
      if (!namedForOthers(clips, item, items, inForSale)) return false;
      setByName(clips);
      return true;
    },
  };
  const dropping = useFileDrop((files) => setByName(files));
  const uploadingIds = useMemo(() => new Set(uploads.jobs.map((j) => j.itemId)), [uploads.jobs]);

  useEffect(() => {
    if (!shopifyOn) return undefined;
    const first = setTimeout(() => runSync({ quiet: true }), 0);
    const id = setInterval(() => { if (document.visibilityState === 'visible') runSync({ quiet: true }); }, SYNC_EVERY_MS);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [shopifyOn, runSync]);

  // Someone confirmed these: put them on the website as they stand. true =
  // all of them went.
  const publish = useCallback(async (list, onProgress) => {
    try {
      const r = await publishAll(list, { send: api.poolPublish, onItems: onItemsMerged, onProgress });
      const n = r.live.length;
      const sku = (x) => { const i = byIdRef.current.get(x.id); return i?.saleCode || x.sku || i?.sku || 'a plant'; };
      const bad = r.errors[0] ? `${r.errors.length} failed — ${sku(r.errors[0])}: ${r.errors[0].error}`
        : r.skipped[0] ? `${r.skipped.length} not put live — ${sku(r.skipped[0])} ${r.skipped[0].reason}`
          : r.remaining.length ? `${r.remaining.length} not done yet — Shopify is busy, confirm them again` : '';
      if (bad) showToast(`${n ? `${n} live · ` : ''}${bad}`, 'error');
      else showToast(`${n} live on ${websiteName}`);
      loadStatus();
      return !bad;
    } catch (e) {
      showToast(e.message || 'Could not put them on the website', 'error');
      return false;
    }
  }, [onItemsMerged, showToast, loadStatus, websiteName]);

  // toPool: the list's pool they go on (from another list, or joining), or
  // null (out of For Sale). websiteTab: the Anthurium tab of a website list to
  // put the anthuriums in — ones on that list already just move there; left
  // out, they sort themselves.
  const setPoolFor = useCallback(async (ids, toPool, { websiteTab: toTab } = {}) => {
    // Read before the change lands: plants joining For Sale now (they get
    // codes), and whether any were on the website.
    const joined = ids.filter((id) => !byIdRef.current.get(id)?.salePool);
    const wereOnWeb = ids.some((id) => onWebsite(byIdRef.current.get(id)));
    const onlyTab = !!toTab && ids.every((id) => byIdRef.current.get(id)?.salePool === toPool);
    const to = listsFor(isBae).find((l) => l.pool === toPool);
    try {
      const r = await api.poolSet({ itemIds: ids, pool: toPool, websiteTab: toTab });
      if (r.items?.length) onItemsMerged(r.items);
      const n = r.items?.length || 0;
      const range = joined.length ? codeRange((r.items || []).filter((i) => joined.includes(i.id)).map((i) => i.saleCode)) : '';
      if (r.skipped?.length) {
        const first = r.skipped[0];
        showToast(`${n ? `${n} done · ` : ''}${r.skipped.length} skipped — ${first.sku || 'a plant'} ${first.reason}`, 'error');
      } else if (onlyTab) {
        showToast(`${n} moved to ${websiteTab('anthurium', toTab).label}`);
      } else if (toPool) {
        const where = isBae && to.site ? websiteTabSummary(r.items, sellerById) : '';
        const note = toPool === ON_WEBSITE ? 'not live until you confirm' : wereOnWeb ? `off ${websiteName}` : '';
        showToast(`${n} ${joined.length ? 'added' : 'moved'} to ${to.label}${range ? ` — ${range}` : ''}${where ? ` · ${where}` : ''}${note ? ` — ${note}` : ''}`);
      } else {
        showToast(`Took ${n} out of For Sale`);
      }
      if (r.shopify?.error) showToast(`Shopify: ${r.shopify.error}`, 'error');
      return r;
    } catch (e) {
      showToast(e.message || 'Could not update the pool', 'error');
      return null;
    }
  }, [onItemsMerged, showToast, isBae, sellerById, websiteName]);

  // ids come newest first (the picker's order); they're sent in scan order
  // so the codes count up the way the plants were scanned. On a website list
  // (admins) they go straight onto it, into the tab that's open.
  const addTo = list.site && !canWebsite ? lists[0] : list;
  const addTab = addTo.site ? webTab : null;
  const addToPool = (ids, opts) => joinPool([...ids].reverse(), addTo, { ...opts, websiteTab: addTab?.sub });
  // Where the New plants window says they go: the open tab, unless a row is
  // another type of plant (that one goes in its own).
  const newPlantsTo = (varietyNames) => (addTab && varietyNames.every((variety) => plantTabOf({ variety }) === addTab.plant)
    ? `${addTab.label} on ${addTo.label}` : addTo.label);
  // ids in the order their codes should count up.
  const joinPool = async (ids, to, { media = false, websiteTab: toTab } = {}) => {
    // Ones that only move here from another Anthurium tab have their code, tag
    // and photos already.
    const joining = new Set(ids.filter((id) => !byIdRef.current.get(id)?.salePool));
    const r = await setPoolFor(ids, to.pool, { websiteTab: toTab });
    if (!r) return false;
    setView(to.id);
    const got = new Set((r.items || []).map((i) => i.id));
    const added = ids.filter((id) => got.has(id) && joining.has(id));
    if (added.length) { setJustAdded(added); setJustVerb('Added'); }
    loadStatus();
    if (media && added.length) setWalk(added);
    return true;
  };

  // New plants: create them in the inventory (the server gives each its
  // SKU), then put them on this list in the order typed. Throws only when
  // nothing was created, so the window's "try again" can't make them twice;
  // created but not on the list → the banner's Try again only joins them.
  const createPlants = async (payloads, opts) => {
    let ids;
    try {
      ids = (await api.upsertItems(payloads))?.insertedIds || [];
    } catch (e) {
      if (!e.status || e.status === 504) throw new Error('No answer from the server — the plants may have been added anyway. Look for them on the Inventory tab before trying again.', { cause: e });
      throw e;
    }
    const websiteTab = addTab?.sub;
    if (!(await joinPool(ids, addTo, { ...opts, websiteTab }))) setStranded({ ids, to: addTo, websiteTab });
  };
  const retryStranded = async () => {
    if (moving) return;
    setMoving('stranded');
    try {
      if (await joinPool(stranded.ids, stranded.to, { websiteTab: stranded.websiteTab })) setStranded(null);
    } finally {
      setMoving(null);
    }
  };

  // move: the person picked this event for these plants, so ones in another
  // upcoming event move here (the calendar's Add plants leaves them be).
  const onEventAssign = async (saleId, ids, { move = false } = {}) => {
    try {
      const r = await api.eventAssign({ saleId, itemIds: ids, move });
      if (r.items?.length) onItemsMerged(r.items);
      const n = r.assignedIds?.length || 0;
      const name = saleById.get(saleId)?.name || 'the event';
      if (r.skipped?.length) showToast(`${n} added to ${name} · ${r.skipped.length} skipped (${r.skipped[0].sku} ${r.skipped[0].reason})`, n ? 'success' : 'error');
      else showToast(`${n} plant${n === 1 ? '' : 's'} added to ${name}`);
      return n > 0;
    } catch (e) {
      showToast(e.message || 'Could not add to the event', 'error');
      return false;
    }
  };

  const onEventUnassign = async (saleId, ids) => {
    try {
      const r = await api.eventUnassign({ saleId, itemIds: ids });
      if (r.items?.length) onItemsMerged(r.items);
      if (r.removedIds?.length) showToast('Taken out of the event');
      else showToast('Couldn\'t take it out — it\'s sold or in a box now', 'error');
    } catch (e) {
      showToast(e.message || 'Could not take it out', 'error');
    }
  };

  const onExportEvent = (sale) => {
    const r = exportPalmstreetCsv(sale, items);
    showToast(r.ok ? `Exported ${r.count} lots` : r.reason, r.ok ? 'success' : 'error');
  };

  // In code order, A1, A2, A3 … (2026-11-20, operator: "为什么这里的顺序不是
  // 从小到大") — the same order the tags print in. (Newest-first left plants
  // added in one batch in random order: they share one poolAddedAt.)
  const inPool = useMemo(() => poolItems(items).sort(compareByCode), [items]);
  const countOf = (l) => inPool.filter((i) => i.salePool === l.pool).length;
  const listItems = useMemo(() => inPool.filter((i) => i.salePool === list.pool), [inPool, list]);
  // …and what's in the open Website tab. Everything below works on these.
  const tabItems = useMemo(() => listItems.filter((i) => isInTab(i, webTab, sellerById)), [listItems, webTab, sellerById]);
  // The CEO's check of each plant. Admins see where it stands once the CEO
  // has started (a brand nobody confirms for shows nothing).
  const reviews = !isAdmin;
  const confirmedOf = useCallback((i) => confirmation(i, openSaleIds), [openSaleIds]);
  const showConfirm = reviews || listItems.some((i) => i.listingDetails?.confirmed);
  const notLive = useCallback((i) => shopifyBadge(i, pausedSaleIds, shopifyOn).tone !== 'ok', [pausedSaleIds, shopifyOn]);
  const filters = showConfirm ? [FILTERS[tab][0], { id: 'confirm', label: 'To confirm' }, ...FILTERS[tab].slice(1)] : FILTERS[tab];
  const activeFilter = filters.some((f) => f.id === filter) ? filter : 'all';
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const evOf = (i) => (i.saleId && openSaleIds.has(i.saleId) ? i.saleId : 'none');
    return tabItems
      .filter((i) => !eventFilter || evOf(i) === eventFilter)
      .filter((i) => activeFilter === 'all' || (activeFilter === 'notlive' ? notLive(i) : activeFilter === 'confirm' ? !confirmedOf(i) : readiness(i).includes(activeFilter)))
      .filter((i) => !s || [i.saleCode, i.sku, i.name, i.variety, i.listingDetails?.title, i.staffNote].some((f) => String(f || '').toLowerCase().includes(s)));
  }, [tabItems, q, activeFilter, eventFilter, openSaleIds, notLive, confirmedOf]);
  const needs = useMemo(() => ({
    notlive: tabItems.filter(notLive).length,
    confirm: tabItems.filter((i) => !confirmedOf(i)).length,
    photo: tabItems.filter((i) => !photosOf(i).length).length,
    video: tabItems.filter((i) => !videosOf(i).length).length,
    price: tabItems.filter((i) => !(Number(i.listingPrice) > 0)).length,
  }), [tabItems, notLive, confirmedOf]);
  // Confirming walks the plants shown, in code order, from the one that's
  // open — round to the ones skipped earlier at the end.
  const toConfirm = shown.filter((i) => !confirmedOf(i));
  const nextToConfirm = (cur) => {
    const rest = toConfirm.filter((i) => i.id !== cur.id);
    return rest.find((i) => compareByCode(i, cur) > 0) || rest[0] || null;
  };

  // Selection (Select → tap plants → Edit / move / Sale event / Tags /
  // Remove). Only plants still on this list count — one sold or moved
  // meanwhile drops out.
  const picked = useMemo(() => tabItems.filter((i) => sel.has(i.id)), [tabItems, sel]);
  const pickedAnth = picked.filter(isAnthurium);
  // Ready to confirm for the website: not up, or up with changes.
  // One still uploading waits for its photos.
  const canConfirm = (i) => onWebsite(i) && !uploadingIds.has(i.id) && !!shopifyBadge(i, pausedSaleIds, shopifyOn).confirm;
  const toPublish = tab === 'website' ? shown.filter(canConfirm) : [];
  const pickedPublish = picked.filter(canConfirm);
  // Every plant shown that's ready, in one go. Still a person's decision: it
  // only runs from the button, after they say yes.
  const pushAll = async () => {
    const ready = toPublish;
    if (pushing || !ready.length) return;
    const waiting = shown.filter((i) => !canConfirm(i) && !(isUp(i) && shopifyBadge(i, pausedSaleIds, shopifyOn).tone === 'ok')).length;
    if (!window.confirm(pushAllQuestion(ready, { site: list.label, waiting, elsewhere: listItems.filter(canConfirm).length - ready.length }))) return;
    stopSelecting();
    setPushing({ done: 0, total: ready.length });
    try {
      await publish(ready, (done) => setPushing({ done, total: ready.length }));
    } finally {
      setPushing(null);
    }
  };
  const toggleSel = (id) => setSel((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const stopSelecting = () => { setSelecting(false); setSel(new Set()); setEditing(false); setEventFor(false); setTabFor(null); };
  // A new list starts with nothing selected (and its own filters).
  const setView = (v) => { if (v !== view) { stopSelecting(); setEventFilter(''); } setViewRaw(v); };
  const openWebTab = (plant, sub) => { if (plant !== plantView || sub !== anthView) stopSelecting(); setPlantView(plant); setAnthView(sub); };
  const allShownPicked = shown.length > 0 && shown.every((i) => sel.has(i.id));
  // Bulk move to another list. From one website to the other they keep the
  // Anthurium tab they're in.
  const moveTo = async (to) => {
    if (!picked.length || moving) return;
    setMoving(to.id);
    try {
      const r = await setPoolFor(picked.map((i) => i.id), to.pool);
      if (r) stopSelecting();
    } finally {
      setMoving(null);
    }
  };

  // The "which Anthurium tab" picker's choice: put the selected plants on that
  // website's list with the anthuriums in it (null = sort them), or move
  // anthuriums already on this one.
  const tabTo = lists.find((l) => l.id === tabFor);
  const pickTab = async (id) => {
    const going = tabTo ? picked : pickedAnth.filter((i) => tabOf(i).sub !== id);
    if (moving) return;
    if (!going.length) { showToast(`Already in ${websiteTab('anthurium', id).label}`); setTabFor(null); return; }
    setMoving(tabFor);
    setTabKey(id ?? 'auto');
    try {
      const r = await setPoolFor(going.map((i) => i.id), (tabTo || list).pool, { websiteTab: id ?? undefined });
      if (r) stopSelecting();
    } finally {
      setMoving(null);
      setTabKey(null);
    }
  };

  // Bulk Remove: out of For Sale, back to plain inventory (off the website
  // too — admins only there; the server skips website plants for the CEO).
  const canRemove = !list.site || canWebsite;
  const bulkRemove = async () => {
    if (!picked.length || moving) return;
    const n = picked.length;
    const web = picked.some(onWebsite);
    if (!window.confirm(`Take ${n} plant${n === 1 ? '' : 's'} out of For Sale${web ? ` and off ${websiteName}` : ''}? ${n === 1 ? 'It stays' : 'They stay'} in the inventory.`)) return;
    setMoving('remove');
    try {
      const r = await setPoolFor(picked.map((i) => i.id), null);
      if (r) stopSelecting();
    } finally {
      setMoving(null);
    }
  };

  // Bulk: put the selected plants in one event (moving them out of any
  // other upcoming one), or take them out of their events.
  const bulkEvent = async (saleId) => {
    if (moving) return;
    const inOther = picked.filter((i) => i.saleId && openSaleIds.has(i.saleId) && i.saleId !== saleId);
    const numbered = inOther.filter((i) => i.lotNumber).length;
    if (numbered && !window.confirm(`${numbered} of them ${numbered === 1 ? 'has' : 'have'} a number in another event's lineup. ${saleId ? 'Move' : 'Take out'} anyway?`)) return;
    setMoving('event');
    setBulkKey(saleId ?? 'none');
    try {
      if (saleId) {
        const ok = await onEventAssign(saleId, picked.map((i) => i.id), { move: true });
        if (!ok) return;
      } else {
        const groups = new Map();
        for (const i of inOther) { if (!groups.has(i.saleId)) groups.set(i.saleId, []); groups.get(i.saleId).push(i.id); }
        if (!groups.size) { showToast('None of them are in an event'); return; }
        for (const [sid, ids] of groups) await onEventUnassign(sid, ids);
      }
      setEventFor(false);
      stopSelecting();
    } finally {
      setMoving(null);
      setBulkKey(null);
    }
  };

  // The Palmstreet CSV: the Palmstreet list's plants (one
  // plant listed in two stores could sell twice) and aren't lined up in an
  // upcoming event (they sell in that event).
  const exportPool = () => {
    const offSite = inPool.filter((i) => i.salePool === IN_POOL);
    const listable = offSite.filter((i) => !(i.saleId && openSaleIds.has(i.saleId)));
    const held = offSite.length - listable.length;
    const web = inPool.length - offSite.length;   // on the other lists
    const r = exportPoolToPalmstreet(listable);
    if (!r.ok) {
      showToast(!listable.length && (held || web)
        ? `Nothing to export — ${[held && `${held} in an upcoming sale event`, web && `${web} on another list`].filter(Boolean).join(', ')}`
        : r.reason, 'error');
      return;
    }
    showToast(`Exported ${r.count} plants${r.unpriced ? ` · ${r.unpriced} at $0 (no price)` : ''}${held ? ` · ${held} in an upcoming event` : ''}${web ? ` · ${web} on another list left out` : ''}`);
  };

  // The Palmstreet CSV of exactly the selected plants. They stay selected.
  const exportPicked = () => {
    const ids = new Set(picked.map((i) => (openSaleIds.has(i.saleId) ? i.saleId : null)));
    const event = ids.size === 1 ? saleById.get([...ids][0]) || null : null;
    const r = exportSelectedToPalmstreet(picked, { openSaleIds, event });
    if (!r.ok) { showToast(r.reason, 'error'); return; }
    showToast(`Exported ${r.count} plant${r.count === 1 ? '' : 's'}${r.unpriced ? ` · ${r.unpriced} at $0 (no price)` : ''}${r.giveaways ? ` · ${r.giveaways} giveaway${r.giveaways === 1 ? '' : 's'} left out` : ''}`);
  };

  // The Facebook post, to paste there: code, name and price per plant. The
  // button's: the plants shown that aren't in an upcoming event (they sell in
  // that one); with some selected: exactly those.
  const toPost = tab === 'facebook' ? shown.filter((i) => !(i.saleId && openSaleIds.has(i.saleId))) : [];
  const copyPost = async (plants) => {
    const text = facebookPost({ name: 'Plants for sale' }, plants);
    const unpriced = plants.filter((i) => !(Number(i.listingPrice) > 0)).length;
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Post copied — ${plants.length} plant${plants.length === 1 ? '' : 's'}${unpriced ? ` · ${unpriced} with no price` : ''}. Paste it on Facebook.`);
    } catch {
      window.prompt('Copy the post text:', text);
    }
  };

  // Codes: A1, A2 … — the brand's current letter comes from the server
  // (status.codes); once the pool is empty the next plant starts the next
  // letter (a letter that only just started stays a minute).
  const codeState = status?.codes || null;
  const oldCoded = useMemo(() => inPool.filter((i) => !parseSeriesCode(i.saleCode)), [inPool]);
  // The codes a switch would give them ("A1–A19").
  const renumberTo = useMemo(() => {
    const series = codeState?.series || 'A';
    const from = seriesMax((items || []).map((i) => i.saleCode), series) + 1;
    const to = from + oldCoded.length - 1;
    return to > from ? `${seriesCode(series, from)}–${seriesCode(series, to)}` : seriesCode(series, from);
  }, [codeState, items, oldCoded.length]);
  const nextLetter = !codeState ? 'A'
    : nowMs() - Date.parse(codeState.startedAt || 0) < 60 * 1000 ? codeState.series : nextSeries(codeState.series);
  const renumber = async () => {
    if (renumbering) return;
    if (!window.confirm(`Give the ${oldCoded.length} plant${oldCoded.length === 1 ? '' : 's'} with old codes ${renumberTo}? Their tags need printing again.`)) return;
    setRenumbering(true);
    try {
      const r = await api.poolRenumber();
      if (r.items?.length) onItemsMerged(r.items);
      const ids = (r.items || []).map((i) => i.id);
      const range = codeRange((r.items || []).map((i) => i.saleCode));
      showToast(`Renumbered ${ids.length}${range ? ` — ${range}` : ''}`);
      if (ids.length) { setJustAdded(ids); setJustVerb('Renumbered'); }
      loadStatus();
    } catch (e) {
      showToast(e.message || 'Could not renumber', 'error');
    } finally {
      setRenumbering(false);
    }
  };

  const cleanup = async () => {
    try {
      const plan = await api.mediaCleanup({ dryRun: true, days: 14 });
      if (!plan.photos && !plan.videos) { showToast('Nothing to clean — no media on plants shipped 14+ days ago'); return; }
      if (!window.confirm(`Delete ${plan.photos} photo${plan.photos === 1 ? '' : 's'} and ${plan.videos} video${plan.videos === 1 ? '' : 's'} of plants shipped 14+ days ago (or trashed)? This can't be undone.`)) return;
      const r = await api.mediaCleanup({ dryRun: false, days: 14 });
      showToast(`Deleted ${r.photos} photos and ${r.videos} videos`);
    } catch (e) {
      showToast(e.message || 'Cleanup failed', 'error');
    }
  };

  const openItem = openId ? byId.get(openId) : null;
  const upNow = uploads.jobs.find((j) => j.kind === 'video' && j.state === 'up');
  const unmigrated = status && status.migrated === false;
  const photosUnmigrated = status && status.migrated !== false && status.photosMigrated === false;
  const notesUnmigrated = status && status.migrated !== false && status.notesMigrated === false;

  // The CEO's version of a plant's window. One opened from the calendar is
  // confirmed on its own; a plant no longer for sale has nothing to confirm.
  const reviewFor = (i) => {
    if (!reviews || !i.salePool || !isForSale(i)) return null;
    const next = view === 'calendar' ? null : nextToConfirm(i);
    return { by: userName, left: needs.confirm, hasNext: !!next, onNext: () => setOpenId(next?.id ?? null) };
  };

  const subtitle = view === 'calendar' ? 'Sale events — put plants into them.'
    : onMerch ? `Merch for ${list.label}. Nothing goes live until you make it live.`
    : list.site ? `Plants for ${list.label}. ${tab === 'website' ? 'Nothing goes live until you make it live.' : 'They wait here until that website is connected.'}`
      : tab === 'facebook' ? 'Plants to post on Facebook. Copy the post and paste it there.'
        : `Plants for Palmstreet — the CSV and sale events${canWebsite ? '. Select some to move them to another list' : ''}.`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="page-title">For Sale</h2>
          <p className="text-xs text-gray-500 hidden sm:block">{subtitle}</p>
        </div>
        <div className={`${lists.length > 2 ? 'grid grid-cols-2' : 'flex'} sm:flex w-full sm:w-auto rounded-xl bg-gray-100 p-1 lg:w-full lg:gap-6 lg:rounded-none lg:bg-transparent lg:p-0 lg:border-b lg:border-gray-200 lg:overflow-x-auto lg:overflow-y-hidden`} role="tablist">
          {[
            ...lists.map((l) => ({ id: l.id, label: l.label, icon: l.site ? Globe : l.id === 'facebook' ? Megaphone : LayoutGrid, n: countOf(l) })),
            { id: 'calendar', label: 'Calendar', icon: CalendarDays },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id} type="button" role="tab" aria-selected={view === t.id} onClick={() => setView(t.id)}
                className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-3 py-1.5 rounded-lg text-sm font-semibold whitespace-nowrap ${lists.length > 2 && t.id === 'calendar' ? 'col-span-2' : ''} lg:px-0 lg:pt-1 lg:pb-2.5 lg:rounded-none lg:bg-transparent lg:shadow-none lg:border-b-2 ${view === t.id ? 'bg-white shadow text-gray-900 lg:border-gray-900' : 'text-gray-500 lg:border-transparent lg:hover:text-gray-900'}`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${lists.length > 2 ? 'hidden sm:block lg:hidden xl:block' : ''}`} /> {t.label}
                {t.n != null && <span className={`text-xs tabular-nums ${view === t.id ? 'text-gray-500' : 'text-gray-400'}`}>{t.n}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {list.site && isBae && (
        <WebsiteTabs items={listItems} sellerById={sellerById} plant={plantView === 'merch' && !onMerch ? 'all' : plantView} sub={anthView} merch={merchTab ? { count: merchCount } : null} onOpen={openWebTab} />
      )}

      {unmigrated && (
        <div className="flex gap-2 items-start bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3 py-2.5 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>The For Sale tab needs migration <b>0052_for_sale_pools</b>. Run it in the Supabase SQL editor, then reload.</span>
        </div>
      )}
      {photosUnmigrated && (
        <div className="flex gap-2 items-start bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3 py-2.5 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>Run migration <b>0053_plant_photo_urls</b> in the Supabase SQL editor — until then extra photos are saved, but the CSV and Shopify only get each plant's cover photo.</span>
        </div>
      )}
      {notesUnmigrated && (
        <div className="flex gap-2 items-start bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3 py-2.5 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>Run migration <b>0055_plant_videos_notes</b> in the Supabase SQL editor — until then each plant keeps one video and notes can't be saved.</span>
        </div>
      )}
      {tab === 'boygardening' && status?.boyGardeningMigrated === false && (
        <div className="flex gap-2 items-start bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3 py-2.5 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>Run migration <b>0057_boygardening_list</b> in the Supabase SQL editor, then reload — until then no plants can go on this list.</span>
        </div>
      )}
      {tab === 'facebook' && status?.facebookMigrated === false && (
        <div className="flex gap-2 items-start bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3 py-2.5 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>Run migration <b>0058_facebook_list</b> in the Supabase SQL editor, then reload — until then no plants can go on this list.</span>
        </div>
      )}
      {uploads.jobs.length > 0 && (
        <div className="flex items-center gap-2 bg-gray-900 text-white rounded-xl px-3 py-2 text-xs">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span className="flex-1">
            Uploading {uploads.jobs.length} file{uploads.jobs.length === 1 ? '' : 's'}{upNow ? ` (${upNow.label} ${Math.round((upNow.pct || 0) * 100)}%)` : ''} — keep the app open until it's done.
          </span>
        </div>
      )}
      {uploads.failed.length > 0 && (
        <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-sm text-red-900">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1 min-w-0 break-words">
            {uploads.failed.length} upload{uploads.failed.length === 1 ? '' : 's'} didn't go through: {[...new Set(uploads.failed.map((f) => f.label))].slice(0, 12).join(', ')}{new Set(uploads.failed.map((f) => f.label)).size > 12 ? ' …' : ''}. {uploads.failed[0].error}
          </span>
          <button type="button" onClick={uploads.retryFailed} className="shrink-0 px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold">Try again</button>
          <button type="button" aria-label="Dismiss" onClick={uploads.dismissFailed} className="shrink-0 p-1 text-red-700"><X className="w-4 h-4" /></button>
        </div>
      )}
      {dropping && (
        <div className="fixed inset-0 z-50 bg-emerald-900/60 flex items-center justify-center p-6 pointer-events-none">
          <div className="rounded-2xl bg-white px-6 py-5 text-center shadow-xl">
            <p className="font-semibold text-gray-900">Drop the videos</p>
            <p className="text-sm text-gray-600">Each goes to the plant its file is named for, like <b className="font-mono">C59.mp4</b></p>
          </div>
        </div>
      )}

      {view === 'calendar' ? (
        <SaleCalendar
          items={items}
          sales={sales}
          isBae={isBae}
          showToast={showToast}
          onSaveSale={onSaveSale}
          onEventAssign={onEventAssign}
          onEventUnassign={onEventUnassign}
          onExportEvent={onExportEvent}
          onOpenPlant={(i) => setOpenId(i.id)}
        />
      ) : onMerch ? (
        <MerchSection isAdmin={canWebsite} showToast={showToast} onCount={setMerchCount} />
      ) : (
        <>
          {tab === 'website' && (
            <ShopifyPanel status={status?.shopify} syncing={syncing} isAdmin={isAdmin}
              onSync={() => runSync({ force: true })}
              onDismiss={async (keys) => {
                try { await api.poolSync({ dismissProblems: keys }); } catch (e) { showToast(e.message || 'Could not dismiss', 'error'); }
                loadStatus();
              }} />
          )}

          {tab === 'boygardening' && (
            <div className="flex items-start gap-2 bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-700">
              <Store className="w-4 h-4 mt-0.5 shrink-0" />
              <span><b className="text-gray-900">boygardening.com isn't connected yet.</b> Add, edit and move plants here now — making them live from this tab comes once it is.</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {reviews && toConfirm.length > 0 && (
              <button
                type="button" onClick={() => { stopSelecting(); setOpenId(toConfirm[0].id); }}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-lg bg-gray-900 active:bg-gray-700 text-white text-sm font-semibold"
              >
                <CheckCheck className="w-4 h-4" /> Confirm plants ({toConfirm.length})
              </button>
            )}
            {(pushing || toPublish.length > 0) && (
              <div className="w-full sm:w-auto flex gap-2">
                <button
                  type="button" onClick={pushAll} disabled={!!pushing}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-lg bg-emerald-600 active:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-70"
                >
                  {pushing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
                  {pushing ? `Making live… ${pushing.done} of ${pushing.total}` : `Make all live (${toPublish.length})`}
                </button>
                {!pushing && (
                  <button
                    type="button" onClick={() => { stopSelecting(); setPublishing({ picked: null }); }} title="Look at each plant and tick the ones to make live"
                    className="inline-flex items-center justify-center px-3 py-2.5 sm:py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-800 active:bg-gray-100"
                  >
                    Choose
                  </button>
                )}
              </div>
            )}
            {(!list.site || canWebsite) && (
              <>
                <button
                  type="button" onClick={() => { setNewSeller(null); setCreating(true); }} disabled={unmigrated}
                  title="Plants that aren't in the inventory yet"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 active:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-40"
                >
                  <Plus className="w-4 h-4" /> New plants
                </button>
                <button
                  type="button" onClick={() => setAdding(true)} disabled={unmigrated}
                  title={`Scan the tags of plants already in the inventory to add them to ${addTab?.label || addTo.label} (or search by SKU / name)`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-gray-900 active:bg-gray-700 text-white text-sm font-semibold disabled:opacity-40"
                >
                  <ScanLine className="w-4 h-4" /> Scan plants
                </button>
              </>
            )}
            {tabItems.length > 0 && (
              <button
                type="button" onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm font-semibold ${selecting ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 text-gray-800 active:bg-gray-100'}`}
              >
                <CheckSquare className="w-4 h-4" /> {selecting ? 'Done' : 'Select'}
              </button>
            )}
            {/* Every plant shown, done or not; the "Needs photo" / "Needs video"
                filters narrow it to the ones still missing something. */}
            {shown.length > 0 && (
              <button
                type="button" onClick={() => setWalk(shown.map((i) => i.id))}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-800 active:bg-gray-100"
              >
                <Camera className="w-4 h-4" /> Photos &amp; video ({shown.length})
              </button>
            )}
            {tabItems.length > 0 && (
              <button
                type="button" onClick={() => setByName([])} title="Upload many videos at once — each goes to the plant whose code is its file name (or just drag them onto the page)"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-800 active:bg-gray-100"
              >
                <Film className="w-4 h-4" /> Videos by name
              </button>
            )}
            {tab === 'palmstreet' && tabItems.length > 0 && (
              <button
                type="button" onClick={exportPool} title="The Palmstreet CSV of this list's plants that aren't in an upcoming event"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-800 active:bg-gray-100"
              >
                <Download className="w-4 h-4" /> Export CSV
              </button>
            )}
            {toPost.length > 0 && (
              <button
                type="button" onClick={() => copyPost(toPost)} title="The text of a Facebook post with these plants: code, name and price"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-800 active:bg-gray-100"
              >
                <Copy className="w-4 h-4" /> Copy post ({toPost.length})
              </button>
            )}
            {shown.length > 0 && (
              <button type="button" onClick={() => printTags(shown)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-800 active:bg-gray-100">
                <Printer className="w-4 h-4" /> Tags ({shown.length})
              </button>
            )}
          </div>

          {oldCoded.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 bg-sky-50 border border-sky-200 rounded-xl px-3 py-2 text-sm text-sky-900">
              <span className="flex-1 min-w-[12rem]">
                {oldCoded.length} plant{oldCoded.length === 1 ? ' still has an old code' : 's still have old codes'} ({oldCoded[0].saleCode}{oldCoded.length > 1 ? ' …' : ''}). Switch {oldCoded.length === 1 ? 'it' : 'them'} to {renumberTo}? The tags need printing again.
              </span>
              <button type="button" onClick={renumber} disabled={renumbering} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 text-white text-xs font-semibold disabled:opacity-50">
                {renumbering && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Switch to {renumberTo}
              </button>
            </div>
          )}

          {stranded && (
            <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-sm text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="flex-1">{stranded.ids.length} new plant{stranded.ids.length === 1 ? ' is' : 's are'} in the inventory but didn't get into For Sale.</span>
              <button type="button" onClick={retryStranded} disabled={!!moving} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-600 text-white text-xs font-semibold disabled:opacity-50">
                {moving === 'stranded' && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Try again
              </button>
              <button type="button" aria-label="Dismiss" onClick={() => setStranded(null)} className="p-1 text-amber-700"><X className="w-4 h-4" /></button>
            </div>
          )}

          {justAdded.length > 0 && (
            <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 text-sm text-emerald-900">
              <span className="flex-1">{justVerb} {justAdded.length}. Print their tags so the {justVerb === 'Renumbered' ? 'new ' : ''}codes are on the pots.</span>
              <button type="button" onClick={() => { printTags(justAdded.map((id) => byId.get(id)).filter(Boolean)); setJustAdded([]); }} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold">
                Print {justAdded.length}
              </button>
              <button type="button" aria-label="Dismiss" onClick={() => setJustAdded([])} className="p-1 text-emerald-700"><X className="w-4 h-4" /></button>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code, SKU or name" className="input pl-9 text-base" />
              </div>
              {events.length > 0 && (
                <select
                  value={eventFilter} onChange={(e) => setEventFilter(e.target.value)} aria-label="Sale event"
                  className={`input w-auto max-w-[45%] text-sm ${eventFilter ? 'border-emerald-500 bg-emerald-50' : ''}`}
                >
                  <option value="">Any event</option>
                  {events.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  <option value="none">No event</option>
                </select>
              )}
            </div>
            <div className="flex gap-1.5 overflow-x-auto -mx-1 px-1 pb-0.5">
              {filters.map((f) => (
                <button
                  key={f.id} type="button" onClick={() => setFilter(f.id)}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border ${activeFilter === f.id ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 text-gray-600'}`}
                >
                  {f.label}{f.id === 'all' ? ` · ${tabItems.length}` : needs[f.id] ? ` · ${needs[f.id]}` : ''}
                </button>
              ))}
            </div>
          </div>

          {selecting && (
            <div className="sticky top-16 sm:top-28 lg:top-[4.5rem] z-20 bg-gray-900 text-white rounded-xl px-3 py-2 shadow-md space-y-2">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-semibold">{picked.length ? `${picked.length} selected` : 'Tap plants to select them'}</span>
                <span className="flex-1" />
                {shown.length > 0 && (
                  <button
                    type="button" className="text-xs underline text-gray-300"
                    onClick={() => setSel(allShownPicked ? new Set() : new Set(shown.map((i) => i.id)))}
                  >
                    {allShownPicked ? 'Clear' : `Select all ${shown.length}`}
                  </button>
                )}
                <button type="button" aria-label="Stop selecting" onClick={stopSelecting} className="p-1 text-gray-300"><X className="w-4 h-4" /></button>
              </div>
              {picked.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button" onClick={() => setEditing(true)} disabled={!!moving}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white text-gray-900 active:bg-gray-200 text-sm font-semibold disabled:opacity-40"
                  >
                    <Pencil className="w-4 h-4" /> Edit ({picked.length})
                  </button>
                  {pickedPublish.length > 0 && (
                    <button
                      type="button" onClick={() => setPublishing({ picked: pickedPublish.map((i) => i.id) })} disabled={!!moving}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500 active:bg-emerald-600 text-white text-sm font-semibold disabled:opacity-40"
                    >
                      <Globe className="w-4 h-4" /> Confirm &amp; go live ({pickedPublish.length})
                    </button>
                  )}
                  {lists.filter((l) => l !== list && (canWebsite || (!l.site && !list.site))).map((l) => (
                    <button
                      key={l.id} type="button" disabled={!!moving}
                      onClick={() => (isBae && l.site && !list.site && pickedAnth.length ? setTabFor(l.id) : moveTo(l))}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/15 active:bg-white/25 text-sm font-semibold disabled:opacity-40"
                    >
                      {moving === l.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                      Move to {l.label} ({picked.length})
                    </button>
                  ))}
                  {canWebsite && isBae && list.site && pickedAnth.length > 0 && (
                    <button
                      type="button" onClick={() => setTabFor('webtab')} disabled={!!moving}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/15 active:bg-white/25 text-sm font-semibold disabled:opacity-40"
                    >
                      <Folder className="w-4 h-4" /> Anthurium tab ({pickedAnth.length})
                    </button>
                  )}
                  <button
                    type="button" onClick={() => setEventFor(true)} disabled={!!moving}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/15 active:bg-white/25 text-sm font-semibold disabled:opacity-40"
                  >
                    <CalendarDays className="w-4 h-4" /> Sale event ({picked.length})
                  </button>
                  <button
                    type="button" onClick={() => printTags(picked)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/15 active:bg-white/25 text-sm font-semibold"
                  >
                    <Printer className="w-4 h-4" /> Tags ({picked.length})
                  </button>
                  {tab === 'palmstreet' && (
                    <button
                      type="button" onClick={exportPicked}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/15 active:bg-white/25 text-sm font-semibold"
                    >
                      <Download className="w-4 h-4" /> Palmstreet CSV ({picked.length})
                    </button>
                  )}
                  {tab === 'facebook' && (
                    <button
                      type="button" onClick={() => copyPost(picked)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/15 active:bg-white/25 text-sm font-semibold"
                    >
                      <Copy className="w-4 h-4" /> Copy post ({picked.length})
                    </button>
                  )}
                  {canRemove && (
                    <button
                      type="button" onClick={bulkRemove} disabled={!!moving}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-500/90 active:bg-red-600 text-white text-sm font-semibold disabled:opacity-40"
                    >
                      {moving === 'remove' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                      Remove ({picked.length})
                    </button>
                  )}
                </div>
              )}
              {!canWebsite && list.site && picked.length > 0 && (
                <div className="text-[11px] text-gray-300">Only an admin can take plants off a website list.</div>
              )}
            </div>
          )}

          {shown.length === 0 ? (
            <div className="text-center text-sm text-gray-400 bg-white border border-dashed border-gray-200 rounded-2xl py-10 px-4">
              {tabItems.length ? 'Nothing matches.'
                : webTab
                  ? (canWebsite ? `Nothing in ${webTab.label} yet — tap Scan plants or New plants to add some${webTab.sub ? ' here, or select anthuriums on another tab and tap Anthurium tab' : ''}.`
                    : `Nothing in ${webTab.label} yet. An admin puts plants there.`)
                : list.site
                  ? (canWebsite ? `Nothing on the ${list.label} list yet — tap New plants or Scan plants, or select plants on another tab and tap Move to ${list.label}.`
                    : `Nothing on the ${list.label} list yet. An admin puts plants there.`)
                  : tab === 'facebook' ? 'Nothing on the Facebook list yet — tap New plants or Scan plants, or select plants on another tab and tap Move to Facebook.'
                  : inPool.length ? 'Every plant is on another list — tap New plants or Scan plants to bring more in.'
                    : `For Sale is empty — tap New plants to create some, or Scan plants to scan ones you already have. Codes start at ${nextLetter}1.`}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5">
              {shown.map((i) => (
                <PlantCard
                  key={i.id}
                  item={i}
                  event={i.saleId && openSaleIds.has(i.saleId) ? saleById.get(i.saleId) || null : null}
                  pausedSaleIds={pausedSaleIds}
                  shopifyConnected={shopifyOn}
                  uploading={uploadingIds.has(i.id)}
                  confirmed={confirmedOf(i)}
                  labels={labelsOf(i)}
                  selecting={selecting}
                  selected={selecting && sel.has(i.id)}
                  onClick={() => (selecting ? toggleSel(i.id) : setOpenId(i.id))}
                />
              ))}
            </div>
          )}

          {isAdmin && (
            <div className="pt-2 flex justify-end">
              <button type="button" onClick={cleanup} className="inline-flex items-center gap-1.5 text-xs text-gray-500 underline">
                <HardDrive className="w-3.5 h-3.5" /> Free up storage (media of shipped plants)
              </button>
            </div>
          )}
        </>
      )}

      {adding && (
        <AddPlantsSheet
          items={items} target={addTo} lists={lists} webTab={addTab} tabOf={isBae ? tabOf : null} startScanning
          onAdd={addToPool} onClose={() => setAdding(false)} showToast={showToast}
        />
      )}
      {creating && (
        <SellerIntakeModal
          destination={newPlantsTo}
          startVariety={addTab && addTab.plant !== 'rest' ? websiteTab(addTab.plant).label : ''}
          seller={newSeller}
          sellers={sellers}
          onSellerChange={setNewSeller}
          onSellerAdded={onSellerAdded}
          onReloadSellers={onReloadSellers}
          varieties={varieties}
          existingItems={items}
          isBae={isBae}
          onIntake={createPlants}
          showToast={showToast}
          onClose={() => setCreating(false)}
        />
      )}
      {editing && picked.length > 0 && (
        <BulkEditSheet
          items={picked}
          notesOn={notesOn}
          showToast={showToast}
          onMerged={onItemsMerged}
          onSaved={(ids) => {
            const web = ids.filter((id) => onWebsite(byIdRef.current.get(id)));
            if (web.length) runSync({ itemIds: web, quiet: true });
          }}
          onClose={(saved) => (saved ? stopSelecting() : setEditing(false))}
        />
      )}
      {publishing && (
        <PublishSheet
          items={publishing.picked ? tabItems.filter((i) => publishing.picked.includes(i.id) && canConfirm(i)) : toPublish}
          picked={publishing.picked} labelsOf={labelsOf} onPublish={publish}
          onClose={(done) => { setPublishing(null); if (done) stopSelecting(); }}
        />
      )}
      {walk && (
        <MediaWalkthrough
          ids={walk}
          items={items}
          uploads={uploads}
          showToast={showToast}
          onMerged={onItemsMerged}
          onChanged={followShopify}
          onClose={() => setWalk(null)}
        />
      )}
      {openItem && (
        <PlantSheet
          key={openItem.id}
          item={openItem}
          lists={lists}
          sales={sales}
          openSaleIds={openSaleIds}
          pausedSaleIds={pausedSaleIds}
          shopifyConnected={shopifyOn}
          canWebsite={canWebsite}
          webTab={isBae && onSiteList(openItem) ? tabOf(openItem) : null}
          labels={labelsOf(openItem)}
          notesOn={notesOn}
          showToast={showToast}
          uploads={uploads}
          review={reviewFor(openItem)}
          onClose={() => setOpenId(null)}
          onMerged={onItemsMerged}
          onSyncShopify={(ids) => runSync({ itemIds: ids })}
          onPrintLabel={(i) => printTags([i])}
          onSetPool={setPoolFor}
          onPublish={publish}
          onEventAssign={onEventAssign}
          onEventUnassign={onEventUnassign}
        />
      )}
      {byName && (
        <VideosByNameSheet
          files={byName} items={items} list={view === 'calendar' ? inPool : tabItems} forSale={inForSale} uploads={uploads}
          onClose={() => setByName(null)}
        />
      )}
      {tabFor && picked.length > 0 && (
        <Modal
          title={tabTo ? `Move ${picked.length} plant${picked.length === 1 ? '' : 's'} to ${tabTo.label}` : `Anthurium tab for ${pickedAnth.length} plant${pickedAnth.length === 1 ? '' : 's'}`}
          onClose={() => setTabFor(null)}
        >
          {tabTo && (
            <p className="text-sm text-gray-600 mb-3">
              Which Anthurium tab should {pickedAnth.length < picked.length ? `the ${pickedAnth.length} anthurium${pickedAnth.length === 1 ? '' : 's'}` : picked.length === 1 ? 'it' : 'they'} go in?
              {pickedAnth.length < picked.length && ` The rest go by type: ${websiteTabSummary(picked.filter((i) => !isAnthurium(i)), sellerById)}.`}
            </p>
          )}
          <WebsiteTabChoices
            value={tabFor === 'webtab' && new Set(pickedAnth.map((i) => tabOf(i).sub)).size === 1 ? tabOf(pickedAnth[0]).sub : undefined}
            auto={tabTo ? anthuriumSummary(picked, sellerById) : null}
            busy={tabKey} onPick={pickTab}
          />
        </Modal>
      )}
      {eventFor && (
        <Modal title={`Sale event for ${picked.length} plant${picked.length === 1 ? '' : 's'}`} onClose={() => setEventFor(false)}>
          <EventChoices events={events} value={undefined} busy={bulkKey} onPick={bulkEvent} />
        </Modal>
      )}
    </div>
  );
}

const nowMs = () => Date.now();

function ago(iso) {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((nowMs() - Date.parse(iso)) / 1000));
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

// Shopify connection: how to connect (env names, never values), or the
// sync's state and anything that needs a person (double sales, cancelled
// orders, unknown SKUs).
function ShopifyPanel({ status, syncing, isAdmin, onSync, onDismiss }) {
  if (!status) return null;
  if (!status.configured && !isAdmin) {
    return (
      <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-700">
        <Store className="w-4 h-4 shrink-0" /> The website (Shopify) isn't connected for this brand yet — plants on this list wait here until it is.
      </div>
    );
  }
  if (!status.configured) {
    return (
      <div className="bg-white border border-gray-200 rounded-xl px-3 py-3 text-sm text-gray-700 space-y-1.5">
        <div className="flex items-center gap-2 font-semibold text-gray-900"><Store className="w-4 h-4" /> Shopify isn't connected</div>
        <p className="text-xs text-gray-600">
          Plants on this list wait here until the store is connected. To connect: in Shopify's Dev Dashboard create an app for this store
          (scopes: products, inventory, files, publications, locations, orders, customers, fulfillment orders), install it, then add these
          Vercel environment variables and redeploy:
        </p>
        <ul className="text-xs font-mono text-gray-800 bg-gray-50 rounded-lg px-2 py-1.5 space-y-0.5">
          <li>{status.env?.shop} = your-store (the part before .myshopify.com)</li>
          <li>{status.env?.clientId}</li>
          <li>{status.env?.clientSecret}</li>
        </ul>
      </div>
    );
  }
  const problems = status.problems || [];
  return (
    <div className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm space-y-2">
      <div className="flex items-center gap-2">
        <Store className="w-4 h-4 text-lime-700 shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-gray-900 truncate">{status.shop}</div>
          <div className="text-[11px] text-gray-500">Orders checked {ago(status.lastOrderPullAt)} · listings checked {ago(status.lastListingSyncAt)}</div>
          <div className="text-[11px] text-gray-500">Nothing goes live or changes here until it's confirmed. Sold plants come off by themselves.</div>
          {status.channels?.length > 0 && (
            <div className="text-[11px] text-gray-500 truncate" title="Every listing goes on all of these sales channels">
              On: {status.channels.join(', ')}
            </div>
          )}
        </div>
        <button type="button" onClick={onSync} disabled={syncing} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 text-xs font-semibold text-gray-800 disabled:opacity-50">
          {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Check now
        </button>
      </div>
      {status.lastError && <div className="text-xs text-red-700">{status.lastError}</div>}
      {problems.length > 0 && (
        <div className="space-y-1">
          {problems.slice(0, 8).map((p) => (
            <div key={p.key} className="flex items-start gap-2 text-xs bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 text-amber-900">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span className="flex-1">{p.message}</span>
              <button type="button" onClick={() => onDismiss([p.key])} aria-label="Dismiss" className="shrink-0 p-0.5"><X className="w-3.5 h-3.5" /></button>
            </div>
          ))}
          {problems.length > 8 && <div className="text-[11px] text-gray-500">+{problems.length - 8} more</div>}
        </div>
      )}
    </div>
  );
}
