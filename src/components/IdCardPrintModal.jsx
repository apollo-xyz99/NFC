import React, { useState, useMemo, useEffect } from 'react';
import QRCode from 'qrcode';
import { Printer, X, CheckSquare, Square, Search, Loader2, CreditCard } from 'lucide-react';
import CustomSelect from './CustomSelect';

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export default function IdCardPrintModal({ students = [], onClose, showToast }) {
  const [filterClass, setFilterClass] = useState('');
  const [filterDept, setFilterDept] = useState('');
  const [q, setQ] = useState('');
  const [schoolTitle, setSchoolTitle] = useState(
    () => localStorage.getItem('nfc_school_title') || 'บัตรประจำตัวนักเรียน / นักศึกษา'
  );
  const [selectedIds, setSelectedIds] = useState(() => new Set(students.map((s) => s.id)));
  const [printing, setPrinting] = useState(false);

  const classes = useMemo(
    () => [...new Set(students.map((s) => s.class_level).filter(Boolean))].sort(),
    [students]
  );
  const depts = useMemo(
    () => [...new Set(students.map((s) => s.department).filter(Boolean))].sort(),
    [students]
  );

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    return students.filter((s) => {
      if (filterClass && s.class_level !== filterClass) return false;
      if (filterDept && s.department !== filterDept) return false;
      if (query) {
        const hay = `${s.full_name || ''} ${s.student_code || ''} ${s.class_level || ''} ${s.department || ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [students, filterClass, filterDept, q]);

  useEffect(() => {
    setSelectedIds(new Set(filtered.map((s) => s.id)));
  }, [filterClass, filterDept]);

  const selectedStudents = useMemo(
    () => filtered.filter((s) => selectedIds.has(s.id)),
    [filtered, selectedIds]
  );

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggleOne = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllFiltered = () => {
    const allSelected = filtered.length > 0 && filtered.every((s) => selectedIds.has(s.id));
    setSelectedIds(allSelected ? new Set() : new Set(filtered.map((s) => s.id)));
  };

  const handlePrintA4 = async () => {
    if (!selectedStudents.length) {
      return showToast('กรุณาเลือกนักเรียนอย่างน้อย 1 คนก่อนสั่งพิมพ์', 'warning');
    }
    localStorage.setItem('nfc_school_title', schoolTitle.trim() || 'บัตรประจำตัวนักเรียน / นักศึกษา');
    setPrinting(true);
    try {
      const items = await Promise.all(
        selectedStudents.map(async (s) => {
          const qrUrl = await QRCode.toDataURL(`NFC_QR:${s.student_code}`, { width: 220, margin: 1 });
          return { ...s, qrUrl };
        })
      );

      // Group into pages of 8 cards (2 columns x 4 rows per A4 sheet)
      const pages = [];
      for (let i = 0; i < items.length; i += 8) {
        pages.push(items.slice(i, i + 8));
      }

      const safeTitle = escHtml(schoolTitle.trim() || 'บัตรประจำตัวนักเรียน / นักศึกษา');
      const pagesHtml = pages
        .map(
          (pageCards) => `
          <div class="sheet">
            ${pageCards
              .map((s) => {
                const avatar = s.photo_url
                  ? `<img src="${escHtml(s.photo_url)}" class="photo" alt="" />`
                  : `<div class="photo initial">${escHtml((s.full_name || 'S').charAt(0))}</div>`;
                return `
                  <div class="card">
                    <div class="card-head">
                      <div class="title">${safeTitle}</div>
                      <div class="year">ปี ${escHtml(s.academic_year || '2569')}</div>
                    </div>
                    <div class="card-body">
                      <div class="left">
                        ${avatar}
                        <div class="meta">
                          <div class="name">${escHtml(s.full_name)}</div>
                          <div class="code">รหัส: ${escHtml(s.student_code)}</div>
                          <div class="sub">${escHtml(s.class_level || '-')} ${s.department ? '• ' + escHtml(s.department) : ''}</div>
                          ${s.card_uid ? `<div class="uid">NFC: ${escHtml(s.card_uid)}</div>` : ''}
                        </div>
                      </div>
                      <div class="qr-box">
                        <img src="${s.qrUrl}" class="qr" alt="QR" />
                        <div class="qr-lbl">SCAN QR</div>
                      </div>
                    </div>
                  </div>`;
              })
              .join('')}
          </div>`
        )
        .join('');

      const win = window.open('', '_blank', 'width=960,height=720');
      if (!win) {
        showToast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาต Pop-up แล้วลองใหม่', 'warning');
        return;
      }

      win.document.write(`<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>พิมพ์บัตรนักเรียนพร้อม QR Code (${items.length} ใบ)</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  body { margin: 0; font-family: 'Sarabun', 'Segoe UI', Tahoma, sans-serif; background: #f1f5f9; color: #0f172a; }
  .toolbar { padding: 12px 18px; background: #0f172a; color: #fff; display: flex; justify-content: space-between; align-items: center; gap: 12px; position: sticky; top: 0; z-index: 10; }
  .toolbar button { background: #0d9488; color: #fff; border: 0; border-radius: 10px; padding: 8px 18px; font-weight: 700; cursor: pointer; font-size: 13px; }
  .sheet { width: 190mm; margin: 12px auto; display: grid; grid-template-columns: repeat(2, 90mm); grid-auto-rows: 58mm; gap: 6mm 8mm; justify-content: center; page-break-after: always; background: #fff; padding: 8mm 4mm; box-shadow: 0 2px 12px rgba(0,0,0,.08); }
  .sheet:last-child { page-break-after: auto; }
  .card { border: 1px dashed #94a3b8; border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; background: #fff; break-inside: avoid; }
  .card-head { background: linear-gradient(90deg, #0d9488, #059669); color: #fff; padding: 6px 10px; display: flex; justify-content: space-between; align-items: center; }
  .card-head .title { font-size: 11px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .card-head .year { font-size: 9px; font-weight: 700; background: rgba(255,255,255,.2); padding: 1px 6px; border-radius: 999px; flex: none; }
  .card-body { flex: 1; padding: 8px 10px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .left { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }
  .photo { width: 52px; height: 64px; border-radius: 8px; object-fit: cover; border: 1px solid #cbd5e1; flex: none; }
  .photo.initial { background: #ccfbf1; color: #0f766e; display: flex; align-items: center; justify-content: center; font-size: 22px; font-weight: 800; }
  .meta { min-width: 0; flex: 1; }
  .name { font-size: 12px; font-weight: 800; color: #0f172a; line-height: 1.25; word-break: break-word; }
  .code { font-size: 10px; font-family: monospace; font-weight: 700; color: #0f766e; margin-top: 3px; }
  .sub { font-size: 9.5px; color: #475569; margin-top: 2px; line-height: 1.25; }
  .uid { font-size: 8.5px; font-family: monospace; color: #64748b; margin-top: 2px; }
  .qr-box { text-align: center; flex: none; border: 1px solid #e2e8f0; border-radius: 8px; padding: 3px; background: #fff; }
  .qr { width: 64px; height: 64px; display: block; }
  .qr-lbl { font-size: 7.5px; font-weight: 700; color: #475569; letter-spacing: .5px; margin-top: 1px; }
  @media print {
    body { background: #fff; }
    .toolbar { display: none !important; }
    .sheet { margin: 0; padding: 0; width: 100%; box-shadow: none; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <div><strong>พร้อมพิมพ์บัตรนักเรียนพร้อม QR Code</strong> — ทั้งหมด ${items.length} ใบ (${pages.length} หน้า A4)</div>
    <button onclick="window.print()">สั่งพิมพ์ / บันทึกเป็น PDF</button>
  </div>
  ${pagesHtml}
  <script>window.onload = function () { setTimeout(function () { window.print(); }, 350); };</script>
</body>
</html>`);
      win.document.close();
    } catch (err) {
      showToast('สร้างหน้าพิมพ์บัตรไม่สำเร็จ: ' + err.message, 'error');
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="พิมพ์บัตรนักเรียนพร้อม QR Code"
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 no-print"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-3xl w-full max-h-[88vh] flex flex-col border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden text-xs animate-scaleUp">
        {/* Header */}
        <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-teal-600" />
              พิมพ์บัตรนักเรียนพร้อม QR Code ยกห้อง (กระดาษ A4)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              จัดวางอัตโนมัติ 8 บัตร/หน้า A4 มีเส้นประตัดบัตร รูปถ่าย ชื่อ รหัส และ QR Code ครบในใบเดียว
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างพิมพ์บัตร"
            className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filters & School Title */}
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 space-y-3 bg-slate-50/60 dark:bg-slate-800/30">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <CustomSelect
              value={filterClass}
              onChange={setFilterClass}
              options={[
                { value: '', label: 'ทุกระดับชั้น / ห้อง' },
                ...classes.map((c) => ({ value: c, label: c })),
              ]}
            />
            <CustomSelect
              value={filterDept}
              onChange={setFilterDept}
              options={[
                { value: '', label: 'ทุกแผนกวิชา' },
                ...depts.map((d) => ({ value: d, label: d })),
              ]}
            />
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="ค้นหาชื่อหรือรหัส..."
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
            <input
              type="text"
              value={schoolTitle}
              onChange={(e) => setSchoolTitle(e.target.value)}
              placeholder="หัวบัตร เช่น บัตรนักเรียน วิทยาลัยเทคนิค..."
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-semibold"
            />
            <button
              type="button"
              onClick={toggleAllFiltered}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer flex-none"
            >
              {filtered.length > 0 && filtered.every((s) => selectedIds.has(s.id)) ? (
                <><CheckSquare className="w-4 h-4 text-teal-600" /> ยกเลิกทั้งหมด ({filtered.length})</>
              ) : (
                <><Square className="w-4 h-4 text-slate-400" /> เลือกทั้งหมด ({filtered.length})</>
              )}
            </button>
          </div>
        </div>

        {/* Selectable Student List */}
        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 sm:grid-cols-2 gap-2 custom-scroll">
          {filtered.length === 0 ? (
            <div className="sm:col-span-2 py-12 text-center text-slate-400">ไม่พบรายชื่อนักเรียนตามตัวกรอง</div>
          ) : (
            filtered.map((s) => {
              const checked = selectedIds.has(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggleOne(s.id)}
                  className={`p-2.5 rounded-2xl border text-left flex items-center gap-2.5 transition cursor-pointer ${
                    checked
                      ? 'bg-teal-50/70 dark:bg-teal-950/40 border-teal-300 dark:border-teal-700'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 opacity-70 hover:opacity-100'
                  }`}
                >
                  {checked ? (
                    <CheckSquare className="w-4 h-4 text-teal-600 flex-none" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-300 flex-none" />
                  )}
                  <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center font-bold text-teal-600 flex-none">
                    {s.photo_url ? (
                      <img src={s.photo_url} alt="" className="w-full h-full object-cover" />
                    ) : (
                      (s.full_name || 'S').charAt(0)
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900 dark:text-white truncate">{s.full_name}</div>
                    <div className="text-[10px] text-slate-500 truncate">
                      <span className="font-mono">{s.student_code}</span> • {s.class_level || '-'}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60 dark:bg-slate-800/30">
          <div className="text-slate-600 dark:text-slate-300 font-semibold">
            เลือกพิมพ์ <b className="text-teal-600 dark:text-teal-400">{selectedStudents.length}</b> ใบ (ประมาณ {Math.ceil(selectedStudents.length / 8)} หน้า A4)
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800 font-semibold cursor-pointer"
            >
              ปิด
            </button>
            <button
              type="button"
              disabled={printing || selectedStudents.length === 0}
              onClick={handlePrintA4}
              className="px-5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-2 cursor-pointer shadow-xs"
            >
              {printing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
              {printing ? 'กำลังสร้างแผ่นบัตร...' : `พิมพ์บัตร A4 (${selectedStudents.length} ใบ)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
