import React, { useState, useMemo, useEffect } from 'react';
import {
  CalendarOff, Plus, Trash2, GraduationCap, ArrowRight, Bell, Send, CheckCircle2, Sparkles,
  Clock, ShieldCheck, Maximize2, Volume2, RefreshCw,
} from 'lucide-react';
import { getSupabase, fmtDate, getTodayStr, downloadBlob } from '../lib/supabase';
import { DEFAULT_QR_CONFIG } from '../lib/qrToken';
import CustomSelect from './CustomSelect';

const THAI_HOLIDAY_PRESETS = [
  { md: '01-01', name: 'วันขึ้นปีใหม่' },
  { md: '04-06', name: 'วันจักรี' },
  { md: '04-13', name: 'วันสงกรานต์' },
  { md: '04-14', name: 'วันสงกรานต์' },
  { md: '04-15', name: 'วันสงกรานต์' },
  { md: '05-01', name: 'วันแรงงานแห่งชาติ' },
  { md: '05-04', name: 'วันฉัตรมงคล' },
  { md: '06-03', name: 'วันเฉลิมพระชนมพรรษาพระราชินี' },
  { md: '07-28', name: 'วันเฉลิมพระชนมพรรษา ร.10' },
  { md: '08-12', name: 'วันแม่แห่งชาติ' },
  { md: '10-13', name: 'วันนวมินทรมหาราช' },
  { md: '10-23', name: 'วันปิยมหาราช' },
  { md: '12-05', name: 'วันพ่อแห่งชาติ' },
  { md: '12-10', name: 'วันรัฐธรรมนูญ' },
  { md: '12-31', name: 'วันสิ้นปี' },
];

function suggestNextGrade(cls) {
  const s = String(cls || '').trim();
  if (!s) return '';
  // ปวช.1/1 -> ปวช.2/1, ปวช.2 -> ปวช.3, ปวช.3 -> จบการศึกษา
  const mVoc = s.match(/^(ปวช\.?\s*)(\d)(.*)$/);
  if (mVoc) {
    const n = Number(mVoc[2]);
    return n >= 3 ? '__GRADUATE__' : `${mVoc[1]}${n + 1}${mVoc[3]}`;
  }
  // ปวส.1/1 -> ปวส.2/1, ปวส.2 -> จบการศึกษา
  const mHvoc = s.match(/^(ปวส\.?\s*)(\d)(.*)$/);
  if (mHvoc) {
    const n = Number(mHvoc[2]);
    return n >= 2 ? '__GRADUATE__' : `${mHvoc[1]}${n + 1}${mHvoc[3]}`;
  }
  // ม.1 -> ม.2 ... ม.3/ม.6 -> จบการศึกษา, ป.1..6
  const mSch = s.match(/^(ม\.|ป\.)\s*(\d)(.*)$/);
  if (mSch) {
    const n = Number(mSch[2]);
    const max = mSch[1] === 'ป.' ? 6 : 6;
    return n >= max ? '__GRADUATE__' : `${mSch[1]}${n + 1}${mSch[3]}`;
  }
  return s;
}

