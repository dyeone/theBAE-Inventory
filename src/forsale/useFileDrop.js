import { useEffect, useRef, useState } from 'react';
import { filesFromDrop } from './videosByName.js';

// Whoever takes file drops right now, newest last: a drop goes to the newest
// one only (a plant's window over the list behind it).
const onScreen = [];

// Files dragged in from the computer, anywhere on the window — so a drop that
// misses the box still lands instead of opening the file in the tab.
// → true while files are being dragged over.
export function useFileDrop(onFiles) {
  const [dragging, setDragging] = useState(false);
  const onFilesRef = useRef(onFiles);
  useEffect(() => { onFilesRef.current = onFiles; });

  useEffect(() => {
    const me = {};
    onScreen.push(me);
    let timer = null;
    const mine = (e) => !e.defaultPrevented && onScreen[onScreen.length - 1] === me
      && Array.from(e.dataTransfer?.types || []).includes('Files');
    const over = (e) => {
      if (!mine(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setDragging(true);
      // dragover repeats while files hover over the page; once it stops
      // (dragged away, or cancelled) the highlight goes.
      clearTimeout(timer);
      timer = setTimeout(() => setDragging(false), 300);
    };
    const drop = async (e) => {
      if (!mine(e)) return;
      e.preventDefault();
      clearTimeout(timer);
      setDragging(false);
      const files = await filesFromDrop(e.dataTransfer).catch(() => []);
      if (files.length) onFilesRef.current(files);
    };
    window.addEventListener('dragenter', over);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', over);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      clearTimeout(timer);
      onScreen.splice(onScreen.indexOf(me), 1);
    };
  }, []);

  return dragging;
}
