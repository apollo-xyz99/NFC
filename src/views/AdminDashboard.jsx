import React, { useState, useEffect, useMemo, lazy, Suspense } from 'react';
import {
  ShieldCheck, Calendar, Users, Zap, FileSpreadsheet, Database, Settings, LogOut,
  Plus, Trash2, Edit3, Search, ChevronLeft, ChevronRight, Download, UploadCloud,
  RefreshCw, Layers, CheckCircle2, CloudUpload, FileDown, X, Cpu, ClipboardCheck,
  CreditCard, GraduationCap, Camera, Loader2, QrCode, Printer, HardDrive,
} from 'lucide-react';
import ReportsCenter from '../components/ReportsCenter';
import StudentPicker from '../components/StudentPicker';
import CustomSelect from '../components/CustomSelect';
import SchoolToolsPanel from '../components/SchoolToolsPanel';

const Esp32Lab3D = lazy(() => import('./Esp32Lab3D'));
const BulkImportPanel = lazy(() => import('../components/BulkImportPanel'));
const IdCardPrintModal = lazy(() => import('../components/IdCardPrintModal'));
import {
  getSupabase, getCloudSupabase, getSbConfig, resetSupabaseClient, fetchAllRows,
  checkLocalServerHealth, syncLocalQueueToSupabase, mirrorSupabaseToLocal,
  fmtTime, parseMinutes, calcDuration, fmtDate, getTodayStr,
  THAI_MONTHS_FULL, THAI_DAYS, downloadBlob, csvCell, uploadStudentPhoto,
} from '../lib/supabase';

const ADMIN_TABS = [
  { id: 'calendar', label: 'ปฏิทินสถิติ', Icon: Calendar },
  { id: 'reports', label: 'รายงาน & ผ่าน/ไม่ผ่าน', Icon: ClipboardCheck },
  { id: 'students', label: 'รายชื่อนักเรียน', Icon: Users },
  { id: 'fast-nfc', label: 'ผูกบัตรด่วน', Icon: Zap },
  { id: 'bulk', label: 'นำเข้าชุดใหญ่ & รูป', Icon: FileSpreadsheet },
  { id: 'school-tools', label: 'ตั้งค่าเวลา/QR/วันหยุด', Icon: GraduationCap },
  { id: 'lab3d', label: 'จำลอง ESP32 3D', Icon: Cpu },
  { id: 'backup', label: 'สำรอง / กู้คืน & ลบเก่า', Icon: Database },
  { id: 'config', label: 'ตั้งค่า & โหมด Local', Icon: Settings },
];

