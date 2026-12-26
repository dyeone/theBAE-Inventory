import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Film, Upload } from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { listingName } from './bulkEdit.js';
import { MAX_VIDEOS, photosOf, videosOf } from './pools.js';
import { useFileDrop } from './useFileDrop.js';
import { mergeFiles, planVideos } from './videosByName.js';

const mb = (bytes) => (bytes >= 1048576 ? `${Math.round(bytes / 1048576)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const keyOf = (f) => `${f.name}/${f.size}`;

// Many videos at once: each goes to the plant whose code is in its file name.
// Shows who gets what before anything uploads. A plant that has a video
// already starts unticked, so dropping the same folder twice doesn't double
// them up. list: the plants on the list behind it, to say who's still without.
export function VideosByNameSheet({ files: first, items, list, forSale, uploads, onClose }) {
  const [files, setFiles] = useState(() => mergeFiles([], first));
  const [flipped, setFlipped] = useState(() => new Set());   // rows ticked against their default
  const pickRef = useRef(null);
  const add = (more) => setFiles((cur) => mergeFiles(cur, more));
  const dragging = useFileDrop(add);

  const { rows, skipped } = useMemo(
    () => planVideos(files, items, { forSale, jobs: uploads.jobs, max: uploads.multiVideo === false ? 1 : MAX_VIDEOS }),
    [files, items, forSale, uploads.jobs, uploads.multiVideo],
  );
  const isOn = (r) => (r.had === 0) !== flipped.has(keyOf(r.file));
  const going = rows.filter(isOn);
  const goingTo = new Set(going.map((r) => r.item.id));
  const without = list.filter((i) => !videosOf(i).length && !goingTo.has(i.id) && !uploads.jobs.some((j) => j.itemId === i.id && j.kind === 'video'));
  const toggle = (r) => setFlipped((cur) => { const next = new Set(cur); const k = keyOf(r.file); if (next.has(k)) next.delete(k); else next.add(k); return next; });

  const start = () => {
    const byPlant = new Map();
    for (const r of going) byPlant.set(r.item, [...(byPlant.get(r.item) || []), r.file]);
    for (const [item, clips] of byPlant) uploads.addVideos(item, clips, item.saleCode);
    onClose();
  };

  return (
    <Modal title="Videos by name" onClose={onClose} size="lg">
      <div className="space-y-4">
        <button
          type="button" onClick={() => pickRef.current?.click()}
          className={`w-full rounded-xl border-2 border-dashed px-4 flex flex-col items-center justify-center gap-1 text-center ${files.length ? 'py-3' : 'py-10'} ${
            dragging ? 'border-emerald-500 bg-emerald-100 ring-4 ring-emerald-200' : 'border-gray-300 bg-gray-50 active:bg-gray-100'
          }`}
        >
          {!files.length && <Film className="w-7 h-7 text-gray-600" />}
          <span className="text-sm font-semibold text-gray-900">{dragging ? 'Drop them here' : files.length ? 'Add more videos' : 'Drag all the videos here, or tap to choose'}</span>
          {!files.length && (
            <span className="text-xs text-gray-600">Name each one with the plant's code: <b className="font-mono">C59.mp4</b>. More than one for a plant: <b className="font-mono">C59-1.mp4</b>, <b className="font-mono">C59-2.mp4</b>. A folder works too.</span>
          )}
        </button>
        <input ref={pickRef} type="file" accept="video/*" multiple className="hidden" onChange={(e) => { add([...(e.target.files || [])]); e.target.value = ''; }} />

        {skipped.length > 0 && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
            <div className="flex items-center gap-1.5 font-semibold text-sm mb-1"><AlertTriangle className="w-4 h-4 shrink-0" /> {skipped.length} won't upload</div>
            <ul className="space-y-0.5 max-h-40 overflow-y-auto">
              {skipped.map(({ file, reason }) => <li key={keyOf(file)} className="break-words"><span className="font-mono">{file.name}</span> — {reason}</li>)}
            </ul>
          </div>
        )}

        {rows.length > 0 && (
          <ul className="space-y-1.5">
            {rows.map((r) => {
              const on = isOn(r);
              return (
                <li key={keyOf(r.file)}>
                  <button
                    type="button" onClick={() => toggle(r)} aria-pressed={on}
                    className={`w-full flex items-center gap-3 p-2 rounded-xl border-2 text-left ${on ? 'border-emerald-500 bg-emerald-50' : 'border-gray-200 bg-white active:bg-gray-50'}`}
                  >
                    {photosOf(r.item)[0]
                      ? <img src={photosOf(r.item)[0]} alt="" loading="lazy" className="w-12 h-12 rounded-lg object-cover bg-gray-100 shrink-0" />
                      : <span className="w-12 h-12 rounded-lg bg-gray-100 shrink-0" />}
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-semibold text-gray-900 truncate"><span className="font-mono">{r.item.saleCode}</span> {listingName(r.item)}</span>
                      <span className="block text-xs text-gray-600 truncate"><span className="font-mono">{r.file.name}</span> · {mb(r.file.size)}</span>
                      {r.had > 0 && <span className="block text-xs text-amber-700">Already has {r.had} video{r.had === 1 ? '' : 's'}{on ? ' — this one is added' : ' — tick to add this one too'}</span>}
                    </span>
                    <span className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 ${on ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-gray-300'}`}>
                      {on && <Check className="w-4 h-4" strokeWidth={3} />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {files.length > 0 && without.length > 0 && (
          <p className="text-xs text-gray-600">
            {without.length} plant{without.length === 1 ? '' : 's'} on this list still without a video: <span className="font-mono">{without.slice(0, 40).map((i) => i.saleCode || i.sku).join(' ')}{without.length > 40 ? ' …' : ''}</span>
          </p>
        )}

        {files.length > 0 && (
          <div className="sticky bottom-0 -mx-4 sm:-mx-5 -mb-4 sm:-mb-5 px-4 sm:px-5 py-3 bg-white border-t border-gray-200 space-y-1.5">
            <button
              type="button" onClick={start} disabled={!going.length}
              className="w-full py-3 rounded-xl bg-emerald-600 active:bg-emerald-700 text-white font-semibold disabled:opacity-40 flex items-center justify-center gap-2"
            >
              <Upload className="w-4 h-4" />
              {going.length ? `Upload ${going.length} video${going.length === 1 ? '' : 's'} to ${goingTo.size} plant${goingTo.size === 1 ? '' : 's'}` : 'Nothing to upload'}
            </button>
            {going.length > 0 && <p className="text-[11px] text-gray-500 text-center">{mb(going.reduce((n, r) => n + r.file.size, 0))} in all. They upload one after another — keep the app open.</p>}
          </div>
        )}
      </div>
    </Modal>
  );
}
