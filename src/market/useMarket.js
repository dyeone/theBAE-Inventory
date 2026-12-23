// Market prices for the screens (see pwbMarket.js). One shared store per page
// load: the saved catalog is fetched once, indexed once, and every card that
// shows a price reads the same index.
//
// Refresh: when the saved copy is missing or over a day old, the first admin /
// CEO / consultant screen that shows a market price reads their site again in
// the background and saves it — at most once per page load. Streamers and
// packers only ever read the saved copy (their screens stay light during a
// live).
import { useCallback, useContext, useEffect, useSyncExternalStore } from 'react';
import { AuthContext } from '../AuthContext.js';
import { api } from '../api.js';
import { rolesOf } from '../roles.js';
import { MARKET_BRANDS, buildIndex, fetchCatalog, isStale, lookupMarket } from './pwbMarket.js';

const REFRESH_ROLES = ['admin', 'ceo', 'consultant'];

let snap = { loaded: false, fetchedAt: null, count: 0, index: null, refreshing: false, error: null };
const subs = new Set();
const setSnap = (patch) => { snap = { ...snap, ...patch }; subs.forEach((f) => f()); };
const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };
const getSnap = () => snap;

let loading = null;
let triedRefresh = false;

function loadSaved() {
  if (!loading) {
    loading = api.getMarket()
      .then((c) => {
        const listings = Array.isArray(c?.listings) ? c.listings : [];
        setSnap({ loaded: true, fetchedAt: c?.fetchedAt || null, count: listings.length, index: listings.length ? buildIndex(listings) : null });
      })
      .catch((e) => {
        loading = null;   // let the next screen try again
        setSnap({ loaded: true, error: e.message || 'Could not load market prices' });
      });
  }
  return loading;
}

// Read their site now and save it. Resolves to { count } or throws.
export async function refreshMarket() {
  if (snap.refreshing) return { count: snap.count };
  setSnap({ refreshing: true, error: null });
  try {
    const listings = await fetchCatalog();
    if (!listings.length) throw new Error('Plants Without Borders listed no plants — try again later');
    const r = await api.saveMarket(listings);
    setSnap({ refreshing: false, fetchedAt: r?.fetchedAt || new Date().toISOString(), count: listings.length, index: buildIndex(listings), loaded: true });
    return { count: listings.length };
  } catch (e) {
    setSnap({ refreshing: false, error: e.message || 'Could not refresh market prices' });
    throw e;
  }
}

export function useMarket() {
  const { currentUser, activeBrand } = useContext(AuthContext) || {};
  const enabled = MARKET_BRANDS.includes(activeBrand);
  const canRefresh = rolesOf(currentUser).some((r) => REFRESH_ROLES.includes(r));
  const s = useSyncExternalStore(subscribe, getSnap);

  useEffect(() => {
    if (!enabled) return;
    loadSaved().then(() => {
      if (!canRefresh || triedRefresh || !isStale(snap.fetchedAt)) return;
      triedRefresh = true;
      refreshMarket().catch(() => {});   // the status line shows the error
    });
  }, [enabled, canRefresh]);

  const lookup = useCallback((variety, name) => (enabled && s.index ? lookupMarket(s.index, variety, name) : null), [enabled, s.index]);
  return { enabled, canRefresh, ...s, lookup, refresh: refreshMarket };
}