export default function AdminDashboard({
  adminUser,
  onAdminLogin,
  onAdminLogout,
  students,
  onReloadStudents,
  showToast,
  showConfirm,
  onConfigChanged,
  darkMode,
  timeSim,
  onRunScan,
  onRunQrScan,
  onSetTimeSim,
  onResetSimDay,
  initialSubTab,
  latestUnknownScan,
  holidays = [],
  onHolidaysChange,
  notifyConfig,
  onNotifyConfigChange,
  scanSchedule,
  onScanScheduleChange,
  qrConfig,
  onQrConfigChange,
  kioskOptions,
  onKioskOptionsChange,
  onOpenQrScanner,
}) {
  const [subTab, setSubTab] = useState(initialSubTab || 'calendar');
  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  // Calendar state
  const [calDate, setCalDate] = useState(() => new Date());
  const [calAttendance, setCalAttendance] = useState([]);
  const [filterYear, setFilterYear] = useState('');
  const [filterClass, setFilterClass] = useState('');
  const [filterDept, setFilterDept] = useState('');
  const [rosterDate, setRosterDate] = useState(null);

  // Students table pagination (supports 2,000+ smoothly)
  const [searchQ, setSearchQ] = useState('');
  const [stuPage, setStuPage] = useState(1);
  const PAGE_SIZE = 50;
  const [editModal, setEditModal] = useState(null); // null or student object ({} for new)
  const [idPrintOpen, setIdPrintOpen] = useState(false);
  const [photoBusyId, setPhotoBusyId] = useState(null); // student id or 'modal' while uploading photo
  const [manualCheckinEnabled, setManualCheckinEnabled] = useState(
    () => localStorage.getItem('nfc_manual_checkin') === 'true'
  );

  const handleToggleManualCheckin = (val) => {
    setManualCheckinEnabled(val);
    localStorage.setItem('nfc_manual_checkin', val ? 'true' : 'false');
    showToast(val ? 'เปิดโหมดปุ่มเช็คชื่อแทนในปฏิทินรายวันแล้ว' : 'ปิดโหมดปุ่มเช็คชื่อแทนแล้ว', 'info');
  };

  const handleManualAttendance = async (student, dateStr, action) => {
    try {
      const sb = getSupabase();
      const isoIn = `${dateStr}T07:15:00+07:00`;
      const isoOut = `${dateStr}T16:30:00+07:00`;
      if (action === 'in') {
        const { error } = await sb.from('attendance').upsert(
          { student_id: student.id, work_date: dateStr, time_in: isoIn },
          { onConflict: 'student_id,work_date' }
        );
        if (error) throw error;
      } else {
        const { error } = await sb.from('attendance').upsert(
          { student_id: student.id, work_date: dateStr, time_in: isoIn, time_out: isoOut },
          { onConflict: 'student_id,work_date' }
        );
        if (error) throw error;
      }
      showToast(`บันทึก${action === 'in' ? 'เช็คเข้า' : 'เช็คครบเข้า-ออก'}ให้ ${student.full_name} แล้ว`, 'success');
      loadMonthAttendance();
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + err.message, 'error');
    }
  };

  // Fast NFC (Auto-queue unpaired students + live auto-fill from Velxio/ESP32)
  const [unknownScans, setUnknownScans] = useState([]);
  const [pairStuId, setPairStuId] = useState('');
  const [pairUid, setPairUid] = useState('');
  const [unpairedOnly, setUnpairedOnly] = useState(true);
  const [autoPairOnTap, setAutoPairOnTap] = useState(false);

  const unpairedStudents = useMemo(() => students.filter((s) => !s.card_uid), [students]);
  const fastNfcList = useMemo(() => (unpairedOnly ? unpairedStudents : students), [unpairedOnly, unpairedStudents, students]);
  const selectedPairStudent = useMemo(() => students.find((s) => s.id === pairStuId) || null, [students, pairStuId]);

  // Auto-select the first unpaired student whenever entering Fast NFC or after pairing!
  useEffect(() => {
    if (subTab !== 'fast-nfc') return;
    const existsInList = fastNfcList.some((s) => s.id === pairStuId);
    if (!existsInList) {
      setPairStuId(fastNfcList[0]?.id || '');
    }
  }, [subTab, fastNfcList, pairStuId]);

  // Auto-fill UID when an unknown card is tapped in Velxio or ESP32 while on Fast NFC tab!
  useEffect(() => {
    if (!latestUnknownScan?.card_uid) return;
    if (subTab === 'fast-nfc') {
      const uid = latestUnknownScan.card_uid.toUpperCase();
      setPairUid(uid);
      loadUnknownScans();
      if (autoPairOnTap && pairStuId) {
        handleQuickPair(uid);
      } else {
        showToast(`รับสัญญาณบัตรใหม่จากเครื่องอ่าน: ${uid}`, 'info', 2500);
      }
    }
  }, [latestUnknownScan?.id]);

  // Backup & Cleanup
  const [cloudBackups, setCloudBackups] = useState([]);
  const [restoreData, setRestoreData] = useState(null);
  const [restoreFileName, setRestoreFileName] = useState('');
  const [purgeBefore, setPurgeBefore] = useState('');
  const [cohortYear, setCohortYear] = useState('');
  const [cohortClass, setCohortClass] = useState('');

  // Supabase & Local Server (Hybrid / Plan B) config
  const initCfg = getSbConfig();
  const [cfgUrl, setCfgUrl] = useState(initCfg.url);
  const [cfgKey, setCfgKey] = useState(initCfg.key);
  const [cfgMode, setCfgMode] = useState(initCfg.mode || 'auto');
  const [cfgLocalUrl, setCfgLocalUrl] = useState(initCfg.localUrl || 'http://localhost:3001');
  const [localHealth, setLocalHealth] = useState(null);
  const [syncBusy, setSyncBusy] = useState(false);

  const handleCheckLocalHealth = async (url = cfgLocalUrl) => {
    const res = await checkLocalServerHealth(url);
    setLocalHealth(res);
    if (res.ok) {
      showToast(`เชื่อมต่อ Local SQLite สำเร็จ (นักเรียน ${res.counts?.students ?? 0} คน, รอซิงค์ ${res.counts?.pendingSync ?? 0})`, 'success');
    } else {
      showToast(`เชื่อมต่อ Local Server ไม่ได้: ${res.error}`, 'warning');
    }
  };

  const handleMirrorToLocal = async () => {
    setSyncBusy(true);
    try {
      const health = await checkLocalServerHealth(cfgLocalUrl);
      if (!health.ok) throw new Error('กรุณารัน npm.cmd run local บนคอมพิวเตอร์ก่อน');
      const res = await mirrorSupabaseToLocal(getCloudSupabase(), fetchAllRows);
      showToast(`คัดลอกข้อมูลจาก Supabase ลงคอมแล้ว (${res.studentCount} คน + ${res.settingsCount} ตั้งค่า) พร้อมใช้แผน 2!`, 'success', 5000);
      handleCheckLocalHealth(cfgLocalUrl);
    } catch (err) {
      showToast('สำรองข้อมูลลงคอมไม่สำเร็จ: ' + err.message, 'error');
    } finally {
      setSyncBusy(false);
    }
  };

  const handleManualSyncUp = async () => {
    setSyncBusy(true);
    try {
      const res = await syncLocalQueueToSupabase(getCloudSupabase());
      if (res.total === 0) {
        showToast('ไม่มีข้อมูลค้างซิงค์ในคอมพิวเตอร์', 'info');
      } else {
        showToast(`ซิงค์ขึ้น Supabase สำเร็จ ${res.synced}/${res.total} รายการ`, res.failed ? 'warning' : 'success');
      }
      handleCheckLocalHealth(cfgLocalUrl);
    } catch (err) {
      showToast('ซิงค์ขึ้น Supabase ไม่สำเร็จ: ' + err.message, 'error');
    } finally {
      setSyncBusy(false);
    }
  };

  const loadMonthAttendance = async () => {
    const y = calDate.getFullYear();
    const m = calDate.getMonth();
    const startStr = `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const lastDay = new Date(y, m + 1, 0).getDate();
    const endStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    try {
      const rows = await fetchAllRows(
        'attendance',
        'id, student_id, work_date, time_in, time_out',
        'work_date',
        true,
        (q) => q.gte('work_date', startStr).lte('work_date', endStr)
      );
      setCalAttendance(rows);
    } catch (err) {
      showToast('โหลดปฏิทินไม่สำเร็จ: ' + err.message, 'error');
    }
  };

  const loadUnknownScans = async () => {
    const sb = getSupabase();
    const { data } = await sb.from('unknown_scans').select('*').order('scanned_at', { ascending: false }).limit(20);
    setUnknownScans(data || []);
  };

  const loadCloudBackups = async () => {
    const sb = getSupabase();
    const { data } = await sb
      .from('system_backups')
      .select('id, backup_date, student_count, attendance_count, file_size_kb, created_at')
      .order('backup_date', { ascending: false })
      .limit(30);
    setCloudBackups(data || []);
  };

  useEffect(() => {
    if (!adminUser) return;
    if (subTab === 'calendar') loadMonthAttendance();
    if (subTab === 'fast-nfc') loadUnknownScans();
    if (subTab === 'backup') loadCloudBackups();
  }, [adminUser, subTab, calDate]);

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setLoginBusy(true);
    try {
      await onAdminLogin(email.trim(), password);
    } finally {
      setLoginBusy(false);
    }
  };

  // Unique filter values
  const years = useMemo(() => [...new Set(students.map((s) => s.academic_year).filter(Boolean))].sort().reverse(), [students]);
  const classes = useMemo(() => [...new Set(students.map((s) => s.class_level).filter(Boolean))].sort(), [students]);
  const depts = useMemo(() => [...new Set(students.map((s) => s.department).filter(Boolean))].sort(), [students]);

  const cohortStudents = useMemo(
    () =>
      students.filter((s) => {
        if (filterYear && String(s.academic_year) !== String(filterYear)) return false;
        if (filterClass && s.class_level !== filterClass) return false;
        if (filterDept && s.department !== filterDept) return false;
        return true;
      }),
    [students, filterYear, filterClass, filterDept]
  );

  // Calendar stats & cells
  const calData = useMemo(() => {
    const y = calDate.getFullYear();
    const m = calDate.getMonth();
    const firstDay = new Date(y, m, 1).getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const cohortIds = new Set(cohortStudents.map((s) => s.id));
    const byDate = {};
    const inMins = [];
    const outMins = [];

    calAttendance.forEach((a) => {
      if (!cohortIds.has(a.student_id)) return;
      if (!byDate[a.work_date]) byDate[a.work_date] = [];
      byDate[a.work_date].push(a);
      const im = parseMinutes(a.time_in);
      const om = parseMinutes(a.time_out);
      if (im !== null) inMins.push(im);
      if (om !== null) outMins.push(om);
    });

    const cells = [];
    let activeDays = 0;
    let rateSum = 0;
    for (let i = 0; i < firstDay; i++) cells.push({ empty: true, key: `e-${i}` });
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dow = new Date(y, m, d).getDay();
      const recs = byDate[dateStr] || [];
      const rate = cohortStudents.length > 0 ? Math.round((recs.length / cohortStudents.length) * 100) : 0;
      if (recs.length > 0) {
        activeDays++;
        rateSum += rate;
      }
      cells.push({
        day: d,
        dateStr,
        dow,
        isWeekend: dow === 0 || dow === 6,
        holidayName: holidays.find((h) => h.date === dateStr)?.name || null,
        isToday: dateStr === getTodayStr(),
        recs,
        rate,
        key: dateStr,
      });
    }

    const fmtAvg = (arr) => {
      if (!arr.length) return '--:-- น.';
      const avg = Math.round(arr.reduce((a, b) => a + b, 0) / arr.length);
      return `${String(Math.floor(avg / 60)).padStart(2, '0')}:${String(avg % 60).padStart(2, '0')} น.`;
    };

    return {
      cells,
      activeDays,
      avgRate: activeDays ? Math.round(rateSum / activeDays) : 0,
      avgIn: fmtAvg(inMins),
      avgOut: fmtAvg(outMins),
      byDate,
    };
  }, [calDate, calAttendance, cohortStudents, holidays]);

  // Filtered + paginated students
  const filteredStudents = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) =>
      [s.student_code, s.full_name, s.class_level, s.department, s.card_uid, s.username]
        .some((v) => String(v || '').toLowerCase().includes(q))
    );
  }, [students, searchQ]);

  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / PAGE_SIZE));
  const pagedStudents = filteredStudents.slice((stuPage - 1) * PAGE_SIZE, stuPage * PAGE_SIZE);

  // 1-Click Inline Photo Upload directly from Student List
  const handleInlinePhotoUpload = async (student, file) => {
    if (!file || !student?.student_code) return;
    setPhotoBusyId(student.id);
    try {
      const url = await uploadStudentPhoto(student.student_code, file);
      const sb = getSupabase();
      const { error } = await sb.from('students').update({ photo_url: url }).eq('id', student.id);
      if (error) throw error;
      showToast(`อัปเดตรูปของ ${student.full_name} เรียบร้อยแล้ว`, 'success');
      onReloadStudents();
    } catch (err) {
      showToast('อัปโหลดรูปไม่สำเร็จ: ' + err.message, 'error');
    } finally {
      setPhotoBusyId(null);
    }
  };

  // Upload photo inside Add/Edit Student Modal
  const handleModalPhotoUpload = async (file) => {
    if (!file) return;
    const code = (editModal?.student_code || '').trim();
    if (!code) return showToast('กรุณากรอกรหัสนักเรียนก่อนอัปโหลดรูป', 'warning');
    setPhotoBusyId('modal');
    try {
      const url = await uploadStudentPhoto(code, file);
      setEditModal((prev) => ({ ...prev, photo_url: url }));
      showToast('อัปโหลดรูปสำเร็จ (กดบันทึกเพื่อยืนยัน)', 'success');
    } catch (err) {
      showToast('อัปโหลดรูปไม่สำเร็จ: ' + err.message, 'error');
    } finally {
      setPhotoBusyId(null);
    }
  };

  // Student Save (Add / Edit)
  const handleSaveStudent = async (e) => {
    e.preventDefault();
    const sb = getSupabase();
    const payload = {
      student_code: editModal.student_code.trim(),
      full_name: editModal.full_name.trim(),
      academic_year: editModal.academic_year || '2569',
      class_level: editModal.class_level || '',
      department: editModal.department || '',
      card_uid: editModal.card_uid ? editModal.card_uid.trim().toUpperCase() : null,
      photo_url: editModal.photo_url ? editModal.photo_url.trim() : null,
      username: (editModal.username || editModal.student_code).trim(),
      password_plain: editModal.password_plain || '123456',
    };
    try {
      const { error } = editModal.id
        ? await sb.from('students').update(payload).eq('id', editModal.id)
        : await sb.from('students').insert(payload);
      if (error) throw error;
      showToast(editModal.id ? 'อัปเดตข้อมูลนักเรียนแล้ว' : 'เพิ่มนักเรียนเรียบร้อยแล้ว', 'success');
      setEditModal(null);
      onReloadStudents();
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + err.message, 'error');
    }
  };

  const handleDeleteStudent = async (s) => {
    const ok = await showConfirm({
      title: 'ลบข้อมูลนักเรียน',
      message: `ต้องการลบ "${s.full_name}" (${s.student_code}) และประวัติการสแกนทั้งหมดใช่หรือไม่?`,
      confirmText: 'ลบข้อมูล',
      confirmType: 'danger',
    });
    if (!ok) return;
    const sb = getSupabase();
    const { error } = await sb.from('students').delete().eq('id', s.id);
    if (error) return showToast('ลบไม่สำเร็จ: ' + error.message, 'error');
    showToast('ลบข้อมูลนักเรียนแล้ว', 'success');
    onReloadStudents();
  };

  // Fast Pair NFC (auto-advances to next unpaired student!)
  const handleQuickPair = async (overrideUid) => {
    const uidToBind = (typeof overrideUid === 'string' ? overrideUid : pairUid).trim().toUpperCase();
    if (!pairStuId || !uidToBind) return showToast('กรุณาเลือกนักเรียนและระบุ UID บัตร', 'warning');
    const sb = getSupabase();
    const { data, error } = await sb.rpc('quick_pair_nfc', {
      p_student_id: pairStuId,
      p_card_uid: uidToBind,
    });
    if (error) return showToast(error.message, 'error');
    if (data && !data.success) return showToast(data.message || 'ผูกบัตรไม่สำเร็จ', 'error');
    const pairedName = selectedPairStudent?.full_name || '';
    showToast(`ผูกบัตร ${uidToBind} ให้ ${pairedName} เรียบร้อยแล้ว!`, 'success');
    setPairUid('');
    // Advance immediately to next student in queue
    const curIdx = fastNfcList.findIndex((s) => s.id === pairStuId);
    const nextStu = fastNfcList[curIdx + 1] || fastNfcList.find((s) => s.id !== pairStuId);
    setPairStuId(nextStu?.id || '');
    onReloadStudents();
    loadUnknownScans();
  };

  const stepFastNfcStudent = (delta) => {
    if (!fastNfcList.length) return;
    const curIdx = fastNfcList.findIndex((s) => s.id === pairStuId);
    const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + fastNfcList.length) % fastNfcList.length;
    setPairStuId(fastNfcList[nextIdx].id);
  };

  // Full Paginated JSON Backup (handles 2,000+ students & all attendance!)
  const createFullBackupObject = async () => {
    const allStu = await fetchAllRows('students', '*', 'student_code', true);
    const allAtt = await fetchAllRows('attendance', '*', 'work_date', false);
    return {
      export_date: new Date().toISOString(),
      backup_date: getTodayStr(),
      total_students: allStu.length,
      total_attendance: allAtt.length,
      students: allStu,
      attendance: allAtt,
    };
  };

  const handleDownloadBackupJSON = async () => {
    showToast('กำลังดึงข้อมูลทั้งหมดเพื่อสำรอง...', 'info');
    try {
      const payload = await createFullBackupObject();
      downloadBlob(
        JSON.stringify(payload, null, 2),
        `NFC_Backup_${getTodayStr()}.json`,
        'application/json;charset=utf-8'
      );
      showToast(`ดาวน์โหลดสำรองข้อมูลสำเร็จ (${payload.total_students} คน, ${payload.total_attendance} แถว)`, 'success');
    } catch (err) {
      showToast('สำรองข้อมูลไม่สำเร็จ: ' + err.message, 'error');
    }
  };

  const handleCloudBackup = async () => {
    showToast('กำลังบันทึกสแนปช็อตขึ้น Supabase...', 'info');
    try {
      const payload = await createFullBackupObject();
      const jsonStr = JSON.stringify(payload);
      const sb = getSupabase();
      const { error } = await sb.from('system_backups').insert({
        backup_date: getTodayStr(),
        backup_type: 'manual',
        student_count: payload.total_students,
        attendance_count: payload.total_attendance,
        file_size_kb: Math.round((jsonStr.length / 1024) * 10) / 10,
        backup_data: payload,
      });
      if (error) throw error;
      showToast('สำรองข้อมูลขึ้น Supabase เรียบร้อยแล้ว!', 'success');
      loadCloudBackups();
    } catch (err) {
      showToast('สำรองขึ้นคลาวด์ไม่สำเร็จ: ' + err.message, 'error');
    }
  };

  const handleExportCSV = async () => {
    showToast('กำลังสร้างไฟล์ CSV ทั้งหมด...', 'info');
    try {
      const att = await fetchAllRows(
        'attendance',
        'work_date, time_in, time_out, students(student_code, full_name, academic_year, class_level, department, card_uid)',
        'work_date',
        false
      );
      let csv = '\uFEFFวันที่,รหัสนักเรียน,ชื่อ-นามสกุล,ปีการศึกษา,ระดับชั้น,แผนก,เวลาเข้า,เวลาออก,ระยะเวลา,สถานะ,NFC UID\n';
      att.forEach((r) => {
        const s = r.students || {};
        const st = r.time_in && r.time_out ? 'มาครบ' : r.time_in ? 'เฉพาะเข้า' : 'ขาด';
        csv += [
          r.work_date, s.student_code || '', s.full_name || '', s.academic_year || '',
          s.class_level || '', s.department || '',
          r.time_in ? fmtTime(r.time_in) : '-', r.time_out ? fmtTime(r.time_out) : '-',
          calcDuration(r.time_in, r.time_out), st, s.card_uid || '',
        ].map(csvCell).join(',') + '\n';
      });
      downloadBlob(csv, `NFC_Attendance_${getTodayStr()}.csv`, 'text/csv;charset=utf-8');
      showToast(`ส่งออก CSV สำเร็จ (${att.length} แถว)`, 'success');
    } catch (err) {
      showToast('ส่งออก CSV ไม่สำเร็จ: ' + err.message, 'error');
    }
  };

  const handleRestoreFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoreFileName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const json = JSON.parse(ev.target.result);
        if (!Array.isArray(json.students) && !Array.isArray(json.attendance)) {
          throw new Error('ไฟล์ต้องมี array students หรือ attendance');
        }
        setRestoreData(json);
        showToast(`ตรวจสอบไฟล์สำเร็จ: นักเรียน ${json.students?.length || 0} คน`, 'success');
      } catch (err) {
        setRestoreData(null);
        showToast('ไฟล์ JSON ไม่ถูกต้อง: ' + err.message, 'error');
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleExecuteRestore = async (mode) => {
    if (!restoreData) return;
    const isReplace = mode === 'replace';
    const ok = await showConfirm({
      title: isReplace ? 'ยืนยันเขียนทับข้อมูลเดิมทั้งหมด' : 'ยืนยันผสานข้อมูลสำรอง',
      message: isReplace
        ? 'ระบบจะดาวน์โหลดไฟล์สำรองข้อมูลปัจจุบันลงเครื่องอัตโนมัติก่อน จากนั้นจะล้างประวัติเดิมและนำเข้าข้อมูลจากไฟล์นี้ทั้งหมด'
        : 'ระบบจะอัปเดตและเพิ่มข้อมูลใหม่จากไฟล์สำรอง โดยไม่ลบข้อมูลเก่าที่มีอยู่',
      confirmText: isReplace ? 'สำรองก่อนแล้วเขียนทับ' : 'เริ่มผสานข้อมูล',
      confirmType: isReplace ? 'danger' : 'upload',
    });
    if (!ok) return;

    try {
      const sb = getSupabase();
      // Safety guard: always auto-download current data before destructive replace
      if (isReplace) {
        const safetySnap = await createFullBackupObject();
        downloadBlob(
          JSON.stringify(safetySnap, null, 2),
          `AUTO_SAFETY_BEFORE_RESTORE_${getTodayStr()}.json`,
          'application/json;charset=utf-8'
        );
        const { error: delErr } = await sb.from('attendance').delete().neq('id', '00000000-0000-0000-0000-000000000000');
        if (delErr) throw delErr;
      }

      const stus = (restoreData.students || []).map(({ attendance, total_days, ...rest }) => rest);
      for (let i = 0; i < stus.length; i += 100) {
        const { error } = await sb.from('students').upsert(stus.slice(i, i + 100), { onConflict: 'student_code' });
        if (error) throw error;
      }

      const atts = (restoreData.attendance || []).map(({ students: _s, ...rest }) => rest);
      for (let i = 0; i < atts.length; i += 100) {
        const { error } = await sb.from('attendance').upsert(atts.slice(i, i + 100), { onConflict: 'student_id,work_date' });
        if (error) throw error;
      }

      showToast(`กู้คืนข้อมูลสำเร็จ! (${stus.length} คน, ${atts.length} ประวัติ)`, 'success');
      onReloadStudents();
      loadMonthAttendance();
    } catch (err) {
      showToast('กู้คืนข้อมูลไม่สำเร็จ: ' + err.message, 'error', 6000);
    }
  };

  const handlePurgeOldAttendance = async () => {
    if (!purgeBefore) return showToast('กรุณาเลือกวันที่สิ้นสุดก่อนลบ', 'warning');
    const ok = await showConfirm({
      title: 'ล้างประวัติการเช็คชื่อเก่า',
      message: `ระบบจะสำรองไฟล์ JSON ลงเครื่องให้อัตโนมัติก่อน แล้วลบประวัติก่อนวันที่ ${purgeBefore} เพื่อประหยัดพื้นที่`,
      confirmText: 'สำรองและลบ',
      confirmType: 'danger',
    });
    if (!ok) return;
    try {
      await handleDownloadBackupJSON();
      const sb = getSupabase();
      const { data, error } = await sb.rpc('purge_old_attendance', { p_before_date: purgeBefore, p_academic_year: null });
      if (error) throw error;
      showToast(`ล้างประวัติเก่าเรียบร้อย (${data?.deleted_count ?? 0} แถว)`, 'success');
      loadMonthAttendance();
    } catch (err) {
      showToast('ล้างข้อมูลไม่สำเร็จ: ' + err.message, 'error');
    }
  };

  const handlePurgeCohort = async () => {
    if (!cohortYear && !cohortClass) return showToast('กรุณาระบุปีการศึกษาหรือระดับชั้นที่ต้องการลบ', 'warning');
    const ok = await showConfirm({
      title: 'ลบข้อมูลนักเรียนรุ่นเก่า',
      message: `ระบบจะสำรองไฟล์ JSON ลงเครื่องให้อัตโนมัติก่อน แล้วลบนักเรียน [ปี: ${cohortYear || 'ทั้งหมด'} / ชั้น: ${cohortClass || 'ทั้งหมด'}]`,
      confirmText: 'สำรองและลบรุ่นนี้',
      confirmType: 'danger',
    });
    if (!ok) return;
    try {
      await handleDownloadBackupJSON();
      const sb = getSupabase();
      const { data, error } = await sb.rpc('bulk_delete_cohort', {
        p_academic_year: cohortYear || null,
        p_class_level: cohortClass || null,
        p_department: null,
      });
      if (error) throw error;
      showToast(`ลบรุ่นนักเรียนเรียบร้อย (${data?.deleted_count ?? 0} คน)`, 'success');
      onReloadStudents();
    } catch (err) {
      showToast('ลบรุ่นไม่สำเร็จ: ' + err.message, 'error');
    }
  };

  if (!adminUser) {
    return (
      <div className="max-w-md mx-auto py-8">
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200 dark:border-slate-800 shadow-sm space-y-5">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 dark:bg-teal-950 text-white dark:text-teal-400 flex items-center justify-center">
              <ShieldCheck className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">เข้าสู่ระบบผู้ดูแล (Admin)</h2>
            <p className="text-xs text-slate-500">ล็อกอินด้วยบัญชี Supabase Auth เพื่อจัดการข้อมูลและฐานข้อมูล</p>
          </div>
          <form onSubmit={handleLoginSubmit} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold mb-1">อีเมลผู้ดูแลระบบ</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@school.ac.th"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">รหัสผ่าน</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-3 rounded-xl bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-700 text-white font-bold text-sm cursor-pointer disabled:opacity-60"
            >
              {loginBusy ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ Admin'}
            </button>
          </form>

          {/* Quick Auto-Failover / Plan B Switcher right on Login Card */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">
                โหมดปัจจุบัน: <b className="text-slate-800 dark:text-slate-200">{cfgMode === 'auto' ? '⚡ อัตโนมัติ (Cloud + คอมพยุงกันเอง)' : cfgMode === 'local' ? '💻 Local เท่านั้น (แผน 2)' : '☁ Supabase Cloud เท่านั้น'}</b>
              </span>
              <button
                type="button"
                onClick={() => {
                  const next = cfgMode === 'auto' ? 'local' : 'auto';
                  setCfgMode(next);
                  resetSupabaseClient(undefined, undefined, next, cfgLocalUrl);
                  if (next === 'local') {
                    setEmail('admin@local');
                    setPassword('admin1234');
                  } else {
                    setEmail('');
                    setPassword('');
                  }
                  showToast(
                    next === 'auto'
                      ? 'สลับเป็นโหมดอัตโนมัติ (Cloud + คอมพยุงกันเอง) แล้ว — ล็อกอินได้ทั้งบัญชี Supabase หรือ admin@local'
                      : 'สลับเป็นโหมด Local เท่านั้นแล้ว (admin@local / admin1234)',
                    'info'
                  );
                  onConfigChanged();
                }}
                className="text-teal-600 dark:text-teal-400 font-bold hover:underline cursor-pointer flex-none"
              >
                {cfgMode === 'auto' ? 'บังคับใช้ Local เท่านั้น' : 'ใช้โหมดอัตโนมัติ (แนะนำ)'}
              </button>
            </div>
            <p className="text-[10px] text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 px-2.5 py-1.5 rounded-xl">
              {cfgMode === 'auto'
                ? <>ล็อกอินด้วยบัญชี <b>Supabase</b> ตามปกติ (หากเน็ตล่ม ระบบจะสลับไปใช้คอมพยุงให้อัตโนมัติ หรือพิมพ์ <b>admin@local</b> / <b>admin1234</b> เมื่อรัน <code className="font-mono">npm.cmd run dev</code>)</>
                : <>รหัสเริ่มต้น Local Admin: <b>admin@local</b> / <b>admin1234</b> (ต้องรัน <code className="font-mono">npm.cmd run dev</code> หรือ <code className="font-mono">npm.cmd run local</code>)</>}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Admin Sub-Navbar */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
        <div>
          <h2 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-600" />
            แผงควบคุมระบบแอดมิน
          </h2>
          <p className="text-[11px] text-slate-500">เข้าสู่ระบบในชื่อ: {adminUser.email}</p>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-1 lg:pb-0 custom-scroll">
          {ADMIN_TABS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`flex-none px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                subTab === id
                  ? 'bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={onOpenQrScanner}
            className="flex-none px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 flex items-center gap-1.5 cursor-pointer"
          >
            <QrCode className="w-3.5 h-3.5" /> สแกน QR สำรอง
          </button>
          <button
            type="button"
            onClick={onAdminLogout}
            className="flex-none px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 flex items-center gap-1 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> ออก
          </button>
        </div>
      </div>

      {/* Sub-Tab 1: Calendar Dashboard */}
      {subTab === 'calendar' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 p-4 rounded-3xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <CustomSelect
                className="w-36"
                value={filterYear}
                onChange={setFilterYear}
                options={[{ value: '', label: 'ทุกปีการศึกษา' }, ...years.map((y) => ({ value: y, label: `ปี ${y}` }))]}
              />
              <CustomSelect
                className="w-36"
                value={filterClass}
                onChange={setFilterClass}
                options={[{ value: '', label: 'ทุกระดับชั้น' }, ...classes.map((c) => ({ value: c, label: c }))]}
              />
              <CustomSelect
                className="w-44"
                value={filterDept}
                onChange={setFilterDept}
                options={[{ value: '', label: 'ทุกแผนกวิชา' }, ...depts.map((d) => ({ value: d, label: d }))]}
              />
              <button type="button" onClick={loadMonthAttendance} className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => setCalDate(new Date(calDate.getFullYear(), calDate.getMonth() - 1, 1))} className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer"><ChevronLeft className="w-4 h-4" /></button>
              <span className="text-sm font-bold px-2">{THAI_MONTHS_FULL[calDate.getMonth()]} {calDate.getFullYear() + 543}</span>
              <button type="button" onClick={() => setCalDate(new Date(calDate.getFullYear(), calDate.getMonth() + 1, 1))} className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer"><ChevronRight className="w-4 h-4" /></button>
            </div>
          </div>

          {/* 5 Summary Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              { label: 'นักเรียนในกลุ่ม', val: `${cohortStudents.length} คน` },
              { label: 'วันที่มีการสแกน', val: `${calData.activeDays} วัน` },
              { label: 'อัตรามาเรียนเฉลี่ย', val: `${calData.avgRate}%` },
              { label: 'เวลาเข้าเฉลี่ย', val: calData.avgIn },
              { label: 'เวลาออกเฉลี่ย', val: calData.avgOut },
            ].map((m) => (
              <div key={m.label} className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 text-center">
                <div className="text-[11px] text-slate-500">{m.label}</div>
                <div className="text-lg font-extrabold text-slate-900 dark:text-white mt-1">{m.val}</div>
              </div>
            ))}
          </div>

          {/* Calendar Grid */}
          <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 overflow-x-auto custom-scroll">
            <div className="min-w-[620px]">
              <div className="grid grid-cols-7 gap-1.5 text-center font-bold text-xs py-2 bg-slate-50 dark:bg-slate-800/70 rounded-xl mb-2">
                {THAI_DAYS.map((d, i) => (
                  <span key={d} className={i === 0 ? 'text-rose-500' : i === 6 ? 'text-blue-500' : ''}>{d}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {calData.cells.map((c) =>
                  c.empty ? (
                    <div key={c.key} className="min-h-[82px]" />
                  ) : (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => setRosterDate(c.dateStr)}
                      className={`min-h-[82px] p-2 rounded-2xl border text-left flex flex-col justify-between transition cursor-pointer ${
                        c.isToday
                          ? 'border-teal-500 ring-1 ring-teal-300 bg-teal-50/30 dark:bg-teal-950/40'
                          : c.isWeekend
                          ? 'border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40'
                          : 'border-slate-200 dark:border-slate-800 hover:border-teal-400'
                      }`}
                    >
                      <span className={`text-xs font-extrabold ${c.dow === 0 ? 'text-rose-500' : c.dow === 6 ? 'text-blue-500' : ''}`}>{c.day}</span>
                      {c.recs.length > 0 ? (
                        <div className="space-y-1 w-full">
                          <div className="flex justify-between text-[10px] font-bold">
                            <span>มา {c.recs.length}/{cohortStudents.length}</span>
                            <span className={c.rate >= 85 ? 'text-emerald-600' : c.rate >= 70 ? 'text-amber-600' : 'text-rose-600'}>{c.rate}%</span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                            <div className={`h-full ${c.rate >= 85 ? 'bg-emerald-500' : c.rate >= 70 ? 'bg-amber-500' : 'bg-rose-500'}`} style={{ width: `${c.rate}%` }} />
                          </div>
                        </div>
                      ) : c.holidayName ? (
                        <span className="text-[9px] font-bold text-rose-600 dark:text-rose-400 truncate w-full">{c.holidayName}</span>
                      ) : (
                        <span className="text-[10px] text-slate-400">{c.isWeekend ? 'วันหยุด' : '-'}</span>
                      )}
                    </button>
                  )
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sub-Tab 1B: Reports & Pass/Fail Evaluation Center */}
      {subTab === 'reports' && (
        <ReportsCenter students={students} holidays={holidays} showToast={showToast} />
      )}

      {/* Sub-Tab 4A: School Tools (Custom Holidays, Grade Promotion, Optional Alerts) */}
      {subTab === 'school-tools' && (
        <SchoolToolsPanel
          students={students}
          holidays={holidays}
          onHolidaysChange={onHolidaysChange}
          notifyConfig={notifyConfig}
          onNotifyConfigChange={onNotifyConfigChange}
          scanSchedule={scanSchedule}
          onScanScheduleChange={onScanScheduleChange}
          qrConfig={qrConfig}
          onQrConfigChange={onQrConfigChange}
          kioskOptions={kioskOptions}
          onKioskOptionsChange={onKioskOptionsChange}
          manualCheckinEnabled={manualCheckinEnabled}
          onToggleManualCheckin={handleToggleManualCheckin}
          onReloadStudents={onReloadStudents}
          showToast={showToast}
          showConfirm={showConfirm}
        />
      )}

      {/* Sub-Tab 4B: Admin-Only 3D ESP32 + PN532 Simulator (Lazy-loaded!) */}
      {subTab === 'lab3d' && (
        <Suspense fallback={<div className="py-16 text-center text-xs text-slate-400">กำลังโหลดโมเดล 3D ESP32 + PN532...</div>}>
          <Esp32Lab3D
            darkMode={darkMode}
            students={students}
            timeSim={timeSim}
            qrConfig={qrConfig}
            isAdmin={Boolean(adminUser)}
            onRunScan={onRunScan}
            onRunQrScan={onRunQrScan}
            onSetTimeSim={onSetTimeSim}
            onResetSimDay={onResetSimDay}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* Sub-Tab 2: Students Table (Paginated for 2,000+ Students) */}
      {subTab === 'students' && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => { setSearchQ(e.target.value); setStuPage(1); }}
                placeholder="ค้นหาชื่อ, รหัส, แผนก หรือ UID..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500 font-semibold">ทั้งหมด {filteredStudents.length} คน</span>
              <button
                type="button"
                onClick={() => setIdPrintOpen(true)}
                className="px-3.5 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" /> พิมพ์บัตร QR (A4)
              </button>
              <button
                type="button"
                onClick={() => setEditModal({ student_code: '', full_name: '', academic_year: '2569', class_level: '', department: '', card_uid: '', password_plain: '123456' })}
                className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> เพิ่มนักเรียน
              </button>
            </div>
          </div>

          {/* Modern Card-Style Student Rows with 1-Click Photo Edit */}
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {pagedStudents.map((s) => (
              <div
                key={s.id}
                className="py-3 px-2 sm:px-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 rounded-2xl transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  {/* Clickable Student Avatar to Upload/Change Photo in 1 Click */}
                  <label
                    title="คลิกเพื่อเปลี่ยนรูปนักเรียน"
                    className="relative group w-11 h-11 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center font-bold text-sm text-teal-600 dark:text-teal-400 flex-none cursor-pointer"
                  >
                    {photoBusyId === s.id ? (
                      <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
                    ) : s.photo_url ? (
                      <img src={s.photo_url} alt={s.full_name} className="w-full h-full object-cover" />
                    ) : (
                      (s.full_name || 'S').charAt(0)
                    )}
                    <span className="absolute inset-0 bg-slate-900/55 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white">
                      <Camera className="w-4 h-4" />
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={photoBusyId === s.id}
                      onChange={(e) => {
                        handleInlinePhotoUpload(s, e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900 dark:text-white">{s.full_name}</span>
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {s.student_code}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-lg bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-300">
                        ปี {s.academic_year || '2569'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {s.class_level || '-'} {s.department ? `• ${s.department}` : ''}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2 flex-none">
                  {s.card_uid ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-mono text-xs font-bold">
                      <CreditCard className="w-3.5 h-3.5" />
                      {s.card_uid}
                    </span>
                  ) : (
                    <span className="px-3 py-1 rounded-xl bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 text-xs font-semibold">
                      ยังไม่ผูกบัตร
                    </span>
                  )}
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => setEditModal({ ...s })} title="แก้ไข" className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-teal-600 cursor-pointer"><Edit3 className="w-4 h-4" /></button>
                    <button type="button" onClick={() => handleDeleteStudent(s)} title="ลบ" className="p-2 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950 text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs">
              <span className="text-slate-500">หน้า {stuPage} จาก {totalPages}</span>
              <div className="flex gap-1.5">
                <button type="button" disabled={stuPage <= 1} onClick={() => setStuPage((p) => p - 1)} className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer">ก่อนหน้า</button>
                <button type="button" disabled={stuPage >= totalPages} onClick={() => setStuPage((p) => p + 1)} className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer">ถัดไป</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 3: Fast NFC Pairing (Auto-Queue Unpaired Students + Velxio Live Auto-Fill) */}
      {subTab === 'fast-nfc' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm sm:text-base flex items-center gap-2 text-slate-900 dark:text-white">
                  <Zap className="w-4 h-4 text-amber-500" />
                  ผูกบัตร NFC ด่วน (เลือกคนยังไม่ผูกให้อัตโนมัติ)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  ยังไม่ผูกบัตร <b className="text-amber-600">{unpairedStudents.length} คน</b> • ผูกแล้ว <b className="text-emerald-600">{students.length - unpairedStudents.length} คน</b>
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setUnpairedOnly(true)}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold transition cursor-pointer ${
                    unpairedOnly ? 'bg-amber-100 text-amber-800 border border-amber-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  ยังไม่ผูก ({unpairedStudents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setUnpairedOnly(false)}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold transition cursor-pointer ${
                    !unpairedOnly ? 'bg-teal-100 text-teal-800 border border-teal-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  ทั้งหมด ({students.length})
                </button>
              </div>
            </div>

            {/* Active Target Student Queue Banner */}
            {selectedPairStudent ? (
              <div className="p-4 rounded-2xl bg-gradient-to-r from-teal-50 to-emerald-50 dark:from-teal-950/60 dark:to-emerald-950/40 border border-teal-200 dark:border-teal-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-teal-700 dark:text-teal-300">
                    คิวปัจจุบันที่กำลังจะผูกบัตร
                  </span>
                  <div className="text-base font-extrabold text-slate-900 dark:text-white truncate mt-0.5">
                    {selectedPairStudent.full_name}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                    {selectedPairStudent.student_code} • {selectedPairStudent.class_level || '-'} {selectedPairStudent.department ? `(${selectedPairStudent.department})` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1 flex-none">
                  <button type="button" onClick={() => stepFastNfcStudent(-1)} title="คนก่อนหน้า" className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 hover:bg-teal-50 cursor-pointer">
                    <ChevronLeft className="w-4 h-4 text-teal-700 dark:text-teal-300" />
                  </button>
                  <button type="button" onClick={() => stepFastNfcStudent(1)} title="ข้ามไปคนถัดไป" className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 hover:bg-teal-50 cursor-pointer">
                    <ChevronRight className="w-4 h-4 text-teal-700 dark:text-teal-300" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 flex-none" />
                นักเรียนทุกคนผูกบัตร NFC ครบหมดแล้ว! (กดสลับเป็น "ทั้งหมด" ด้านบนหากต้องการเปลี่ยนบัตรเดิม)
              </div>
            )}

            {/* Modern Searchable Student Picker */}
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                เปลี่ยน/ค้นหานักเรียนด้วยตนเอง:
              </label>
              <StudentPicker
                students={fastNfcList}
                value={pairStuId}
                valueKey="id"
                onChange={(idVal) => setPairStuId(idVal)}
                placeholder={unpairedOnly ? 'เลือกนักเรียนที่ยังไม่ได้ผูกบัตร...' : 'เลือกนักเรียนทั้งหมด...'}
                emptyText={unpairedOnly ? 'ไม่มีนักเรียนที่ยังไม่ได้ผูกบัตรแล้ว' : 'ไม่พบรายชื่อนักเรียน'}
              />
            </div>

            {/* UID Input + Live Auto-Pair Toggle */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-slate-600 dark:text-slate-300">
                  รหัสบัตร NFC (แตะบัตรบน Velxio/ESP32 จะเด้งมาใส่ช่องนี้อัตโนมัติ):
                </label>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={pairUid}
                  onChange={(e) => setPairUid(e.target.value.toUpperCase())}
                  placeholder="รอแตะบัตรใหม่ หรือคลิกจากรายการด้านขวา..."
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 font-mono uppercase text-sm font-bold text-teal-700 dark:text-teal-300 focus:ring-2 focus:ring-teal-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleQuickPair()}
                  disabled={!pairStuId || !pairUid.trim()}
                  className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-40 text-white font-bold shadow-xs transition cursor-pointer flex-none"
                >
                  ผูกบัตร & ไปคนถัดไป
                </button>
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoPairOnTap}
                  onChange={(e) => setAutoPairOnTap(e.target.checked)}
                  className="accent-teal-600 w-4 h-4"
                />
                <div>
                  <div className="font-bold text-amber-900 dark:text-amber-200">⚡ โหมดผูกบัตรต่อเนื่องอัตโนมัติ (Auto-Pair)</div>
                  <div className="text-[10px] text-amber-700 dark:text-amber-400">
                    เปิดไว้แล้วแตะบัตรที่เครื่องอ่านทีละใบ ระบบจะผูกให้คนในคิวและเลื่อนไปคนถัดไปทันทีโดยไม่ต้องกดปุ่ม
                  </div>
                </div>
              </label>
            </div>
          </div>

          {/* Right: Live Unknown Cards Pool */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 space-y-3 flex flex-col">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm">บัตรที่เพิ่งแตะแต่ยังไม่ลงทะเบียน</h3>
                <p className="text-[10px] text-slate-400">คลิกที่รหัสบัตรเพื่อนำมาใส่ช่องผูกทันที</p>
              </div>
              <button type="button" onClick={loadUnknownScans} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer" title="รีเฟรชรายการบัตร">
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-2 max-h-[340px] overflow-y-auto custom-scroll flex-1">
              {unknownScans.length === 0 ? (
                <div className="py-12 text-center text-slate-400">ยังไม่มีบัตรแปลกปลอม ลองแตะบัตรใหม่ที่เครื่องอ่าน</div>
              ) : (
                unknownScans.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => setPairUid(u.card_uid)}
                    className={`w-full p-3 rounded-2xl border flex items-center justify-between transition cursor-pointer ${
                      pairUid === u.card_uid
                        ? 'bg-teal-50 dark:bg-teal-950/70 border-teal-400'
                        : 'bg-slate-50 dark:bg-slate-800/70 hover:bg-teal-50/50 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <span className="font-mono font-bold text-sm text-teal-700 dark:text-teal-300">{u.card_uid}</span>
                    <span className="text-[11px] text-slate-400 font-mono">{fmtTime(u.scanned_at)} น.</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sub-Tab 4: Bulk Import (Lazy-loaded Excel / CSV / TSV / JSON / Photos) */}
      {subTab === 'bulk' && (
        <Suspense fallback={<div className="py-12 text-center text-xs text-slate-400">กำลังโหลดเครื่องมือนำเข้าข้อมูลชุดใหญ่...</div>}>
          <BulkImportPanel
            existingStudents={students}
            onImported={onReloadStudents}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* Sub-Tab 5: Backup, Restore & Cleanup */}
      {subTab === 'backup' && (
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button type="button" onClick={handleCloudBackup} className="p-4 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-between cursor-pointer">
              <div className="text-left">
                <div className="font-bold text-sm">สำรองขึ้น Supabase ตอนนี้</div>
                <div className="text-[11px] text-indigo-200">บันทึกสแนปช็อตรายวัน</div>
              </div>
              <CloudUpload className="w-6 h-6 text-indigo-200" />
            </button>
            <button type="button" onClick={handleDownloadBackupJSON} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-400 flex items-center justify-between cursor-pointer">
              <div className="text-left">
                <div className="font-bold text-sm">ดาวน์โหลดไฟล์สำรอง (.JSON)</div>
                <div className="text-[11px] text-slate-500">ดึงครบทุกหน้า รองรับ 2,000+ คน</div>
              </div>
              <Download className="w-6 h-6 text-teal-600" />
            </button>
            <button type="button" onClick={handleExportCSV} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-400 flex items-center justify-between cursor-pointer">
              <div className="text-left">
                <div className="font-bold text-sm">ส่งออกสถิติ Excel (.CSV)</div>
                <div className="text-[11px] text-slate-500">ภาษาไทยสมบูรณ์พร้อมเปิด Excel</div>
              </div>
              <FileDown className="w-6 h-6 text-emerald-600" />
            </button>
          </div>

          {/* Restore JSON Card */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-indigo-200 dark:border-indigo-900 space-y-3">
            <h3 className="font-bold text-sm flex items-center gap-2"><UploadCloud className="w-4 h-4 text-indigo-600" /> กู้คืนข้อมูลจากไฟล์สำรอง (.JSON)</h3>
            <div className="flex flex-wrap items-center gap-3">
              <label className="px-4 py-2 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold cursor-pointer">
                เลือกไฟล์ .JSON
                <input type="file" accept=".json" className="hidden" onChange={handleRestoreFileChange} />
              </label>
              <span className="text-slate-500">{restoreFileName || 'ยังไม่ได้เลือกไฟล์'}</span>
            </div>
            {restoreData && (
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex items-center gap-2 font-bold text-emerald-600">
                  <CheckCircle2 className="w-4 h-4" />
                  นักเรียน {restoreData.students?.length || 0} คน • ประวัติสแกน {restoreData.attendance?.length || 0} แถว
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => handleExecuteRestore('merge')} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer">
                    ผสานข้อมูล (Merge)
                  </button>
                  <button type="button" onClick={() => handleExecuteRestore('replace')} className="px-4 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold cursor-pointer">
                    สำรองอัตโนมัติแล้วเขียนทับ (Safe Replace)
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Cleanup / Free Space */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="font-bold text-sm flex items-center gap-2 text-rose-600"><Trash2 className="w-4 h-4" /> ล้างประวัติเช็คชื่อเก่า</h3>
              <input type="date" value={purgeBefore} onChange={(e) => setPurgeBefore(e.target.value)} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono" />
              <button type="button" onClick={handlePurgeOldAttendance} className="w-full py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer">สำรองและล้างประวัติก่อนวันที่เลือก</button>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="font-bold text-sm flex items-center gap-2 text-amber-600"><Layers className="w-4 h-4" /> ลบนักเรียนรุ่นที่จบการศึกษา</h3>
              <div className="grid grid-cols-2 gap-2">
                <input type="text" value={cohortYear} onChange={(e) => setCohortYear(e.target.value)} placeholder="ปีการศึกษา เช่น 2568" className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2" />
                <input type="text" value={cohortClass} onChange={(e) => setCohortClass(e.target.value)} placeholder="ระดับชั้น เช่น ปวช.3" className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2" />
              </div>
              <button type="button" onClick={handlePurgeCohort} className="w-full py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer">สำรองและลบรุ่นนี้</button>
            </div>
          </div>

          {/* Cloud Backup History */}
          {cloudBackups.length > 0 && (
            <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 space-y-2">
              <h3 className="font-bold text-sm">ประวัติสแนปช็อตบน Supabase ({cloudBackups.length} วันล่าสุด)</h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {cloudBackups.map((b) => (
                  <div key={b.id} className="py-2 flex items-center justify-between">
                    <span className="font-mono font-bold">{fmtDate(b.backup_date)}</span>
                    <span className="text-slate-500">{b.student_count} คน • {b.attendance_count} แถว • {b.file_size_kb} KB</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 6: Supabase + Local SQLite (Hybrid & Plan B Standalone) Config */}
      {subTab === 'config' && (
        <div className="space-y-5 max-w-2xl text-xs">
          {/* Mode Selector Card */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200 dark:border-slate-800 space-y-4">
            <div>
              <h3 className="font-bold text-sm sm:text-base flex items-center gap-2 text-slate-900 dark:text-white">
                <HardDrive className="w-4 h-4 text-teal-600" />
                โหมดฐานข้อมูล: Cloud / Hybrid (กันเน็ตหลุด) / Local จบในเครื่อง (แผน 2)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                ใช้ SQLite ฟรี 100% บนคอมพิวเตอร์ (`data/local_nfc.db`) ไม่ต้องลง XAMPP/Docker เปิดดูได้ด้วย DB Browser for SQLite
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {[
                { id: 'auto', title: '⚡ อัตโนมัติ (แนะนำ)', desc: 'ใช้ Supabase + คอมพยุงกันเองอัตโนมัติ อันหนึ่งล่มอีกอันรับช่วงต่อ พอฟื้นซิงค์กลับให้เอง' },
                { id: 'local', title: '💻 Local เท่านั้น (แผน 2)', desc: 'บังคับจบในเครื่อง 100% ไม่ง้อ Supabase / อินเทอร์เน็ตตลอดไป' },
                { id: 'cloud', title: '☁ Supabase เท่านั้น', desc: 'ใช้เฉพาะ Cloud (ปิดการเช็ค Local Server ในเครื่อง)' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setCfgMode(m.id)}
                  className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                    cfgMode === m.id
                      ? 'bg-teal-50 dark:bg-teal-950/60 border-teal-500 ring-2 ring-teal-500/20'
                      : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                  }`}
                >
                  <div className="font-bold text-slate-900 dark:text-white">{m.title}</div>
                  <div className="text-[10px] text-slate-500 mt-1 leading-relaxed">{m.desc}</div>
                </button>
              ))}
            </div>

            <div>
              <label className="block font-semibold mb-1">Local PC Server URL (รันด้วย <code className="font-mono">npm.cmd run local</code>)</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={cfgLocalUrl}
                  onChange={(e) => setCfgLocalUrl(e.target.value)}
                  placeholder="http://localhost:3001"
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono"
                />
                <button
                  type="button"
                  onClick={() => handleCheckLocalHealth(cfgLocalUrl)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold cursor-pointer flex-none"
                >
                  ทดสอบ Local Server
                </button>
              </div>
              {localHealth && (
                <div className={`mt-2 p-2.5 rounded-xl border text-[11px] ${
                  localHealth.ok
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                }`}>
                  {localHealth.ok ? (
                    <>
                      <b>✔ เชื่อมต่อ Local SQLite สำเร็จ!</b> นักเรียนในคอม: <b>{localHealth.counts?.students ?? 0} คน</b> • ประวัติ: <b>{localHealth.counts?.attendance ?? 0} แถว</b> • ค้างซิงค์ขึ้น Cloud: <b>{localHealth.counts?.pendingSync ?? 0} รายการ</b>
                      <div className="font-mono text-[10px] opacity-80 mt-0.5 truncate">ไฟล์ DB: {localHealth.dbPath}</div>
                    </>
                  ) : (
                    <>✘ ยังไม่พบ Local Server ({localHealth.error}) — เปิด Terminal แล้วรัน <code className="font-mono font-bold">npm.cmd run local</code></>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={syncBusy}
                onClick={handleMirrorToLocal}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                {syncBusy ? 'กำลังดำเนินการ...' : '1. ดึงข้อมูลจาก Supabase มาเก็บสำรองในคอม'}
              </button>
              <button
                type="button"
                disabled={syncBusy}
                onClick={handleManualSyncUp}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                2. ซิงค์คิว Offline จากคอมขึ้น Supabase ตอนนี้
              </button>
            </div>
          </div>

          {/* Supabase Cloud Credentials Card */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="font-bold text-sm">ตั้งค่าการเชื่อมต่อ Supabase Cloud</h3>
            <div>
              <label className="block font-semibold mb-1">Project URL</label>
              <input type="text" value={cfgUrl} onChange={(e) => setCfgUrl(e.target.value)} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Publishable / Anon Key</label>
              <input type="text" value={cfgKey} onChange={(e) => setCfgKey(e.target.value)} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono" />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  resetSupabaseClient(cfgUrl, cfgKey, cfgMode, cfgLocalUrl);
                  showToast(`บันทึกโหมด ${cfgMode.toUpperCase()} และการเชื่อมต่อเรียบร้อยแล้ว`, 'success');
                  onConfigChanged();
                }}
                className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold cursor-pointer"
              >
                บันทึกโหมดและการเชื่อมต่อ
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ok = await showConfirm({ title: 'คืนค่าเริ่มต้น', message: 'ต้องการคืนค่า URL, Key และโหมดกลับเป็นค่าเริ่มต้นใช่หรือไม่?', confirmType: 'warning' });
                  if (!ok) return;
                  resetSupabaseClient(null, null, 'auto', 'http://localhost:3001');
                  const def = getSbConfig();
                  setCfgUrl(def.url);
                  setCfgKey(def.key);
                  setCfgMode(def.mode);
                  setCfgLocalUrl(def.localUrl);
                  showToast('คืนค่าเริ่มต้นเรียบร้อย', 'success');
                  onConfigChanged();
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
              >
                คืนค่าเริ่มต้น
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Daily Roster Modal */}
      {rosterDate && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4" onClick={(e) => e.target === e.currentTarget && setRosterDate(null)}>
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full max-h-[80vh] flex flex-col border border-slate-200 dark:border-slate-800 overflow-hidden animate-scaleUp">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-bold text-sm">รายชื่อการมาเรียนวันที่ {fmtDate(rosterDate)}</h3>
              <button type="button" onClick={() => setRosterDate(null)} className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 overflow-y-auto custom-scroll divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {cohortStudents.map((s) => {
                const rec = (calData.byDate[rosterDate] || []).find((r) => r.student_id === s.id);
                return (
                  <div key={s.id} className="py-2.5 px-2 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded-xl">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center font-bold text-teal-600 flex-none">
                        {s.photo_url ? (
                          <img src={s.photo_url} alt="" className="w-full h-full object-cover" />
                        ) : (
                          (s.full_name || 'S').charAt(0)
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-900 dark:text-white truncate">{s.full_name}</span>
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex-none">{s.student_code}</span>
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">{s.class_level || '-'} {s.department ? `• ${s.department}` : ''}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 flex-none">
                      <div className="text-right font-mono text-[11px]">
                        <span className="text-emerald-600 dark:text-emerald-400 font-bold">{rec?.time_in ? fmtTime(rec.time_in) : '--:--'}</span>
                        <span className="text-slate-300 mx-1">/</span>
                        <span className="text-indigo-600 dark:text-indigo-400 font-bold">{rec?.time_out ? fmtTime(rec.time_out) : '--:--'}</span>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${rec?.time_out ? 'bg-emerald-100 text-emerald-700' : rec?.time_in ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700'}`}>
                        {rec?.time_out ? 'มาครบ' : rec?.time_in ? 'เฉพาะเข้า' : 'ขาด'}
                      </span>
                      {manualCheckinEnabled && !rec?.time_out && (
                        <button
                          type="button"
                          onClick={() => handleManualAttendance(s, rosterDate, rec?.time_in ? 'out' : 'in')}
                          className="px-2 py-0.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[10px] font-bold cursor-pointer"
                        >
                          {rec?.time_in ? '+ ออก' : '+ เข้า'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Batch A4 Student ID Card Print Modal (Lazy-loaded) */}
      {idPrintOpen && (
        <Suspense fallback={null}>
          <IdCardPrintModal
            students={students}
            onClose={() => setIdPrintOpen(false)}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* Add / Edit Student Modal */}
      {editModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4" onClick={(e) => e.target === e.currentTarget && setEditModal(null)}>
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 space-y-4 text-xs animate-scaleUp">
            <h3 className="font-bold text-base">{editModal.id ? 'แก้ไขข้อมูลนักเรียน' : 'เพิ่มนักเรียนใหม่'}</h3>
            <form onSubmit={handleSaveStudent} className="space-y-3">
              {/* Student Photo Preview & Upload/Remove Controls */}
              <div className="flex items-center gap-3 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <div className="w-16 h-16 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center font-bold text-xl text-teal-600 flex-none">
                  {photoBusyId === 'modal' ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : editModal.photo_url ? (
                    <img src={editModal.photo_url} alt="" className="w-full h-full object-cover" />
                  ) : (
                    (editModal.full_name || 'S').charAt(0)
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer">
                      <Camera className="w-3.5 h-3.5" />
                      <span>{editModal.photo_url ? 'เปลี่ยนรูป' : 'อัปโหลดรูป'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={photoBusyId === 'modal'}
                        onChange={(e) => {
                          handleModalPhotoUpload(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {editModal.photo_url && (
                      <button
                        type="button"
                        onClick={() => setEditModal({ ...editModal, photo_url: '' })}
                        className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 font-semibold cursor-pointer"
                      >
                        ลบรูป
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400">ย่อขนาดอัตโนมัติ (~45KB) หรือวางลิงก์รูปด้านล่างได้</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <input required placeholder="รหัสนักเรียน" value={editModal.student_code || ''} onChange={(e) => setEditModal({ ...editModal, student_code: e.target.value })} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2" />
                <input placeholder="ปีการศึกษา (2569)" value={editModal.academic_year || ''} onChange={(e) => setEditModal({ ...editModal, academic_year: e.target.value })} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2" />
              </div>
              <input required placeholder="ชื่อ-นามสกุล" value={editModal.full_name || ''} onChange={(e) => setEditModal({ ...editModal, full_name: e.target.value })} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2" />
              <div className="grid grid-cols-2 gap-2">
                <input placeholder="ระดับชั้น เช่น ปวช.2/1" value={editModal.class_level || ''} onChange={(e) => setEditModal({ ...editModal, class_level: e.target.value })} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2" />
                <input placeholder="แผนกวิชา" value={editModal.department || ''} onChange={(e) => setEditModal({ ...editModal, department: e.target.value })} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input placeholder="NFC UID (ถ้ามี)" value={editModal.card_uid || ''} onChange={(e) => setEditModal({ ...editModal, card_uid: e.target.value.toUpperCase() })} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono uppercase" />
                <input placeholder="รหัสผ่าน (123456)" value={editModal.password_plain || ''} onChange={(e) => setEditModal({ ...editModal, password_plain: e.target.value })} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditModal(null)} className="px-4 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">ยกเลิก</button>
                <button type="submit" className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold cursor-pointer">บันทึก</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
