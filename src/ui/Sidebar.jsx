// The computer layout's left column (operator 2026-12-29, from a picture):
// logo, brand switch, then the tabs in named sections. Shown from 1024 px up;
// below that App.jsx keeps the tab bar (tablet) and the bottom bar (phone).

// Section order; a tab says which it belongs to with `section`. 'top' has no
// heading. Within a section the tabs keep App.jsx's order.
const SECTIONS = [
  { id: 'top' },
  { id: 'Sales' },
  { id: 'Plants' },
  { id: 'Buying' },
  { id: 'Marketing' },
  { id: 'Team' },
];

export function Sidebar({ logo, title, switcher, tabs, activeTab, onSelect }) {
  return (
    <aside className="hidden lg:flex print:hidden fixed inset-y-0 left-0 z-30 w-64 flex-col bg-gray-50 border-r border-gray-200">
      <div className="px-5 pt-4 pb-3 space-y-3">
        <div className="flex items-center gap-2.5">
          <img src={logo} alt="" className="h-9 w-auto rounded-lg" />
          <span className="text-lg font-semibold tracking-tight text-gray-900">{title}</span>
        </div>
        {switcher}
      </div>
      <nav aria-label="Main" className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pb-6">
        {SECTIONS.map(({ id }) => {
          const own = tabs.filter((t) => t.section === id);
          if (!own.length) return null;
          return (
            <div key={id} className={id === 'top' ? '' : 'mt-4'}>
              {id !== 'top' && <div className="px-2.5 mb-1 text-[11px] font-medium uppercase tracking-wider text-gray-500">{id}</div>}
              <div className="space-y-0.5">
                {own.map((t) => {
                  const Icon = t.icon;
                  const on = t.id === activeTab;
                  return (
                    <button
                      key={t.id} type="button" aria-current={on ? 'page' : undefined} onClick={() => onSelect(t.id)}
                      className={`w-full h-8 px-2.5 flex items-center gap-3 rounded-lg text-sm text-left transition ${
                        on ? 'bg-gray-200/70 text-gray-900 font-medium' : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                      }`}
                    >
                      <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />
                      <span className="flex-1 truncate">{t.label}</span>
                      {t.badge != null && (
                        <span className="min-w-[1.5rem] text-center text-xs font-medium tabular-nums px-1.5 py-0.5 rounded-full bg-gray-200 text-gray-700">{t.badge}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
