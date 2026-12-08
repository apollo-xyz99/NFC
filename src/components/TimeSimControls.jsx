import React, { useState, useEffect } from 'react';
import { Calendar, Clock, RotateCcw, ChevronLeft, ChevronRight, Check } from 'lucide-react';
import { getTodayStr } from '../lib/supabase';

function shiftDateStr(isoDate, deltaDays) {
  const base = isoDate ? new Date(`${isoDate}T00:00:00`) : new Date();
  base.setDate(base.getDate() + deltaDays);
  const y = base.getFullYear();
  const m = String(base.getMonth() + 1).padStart(2, '0');
  const d = String(base.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function TimeSimControls({
  timeSim,
  onSetTimeSim,
  onResetSimDay,
  isAdmin = true,
  title = 'จำลองวันและเวลา (Admin)',
}) {
  const [dateVal, setDateVal] = useState(() => timeSim?.simulated_date || getTodayStr());
  const [timeVal, setTimeVal] = useState(() => String(timeSim?.simulated_time || '06:30:00').slice(0, 5));

  useEffect(() => {
    setDateVal(timeSim?.simulated_date || getTodayStr());
    if (timeSim?.simulated_time) {
      setTimeVal(String(timeSim.simulated_time).slice(0, 5));
    }
  }, [timeSim?.simulated_date, timeSim?.simulated_time]);

  const applyCustom = (nextDate = dateVal, nextTime = timeVal) => {
    const t = nextTime.length === 5 ? `${nextTime}:00` : nextTime || '06:30:00';
    onSetTimeSim(true, t, nextDate || getTodayStr());
  };

  const stepDay = (delta) => {
    const next = shiftDateStr(dateVal || getTodayStr(), delta);
    setDateVal(next);
    applyCustom(next, timeVal);
  };

  return (
    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
          <Clock className="w-4 h-4 text-amber-500" />
          {title}
        </span>
        <span className={`text-[10px] font-mono px-2.5 py-0.5 rounded-full font-semibold ${
          timeSim?.enabled
            ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
            : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
        }`}>
          {timeSim?.enabled
            ? `จำลอง ${timeSim.simulated_date || 'วันนี้'} ${String(timeSim.simulated_time || '').slice(0, 5)} น.`
            : 'เวลาจริง'}
        </span>
      </div>

      {/* Custom Date & Time Picker */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-1 flex-1 min-w-[175px]">
          <button
            type="button"
            onClick={() => stepDay(-1)}
            title="ย้อนหลัง 1 วัน"
            className="p-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <div className="relative flex-1">
            <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="date"
              value={dateVal}
              onChange={(e) => setDateVal(e.target.value)}
              className="w-full pl-8 pr-2 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-mono"
            />
          </div>
          <button
            type="button"
            onClick={() => stepDay(1)}
            title="ถัดไป 1 วัน"
            className="p-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <input
          type="time"
          value={timeVal}
          onChange={(e) => setTimeVal(e.target.value)}
          className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-mono w-[96px]"
        />

        <button
          type="button"
          onClick={() => applyCustom(dateVal, timeVal)}
          className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition shadow-xs"
        >
          <Check className="w-3.5 h-3.5" />
          ตั้งค่าจำลอง
        </button>
      </div>

      {/* Quick Presets (keep chosen simulated date for morning/evening/late!) */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 text-[11px]">
        <button
          type="button"
          onClick={() => {
            setTimeVal('06:30');
            onSetTimeSim(true, '06:30:00', dateVal || getTodayStr());
          }}
          className="py-1.5 px-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/70 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-semibold cursor-pointer transition"
        >
          เช้า 06:30
        </button>
        <button
          type="button"
          onClick={() => {
            setTimeVal('16:30');
            onSetTimeSim(true, '16:30:00', dateVal || getTodayStr());
          }}
          className="py-1.5 px-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-semibold cursor-pointer transition"
        >
          เย็น 16:30
        </button>
        <button
          type="button"
          onClick={() => {
            setTimeVal('08:30');
            onSetTimeSim(true, '08:30:00', dateVal || getTodayStr());
          }}
          className="py-1.5 px-2 rounded-xl bg-amber-50 dark:bg-amber-950/70 hover:bg-amber-100 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-semibold cursor-pointer transition"
        >
          สาย 08:30
        </button>
        <button
          type="button"
          onClick={() => {
            setDateVal('2026-11-21');
            setTimeVal('06:30');
            onSetTimeSim(true, '06:30:00', '2026-11-21');
          }}
          className="py-1.5 px-2 rounded-xl bg-blue-50 dark:bg-blue-950/70 hover:bg-blue-100 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-semibold cursor-pointer transition"
        >
          วันเสาร์
        </button>
        <button
          type="button"
          onClick={() => {
            setDateVal('2026-11-22');
            setTimeVal('06:30');
            onSetTimeSim(true, '06:30:00', '2026-11-22');
          }}
          className="py-1.5 px-2 rounded-xl bg-rose-50 dark:bg-rose-950/70 hover:bg-rose-100 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-semibold cursor-pointer transition"
        >
          วันอาทิตย์
        </button>
        <button
          type="button"
          onClick={() => {
            setDateVal(getTodayStr());
            onSetTimeSim(false, '', '');
          }}
          className="py-1.5 px-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer transition"
        >
          เวลาจริง
        </button>
      </div>

      {isAdmin && onResetSimDay && (
        <button
          type="button"
          onClick={onResetSimDay}
          className="w-full py-1.5 rounded-xl bg-amber-100/70 dark:bg-amber-950/50 hover:bg-amber-100 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-semibold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          รีเซ็ตประวัติสแกนของวันจำลองนี้
        </button>
      )}
    </div>
  );
}
