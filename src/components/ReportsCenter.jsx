import React, { useState, useEffect, useMemo } from 'react';
import {
  FileSpreadsheet, FileDown, Grid3X3, Printer, CheckCircle2, AlertTriangle, XCircle,
  Search, RefreshCw, SlidersHorizontal, Calendar, Users,
} from 'lucide-react';
import {
  fetchAllRows, fmtTime, parseMinutes, calcDuration, fmtDate, getTodayStr, downloadBlob, csvCell,
} from '../lib/supabase';
import CustomSelect from './CustomSelect';

function listWeekdaysBetween(startStr, endStr) {
  if (!startStr || !endStr || startStr > endStr) return [];
  const days = [];
  const [sy, sm, sd] = startStr.split('-').map(Number);
  const [ey, em, ed] = endStr.split('-').map(Number);
  const cur = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  let guard = 0;
  while (cur <= end && guard < 400) {
    const dow = cur.getDay();
    if (dow !== 0 && dow !== 6) {
      days.push(
        `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`
      );
    }
    cur.setDate(cur.getDate() + 1);
    guard++;
  }
  return days;
}

export default function ReportsCenter({ students = [], holidays = [], showToast }) {
  const today = getTodayStr();
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [toDate, setToDate] = useState(today);
  const [filterYear, setFilterYear] = useState('');
  const [filterClass, setFilterClass] = useState('');
  const [filterDept, setFilterDept] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // all | pass | risk | fail

  // Configurable Pass/Fail Rules
  const [useCustomTotalDays, setUseCustomTotalDays] = useState(false);
  const [customTotalDays, setCustomTotalDays] = useState(100);
  const [ruleMode, setRuleMode] = useState('percent'); // percent | min_days | max_absent
  const [minPercent, setMinPercent] = useState(80);
  const [minDays, setMinDays] = useState(60);
  const [maxAbsent, setMaxAbsent] = useState(15);
  const [requireFullDay, setRequireFullDay] = useState(false); // true = must have both time_in & time_out

  const [attendance, setAttendance] = useState([]);
  const [loading, setLoading] = useState(false);

  const loadRangeAttendance = async () => {
    if (!fromDate || !toDate) return;
    setLoading(true);
    try {
      const rows = await fetchAllRows(
        'attendance',
        'id, student_id, work_date, time_in, time_out',
        'work_date',
        true,
        (q) => q.gte('work_date', fromDate).lte('work_date', toDate)
      );
      setAttendance(rows);
    } catch (err) {
      showToast('โหลดข้อมูลรายงานไม่สำเร็จ: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRangeAttendance();
  }, [fromDate, toDate]);

  const applyDatePreset = (preset) => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const fmt = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

    if (preset === 'this_month') {
      setFromDate(fmt(new Date(y, m, 1)));
      setToDate(today);
    } else if (preset === 'last_month') {
      setFromDate(fmt(new Date(y, m - 1, 1)));
      setToDate(fmt(new Date(y, m, 0)));
    } else if (preset === 'term_90') {
      const d = new Date(now);
      d.setDate(d.getDate() - 90);
      setFromDate(fmt(d));
      setToDate(today);
    } else if (preset === 'this_year') {
      setFromDate(`${y}-01-01`);
      setToDate(today);
    }
  };

  const years = useMemo(() => [...new Set(students.map((s) => s.academic_year).filter(Boolean))].sort().reverse(), [students]);
  const classes = useMemo(() => [...new Set(students.map((s) => s.class_level).filter(Boolean))].sort(), [students]);
  const depts = useMemo(() => [...new Set(students.map((s) => s.department).filter(Boolean))].sort(), [students]);

  const holidayMap = useMemo(
    () => Object.fromEntries(holidays.map((h) => [h.date, h.name])),
    [holidays]
  );
  const allWeekdaysInRange = useMemo(() => listWeekdaysBetween(fromDate, toDate), [fromDate, toDate]);
  const weekdaysInRange = useMemo(
    () => allWeekdaysInRange.filter((d) => !holidayMap[d]),
    [allWeekdaysInRange, holidayMap]
  );
  const skippedHolidayCount = allWeekdaysInRange.length - weekdaysInRange.length;
  const totalSchoolDays = Math.max(1, useCustomTotalDays ? Number(customTotalDays) || 1 : weekdaysInRange.length || 1);

  // Per-student evaluation metrics
  const evaluatedRows = useMemo(() => {
    const attByStudent = {};
    attendance.forEach((a) => {
      if (!attByStudent[a.student_id]) attByStudent[a.student_id] = [];
      attByStudent[a.student_id].push(a);
    });

    const q = searchQ.trim().toLowerCase();

    return students
      .filter((s) => {
        if (filterYear && String(s.academic_year) !== String(filterYear)) return false;
        if (filterClass && s.class_level !== filterClass) return false;
        if (filterDept && s.department !== filterDept) return false;
        if (q && ![s.student_code, s.full_name, s.class_level, s.department].some((v) => String(v || '').toLowerCase().includes(q))) {
          return false;
        }
        return true;
      })
      .map((s) => {
        const recs = attByStudent[s.id] || [];
        const fullDays = recs.filter((r) => r.time_in && r.time_out).length;
        const inOnlyDays = recs.filter((r) => r.time_in && !r.time_out).length;
        const presentDays = requireFullDay ? fullDays : fullDays + inOnlyDays;
        const absentDays = Math.max(0, totalSchoolDays - presentDays);
        const percent = Math.min(100, Math.round((presentDays / totalSchoolDays) * 1000) / 10);

        const inMins = recs.map((r) => parseMinutes(r.time_in)).filter((m) => m !== null);
        const avgIn = inMins.length
          ? (() => {
              const avg = Math.round(inMins.reduce((a, b) => a + b, 0) / inMins.length);
              return `${String(Math.floor(avg / 60)).padStart(2, '0')}:${String(avg % 60).padStart(2, '0')}`;
            })()
          : '-';

        let status = 'pass';
        let note = '';
        if (ruleMode === 'percent') {
          const threshold = Number(minPercent) || 80;
          if (percent < threshold) {
            status = 'fail';
            const needed = Math.ceil((threshold / 100) * totalSchoolDays) - presentDays;
            note = `ขาดอีก ${Math.max(1, needed)} วันจึงจะผ่าน`;
          } else if (percent < threshold + 5) {
            status = 'risk';
            note = 'ใกล้เกณฑ์ขั้นต่ำ';
          } else {
            note = 'ผ่านเกณฑ์';
          }
        } else if (ruleMode === 'min_days') {
          const target = Number(minDays) || 1;
          if (presentDays < target) {
            status = 'fail';
            note = `ขาดอีก ${target - presentDays} วัน`;
          } else if (presentDays <= target + 2) {
            status = 'risk';
            note = 'ผ่านหวุดหวิด';
          } else {
            note = 'ผ่านเกณฑ์';
          }
        } else {
          const limit = Number(maxAbsent) || 0;
          if (absentDays > limit) {
            status = 'fail';
            note = `ขาดเกิน ${absentDays - limit} วัน`;
          } else if (absentDays >= Math.max(0, limit - 2)) {
            status = 'risk';
            note = `เหลือโควต้าขาด ${limit - absentDays} วัน`;
          } else {
            note = `ขาดได้อีก ${limit - absentDays} วัน`;
          }
        }

        const dateMap = {};
        recs.forEach((r) => { dateMap[r.work_date] = r; });

        return {
          student: s,
          recs,
          dateMap,
          fullDays,
          inOnlyDays,
          presentDays,
          absentDays,
          percent,
          avgIn,
          status,
          note,
        };
      });
  }, [
    students, attendance, filterYear, filterClass, filterDept, searchQ,
    totalSchoolDays, ruleMode, minPercent, minDays, maxAbsent, requireFullDay,
  ]);

  const visibleRows = useMemo(
    () => (statusFilter === 'all' ? evaluatedRows : evaluatedRows.filter((r) => r.status === statusFilter)),
    [evaluatedRows, statusFilter]
  );

  // Group rows cleanly by Department -> Class Level with natural Thai sorting
  const groupedSections = useMemo(() => {
    const map = new Map();
    visibleRows.forEach((r) => {
      const dept = (r.student.department || 'ไม่ระบุแผนกวิชา').trim();
      const cls = (r.student.class_level || 'ไม่ระบุระดับชั้น').trim();
      const key = `${dept}|||${cls}`;
      if (!map.has(key)) map.set(key, { key, dept, cls, rows: [] });
      map.get(key).rows.push(r);
    });
    return [...map.values()]
      .sort(
        (a, b) =>
          a.dept.localeCompare(b.dept, 'th', { numeric: true }) ||
          a.cls.localeCompare(b.cls, 'th', { numeric: true })
      )
      .map((g) => {
        g.rows.sort((a, b) => String(a.student.student_code || '').localeCompare(String(b.student.student_code || ''), undefined, { numeric: true }));
        const pass = g.rows.filter((x) => x.status === 'pass').length;
        const risk = g.rows.filter((x) => x.status === 'risk').length;
        const fail = g.rows.filter((x) => x.status === 'fail').length;
        return { ...g, pass, risk, fail };
      });
  }, [visibleRows]);

  const summary = useMemo(() => {
    const total = evaluatedRows.length;
    const pass = evaluatedRows.filter((r) => r.status === 'pass').length;
    const risk = evaluatedRows.filter((r) => r.status === 'risk').length;
    const fail = evaluatedRows.filter((r) => r.status === 'fail').length;
    const avgPct = total ? Math.round((evaluatedRows.reduce((acc, r) => acc + r.percent, 0) / total) * 10) / 10 : 0;
    return { total, pass, risk, fail, avgPct };
  }, [evaluatedRows]);

  const ruleDescription =
    ruleMode === 'percent'
      ? `มาเรียน ≥ ${minPercent}% จาก ${totalSchoolDays} วันเปิดเรียน`
      : ruleMode === 'min_days'
      ? `มาเรียน ≥ ${minDays} วัน จาก ${totalSchoolDays} วันเปิดเรียน`
      : `ขาดเรียนไม่เกิน ${maxAbsent} วัน จาก ${totalSchoolDays} วันเปิดเรียน`;

  // Export 1: Summary Pass/Fail CSV (grouped with clear blank row between dept/class)
  const exportSummaryCSV = () => {
    if (!groupedSections.length) return showToast('ไม่มีข้อมูลสำหรับส่งออก', 'warning');
    let csv = '\uFEFFรหัสนักเรียน,ชื่อ-นามสกุล,ปีการศึกษา,ระดับชั้น,แผนกวิชา,วันเปิดเรียน,มาครบ(เข้า-ออก),สแกนเฉพาะเข้า,รวมวันมาเรียน,วันที่ขาดเรียน,ร้อยละ(%),เวลาเข้าเฉลี่ย,ผลการประเมิน,หมายเหตุ\n';
    groupedSections.forEach((grp, idx) => {
      if (idx > 0) csv += '\n';
      grp.rows.forEach((r) => {
        const s = r.student;
        const stLabel = r.status === 'pass' ? 'ผ่าน' : r.status === 'risk' ? 'ผ่าน(กลุ่มเสี่ยง)' : 'ไม่ผ่าน';
        csv += [
          s.student_code, s.full_name, s.academic_year || '', s.class_level || '', s.department || '',
          totalSchoolDays, r.fullDays, r.inOnlyDays, r.presentDays, r.absentDays,
          `${r.percent}%`, r.avgIn, stLabel, r.note,
        ].map(csvCell).join(',') + '\n';
      });
    });
    downloadBlob(csv, `สรุปผ่านไม่ผ่าน_${fromDate}_ถึง_${toDate}.csv`, 'text/csv;charset=utf-8');
    showToast(`ส่งออกสรุปผลผ่าน/ไม่ผ่านเรียบร้อย (${visibleRows.length} คน)`, 'success');
  };

  // Export 2: Detailed Daily In/Out Log CSV
  const exportDailyLogCSV = () => {
    const allowedIds = new Set(visibleRows.map((r) => r.student.id));
    const stuById = Object.fromEntries(visibleRows.map((r) => [r.student.id, r.student]));
    const rows = attendance.filter((a) => allowedIds.has(a.student_id));
    if (!rows.length) return showToast('ไม่มีประวัติเข้า-ออกในช่วงวันที่เลือก', 'warning');

    let csv = '\uFEFFวันที่,รหัสนักเรียน,ชื่อ-นามสกุล,ระดับชั้น,แผนกวิชา,เวลาเข้า,เวลาออก,ระยะเวลาในสถานศึกษา,สถานะ\n';
    rows.forEach((a) => {
      const s = stuById[a.student_id] || {};
      const st = a.time_in && a.time_out ? 'มาครบ' : a.time_in ? 'เฉพาะเข้า' : 'ขาด';
      csv += [
        a.work_date, s.student_code || '', s.full_name || '', s.class_level || '', s.department || '',
        a.time_in ? fmtTime(a.time_in) : '-', a.time_out ? fmtTime(a.time_out) : '-',
        calcDuration(a.time_in, a.time_out), st,
      ].map(csvCell).join(',') + '\n';
    });
    downloadBlob(csv, `รายละเอียดเข้าออก_${fromDate}_ถึง_${toDate}.csv`, 'text/csv;charset=utf-8');
    showToast(`ส่งออกบันทึกเวลาเข้า-ออกเรียบร้อย (${rows.length} แถว)`, 'success');
  };

  // Export 3: Teacher Attendance Matrix CSV (grouped by dept/class with clear separator row)
  const exportMatrixCSV = () => {
    if (!groupedSections.length || !weekdaysInRange.length) {
      return showToast('ไม่มีวันเรียนหรือรายชื่อสำหรับสร้างตารางเช็คชื่อ', 'warning');
    }
    const dayHeaders = weekdaysInRange.map((d) => `"${d.slice(8, 10)}/${d.slice(5, 7)}"`).join(',');
    let csv = `\uFEFFรหัสนักเรียน,ชื่อ-นามสกุล,ระดับชั้น,แผนกวิชา,${dayHeaders},รวมมา,รวมขาด,ร้อยละ,ผลประเมิน\n`;
    groupedSections.forEach((grp, idx) => {
      if (idx > 0) csv += '\n';
      grp.rows.forEach((r) => {
        const s = r.student;
        const cols = weekdaysInRange.map((d) => {
          const rec = r.dateMap[d];
          if (!rec) return csvCell('ขาด');
          if (rec.time_in && rec.time_out) return csvCell(`มา(${fmtTime(rec.time_in)}-${fmtTime(rec.time_out)})`);
          return csvCell(`เข้า(${fmtTime(rec.time_in)})`);
        });
        const stLabel = r.status === 'fail' ? 'ไม่ผ่าน' : 'ผ่าน';
        csv += [
          csvCell(s.student_code), csvCell(s.full_name), csvCell(s.class_level || ''), csvCell(s.department || ''),
          ...cols,
          csvCell(r.presentDays), csvCell(r.absentDays), csvCell(`${r.percent}%`), csvCell(stLabel),
        ].join(',') + '\n';
      });
    });
    downloadBlob(csv, `ตารางเช็คชื่อรายวัน_${fromDate}_ถึง_${toDate}.csv`, 'text/csv;charset=utf-8');
    showToast(`ส่งออกตารางเช็คชื่อรายวันสำเร็จ (${visibleRows.length} คน × ${weekdaysInRange.length} วัน)`, 'success');
  };

  return (
    <div className="space-y-5 text-xs">
      {/* Configuration & Filter Panel */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 space-y-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-teal-600" />
              ศูนย์รายงาน & ประเมินผลผ่าน/ไม่ผ่าน (Attendance Evaluation & Export)
            </h3>
            <p className="text-[11px] text-slate-500">
              กำหนดช่วงวันที่ จำนวนวันเรียน และเกณฑ์ผ่าน เพื่อคัดกรองผู้ผ่าน/ไม่ผ่าน และส่งออกไฟล์ Excel/PDF ได้ทันที
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => applyDatePreset('this_month')} className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 text-[11px] font-semibold cursor-pointer">เดือนนี้</button>
            <button type="button" onClick={() => applyDatePreset('last_month')} className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 text-[11px] font-semibold cursor-pointer">เดือนที่แล้ว</button>
            <button type="button" onClick={() => applyDatePreset('term_90')} className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 text-[11px] font-semibold cursor-pointer">90 วันล่าสุด</button>
            <button type="button" onClick={() => applyDatePreset('this_year')} className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 text-[11px] font-semibold cursor-pointer">ปีนี้ทั้งหมด</button>
          </div>
        </div>

        {/* Row 1: Date Range & Cohort Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div>
            <label className="block font-semibold text-slate-500 mb-1">ตั้งแต่วันที่</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 font-mono" />
          </div>
          <div>
            <label className="block font-semibold text-slate-500 mb-1">ถึงวันที่</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 font-mono" />
          </div>
          <div>
            <label className="block font-semibold text-slate-500 mb-1">ปีการศึกษา</label>
            <CustomSelect
              value={filterYear}
              onChange={setFilterYear}
              options={[{ value: '', label: 'ทุกปีการศึกษา' }, ...years.map((y) => ({ value: y, label: `ปี ${y}` }))]}
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-500 mb-1">ระดับชั้น</label>
            <CustomSelect
              value={filterClass}
              onChange={setFilterClass}
              options={[{ value: '', label: 'ทุกระดับชั้น' }, ...classes.map((c) => ({ value: c, label: c }))]}
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-500 mb-1">แผนกวิชา</label>
            <CustomSelect
              value={filterDept}
              onChange={setFilterDept}
              options={[{ value: '', label: 'ทุกแผนกวิชา' }, ...depts.map((d) => ({ value: d, label: d }))]}
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-500 mb-1">ค้นหานักเรียน</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input type="text" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} placeholder="รหัส / ชื่อ..." className="w-full pl-8 pr-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
            </div>
          </div>
        </div>

        {/* Row 2: Pass/Fail Rule Builder */}
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div>
            <label className="flex items-center justify-between font-semibold text-slate-600 dark:text-slate-300 mb-1">
              <span>จำนวนวันเปิดเรียนทั้งหมด</span>
              <button
                type="button"
                onClick={() => setUseCustomTotalDays((v) => !v)}
                className="text-[10px] text-teal-600 hover:underline cursor-pointer"
              >
                {useCustomTotalDays ? 'ใช้อัตโนมัติ (จ.-ศ.)' : 'กำหนดวันเอง'}
              </button>
            </label>
            {useCustomTotalDays ? (
              <input
                type="number"
                min={1}
                value={customTotalDays}
                onChange={(e) => setCustomTotalDays(e.target.value)}
                className="w-full rounded-xl border border-teal-300 dark:border-teal-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono font-bold"
              />
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono font-bold text-slate-700 dark:text-slate-200 flex items-center justify-between">
                <span>{weekdaysInRange.length} วัน</span>
                <span className="text-[10px] font-sans font-normal text-slate-400">
                  {skippedHolidayCount > 0 ? `หักวันหยุด ${skippedHolidayCount} วัน` : 'เฉพาะ จ.-ศ.'}
                </span>
              </div>
            )}
          </div>

          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">เกณฑ์ตัดสินผ่าน / ไม่ผ่าน</label>
            <CustomSelect
              value={ruleMode}
              onChange={setRuleMode}
              options={[
                { value: 'percent', label: 'คิดเป็นร้อยละ (% ขั้นต่ำ)', sub: 'เช่น มาเรียน ≥ 80%' },
                { value: 'min_days', label: 'จำนวนวันมาขั้นต่ำ (วัน)', sub: 'เช่น มาเรียน ≥ 60 วัน' },
                { value: 'max_absent', label: 'ขาดได้สูงสุดไม่เกิน (วัน)', sub: 'เช่น ขาดไม่เกิน 15 วัน' },
              ]}
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {ruleMode === 'percent' ? 'ต้องมาเรียนอย่างน้อย (%)' : ruleMode === 'min_days' ? 'ต้องมาเรียนอย่างน้อย (วัน)' : 'ขาดเรียนได้ไม่เกิน (วัน)'}
            </label>
            {ruleMode === 'percent' ? (
              <input type="number" min={1} max={100} value={minPercent} onChange={(e) => setMinPercent(e.target.value)} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono font-bold" />
            ) : ruleMode === 'min_days' ? (
              <input type="number" min={1} value={minDays} onChange={(e) => setMinDays(e.target.value)} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono font-bold" />
            ) : (
              <input type="number" min={0} value={maxAbsent} onChange={(e) => setMaxAbsent(e.target.value)} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono font-bold" />
            )}
          </div>

          <div className="space-y-1">
            <label className="flex items-center gap-2 cursor-pointer p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
              <input
                type="checkbox"
                checked={requireFullDay}
                onChange={(e) => setRequireFullDay(e.target.checked)}
                className="accent-teal-600 w-4 h-4"
              />
              <span className="text-[11px] font-semibold">นับเฉพาะ "มาครบเข้า-ออก" เท่านั้น</span>
            </label>
          </div>
        </div>

        {/* Row 3: 4 Export Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
          <button type="button" onClick={exportSummaryCSV} className="p-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center justify-between shadow-xs transition cursor-pointer">
            <div className="text-left">
              <div>ส่งออกสรุปผ่าน/ไม่ผ่าน (.CSV)</div>
              <div className="text-[10px] text-emerald-100 font-normal">วันมา • วันขาด • % • ผลประเมิน</div>
            </div>
            <FileSpreadsheet className="w-5 h-5 flex-none" />
          </button>

          <button type="button" onClick={exportDailyLogCSV} className="p-3 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-bold flex items-center justify-between shadow-xs transition cursor-pointer">
            <div className="text-left">
              <div>ส่งออกเวลาเข้า-ออกรายวัน (.CSV)</div>
              <div className="text-[10px] text-teal-100 font-normal">บันทึกเวลาสแกนเข้า-ออกครบทุกแถว</div>
            </div>
            <FileDown className="w-5 h-5 flex-none" />
          </button>

          <button type="button" onClick={exportMatrixCSV} className="p-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center justify-between shadow-xs transition cursor-pointer">
            <div className="text-left">
              <div>ส่งออกตารางสมุดเช็คชื่อ (.CSV)</div>
              <div className="text-[10px] text-indigo-100 font-normal">แยกคอลัมน์ทีละวัน (มาครบ/เข้า/ขาด)</div>
            </div>
            <Grid3X3 className="w-5 h-5 flex-none" />
          </button>

          <button type="button" onClick={() => window.print()} className="p-3 rounded-2xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white font-bold flex items-center justify-between shadow-xs transition cursor-pointer">
            <div className="text-left">
              <div>พิมพ์ใบรายงานสรุป (PDF A4)</div>
              <div className="text-[10px] text-slate-300 font-normal">รูปแบบทางการพร้อมช่องลงนาม</div>
            </div>
            <Printer className="w-5 h-5 flex-none" />
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 no-print">
        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
          <div className="text-slate-500 flex items-center gap-1"><Users className="w-3.5 h-3.5" /> นักเรียนทั้งหมด</div>
          <div className="text-2xl font-extrabold mt-1">{summary.total} <span className="text-xs font-normal text-slate-400">คน</span></div>
        </div>
        <div className="bg-emerald-50/70 dark:bg-emerald-950/40 p-4 rounded-2xl border border-emerald-200 dark:border-emerald-900">
          <div className="text-emerald-700 dark:text-emerald-300 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> ผ่านเกณฑ์</div>
          <div className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400 mt-1">{summary.pass} <span className="text-xs font-normal">คน</span></div>
        </div>
        <div className="bg-amber-50/70 dark:bg-amber-950/40 p-4 rounded-2xl border border-amber-200 dark:border-amber-900">
          <div className="text-amber-700 dark:text-amber-300 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> กลุ่มเสี่ยง</div>
          <div className="text-2xl font-extrabold text-amber-700 dark:text-amber-400 mt-1">{summary.risk} <span className="text-xs font-normal">คน</span></div>
        </div>
        <div className="bg-rose-50/70 dark:bg-rose-950/40 p-4 rounded-2xl border border-rose-200 dark:border-rose-900">
          <div className="text-rose-700 dark:text-rose-300 flex items-center gap-1"><XCircle className="w-3.5 h-3.5" /> ไม่ผ่านเกณฑ์</div>
          <div className="text-2xl font-extrabold text-rose-700 dark:text-rose-400 mt-1">{summary.fail} <span className="text-xs font-normal">คน</span></div>
        </div>
        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 col-span-2 lg:col-span-1">
          <div className="text-slate-500 flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> เฉลี่ยทั้งกลุ่ม</div>
          <div className="text-2xl font-extrabold text-teal-600 dark:text-teal-400 mt-1">{summary.avgPct}%</div>
        </div>
      </div>

      {/* Live Evaluation Tables — Separated Clearly by Department & Class Level */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 space-y-5 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', label: `ทั้งหมด (${summary.total})` },
              { id: 'pass', label: `✔ ผ่าน (${summary.pass})` },
              { id: 'risk', label: `⚠ เสี่ยง (${summary.risk})` },
              { id: 'fail', label: `✘ ไม่ผ่าน (${summary.fail})` },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`px-3 py-1.5 rounded-xl font-semibold transition cursor-pointer ${
                  statusFilter === pill.id
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-400 font-semibold">แยกตามแผนก/ชั้นปี: {groupedSections.length} กลุ่ม</span>
            <button type="button" onClick={loadRangeAttendance} className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> รีเฟรชข้อมูล
            </button>
          </div>
        </div>

        {groupedSections.length === 0 ? (
          <div className="py-12 text-center text-slate-400 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
            ไม่พบรายชื่อตามเงื่อนไขที่เลือก
          </div>
        ) : (
          <div className="space-y-6">
            {groupedSections.map((grp) => (
              <div
                key={grp.key}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50/30 dark:bg-slate-950/30"
              >
                {/* Clear Department & Grade Divider Header */}
                <div className="px-4 py-3 bg-gradient-to-r from-teal-50/90 to-slate-50 dark:from-teal-950/60 dark:to-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-xl bg-teal-600 text-white font-bold text-xs">
                      แผนก: {grp.dept}
                    </span>
                    <span className="px-2.5 py-1 rounded-xl bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-bold text-xs">
                      ระดับชั้น: {grp.cls}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                      ({grp.rows.length} คน)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">ผ่าน {grp.pass}</span>
                    {grp.risk > 0 && (
                      <span className="px-2 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300">เสี่ยง {grp.risk}</span>
                    )}
                    {grp.fail > 0 && (
                      <span className="px-2 py-0.5 rounded-lg bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300">ไม่ผ่าน {grp.fail}</span>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto custom-scroll bg-white dark:bg-slate-900">
                  <table className="w-full text-left text-xs min-w-[820px] whitespace-nowrap">
                    <thead className="bg-slate-50/80 dark:bg-slate-800/60 text-slate-500 uppercase">
                      <tr>
                        <th className="py-2 px-3 w-10 text-center">#</th>
                        <th className="py-2 px-3">รหัส</th>
                        <th className="py-2 px-3">ชื่อ-นามสกุล</th>
                        <th className="py-2 px-3 text-center">มาครบ</th>
                        <th className="py-2 px-3 text-center">เฉพาะเข้า</th>
                        <th className="py-2 px-3 text-center">รวมมา</th>
                        <th className="py-2 px-3 text-center">วันขาด</th>
                        <th className="py-2 px-3 w-36">ร้อยละ (%)</th>
                        <th className="py-2 px-3 text-center">เข้าเฉลี่ย</th>
                        <th className="py-2 px-3">ผลการประเมิน</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {grp.rows.map((r, idx) => (
                        <tr key={r.student.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-3 text-center font-mono text-slate-400">{idx + 1}</td>
                          <td className="py-2.5 px-3 font-mono font-bold">{r.student.student_code}</td>
                          <td className="py-2.5 px-3 font-semibold">{r.student.full_name}</td>
                          <td className="py-2.5 px-3 text-center font-mono text-emerald-600 font-bold">{r.fullDays}</td>
                          <td className="py-2.5 px-3 text-center font-mono text-amber-600">{r.inOnlyDays}</td>
                          <td className="py-2.5 px-3 text-center font-mono font-bold">{r.presentDays}/{totalSchoolDays}</td>
                          <td className="py-2.5 px-3 text-center font-mono text-rose-600 font-bold">{r.absentDays}</td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                                <div
                                  className={`h-full ${r.status === 'pass' ? 'bg-emerald-500' : r.status === 'risk' ? 'bg-amber-500' : 'bg-rose-500'}`}
                                  style={{ width: `${r.percent}%` }}
                                />
                              </div>
                              <span className="font-mono font-bold w-11 text-right">{r.percent}%</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono text-slate-600 dark:text-slate-300">{r.avgIn}</td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                r.status === 'pass'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : r.status === 'risk'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-700'
                              }`}
                            >
                              {r.status === 'pass' ? '✔ ผ่าน' : r.status === 'risk' ? '⚠ เสี่ยง' : '✘ ไม่ผ่าน'}
                            </span>
                            <span className="ml-1.5 text-[10px] text-slate-400">{r.note}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Printable Official A4 Report (Grouped clearly by Department & Class Level) */}
      <div id="printable-area" className="hidden p-6 space-y-5 text-slate-900">
        <div className="border-b-2 border-teal-700 pb-3 flex items-start justify-between">
          <div>
            <h1 className="text-lg font-bold">รายงานสรุปสถิติการมาเรียนและประเมินผลผ่าน/ไม่ผ่าน</h1>
            <p className="text-xs text-teal-700 font-semibold">
              ช่วงวันที่ {fmtDate(fromDate)} ถึง {fmtDate(toDate)} • เกณฑ์: {ruleDescription}
            </p>
          </div>
          <div className="text-right text-xs">
            <div>พิมพ์เมื่อ: {fmtDate(today)}</div>
            <div>ผ่าน {summary.pass} | เสี่ยง {summary.risk} | ไม่ผ่าน {summary.fail} (รวม {summary.total} คน)</div>
          </div>
        </div>
        {groupedSections.map((grp) => (
          <div key={grp.key} className="space-y-1.5 pt-2" style={{ breakInside: 'avoid-page' }}>
            <div className="text-xs font-bold bg-slate-100 border border-slate-300 px-3 py-1.5 flex items-center justify-between">
              <span>แผนกวิชา: {grp.dept} — ระดับชั้น: {grp.cls} ({grp.rows.length} คน)</span>
              <span>ผ่าน {grp.pass} | เสี่ยง {grp.risk} | ไม่ผ่าน {grp.fail}</span>
            </div>
            <table className="w-full text-[11px] border-collapse border border-slate-300">
              <thead>
                <tr className="bg-slate-50">
                  <th className="border border-slate-300 p-1.5 w-10">ลำดับ</th>
                  <th className="border border-slate-300 p-1.5 text-left">รหัส</th>
                  <th className="border border-slate-300 p-1.5 text-left">ชื่อ-นามสกุล</th>
                  <th className="border border-slate-300 p-1.5">มาครบ</th>
                  <th className="border border-slate-300 p-1.5">เฉพาะเข้า</th>
                  <th className="border border-slate-300 p-1.5">วันขาด</th>
                  <th className="border border-slate-300 p-1.5">ร้อยละ</th>
                  <th className="border border-slate-300 p-1.5">ผลประเมิน</th>
                </tr>
              </thead>
              <tbody>
                {grp.rows.map((r, i) => (
                  <tr key={r.student.id}>
                    <td className="border border-slate-300 p-1.5 text-center">{i + 1}</td>
                    <td className="border border-slate-300 p-1.5 font-mono">{r.student.student_code}</td>
                    <td className="border border-slate-300 p-1.5">{r.student.full_name}</td>
                    <td className="border border-slate-300 p-1.5 text-center">{r.fullDays}</td>
                    <td className="border border-slate-300 p-1.5 text-center">{r.inOnlyDays}</td>
                    <td className="border border-slate-300 p-1.5 text-center">{r.absentDays}</td>
                    <td className="border border-slate-300 p-1.5 text-center font-bold">{r.percent}%</td>
                    <td className="border border-slate-300 p-1.5 text-center font-bold">
                      {r.status === 'pass' ? 'ผ่าน' : r.status === 'risk' ? 'ผ่าน(เสี่ยง)' : 'ไม่ผ่าน'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <div className="grid grid-cols-2 gap-10 pt-10 text-xs text-center">
          <div>
            <div>ลงชื่อ ......................................................</div>
            <div className="mt-1">( ครูที่ปรึกษา / ผู้ตรวจรายงาน )</div>
          </div>
          <div>
            <div>ลงชื่อ ......................................................</div>
            <div className="mt-1">( หัวหน้างานกิจกรรม / ฝ่ายปกครอง )</div>
          </div>
        </div>
      </div>
    </div>
  );
}
