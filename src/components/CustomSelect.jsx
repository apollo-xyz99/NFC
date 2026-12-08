import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';

/**
 * Reusable modern dropdown replacing native OS <select>.
 * options: Array<{ value: string, label: string, sub?: string }>
 */
export default function CustomSelect({
  value,
  onChange,
  options = [],
  placeholder = 'เลือก...',
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    const onOutside = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const current = options.find((o) => String(o.value) === String(value));

  return (
    <div className={`relative ${className}`} ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`w-full rounded-xl border px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
          open
            ? 'border-teal-500 ring-2 ring-teal-500/20 bg-white dark:bg-slate-900'
            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-400'
        }`}
      >
        <span className={`truncate font-semibold ${current ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400'}`}>
          {current ? current.label : placeholder}
        </span>
        <ChevronDown className={`w-3.5 h-3.5 text-slate-400 flex-none transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 right-0 min-w-[170px] mt-1.5 z-50 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-1.5 space-y-0.5 max-h-60 overflow-y-auto custom-scroll animate-scaleUp">
          {options.map((opt) => {
            const active = String(opt.value) === String(value);
            return (
              <button
                key={String(opt.value)}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  active
                    ? 'bg-teal-50 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 font-bold'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 font-medium'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs truncate">{opt.label}</div>
                  {opt.sub && <div className="text-[10px] text-slate-400 truncate">{opt.sub}</div>}
                </div>
                {active && <Check className="w-3.5 h-3.5 text-teal-600 flex-none" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
