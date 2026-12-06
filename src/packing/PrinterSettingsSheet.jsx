import { useEffect, useRef, useState } from 'react';
import { Printer, X, Loader2, Tag } from 'lucide-react';
import { useBridgePrint } from '../labels/useBridgePrint.js';
import { printTestLabel, printTestTag } from './packerPrint.js';

// Bottom sheet behind the packer's printer button. Nothing to choose:
// every label prints at the printer station (packerPrint.js). The sheet
// shows whether the station is on, offers a test print per label size,
// and hosts the burrito wrap flow toggle (stored per device).
export function PrinterSettingsSheet({ wrapFlow, onWrapFlowChange, onClose, showToast }) {
  const { bridgeOnline } = useBridgePrint();
  const [testing, setTesting] = useState(null); // 'shipping' | 'tag' | null
  // Flipped on unmount so a test print stops polling (and skips state
  // updates) once the sheet has closed.
  const unmountedRef = useRef(false);
  useEffect(() => () => { unmountedRef.current = true; }, []);

  const runTest = async (kind) => {
    if (testing) return;
    setTesting(kind);
    try {
      const isCancelled = () => unmountedRef.current;
      if (kind === 'shipping') await printTestLabel(showToast, isCancelled);
      else await printTestTag(showToast, isCancelled);
    } finally {
      if (!unmountedRef.current) setTesting(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/40 flex items-end sm:items-center justify-center"
      onClick={onClose}
    >
      <div
        className="bg-white w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl p-5 pb-safe sm:pb-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 mb-4">
          <Printer className="w-6 h-6 text-emerald-700" />
          <h2 className="flex-1 text-lg font-bold text-gray-900">Printers</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 active:bg-gray-200"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        <StationStatus online={bridgeOnline} />

        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <TestButton icon={Printer} busy={testing === 'shipping'} disabled={!!testing} onClick={() => runTest('shipping')}>
            Test shipping label · 4×6
          </TestButton>
          <TestButton icon={Tag} busy={testing === 'tag'} disabled={!!testing} onClick={() => runTest('tag')}>
            Test small label · 2×1
          </TestButton>
        </div>

        <div className="mt-5">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-gray-500 mb-2">
            🌯 Burrito wrap flow
          </div>
          <button
            type="button"
            onClick={() => onWrapFlowChange?.(!wrapFlow)}
            aria-pressed={!!wrapFlow}
            className={`w-full text-left rounded-xl border-2 px-3.5 py-3 flex items-center gap-3 transition active:scale-[0.99] ${
              wrapFlow ? 'border-amber-400 bg-amber-50' : 'border-gray-200 bg-white hover:border-gray-300'
            }`}
          >
            <span className="flex-1 min-w-0">
              <span className="text-base font-semibold text-gray-900">
                {wrapFlow ? 'On — two-scan verified pack' : 'Off — single-scan pack'}
              </span>
              <span className="block text-sm text-gray-500 leading-snug">
                At the wrap station: scan a plant → its label prints → wrap → scan the fresh label to pack. Off = station scans pack in one step. Box scans always pack in one step.
              </span>
            </span>
            <span className={`shrink-0 w-12 h-7 rounded-full p-0.5 transition ${wrapFlow ? 'bg-amber-500' : 'bg-gray-300'}`}>
              <span className={`block w-6 h-6 rounded-full bg-white shadow transition-transform ${wrapFlow ? 'translate-x-5' : ''}`} />
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

function StationStatus({ online }) {
  const tone = online == null
    ? 'border-gray-200 bg-gray-50'
    : online ? 'border-emerald-300 bg-emerald-50' : 'border-amber-400 bg-amber-50';
  return (
    <div className={`rounded-xl border-2 px-3.5 py-3 ${tone}`}>
      <div className="flex items-center gap-2">
        <span className="text-base font-semibold text-gray-900 flex-1">Printer station</span>
        {online == null ? (
          <Loader2 className="w-4 h-4 animate-spin text-gray-400" />
        ) : (
          <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded ${
            online ? 'text-emerald-700 bg-emerald-100' : 'text-amber-900 bg-amber-200 ring-1 ring-amber-400'
          }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${online ? 'bg-emerald-500' : 'bg-amber-500'}`} />
            {online ? 'Online' : 'Offline'}
          </span>
        )}
      </div>
      <p className="text-sm text-gray-600 leading-snug mt-1">
        {online === false
          ? 'Labels can’t print until the printer station (the Pi by the printers) is back on.'
          : 'Every label prints at the printer station: shipping labels, USDA stickers and slips, box tags, plant labels and order slips. Nothing to set up on this iPad.'}
      </p>
    </div>
  );
}

function TestButton({ icon, busy, disabled, onClick, children }) {
  const Icon = icon;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="w-full min-h-11 flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold bg-white border-2 border-emerald-300 text-emerald-700 rounded-xl active:bg-emerald-50 disabled:opacity-50"
    >
      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon className="w-4 h-4" />}
      {children}
    </button>
  );
}
