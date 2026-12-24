import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, ChevronDown, Loader2, AlertCircle, Pencil } from 'lucide-react';
import { api } from '../api.js';
import {
  mondayOf, todayStr, addDays, weekDays, dayName, shortDate, weekLabel,
  fmtRange, fmtHours, hoursBetween, shiftRoleOf, SHIFT_ROLE,
} from './weekUtils.js';

// The team's week of shifts as a calendar — on everyone's first screen (the
// admin dashboard, the packing bench, the streamer screen, the consultant
// screen, the CEO's Inventory tab). The admin plans it in the Schedule tab;
// everyone else sees it once it's published (drafts stay with admins —
// api/settings.js shift-week). Seven columns on a wide screen; on a phone a
// day strip with the picked day's shifts below.
//
// collapsible: a header the person can fold away (remembered per browser
// under storageKey) — for screens where the work comes first.
export function ScheduleCalendar({ me, isAdmin = false, onEdit = null, collapsible = false, storageKey = 'schedule-calendar-open', className = '' }) {
  const today = todayStr();
  const [week, setWeek] = useState(() => mondayOf(today));
  const [pickedDay, setDay] = useState(null);   // phones: the day shown (null = today / Monday)
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpenState] = useState(() => {
    if (!collapsible) return true;
    try { return localStorage.getItem(storageKey) !== '0'; } catch { return true; }
  });
  const setOpen = (v) => { setOpenState(v); try { localStorage.setItem(storageKey, v ? '1' : '0'); } catch { /* private mode */ } };

  useEffect(() => {
    let cancelled = false;
    api.getShiftWeek(week)
      .then((r) => { if (!cancelled) { setData(r); setErr(''); } })
      .catch((e) => { if (!cancelled) setErr(e.message || 'Could not load the schedule.'); });
    return () => { cancelled = true; };
  }, [week]);

  const loading = !data || data.week !== week;
  const dates = useMemo(() => weekDays(week), [week]);
  // A new week shows today when it's in that week, else its Monday.
  const day = pickedDay && dates.includes(pickedDay) ? pickedDay : (dates.includes(today) ? today : week);
  const goWeek = (w) => { setWeek(w); setDay(null); };
  const users = useMemo(() => new Map((data?.users || []).map((u) => [u.id, u])), [data]);
  const plan = data?.schedule || {};
  const shifts = useMemo(() => (loading ? [] : (data?.schedule?.shifts || [])), [loading, data]);
  const published = !!plan.published;
  const showShifts = !loading && (published || (isAdmin && shifts.length > 0));
  const byDay = useMemo(() => {
    const m = new Map(dates.map((d) => [d, []]));
    for (const s of shifts) if (m.has(s.date)) m.get(s.date).push(s);
    for (const list of m.values()) {
      list.sort((a, b) => a.from.localeCompare(b.from) || (a.userId === me ? -1 : b.userId === me ? 1 : 0));
    }
    return m;
  }, [dates, shifts, me]);
  const mine = shifts.filter((s) => s.userId === me).sort((a, b) => a.date.localeCompare(b.date) || a.from.localeCompare(b.from));
  const myHours = mine.reduce((n, s) => n + hoursBetween(s.from, s.to), 0);
  const nameOf = (id) => (id === me ? 'You' : users.get(id)?.displayName || 'Someone');
  const roleOf = (id) => users.get(id)?.role;
  const rolesShown = [...new Set(shifts.map((s) => roleOf(s.userId)).filter(Boolean))];
  const thisWeek = week === mondayOf(today);
  const todayShifts = byDay.get(today) || [];

  const summary = loading ? null
    : !showShifts ? (plan.hidden ? 'Being planned' : 'Not published yet')
    : mine.length ? `You: ${mine.length} shift${mine.length === 1 ? '' : 's'} · ${fmtHours(myHours)}`
    : null;

  return (
    <section className={`rounded-2xl border border-gray-200 bg-white ${className}`} aria-label="Team schedule">
      <div className="px-3 py-2.5 flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={collapsible ? () => setOpen(!open) : undefined}
          className={`flex items-center gap-2 min-w-0 text-left ${collapsible ? 'cursor-pointer' : 'cursor-default'}`}
          aria-expanded={collapsible ? open : undefined}
        >
          <CalendarDays className="w-5 h-5 text-emerald-700 shrink-0" />
          <span className="font-semibold text-gray-900">Team schedule</span>
          <span className="text-sm text-gray-500 whitespace-nowrap">{weekLabel(week)}</span>
          {collapsible && <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />}
        </button>
        {summary && <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 whitespace-nowrap">{summary}</span>}
        <div className="ml-auto flex items-center gap-1">
          {open && (
            <>
              <button type="button" onClick={() => goWeek(addDays(week, -7))} className="p-1.5 rounded-lg border border-gray-200 hover:bg-gray-50" aria-label="Previous week"><ChevronLeft className="w-4 h-4" /></button>
              <button type="button" onClick={() => goWeek(mondayOf(today))} disabled={thisWeek} className="px-2.5 py-1 rounded-lg border border-gray-200 text-sm hover:bg-gray-50 disabled:opacity-50">This week</button>
              <button type="button" onClick={() => goWeek(addDays(week, 7))} className="p-1.5 rounded-lg border border-gray-200 hover:bg-gray-50" aria-label="Next week"><ChevronRight className="w-4 h-4" /></button>
            </>
          )}
          {isAdmin && onEdit && (
            <button type="button" onClick={onEdit} className="ml-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium">
              <Pencil className="w-3.5 h-3.5" /> Edit schedule
            </button>
          )}
        </div>
      </div>

      {/* Folded: just today, one line. */}
      {!open && !loading && (
        <div className="px-3 pb-2.5 -mt-1 text-sm text-gray-600 truncate">
          {!showShifts ? (plan.hidden ? 'This week is still being planned.' : 'No schedule published for this week yet.')
            : todayShifts.length
              ? <>Today: {todayShifts.map((s) => `${nameOf(s.userId)} ${fmtRange(s.from, s.to)}`).join(' · ')}</>
              : 'Nobody is on today.'}
        </div>
      )}

      {open && (
        <div className="px-3 pb-3">
          {err && <div className="flex items-center gap-2 bg-red-50 text-red-700 text-sm px-3 py-2 rounded-lg"><AlertCircle className="w-4 h-4 shrink-0" /> {err}</div>}
          {loading && !err && <div className="flex items-center gap-2 text-sm text-gray-500 py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading the schedule…</div>}
          {!loading && !showShifts && (
            <div className="rounded-xl bg-gray-50 px-3 py-5 text-sm text-gray-600 text-center">
              {plan.hidden ? 'This week is still being planned.' : 'No schedule published for this week yet.'}
              {isAdmin && onEdit && <> <button type="button" onClick={onEdit} className="font-semibold text-emerald-700 underline">Plan it in Schedule</button></>}
            </div>
          )}
          {showShifts && isAdmin && !published && (
            <div className="mb-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-900">
              Draft — the team can't see this week until you publish it in Schedule.
            </div>
          )}

          {showShifts && (
            <>
              {/* Wide screens: the week as seven columns. */}
              <div className="hidden sm:grid grid-cols-7 gap-1.5">
                {dates.map((d) => {
                  const list = byDay.get(d) || [];
                  const isToday = d === today;
                  return (
                    <div key={d} className={`rounded-xl border min-h-[6rem] p-1.5 ${isToday ? 'border-emerald-400 bg-emerald-50/60' : 'border-gray-100 bg-gray-50/60'}`}>
                      <div className={`text-xs font-semibold mb-1 flex items-baseline justify-between ${isToday ? 'text-emerald-800' : 'text-gray-600'}`}>
                        <span>{dayName(d)} {shortDate(d)}</span>
                        {isToday && <span className="text-[10px] uppercase tracking-wide">Today</span>}
                      </div>
                      {list.length === 0
                        ? <div className="text-[11px] text-gray-400 px-1">—</div>
                        : <div className="space-y-1">{list.map((s) => <ShiftChip key={s.id} s={s} name={nameOf(s.userId)} role={roleOf(s.userId)} mine={s.userId === me} />)}</div>}
                    </div>
                  );
                })}
              </div>

              {/* Phones: a day strip, then that day's shifts. */}
              <div className="sm:hidden">
                <div className="grid grid-cols-7 gap-1" role="tablist" aria-label="Day">
                  {dates.map((d) => {
                    const list = byDay.get(d) || [];
                    const iWork = list.some((s) => s.userId === me);
                    const active = d === day;
                    return (
                      <button
                        key={d}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setDay(d)}
                        className={`rounded-lg py-1.5 flex flex-col items-center border ${active ? 'bg-emerald-600 border-emerald-600 text-white' : d === today ? 'border-emerald-300 text-emerald-800 bg-emerald-50' : 'border-gray-200 text-gray-700'}`}
                      >
                        <span className="text-[10px] font-semibold uppercase">{dayName(d).slice(0, 2)}</span>
                        <span className="text-sm font-bold tabular-nums leading-tight">{Number(d.slice(8, 10))}</span>
                        <span className={`mt-0.5 w-1.5 h-1.5 rounded-full ${iWork ? (active ? 'bg-white' : 'bg-emerald-600') : list.length ? (active ? 'bg-emerald-200' : 'bg-gray-300') : 'bg-transparent'}`} />
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 rounded-xl border border-gray-100 bg-gray-50/60 p-2">
                  <div className="text-xs font-semibold text-gray-600 mb-1">
                    {dayName(day)} {shortDate(day)}{day === today ? ' · today' : ''} · {(byDay.get(day) || []).length ? `${new Set((byDay.get(day) || []).map((s) => s.userId)).size} on` : 'nobody on'}
                  </div>
                  <div className="space-y-1">
                    {(byDay.get(day) || []).map((s) => <ShiftChip key={s.id} s={s} name={nameOf(s.userId)} role={roleOf(s.userId)} mine={s.userId === me} wide />)}
                  </div>
                </div>
                {mine.length > 0 && (
                  <div className="mt-2 text-xs text-gray-600">
                    <span className="font-semibold text-gray-800">Your shifts:</span>{' '}
                    {mine.map((s) => `${dayName(s.date).slice(0, 3)} ${fmtRange(s.from, s.to)}`).join(' · ')}
                  </div>
                )}
              </div>

              {rolesShown.length > 1 && (
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-500">
                  {Object.entries(SHIFT_ROLE).filter(([k]) => rolesShown.includes(k)).map(([k, r]) => (
                    <span key={k} className="inline-flex items-center gap-1"><span className={`w-2 h-2 rounded-full ${r.dot}`} />{r.label}</span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function ShiftChip({ s, name, role, mine, wide = false }) {
  const r = shiftRoleOf(role);
  return (
    <div className={`rounded-lg border border-gray-200 border-l-4 ${r.edge} ${mine ? 'bg-emerald-50 ring-1 ring-emerald-300' : 'bg-white'} px-2 py-1 ${wide ? 'flex items-baseline gap-2' : ''}`} title={`${name} · ${r.label}${s.label ? ` · ${s.label}` : ''}${s.note ? ` — ${s.note}` : ''}`}>
      <div className={`text-xs truncate ${mine ? 'font-bold text-emerald-900' : 'font-semibold text-gray-900'}`}>{name}</div>
      <div className="text-[11px] text-gray-600 tabular-nums whitespace-nowrap">{fmtRange(s.from, s.to)}</div>
      {s.label && <div className="text-[11px] text-gray-500 truncate">{s.label}</div>}
    </div>
  );
}
