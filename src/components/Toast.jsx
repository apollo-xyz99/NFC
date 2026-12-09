import React from 'react';
import { CheckCircle2, AlertOctagon, AlertTriangle, Info, X } from 'lucide-react';

export default function ToastContainer({ toasts, onRemove }) {
  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="fixed top-4 right-4 z-[9999] flex flex-col gap-2.5 max-w-sm w-[calc(100%-2rem)] pointer-events-none no-print"
    >
      {toasts.map((t) => {
        const lines = String(t.message || '').split('\n').filter(Boolean);
        const title = lines[0] || '';
        const body = lines.slice(1).join('\n');
        const styles =
          t.type === 'error'
            ? { border: 'border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900', Icon: AlertOctagon, color: 'text-rose-600' }
            : t.type === 'warning'
            ? { border: 'border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900', Icon: AlertTriangle, color: 'text-amber-600' }
            : t.type === 'info'
            ? { border: 'border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900', Icon: Info, color: 'text-teal-600' }
            : { border: 'border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900', Icon: CheckCircle2, color: 'text-emerald-600' };
        const Icon = styles.Icon;

        return (
          <div
            key={t.id}
            role={t.type === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto p-3.5 rounded-2xl shadow-xl border flex items-start gap-3 animate-scaleUp text-xs ${styles.border}`}
          >
            <Icon className={`w-5 h-5 flex-none ${styles.color}`} />
            <div className="flex-1 min-w-0">
              <div className="font-bold text-slate-900 dark:text-slate-100 leading-snug">{title}</div>
              {body && (
                <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 whitespace-pre-line leading-relaxed">
                  {body}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onRemove(t.id)}
              aria-label="ปิดการแจ้งเตือน"
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5 rounded transition flex-none cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
