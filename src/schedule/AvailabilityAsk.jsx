import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CalendarCheck, ChevronRight } from 'lucide-react';
import { api } from '../api.js';
import { AvailabilityModal } from './AvailabilityModal.jsx';
import { mondayOf, todayStr, addDays, weekLabel } from './weekUtils.js';

// "Send your availability for next week" — one line on the first page of
// packers and streamers (operator 2026-12-29: "they need to submit their
// availability each week, so we can plan the schedule accordingly"). Amber
// until next week's hours are in, then a quiet line to change them; quiet too
// once next week's schedule is out. Tapping it opens the form here, or
// wherever `onOpen` goes (the streamer screen has a tab for it).
// onOpenChange: the bench pauses its scanner while the form is open, so a
// stray scan can't open a box and lose the hours being marked.
export function AvailabilityAsk({ onOpen = null, onOpenChange = null, className = '' }) {
  const week = addDays(mondayOf(todayStr()), 7);
  const [state, setState] = useState(null);   // { week, sent, out }
  const [open, setOpen] = useState(false);

  const check = useCallback(async () => {
    try {
      const r = await api.getShiftWeek(week);
      setState({ week, sent: !!r.mine, out: !!r.schedule?.published });
    } catch { /* stays the quiet line, which opens the form all the same */ }
  }, [week]);
  // Again when the screen is looked at after a while: the bench iPad stays open for days.
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === 'visible') check(); };
    onShow();
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [check]);

  useEffect(() => {
    if (!open || !onOpenChange) return undefined;
    onOpenChange(true);
    return () => onOpenChange(false);
  }, [open, onOpenChange]);

  const known = state?.week === week ? state : null;
  const missing = !!known && !known.sent && !known.out;
  const Icon = known?.sent ? CalendarCheck : CalendarClock;
  return (
    <>
      <button
        type="button" onClick={onOpen || (() => setOpen(true))}
        className={`w-full rounded-xl border-2 px-3 py-2 flex items-center gap-2 text-left transition active:scale-[0.99] ${missing ? 'border-amber-400 bg-amber-50' : 'border-gray-200 bg-white'} ${className}`}
      >
        <Icon className={`w-5 h-5 shrink-0 ${missing ? 'text-amber-700' : 'text-gray-500'}`} />
        <span className="min-w-0">
          <span className={`block text-sm font-bold ${missing ? 'text-amber-900' : 'text-gray-800'}`}>
            {missing ? 'Send your availability for next week' : known?.sent ? 'Availability for next week sent' : 'My availability'}
          </span>
          <span className={`block text-xs ${missing ? 'text-amber-800' : 'text-gray-500'}`}>
            {weekLabel(week).replace(/, \d{4}$/, '')}{missing ? ' · mark the hours you can work' : ''}
          </span>
        </span>
        <span className={`ml-auto shrink-0 inline-flex items-center text-sm font-semibold ${missing ? 'text-amber-900' : 'text-gray-600'}`}>
          {missing ? 'Send' : known?.sent ? 'Change' : 'Open'}<ChevronRight className="w-4 h-4" />
        </span>
      </button>
      {open && <AvailabilityModal onClose={() => setOpen(false)} onSaved={check} />}
    </>
  );
}
