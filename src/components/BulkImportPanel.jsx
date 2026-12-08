import React, { useState, useMemo } from 'react';
import * as XLSX from 'xlsx';
import {
  UploadCloud, FileSpreadsheet, FileText, Download, CheckCircle2,
  AlertTriangle, Trash2, CreditCard, Sparkles, Loader2, Image as ImageIcon,
  Camera, ListOrdered, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { getSupabase, downloadBlob, csvCell, uploadStudentPhoto } from '../lib/supabase';
import CustomSelect from './CustomSelect';
import StudentPicker from './StudentPicker';

function smartMatchStudent(filename, students) {
  const base = filename.replace(/\.[^.]+$/, '').trim();
  const baseLower = base.toLowerCase();
  // 1. Exact student_code or code embedded anywhere in filename (e.g. photo_67219100009.jpg)
  const byExact = students.find((s) => String(s.student_code).trim() === base);
  if (byExact) return byExact;
  const byEmbeddedCode = students.find((s) => s.student_code && base.includes(String(s.student_code).trim()));
  if (byEmbeddedCode) return byEmbeddedCode;
  // 2. Match by Thai/English full_name or first name (ignoring Mr./Miss prefixes)
  const cleanName = (n) =>
    String(n || '')
      .replace(/^(นาย|นางสาว|นาง|เด็กชาย|เด็กหญิง|ด\.ช\.|ด\.ญ\.|น\.ส\.)\s*/i, '')
      .replace(/\s+/g, '')
      .toLowerCase();
  const cleanFile = cleanName(baseLower);
  if (cleanFile.length >= 2) {
    const byName = students.find((s) => {
      const cn = cleanName(s.full_name);
      return cn && (cn === cleanFile || cn.includes(cleanFile) || cleanFile.includes(cn));
    });
    if (byName) return byName;
  }
  return null;
}

const HEADER_ALIASES = {
  student_code: ['รหัสนักเรียน', 'รหัสนักศึกษา', 'รหัสประจำตัว', 'รหัส', 'student_code', 'code', 'id', 'studentid'],
  full_name: ['ชื่อ-นามสกุล', 'ชื่อ-สกุล', 'ชื่อสกุล', 'ชื่อเต็ม', 'full_name', 'fullname', 'name'],
  prefix: ['คำนำหน้า', 'คำนำหน้าชื่อ', 'prefix', 'title'],
  first_name: ['ชื่อ', 'ชื่อจริง', 'first_name', 'firstname'],
  last_name: ['นามสกุล', 'สกุล', 'last_name', 'lastname'],
  class_level: ['ระดับชั้น', 'ชั้นเรียน', 'ชั้น', 'ห้อง', 'class_level', 'class', 'grade'],
  department: ['แผนกวิชา', 'แผนก', 'สาขาวิชา', 'สาขา', 'department', 'dept', 'major'],
  academic_year: ['ปีการศึกษา', 'รุ่น', 'ปี', 'academic_year', 'year'],
  card_uid: ['nfc uid', 'uid', 'card_uid', 'รหัสบัตร', 'บัตร nfc', 'rfid'],
  password_plain: ['รหัสผ่าน', 'password', 'password_plain', 'pass'],
};

function matchHeaderKey(rawHeader) {
  const norm = String(rawHeader || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm) return null;
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some((a) => norm === a || norm.includes(a))) return key;
  }
  return null;
}

function parseDelimitedText(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (!lines.length) return [];
  const sample = lines[0];
  const delim = sample.includes('\t') ? '\t' : sample.includes(';') && !sample.includes(',') ? ';' : ',';

  // Proper RFC-4180 CSV line parser supporting quoted fields
  return lines.map((line) => {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delim && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  });
}

