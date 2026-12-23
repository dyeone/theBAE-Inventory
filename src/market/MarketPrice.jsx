// The market price of one plant (Plants Without Borders, wholesale TC) as a
// reference next to our own list price. Renders nothing outside the market
// brands or when there is no matching listing — unless `showMiss`, where
// whoever sets prices gets a search link instead.
//
//   tone="dark"    on the green / red live cards (white text)
//   tone="light"   on white cards (streamer, consultant)
//   tone="inline"  one short line inside a dense row (wholesale order line)
import { ExternalLink, Loader2, RefreshCw, TrendingUp } from 'lucide-react';
import { useMarket } from './useMarket.js';
import { MARKET_SOURCE, ageLabel, formatRange, searchUrl } from './pwbMarket.js';

const OLD_MS = 3 * 24 * 3600 * 1000;

function detail(m, fetchedAt) {
  const parts = [`${m.listings} listing${m.listings === 1 ? '' : 's'}`];
  if (m.soldOut) parts.push('sold out there');
  const t = Date.parse(fetchedAt || '');
  if (Number.isFinite(t) && Date.now() - t > OLD_MS) parts.push(`prices from ${ageLabel(fetchedAt)}`);
  return parts.join(' · ');
}

export default function MarketPrice({ variety, name, tone = 'light', showMiss = false }) {
  const { enabled, loaded, lookup, fetchedAt, index } = useMarket();
  if (!enabled || !loaded) return null;
  const m = lookup(variety, name);

  if (!m) {
    if (!showMiss || !index) return null;
    return (
      <div className={tone === 'inline' ? 'text-[11px] text-gray-400' : 'mt-2 text-xs text-gray-400'}>
        No market match at {MARKET_SOURCE.name} ·{' '}
        <a href={searchUrl(name || variety)} target="_blank" rel="noreferrer noopener" className="underline hover:text-gray-600">search there</a>
      </div>
    );
  }

  const title = `${MARKET_SOURCE.name} (wholesale tissue culture): ${m.title} — ${formatRange(m.lo, m.hi)} a plant across ${m.listings} listing${m.listings === 1 ? '' : 's'}${m.soldOut ? ', all sold out there' : ''}. Prices saved ${ageLabel(fetchedAt) || 'earlier'}.`;
  const link = (cls) => (
    <a href={m.url} target="_blank" rel="noreferrer noopener" className={cls} title={`Open on ${MARKET_SOURCE.name}`} aria-label={`Open ${m.title} on ${MARKET_SOURCE.name}`}>
      <ExternalLink className="w-3.5 h-3.5" />
    </a>
  );

  if (tone === 'inline') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-sky-800" title={title}>
        <TrendingUp className="w-3 h-3" /> Market <b className="tabular-nums">{formatRange(m.lo, m.hi)}</b>
        <span className="text-sky-700/70">({m.listings}{m.soldOut ? ', sold out' : ''})</span>
        {link('text-sky-700 hover:text-sky-900')}
      </span>
    );
  }

  if (tone === 'dark') {
    return (
      <div className="mt-3 rounded-lg bg-black/20 px-3 py-2 flex items-center gap-3 flex-wrap" title={title}>
        <TrendingUp className="w-4 h-4 opacity-80 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">Market · TC wholesale</div>
          <div className="text-lg sm:text-xl font-bold tabular-nums leading-tight">{formatRange(m.lo, m.hi)}</div>
        </div>
        <div className="text-xs opacity-80 text-right">
          {MARKET_SOURCE.name}<br />{detail(m, fetchedAt)}
        </div>
        {link('opacity-80 hover:opacity-100')}
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-lg bg-sky-50 border border-sky-100 px-2.5 py-1.5 flex items-center gap-2 text-sm text-sky-900" title={title}>
      <TrendingUp className="w-4 h-4 text-sky-600 shrink-0" />
      <div className="min-w-0 flex-1 leading-tight">
        <span className="text-[10px] font-bold uppercase tracking-wide text-sky-700">Market </span>
        <b className="tabular-nums">{formatRange(m.lo, m.hi)}</b>
        <div className="text-[11px] text-sky-700/80">TC wholesale · {MARKET_SOURCE.name} · {detail(m, fetchedAt)}</div>
      </div>
      {link('text-sky-600 hover:text-sky-800 shrink-0')}
    </div>
  );
}

// "Market prices: Plants Without Borders · 3,705 plants · updated 2 h ago ·
// Refresh" — for the screens where prices are set. Nothing outside the
// market brands.
export function MarketStatus({ showToast, className = '' }) {
  const { enabled, loaded, fetchedAt, count, refreshing, error, canRefresh, refresh } = useMarket();
  if (!enabled || !loaded) return null;
  const run = () => refresh()
    .then((r) => showToast?.(`Market prices updated — ${r.count.toLocaleString()} plants from ${MARKET_SOURCE.name}`))
    .catch((e) => showToast?.(e.message || 'Could not refresh market prices', 'error'));
  return (
    <div className={`text-xs text-gray-500 leading-relaxed ${className}`}>
      <TrendingUp className="w-3.5 h-3.5 text-sky-600 inline-block align-[-2px] mr-1" />
      Market prices from{' '}
      <a href={MARKET_SOURCE.origin} target="_blank" rel="noreferrer noopener" className="underline hover:text-gray-700">{MARKET_SOURCE.name}</a>
      {count ? ` · ${count.toLocaleString()} plants · updated ${ageLabel(fetchedAt)}` : ' · not loaded yet'}
      {canRefresh && (
        <>
          {' · '}
          <button type="button" onClick={run} disabled={refreshing} className="inline-flex items-center gap-1 align-bottom font-semibold text-sky-700 hover:text-sky-900 disabled:opacity-60">
            {refreshing ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </>
      )}
      {error && !refreshing && <div className="text-red-600">{error}</div>}
    </div>
  );
}
