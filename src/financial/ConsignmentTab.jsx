import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, DollarSign, Download, Percent, ShoppingBag, Users } from 'lucide-react';
import { fmt$2 } from './financialHelpers.js';
import { Kpi, StatusBadge } from './FinancialChrome.jsx';
import { consignmentBySeller, consignmentTotals, pctLabel } from './consignment.js';

const n = (v) => Number(v || 0).toLocaleString('en-US');
const $ = (v) => `$${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plants = (c) => `${n(c)} plant${c === 1 ? '' : 's'}`;

function saveCsv(rows, name) {
  const csv = rows.map((r) => r.map((v) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}-${new Date().toLocaleDateString('en-CA')}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function exportSeller(g, saleName) {
  saveCsv([
    ['Sold', 'SKU', 'Plant', 'Variety', 'Sale event', 'Status', 'Sold for (after refunds)', 'Commission %', 'We keep', 'Seller share'],
    ...g.lines.map((l) => [
      l.item.soldAt ? new Date(l.item.soldAt).toLocaleDateString('en-CA') : '', l.item.sku, l.item.name, l.item.variety,
      saleName[l.item.saleId], l.giveaway ? 'giveaway' : l.item.status, l.noPrice ? '' : l.price.toFixed(2), l.pctSet ? l.pct : '',
      l.noPrice ? '' : l.ours.toFixed(2), l.noPrice ? '' : l.theirs.toFixed(2),
    ]),
    ['Total', '', '', '', '', `${g.sold} sold`, g.gross.toFixed(2), '', g.ours.toFixed(2), g.theirs.toFixed(2)],
  ], `consignment-${String(g.seller.code || g.seller.name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);
}

function exportAll(groups, t) {
  saveCsv([
    ['Seller', 'Code', 'Commission %', 'Plants sold', 'Sold for (after refunds)', 'We keep', 'Seller share', 'Left in stock', 'Sold with no price'],
    ...groups.map((g) => [g.seller.name, g.seller.code, pctLabel(g) || 'not set', g.sold, g.gross.toFixed(2), g.ours.toFixed(2), g.theirs.toFixed(2), g.left, g.noPrice]),
    ['Total', '', '', t.sold, t.gross.toFixed(2), t.ours.toFixed(2), t.theirs.toFixed(2), t.left, t.noPrice],
  ], 'consignment-sellers');
}

