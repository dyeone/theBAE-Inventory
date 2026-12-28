import { Check, Loader2, Shuffle } from 'lucide-react';
import { ANTHURIUM_TABS } from './websiteTabs.js';

// Pick which Anthurium tab of the Website list anthuriums go in
// (websiteTabs.js) — their brand on the store too. value: the tab they're in now (undefined = several plants
// in different ones). auto: the "sort them for me" choice's line ("Florain 6 ·
// Others 44") — onPick(null); left out when they're on the list already.
// busy: the tab being saved ('auto' for that one).
export function WebsiteTabChoices({ value, auto, busy, disabled, onPick }) {
  const choice = (key, id, body, extra = '') => {
    const on = value !== undefined && value === id;
    return (
      <button
        key={key} type="button" disabled={disabled || !!busy} onClick={() => onPick(id)} aria-pressed={on}
        className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border-2 text-left disabled:opacity-60 ${on ? 'border-emerald-500 bg-emerald-50' : 'border-gray-200 bg-white active:bg-gray-50'} ${extra}`}
      >
        {body}
        {busy === key ? <Loader2 className="w-4 h-4 animate-spin text-gray-500 shrink-0" />
          : on ? <Check className="w-4 h-4 text-emerald-600 shrink-0" strokeWidth={3} /> : null}
      </button>
    );
  };
  return (
    <div className="space-y-1.5">
      {auto && choice('auto', null, (
        <>
          <Shuffle className="w-4 h-4 text-gray-500 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-gray-900">Sort them for me</span>
            <span className="block text-[11px] text-gray-500">{auto} — by supplier and seller</span>
          </span>
        </>
      ), 'w-full')}
      <div className="grid grid-cols-2 gap-1.5">
        {ANTHURIUM_TABS.map((t) => choice(t.id, t.id, (
          <span className="flex-1 min-w-0 truncate text-sm font-semibold text-gray-900">
            {t.label}{t.id === 'other' && <span className="font-normal text-gray-500"> · {t.brand}</span>}
          </span>
        ), t.id === 'other' ? 'col-span-2' : ''))}
      </div>
    </div>
  );
}
