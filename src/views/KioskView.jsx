import React, { useEffect, useState } from 'react';
import {
  Wifi, Clock, Calendar, CreditCard, CheckCircle2, AlertTriangle, Cpu, Users, LogIn, LogOut, QrCode, Radio, Maximize2, Minimize2, Usb, HardDrive,
} from 'lucide-react';
import { fmtTime, THAI_DAYS, THAI_MONTHS_FULL } from '../lib/supabase';
import TimeSimControls from '../components/TimeSimControls';

function formatThaiDate(d) {
  return `วัน${THAI_DAYS[d.getDay()]}ที่ ${d.getDate()} ${THAI_MONTHS_FULL[d.getMonth()]} ${d.getFullYear() + 543}`;
}

export default function KioskView({
  latestScan,
  todayFeed = [],
  timeSim,
  scanSchedule = { in_start: '05:00', in_end: '07:50', out_start: '12:00', out_end: '19:00' },
  realtimeStatus,
  isAdmin,
  qrCamRunning,
  backendMode = 'auto',
  activeBackend = 'cloud',
  dualHealth = { cloudOk: true, localOk: false },
  pendingLocalSync = 0,
  usbConnected = false,
  onToggleUsbEsp32,
  kioskOptions = { fullscreenBtn: false, voiceAnnounce: false },
  isFullscreen = false,
  onToggleFullscreen,
  onOpenQrScanner,
  onSetTimeSim,
  onResetSimDay,
  onOpenLab3D,
}) {
  const [now, setNow] = useState(new Date());
  const [showSimPanel, setShowSimPanel] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const clockStr = now.toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour12: false });
  const dateStr = formatThaiDate(now);
  const simDateObj = timeSim?.enabled && timeSim?.simulated_date ? new Date(`${timeSim.simulated_date}T00:00:00`) : null;
  const displayClock = timeSim?.enabled ? `${String(timeSim.simulated_time || '06:30:00').slice(0, 5)}:00` : clockStr;
  const displayDate = simDateObj && !Number.isNaN(simDateObj.getTime()) ? formatThaiDate(simDateObj) : dateStr;

  const checkedInCount = todayFeed.filter((r) => r.time_in).length;
  const checkedOutCount = todayFeed.filter((r) => r.time_out).length;

  const getScanMeta = (scan) => {
    if (!scan) return null;
    const st = scan.status;
    if (st === 'in') return { badge: 'เช็คชื่อเข้าสำเร็จ', badgeCls: 'bg-emerald-600 text-white', borderCls: 'border-emerald-400', msgCls: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800' };
    if (st === 'out') return { badge: 'เช็คชื่อออกสำเร็จ', badgeCls: 'bg-indigo-600 text-white', borderCls: 'border-indigo-400', msgCls: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800' };
    if (st === 'already_in' || st === 'already_out') return { badge: st === 'already_in' ? 'เช็คเข้าแล้ววันนี้' : 'เช็คครบแล้ววันนี้', badgeCls: 'bg-teal-600 text-white', borderCls: 'border-teal-400', msgCls: 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800' };
    if (st === 'saturday') return { badge: 'วันเสาร์ (วันหยุด)', badgeCls: 'bg-amber-600 text-white', borderCls: 'border-amber-400', msgCls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800' };
    if (st === 'sunday') return { badge: 'วันอาทิตย์ (วันหยุด)', badgeCls: 'bg-amber-600 text-white', borderCls: 'border-amber-400', msgCls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800' };
    if (st === 'weekend') return { badge: 'วันหยุด ส.-อา.', badgeCls: 'bg-amber-600 text-white', borderCls: 'border-amber-400', msgCls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800' };
    if (st === 'holiday') return { badge: 'วันหยุดนักขัตฤกษ์', badgeCls: 'bg-amber-600 text-white', borderCls: 'border-amber-400', msgCls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800' };
    if (st === 'unknown') return { badge: 'ไม่พบบัตรในระบบ', badgeCls: 'bg-rose-600 text-white', borderCls: 'border-rose-400', msgCls: 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800' };
    return { badge: 'อยู่นอกเวลา / ไม่บันทึก', badgeCls: 'bg-rose-600 text-white', borderCls: 'border-rose-400', msgCls: 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800' };
  };

  const meta = getScanMeta(latestScan);
  const nfcReady = !String(realtimeStatus || '').includes('กำลังเชื่อมต่อ');

  return (
    <div className="space-y-5">
      {/* Status & Live Clock Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {/* Live Readiness Indicators (Visible to everyone) */}
          <span
            title={realtimeStatus || 'Realtime พร้อมทำงาน'}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
              nfcReady
                ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                : 'bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${nfcReady ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
            <Wifi className="w-3.5 h-3.5" />
            {nfcReady ? 'NFC พร้อมใช้งาน' : 'กำลังเชื่อมต่อ NFC...'}
          </span>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
              qrCamRunning
                ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${qrCamRunning ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
            <QrCode className="w-3.5 h-3.5" />
            {qrCamRunning ? 'QR Code พร้อมใช้งาน' : 'QR Code ปิดอยู่'}
          </span>

          {timeSim?.enabled && (
            <button
              type="button"
              onClick={() => isAdmin && setShowSimPanel((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5" />
              จำลอง: {timeSim.simulated_date || 'วันนี้'} {String(timeSim.simulated_time || '').slice(0, 5)} น.
            </button>
          )}

          {(backendMode === 'local' || dualHealth.localOk || activeBackend === 'local' || pendingLocalSync > 0) && (
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                backendMode === 'auto' && activeBackend === 'local'
                  ? 'bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                  : backendMode === 'local'
                  ? 'bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800'
                  : 'bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${
                backendMode === 'auto' && activeBackend === 'local'
                  ? 'bg-amber-500 animate-pulse'
                  : 'bg-emerald-500'
              }`} />
              <HardDrive className="w-3.5 h-3.5" />
              {backendMode === 'auto' && activeBackend === 'local'
                ? `คอมพยุงระบบแทนอยู่ (รอ Cloud${pendingLocalSync > 0 ? ` • ค้างซิงค์ ${pendingLocalSync}` : ''})`
                : backendMode === 'local'
                ? 'Local SQLite (แผน 2)'
                : dualHealth.cloudOk && dualHealth.localOk
                ? `Cloud + คอมพร้อมพยุง${pendingLocalSync > 0 ? ` (ซิงค์ ${pendingLocalSync})` : ''}`
                : `รอซิงค์ ${pendingLocalSync}`}
            </span>
          )}

          {/* QR Scanner Control — Admin ONLY */}
          {isAdmin && (
            <button
              type="button"
              onClick={onOpenQrScanner}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold shadow-xs transition cursor-pointer ${
                qrCamRunning
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-700 text-white'
              }`}
            >
              {qrCamRunning && <span className="w-2 h-2 rounded-full bg-white animate-pulse" />}
              <QrCode className="w-3.5 h-3.5" />
              {qrCamRunning ? 'ดูกล้อง QR (Admin)' : 'เปิดสแกน QR (Admin)'}
            </button>
          )}

          {/* Direct USB ESP32 Bridge — Admin ONLY (when Chrome/Edge supports Web Serial) */}
          {isAdmin && typeof navigator !== 'undefined' && 'serial' in navigator && (
            <button
              type="button"
              onClick={onToggleUsbEsp32}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border transition cursor-pointer ${
                usbConnected
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
              title="เสียบสาย USB จาก ESP32 ตรงเข้าคอม — สแกนได้แม้ Wi-Fi / Router พัง!"
            >
              <Usb className="w-3.5 h-3.5" />
              {usbConnected ? 'ESP32 USB เชื่อมอยู่' : 'เชื่อม ESP32 (USB)'}
            </button>
          )}
          {kioskOptions?.fullscreenBtn && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              {isFullscreen ? 'ออกจากเต็มจอ' : 'เต็มจอ Kiosk'}
            </button>
          )}
          {isAdmin && !isFullscreen && (
            <>
              <button
                type="button"
                onClick={() => setShowSimPanel((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition cursor-pointer ${
                  showSimPanel
                    ? 'bg-amber-500 text-white border-amber-500'
                    : 'bg-amber-50 dark:bg-amber-950 hover:bg-amber-100 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                จำลองวัน/เวลา
              </button>
              <button
                type="button"
                onClick={onOpenLab3D}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-teal-50 dark:bg-teal-950 hover:bg-teal-100 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 transition cursor-pointer"
              >
                <Cpu className="w-3.5 h-3.5" />
                จำลอง ESP32 3D (Admin)
              </button>
            </>
          )}
        </div>

        <div className="text-left sm:text-right">
          <div className={`text-2xl sm:text-3xl font-extrabold font-mono tracking-tight ${timeSim?.enabled ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-white'}`}>
            {displayClock}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {timeSim?.enabled && <span className="font-bold text-amber-600 dark:text-amber-400 mr-1">[จำลอง]</span>}
            {displayDate}
          </div>
        </div>
      </div>

      {/* Collapsible Admin Date & Time Simulator right on Kiosk */}
      {isAdmin && showSimPanel && onSetTimeSim && (
        <div className="animate-scaleUp">
          <TimeSimControls
            timeSim={timeSim}
            onSetTimeSim={onSetTimeSim}
            onResetSimDay={onResetSimDay}
            isAdmin={isAdmin}
            title="จำลองวันและเวลาสแกน (มีผลทั้ง NFC และ QR ทันที)"
          />
        </div>
      )}

      {/* Main Split: Active Scan Card + Today Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Scan Display Card */}
        <div
          aria-live="polite"
          className={`lg:col-span-8 bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border-2 shadow-sm transition-colors flex flex-col justify-center min-h-[380px] ${
            meta ? meta.borderCls : 'border-slate-200 dark:border-slate-800'
          }`}
        >
          {!latestScan ? (
            <div className="text-center space-y-4 py-8">
              <div className="w-24 h-24 mx-auto rounded-3xl bg-teal-50 dark:bg-teal-950/70 border border-teal-200 dark:border-teal-800 text-teal-600 dark:text-teal-400 flex items-center justify-center shadow-inner">
                <CreditCard className="w-12 h-12" />
              </div>
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                  {qrCamRunning
                    ? 'พร้อมเช็คชื่อ (บัตร NFC และ QR Code พร้อมใช้งาน)'
                    : 'พร้อมเช็คชื่อด้วยบัตร NFC'}
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                  {qrCamRunning
                    ? 'แตะบัตรนักเรียนที่เครื่องอ่าน NFC หรือแสดง QR Code หน้ากล้องเพื่อเช็คชื่อ'
                    : 'แตะบัตรนักเรียนที่เครื่องอ่าน NFC เพื่อเช็คชื่อ'}
                </p>
              </div>

              {/* Channel Readiness Badges */}
              <div className="inline-flex flex-wrap justify-center gap-2 text-xs">
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-bold border ${
                    nfcReady
                      ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                      : 'bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                  }`}
                >
                  <Radio className="w-3.5 h-3.5" />
                  บัตร NFC: {nfcReady ? 'พร้อมใช้งาน' : 'กำลังเชื่อมต่อ...'}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-bold border ${
                    qrCamRunning
                      ? 'bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  กล้อง QR Code: {qrCamRunning ? 'พร้อมสแกน' : 'ยังไม่เปิดใช้งาน'}
                </span>
              </div>

              <div className="inline-flex flex-wrap justify-center gap-2 text-xs pt-1">
                <span className="px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  เช็คเข้า: {scanSchedule?.in_start || '05:00'} - {scanSchedule?.in_end || '07:50'} น.
                </span>
                <span className="px-3 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  เช็คออก: {scanSchedule?.out_start || '12:00'} - {scanSchedule?.out_end || '19:00'} น.
                </span>
                <span className="px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  หยุดวันเสาร์ - อาทิตย์
                </span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col md:flex-row items-center gap-6 sm:gap-8 animate-scaleUp">
              {/* Photo + Status Pill */}
              <div className="relative flex-none">
                <div className="w-40 h-48 sm:w-44 sm:h-52 rounded-3xl overflow-hidden bg-slate-100 dark:bg-slate-800 border-4 border-white dark:border-slate-700 shadow-lg flex items-center justify-center">
                  {latestScan.photo_url ? (
                    <img src={latestScan.photo_url} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-5xl font-extrabold text-teal-600 dark:text-teal-400">
                      {(latestScan.full_name || '?').charAt(0)}
                    </span>
                  )}
                </div>
                <span
                  className={`absolute -bottom-3 left-1/2 -translate-x-1/2 px-4 py-1 rounded-full text-xs font-bold shadow-md whitespace-nowrap ${meta.badgeCls}`}
                >
                  {meta.badge}
                </span>
              </div>

              {/* Student Details */}
              <div className="flex-1 min-w-0 w-full space-y-4 text-center md:text-left">
                <div className="flex flex-wrap items-center justify-center md:justify-start gap-2">
                  <span className="inline-block px-3 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-mono font-semibold">
                    รหัส: {latestScan.student_code || latestScan.card_uid || '–'}
                  </span>
                  {latestScan.scan_method === 'QR' ? (
                    <span className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-xs font-bold">
                      <QrCode className="w-3.5 h-3.5" /> สแกนผ่าน QR Code
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full bg-teal-100 dark:bg-teal-950 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 text-xs font-bold">
                      <Radio className="w-3.5 h-3.5" /> สแกนผ่านบัตร NFC
                    </span>
                  )}
                </div>
                <div>
                  <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mt-1.5 truncate">
                    {latestScan.full_name || 'บัตรยังไม่ลงทะเบียน'}
                  </h2>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-left">
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] text-slate-400">ระดับชั้น / ปีการศึกษา</div>
                    <div className="font-bold text-sm text-slate-800 dark:text-slate-100">
                      {latestScan.class_level || '–'} {latestScan.academic_year ? `(ปี ${latestScan.academic_year})` : ''}
                    </div>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] text-slate-400">แผนกวิชา</div>
                    <div className="font-bold text-sm text-slate-800 dark:text-slate-100 truncate">
                      {latestScan.department || '–'}
                    </div>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] text-slate-400">เวลาที่สแกน</div>
                    <div className="font-bold text-sm font-mono text-teal-700 dark:text-teal-400">
                      {fmtTime(latestScan.scanned_at || new Date())} น.
                    </div>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] text-slate-400">มาเรียนสะสม</div>
                    <div className="font-bold text-sm text-emerald-700 dark:text-emerald-400">
                      {latestScan.total_days ?? 0} วัน
                    </div>
                  </div>
                </div>

                <div className={`p-3 rounded-2xl border text-xs font-medium flex items-center gap-2 ${meta.msgCls}`}>
                  {['in', 'out', 'already_in', 'already_out'].includes(latestScan.status) ? (
                    <CheckCircle2 className="w-4 h-4 flex-none" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 flex-none" />
                  )}
                  <span>{latestScan.message}</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Today Feed Sidebar */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-1.5">
                <Users className="w-4 h-4 text-teal-600" />
                {timeSim?.enabled && timeSim?.simulated_date ? `ประวัติสแกน (${timeSim.simulated_date})` : 'ประวัติสแกนวันนี้'}
              </h3>
              <p className="text-[11px] text-slate-400">อัปเดตอัตโนมัติ Realtime</p>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-300">
              {todayFeed.length} คน
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 mb-4">
            <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-100 dark:border-emerald-900 text-center">
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium flex items-center justify-center gap-1">
                <LogIn className="w-3 h-3" /> เช็คเข้าแล้ว
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400 mt-0.5">
                {checkedInCount}
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-100 dark:border-amber-900 text-center">
              <div className="text-[11px] text-amber-700 dark:text-amber-300 font-medium flex items-center justify-center gap-1">
                <LogOut className="w-3 h-3" /> เช็คออกแล้ว
              </div>
              <div className="text-2xl font-extrabold text-amber-700 dark:text-amber-400 mt-0.5">
                {checkedOutCount}
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[290px] space-y-2 custom-scroll pr-1">
            {todayFeed.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">ยังไม่มีการสแกนในวันนี้</div>
            ) : (
              todayFeed.map((r) => {
                const s = r.students || {};
                return (
                  <div
                    key={r.id}
                    className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 flex items-center gap-3 text-xs"
                  >
                    <div className="w-9 h-9 rounded-xl bg-teal-100 dark:bg-teal-900 text-teal-700 dark:text-teal-300 font-bold flex items-center justify-center overflow-hidden flex-none">
                      {s.photo_url ? (
                        <img src={s.photo_url} alt="" className="w-full h-full object-cover" />
                      ) : (
                        (s.full_name || '?').charAt(0)
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-slate-800 dark:text-slate-100 truncate">
                        {s.full_name || 'ไม่ทราบชื่อ'}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                        <span>{s.student_code} • {s.class_level || '-'}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[9px] font-bold flex-none ${
                            r.scan_method === 'QR'
                              ? 'bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300'
                              : 'bg-teal-100 dark:bg-teal-950 text-teal-700 dark:text-teal-300'
                          }`}
                        >
                          {r.scan_method === 'QR' ? 'QR' : 'NFC'}
                        </span>
                      </div>
                    </div>
                    <div className="text-right font-mono text-[11px] flex-none">
                      <div className="text-emerald-600 dark:text-emerald-400 font-bold">
                        {r.time_in ? fmtTime(r.time_in) : '--:--'}
                      </div>
                      <div className="text-indigo-600 dark:text-indigo-400">
                        {r.time_out ? fmtTime(r.time_out) : '--:--'}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
