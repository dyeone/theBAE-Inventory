import { useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { renumberPlan } from './lineupOrder.js';

// Renumber all (2026-12-22): give the whole lineup new numbers from a start
// the operator types, in the order it's in now. Numbers are on printed
// labels and in Palmstreet titles once they exist, so it's only for a
// lineup that has neither yet (or whose labels get replaced) — the two
// boxes have to be ticked.
// rows: the lineup in order. taken: number → who else holds it.
// soldHere: plants of this sale already sold (the live has happened).
// block: this week's lot range { from, to, week }.
export function RenumberAllModal({ saleName, rows, taken, soldHere, exportedAt, block, defaultStart, busy, onRenumber, onClose }) {
  const [start, setStart] = useState(String(defaultStart));
  const [noLabels, setNoLabels] = useState(false);
  const [noCsv, setNoCsv] = useState(false);
  const plan = renumberPlan(rows, start.trim() === '' ? NaN : Number(start), taken);
  const now = rows.map((r) => parseInt(r.lotNumber, 10)).filter((n) => n > 0);
  const outside = !plan.error && (plan.first < block.from || plan.last > block.to);
  const why = soldHere ? `${soldHere} plant${soldHere === 1 ? ' in this sale is' : 's in this sale are'} already sold — the live has happened, so its numbers stay.`
    : plan.error || (plan.clash ? `#${plan.clash.n} is taken — ${plan.clash.why}. Pick another start.` : '')
      || (!plan.patches.length ? 'These are already the numbers.' : '');
  const ready = !why && noLabels && noCsv && !busy;
  const box = 'mt-0.5 w-4 h-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500';

  return (
    <Modal title={`Renumber all · ${saleName}`} onClose={busy ? () => {} : onClose} size="md">
      <div className="space-y-4 text-sm">
        <p className="text-gray-700">
          All {rows.length} plants get new numbers, <b>in the order they're in now</b>.
          {now.length ? <> Now: #{Math.min(...now)}–{Math.max(...now)}.</> : null}
        </p>
        <label className="flex items-center gap-2">
          <span className="font-medium text-gray-700">Start at</span>
          <input
            type="number" min="1" step="1" inputMode="numeric" value={start} autoFocus disabled={busy}
            onChange={(e) => setStart(e.target.value)}
            className="w-24 px-2 py-1.5 border border-gray-300 rounded-lg text-base focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          {!plan.error && <span className="text-gray-700 tabular-nums">→ #{plan.first}–{plan.last}</span>}
        </label>
        {outside && !why && (
          <p className="flex gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Outside week {block.week}'s lots ({block.from}–{block.to}) — a held plant from another week can carry the same number.
          </p>
        )}
        {why && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{why}</p>}
        <div className="space-y-2 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5">
          <label className="flex items-start gap-2 text-gray-800">
            <input type="checkbox" className={box} checked={noLabels} disabled={busy} onChange={(e) => setNoLabels(e.target.checked)} />
            No pots are labelled with these numbers yet — or I'll replace all their labels
          </label>
          <label className="flex items-start gap-2 text-gray-800">
            <input type="checkbox" className={box} checked={noCsv} disabled={busy} onChange={(e) => setNoCsv(e.target.checked)} />
            This lineup's CSV isn't uploaded to Palmstreet yet
          </label>
          {exportedAt && (
            <p className="pl-6 text-xs text-amber-800">
              Its CSV was exported {new Date(exportedAt).toLocaleDateString()} — make sure that file never went up.
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="px-4 py-2 rounded-lg text-gray-700 hover:bg-gray-100 disabled:opacity-50">Cancel</button>
          <button
            type="button" disabled={!ready} onClick={() => onRenumber(plan)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-40"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            Renumber {rows.length} plant{rows.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
