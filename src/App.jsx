import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import Navbar from './components/Navbar';
import ToastContainer from './components/Toast';
import ConfirmModal from './components/ConfirmModal';
import KioskView from './views/KioskView';
import StudentPortal from './views/StudentPortal';
import {
  getSupabase, getCloudSupabase, createLocalClient, fetchAllRows, getTodayStr, playBeep,
  getBackendMode, getActiveBackend, setActiveBackend, probeCloudHealth, checkLocalServerHealth,
  runLocalFallbackRpc, getLocalPendingQueue, syncLocalQueueToSupabase, mirrorSupabaseToLocal,
} from './lib/supabase';
import { DEFAULT_QR_CONFIG } from './lib/qrToken';

const AdminDashboard = lazy(() => import('./views/AdminDashboard'));
const QrScannerModal = lazy(() => import('./components/QrScannerModal'));

export default function App() {
  const [activeTab, setActiveTab] = useState(() => {
    const hash = window.location.hash.replace('#', '');
    return ['display', 'student', 'admin'].includes(hash) ? hash : 'display';
  });
  const [adminInitialSubTab, setAdminInitialSubTab] = useState('calendar');
  // Light Theme is the default! User can switch to Dark Mode anytime.
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('nfc_theme') === 'dark');
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem('nfc_sound') !== 'false');

  const [adminUser, setAdminUser] = useState(null);
  const [students, setStudents] = useState([]);
  const [todayFeed, setTodayFeed] = useState([]);
  const [latestScan, setLatestScan] = useState(null);
  const [latestUnknownScan, setLatestUnknownScan] = useState(null);
  const [timeSim, setTimeSim] = useState(null);
  const [holidays, setHolidays] = useState([]);
  const [notifyConfig, setNotifyConfig] = useState({ enabled: false, channel: 'telegram' });
  const [scanSchedule, setScanSchedule] = useState({ in_start: '05:00', in_end: '07:50', out_start: '12:00', out_end: '19:00' });
  const [qrConfig, setQrConfig] = useState(DEFAULT_QR_CONFIG);
  const [kioskOptions, setKioskOptions] = useState(() => {
    try {
      const saved = localStorage.getItem('nfc_kiosk_options');
      return saved ? { fullscreenBtn: false, voiceAnnounce: false, ...JSON.parse(saved) } : { fullscreenBtn: false, voiceAnnounce: false };
    } catch {
      return { fullscreenBtn: false, voiceAnnounce: false };
    }
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [kioskQrOpen, setKioskQrOpen] = useState(false);
  const [qrCamRunning, setQrCamRunning] = useState(false);
  const [backendMode, setBackendMode] = useState(() => getBackendMode());
  const [activeBackend, setActiveBackendState] = useState(() => getActiveBackend());
  const [dualHealth, setDualHealth] = useState({ cloudOk: true, localOk: false });
  const [bootTick, setBootTick] = useState(0);
  const [pendingLocalSync, setPendingLocalSync] = useState(0);
  const [usbConnected, setUsbConnected] = useState(false);
  const [realtimeStatus, setRealtimeStatus] = useState('กำลังเชื่อมต่อ Realtime...');
  const qrMethodMapRef = useRef({}); // tracks QR scans by `${work_date}:${student_code}` even before SQL migration
  const autoMirroredRef = useRef(false);
  const usbPortRef = useRef(null);
  const usbReaderRef = useRef(null);
  const handleRunScanRef = useRef(null);

  // Toasts & Confirm Modal
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState({ open: false });
  const confirmResolveRef = useRef(null);
  const idleTimerRef = useRef(null);
  const lastSeenScanIdRef = useRef(0);
  const recentLocalScanRef = useRef(null); // Prevents Realtime/Polling from overwriting QR->NFC or double-beeping
  const showScanCardRef = useRef(null);
  const loadTodayFeedRef = useRef(null);
  const loadTimeSimRef = useRef(null);
  const notifyConfigRef = useRef(notifyConfig);
  const kioskOptionsRef = useRef(kioskOptions);

  useEffect(() => {
    kioskOptionsRef.current = kioskOptions;
    try { localStorage.setItem('nfc_kiosk_options', JSON.stringify(kioskOptions)); } catch {}
  }, [kioskOptions]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      // Ignore browser fullscreen denial
    }
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('nfc_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem('nfc_sound', soundEnabled ? 'true' : 'false');
  }, [soundEnabled]);

  const showToast = useCallback((message, type = 'success', duration = 3800) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), duration);
  }, []);

  const showConfirm = useCallback((opts) => {
    setConfirmState({ open: true, ...opts });
    return new Promise((resolve) => {
      confirmResolveRef.current = resolve;
    });
  }, []);

  const handleConfirmChoice = (choice) => {
    setConfirmState({ open: false });
    if (confirmResolveRef.current) {
      confirmResolveRef.current(choice);
      confirmResolveRef.current = null;
    }
  };

  const handleSelectTab = (tab) => {
    setActiveTab(tab);
    window.location.hash = '#' + tab;
  };

  const activeWorkDate = timeSim?.enabled && timeSim?.simulated_date ? timeSim.simulated_date : getTodayStr();

  const loadStudents = useCallback(async () => {
    try {
      const list = await fetchAllRows('students', '*', 'student_code', true);
      setStudents(list);
    } catch (err) {
      console.warn('loadStudents:', err);
    }
  }, []);

  const loadTimeSim = useCallback(async () => {
    try {
      const sb = getSupabase();
      const { data } = await sb
        .from('system_settings')
        .select('key, value')
        .in('key', ['time_simulation', 'custom_holidays', 'notify_config', 'scan_schedule', 'qr_config']);
      (data || []).forEach((row) => {
        if (row.key === 'time_simulation' && row.value) setTimeSim(row.value);
        if (row.key === 'custom_holidays' && Array.isArray(row.value)) setHolidays(row.value);
        if (row.key === 'notify_config' && row.value) setNotifyConfig(row.value);
        if (row.key === 'scan_schedule' && row.value) setScanSchedule((prev) => ({ ...prev, ...row.value }));
        if (row.key === 'qr_config' && row.value) setQrConfig((prev) => ({ ...prev, ...row.value }));
      });
    } catch {
      // Ignore if table not ready
    }
  }, []);

  useEffect(() => { notifyConfigRef.current = notifyConfig; }, [notifyConfig]);

  const sendOptionalAlert = useCallback((scanData) => {
    const cfg = notifyConfigRef.current;
    if (!cfg?.enabled || !['in', 'out'].includes(scanData?.status)) return;
    const action = scanData.status === 'in' ? 'เช็คชื่อเข้าเรียน' : 'เช็คชื่อกลับบ้าน';
    const text = `🔔 [ระบบเช็คชื่อ NFC]\nนักเรียน: ${scanData.full_name || '-'} (${scanData.student_code || '-'})\nชั้น: ${scanData.class_level || '-'}\nสถานะ: ${action}\nเวลา: ${new Date().toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour12: false })} น.`;
    if (cfg.channel === 'telegram' && cfg.bot_token && cfg.chat_id) {
      fetch(`https://api.telegram.org/bot${cfg.bot_token.trim()}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: cfg.chat_id.trim(), text }),
      }).catch(() => {});
    } else if (cfg.channel === 'webhook' && cfg.webhook_url) {
      fetch(cfg.webhook_url.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, scan: scanData }),
      }).catch(() => {});
    }
  }, []);

  const loadTodayFeed = useCallback(async (overrideDate) => {
    try {
      const sb = getSupabase();
      const target = overrideDate || activeWorkDate;
      let { data, error } = await sb
        .from('attendance')
        .select('id, work_date, time_in, time_out, scan_method, students(student_code, full_name, class_level, photo_url)')
        .eq('work_date', target)
        .order('time_in', { ascending: false })
        .limit(100);
      if (error) {
        // Fallback if scan_method column hasn't been added via schema.sql yet
        const fallback = await sb
          .from('attendance')
          .select('id, work_date, time_in, time_out, students(student_code, full_name, class_level, photo_url)')
          .eq('work_date', target)
          .order('time_in', { ascending: false })
          .limit(100);
        data = fallback.data;
      }
      const enriched = (data || []).map((r) => {
        const key = `${r.work_date}:${r.students?.student_code || ''}`;
        return { ...r, scan_method: r.scan_method || qrMethodMapRef.current[key] || 'NFC' };
      });
      setTodayFeed(enriched);
    } catch (err) {
      console.warn('loadTodayFeed:', err);
    }
  }, [activeWorkDate]);

  const showScanCard = useCallback((scanData, isFromLiveTable = false) => {
    if (!scanData) return;
    if (scanData.id && scanData.id <= lastSeenScanIdRef.current) return;
    if (scanData.id) lastSeenScanIdRef.current = scanData.id;

    let resolvedMethod = scanData.scan_method || 'NFC';
    const recent = recentLocalScanRef.current;
    if (isFromLiveTable && recent && Date.now() - recent.at < 4500) {
      const sameCode = recent.studentCode && String(scanData.student_code || '').trim() === recent.studentCode;
      const sameUid = recent.cardUid && String(scanData.card_uid || '').trim().toUpperCase() === recent.cardUid;
      if (sameCode || sameUid) {
        resolvedMethod = scanData.scan_method === 'QR' ? 'QR' : recent.method;
        if (recent.shown) {
          // Local RPC already displayed & beeped this exact scan — keep its method and skip duplicate overwrite
          return;
        }
        recent.shown = true;
      }
    }

    const normalized = { ...scanData, scan_method: resolvedMethod };
    setLatestScan(normalized);
    sendOptionalAlert(normalized);
    if (normalized.status === 'unknown' && normalized.card_uid) {
      setLatestUnknownScan({ card_uid: normalized.card_uid, scanned_at: normalized.scanned_at || new Date().toISOString(), id: normalized.id || Date.now() });
    }
    const okStatuses = ['in', 'out', 'already_in', 'already_out'];
    playBeep(okStatuses.includes(normalized.status) ? 'success' : 'error', soundEnabled);
    if (kioskOptionsRef.current?.voiceAnnounce && 'speechSynthesis' in window) {
      const name = normalized.full_name || '';
      const spoken =
        normalized.status === 'in' ? `เช็คชื่อเข้าสำเร็จ ${name}` :
        normalized.status === 'out' ? `เช็คชื่อออกสำเร็จ ${name}` :
        normalized.status === 'already_in' ? `เช็คเข้าแล้ววันนี้ ${name}` :
        normalized.status === 'already_out' ? `เช็คครบแล้ววันนี้ ${name}` :
        normalized.status === 'unknown' ? 'ไม่พบข้อมูลในระบบ' :
        normalized.message || '';
      if (spoken) {
        try {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(spoken);
          u.lang = 'th-TH';
          u.rate = 1.05;
          window.speechSynthesis.speak(u);
        } catch {}
      }
    }
    clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => setLatestScan(null), 10000);
  }, [soundEnabled, sendOptionalAlert]);

  useEffect(() => { showScanCardRef.current = showScanCard; }, [showScanCard]);
  useEffect(() => { loadTodayFeedRef.current = loadTodayFeed; }, [loadTodayFeed]);
  useEffect(() => { loadTimeSimRef.current = loadTimeSim; }, [loadTimeSim]);

  // Initial session, data & Realtime setup
  const bootSystem = useCallback(async () => {
    const mode = getBackendMode();
    setBackendMode(mode);
    setActiveBackendState(getActiveBackend());
    setBootTick((t) => t + 1);
    const sb = getSupabase();
    try {
      const { data: sess } = await sb.auth.getSession();
      setAdminUser(sess?.session?.user || null);
      // Seed lastSeenScanIdRef so old scans don't flash on page reload
      const { data: latestRow } = await sb.from('live_scans').select('id').order('id', { ascending: false }).limit(1);
      lastSeenScanIdRef.current = latestRow?.[0]?.id || 0;
      await Promise.all([loadTimeSim(), loadStudents()]);
    } catch (err) {
      console.warn('bootSystem:', err);
    }
  }, [loadStudents, loadTimeSim]);

  useEffect(() => {
    bootSystem();
    return () => clearTimeout(idleTimerRef.current);
  }, [bootSystem]);

  useEffect(() => {
    loadTodayFeed(activeWorkDate);
  }, [activeWorkDate, loadTodayFeed]);

  // Bulletproof Realtime + 1.5s Polling Fallback (guarantees Velxio & real ESP32 scans always appear!)
  useEffect(() => {
    const sb = getSupabase();
    const chName = `nfc-live-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const ch = sb
      .channel(chName)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_scans' }, (payload) => {
        if (payload.new) {
          showScanCardRef.current?.(payload.new, true);
          loadTodayFeedRef.current?.();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'system_settings' }, () => {
        loadTimeSimRef.current?.();
      })
      .subscribe((status) => {
        if (getActiveBackend() === 'local') {
          setRealtimeStatus(
            getBackendMode() === 'auto'
              ? 'Local SQLite พยุงระบบแทนชั่วคราว (รอ Cloud กลับมา)'
              : 'Local SQLite Server พร้อมทำงาน (LAN / USB)'
          );
        } else if (status === 'SUBSCRIBED') {
          setRealtimeStatus('Realtime พร้อมทำงาน (ดักฟัง Velxio / ESP32 อัตโนมัติ)');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setRealtimeStatus('โหมดซิงค์อัตโนมัติ (Polling 1.5s)');
        }
      });

    // Polling fallback catches Velxio / ESP32 scans even if WebSocket Realtime drops or publication is off
    const pollId = setInterval(async () => {
      try {
        const { data } = await sb
          .from('live_scans')
          .select('*')
          .gt('id', lastSeenScanIdRef.current)
          .order('id', { ascending: true })
          .limit(5);
        if (data && data.length > 0) {
          const newest = data[data.length - 1];
          showScanCardRef.current?.(newest, true);
          loadTodayFeedRef.current?.();
        }
      } catch {
        // Ignore transient network poll errors
      }
    }, 1500);

    return () => {
      clearInterval(pollId);
      sb.removeChannel(ch);
    };
  }, [bootTick]);

  // Smart Auto-Failover + Auto-Recovery + Silent Mirror Heartbeat (Cloud & Local work TOGETHER!)
  useEffect(() => {
    if (backendMode === 'cloud') {
      setDualHealth({ cloudOk: true, localOk: false });
      setPendingLocalSync(0);
      return;
    }
    let stopped = false;

    const runHeartbeat = async () => {
      const [cloudRes, localRes] = await Promise.all([
        backendMode === 'local' ? Promise.resolve({ ok: false }) : probeCloudHealth(),
        checkLocalServerHealth(),
      ]);
      if (stopped) return;

      const cloudOk = Boolean(cloudRes?.ok);
      const localOk = Boolean(localRes?.ok);
      setDualHealth({ cloudOk, localOk });

      if (localOk) {
        setPendingLocalSync(localRes?.counts?.pendingSync || 0);
      }

      if (backendMode !== 'auto') return;

      const cur = getActiveBackend();

      // 1. Auto-Failover: Cloud went down, Local PC SQLite is alive -> take over seamlessly!
      if (!cloudOk && localOk && cur !== 'local') {
        setActiveBackend('local');
        setActiveBackendState('local');
        setBootTick((t) => t + 1);
        loadStudents();
        loadTodayFeedRef.current?.();
        showToast('⚡ เน็ต/Supabase ขัดข้อง — สลับมาใช้ Local SQLite ในคอมพยุงระบบให้อัตโนมัติแล้ว!', 'warning', 5000);
        return;
      }

      // 2. Auto-Recovery: Cloud came back online while failed over on Local -> sync queue & switch back!
      if (cloudOk && cur === 'local') {
        let syncedCount = 0;
        if (localOk) {
          try {
            const res = await syncLocalQueueToSupabase(getCloudSupabase());
            syncedCount = res.synced || 0;
            setPendingLocalSync(res.failed || 0);
          } catch {}
        }
        setActiveBackend('cloud');
        setActiveBackendState('cloud');
        setBootTick((t) => t + 1);
        loadStudents();
        loadTodayFeedRef.current?.();
        showToast(
          syncedCount > 0
            ? `✔ Supabase กลับมาแล้ว! ซิงค์ข้อมูลจากคอมขึ้น ${syncedCount} รายการ และกลับสู่โหมดหลักแล้ว`
            : '✔ Supabase กลับมาทำงานปกติแล้ว — สลับกลับสู่โหมดหลักอัตโนมัติ',
          'success',
          5000
        );
        return;
      }

      // 3. Both Cloud & Local alive: flush any leftover queue AND silently mirror students/settings to PC once!
      if (cloudOk && localOk && cur === 'cloud') {
        if ((localRes?.counts?.pendingSync || 0) > 0) {
          try {
            const res = await syncLocalQueueToSupabase(getCloudSupabase());
            if (!stopped && res.synced > 0) {
              setPendingLocalSync(res.failed || 0);
              loadTodayFeedRef.current?.();
              showToast(`ซิงค์ข้อมูลสำรองจากคอมขึ้น Supabase สำเร็จ ${res.synced} รายการ!`, 'success');
            }
          } catch {}
        }
        if (!autoMirroredRef.current) {
          autoMirroredRef.current = true;
          mirrorSupabaseToLocal(getCloudSupabase(), fetchAllRows).catch(() => {
            autoMirroredRef.current = false;
          });
        }
      }
    };

    runHeartbeat();
    const id = setInterval(runHeartbeat, 12000);
    window.addEventListener('online', runHeartbeat);
    window.addEventListener('offline', runHeartbeat);
    return () => {
      stopped = true;
      clearInterval(id);
      window.removeEventListener('online', runHeartbeat);
      window.removeEventListener('offline', runHeartbeat);
    };
  }, [backendMode, loadStudents, showToast]);

  // Direct USB Serial Bridge (Web Serial API) — works even when Wi-Fi & Router are completely down!
  const handleToggleUsbEsp32 = async () => {
    if (!('serial' in navigator)) {
      return showToast('เบราว์เซอร์นี้ไม่รองรับ Web Serial (กรุณาใช้ Chrome หรือ Edge บนคอมพิวเตอร์)', 'warning');
    }
    if (usbConnected) {
      try {
        await usbReaderRef.current?.cancel();
        await usbPortRef.current?.close();
      } catch {}
      usbReaderRef.current = null;
      usbPortRef.current = null;
      setUsbConnected(false);
      showToast('ตัดการเชื่อมต่อ ESP32 (USB) แล้ว', 'info');
      return;
    }
    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 115200 });
      usbPortRef.current = port;
      setUsbConnected(true);
      showToast('เชื่อมต่อ ESP32 ผ่านสาย USB สำเร็จ! แตะบัตรได้เลยแม้ไม่มี Wi-Fi', 'success');

      const decoder = new TextDecoderStream();
      port.readable.pipeTo(decoder.writable).catch(() => {});
      const reader = decoder.readable.getReader();
      usbReaderRef.current = reader;

      let buffer = '';
      let lastUid = '';
      let lastAt = 0;

      (async () => {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += value || '';
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || '';
            for (const line of lines) {
              const m = line.match(/UID:\s*([0-9A-Fa-f]{2}(?:\s+[0-9A-Fa-f]{2}){3,7})/);
              if (m) {
                const uid = m[1].trim().replace(/\s+/g, ' ').toUpperCase();
                const now = Date.now();
                if (uid !== lastUid || now - lastAt > 3000) {
                  lastUid = uid;
                  lastAt = now;
                  handleRunScanRef.current?.(uid, 'NFC');
                }
              }
            }
          }
        } catch {
          // Port unplugged or closed
        } finally {
          setUsbConnected(false);
          usbReaderRef.current = null;
          usbPortRef.current = null;
        }
      })();
    } catch (err) {
      if (err?.name !== 'NotFoundError') {
        showToast('เชื่อมต่อ USB ESP32 ไม่สำเร็จ: ' + err.message, 'error');
      }
    }
  };

  const handleRunScan = async (uid, method = 'NFC', studentCodeHint = '') => {
    const cleanUid = String(uid || '').trim().toUpperCase();
    const token = { studentCode: String(studentCodeHint || '').trim(), cardUid: cleanUid, method, at: Date.now(), shown: false };
    recentLocalScanRef.current = token;
    try {
      // If in Auto mode and currently failed over to Local, tag scan with x-queue-sync so it auto-syncs when Cloud recovers!
      if (getBackendMode() === 'auto' && getActiveBackend() === 'local') {
        const localData = await runLocalFallbackRpc('record_scan', { p_uid: cleanUid }, true);
        const tagged = { ...localData, scan_method: method };
        token.shown = true;
        showScanCard(tagged, false);
        loadTodayFeed();
        setPendingLocalSync((n) => n + 1);
        showToast(`[Local พยุงระบบ • ${cleanUid}] ${tagged.full_name || cleanUid}: ${tagged.message || tagged.status}`, 'warning', 4200);
        return tagged;
      }

      const sb = getSupabase();
      const { data, error } = await sb.rpc('record_scan', { p_uid: cleanUid });
      if (error) throw error;
      const tagged = { ...data, scan_method: method };
      if (tagged.student_code) {
        token.studentCode = String(tagged.student_code).trim();
        if (method === 'QR') qrMethodMapRef.current[`${activeWorkDate}:${tagged.student_code}`] = 'QR';
      }
      if (!token.shown) {
        token.shown = true;
        showScanCard(tagged, false);
      }
      loadTodayFeed();
      const okStatuses = ['in', 'out', 'already_in', 'already_out'];
      showToast(
        `[${method} • ${cleanUid}] ${tagged?.full_name ? `${tagged.full_name}: ` : ''}${tagged?.message || tagged?.status}`,
        okStatuses.includes(tagged?.status) ? 'success' : 'warning'
      );
      return tagged;
    } catch (err) {
      // Auto-Failover on scan: if Supabase/internet fails, store locally in PC SQLite and switch to Local seamlessly!
      if (getBackendMode() === 'auto') {
        try {
          const localData = await runLocalFallbackRpc('record_scan', { p_uid: cleanUid }, true);
          setActiveBackend('local');
          setActiveBackendState('local');
          setBootTick((t) => t + 1);
          const tagged = {
            ...localData,
            scan_method: method,
            message: `${localData?.message || ''} (บันทึกลงคอมรอซิงค์ Supabase)`,
          };
          token.shown = true;
          showScanCard(tagged, false);
          loadTodayFeed();
          setPendingLocalSync((n) => n + 1);
          showToast(`[คอมพยุงระบบแทน] บันทึก ${tagged.full_name || cleanUid} ลงคอมแล้ว (จะซิงค์ขึ้นเมื่อเน็ตมา)`, 'warning', 4500);
          return tagged;
        } catch (localErr) {
          showToast('เชื่อมต่อทั้ง Supabase และ Local Server ไม่ได้: ' + localErr.message, 'error');
          return null;
        }
      }
      showToast('เกิดข้อผิดพลาดในการสแกน: ' + err.message, 'error');
      return null;
    }
  };
  handleRunScanRef.current = handleRunScan;

  const handleRunQrScan = async (studentCode, studentObj) => {
    const code = String(studentCode).trim();
    const stu = studentObj || students.find((s) => String(s.student_code).trim() === code);
    const token = { studentCode: code, cardUid: String(stu?.card_uid || '').trim().toUpperCase(), method: 'QR', at: Date.now(), shown: false };
    recentLocalScanRef.current = token;
    try {
      if (getBackendMode() === 'auto' && getActiveBackend() === 'local') {
        const localData = await runLocalFallbackRpc('record_qr_scan', { p_student_code: code }, true);
        const tagged = { ...localData, scan_method: 'QR' };
        token.shown = true;
        showScanCard(tagged, false);
        loadTodayFeed();
        setPendingLocalSync((n) => n + 1);
        showToast(`[QR • Local พยุงระบบ] ${tagged.full_name || code}: ${tagged.message || tagged.status}`, 'warning', 4200);
        return tagged;
      }

      const sb = getSupabase();
      const { data, error } = await sb.rpc('record_qr_scan', { p_student_code: code });
      if (!error && data) {
        const tagged = { ...data, scan_method: 'QR' };
        qrMethodMapRef.current[`${activeWorkDate}:${code}`] = 'QR';
        if (!token.shown) {
          token.shown = true;
          showScanCard(tagged, false);
        }
        loadTodayFeed();
        const okStatuses = ['in', 'out', 'already_in', 'already_out'];
        showToast(
          `[QR • ${code}] ${tagged?.full_name ? `${tagged.full_name}: ` : ''}${tagged?.message || tagged?.status}`,
          okStatuses.includes(tagged?.status) ? 'success' : 'warning'
        );
        return tagged;
      }

      // Graceful fallback if record_qr_scan hasn't been deployed via schema.sql yet:
      if (!stu) {
        showToast(`ไม่พบรหัสนักเรียน ${code} ในระบบ`, 'error');
        return { status: 'unknown', scan_method: 'QR', message: `ไม่พบรหัสนักเรียน ${code}` };
      }
      if (stu.card_uid) {
        return handleRunScan(stu.card_uid, 'QR', code);
      }
      showToast(`${stu.full_name} ยังไม่มีบัตร NFC — กรุณารัน schema.sql ล่าสุดเพื่อเปิดใช้เช็ค QR โดยไม่ต้องผูกบัตร`, 'warning', 5500);
      return { status: 'unknown', scan_method: 'QR', full_name: stu.full_name, student_code: stu.student_code, message: 'กรุณารัน schema.sql ล่าสุด หรือผูกบัตร NFC ก่อน' };
    } catch (err) {
      if (getBackendMode() === 'auto') {
        try {
          const localData = await runLocalFallbackRpc('record_qr_scan', { p_student_code: code }, true);
          setActiveBackend('local');
          setActiveBackendState('local');
          setBootTick((t) => t + 1);
          const tagged = {
            ...localData,
            scan_method: 'QR',
            message: `${localData?.message || ''} (บันทึกลงคอมรอซิงค์ Supabase)`,
          };
          token.shown = true;
          showScanCard(tagged, false);
          loadTodayFeed();
          setPendingLocalSync((n) => n + 1);
          showToast(`[QR คอมพยุงระบบแทน] บันทึก ${tagged.full_name || code} ลงคอมแล้ว`, 'warning', 4500);
          return tagged;
        } catch (localErr) {
          showToast('สแกน QR ไม่สำเร็จทั้ง Cloud และ Local: ' + localErr.message, 'error');
          return null;
        }
      }
      showToast('สแกน QR ไม่สำเร็จ: ' + err.message, 'error');
      return null;
    }
  };

  const handleSetTimeSim = async (enabled, timeVal = '06:30:00', dateVal = '') => {
    try {
      const sb = getSupabase();
      const { error } = await sb.rpc('set_time_simulation', {
        p_enabled: enabled,
        p_time: timeVal || '06:30:00',
        p_date: dateVal || null,
      });
      if (error) throw error;
      const next = { enabled, simulated_time: timeVal, simulated_date: dateVal || null };
      setTimeSim(next);
      loadTodayFeed(enabled && dateVal ? dateVal : getTodayStr());
      showToast(
        enabled
          ? `เปิดโหมดจำลองเวลา: ${dateVal || 'วันนี้'} ${String(timeVal).slice(0, 5)} น.`
          : 'กลับสู่โหมดเวลาจริงเรียบร้อยแล้ว',
        'info'
      );
    } catch (err) {
      showToast('ตั้งค่าจำลองเวลาไม่สำเร็จ (อาจต้องล็อกอิน Admin ก่อน): ' + err.message, 'error');
    }
  };

  const handleResetSimDay = async () => {
    const ok = await showConfirm({
      title: 'รีเซ็ตประวัติสแกนของวันจำลอง',
      message: `ต้องการลบประวัติการสแกนทั้งหมดของวันที่ ${activeWorkDate} เพื่อเริ่มทดสอบแตะบัตรใหม่ใช่หรือไม่?`,
      confirmText: 'รีเซ็ตประวัติ',
      confirmType: 'danger',
    });
    if (!ok) return;
    try {
      const sb = getSupabase();
      const { error } = await sb.from('attendance').delete().eq('work_date', activeWorkDate);
      if (error) throw error;
      await sb.from('live_scans').delete().neq('id', 0);
      setLatestScan(null);
      loadTodayFeed();
      showToast(`รีเซ็ตประวัติวันที่ ${activeWorkDate} เรียบร้อยแล้ว`, 'success');
    } catch (err) {
      showToast('รีเซ็ตไม่สำเร็จ: ' + err.message, 'error');
    }
  };

  const handleAdminLogin = async (email, password) => {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const mode = getBackendMode();

    // If user typed admin@local in auto mode -> try Local directly
    if (mode === 'auto' && cleanEmail === 'admin@local') {
      const localSb = createLocalClient();
      const { data, error } = await localSb.auth.signInWithPassword({ email, password });
      if (error) {
        showToast('เข้าสู่ระบบ Local ไม่สำเร็จ: ' + error.message + ' (ตรวจสอบว่าเปิด npm.cmd run dev แล้ว)', 'error', 5000);
        return;
      }
      setActiveBackend('local');
      setActiveBackendState('local');
      setBootTick((t) => t + 1);
      setAdminUser(data.user);
      showToast('เข้าสู่ระบบ Admin (Local SQLite) สำเร็จ', 'success');
      loadStudents();
      return;
    }

    const sb = getSupabase();
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (!error && data?.user) {
      setAdminUser(data.user);
      showToast('เข้าสู่ระบบ Admin สำเร็จ', 'success');
      loadStudents();
      return;
    }

    // Auto-Failover Login: if primary backend is unreachable, try the other backend automatically!
    const errMsg = error?.message || '';
    const isNetworkErr = /fetch|network|timeout|เชื่อมต่อ/i.test(errMsg);
    if (mode === 'auto' && isNetworkErr) {
      const altTarget = getActiveBackend() === 'cloud' ? 'local' : 'cloud';
      const altSb = altTarget === 'local' ? createLocalClient() : getCloudSupabase();
      const altRes = await altSb.auth.signInWithPassword({ email, password });
      if (!altRes.error && altRes.data?.user) {
        setActiveBackend(altTarget);
        setActiveBackendState(altTarget);
        setBootTick((t) => t + 1);
        setAdminUser(altRes.data.user);
        showToast(
          altTarget === 'local'
            ? '⚡ Supabase ไม่ตอบสนอง — เข้าสู่ระบบผ่าน Local Server ในคอมแทนแล้ว'
            : '✔ เชื่อมต่อผ่าน Supabase Cloud สำเร็จแล้ว',
          'success'
        );
        loadStudents();
        return;
      }
    }

    showToast('เข้าสู่ระบบไม่สำเร็จ: ' + errMsg, 'error');
  };

  const handleAdminLogout = async () => {
    const sb = getSupabase();
    await sb.auth.signOut();
    setAdminUser(null);
    setKioskQrOpen(false);
    setQrCamRunning(false);
    showToast('ออกจากระบบ Admin แล้ว', 'info');
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 transition-colors">
      {!(isFullscreen && activeTab === 'display') && (
        <Navbar
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          soundEnabled={soundEnabled}
          onToggleSound={() => setSoundEnabled((s) => !s)}
          darkMode={darkMode}
          onToggleDark={() => setDarkMode((d) => !d)}
        />
      )}

      <main className="max-w-7xl mx-auto px-3 sm:px-6 py-5 sm:py-6">
        {activeTab === 'display' && (
          <KioskView
            latestScan={latestScan}
            todayFeed={todayFeed}
            timeSim={timeSim}
            scanSchedule={scanSchedule}
            realtimeStatus={realtimeStatus}
            isAdmin={Boolean(adminUser)}
            qrCamRunning={qrCamRunning}
            backendMode={backendMode}
            activeBackend={activeBackend}
            dualHealth={dualHealth}
            pendingLocalSync={pendingLocalSync}
            usbConnected={usbConnected}
            onToggleUsbEsp32={handleToggleUsbEsp32}
            kioskOptions={kioskOptions}
            isFullscreen={isFullscreen}
            onToggleFullscreen={handleToggleFullscreen}
            onOpenQrScanner={() => setKioskQrOpen(true)}
            onSetTimeSim={handleSetTimeSim}
            onResetSimDay={handleResetSimDay}
            onOpenLab3D={() => {
              setAdminInitialSubTab('lab3d');
              handleSelectTab('admin');
            }}
          />
        )}

        {activeTab === 'student' && <StudentPortal showToast={showToast} qrConfig={qrConfig} />}

        {activeTab === 'admin' && (
          <Suspense fallback={<div className="py-16 text-center text-xs text-slate-400">กำลังโหลดระบบจัดการผู้ดูแล...</div>}>
            <AdminDashboard
              adminUser={adminUser}
              onAdminLogin={handleAdminLogin}
              onAdminLogout={handleAdminLogout}
              students={students}
              onReloadStudents={loadStudents}
              showToast={showToast}
              showConfirm={showConfirm}
              onConfigChanged={bootSystem}
              darkMode={darkMode}
              timeSim={timeSim}
              onRunScan={handleRunScan}
              onRunQrScan={handleRunQrScan}
              onSetTimeSim={handleSetTimeSim}
              onResetSimDay={handleResetSimDay}
              initialSubTab={adminInitialSubTab}
              latestUnknownScan={latestUnknownScan}
              holidays={holidays}
              onHolidaysChange={setHolidays}
              notifyConfig={notifyConfig}
              onNotifyConfigChange={setNotifyConfig}
              scanSchedule={scanSchedule}
              onScanScheduleChange={setScanSchedule}
              qrConfig={qrConfig}
              onQrConfigChange={setQrConfig}
              kioskOptions={kioskOptions}
              onKioskOptionsChange={setKioskOptions}
              onOpenQrScanner={() => setKioskQrOpen(true)}
            />
          </Suspense>
        )}
      </main>

      {Boolean(adminUser) && (kioskQrOpen || qrCamRunning) && (
        <Suspense fallback={null}>
          <QrScannerModal
            open={kioskQrOpen}
            onClose={() => setKioskQrOpen(false)}
            onReopen={() => setKioskQrOpen(true)}
            onCamStateChange={setQrCamRunning}
            students={students}
            qrConfig={qrConfig}
            soundEnabled={soundEnabled}
            onRunScan={handleRunScan}
            onRunQrScan={handleRunQrScan}
            showToast={showToast}
          />
        </Suspense>
      )}

      <ToastContainer toasts={toasts} onRemove={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
      <ConfirmModal state={confirmState} onChoice={handleConfirmChoice} />
    </div>
  );
}
