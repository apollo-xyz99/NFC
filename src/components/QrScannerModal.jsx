import React, { useState, useRef, useEffect } from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { QrCode, Camera, Image as ImageIcon, Zap, X, CheckCircle2, AlertTriangle, FlipHorizontal, Minimize2 } from 'lucide-react';
import StudentPicker from './StudentPicker';
import { playBeep } from '../lib/supabase';
import { DEFAULT_QR_CONFIG, buildQrPayload, parseAndVerifyQrPayload } from '../lib/qrToken';

function decodeCanvasWithFlip(canvas, ctx) {
  const w = canvas.width;
  const h = canvas.height;
  if (!w || !h) return null;

  const imgData = ctx.getImageData(0, 0, w, h);
  const direct = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
  if (direct?.data) return direct.data;

  // Retry horizontally mirrored frame (fixes OBS Virtual Camera / front webcam mirror!)
  const flipCanvas = document.createElement('canvas');
  flipCanvas.width = w;
  flipCanvas.height = h;
  const fctx = flipCanvas.getContext('2d', { willReadFrequently: true });
  fctx.translate(w, 0);
  fctx.scale(-1, 1);
  fctx.drawImage(canvas, 0, 0);
  const flipData = fctx.getImageData(0, 0, w, h);
  const flipped = jsQR(flipData.data, w, h, { inversionAttempts: 'attemptBoth' });
  return flipped?.data || null;
}

