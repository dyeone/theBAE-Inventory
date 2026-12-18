import { useState } from 'react';
import { AlertCircle, Loader2, UserPlus } from 'lucide-react';
import { Field } from '../ui/Field.jsx';
import { api } from '../api.js';

// Add a consignment seller without leaving the New plants window
// (2026-12-18, operator: "need to have a place to add new consignment
// seller"). Just what the plants need — name, SKU code, our commission; the
// rest (username, contact) and changes live in Manage sellers (SellersModal).
// onAdded gets the saved seller; onReload refreshes the list when a save is
// refused (the code may belong to a seller added on another device).
export function NewSellerForm({ sellers = [], onAdded, onReload, onCancel }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [pct, setPct] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return;
    setErr('');
    const n = name.trim();
    const c = code.trim().toUpperCase();
    if (!n) return setErr('Seller name is required');
    if (!/^[A-Z]{2,8}$/.test(c)) return setErr('Code must be 2–8 letters (it goes in their SKUs)');
    const taken = sellers.find((s) => (s.code || '').toUpperCase() === c);
    if (taken) return setErr(`Code ${c} is already ${taken.name}'s — pick another`);
    const p = pct.trim();
    if (p !== '' && !(Number(p) >= 0 && Number(p) <= 100)) return setErr('Commission must be between 0 and 100');
    setBusy(true);
    try {
      const { seller } = await api.upsertSeller({ name: n, code: c, defaultCommissionPct: p });
      onAdded(seller);
    } catch (e) {
      setErr(e.message || 'Could not save the seller');
      setBusy(false);
      onReload?.();
    }
  };
  const onKeyDown = (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } };

  return (
    <div className="border border-amber-200 bg-amber-50/50 rounded-xl p-3 space-y-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-gray-800">
        <UserPlus className="w-4 h-4 text-amber-600" /> New consignment seller
      </div>
      {err && (
        <div className="flex items-center gap-2 bg-red-50 text-red-700 text-xs px-3 py-2 rounded-lg">
          <AlertCircle className="w-4 h-4 flex-shrink-0" /> {err}
        </div>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 items-end">
        <div className="col-span-2 sm:col-span-1">
          <Field label="Name">
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onKeyDown} className="input" placeholder="Jade" autoFocus />
          </Field>
        </div>
        <Field label="Code (for SKUs)">
          <input type="text" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={onKeyDown} className="input font-mono uppercase" placeholder="JD" maxLength={8} autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
        </Field>
        <Field label="Our commission %">
          <input type="number" inputMode="decimal" min="0" max="100" step="1" value={pct} onChange={(e) => setPct(e.target.value)} onKeyDown={onKeyDown} className="input" placeholder="30" />
        </Field>
      </div>
      <div className="flex items-center justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className="px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg">Cancel</button>
        <button type="button" onClick={save} disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-amber-600 hover:bg-amber-700 active:bg-amber-800 text-white rounded-lg disabled:opacity-50">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Save seller
        </button>
      </div>
    </div>
  );
}
