import { useEffect, useMemo, useRef } from 'react';
import { ANTHURIUM_TABS, PLANT_TABS, websiteTabCounts } from './websiteTabs.js';

const ALL = { id: 'all', label: 'All' };
const MERCH = { id: 'merch', label: 'Merch' };

// The two looks: the top row is underlined tabs — on a phone with the count
// under the name, so all the types fit — and the one under Anthurium a
// smaller switch, so it reads as part of the open tab.
const TOP = {
  row: '-mx-1 px-1',
  tab: (on) => `grow sm:grow-0 flex flex-col sm:flex-row items-center sm:gap-1 px-0.5 sm:px-4 py-1.5 sm:py-2 border-b-2 text-[11px] sm:text-sm font-semibold ${on ? 'border-gray-900 text-gray-900' : 'border-gray-200 text-gray-500'}`,
  end: <span className="hidden sm:block flex-1 border-b-2 border-gray-200" />,
};
const UNDER = {
  row: 'sm:w-fit rounded-lg bg-gray-100 p-0.5',
  tab: (on) => `flex-1 sm:flex-none px-2 sm:px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold ${on ? 'bg-white shadow text-gray-900' : 'text-gray-500'}`,
};

// A row that's still wider than the screen slides so the open tab shows whole.
function Row({ name, look, tabs, open, count, onOpen }) {
  const ref = useRef(null);
  useEffect(() => {
    const row = ref.current;
    const on = row.querySelector('[aria-selected=true]');
    if (on) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, [open]);
  return (
    <div ref={ref} role="tablist" aria-label={name} className={`relative flex overflow-x-auto ${look.row}`}>
      {tabs.map((t) => {
        const on = open === t.id;
        return (
          <button key={t.id} type="button" role="tab" aria-selected={on} onClick={() => onOpen(t.id)} className={`shrink-0 whitespace-nowrap ${look.tab(on)}`}>
            {t.label} <span className={`text-xs tabular-nums ${on ? 'text-gray-500' : 'text-gray-400'}`}>{count(t.id)}</span>
          </button>
        );
      })}
      {look.end}
    </div>
  );
}

// The Website list's own tabs (websiteTabs.js): the types of plant, and under
// Anthurium where they came from. items: the plants on the website. plant /
// sub: the open tab in each row ('all' = everything). Tapping Anthurium
// always opens its All. merch: theBAE Website's Merch tab, which isn't plants
// (MerchSection) and so isn't in All: { count } once known, null = no such tab.
export function WebsiteTabs({ items, sellerById, plant, sub, merch = null, onOpen }) {
  const n = useMemo(() => websiteTabCounts(items, sellerById), [items, sellerById]);
  // Other plants: only while there's something in it.
  const types = PLANT_TABS.filter((t) => t.id !== 'rest' || n.get('rest') || plant === 'rest');
  const top = [ALL, ...types, ...(merch ? [MERCH] : [])];
  const topCount = (id) => (id === 'all' ? items.length : id === MERCH.id ? merch.count ?? '·' : n.get(id));
  return (
    <div className="space-y-2">
      <Row name="Website tabs" look={TOP} tabs={top} open={plant} count={topCount} onOpen={(id) => onOpen(id, 'all')} />
      {plant === 'anthurium' && (
        <Row name="Anthurium tabs" look={UNDER} tabs={[ALL, ...ANTHURIUM_TABS]} open={sub} count={(id) => n.get(id === 'all' ? 'anthurium' : id)} onOpen={(id) => onOpen('anthurium', id)} />
      )}
    </div>
  );
}
