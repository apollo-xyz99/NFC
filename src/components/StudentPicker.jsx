import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Search, ChevronDown, CreditCard, Check, User } from 'lucide-react';

/**
 * Modern searchable student dropdown replacing native OS <select>.
 * valueKey: 'id' (for pairing) or 'card_uid' (for 3D simulator)
 */
export default function StudentPicker({
  students = [],
  value = '',
  onChange,
  valueKey = 'id',
  placeholder = 'เลือกนักเรียน...',
  emptyText = 'ไม่พบรายชื่อนักเรียน',
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    const onOutside = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  useEffect(() => {
    if (open) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const selected = useMemo(
    () => students.find((s) => String(s[valueKey] || '') === String(value || '')),
    [students, value, valueKey]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return students.slice(0, 80);
    return students
      .filter((s) =>
        [s.student_code, s.full_name, s.class_level, s.department, s.card_uid]
          .some((v) => String(v || '').toLowerCase().includes(q))
      )
      .slice(0, 80);
  }, [students, query]);

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`w-full rounded-xl border px-3 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
          open
            ? 'border-teal-500 ring-2 ring-teal-500/20 bg-white dark:bg-slate-900'
            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-400'
        }`}
      >
        {selected ? (
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-300 font-bold text-[11px] flex items-center justify-center overflow-hidden flex-none">
              {selected.photo_url ? (
                <img src={selected.photo_url} alt="" className="w-full h-full object-cover" />
              ) : (
                (selected.full_name || 'S').charAt(0)
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-bold text-slate-900 dark:text-white truncate">
                {selected.full_name}
                <span className="ml-1.5 font-mono font-normal text-[11px] text-slate-500">
                  [{selected.student_code}]
                </span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                <span>{selected.class_level || '-'}</span>
                {selected.card_uid ? (
                  <span className="font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                    • {selected.card_uid}
                  </span>
                ) : (
                  <span className="text-amber-600 dark:text-amber-400 font-semibold">• ยังไม่ผูกบัตร</span>
                )}
              </div>
            </div>
          </div>
        ) : (
          <span className="text-slate-400 flex items-center gap-1.5 truncate">
            <User className="w-3.5 h-3.5 flex-none" />
            {placeholder}
          </span>
        )}
        <ChevronDown className={`w-4 h-4 text-slate-400 flex-none transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 right-0 mt-1.5 z-50 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden animate-scaleUp">
          {/* Search Bar */}
          <div className="p-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="พิมพ์ค้นหา ชื่อ, รหัส, ชั้น หรือ UID..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
          </div>

          {/* Options List */}
          <div className="max-h-64 overflow-y-auto custom-scroll p-1.5 space-y-1">
            {filtered.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">{emptyText}</div>
            ) : (
              filtered.map((s) => {
                const itemVal = s[valueKey] || '';
                const isSelected = String(itemVal) === String(value || '') && value !== '';
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      onChange(itemVal, s);
                      setOpen(false);
                    }}
                    className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                      isSelected
                        ? 'bg-teal-50 dark:bg-teal-950/70 border border-teal-200 dark:border-teal-800'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-300 font-bold text-xs flex items-center justify-center overflow-hidden flex-none">
                        {s.photo_url ? (
                          <img src={s.photo_url} alt="" className="w-full h-full object-cover" />
                        ) : (
                          (s.full_name || 'S').charAt(0)
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-xs text-slate-900 dark:text-white truncate">
                            {s.full_name}
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex-none">
                            {s.student_code}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2 truncate">
                          <span>{s.class_level || '-'} {s.department ? `• ${s.department}` : ''}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-none">
                      {s.card_uid ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-mono text-[10px] font-bold">
                          <CreditCard className="w-3 h-3" />
                          {s.card_uid}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 text-[10px] font-semibold">
                          ยังไม่ผูกบัตร
                        </span>
                      )}
                      {isSelected && <Check className="w-3.5 h-3.5 text-teal-600" />}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
