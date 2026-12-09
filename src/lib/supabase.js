import { createClient } from '@supabase/supabase-js';
import {
  getBackendMode, getLocalServerUrl, setBackendConfig, createLocalClient,
  checkLocalServerHealth, runLocalFallbackRpc, getLocalPendingQueue,
  syncLocalQueueToSupabase, mirrorSupabaseToLocal, canReachLocalFromOrigin,
} from './localAdapter';

export {
  getBackendMode, getLocalServerUrl, setBackendConfig, createLocalClient,
  checkLocalServerHealth, runLocalFallbackRpc, getLocalPendingQueue,
  syncLocalQueueToSupabase, mirrorSupabaseToLocal, canReachLocalFromOrigin,
};

export const DEFAULT_SB_URL = 'https://fruuxilgwnoamuulvxwm.supabase.co';
export const DEFAULT_SB_KEY = 'sb_publishable_tdn9wcZGuSquA9zjYOjGzQ_8SMRkmTY';

export function getSbConfig() {
  return {
    url: localStorage.getItem('nfc_sb_url') || DEFAULT_SB_URL,
    key: localStorage.getItem('nfc_sb_key') || DEFAULT_SB_KEY,
    mode: getBackendMode(),
    localUrl: getLocalServerUrl(),
  };
}

let _sb = null;
let _cloudSb = null;
let _activeBackend = getBackendMode() === 'local' ? 'local' : 'cloud';

export function getActiveBackend() {
  return _activeBackend;
}

export function setActiveBackend(target) {
  const next = target === 'local' ? 'local' : 'cloud';
  if (_activeBackend !== next) {
    _activeBackend = next;
    _sb = null;
  }
  return _activeBackend;
}

export async function probeCloudHealth() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, error: 'Offline' };
  }
  const { url, key } = getSbConfig();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch(`${url}/rest/v1/students?select=id&limit=1`, {
      headers: { apikey: key },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, error: err?.message || 'Unreachable' };
  }
}

export function getCloudSupabase() {
  if (!_cloudSb) {
    const { url, key } = getSbConfig();
    _cloudSb = createClient(url, key);
  }
  return _cloudSb;
}

export function getSupabase() {
  if (!_sb) {
    const mode = getBackendMode();
    const useLocal = mode === 'local' || (mode === 'auto' && _activeBackend === 'local');
    _sb = useLocal ? createLocalClient(getLocalServerUrl()) : getCloudSupabase();
  }
  return _sb;
}

export function resetSupabaseClient(url, key, mode, localUrl) {
  if (url !== undefined && key !== undefined) {
    if (url && key) {
      localStorage.setItem('nfc_sb_url', url.trim());
      localStorage.setItem('nfc_sb_key', key.trim());
    } else {
      localStorage.removeItem('nfc_sb_url');
      localStorage.removeItem('nfc_sb_key');
    }
  }
  if (mode !== undefined || localUrl !== undefined) {
    setBackendConfig(mode ?? getBackendMode(), localUrl);
  }
  _activeBackend = getBackendMode() === 'local' ? 'local' : 'cloud';
  _cloudSb = null;
  _sb = null;
  return getSupabase();
}

/**
 * Paginated fetch to bypass Supabase PostgREST 1,000-row cap (supports 2,000+ students).
 */
export async function fetchAllRows(table, selectCols = '*', orderCol = 'id', ascending = true, applyFilter = null) {
  const sb = getSupabase();
  const pageSize = 1000;
  let all = [];
  let from = 0;

  while (true) {
    let q = sb.from(table).select(selectCols).order(orderCol, { ascending }).range(from, from + pageSize - 1);
    if (typeof applyFilter === 'function') q = applyFilter(q);
    const { data, error } = await q;
    if (error) throw error;
    if (!data || data.length === 0) break;
    all = all.concat(data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

export const THAI_MONTHS_FULL = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

export const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];

export const THAI_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

export function fmtTime(t) {
  if (!t) return '–';
  if (typeof t === 'string' && /^\d{2}:\d{2}(:\d{2})?$/.test(t.trim())) {
    return t.trim().substring(0, 5);
  }
  try {
    const d = new Date(t);
    if (isNaN(d.getTime())) {
      const m = String(t).match(/(\d{2}:\d{2})/);
      return m ? m[1] : String(t);
    }
    return d.toLocaleTimeString('th-TH', {
      timeZone: 'Asia/Bangkok',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return String(t);
  }
}

export function parseMinutes(t) {
  if (!t) return null;
  const str = fmtTime(t);
  if (!str || str === '–') return null;
  const [h, m] = str.split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
}

export function calcDuration(t1, t2) {
  const m1 = parseMinutes(t1);
  const m2 = parseMinutes(t2);
  if (m1 === null || m2 === null || m2 <= m1) return '-';
  const diff = m2 - m1;
  return `${Math.floor(diff / 60)} ชม. ${diff % 60} นาที`;
}

export function fmtDate(d) {
  if (!d) return '–';
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.trim())) {
    const [y, m, day] = d.trim().split('-').map(Number);
    return `${day} ${THAI_MONTHS_SHORT[m - 1]} ${y + 543}`;
  }
  try {
    return new Date(d).toLocaleDateString('th-TH', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return String(d);
  }
}

export function getTodayStr() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
}

let audioCtx = null;
export function playBeep(type = 'success', enabled = true) {
  if (!enabled) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (type === 'success') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1320, audioCtx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.18, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.25);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.25);
    } else if (type === 'error') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(240, audioCtx.currentTime);
      osc.frequency.setValueAtTime(180, audioCtx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.15, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.3);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.3);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, audioCtx.currentTime);
      gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.18);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.18);
    }
  } catch {
    // Ignore audio context errors when blocked by autoplay policy
  }
}

export function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function csvCell(v) {
  const s = String(v ?? '');
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Compress & resize image client-side (max 512px JPEG ~45KB) for fast Supabase Storage uploads. */
export function compressImage(file, maxSize = 512) {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxSize || height > maxSize) {
        const ratio = Math.min(maxSize / width, maxSize / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      canvas.toBlob((blob) => resolve(blob || file), 'image/jpeg', 0.82);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export async function uploadStudentPhoto(studentCode, file) {
  const sb = getSupabase();
  const compressed = await compressImage(file, 512);
  const path = `${String(studentCode).trim()}.jpg`;
  const { error } = await sb.storage.from('photos').upload(path, compressed, {
    upsert: true,
    contentType: 'image/jpeg',
  });
  if (error) throw error;
  const { data } = sb.storage.from('photos').getPublicUrl(path);
  return `${data.publicUrl}?t=${Date.now()}`;
}