function normalizeGridRows(grid, defaultYear) {
  if (!grid.length) return { valid: [], invalid: 0, duplicates: 0 };

  // Detect if row 0 is a header row
  const firstRow = grid[0].map((c) => String(c ?? '').trim());
  const mappedHeaders = firstRow.map(matchHeaderKey);
  const hasHeader = mappedHeaders.filter(Boolean).length >= 2;
  const dataRows = hasHeader ? grid.slice(1) : grid;

  const seenCodes = new Set();
  const valid = [];
  let invalid = 0;
  let duplicates = 0;

  dataRows.forEach((cols) => {
    if (!cols || cols.every((c) => !String(c ?? '').trim())) return;

    let rec = {};
    if (hasHeader) {
      mappedHeaders.forEach((key, idx) => {
        if (key && cols[idx] !== undefined && String(cols[idx]).trim() !== '') {
          rec[key] = String(cols[idx]).trim();
        }
      });
    } else {
      rec = {
        student_code: String(cols[0] ?? '').trim(),
        full_name: String(cols[1] ?? '').trim(),
        class_level: String(cols[2] ?? '').trim(),
        department: String(cols[3] ?? '').trim(),
        card_uid: String(cols[4] ?? '').trim(),
        password_plain: String(cols[5] ?? '').trim(),
      };
    }

    // Auto-merge prefix + first_name + last_name if full_name is split across columns
    if (!rec.full_name && (rec.first_name || rec.last_name)) {
      rec.full_name = `${rec.prefix || ''}${rec.first_name || ''} ${rec.last_name || ''}`.trim();
    }

    const code = String(rec.student_code || '').trim();
    const name = String(rec.full_name || '').trim();
    if (!code || !name) {
      invalid++;
      return;
    }

    if (seenCodes.has(code)) {
      duplicates++;
      return;
    }
    seenCodes.add(code);

    valid.push({
      student_code: code,
      full_name: name,
      class_level: String(rec.class_level || '').trim(),
      department: String(rec.department || '').trim(),
      academic_year: String(rec.academic_year || defaultYear || '2569').trim(),
      card_uid: rec.card_uid ? String(rec.card_uid).trim().toUpperCase() : null,
      username: code,
      password_plain: String(rec.password_plain || '123456').trim(),
    });
  });

  return { valid, invalid, duplicates };
}