export default function SchoolToolsPanel({
  students = [],
  holidays = [],
  onHolidaysChange,
  notifyConfig,
  onNotifyConfigChange,
  scanSchedule,
  onScanScheduleChange,
  qrConfig,
  onQrConfigChange,
  kioskOptions = { fullscreenBtn: false, voiceAnnounce: false },
  onKioskOptionsChange,
  manualCheckinEnabled,
  onToggleManualCheckin,
  onReloadStudents,
  showToast,
  showConfirm,
}) {
  // 0. Configurable Scan Schedule State
  const [sched, setSched] = useState({ in_start: '05:00', in_end: '07:50', out_start: '12:00', out_end: '19:00' });
  const [savingSched, setSavingSched] = useState(false);

  useEffect(() => {
    if (scanSchedule) setSched((prev) => ({ ...prev, ...scanSchedule }));
  }, [scanSchedule]);

  // 0B. Dynamic QR Config State
  const [qrCfg, setQrCfg] = useState(DEFAULT_QR_CONFIG);
  const [savingQr, setSavingQr] = useState(false);

  useEffect(() => {
    if (qrConfig) setQrCfg((prev) => ({ ...prev, ...qrConfig }));
  }, [qrConfig]);

  // 1. Custom Holidays State
  const [newHolDate, setNewHolDate] = useState(getTodayStr());
  const [newHolName, setNewHolName] = useState('');
  const [savingHol, setSavingHol] = useState(false);

  // 2. Grade Promotion State
  const uniqueClasses = useMemo(
    () => [...new Set(students.map((s) => s.class_level).filter(Boolean))].sort(),
    [students]
  );
  const [fromYear, setFromYear] = useState('2569');
  const [toYear, setToYear] = useState('2570');
  const [gradeMap, setGradeMap] = useState({});
  const [promoting, setPromoting] = useState(false);

  useEffect(() => {
    const nextMap = {};
    uniqueClasses.forEach((c) => {
      nextMap[c] = gradeMap[c] ?? suggestNextGrade(c);
    });
    setGradeMap(nextMap);
  }, [uniqueClasses.join('|')]);

  // 3. Optional Notification Config State
  const [notify, setNotify] = useState({
    enabled: false,
    channel: 'telegram', // telegram | webhook
    bot_token: '',
    chat_id: '',
    webhook_url: '',
  });
  const [savingNotify, setSavingNotify] = useState(false);

  useEffect(() => {
    if (notifyConfig) setNotify((prev) => ({ ...prev, ...notifyConfig }));
  }, [notifyConfig]);

  // Save Configurable Scan Time Windows
  const handleSaveSchedule = async () => {
    if (!sched.in_start || !sched.in_end || !sched.out_start || !sched.out_end) {
      return showToast('กรุณาระบุช่วงเวลาให้ครบทั้ง 4 ช่อง', 'warning');
    }
    if (sched.in_start >= sched.in_end) {
      return showToast('เวลาเริ่มเช็คเข้า ต้องน้อยกว่าเวลาสิ้นสุดเช็คเข้า', 'warning');
    }
    if (sched.out_start >= sched.out_end) {
      return showToast('เวลาเริ่มเช็คออก ต้องน้อยกว่าเวลาสิ้นสุดเช็คออก', 'warning');
    }
    if (sched.in_end >= sched.out_start) {
      return showToast('ช่วงเวลาเช็คเข้าและเช็คออกต้องไม่ซ้อนทับกัน', 'warning');
    }
    setSavingSched(true);
    try {
      const sb = getSupabase();
      const { error } = await sb
        .from('system_settings')
        .upsert({ key: 'scan_schedule', value: sched }, { onConflict: 'key' });
      if (error) throw error;
      onScanScheduleChange?.(sched);
      showToast(`บันทึกช่วงเวลาแล้ว (เข้า ${sched.in_start}-${sched.in_end} น. | ออก ${sched.out_start}-${sched.out_end} น.)`, 'success');
    } catch (err) {
      showToast('บันทึกช่วงเวลาไม่สำเร็จ: ' + err.message, 'error');
    } finally {
      setSavingSched(false);
    }
  };

  // Save Dynamic QR Anti-Screenshot Config
  const handleSaveQrConfig = async (overrideCfg) => {
    const next = overrideCfg || qrCfg;
    // Apply immediately in-app so live camera enforces the rule right away
    onQrConfigChange?.(next);
    setSavingQr(true);
    try {
      const sb = getSupabase();
      const { error } = await sb
        .from('system_settings')
        .upsert({ key: 'qr_config', value: next }, { onConflict: 'key' });
      if (error) throw error;
      showToast(
        next.mode === 'dynamic'
          ? next.allow_static_cards
            ? `เปิด Dynamic QR (${next.ttl_sec} วิ) + อนุญาตบัตรพิมพ์ A4`
            : `เปิด Dynamic QR เข้มงวด (${next.ttl_sec} วิ) — บล็อก QR คงที่และภาพแคปทั้งหมด`
          : 'เปลี่ยนเป็นโหมด QR คงที่แล้ว',
        'success'
      );
    } catch (err) {
      showToast('บันทึกการตั้งค่า QR ลงฐานข้อมูลไม่สำเร็จ (มีผลเฉพาะหน้าจอนี้ชั่วคราว): ' + err.message, 'warning');
    } finally {
      setSavingQr(false);
    }
  };

  const handleTestVoice = () => {
    if (!('speechSynthesis' in window)) {
      return showToast('เบราว์เซอร์นี้ไม่รองรับเสียงพูดอัตโนมัติ', 'warning');
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance('เช็คชื่อเข้าสำเร็จ โกโก้ โรตี');
    u.lang = 'th-TH';
    u.rate = 1.05;
    window.speechSynthesis.speak(u);
  };

  // Save Holidays to system_settings
  const saveHolidaysList = async (nextList) => {
    setSavingHol(true);
    try {
      const sorted = [...nextList].sort((a, b) => a.date.localeCompare(b.date));
      const sb = getSupabase();
      const { error } = await sb
        .from('system_settings')
        .upsert({ key: 'custom_holidays', value: sorted }, { onConflict: 'key' });
      if (error) throw error;
      onHolidaysChange(sorted);
      showToast('บันทึกปฏิทินวันหยุดนักขัตฤกษ์แล้ว', 'success');
    } catch (err) {
      showToast('บันทึกวันหยุดไม่สำเร็จ: ' + err.message, 'error');
    } finally {
      setSavingHol(false);
    }
  };

  const handleAddHoliday = () => {
    if (!newHolDate || !newHolName.trim()) return showToast('กรุณาระบุวันที่และชื่อวันหยุด', 'warning');
    const filtered = holidays.filter((h) => h.date !== newHolDate);
    saveHolidaysList([...filtered, { date: newHolDate, name: newHolName.trim() }]);
    setNewHolName('');
  };

  const handleAddThaiPresets = () => {
    const year = new Date().getFullYear();
    const existingDates = new Set(holidays.map((h) => h.date));
    const added = THAI_HOLIDAY_PRESETS.map((p) => ({ date: `${year}-${p.md}`, name: p.name })).filter(
      (h) => !existingDates.has(h.date)
    );
    if (!added.length) return showToast(`มีวันหยุดราชการประจำปี ${year + 543} ครบแล้ว`, 'info');
    saveHolidaysList([...holidays, ...added]);
  };

  // Promote Grades (with automatic safety backup download first!)
  const handlePromoteGrades = async () => {
    const targets = students.filter((s) => !fromYear || String(s.academic_year || '2569') === String(fromYear));
    if (!targets.length) return showToast(`ไม่พบนักเรียนในปีการศึกษา ${fromYear}`, 'warning');

    const gradCount = targets.filter((s) => gradeMap[s.class_level] === '__GRADUATE__').length;
    const moveCount = targets.length - gradCount;

    const ok = await showConfirm({
      title: 'ยืนยันเลื่อนชั้นเรียนปลายปีการศึกษา',
      message: `ระบบจะสำรองไฟล์ข้อมูลทั้งหมดลงเครื่องก่อนอัตโนมัติ\n• เลื่อนชั้น ${moveCount} คน ➔ ปีการศึกษา ${toYear}\n• ทำเครื่องหมายจบการศึกษา ("จบปี ${fromYear}") จำนวน ${gradCount} คน (เก็บประวัติไว้ไม่ลบทิ้ง)\n\nยืนยันดำเนินการหรือไม่?`,
      confirmText: 'สำรองและเลื่อนชั้นเลย',
      confirmType: 'warning',
    });
    if (!ok) return;

    setPromoting(true);
    try {
      // Auto safety backup first
      downloadBlob(
        JSON.stringify({ backup_date: getTodayStr(), reason: 'before_grade_promotion', students }, null, 2),
        `AUTO_BACKUP_BEFORE_PROMOTE_${fromYear}_to_${toYear}.json`,
        'application/json;charset=utf-8'
      );

      const sb = getSupabase();
      const updates = targets.map((s) => {
        const mapped = gradeMap[s.class_level] ?? s.class_level;
        const isGrad = mapped === '__GRADUATE__';
        return {
          ...s,
          class_level: isGrad ? `จบปี ${fromYear} (${s.class_level || '-'})` : mapped,
          academic_year: isGrad ? String(fromYear) : String(toYear),
        };
      });

      for (let i = 0; i < updates.length; i += 100) {
        const { error } = await sb.from('students').upsert(updates.slice(i, i + 100), { onConflict: 'student_code' });
        if (error) throw error;
      }

      showToast(`เลื่อนชั้นเรียนสำเร็จ! เลื่อนชั้น ${moveCount} คน, จบการศึกษา ${gradCount} คน`, 'success', 5000);
      onReloadStudents();
    } catch (err) {
      showToast('เลื่อนชั้นไม่สำเร็จ: ' + err.message, 'error');
    } finally {
      setPromoting(false);
    }
  };

  // Save Optional Notification Config
  const handleSaveNotify = async () => {
    setSavingNotify(true);
    try {
      const sb = getSupabase();
      const { error } = await sb
        .from('system_settings')
        .upsert({ key: 'notify_config', value: notify }, { onConflict: 'key' });
      if (error) throw error;
      onNotifyConfigChange(notify);
      showToast(notify.enabled ? 'เปิดใช้งานระบบแจ้งเตือนเสริมแล้ว' : 'บันทึกและปิดระบบแจ้งเตือนเสริมแล้ว', 'success');
    } catch (err) {
      showToast('บันทึกการตั้งค่าแจ้งเตือนไม่สำเร็จ: ' + err.message, 'error');
    } finally {
      setSavingNotify(false);
    }
  };

  const handleTestNotify = async () => {
    const sampleText = `🔔 [ทดสอบระบบเช็คชื่อ NFC]\nนักเรียน: ตัวอย่าง ทดสอบระบบ\nสถานะ: เช็คชื่อเข้าสำเร็จ (${new Date().toLocaleTimeString('th-TH')} น.)`;
    try {
      if (notify.channel === 'telegram') {
        if (!notify.bot_token || !notify.chat_id) return showToast('กรุณากรอก Bot Token และ Chat ID ก่อนทดสอบ', 'warning');
        const res = await fetch(`https://api.telegram.org/bot${notify.bot_token.trim()}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: notify.chat_id.trim(), text: sampleText }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } else {
        if (!notify.webhook_url) return showToast('กรุณากรอก Webhook URL ก่อนทดสอบ', 'warning');
        const res = await fetch(notify.webhook_url.trim(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: sampleText, event: 'test' }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      }
      showToast('ส่งข้อความทดสอบแจ้งเตือนสำเร็จ!', 'success');
    } catch (err) {
      showToast('ส่งข้อความทดสอบไม่สำเร็จ: ' + err.message, 'error');
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {/* 0A. Configurable Check-in / Check-out Time Windows */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-teal-600" />
              ช่วงเวลาเปิดสแกนเข้า-ออก (ตั้งค่าได้ไม่ต้องแก้ SQL)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              มีผลทันทีกับทั้งบัตร NFC และ QR Code (เมื่อรัน schema.sql ล่าสุดแล้ว) — สะดวกช่วงสอบหรือวันกิจกรรม
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSched({ in_start: '05:00', in_end: '07:50', out_start: '12:00', out_end: '19:00' })}
            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold cursor-pointer"
          >
            ค่าเริ่มต้น (05:00-07:50 / 12:00-19:00)
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block font-semibold text-emerald-700 dark:text-emerald-400 mb-1">เริ่มเช็คเข้า (เช้า)</label>
            <input
              type="time"
              value={sched.in_start}
              onChange={(e) => setSched((s) => ({ ...s, in_start: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono font-bold"
            />
          </div>
          <div>
            <label className="block font-semibold text-emerald-700 dark:text-emerald-400 mb-1">สิ้นสุดเช็คเข้า (หลังนี้ถือว่าสาย/ปิด)</label>
            <input
              type="time"
              value={sched.in_end}
              onChange={(e) => setSched((s) => ({ ...s, in_end: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono font-bold"
            />
          </div>
          <div>
            <label className="block font-semibold text-indigo-700 dark:text-indigo-400 mb-1">เริ่มเช็คออก (บ่าย/เย็น)</label>
            <input
              type="time"
              value={sched.out_start}
              onChange={(e) => setSched((s) => ({ ...s, out_start: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono font-bold"
            />
          </div>
          <div>
            <label className="block font-semibold text-indigo-700 dark:text-indigo-400 mb-1">สิ้นสุดเช็คออก</label>
            <input
              type="time"
              value={sched.out_end}
              onChange={(e) => setSched((s) => ({ ...s, out_end: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono font-bold"
            />
          </div>
        </div>

        <button
          type="button"
          disabled={savingSched}
          onClick={handleSaveSchedule}
          className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <CheckCircle2 className="w-4 h-4" /> บันทึกช่วงเวลาเช็คชื่อ
        </button>
      </div>

      {/* 0B. Dynamic Anti-Screenshot QR Settings */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-indigo-600" />
              ความปลอดภัย QR Code (กันแคปหน้าจอส่งเพื่อนสแกนแทน)
              <span className={`text-[10px] px-2.5 py-0.5 rounded-full font-bold ${
                qrCfg.mode === 'dynamic'
                  ? 'bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}>
                {qrCfg.mode === 'dynamic' ? `🔒 เปิดอยู่ (เปลี่ยนทุก ${qrCfg.ttl_sec || 60} วิ)` : '🔓 ปิดอยู่ (QR คงที่)'}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {qrCfg.mode === 'dynamic'
                ? 'เปิดกันแคปหน้าจออยู่: QR บนเว็บนักเรียนจะเปลี่ยนรหัสทุก ' + (qrCfg.ttl_sec || 60) + ' วิ, ซ่อนปุ่มดาวน์โหลดรูป, และปฏิเสธภาพแคปเก่า/QR หมดอายุทันที'
                : 'ปิดกันแคปหน้าจออยู่: ใช้ QR คงที่ (NFC_QR) นักเรียนบันทึกรูปเก็บไว้ได้ และสแกนบัตรพิมพ์ A4 ได้ทุกใบ'}
            </p>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer px-3.5 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 font-bold text-indigo-700 dark:text-indigo-300">
            <input
              type="checkbox"
              disabled={savingQr}
              checked={qrCfg.mode === 'dynamic'}
              onChange={(e) => {
                const next = {
                  ...qrCfg,
                  mode: e.target.checked ? 'dynamic' : 'static',
                  allow_static_cards: e.target.checked ? false : true,
                };
                setQrCfg(next);
                handleSaveQrConfig(next);
              }}
              className="accent-indigo-600 w-4 h-4"
            />
            <span>เปิดโหมดกันแคปหน้าจอ</span>
          </label>
        </div>

        {/* Clear Visual Comparison Banner */}
        <div className={`p-3 rounded-2xl border text-[11px] leading-relaxed ${
          qrCfg.mode === 'dynamic'
            ? 'bg-indigo-50/70 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-200'
            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
        }`}>
          {qrCfg.mode === 'dynamic' ? (
            <>
              <b>สถานะปัจจุบัน (เปิดความปลอดภัยสูง):</b> หน้าจอมือถือนักเรียนจะแสดง <b>Dynamic QR + แถบนับถอยหลัง {qrCfg.ttl_sec || 60} วิ</b> ไม่มีปุ่มเซฟรูป — ถ้ามีคนแคปส่งเพื่อนเกินเวลาหรือเอา QR คงที่เดิมมาสแกนจะถูกปฏิเสธทันที
              {qrCfg.allow_static_cards ? ' (ยกเว้นบัตรพิมพ์ A4 ที่ติ๊กอนุญาตไว้ด้านล่าง)' : ' (บล็อกทั้งภาพแคปเก่าและ QR คงที่ทั้งหมด)'}
            </>
          ) : (
            <>
              <b>สถานะปัจจุบัน (ปิดโหมดกันแคป / โหมดสะดวก):</b> หน้าจอนักเรียนแสดง <b>QR คงที่ (NFC_QR)</b> พร้อมปุ่มบันทึกรูปลงเครื่อง และรับสแกนทั้งบัตรพิมพ์ A4 และภาพ QR ที่บันทึกไว้ได้ไม่หมดอายุ
            </>
          )}
        </div>

        {qrCfg.mode === 'dynamic' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-500 mb-1">รอบเปลี่ยนรหัส QR (วินาที)</label>
                <CustomSelect
                  value={String(qrCfg.ttl_sec || 60)}
                  onChange={(val) => {
                    const next = { ...qrCfg, ttl_sec: Number(val) };
                    setQrCfg(next);
                    handleSaveQrConfig(next);
                  }}
                  options={[
                    { value: '30', label: 'ทุก 30 วินาที (เข้มงวด)' },
                    { value: '60', label: 'ทุก 60 วินาที (แนะนำ)' },
                    { value: '120', label: 'ทุก 120 วินาที (ผ่อนปรน)' },
                  ]}
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-500 mb-1">รหัสลับลายเซ็น QR (Secret)</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={qrCfg.secret || ''}
                    onChange={(e) => setQrCfg((c) => ({ ...c, secret: e.target.value }))}
                    className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono"
                  />
                  <button
                    type="button"
                    title="สุ่มรหัสลับใหม่และบันทึกทันที"
                    onClick={() => {
                      const next = { ...qrCfg, secret: 'NFC-' + Math.random().toString(36).slice(2, 8).toUpperCase() };
                      setQrCfg(next);
                      handleSaveQrConfig(next);
                    }}
                    className="px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 cursor-pointer px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 font-semibold">
                <input
                  type="checkbox"
                  disabled={savingQr}
                  checked={Boolean(qrCfg.allow_static_cards)}
                  onChange={(e) => {
                    const next = { ...qrCfg, allow_static_cards: e.target.checked };
                    setQrCfg(next);
                    handleSaveQrConfig(next);
                  }}
                  className="accent-indigo-600 w-4 h-4"
                />
                <span>อนุญาตให้สแกนบัตรพิมพ์กระดาษ A4 (QR คงที่) ควบคู่ด้วย</span>
              </label>

              <button
                type="button"
                disabled={savingQr}
                onClick={() => handleSaveQrConfig()}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" /> บันทึกรหัสลับ
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 1. Custom Public Holidays */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2">
              <CalendarOff className="w-4 h-4 text-rose-500" />
              1. วันหยุดนักขัตฤกษ์ & วันปิดสถานศึกษา ({holidays.length} วัน)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              หักวันหยุดเหล่านี้ออกจากรายงานผ่าน/ไม่ผ่านอัตโนมัติ (ไม่นับเป็นวันขาด) และแจ้งเตือนเมื่อสแกนในวันหยุด
            </p>
          </div>
          <button
            type="button"
            disabled={savingHol}
            onClick={handleAddThaiPresets}
            className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" /> เพิ่มวันหยุดราชการไทยอัตโนมัติ
          </button>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="date"
            value={newHolDate}
            onChange={(e) => setNewHolDate(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono"
          />
          <input
            type="text"
            value={newHolName}
            onChange={(e) => setNewHolName(e.target.value)}
            placeholder="ชื่อวันหยุด เช่น วันสถาปนาวิทยาลัย / ปิดภาคเรียน"
            className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <button
            type="button"
            disabled={savingHol}
            onClick={handleAddHoliday}
            className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer flex-none"
          >
            <Plus className="w-4 h-4" /> เพิ่มวันหยุด
          </button>
        </div>

        {holidays.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto custom-scroll">
            {holidays.map((h) => (
              <div key={h.date} className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 dark:text-white truncate">{h.name}</div>
                  <div className="text-[10px] font-mono text-rose-600 dark:text-rose-400">{fmtDate(h.date)} ({h.date})</div>
                </div>
                <button
                  type="button"
                  onClick={() => saveHolidaysList(holidays.filter((x) => x.date !== h.date))}
                  className="p-1.5 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-950 text-rose-500 cursor-pointer flex-none"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Year-End Grade Promotion */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="pb-3 border-b border-slate-100 dark:border-slate-800">
          <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-indigo-600" />
            2. เลื่อนชั้นเรียนอัตโนมัติปลายปีการศึกษา (Promote Grade)
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            เลื่อนชั้นเรียนทั้งโรงเรียนในคลิกเดียว (เช่น ปวช.1 ➔ ปวช.2 ➔ ปวช.3 ➔ จบการศึกษา) พร้อมดาวน์โหลดไฟล์สำรองก่อนทำทุกครั้ง
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block font-semibold text-slate-500 mb-1">จากปีการศึกษา</label>
            <input type="text" value={fromYear} onChange={(e) => setFromYear(e.target.value)} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono font-bold" />
          </div>
          <div>
            <label className="block font-semibold text-slate-500 mb-1">เลื่อนเป็นปีการศึกษา</label>
            <input type="text" value={toYear} onChange={(e) => setToYear(e.target.value)} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono font-bold" />
          </div>
        </div>

        {uniqueClasses.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {uniqueClasses.map((cls) => {
              const cnt = students.filter((s) => s.class_level === cls && (!fromYear || String(s.academic_year || '2569') === String(fromYear))).length;
              return (
                <div key={cls} className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-slate-900 dark:text-white">{cls}</span>
                    <span className="px-2 py-0.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-[10px] font-semibold">{cnt} คน</span>
                  </div>
                  <ArrowRight className="w-4 h-4 text-slate-400 flex-none" />
                  <input
                    type="text"
                    value={gradeMap[cls] === '__GRADUATE__' ? '__GRADUATE__' : gradeMap[cls] || ''}
                    onChange={(e) => setGradeMap((m) => ({ ...m, [cls]: e.target.value }))}
                    className="w-36 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-semibold text-xs text-indigo-700 dark:text-indigo-300"
                    title="ใส่ __GRADUATE__ สำหรับชั้นปีสุดท้าย"
                  />
                </div>
              );
            })}
          </div>
        )}

        <button
          type="button"
          disabled={promoting}
          onClick={handlePromoteGrades}
          className="px-5 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold shadow-xs transition flex items-center gap-2 cursor-pointer"
        >
          <GraduationCap className="w-4 h-4" />
          {promoting ? 'กำลังเลื่อนชั้นเรียน...' : `สำรองข้อมูลและเลื่อนชั้นปี ${fromYear} ➔ ${toYear}`}
        </button>
      </div>

      {/* 3. Optional Parent/Teacher Alert Add-on (OFF by default) */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-500" />
              3. ออปชั่นเสริม: แจ้งเตือนสแกนเข้า-ออกอัตโนมัติ
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${notify.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>
                {notify.enabled ? 'เปิดใช้งานอยู่' : 'ปิดอยู่ (Optional)'}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              ส่งข้อความแจ้งเตือนทันทีเมื่อนักเรียนแตะบัตรเข้า-ออก ผ่าน Telegram Bot หรือ LINE OA / Discord Webhook (ไม่เปิดก็ไม่กระทบระบบหลัก)
            </p>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold">
            <input
              type="checkbox"
              checked={Boolean(notify.enabled)}
              onChange={(e) => setNotify((n) => ({ ...n, enabled: e.target.checked }))}
              className="accent-teal-600 w-4 h-4"
            />
            <span>เปิดใช้งานแจ้งเตือน</span>
          </label>
        </div>

        <div className={`space-y-3 transition-opacity ${notify.enabled ? 'opacity-100' : 'opacity-60'}`}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-500 mb-1">ช่องทางแจ้งเตือน</label>
              <CustomSelect
                value={notify.channel}
                onChange={(val) => setNotify((n) => ({ ...n, channel: val }))}
                options={[
                  { value: 'telegram', label: 'Telegram Bot (ฟรี 100%)', sub: 'ส่งตรงเข้ากลุ่ม/แชททันที' },
                  { value: 'webhook', label: 'LINE OA / Custom Webhook', sub: 'ส่ง JSON ไปยัง Webhook URL' },
                ]}
              />
            </div>

            {notify.channel === 'telegram' ? (
              <>
                <div>
                  <label className="block font-semibold text-slate-500 mb-1">Telegram Bot Token</label>
                  <input
                    type="password"
                    value={notify.bot_token || ''}
                    onChange={(e) => setNotify((n) => ({ ...n, bot_token: e.target.value }))}
                    placeholder="123456:ABC-DEF..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-500 mb-1">Chat ID / Group ID</label>
                  <input
                    type="text"
                    value={notify.chat_id || ''}
                    onChange={(e) => setNotify((n) => ({ ...n, chat_id: e.target.value }))}
                    placeholder="-100123456789"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono"
                  />
                </div>
              </>
            ) : (
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-500 mb-1">Webhook URL (LINE OA Proxy / n8n / Make / Discord)</label>
                <input
                  type="url"
                  value={notify.webhook_url || ''}
                  onChange={(e) => setNotify((n) => ({ ...n, webhook_url: e.target.value }))}
                  placeholder="https://your-webhook-endpoint.example.com/notify"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={savingNotify}
              onClick={handleSaveNotify}
              className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" /> บันทึกการตั้งค่าแจ้งเตือน
            </button>
            <button
              type="button"
              onClick={handleTestNotify}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5 text-teal-600" /> ทดสอบส่งข้อความ
            </button>
          </div>
        </div>
      </div>

      {/* 4. Optional Manual Check-in Add-on (OFF by default) */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-teal-600" />
            4. ออปชั่นเสริม: เช็คชื่อเข้า-ออกแทนในปฏิทินรายวัน (กรณีลืมบัตร)
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${manualCheckinEnabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>
              {manualCheckinEnabled ? 'เปิดใช้งานอยู่' : 'ปิดอยู่ (Optional)'}
            </span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            เมื่อเปิดใช้งาน จะมีปุ่มกด "เช็คเข้า / เช็คออก" เพิ่มในหน้าต่างรายชื่อประจำวันของปฏิทินสถิติ Admin
          </p>
        </div>
        <label className="inline-flex items-center gap-2 cursor-pointer px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold">
          <input
            type="checkbox"
            checked={Boolean(manualCheckinEnabled)}
            onChange={(e) => onToggleManualCheckin(e.target.checked)}
            className="accent-teal-600 w-4 h-4"
          />
          <span>เปิดปุ่มเช็คชื่อแทน</span>
        </label>
      </div>
      {/* 5. Optional Kiosk Fullscreen & Thai Voice Announcement (OFF by default) */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 space-y-3">
        <div>
          <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2">
            <Maximize2 className="w-4 h-4 text-teal-600" />
            5. ออปชั่นเสริม: โหมดตั้งโต๊ะเต็มจอ (Kiosk) & เสียงพูดชื่อนักเรียน
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
              kioskOptions.fullscreenBtn || kioskOptions.voiceAnnounce
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
            }`}>
              {kioskOptions.fullscreenBtn || kioskOptions.voiceAnnounce ? 'เปิดใช้งานอยู่' : 'ปิดอยู่ (Optional)'}
            </span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            ปรับแต่งสำหรับวางคอมพิวเตอร์/แท็บเล็ตหน้าประตูโรงเรียน (ตั้งค่าเฉพาะเครื่องนี้)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 cursor-pointer px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold">
            <input
              type="checkbox"
              checked={Boolean(kioskOptions.fullscreenBtn)}
              onChange={(e) => onKioskOptionsChange?.({ ...kioskOptions, fullscreenBtn: e.target.checked })}
              className="accent-teal-600 w-4 h-4"
            />
            <Maximize2 className="w-3.5 h-3.5 text-teal-600" />
            <span>แสดงปุ่มโหมดเต็มจอ (ซ่อนแถบเมนู)</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold">
            <input
              type="checkbox"
              checked={Boolean(kioskOptions.voiceAnnounce)}
              onChange={(e) => onKioskOptionsChange?.({ ...kioskOptions, voiceAnnounce: e.target.checked })}
              className="accent-teal-600 w-4 h-4"
            />
            <Volume2 className="w-3.5 h-3.5 text-indigo-600" />
            <span>อ่านออกเสียงชื่อนักเรียนภาษาไทยหลังสแกน</span>
          </label>
          <button
            type="button"
            onClick={handleTestVoice}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Volume2 className="w-3.5 h-3.5 text-indigo-600" /> ทดสอบเสียงพูด
          </button>
        </div>
      </div>
    </div>
  );
}
