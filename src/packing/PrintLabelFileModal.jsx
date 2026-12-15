import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Upload, Printer, Loader2, CheckCircle2, AlertTriangle, ImageOff, Clock } from 'lucide-react';
import { readLabelFiles, prepareLabelPage, sendLabels, labelPrinterReady, PART } from './labelFile.js';

// Print a label file.
//
// The desk drops a label bought on another website (PDF or picture), sees the
// 4×6 sticker exactly as it will print, and prints it at the printer station.
// Works from any computer — it goes through the print queue, not this
// computer's own printers. Boxes and tracking numbers aren't touched; for
// that there's Import labels.

const STATION_CHECK_MS = 15_000;

const plural = (n) => `${n} label${n === 1 ? '' : 's'}`;

export function PrintLabelFileModal({ onClose, showToast }) {
  // { id, fileName, page, pageCount, srcBytes } + once ready { bytes, part,
  // parts, preview, warning }, or { error }; `on` = ticked; `state` =
  // '' | 'sending' | 'sent' | 'waiting' | 'failed', `message` with it.
  const [rows, setRows] = useState([]);
  const [reading, setReading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [ready, setReady] = useState(null); // null = still checking
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef(null);
  const closedRef = useRef(false);
  useEffect(() => { closedRef.current = false; return () => { closedRef.current = true; }; }, []);

  useEffect(() => {
    let stop = false;
    const check = async () => {
      const ok = await labelPrinterReady().catch(() => false);
      if (!stop) setReady(ok);
    };
    check();
    const timer = setInterval(check, STATION_CHECK_MS);
    return () => { stop = true; clearInterval(timer); };
  }, []);

  const patchRow = (id, patch) => {
    if (!closedRef.current) setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  // Work out one page's sticker — on drop, and again when the desk picks
  // another part of the page (a new sticker, so it's ready to print again).
  const prepare = async (row, part) => {
    patchRow(row.id, { busy: true });
    try {
      const made = await prepareLabelPage(row, part);
      patchRow(row.id, { ...made, on: !made.blank, busy: false, state: '', message: '' });
    } catch (e) {
      console.warn('[PrintLabelFile] could not prepare a page', e?.message || e);
      patchRow(row.id, { busy: false, on: false, error: 'This page can’t be read' });
    }
  };

  const addFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length || reading || printing) return;
    setReading(true);
    try {
      const pages = await readLabelFiles(files);
      if (closedRef.current) return;
      setRows((rs) => [...rs, ...pages.map((p) => ({ ...p, busy: !p.error, on: false, state: '', message: '' }))]);
      for (const p of pages) {
        if (closedRef.current) return;
        if (!p.error) await prepare(p);
      }
    } finally {
      if (!closedRef.current) setReading(false);
    }
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    addFiles(e.dataTransfer.files);
  };

  const toPrint = rows.filter((r) => r.on && r.bytes && !r.busy);
  const working = reading || rows.some((r) => r.busy);

  const print = async () => {
    if (!toPrint.length || printing || working) return;
    setPrinting(true);
    try {
      const ok = await labelPrinterReady().catch(() => false);
      setReady(ok);
      if (!ok) return;
      const { sent, stopped } = await sendLabels(toPrint, (id, state, message) => {
        // Sent and waiting labels come off the tick, so Print never sends
        // the same one twice on its own.
        patchRow(id, { state, message, ...(state === 'sent' || state === 'waiting' ? { on: false } : {}) });
      });
      if (stopped) return;
      showToast?.(`Sent ${plural(sent)} to the label printer`);
      // Half a page printed: the other half may be a label too — stay open.
      if (!toPrint.some((r) => r.parts?.length && r.part !== PART.whole)) onClose();
    } finally {
      if (!closedRef.current) setPrinting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-6"
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false); }}
      onDrop={onDrop}
    >
      <div role="dialog" aria-modal="true" aria-label="Print a label file" className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-4 border-b border-gray-200">
          <Printer className="w-5 h-5 text-emerald-600" />
          <h2 className="text-lg font-semibold text-gray-900">Print a label file</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={printing}
            aria-label="Close"
            className="ml-auto p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={reading || printing}
            className={`w-full rounded-2xl border-2 border-dashed text-center transition disabled:opacity-60 ${rows.length ? 'p-4' : 'p-10'} ${
              dragOver ? 'border-emerald-500 bg-emerald-50' : 'border-gray-300 hover:border-emerald-400 hover:bg-gray-50'
            }`}
          >
            {reading
              ? <Loader2 className={`mx-auto text-emerald-500 animate-spin ${rows.length ? 'w-5 h-5' : 'w-10 h-10 mb-3'}`} />
              : <Upload className={`mx-auto text-emerald-500 ${rows.length ? 'w-5 h-5' : 'w-10 h-10 mb-3'}`} />}
            <div className={rows.length ? 'text-sm font-medium text-gray-700 mt-1' : 'text-base font-medium text-gray-900'}>
              {reading ? 'Reading…' : rows.length ? 'Add another label' : 'Drop a label here, or click to choose'}
            </div>
            {!rows.length && (
              <div className="text-sm text-gray-500 mt-1">
                PDF or picture from UPS, USPS, FedEx, Pirate Ship or any other website. Prints on the 4×6 label printer.
              </div>
            )}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf,image/png,image/jpeg,image/gif,image/webp"
            multiple
            onChange={(e) => { const files = Array.from(e.target.files); e.target.value = ''; addFiles(files); }}
            className="hidden"
          />

          {rows.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2">
              {rows.map((row) => (
                <LabelCard
                  key={row.id}
                  row={row}
                  locked={printing}
                  onTick={(on) => patchRow(row.id, { on })}
                  onPart={(part) => prepare(row, part)}
                />
              ))}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-gray-200 flex items-center gap-3 flex-wrap">
          <span className={`inline-flex items-center gap-1.5 text-sm ${ready === false ? 'text-rose-700' : 'text-gray-500'}`} role="status">
            <span className={`w-2 h-2 rounded-full ${ready === null ? 'bg-gray-300' : ready ? 'bg-emerald-500' : 'bg-rose-500'}`} />
            {ready === null ? 'Checking the printer…' : ready ? 'Label printer ready' : 'The printer station is offline. Check that the Pi is on.'}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={printing}
              className="text-sm font-medium text-gray-600 hover:text-gray-900 px-3 py-2 disabled:opacity-40"
            >
              {rows.some((r) => r.state === 'sent') ? 'Done' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={print}
              disabled={!toPrint.length || printing || working || ready === false}
              className="inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {printing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
              {printing ? 'Printing…' : toPrint.length ? `Print ${plural(toPrint.length)}` : 'Print'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function LabelCard({ row, locked, onTick, onPart }) {
  const name = `${row.fileName}${row.pageCount > 1 ? `, page ${row.page} of ${row.pageCount}` : ''}`;
  if (row.error) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
        <ImageOff className="w-5 h-5 text-rose-500 shrink-0" />
        <div className="min-w-0"><span className="font-medium break-words">{name}</span>: {row.error}</div>
      </div>
    );
  }
  return (
    <div className={`rounded-xl border p-3 ${row.on ? 'border-emerald-300 bg-white' : 'border-gray-200 bg-gray-50'}`}>
      <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
        <input
          type="checkbox"
          checked={!!row.on}
          disabled={locked || row.busy || !row.bytes}
          onChange={(e) => onTick(e.target.checked)}
          className="w-4 h-4 accent-emerald-600 shrink-0"
        />
        <span className="truncate font-medium" title={name}>{name}</span>
      </label>

      <div className="relative mt-2 h-64 flex items-center justify-center rounded-lg bg-gray-100 p-2">
        {row.preview && (
          <img
            src={row.preview.url}
            alt={`How ${name} will print on the 4×6 sticker`}
            className={`max-h-full max-w-full rounded shadow ring-1 ring-gray-300 ${row.busy ? 'opacity-40' : ''}`}
          />
        )}
        {row.busy && <Loader2 className="absolute w-6 h-6 text-emerald-600 animate-spin" />}
      </div>

      {row.parts?.length > 0 && (
        <div className="mt-2 flex rounded-lg border border-gray-300 overflow-hidden text-xs font-medium" role="group" aria-label="Part of the page to print">
          {row.parts.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => { if (p.id !== row.part) onPart(p.id); }}
              disabled={locked || row.busy}
              aria-pressed={p.id === row.part}
              className={`flex-1 px-2 py-1.5 border-l first:border-l-0 border-gray-300 ${p.id === row.part ? 'bg-emerald-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      {row.warning && (
        <div className="mt-2 flex items-start gap-1.5 text-xs text-amber-700">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" /> {row.warning}
        </div>
      )}
      {row.state === 'sending' && <div className="mt-2 text-xs text-gray-600">Sending to the printer…</div>}
      {row.state === 'sent' && (
        <div className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5" /> Sent to the label printer
        </div>
      )}
      {row.state === 'waiting' && (
        <div className="mt-2 flex items-start gap-1.5 text-xs text-amber-700">
          <Clock className="w-3.5 h-3.5 shrink-0 mt-px" /> {row.message}
        </div>
      )}
      {row.state === 'failed' && (
        <div className="mt-2 flex items-start gap-1.5 text-xs text-rose-700">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" /> {row.message}
        </div>
      )}
    </div>
  );
}