export default function BulkImportPanel({ existingStudents = [], onImported, showToast }) {
  const [defaultYear, setDefaultYear] = useState('2569');
  const [importMode, setImportMode] = useState('upsert'); // upsert | skip_existing
  const [inputMode, setInputMode] = useState('file'); // file | paste | photos
  const [pasteText, setPasteText] = useState('');
  const [fileName, setFileName] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [parsed, setParsed] = useState({ valid: [], invalid: 0, duplicates: 0 });
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [photoQueue, setPhotoQueue] = useState([]); // { id, file, studentId, previewUrl }
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [photoFilterClass, setPhotoFilterClass] = useState('');
  const [camStuId, setCamStuId] = useState('');
  const [camUploading, setCamUploading] = useState(false);

  const photoClasses = useMemo(
    () => [...new Set(existingStudents.map((s) => s.class_level).filter(Boolean))].sort(),
    [existingStudents]
  );

  const noPhotoStudents = useMemo(
    () =>
      existingStudents.filter(
        (s) => !s.photo_url && (!photoFilterClass || s.class_level === photoFilterClass)
      ),
    [existingStudents, photoFilterClass]
  );

  const activeCamStudent = useMemo(
    () =>
      existingStudents.find((s) => s.id === camStuId) || noPhotoStudents[0] || existingStudents[0] || null,
    [existingStudents, camStuId, noPhotoStudents]
  );

  const handlePhotoFiles = (fileList) => {
    // Natural sort so IMG_2.jpg comes before IMG_10.jpg!
    const files = Array.from(fileList || [])
      .filter((f) => f.type.startsWith('image/'))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    if (!files.length) return showToast('กรุณาเลือกไฟล์รูปภาพ (.jpg, .png, .webp)', 'warning');

    const items = files.map((file, idx) => {
      const matched = smartMatchStudent(file.name, existingStudents);
      return {
        id: `${Date.now()}-${idx}`,
        file,
        studentId: matched?.id || '',
        previewUrl: URL.createObjectURL(file),
      };
    });
    setPhotoQueue((prev) => {
      prev.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      return items;
    });
    const matchedCount = items.filter((i) => i.studentId).length;
    showToast(
      matchedCount > 0
        ? `จับคู่อัตโนมัติได้ ${matchedCount}/${items.length} รูป (ที่เหลือเลือกคนจากเมนูใต้รูป หรือกดจับคู่เรียงเลขที่ได้)`
        : `โหลด ${items.length} รูปแล้ว กดปุ่ม "จับคู่เรียงตามเลขที่" หรือเลือกนักเรียนใต้แต่ละรูปได้เลย`,
      'info',
      4500
    );
  };

  // Match all queued photos in order to students of the selected class (no file renaming needed!)
  const handleAutoAssignByOrder = () => {
    const pool = existingStudents.filter(
      (s) => (!photoFilterClass || s.class_level === photoFilterClass) && !s.photo_url
    );
    const fallbackPool = existingStudents.filter(
      (s) => !photoFilterClass || s.class_level === photoFilterClass
    );
    const targetList = pool.length >= photoQueue.length ? pool : fallbackPool;
    if (!targetList.length) return showToast('ไม่พบรายชื่อนักเรียนในกลุ่มที่เลือก', 'warning');

    setPhotoQueue((prev) =>
      prev.map((item, idx) => ({
        ...item,
        studentId: targetList[idx]?.id || item.studentId,
      }))
    );
    showToast(`จับคู่รูปเรียงตามลำดับรหัสนักเรียนเรียบร้อย (${Math.min(photoQueue.length, targetList.length)} คน)`, 'success');
  };

  // Single-tap camera / quick upload for active student in queue -> auto-advances to next student without photo!
  const handleQuickCameraCapture = async (file) => {
    if (!file || !activeCamStudent) return;
    setCamUploading(true);
    try {
      const sb = getSupabase();
      const url = await uploadStudentPhoto(activeCamStudent.student_code, file);
      const { error: dbErr } = await sb.from('students').update({ photo_url: url }).eq('id', activeCamStudent.id);
      if (dbErr) throw dbErr;
      showToast(`บันทึกรูปของ ${activeCamStudent.full_name} แล้ว!`, 'success');
      // Advance immediately to next student without photo
      const nextStu = noPhotoStudents.find((s) => s.id !== activeCamStudent.id);
      setCamStuId(nextStu?.id || '');
      onImported();
    } catch (err) {
      showToast('อัปโหลดรูปไม่สำเร็จ: ' + err.message, 'error');
    } finally {
      setCamUploading(false);
    }
  };

  const handleUploadMatchedPhotos = async () => {
    const matched = photoQueue
      .map((p) => ({ ...p, student: existingStudents.find((s) => s.id === p.studentId) }))
      .filter((p) => p.student);
    if (!matched.length) return showToast('กรุณาเลือกนักเรียนให้รูปอย่างน้อย 1 รูป', 'warning');
    setUploadingPhotos(true);
    setProgress({ done: 0, total: matched.length });
    const sb = getSupabase();
    let okCount = 0;
    try {
      for (let i = 0; i < matched.length; i++) {
        const item = matched[i];
        const url = await uploadStudentPhoto(item.student.student_code, item.file);
        const { error: dbErr } = await sb.from('students').update({ photo_url: url }).eq('id', item.student.id);
        if (dbErr) throw dbErr;
        okCount++;
        setProgress({ done: i + 1, total: matched.length });
      }
      showToast(`ย่อขนาดและอัปโหลดรูปนักเรียนสำเร็จ ${okCount} คน!`, 'success');
      photoQueue.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      setPhotoQueue([]);
      onImported();
    } catch (err) {
      showToast(`อัปโหลดได้ ${okCount} รูป แต่พบข้อผิดพลาด: ${err.message}`, 'error', 6000);
    } finally {
      setUploadingPhotos(false);
    }
  };

  const existingCodeSet = useMemo(
    () => new Set(existingStudents.map((s) => String(s.student_code))),
    [existingStudents]
  );

  const applyPaste = (txt) => {
    setPasteText(txt);
    const grid = parseDelimitedText(txt);
    setParsed(normalizeGridRows(grid, defaultYear));
  };

  const handleFile = async (file) => {
    if (!file) return;
    setFileName(file.name);
    const ext = file.name.split('.').pop().toLowerCase();

    try {
      if (ext === 'xlsx' || ext === 'xls') {
        const ab = await file.arrayBuffer();
        const wb = XLSX.read(ab, { type: 'array' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
        const res = normalizeGridRows(grid, defaultYear);
        setParsed(res);
        showToast(`อ่านไฟล์ Excel สำเร็จ: พร้อมนำเข้า ${res.valid.length} คน`, 'success');
      } else if (ext === 'json') {
        const text = await file.text();
        const json = JSON.parse(text);
        const arr = Array.isArray(json) ? json : Array.isArray(json.students) ? json.students : [];
        const grid = [
          ['student_code', 'full_name', 'class_level', 'department', 'academic_year', 'card_uid', 'password_plain'],
          ...arr.map((s) => [
            s.student_code || s.code || '',
            s.full_name || s.name || '',
            s.class_level || s.class || '',
            s.department || s.dept || '',
            s.academic_year || defaultYear,
            s.card_uid || s.uid || '',
            s.password_plain || '123456',
          ]),
        ];
        const res = normalizeGridRows(grid, defaultYear);
        setParsed(res);
        showToast(`อ่านไฟล์ JSON สำเร็จ: พร้อมนำเข้า ${res.valid.length} คน`, 'success');
      } else {
        // CSV / TSV / TXT with automatic UTF-8 -> Windows-874 (Thai Excel) fallback
        const ab = await file.arrayBuffer();
        let text = new TextDecoder('utf-8').decode(ab);
        if (text.includes('\uFFFD')) {
          text = new TextDecoder('windows-874').decode(ab);
        }
        text = text.replace(/^\uFEFF/, '');
        const grid = parseDelimitedText(text);
        const res = normalizeGridRows(grid, defaultYear);
        setParsed(res);
        showToast(`อ่านไฟล์ ${ext.toUpperCase()} สำเร็จ: พร้อมนำเข้า ${res.valid.length} คน`, 'success');
      }
    } catch (err) {
      showToast('อ่านไฟล์ไม่สำเร็จ: ' + err.message, 'error');
    }
  };

  const downloadExcelTemplate = () => {
    const sample = [
      ['รหัสนักเรียน', 'คำนำหน้า', 'ชื่อ', 'นามสกุล', 'ระดับชั้น', 'แผนกวิชา', 'ปีการศึกษา', 'NFC UID', 'รหัสผ่าน'],
      ['67219100101', 'นาย', 'สมชาย', 'ใจดี', 'ปวช.2/1', 'คอมพิวเตอร์ธุรกิจ', defaultYear, '', '123456'],
      ['67219100102', 'นางสาว', 'สมหญิง', 'รักเรียน', 'ปวช.2/1', 'การบัญชี', defaultYear, 'AA BB CC DD', '123456'],
      ['67219100103', 'นาย', 'มานะ', 'อดทน', 'ปวส.1/1', 'ช่างไฟฟ้า', defaultYear, '', '123456'],
    ];
    const ws = XLSX.utils.aoa_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'รายชื่อนักเรียน');
    XLSX.writeFile(wb, `ต้นแบบนำเข้านักเรียน_${defaultYear}.xlsx`);
    showToast('ดาวน์โหลดไฟล์ต้นแบบ Excel (.xlsx) แล้ว', 'success');
  };

  const downloadCsvTemplate = () => {
    const rows = [
      ['รหัสนักเรียน', 'ชื่อ-นามสกุล', 'ระดับชั้น', 'แผนกวิชา', 'ปีการศึกษา', 'NFC UID', 'รหัสผ่าน'],
      ['67219100101', 'นายสมชาย ใจดี', 'ปวช.2/1', 'คอมพิวเตอร์ธุรกิจ', defaultYear, '', '123456'],
      ['67219100102', 'นางสาวสมหญิง รักเรียน', 'ปวช.2/1', 'การบัญชี', defaultYear, 'AA BB CC DD', '123456'],
    ];
    const csv = '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\n');
    downloadBlob(csv, `ต้นแบบนำเข้านักเรียน_${defaultYear}.csv`, 'text/csv;charset=utf-8');
    showToast('ดาวน์โหลดไฟล์ต้นแบบ CSV แล้ว', 'success');
  };

  const rowsToUpload = useMemo(() => {
    if (importMode === 'skip_existing') {
      return parsed.valid.filter((r) => !existingCodeSet.has(r.student_code));
    }
    return parsed.valid;
  }, [parsed.valid, importMode, existingCodeSet]);

  const skippedExistingCount = parsed.valid.length - rowsToUpload.length;

  const handleConfirmImport = async () => {
    if (!rowsToUpload.length) return showToast('ไม่มีรายการใหม่สำหรับนำเข้า', 'warning');
    setImporting(true);
    setProgress({ done: 0, total: rowsToUpload.length });
    try {
      const sb = getSupabase();
      const CHUNK = 100;
      for (let i = 0; i < rowsToUpload.length; i += CHUNK) {
        const chunk = rowsToUpload.slice(i, i + CHUNK);
        const { error } = await sb.from('students').upsert(chunk, { onConflict: 'student_code' });
        if (error) throw error;
        setProgress({ done: Math.min(i + chunk.length, rowsToUpload.length), total: rowsToUpload.length });
      }
      showToast(`นำเข้านักเรียนสำเร็จ ${rowsToUpload.length} คน!`, 'success');
      setParsed({ valid: [], invalid: 0, duplicates: 0 });
      setPasteText('');
      setFileName('');
      onImported();
    } catch (err) {
      showToast('นำเข้าข้อมูลไม่สำเร็จ: ' + err.message, 'error', 6000);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 space-y-5">
        {/* Header + Templates */}
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
              นำเข้าข้อมูลนักเรียนชุดใหญ่ (Excel / CSV / TSV / JSON / วางข้อความ)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              จับคู่หัวตารางไทย/อังกฤษอัตโนมัติ • รองรับคอลัมน์แยก คำนำหน้า+ชื่อ+นามสกุล • รองรับไฟล์ Excel ภาษาไทย (UTF-8 / TIS-620)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={downloadExcelTemplate}
              className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> ต้นแบบ .XLSX
            </button>
            <button
              type="button"
              onClick={downloadCsvTemplate}
              className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> ต้นแบบ .CSV
            </button>
          </div>
        </div>

        {/* Settings Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-semibold text-slate-500 mb-1">วิธีนำเข้าข้อมูล</label>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setInputMode('file')}
                className={`py-1.5 rounded-lg font-bold transition flex items-center justify-center gap-1 cursor-pointer ${
                  inputMode === 'file' ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-xs' : 'text-slate-500'
                }`}
              >
                <UploadCloud className="w-3.5 h-3.5" /> ไฟล์
              </button>
              <button
                type="button"
                onClick={() => setInputMode('paste')}
                className={`py-1.5 rounded-lg font-bold transition flex items-center justify-center gap-1 cursor-pointer ${
                  inputMode === 'paste' ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-xs' : 'text-slate-500'
                }`}
              >
                <FileText className="w-3.5 h-3.5" /> วาง
              </button>
              <button
                type="button"
                onClick={() => setInputMode('photos')}
                className={`py-1.5 rounded-lg font-bold transition flex items-center justify-center gap-1 cursor-pointer ${
                  inputMode === 'photos' ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-xs' : 'text-slate-500'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" /> รูปชุดใหญ่
              </button>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-500 mb-1">ปีการศึกษาเริ่มต้น (กรณีไฟล์ไม่ได้ระบุ)</label>
            <input
              type="text"
              value={defaultYear}
              onChange={(e) => setDefaultYear(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono font-bold"
              placeholder="2569"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-500 mb-1">เมื่อพบรหัสนักเรียนเดิมในระบบ</label>
            <CustomSelect
              value={importMode}
              onChange={setImportMode}
              options={[
                { value: 'upsert', label: 'เพิ่มใหม่ & อัปเดตคนเดิม (Upsert)', sub: 'ปลอดภัย แนะนำสำหรับอัปเดตชั้นเรียน' },
                { value: 'skip_existing', label: 'เพิ่มเฉพาะรหัสใหม่ (ข้ามคนเดิม)', sub: 'ไม่เขียนทับข้อมูลนักเรียนที่มีอยู่แล้ว' },
              ]}
            />
          </div>
        </div>

        {/* Input Zone: Drag & Drop File OR Paste OR Bulk Photos (Zero Renaming Needed!) */}
        {inputMode === 'photos' ? (
          <div className="space-y-4">
            {/* Fast Method A: Live Camera / 1-Tap Queue (Zero Renaming!) */}
            <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-r from-teal-50 to-emerald-50 dark:from-teal-950/50 dark:to-emerald-950/30 border border-teal-200 dark:border-teal-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-sm text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                    <Camera className="w-4 h-4 text-teal-600" />
                    วิธีที่ 1 (เร็วสุดไม่ต้องตั้งชื่อไฟล์): ถ่ายรูป/เลือกรูปทีละคนตามคิว
                  </div>
                  <p className="text-[11px] text-teal-700/80 dark:text-teal-300/80">
                    ยังไม่มีรูป <b>{noPhotoStudents.length} คน</b> • ระบบย่อขนาดอัตโนมัติ (~45KB) อัปโหลดไวและเลื่อนไปคนถัดไปทันที
                  </p>
                </div>
                <CustomSelect
                  className="w-40"
                  value={photoFilterClass}
                  onChange={(v) => { setPhotoFilterClass(v); setCamStuId(''); }}
                  options={[{ value: '', label: 'ทุกระดับชั้น' }, ...photoClasses.map((c) => ({ value: c, label: c }))]}
                />
              </div>

              {activeCamStudent ? (
                <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center font-bold text-teal-600 flex-none">
                      {activeCamStudent.photo_url ? (
                        <img src={activeCamStudent.photo_url} alt="" className="w-full h-full object-cover" />
                      ) : (
                        (activeCamStudent.full_name || 'S').charAt(0)
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-slate-900 dark:text-white truncate">
                        {activeCamStudent.full_name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {activeCamStudent.student_code} • {activeCamStudent.class_level || '-'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-none">
                    <button
                      type="button"
                      onClick={() => {
                        const list = noPhotoStudents.length ? noPhotoStudents : existingStudents;
                        const i = list.findIndex((s) => s.id === activeCamStudent.id);
                        setCamStuId(list[(i - 1 + list.length) % list.length]?.id || '');
                      }}
                      className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      title="คนก่อนหน้า"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <label className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold flex items-center gap-1.5 shadow-xs cursor-pointer">
                      {camUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                      <span>{camUploading ? 'กำลังบันทึก...' : 'ถ่ายรูป / เลือกรูป'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        disabled={camUploading}
                        onChange={(e) => {
                          handleQuickCameraCapture(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const list = noPhotoStudents.length ? noPhotoStudents : existingStudents;
                        const i = list.findIndex((s) => s.id === activeCamStudent.id);
                        setCamStuId(list[(i + 1) % list.length]?.id || '');
                      }}
                      className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      title="ข้ามไปคนถัดไป"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-emerald-700 font-semibold">นักเรียนทุกคนมีรูปครบแล้ว!</div>
              )}
            </div>

            {/* Fast Method B: Bulk Drop (Smart Match by Name/Code OR 1-Click Match by Order OR Pick Manually!) */}
            <label
              onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                handlePhotoFiles(e.dataTransfer.files);
              }}
              className={`block p-6 rounded-3xl border-2 border-dashed text-center transition cursor-pointer ${
                dragActive
                  ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/50'
                  : 'border-slate-300 dark:border-slate-700 hover:border-indigo-400 bg-slate-50/60 dark:bg-slate-800/40'
              }`}
            >
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => handlePhotoFiles(e.target.files)}
              />
              <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-2">
                <ImageIcon className="w-6 h-6" />
              </div>
              <div className="font-bold text-sm text-slate-800 dark:text-white">
                วิธีที่ 2: โยนรูปหลายไฟล์ลงมาทีเดียว (ชื่ออะไรก็ได้ ไม่ต้องนั่งเปลี่ยนชื่อ!)
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                ระบบจะเดาจาก <b>ชื่อคน</b> หรือ <b>รหัสในชื่อไฟล์</b> ให้อัตโนมัติ หรือกดปุ่ม <b>จับคู่เรียงตามเลขที่ทั้งห้อง</b> / เลือกคนใต้รูปได้ทันที
              </p>
            </label>

            {photoQueue.length > 0 && (
              <div className="rounded-3xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/30 dark:bg-indigo-950/20 p-4 space-y-3 animate-scaleUp">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                      พร้อมอัปโหลด {photoQueue.filter((p) => p.studentId).length} / {photoQueue.length} รูป
                    </span>
                    <button
                      type="button"
                      onClick={handleAutoAssignByOrder}
                      className="px-3 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <ListOrdered className="w-3.5 h-3.5" />
                      จับคู่เรียงตามเลขที่ ({photoFilterClass || 'ทุกระดับชั้น'})
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      photoQueue.forEach((p) => URL.revokeObjectURL(p.previewUrl));
                      setPhotoQueue([]);
                    }}
                    className="text-slate-400 hover:text-rose-600 flex items-center gap-1 font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> ล้างรายการ
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto custom-scroll pr-1">
                  {photoQueue.map((item) => (
                    <div key={item.id} className="p-2.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center gap-3">
                      <img src={item.previewUrl} alt="" className="w-12 h-12 rounded-xl object-cover flex-none border border-slate-200" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-[10px] font-mono text-slate-400 truncate">{item.file.name}</div>
                        <StudentPicker
                          students={photoFilterClass ? existingStudents.filter((s) => s.class_level === photoFilterClass) : existingStudents}
                          value={item.studentId}
                          valueKey="id"
                          onChange={(stuId) =>
                            setPhotoQueue((prev) => prev.map((p) => (p.id === item.id ? { ...p, studentId: stuId } : p)))
                          }
                          placeholder="คลิกเลือกนักเรียน..."
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {uploadingPhotos && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] font-semibold text-indigo-700">
                      <span>กำลังย่อขนาดและอัปโหลดรูปภาพ...</span>
                      <span>{progress.done} / {progress.total} รูป</span>
                    </div>
                    <div className="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={uploadingPhotos || photoQueue.filter((p) => p.studentId).length === 0}
                  onClick={handleUploadMatchedPhotos}
                  className="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  {uploadingPhotos ? <Loader2 className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}
                  {uploadingPhotos ? `กำลังอัปโหลด (${progress.done}/${progress.total})...` : `ย่อขนาดและอัปโหลดรูปนักเรียน ${photoQueue.filter((p) => p.studentId).length} คน`}
                </button>
              </div>
            )}
          </div>
        ) : inputMode === 'file' ? (
          <label
            onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              handleFile(e.dataTransfer.files?.[0]);
            }}
            className={`block p-8 rounded-3xl border-2 border-dashed text-center transition cursor-pointer ${
              dragActive
                ? 'border-teal-500 bg-teal-50/70 dark:bg-teal-950/50'
                : 'border-slate-300 dark:border-slate-700 hover:border-teal-400 bg-slate-50/60 dark:bg-slate-800/40'
            }`}
          >
            <input
              type="file"
              accept=".xlsx,.xls,.csv,.tsv,.txt,.json"
              className="hidden"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
            <div className="w-14 h-14 mx-auto rounded-2xl bg-teal-50 dark:bg-teal-950 text-teal-600 dark:text-teal-400 flex items-center justify-center mb-3">
              <UploadCloud className="w-7 h-7" />
            </div>
            <div className="font-bold text-sm text-slate-800 dark:text-white">
              {fileName ? `ไฟล์ที่เลือก: ${fileName}` : 'ลากไฟล์มาวางที่นี่ หรือคลิกเพื่อเลือกไฟล์'}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              รองรับ <b className="text-emerald-600">.XLSX / .XLS (Excel)</b>, <b className="text-teal-600">.CSV / .TSV / .TXT</b> และ <b className="text-indigo-600">.JSON</b> (รองรับ 2,000+ รายชื่อ)
            </p>
          </label>
        ) : (
          <div className="space-y-2">
            <textarea
              rows={7}
              value={pasteText}
              onChange={(e) => applyPaste(e.target.value)}
              placeholder={'วางข้อมูลที่ก๊อปปี้จาก Excel / Google Sheets ได้เลย (มีหรือไม่มีแถวหัวตารางก็ได้)\nตัวอย่าง:\n67219100101\tนายสมชาย ใจดี\tปวช.2/1\tคอมพิวเตอร์ธุรกิจ\n67219100102\tนางสาวสมหญิง รักเรียน\tปวช.2/1\tการบัญชี'}
              className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3.5 font-mono text-xs focus:ring-2 focus:ring-teal-500 focus:outline-none"
            />
          </div>
        )}

        {/* Live Preview & Validation Card (Pill-Badge Style!) */}
        {parsed.valid.length > 0 && (
          <div className="rounded-3xl border border-teal-200 dark:border-teal-800 bg-teal-50/30 dark:bg-teal-950/20 p-4 sm:p-5 space-y-4 animate-scaleUp">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5" /> พร้อมนำเข้า {rowsToUpload.length} คน
                </span>
                {skippedExistingCount > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                    ข้ามรหัสเดิม {skippedExistingCount} คน
                  </span>
                )}
                {parsed.duplicates > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 font-semibold">
                    ตัดรหัสซ้ำในไฟล์ {parsed.duplicates} แถว
                  </span>
                )}
                {parsed.invalid > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 font-semibold">
                    <AlertTriangle className="w-3 h-3" /> แถวข้อมูลไม่ครบ {parsed.invalid} แถว
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => { setParsed({ valid: [], invalid: 0, duplicates: 0 }); setFileName(''); setPasteText(''); }}
                className="text-slate-400 hover:text-rose-600 flex items-center gap-1 font-semibold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> ล้างพรีวิว
              </button>
            </div>

            {/* Preview Rows (first 25 rows in clean pill-badge style) */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto custom-scroll px-3">
              {rowsToUpload.slice(0, 25).map((s) => (
                <div key={s.student_code} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-slate-900 dark:text-white truncate">{s.full_name}</span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {s.student_code}
                      </span>
                      {existingCodeSet.has(s.student_code) && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold">อัปเดต</span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {s.class_level || '-'} {s.department ? `• ${s.department}` : ''} • ปี {s.academic_year}
                    </div>
                  </div>
                  {s.card_uid ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 font-mono text-[10px] font-bold flex-none">
                      <CreditCard className="w-3 h-3" /> {s.card_uid}
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-700 text-[10px] font-semibold flex-none">
                      รอผูกบัตร
                    </span>
                  )}
                </div>
              ))}
              {rowsToUpload.length > 25 && (
                <div className="py-2.5 text-center text-[11px] text-slate-400">
                  ... และอีก {rowsToUpload.length - 25} คน (ทั้งหมด {rowsToUpload.length} คน)
                </div>
              )}
            </div>

            {/* Progress bar & Confirm button */}
            {importing && (
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] font-semibold text-teal-700">
                  <span>กำลังนำเข้าข้อมูล...</span>
                  <span>{progress.done} / {progress.total} คน</span>
                </div>
                <div className="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-teal-600 transition-all"
                    style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={importing || rowsToUpload.length === 0}
              onClick={handleConfirmImport}
              className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-sm shadow-sm transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {importing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {importing ? `กำลังบันทึก (${progress.done}/${progress.total})...` : `ยืนยันนำเข้านักเรียน ${rowsToUpload.length} คน เข้าฐานข้อมูล`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
