import { brandName, BRANDS, DEFAULT_BRAND } from '../brands.js';

const n = (v) => Number(v || 0).toLocaleString('en-US');

// "Sold and left" on an expanded wholesale order. `progress` is this order's
// counts (undefined = nothing received, null = still loading).
export function SoldLeftSection({ progress, error, onRetry, lines }) {
  const ordered = (lines || []).reduce((s, l) => s + (l.quantityOrdered || 0), 0);
  const received = (lines || []).reduce((s, l) => s + (l.quantityReceived || 0), 0);
  // Per line: extra plants on one line don't make up for another that's short.
  const toCome = (lines || []).reduce((s, l) => s + Math.max(0, (l.quantityOrdered || 0) - (l.quantityReceived || 0)), 0);
  const { sold = 0, left = 0, moved = 0, removed = 0 } = progress || {};
  const pct = sold + left > 0 ? Math.round((sold / (sold + left)) * 100) : 0;
  const active = document.documentElement.getAttribute('data-brand') || DEFAULT_BRAND;
  const others = Object.keys(BRANDS).filter((b) => b !== active);
  const away = [
    moved && `${n(moved)} moved to ${others.length === 1 ? brandName(others[0]) : 'another brand'}`,
    removed && `${n(removed)} deleted or converted`,
  ].filter(Boolean).join(' · ');
  const waiting = progress === null;
  return (
    <section className="px-4 py-3 border-b border-gray-100" aria-label="Sold and left">
      <div className="flex items-baseline gap-2 mb-2">
        <h3 className="text-sm font-semibold text-gray-900">Sold and left</h3>
        {error && (
          <span className="text-xs text-red-700">
            Couldn’t load the counts <button type="button" onClick={onRetry} className="underline">Try again</button>
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Tile label="Received" value={n(received)} sub={`of ${n(ordered)} ordered`} />
        <Tile label="Sold" value={waiting ? '…' : n(sold)} sub={waiting || !(sold + left) ? null : `${pct}%`} strong />
        <Tile label="Left" value={waiting ? '…' : n(left)} sub="in stock" strong />
        <Tile label="Still to come" value={n(toCome)} sub="not received yet" />
      </div>
      {!waiting && sold + left > 0 && (
        <div className="mt-2 h-1.5 rounded-full bg-gray-200 overflow-hidden" role="img" aria-label={`${pct}% sold`}>
          <div className="h-full bg-emerald-600" style={{ width: `${(sold / (sold + left)) * 100}%` }} />
        </div>
      )}
      {away && <div className="mt-1.5 text-xs text-gray-500">Not counted as sold or left: {away}</div>}
    </section>
  );
}

function Tile({ label, value, sub, strong }) {
  return (
    <div className={`rounded-lg px-3 py-2 min-w-0 ${strong ? 'bg-emerald-50' : 'bg-gray-50'}`}>
      <div className="text-[10px] font-medium uppercase tracking-wide text-gray-500">{label}</div>
      <div className="flex items-baseline gap-1.5 flex-wrap">
        <span className="text-lg font-bold text-gray-900 tabular-nums leading-tight">{value}</span>
        {sub && <span className="text-xs text-gray-500">{sub}</span>}
      </div>
    </div>
  );
}

// The same, for one plant on the order.
export function LineSoldLeft({ counts }) {
  if (!counts) return null;
  return (
    <span className="text-gray-500 whitespace-nowrap">
      Sold <span className="font-semibold text-gray-900 tabular-nums">{n(counts.sold)}</span>
      {' · '}
      Left <span className={`font-semibold tabular-nums ${counts.left ? 'text-gray-900' : 'text-red-600'}`}>{n(counts.left)}</span>
    </span>
  );
}
