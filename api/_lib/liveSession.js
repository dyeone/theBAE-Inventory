// Live events started from the scan screen ("Start Live Mode") for brands in
// LIVE_SESSION_BRANDS. Each click makes (or continues) one sale event, and
// every plant the scan screen lists during it is recorded in the app_settings
// row `live_session:<saleId>`:
//   { saleId, brandId, startedAt, startedBy, lastActivityAt,
//     endedAt, endedBy, closedBy: 'user' | 'auto' | 'replaced',
//     scans: [{ id, at, sku, itemId, name, variety, mode, price, listPrice,
//               forced, state: 'queued'|'pushing'|'live'|'failed', error }] }
// "End live" closes the sale event; the report reads the scans plus what
// those plants sold for (src/sales/liveSessionReport.js). Pure helpers here,
// the actions live in api/settings.js (live-show-session-*).
//
// Keep LIVE_SESSION_BRANDS identical to src/sales/liveSessionReport.js.

export const LIVE_SESSION_NS = 'live_session:';
export const LIVE_SESSION_BRANDS = new Set(['bae-gin']);
export const LIVE_SESSION_MAX_SCANS = 1500;
export const LIVE_SESSION_MAX_PER_SAVE = 200;
// No scan or save for this long → the live is over: it can't be continued,
// and the sweep ends it (sale event closed) at its last activity.
export const LIVE_SESSION_IDLE_MS = 3 * 3600_000;

const MODES = new Set(['auction', 'buy_now', 'give_away']);
const STATES = new Set(['queued', 'pushing', 'live', 'failed']);
const DONE = new Set(['live', 'failed']);

const isoOrNull = (v) => {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

export function cleanScan(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 60) : '';
  const sku = raw.sku == null ? '' : String(raw.sku).trim().slice(0, 40);
  const at = isoOrNull(raw.at);
  if (!id || !sku || !at) return null;
  const str = (v, n) => (v == null || v === '' ? null : String(v).slice(0, n));
  const num = (v) => {
    const x = parseFloat(v);
    return Number.isFinite(x) && x >= 0 && x < 1e6 ? Math.round(x * 100) / 100 : null;
  };
  return {
    id,
    at,
    sku,
    itemId: str(raw.itemId, 60),
    name: str(raw.name, 200),
    variety: str(raw.variety, 120),
    mode: MODES.has(raw.mode) ? raw.mode : null,
    price: num(raw.price),
    listPrice: num(raw.listPrice),
    forced: !!raw.forced,
    state: STATES.has(raw.state) ? raw.state : 'queued',
    error: str(raw.error, 300),
  };
}

// Merge by scan id: an incoming copy replaces the stored one (a listing moves
// queued → live / failed), everything else is kept. A late, stale copy never
// walks a finished listing back to queued. Oldest first, newest N kept.
export function mergeScans(prev, incoming) {
  const byId = new Map();
  for (const s of Array.isArray(prev) ? prev : []) if (s && s.id) byId.set(s.id, s);
  for (const raw of Array.isArray(incoming) ? incoming : []) {
    const s = cleanScan(raw);
    if (!s) continue;
    const old = byId.get(s.id);
    if (old && DONE.has(old.state) && !DONE.has(s.state)) continue;
    byId.set(s.id, s);
  }
  return [...byId.values()]
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(-LIVE_SESSION_MAX_SCANS);
}

// When the session last did anything (a scan or a save).
export function lastActivityMs(session) {
  const t = Date.parse(session?.lastActivityAt || session?.startedAt || '');
  return Number.isFinite(t) ? t : 0;
}

// Not ended and active recently enough to continue.
export function isOpenSession(session, now = Date.now()) {
  if (!session || typeof session !== 'object' || session.endedAt) return false;
  return now - lastActivityMs(session) < LIVE_SESSION_IDLE_MS;
}

// The new sale event's name / date / start, as the operator's browser sent
// them (the server runs in UTC, so an evening live would otherwise get
// tomorrow's date). Implausible values fall back to the server's clock.
export function cleanSessionStart(body, now = new Date()) {
  const nowMs = now.getTime();
  const rawDate = String(body?.date || '');
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    && Math.abs(Date.parse(`${rawDate}T12:00:00Z`) - nowMs) < 3 * 86400_000;
  const date = dateOk ? rawDate : now.toISOString().slice(0, 10);
  const name = String(body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 120) || `Live ${date}`;
  const st = isoOrNull(body?.startTime);
  const startTime = st && Math.abs(Date.parse(st) - nowMs) < 86400_000 ? st : now.toISOString();
  return { date, name, startTime };
}

// Minutes from the start to the end, for the sale event's calendar block.
export function sessionMinutes(session, endedAtIso) {
  const a = Date.parse(session?.startedAt || '');
  const b = Date.parse(endedAtIso || '');
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
  return Math.max(1, Math.round((b - a) / 60000));
}