export default function QrScannerModal({
  open,
  onClose,
  onReopen,
  onCamStateChange,
  students = [],
  qrConfig = DEFAULT_QR_CONFIG,
  soundEnabled = true,
  onRunQrScan,
  onRunScan,
  showToast,
}) {
  const [mode, setMode] = useState('camera'); // camera | upload | sim
  const [camActive, setCamActive] = useState(false);
  const [camError, setCamError] = useState('');
  const [mirrorPreview, setMirrorPreview] = useState(false);
  const [scanHint, setScanHint] = useState('พร้อมสแกน — นำ QR Code เข้ามาในกรอบสีเขียว');
  const [simStuId, setSimStuId] = useState('');
  const [simQrUrl, setSimQrUrl] = useState('');
  const [lastResult, setLastResult] = useState(null);
  const [cooldownSec, setCooldownSec] = useState(0);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const scanTimerRef = useRef(null);
  const cooldownRef = useRef(0);
  const lastCodeRef = useRef({ text: '', at: 0 });
  const scanningBusyRef = useRef(false);
  const cooldownTickerRef = useRef(null);
  const barcodeDetectorRef = useRef(null);
  const processQrRef = useRef(null);

  const GLOBAL_COOLDOWN_MS = 3500; // Wait 3.5s between any two camera scans
  const SAME_QR_COOLDOWN_MS = 8000; // Wait 8s before re-scanning the exact same QR code

  const stopCamera = () => {
    clearInterval(scanTimerRef.current);
    clearInterval(cooldownTickerRef.current);
    setCooldownSec(0);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCamActive(false);
    onCamStateChange?.(false);
  };

  // Only stop camera on full unmount — closing the modal keeps camera scanning in background!
  useEffect(() => () => stopCamera(), []);

  useEffect(() => {
    if (camActive && videoRef.current && streamRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play?.();
    }
  }, [open, camActive]);

  // Close modal on Escape (keeps background camera running if active)
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!simStuId && students.length > 0) {
      setSimStuId(students[0].id);
    }
  }, [students, simStuId]);

  const simStudent = students.find((s) => s.id === simStuId) || null;

  useEffect(() => {
    if (!simStudent) {
      setSimQrUrl('');
      return;
    }
    const payload = buildQrPayload(simStudent.student_code, qrConfig);
    QRCode.toDataURL(payload, { width: 180, margin: 1 })
      .then(setSimQrUrl)
      .catch(() => {});
  }, [simStudent?.id, simStudent?.student_code, qrConfig?.mode, qrConfig?.ttl_sec, qrConfig?.secret]);

  const startCooldownCountdown = (ms) => {
    const until = Date.now() + ms;
    clearInterval(cooldownTickerRef.current);
    setCooldownSec(Math.ceil(ms / 1000));
    cooldownTickerRef.current = setInterval(() => {
      const rem = Math.ceil((until - Date.now()) / 1000);
      if (rem <= 0) {
        clearInterval(cooldownTickerRef.current);
        setCooldownSec(0);
        setScanHint('กำลังสแกน — นำ QR Code เข้ามาในกรอบสีเขียว (ปิดหน้าต่างก็ยังสแกนต่อได้)');
      } else {
        setCooldownSec(rem);
      }
    }, 250);
  };

  const processQrPayload = async (rawText, source = 'camera') => {
    const text = String(rawText || '').trim();
    if (!text || scanningBusyRef.current) return;

    const now = Date.now();
    if (source === 'camera') {
      if (now - cooldownRef.current < GLOBAL_COOLDOWN_MS) return;
      if (lastCodeRef.current.text === text && now - lastCodeRef.current.at < SAME_QR_COOLDOWN_MS) {
        return;
      }
    } else if (now - cooldownRef.current < 800) {
      return;
    }

    scanningBusyRef.current = true;
    cooldownRef.current = now;
    lastCodeRef.current = { text, at: now };
    if (source === 'camera') startCooldownCountdown(GLOBAL_COOLDOWN_MS);
    setScanHint(`อ่าน QR สำเร็จ: ${text}`);

    try {
      const parsed = parseAndVerifyQrPayload(text, qrConfig);
      if (!parsed.ok) {
        playBeep('error', soundEnabled);
        setLastResult({ ok: false, msg: parsed.message });
        setScanHint(parsed.message);
        showToast(parsed.message, 'error', 5000);
        return;
      }

      let res = null;
      if (parsed.kind === 'student_code') {
        const stu = students.find((s) => String(s.student_code).trim() === parsed.value);
        res = await onRunQrScan(parsed.value, stu);
      } else {
        // Check if raw text matches a student_code directly
        const byCode = students.find((s) => String(s.student_code).trim() === parsed.value);
        if (byCode) {
          res = await onRunQrScan(byCode.student_code, byCode);
        } else {
          // Otherwise treat as raw NFC UID encoded inside QR
          res = await onRunScan(parsed.value.toUpperCase(), 'QR');
        }
      }

      if (res) {
        const ok = ['in', 'out', 'already_in', 'already_out'].includes(res.status);
        setLastResult({
          ok,
          student: res,
          msg: `${res.full_name ? `${res.full_name}: ` : ''}${res.message || res.status}`,
        });
      }
    } finally {
      scanningBusyRef.current = false;
    }
  };
  processQrRef.current = processQrPayload;

  const startCamera = async () => {
    setCamError('');
    setScanHint('กำลังเปิดกล้อง...');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCamActive(true);
      onCamStateChange?.(true);
      setScanHint('กำลังสแกน — นำ QR Code เข้ามาในกรอบสีเขียว (ปิดหน้าต่างก็ยังสแกนต่อได้)');

      if ('BarcodeDetector' in window && !barcodeDetectorRef.current) {
        try {
          barcodeDetectorRef.current = new window.BarcodeDetector({ formats: ['qr_code'] });
        } catch {
          barcodeDetectorRef.current = null;
        }
      }

      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play?.();
        }
      }, 60);

      scanTimerRef.current = setInterval(async () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return;

        // 1. Try hardware-accelerated Chrome BarcodeDetector first
        if (barcodeDetectorRef.current) {
          try {
            const codes = await barcodeDetectorRef.current.detect(video);
            if (codes?.length > 0 && codes[0].rawValue) {
              processQrRef.current?.(codes[0].rawValue);
              return;
            }
          } catch {
            // Fall through to jsQR
          }
        }

        // 2. Fallback to jsQR (normal + auto-flipped for mirrored OBS/front camera!)
        const scale = Math.min(1, 720 / video.videoWidth);
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const decoded = decodeCanvasWithFlip(canvas, ctx);
        if (decoded) processQrRef.current?.(decoded);
      }, 180);
    } catch {
      setCamError('เปิดกล้องไม่สำเร็จ — ตรวจสอบว่ากด "Start Virtual Camera" ใน OBS หรืออนุญาตสิทธิ์กล้องใน Chrome แล้ว');
      setScanHint('');
    }
  };

  const handleImageFile = (file) => {
    if (!file) return;
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const decoded = decodeCanvasWithFlip(canvas, ctx);
      if (decoded) {
        processQrPayload(decoded, 'upload');
      } else {
        setLastResult({ ok: false, msg: 'ไม่พบ QR Code ในรูปภาพนี้ กรุณาลองรูปที่คมชัดขึ้น' });
        showToast('ไม่พบ QR Code ในรูปภาพนี้', 'warning');
      }
    };
    img.src = url;
  };

  if (!open && !camActive) return null;

  return (
    <>
      {/* Hidden offscreen video + canvas keeps scanning QR continuously even when modal is closed! */}
      {!open && camActive && (
        <>
          {/* Keep 1x1 inside viewport so Chrome never throttles video frame decoding */}
          <video ref={videoRef} playsInline muted className="fixed bottom-0 right-0 w-px h-px opacity-[0.01] pointer-events-none" />
          <canvas ref={canvasRef} className="hidden" />
          <div className="fixed bottom-4 right-4 z-40 flex items-center gap-2 px-3.5 py-2 rounded-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-emerald-300 dark:border-emerald-700 shadow-xl text-xs no-print animate-scaleUp">
            <span className={`w-2.5 h-2.5 rounded-full ${cooldownSec > 0 ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse'}`} />
            <span className={`font-bold ${cooldownSec > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300'}`}>
              {cooldownSec > 0 ? `พักกล้อง ${cooldownSec} วิ (กันสแกนรัว)` : 'กล้อง QR สแกนเบื้องหลังอยู่'}
            </span>
            <button
              type="button"
              onClick={onReopen}
              className="px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-bold hover:bg-indigo-100 cursor-pointer"
            >
              ดูภาพกล้อง
            </button>
            <button
              type="button"
              onClick={stopCamera}
              className="px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-950 text-rose-600 dark:text-rose-400 font-bold hover:bg-rose-100 cursor-pointer"
            >
              ปิดกล้อง
            </button>
          </div>
        </>
      )}

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="สแกนเช็คชื่อด้วย QR Code"
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 no-print"
          onClick={(e) => e.target === e.currentTarget && onClose()}
        >
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-lg w-full p-5 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4 text-xs animate-scaleUp">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
              <QrCode className="w-5 h-5 text-indigo-600" />
              สแกนเช็คชื่อด้วย QR Code
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                qrConfig?.mode === 'dynamic'
                  ? 'bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}>
                {qrConfig?.mode === 'dynamic'
                  ? (qrConfig?.allow_static_cards ? `🔒 กันแคป ${qrConfig.ttl_sec || 60} วิ + บัตร A4` : `🔒 กันแคป ${qrConfig.ttl_sec || 60} วิ (เข้มงวด)`)
                  : '🔓 โหมด QR คงที่'}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500">รองรับกล้องมือถือ / OBS Virtual Camera / อัปโหลดรูป / จำลอง</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างสแกน QR"
            className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800">
          {[
            { id: 'camera', label: 'กล้องสด / OBS', Icon: Camera },
            { id: 'upload', label: 'อัปโหลดรูป QR', Icon: ImageIcon },
            { id: 'sim', label: 'จำลองสแกน QR', Icon: Zap },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`py-2 px-2 rounded-xl font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                mode === id
                  ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>

        {/* Mode 1: Live Camera / OBS Virtual Camera */}
        {mode === 'camera' && (
          <div className="space-y-2.5">
            <div className="relative w-full aspect-video rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full h-full object-cover ${camActive ? 'block' : 'hidden'} ${mirrorPreview ? '-scale-x-100' : ''}`}
              />
              <canvas ref={canvasRef} className="hidden" />
              {camActive && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-44 h-44 rounded-2xl border-2 border-emerald-400 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
                </div>
              )}
              {!camActive && (
                <button
                  type="button"
                  onClick={startCamera}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center gap-2 cursor-pointer shadow-lg"
                >
                  <Camera className="w-4 h-4" /> เปิดกล้องสแกน QR
                </button>
              )}
            </div>
            {camError && <p className="text-rose-500 text-[11px] font-medium">{camError}</p>}
            {camActive && (
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[11px] font-semibold truncate ${cooldownSec > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                  {cooldownSec > 0 ? `รอ ${cooldownSec} วินาที ก่อนสแกนครั้งถัดไป (รหัสเดิมรอ 8 วิ)` : scanHint}
                </span>
                <div className="flex items-center gap-1.5 flex-none">
                  <button
                    type="button"
                    onClick={() => setMirrorPreview((m) => !m)}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-1 cursor-pointer"
                    title="กลับด้านภาพพรีวิว"
                  >
                    <FlipHorizontal className="w-3.5 h-3.5" /> กลับด้าน
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold flex items-center gap-1 cursor-pointer"
                    title="ปิดหน้าต่างนี้แต่ให้กล้องสแกน QR เบื้องหลังต่อ"
                  >
                    <Minimize2 className="w-3.5 h-3.5" /> สแกนเบื้องหลัง
                  </button>
                  <button type="button" onClick={stopCamera} className="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-600 font-bold cursor-pointer">
                    ปิดกล้อง
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Mode 2: Upload QR Image */}
        {mode === 'upload' && (
          <label className="block p-7 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-400 bg-slate-50/70 dark:bg-slate-800/40 text-center cursor-pointer transition">
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                handleImageFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <ImageIcon className="w-8 h-8 mx-auto text-indigo-600 mb-2" />
            <div className="font-bold text-sm text-slate-800 dark:text-white">
              คลิกเลือกรูป QR บัตรนักเรียน (หรือแคปหน้าจอมาอัปโหลด)
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              อ่าน QR อัตโนมัติ (รองรับทั้งภาพปกติและภาพกลับด้าน) และบันทึกเช็คชื่อจริงทันที
            </p>
          </label>
        )}

        {/* Mode 3: Simulator */}
        {mode === 'sim' && (
          <div className="space-y-3">
            <StudentPicker
              students={students}
              value={simStuId}
              valueKey="id"
              onChange={setSimStuId}
              placeholder="เลือกนักเรียนเพื่อจำลองสแกน QR..."
            />
            {simStudent && (
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row items-center gap-4">
                {simQrUrl && (
                  <img src={simQrUrl} alt="QR" className="w-28 h-28 rounded-xl bg-white p-1.5 border border-slate-200 flex-none" />
                )}
                <div className="flex-1 min-w-0 text-center sm:text-left space-y-2">
                  <div className="font-bold text-sm text-slate-900 dark:text-white truncate">{simStudent.full_name}</div>
                  <div className="font-mono text-[10px] text-slate-500 break-all">
                    {buildQrPayload(simStudent.student_code, qrConfig)}
                  </div>
                  <div className="flex flex-wrap gap-1.5 justify-center sm:justify-start">
                    <button
                      type="button"
                      onClick={() => processQrPayload(buildQrPayload(simStudent.student_code, qrConfig), 'sim')}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Zap className="w-4 h-4" /> สแกน QR สด
                    </button>
                    <button
                      type="button"
                      onClick={() => processQrPayload(`NFC_QR:${simStudent.student_code}`, 'sim')}
                      className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-bold cursor-pointer"
                      title="ทดสอบสแกน QR คงที่ / ภาพแคปเก่า เพื่อดูความต่างระหว่างเปิดและปิดโหมดกันแคป"
                    >
                      ทดสอบ QR คงที่/แคปเก่า
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Live Scan Result Card inside Modal */}
        {lastResult && (
          <div
            className={`p-3.5 rounded-2xl border flex items-center gap-3 animate-scaleUp ${
              lastResult.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
            }`}
          >
            {lastResult.student?.photo_url ? (
              <img src={lastResult.student.photo_url} alt="" className="w-11 h-11 rounded-xl object-cover flex-none" />
            ) : lastResult.ok ? (
              <CheckCircle2 className="w-6 h-6 flex-none" />
            ) : (
              <AlertTriangle className="w-6 h-6 flex-none" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[10px] font-bold">📱 QR Code</span>
                {lastResult.student?.student_code && (
                  <span className="font-mono text-[10px] opacity-80">{lastResult.student.student_code}</span>
                )}
              </div>
              <div className="font-bold text-xs mt-1 leading-snug">{lastResult.msg}</div>
            </div>
          </div>
        )}
          </div>
        </div>
      )}
    </>
  );
}
