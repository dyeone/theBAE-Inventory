import { X } from 'lucide-react';

export function Modal({ title, children, onClose, size = 'md' }) {
  const widths = {
    sm: 'max-w-md',
    md: 'max-w-lg md:max-w-xl',
    lg: 'max-w-lg md:max-w-2xl',
    xl: 'max-w-lg md:max-w-3xl',
    // Workbench dialogs (sheet matching): essentially the whole screen —
    // height is already governed by the shared max-h-[92vh].
    full: 'max-w-full sm:max-w-[96vw] lg:max-w-[1400px]',
  };
  return (
    <div className="fixed inset-0 z-40 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      {/* The title sits outside the part that scrolls, so nothing can slide
          over it; pb-safe keeps the last button off the iPhone home bar. */}
      <div
        className={`bg-white rounded-t-2xl sm:rounded-2xl w-full ${widths[size] || widths.md} max-h-[92vh] supports-[height:1dvh]:max-h-[92dvh] flex flex-col overflow-hidden pb-safe sm:pb-0`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 bg-white border-b border-gray-200 px-4 sm:px-5 py-3 sm:py-4 flex items-center justify-between gap-3">
          <h3 className="min-w-0 break-words font-semibold text-gray-900 text-base sm:text-lg">{title}</h3>
          <button
            onClick={onClose}
            className="shrink-0 p-2 -mr-2 text-gray-500 hover:bg-gray-100 active:bg-gray-200 rounded-lg"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        {/* Padding on the inner box: on the scrolling one it would hold sticky
            footers off the bottom edge. */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          <div className="p-4 sm:p-5">{children}</div>
        </div>
      </div>
    </div>
  );
}
