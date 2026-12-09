import React, { useEffect } from 'react';
import { AlertTriangle, Trash2, UploadCloud, RotateCcw } from 'lucide-react';

export default function ConfirmModal({ state, onChoice }) {
  useEffect(() => {
    if (!state?.open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onChoice(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state?.open, onChoice]);

  if (!state?.open) return null;

  const {
    title = 'ยืนยันการดำเนินการ',
    message = '',
    confirmText = 'ยืนยัน',
    cancelText = 'ยกเลิก',
    confirmType = 'danger',
  } = state;

  const iconWrapClass =
    confirmType === 'danger'
      ? 'bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400'
      : confirmType === 'warning'
      ? 'bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-400'
      : 'bg-teal-100 text-teal-600 dark:bg-teal-950 dark:text-teal-400';

  const okBtnClass =
    confirmType === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : confirmType === 'warning'
      ? 'bg-amber-600 hover:bg-amber-700 text-white'
      : 'bg-teal-600 hover:bg-teal-700 text-white';

  const Icon =
    confirmType === 'danger' ? Trash2 : confirmType === 'warning' ? RotateCcw : confirmType === 'upload' ? UploadCloud : AlertTriangle;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[10000] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 no-print"
      onClick={(e) => e.target === e.currentTarget && onChoice(false)}
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-scaleUp border border-slate-200 dark:border-slate-800">
        <div className="flex items-start gap-4">
          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center flex-none ${iconWrapClass}`}>
            <Icon className="w-6 h-6" />
          </div>
          <div className="flex-1 min-w-0 pt-0.5">
            <h3 className="font-bold text-slate-900 dark:text-white text-base leading-snug">{title}</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed whitespace-pre-line">{message}</p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={() => onChoice(false)}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={() => onChoice(true)}
            className={`px-5 py-2.5 rounded-xl text-xs font-bold shadow-xs transition cursor-pointer ${okBtnClass}`}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