// Financials → Consignment: every seller side by side; a tap opens the plants
// behind the numbers.
export function ConsignmentTab({ items, sellers, sales, range }) {
  const [openId, setOpenId] = useState(null);
  const groups = useMemo(() => consignmentBySeller(items, sellers, range), [items, sellers, range]);
  const t = useMemo(() => consignmentTotals(groups), [groups]);
  const saleName = useMemo(() => Object.fromEntries((sales || []).map((s) => [s.id, s.name])), [sales]);

  if (groups.length === 0) {
    return (
      <div className="bg-white border border-gray-200 rounded-xl px-4 py-12 text-center text-sm text-gray-500">
        No consignment sellers yet. Add one in the Sale tab, under Sellers.
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi icon={DollarSign} label="Sold for" value={$(t.gross)} tone="gray" />
        <Kpi icon={ShoppingBag} label="Plants sold" value={n(t.sold)} sub={`${n(t.left)} left in stock`} tone="gray" />
        <Kpi icon={Percent} label="We keep" value={$(t.ours)} tone="blue" />
        <Kpi icon={Users} label="Sellers’ share" value={$(t.theirs)} tone="amber" />
      </section>

      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        <div className="px-3 sm:px-4 py-3 flex items-center gap-3">
          <p className="flex-1 text-xs text-gray-500">
            After refunds. The sellers’ share is everything they’ve earned in this period. Payouts aren’t recorded here, so it isn’t what you still owe.
          </p>
          <button
            type="button"
            onClick={() => exportAll(groups, t)}
            className="shrink-0 flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 hover:bg-gray-100 rounded-lg"
          >
            <Download className="w-4 h-4" /> Export
          </button>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500 uppercase">
            <tr>
              <th scope="col" className="px-3 sm:px-4 py-2 text-left font-medium">Seller</th>
              <th scope="col" className="px-3 py-2 text-right font-medium hidden sm:table-cell">Sold</th>
              <th scope="col" className="px-3 py-2 text-right font-medium hidden sm:table-cell">Left</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Sold for</th>
              <th scope="col" className="px-3 py-2 text-right font-medium hidden sm:table-cell">We keep</th>
              <th scope="col" className="px-3 sm:px-4 py-2 text-right font-medium">Their share</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {groups.map((g) => {
              const open = openId === g.seller.id;
              const pct = pctLabel(g);
              return (
                <Fragment key={g.seller.id}>
                  <tr className="hover:bg-gray-50 cursor-pointer" onClick={() => setOpenId(open ? null : g.seller.id)}>
                    <th scope="row" className="px-3 sm:px-4 py-2.5 text-left font-normal">
                      <button type="button" aria-expanded={open} className="flex items-start gap-1.5 text-left">
                        {open ? <ChevronDown className="w-4 h-4 mt-0.5 shrink-0 text-gray-400" /> : <ChevronRight className="w-4 h-4 mt-0.5 shrink-0 text-gray-400" />}
                        <span>
                          <span className="font-medium text-gray-900">{g.seller.name}</span>
                          {g.seller.code && <span className="ml-1.5 font-mono text-xs text-gray-500">{g.seller.code}</span>}
                          <span className="block text-xs text-gray-500">
                            {pct ? `we keep ${pct}` : <span className="text-amber-700">no commission set</span>}
                            {g.noPrice > 0 && <span className="text-amber-700"> · {n(g.noPrice)} sold with no price</span>}
                            {g.refunded > 0 && ` · ${n(g.refunded)} refunded`}
                          </span>
                          <span className="block sm:hidden text-xs text-gray-500">{n(g.sold)} sold · {n(g.left)} left</span>
                        </span>
                      </button>
                    </th>
                    <td className="px-3 py-2.5 text-right tabular-nums hidden sm:table-cell">{n(g.sold)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums hidden sm:table-cell">{n(g.left)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{$(g.gross)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-blue-700 hidden sm:table-cell">{$(g.ours)}</td>
                    <td className="px-3 sm:px-4 py-2.5 text-right tabular-nums font-semibold text-gray-900">{$(g.theirs)}</td>
                  </tr>
                  {open && (
                    <tr>
                      <td colSpan={6} className="p-0 bg-gray-50"><SellerPlants g={g} saleName={saleName} /></td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-gray-200 bg-gray-50 font-semibold text-gray-900">
              <th scope="row" className="px-3 sm:px-4 py-2.5 text-left font-semibold">Total</th>
              <td className="px-3 py-2.5 text-right tabular-nums hidden sm:table-cell">{n(t.sold)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums hidden sm:table-cell">{n(t.left)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{$(t.gross)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums hidden sm:table-cell">{$(t.ours)}</td>
              <td className="px-3 sm:px-4 py-2.5 text-right tabular-nums">{$(t.theirs)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function SellerPlants({ g, saleName }) {
  if (g.lines.length === 0) {
    return <div className="px-4 py-6 text-center text-sm text-gray-500">Nothing sold in this period. {plants(g.left)} in stock.</div>;
  }
  return (
    <div className="px-3 sm:px-4 py-3 space-y-2">
      <div className="flex items-center gap-3 text-xs text-gray-600">
        <span className="flex-1 tabular-nums">{plants(g.sold)} sold · we keep {$(g.ours)} · {g.seller.name} gets {$(g.theirs)}</span>
        <button
          type="button"
          onClick={() => exportSeller(g, saleName)}
          className="shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 font-medium text-gray-700 bg-white border border-gray-300 hover:bg-gray-100 rounded-lg"
        >
          <Download className="w-3.5 h-3.5" /> Export {g.seller.name}
        </button>
      </div>
      <div className="max-h-96 overflow-auto bg-white border border-gray-200 rounded-lg">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-white text-xs text-gray-500">
            <tr className="border-b border-gray-200">
              <th scope="col" className="px-3 py-2 text-left font-medium hidden sm:table-cell">Date</th>
              <th scope="col" className="px-3 py-2 text-left font-medium">Plant</th>
              <th scope="col" className="px-3 py-2 text-left font-medium hidden lg:table-cell">Sale event</th>
              <th scope="col" className="px-3 py-2 text-left font-medium hidden md:table-cell">Status</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Sold for</th>
              <th scope="col" className="px-3 py-2 text-right font-medium hidden sm:table-cell">We keep</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Their share</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {g.lines.map((l) => {
              const date = l.item.soldAt ? new Date(l.item.soldAt).toLocaleDateString() : '—';
              return (
                <tr key={l.item.id}>
                  <td className="px-3 py-2 text-xs text-gray-600 whitespace-nowrap hidden sm:table-cell">{date}</td>
                  <td className="px-3 py-2">
                    <div className="text-gray-900">{l.item.name || '—'}</div>
                    <div className="text-xs text-gray-500"><span className="font-mono">{l.item.sku}</span><span className="sm:hidden"> · {date}</span></div>
                  </td>
                  <td className="px-3 py-2 text-xs text-gray-600 hidden lg:table-cell">{saleName[l.item.saleId] || '—'}</td>
                  <td className="px-3 py-2 hidden md:table-cell">
                    {l.giveaway ? <span className="text-xs text-gray-600">Giveaway</span>
                      : <StatusBadge status={l.item.status} partialRefund={!l.refunded && parseFloat(l.item.refundedAmount) > 0} />}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {l.noPrice ? <span className="text-xs text-amber-700">no price</span> : fmt$2(l.price)}
                    {l.refunded && <span className="block md:hidden text-xs text-amber-700">refunded</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums hidden sm:table-cell">
                    {l.noPrice ? '—' : fmt$2(l.ours)} <span className="text-xs text-gray-500">{l.pctSet ? `${l.pct}%` : 'not set'}</span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-medium">{l.noPrice ? '—' : fmt$2(l.theirs)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
