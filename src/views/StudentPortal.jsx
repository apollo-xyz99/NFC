import React, { useState, useEffect, useMemo } from 'react';
import QRCode from 'qrcode';
import {
  User, KeyRound, LogOut, RefreshCw, Printer, Calendar as CalendarIcon,
  Clock, CreditCard, ChevronLeft, ChevronRight, Lock, CheckCircle2, QrCode, Download, X,
} from 'lucide-react';
import {
  getSupabase, fmtTime, fmtDate, calcDuration, getTodayStr, THAI_MONTHS_FULL, THAI_DAYS,
} from '../lib/supabase';
import { DEFAULT_QR_CONFIG, buildQrPayload, getQrSlot, getQrSecondsLeft } from '../lib/qrToken';

export default function StudentPortal({ showToast, qrConfig = DEFAULT_QR_CONFIG }) {
  const [student, setStudent] = useState(() => {
    try {
      const saved = sessionStorage.getItem('nfc_student_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [records, setRecords] = useState([]);
  const [calDate, setCalDate] = useState(() => new Date());
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [idCardOpen, setIdCardOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrPayload, setQrPayload] = useState('');
  const [qrSecsLeft, setQrSecsLeft] = useState(() => getQrSecondsLeft(qrConfig?.ttl_sec));
  const [qrSlot, setQrSlot] = useState(() => getQrSlot(qrConfig?.ttl_sec));
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');

  const isDynamicQr = (qrConfig?.mode || 'dynamic') === 'dynamic';

  useEffect(() => {
    if (!idCardOpen || !isDynamicQr) return;
    const tick = () => {
      setQrSecsLeft(getQrSecondsLeft(qrConfig?.ttl_sec));
      setQrSlot(getQrSlot(qrConfig?.ttl_sec));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [idCardOpen, isDynamicQr, qrConfig?.ttl_sec]);

  useEffect(() => {
    if (!student?.student_code) return;
    const payload = buildQrPayload(student.student_code, qrConfig);
    setQrPayload(payload);
    QRCode.toDataURL(payload, { width: 260, margin: 2 })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [student?.student_code, qrConfig?.mode, qrConfig?.ttl_sec, qrConfig?.secret, qrSlot]);

  const [rangeFrom, setRangeFrom] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [rangeTo, setRangeTo] = useState(() => getTodayStr());

  const refreshStudentProfile = async (stuId, notify = false) => {
    if (!stuId) return;
    const sb = getSupabase();
    const { data } = await sb.from('students').select('*').eq('id', stuId).maybeSingle();
    if (data) {
      setStudent((prev) => {
        const merged = { ...prev, ...data };
        sessionStorage.setItem('nfc_student_user', JSON.stringify(merged));
        return merged;
      });
      if (notify) showToast('อัปเดตข้อมูลบัตรและประวัตินักเรียนล่าสุดแล้ว', 'success');
    }
  };

  const loadHistory = async (stuId) => {
    if (!stuId) return;
    const sb = getSupabase();
    const { data, error } = await sb
      .from('attendance')
      .select('*')
      .eq('student_id', stuId)
      .order('work_date', { ascending: false });
    if (!error) setRecords(data || []);
  };

  useEffect(() => {
    if (student?.id) {
      refreshStudentProfile(student.id, false);
      loadHistory(student.id);
    }
  }, [student?.id]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginLoading(true);
    try {
      const sb = getSupabase();
      const { data, error } = await sb.rpc('student_login', {
        p_username: username.trim(),
        p_password: password.trim(),
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.message || 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
      sessionStorage.setItem('nfc_student_user', JSON.stringify(data.student));
      setStudent(data.student);
      showToast(`ยินดีต้อนรับ ${data.student.full_name}`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = () => {
    sessionStorage.removeItem('nfc_student_user');
    setStudent(null);
    setRecords([]);
  };

  const handleChangePwd = async (e) => {
    e.preventDefault();
    if (!student?.id) return;
    try {
      const sb = getSupabase();
      const { data, error } = await sb.rpc('student_change_password', {
        p_student_id: student.id,
        p_old_password: oldPwd,
        p_new_password: newPwd,
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.message || 'เปลี่ยนรหัสผ่านไม่สำเร็จ');
      showToast('เปลี่ยนรหัสผ่านเรียบร้อยแล้ว', 'success');
      setPwdModalOpen(false);
      setOldPwd('');
      setNewPwd('');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      if (rangeFrom && r.work_date < rangeFrom) return false;
      if (rangeTo && r.work_date > rangeTo) return false;
      return true;
    });
  }, [records, rangeFrom, rangeTo]);

  const todayRec = useMemo(() => records.find((r) => r.work_date === getTodayStr()), [records]);

  const calendarCells = useMemo(() => {
    const y = calDate.getFullYear();
    const m = calDate.getMonth();
    const firstDay = new Date(y, m, 1).getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const byDate = {};
    records.forEach((r) => { byDate[r.work_date] = r; });

    const cells = [];
    for (let i = 0; i < firstDay; i++) cells.push({ empty: true, key: `e-${i}` });
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dow = new Date(y, m, d).getDay();
      cells.push({
        day: d,
        dateStr,
        dow,
        isWeekend: dow === 0 || dow === 6,
        isToday: dateStr === getTodayStr(),
        rec: byDate[dateStr] || null,
        key: dateStr,
      });
    }
    return cells;
  }, [calDate, records]);

  if (!student) {
    return (
      <div className="max-w-md mx-auto py-8">
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200 dark:border-slate-800 shadow-sm space-y-5">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-teal-50 dark:bg-teal-950 text-teal-600 dark:text-teal-400 flex items-center justify-center">
              <User className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">เข้าสู่ระบบนักเรียน</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              ตรวจสอบประวัติการมาเรียน ปฏิทินส่วนตัว และพิมพ์ใบสรุป PDF
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                รหัสนักเรียน / Username
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="เช่น 67219100009"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-teal-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                รหัสผ่าน (ค่าเริ่มต้น 123456)
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-teal-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loginLoading}
              className="w-full py-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-sm shadow-sm transition cursor-pointer disabled:opacity-60"
            >
              {loginLoading ? 'กำลังตรวจสอบ...' : 'เข้าสู่ระบบ'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Profile Header */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center text-2xl font-bold text-teal-600 flex-none">
            {student.photo_url ? (
              <img src={student.photo_url} alt="" className="w-full h-full object-cover" />
            ) : (
              (student.full_name || 'S').charAt(0)
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">{student.full_name}</h2>
              <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono text-xs">
                {student.student_code}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-300 text-xs font-semibold">
                ปี {student.academic_year || '2569'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              แผนก{student.department || '–'} | ระดับชั้น {student.class_level || '–'}
            </p>
            <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1">
                <CreditCard className="w-3.5 h-3.5 text-teal-600" />
                NFC UID: <b className="font-mono">{student.card_uid || 'ยังไม่ลงทะเบียนบัตร'}</b>
                <button
                  type="button"
                  onClick={() => {
                    refreshStudentProfile(student.id, true);
                    loadHistory(student.id);
                  }}
                  title="รีเฟรชข้อมูลบัตรล่าสุด"
                  className="ml-1 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-teal-600" />
                </button>
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIdCardOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <QrCode className="w-3.5 h-3.5" />
            บัตรดิจิทัล (QR สำรอง)
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            พิมพ์ใบสรุปสถิติ (PDF)
          </button>
          <button
            type="button"
            onClick={() => setPwdModalOpen(true)}
            className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            เปลี่ยนรหัสผ่าน
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            ออกจากระบบ
          </button>
        </div>
      </div>

      {/* Summary Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 no-print">
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <div className="text-xs text-slate-500">มาเรียนสะสมทั้งหมด</div>
            <div className="text-2xl font-extrabold text-teal-600 dark:text-teal-400 mt-0.5">
              {records.length} <span className="text-xs font-normal text-slate-500">วัน</span>
            </div>
          </div>
          <CalendarIcon className="w-7 h-7 text-teal-500/70" />
        </div>
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <div className="text-xs text-slate-500">สถานะวันนี้</div>
            <div className="text-sm font-bold text-slate-800 dark:text-white mt-1">
              {todayRec
                ? todayRec.time_out
                  ? `ครบแล้ว (${fmtTime(todayRec.time_in)} - ${fmtTime(todayRec.time_out)})`
                  : `เช็คเข้าแล้ว (${fmtTime(todayRec.time_in)})`
                : 'ยังไม่มีการสแกนวันนี้'}
            </div>
          </div>
          <Clock className="w-7 h-7 text-indigo-500/70" />
        </div>
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <div className="text-xs text-slate-500">สถานะบัตร NFC</div>
            <div className={`text-sm font-bold mt-1 ${student.card_uid ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600'}`}>
              {student.card_uid ? `ผูกบัตรแล้ว (${student.card_uid})` : 'ยังไม่ได้ผูกบัตร NFC'}
            </div>
          </div>
          <CheckCircle2 className="w-7 h-7 text-emerald-500/70" />
        </div>
      </div>

      {/* Monthly Calendar (Scrollable on Mobile) */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 space-y-4 no-print">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-slate-900 dark:text-white text-sm">
            ปฏิทินการมาเรียน ({THAI_MONTHS_FULL[calDate.getMonth()]} {calDate.getFullYear() + 543})
          </h3>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCalDate(new Date(calDate.getFullYear(), calDate.getMonth() - 1, 1))}
              className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setCalDate(new Date())}
              className="px-3 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              เดือนนี้
            </button>
            <button
              type="button"
              onClick={() => setCalDate(new Date(calDate.getFullYear(), calDate.getMonth() + 1, 1))}
              className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto custom-scroll">
          <div className="min-w-[580px]">
            <div className="grid grid-cols-7 gap-1.5 text-center font-bold text-xs py-2 bg-slate-50 dark:bg-slate-800/70 rounded-xl mb-2">
              {THAI_DAYS.map((d, i) => (
                <span key={d} className={i === 0 ? 'text-rose-500' : i === 6 ? 'text-blue-500' : 'text-slate-600 dark:text-slate-300'}>
                  {d}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {calendarCells.map((c) =>
                c.empty ? (
                  <div key={c.key} className="min-h-[68px]" />
                ) : (
                  <div
                    key={c.key}
                    className={`min-h-[68px] p-2 rounded-xl border text-xs flex flex-col justify-between ${
                      c.isToday
                        ? 'border-teal-500 ring-1 ring-teal-300 bg-teal-50/40 dark:bg-teal-950/40'
                        : c.rec?.time_in && c.rec?.time_out
                        ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/30'
                        : c.rec?.time_in
                        ? 'border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/30'
                        : c.isWeekend
                        ? 'border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div className="flex justify-between items-center">
                      <span className={`font-bold ${c.dow === 0 ? 'text-rose-500' : c.dow === 6 ? 'text-blue-500' : 'text-slate-700 dark:text-slate-200'}`}>
                        {c.day}
                      </span>
                      {c.rec && (
                        <span className={`w-2 h-2 rounded-full ${c.rec.time_out ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-slate-600 dark:text-slate-300">
                      {c.rec ? `${fmtTime(c.rec.time_in)}${c.rec.time_out ? `-${fmtTime(c.rec.time_out)}` : ''}` : c.isWeekend ? 'หยุด' : ''}
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      </div>

      {/* History Table + Range Filter */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 space-y-4 no-print">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <h3 className="font-bold text-slate-900 dark:text-white text-sm">
            ประวัติการสแกน ({filteredRecords.length} วัน)
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="date"
              value={rangeFrom}
              onChange={(e) => setRangeFrom(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 font-mono"
            />
            <span className="text-slate-400">ถึง</span>
            <input
              type="date"
              value={rangeTo}
              onChange={(e) => setRangeTo(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 font-mono"
            />
          </div>
        </div>

        <div className="overflow-x-auto custom-scroll">
          <table className="w-full text-left text-xs min-w-[540px] whitespace-nowrap">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 uppercase">
              <tr>
                <th className="py-2.5 px-4 rounded-l-xl">วันที่</th>
                <th className="py-2.5 px-4">เวลาเข้า</th>
                <th className="py-2.5 px-4">เวลาออก</th>
                <th className="py-2.5 px-4">รวมเวลา</th>
                <th className="py-2.5 px-4 rounded-r-xl">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">
                    ไม่พบประวัติการสแกนในช่วงเวลานี้
                  </td>
                </tr>
              ) : (
                filteredRecords.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 px-4 font-semibold">{fmtDate(r.work_date)}</td>
                    <td className="py-3 px-4 font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                      {r.time_in ? `${fmtTime(r.time_in)} น.` : '-'}
                    </td>
                    <td className="py-3 px-4 font-mono text-indigo-600 dark:text-indigo-400 font-bold">
                      {r.time_out ? `${fmtTime(r.time_out)} น.` : '-'}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                      {calcDuration(r.time_in, r.time_out)}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                          r.time_in && r.time_out
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        {r.time_in && r.time_out ? 'มาเรียนครบ' : 'สแกนเฉพาะเข้า'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Printable Official A4 Certificate (Visible only on @media print) */}
      <div id="printable-area" className="hidden p-6 space-y-5 text-slate-900">
        <div className="border-b-2 border-teal-700 pb-4 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900">ใบรับรองสรุปสถิติการมาเรียน (ระบบเช็คชื่อ NFC)</h1>
            <p className="text-xs text-teal-700 font-semibold">
              ปีการศึกษา {student.academic_year || '2569'} • ช่วงวันที่ {fmtDate(rangeFrom)} ถึง {fmtDate(rangeTo)}
            </p>
          </div>
          <div className="text-right text-xs">
            <div>พิมพ์เมื่อ: {fmtDate(getTodayStr())}</div>
            <div>บัตร NFC: {student.card_uid || 'ยังไม่ผูกบัตร'}</div>
          </div>
        </div>
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs grid grid-cols-2 gap-2">
          <div><b>ชื่อ-นามสกุล:</b> {student.full_name}</div>
          <div><b>รหัสนักเรียน:</b> {student.student_code}</div>
          <div><b>ระดับชั้น:</b> {student.class_level || '-'}</div>
          <div><b>แผนกวิชา:</b> {student.department || '-'}</div>
          <div><b>รวมวันมาเรียนในช่วงนี้:</b> {filteredRecords.length} วัน</div>
          <div><b>มาเรียนครบ (เข้า-ออก):</b> {filteredRecords.filter((r) => r.time_in && r.time_out).length} วัน</div>
        </div>
        <table className="w-full text-xs border-collapse border border-slate-300">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-300 p-2 text-left">วันที่</th>
              <th className="border border-slate-300 p-2">เวลาเข้า</th>
              <th className="border border-slate-300 p-2">เวลาออก</th>
              <th className="border border-slate-300 p-2">ระยะเวลา</th>
              <th className="border border-slate-300 p-2">สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {filteredRecords.map((r) => (
              <tr key={r.id}>
                <td className="border border-slate-300 p-2">{fmtDate(r.work_date)}</td>
                <td className="border border-slate-300 p-2 text-center font-mono">{r.time_in ? fmtTime(r.time_in) : '-'}</td>
                <td className="border border-slate-300 p-2 text-center font-mono">{r.time_out ? fmtTime(r.time_out) : '-'}</td>
                <td className="border border-slate-300 p-2 text-center">{calcDuration(r.time_in, r.time_out)}</td>
                <td className="border border-slate-300 p-2 text-center">{r.time_in && r.time_out ? 'มาเรียนครบ' : 'เฉพาะเข้า'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Digital Smart Student ID Card + Backup QR Modal */}
      {idCardOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 no-print"
          onClick={(e) => e.target === e.currentTarget && setIdCardOpen(false)}
        >
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-sm w-full overflow-hidden border border-slate-200 dark:border-slate-800 shadow-2xl animate-scaleUp">
            <div className="bg-gradient-to-r from-teal-600 to-emerald-600 p-4 text-white flex items-center justify-between">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-teal-100">Digital Smart Student ID</div>
                <div className="font-bold text-sm">บัตรนักเรียนดิจิทัล (QR สำรอง)</div>
              </div>
              <button type="button" onClick={() => setIdCardOpen(false)} className="p-1 rounded-lg hover:bg-white/20 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 text-center space-y-4">
              <div className="flex items-center gap-3 text-left p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70">
                <div className="w-14 h-14 rounded-2xl bg-teal-100 dark:bg-teal-900 overflow-hidden flex items-center justify-center text-xl font-bold text-teal-700 flex-none">
                  {student.photo_url ? (
                    <img src={student.photo_url} alt="" className="w-full h-full object-cover" />
                  ) : (
                    (student.full_name || 'S').charAt(0)
                  )}
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 dark:text-white truncate">{student.full_name}</div>
                  <div className="font-mono text-xs text-teal-700 dark:text-teal-300">{student.student_code}</div>
                  <div className="text-[11px] text-slate-500 truncate">{student.class_level || '-'} • {student.department || '-'}</div>
                </div>
              </div>

              {qrDataUrl && (
                <div className="inline-block p-3 rounded-2xl bg-white border-2 border-teal-100 shadow-xs">
                  <img src={qrDataUrl} alt="Student Backup QR" className="w-44 h-44 mx-auto" />
                  <div className="text-[10px] font-mono text-slate-500 mt-1 truncate max-w-[200px] mx-auto">
                    {isDynamicQr ? `Dynamic QR • ${student.student_code}` : qrPayload}
                  </div>
                </div>
              )}

              {isDynamicQr && (
                <div className="space-y-1.5 px-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-teal-700 dark:text-teal-300">
                    <span>🔒 โหมดกันแคปหน้าจอ (Dynamic QR)</span>
                    <span className="font-mono">{qrSecsLeft} วิ</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-teal-500 transition-all duration-700"
                      style={{ width: `${Math.min(100, (qrSecsLeft / (qrConfig?.ttl_sec || 60)) * 100)}%` }}
                    />
                  </div>
                </div>
              )}

              <p className="text-[11px] text-slate-500">
                {isDynamicQr
                  ? 'รหัส QR จะเปลี่ยนอัตโนมัติตามเวลาเพื่อป้องกันการแคปหน้าจอส่งต่อ — เปิดแสดงสดหน้าจุดสแกนได้เลย'
                  : 'แสดง QR นี้ให้ครูสแกนเช็คชื่อแทนกรณีลืมบัตร NFC (หรือดาวน์โหลดเก็บไว้ในเครื่อง)'}
              </p>

              {qrDataUrl && !isDynamicQr && (
                <a
                  href={qrDataUrl}
                  download={`QR_${student.student_code}.png`}
                  className="w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Download className="w-4 h-4" /> บันทึกรูป QR ลงเครื่อง
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Change Password Modal */}
      {pwdModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 no-print">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-sm w-full p-6 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
              <Lock className="w-4 h-4 text-teal-600" /> เปลี่ยนรหัสผ่านนักเรียน
            </h3>
            <form onSubmit={handleChangePwd} className="space-y-3 text-xs">
              <input
                type="password"
                required
                placeholder="รหัสผ่านเดิม"
                value={oldPwd}
                onChange={(e) => setOldPwd(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
              />
              <input
                type="password"
                required
                minLength={4}
                placeholder="รหัสผ่านใหม่ (อย่างน้อย 4 ตัวอักษร)"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPwdModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold cursor-pointer"
                >
                  บันทึกรหัสใหม่
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
