import { brandName, BRANDS, DEFAULT_BRAND } from '../brands.js';

const n = (v) => Number(v || 0).toLocaleString('en-US');

// Plants that are neither sold nor left, in words ('' when there are none).
function awayText({ moved = 0, removed = 0 } = {}) {
  const active = document.documentElement.getAttribute('data-brand') || DEFAULT_BRAND;
  const others = Object.keys(BRANDS).filter((b) => b !== active);
  return [
    moved && `${n(moved)} moved to ${others.length === 1 ? brandName(others[0]) : 'another brand'}`,
    removed && `${n(removed)} deleted or converted`,
  ].filter(Boolean).join(' · ');
}
const soldPct = ({ sold, left }) => (sold + left > 0 ? Math.round((sold / (sold + left)) * 100) : 0);

// Every order side by side, at the top of the Wholesale tab — whatever the
// status filter below shows. `progress` null = still loading.
export function SoldLeftTable({ orders, progress, error, onRetry }) {
  const placed = (orders || []).filter((po) => po.status !== 'draft');
  const rows = placed.filter((po) => progress?.[po.id]).map((po) => ({ po, c: progress[po.id] }));
  const waiting = placed.length - rows.length;
  const total = { received: 0, sold: 0, left: 0, moved: 0, removed: 0 };
  for (const { c } of rows) for (const k of Object.keys(total)) total[k] += c[k] || 0;
  if (!placed.length) return null;
  const cells = (c) => (
    <>
      <td className="py-2 px-2 text-right tabular-nums">{n(c.received + c.moved)}</td>
      <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">
        {n(c.sold)} <span className="block sm:inline-block sm:w-9 text-xs font-normal text-gray-500">{soldPct(c)}%</span>
      </td>
      <td className={`py-2 pl-2 pr-4 text-right tabular-nums font-semibold ${c.left ? 'text-gray-900' : 'text-red-600'}`}>{n(c.left)}</td>
    </>
  );
  return (
    <section className="bg-white rounded-xl border border-gray-200" aria-label="Sold and left, all orders">
      <div className="px-4 pt-3 pb-1 flex items-baseline gap-2 flex-wrap">
        <h2 className="text-sm font-semibold text-gray-900">Sold and left</h2>
        <span className="text-xs text-gray-500">all orders, in plants</span>
        {error && <CountsError onRetry={onRetry} />}
      </div>
      {!progress ? (
        !error && <div className="px-4 pb-3 text-sm text-gray-500">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="px-4 pb-3 text-sm text-gray-500">Nothing received yet.</div>
      ) : (
        <table className="w-full text-sm text-gray-900">
          <thead>
            <tr className="text-[10px] uppercase tracking-wide text-gray-500">
              <th scope="col" className="py-1.5 pl-4 pr-2 text-left font-medium">Order</th>
              <th scope="col" className="py-1.5 px-2 text-right font-medium">Received</th>
              <th scope="col" className="py-1.5 px-2 text-right font-medium">Sold</th>
              <th scope="col" className="py-1.5 pl-2 pr-4 text-right font-medium">Left</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ po, c }) => (
              <tr key={po.id} className="border-t border-gray-100">
                <th scope="row" className="py-2 pl-4 pr-2 text-left font-normal">
                  <span className="whitespace-nowrap">{new Date(po.createdAt).toISOString().slice(0, 10)}</span>
                  {po.supplier && <span className="block sm:inline text-gray-500"><span className="hidden sm:inline"> · </span>{po.supplier}</span>}
                  {awayText(c) && <span className="block text-xs text-gray-500">{awayText(c)}</span>}
                </th>
                {cells(c)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-gray-200 bg-gray-50 font-semibold">
              <th scope="row" className="py-2 pl-4 pr-2 text-left font-semibold">
                Total
                {awayText(total) && <span className="block text-xs font-normal text-gray-500">{awayText(total)}</span>}
              </th>
              {cells(total)}
            </tr>
          </tfoot>
        </table>
      )}
      {progress && rows.length > 0 && waiting > 0 && (
        <div className="px-4 py-2 border-t border-gray-100 text-xs text-gray-500">
          {waiting === 1 ? '1 more order has' : `${waiting} more orders have`} nothing received yet.
        </div>
      )}
    </section>
  );
}

function CountsError({ onRetry }) {
  return (
    <span className="text-xs text-red-700">
      Couldn’t load the counts <button type="button" onClick={onRetry} className="underline">Try again</button>
    </span>
  );
}

// "Sold and left" on an expanded wholesale order. `progress` is this order's
// counts (undefined = nothing received, null = still loading).
export function SoldLeftSection({ progress, error, onRetry, lines }) {
  const ordered = (lines || []).reduce((s, l) => s + (l.quantityOrdered || 0), 0);
  const received = (lines || []).reduce((s, l) => s + (l.quantityReceived || 0), 0);
  // Per line: extra plants on one line don't make up for another that's short.
  const toCome = (lines || []).reduce((s, l) => s + Math.max(0, (l.quantityOrdered || 0) - (l.quantityReceived || 0)), 0);
  const { sold = 0, left = 0 } = progress || {};
  const pct = soldPct({ sold, left });
  const away = awayText(progress || {});
  const waiting = progress === null;
  return (
    <section className="px-4 py-3 border-b border-gray-100" aria-label="Sold and left">
      <div className="flex items-baseline gap-2 mb-2">
        <h3 className="text-sm font-semibold text-gray-900">Sold and left</h3>
        {error && <CountsError onRetry={onRetry} />}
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
