import { useEffect, useRef, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { canShareFiles, downloadFiles, fetchMedia, mediaList, shareFiles } from './saveMedia.js';

const onPhone = () => window.matchMedia?.('(pointer: coarse)').matches;

// Save every photo and video of the plant to this phone (or computer).
// Two cells of the caller's grid: the button, and a hint below the row while
// an iPhone waits for the second tap.
export function SaveMediaButton({ item, showToast }) {
  const [step, setStep] = useState(0);        // which file is being fetched, 0 = none
  const [ready, setReady] = useState(null);   // { key, files } fetched, waiting for the tap iPhones want
  const abort = useRef(null);
  useEffect(() => () => abort.current?.abort(), []);

  const list = mediaList(item);
  const key = list.map((m) => m.url).join('\n');
  const files = ready?.key === key ? ready.files : null;   // the plant's photos changed meanwhile: fetch again

  const share = async (got) => {
    const how = await shareFiles(got, navigator);
    setReady(how === 'done' ? null : { key, files: got });
  };

  const save = async () => {
    try {
      if (files) { await share(files); return; }
      abort.current = new AbortController();
      const { signal } = abort.current;
      setStep(1);
      const { files: got, failed } = await fetchMedia(list, { onProgress: setStep, signal });
      if (signal.aborted) return;
      if (!got.length) throw new Error('Couldn\'t get the photos and videos — check the connection and try again');
      if (failed) showToast(`${failed} of ${list.length} couldn't be downloaded — saving the rest`, 'error');
      if (canShareFiles(got, navigator)) await share(got);
      else {
        await downloadFiles(got);
        showToast(`${got.length} file${got.length === 1 ? '' : 's'} saved to Downloads`);
      }
    } catch (err) {
      if (abort.current?.signal.aborted) return;
      showToast(err.message || 'Could not save them — try again', 'error');
    } finally {
      setStep(0);
    }
  };

  return (
    <>
      <button
        type="button" onClick={save} disabled={step > 0}
        className={`inline-flex items-center justify-center gap-1.5 px-3 py-3 rounded-xl text-sm font-semibold disabled:opacity-70 ${
          files ? 'bg-emerald-600 active:bg-emerald-700 text-white' : 'border border-gray-300 text-gray-800 active:bg-gray-100'
        }`}
      >
        {step ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : <Download className="w-4 h-4 shrink-0" />}
        {step ? `Getting ${step} of ${list.length}…` : files ? `Tap to save ${files.length}` : onPhone() ? 'Save to phone' : 'Download all'}
      </button>
      {files && <p className="order-last col-span-full text-xs text-gray-600">Ready. Tap it, then pick “Save” in the list to put them in Photos.</p>}
    </>
  );
}
