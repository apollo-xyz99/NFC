// Compact deterministic token signing for Anti-Screenshot Dynamic QR (no external deps)
export const DEFAULT_QR_CONFIG = {
  mode: 'dynamic', // 'dynamic' | 'static'
  ttl_sec: 60,
  allow_static_cards: false, // Strict by default: block static screenshots when Dynamic QR is ON
  secret: 'NFC-SCHOOL-2569',
};

function fnv1aHex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0').slice(0, 4);
}

export function getQrSlot(ttlSec = 60, nowMs = Date.now()) {
  const step = Math.max(15, Number(ttlSec) || 60) * 1000;
  return Math.floor(nowMs / step);
}

export function getQrSecondsLeft(ttlSec = 60, nowMs = Date.now()) {
  const step = Math.max(15, Number(ttlSec) || 60);
  const elapsed = Math.floor(nowMs / 1000) % step;
  return step - elapsed;
}

export function buildQrPayload(studentCode, qrConfig = DEFAULT_QR_CONFIG, nowMs = Date.now()) {
  const code = String(studentCode || '').trim();
  if (!code) return '';
  const cfg = { ...DEFAULT_QR_CONFIG, ...(qrConfig || {}) };
  if (cfg.mode !== 'dynamic') return `NFC_QR:${code}`;
  const slot = getQrSlot(cfg.ttl_sec, nowMs);
  const sig = fnv1aHex(`${code}|${slot}|${cfg.secret}`);
  return `NFC_DQR:${code}:${slot}:${sig}`;
}

export function parseAndVerifyQrPayload(rawText, qrConfig = DEFAULT_QR_CONFIG, nowMs = Date.now()) {
  const text = String(rawText || '').trim();
  const cfg = { ...DEFAULT_QR_CONFIG, ...(qrConfig || {}) };

  if (text.startsWith('NFC_DQR:')) {
    const parts = text.split(':');
    if (parts.length !== 4) {
      return { ok: false, reason: 'invalid', message: 'รูปแบบ Dynamic QR ไม่ถูกต้อง' };
    }
    const [, code, slotStr, sig] = parts;
    const slot = Number(slotStr);
    const curSlot = getQrSlot(cfg.ttl_sec, nowMs);
    const expectedSig = fnv1aHex(`${code}|${slot}|${cfg.secret}`);

    if (!Number.isFinite(slot) || sig !== expectedSig) {
      return { ok: false, reason: 'tampered', message: 'QR Code ไม่ถูกต้องหรือถูกปลอมแปลง' };
    }
    // Allow current slot, previous slot (grace window), and +1 slot (slight clock skew)
    if (Math.abs(curSlot - slot) > 1) {
      return {
        ok: false,
        reason: 'expired',
        message: 'QR Code หมดอายุแล้ว กรุณาเปิดสดจากหน้าเว็บนักเรียน (ป้องกันการแคปหน้าจอ)',
      };
    }
    return { ok: true, kind: 'student_code', value: code.trim(), dynamic: true };
  }

  if (text.startsWith('NFC_QR:')) {
    if (cfg.mode === 'dynamic' && !cfg.allow_static_cards) {
      return {
        ok: false,
        reason: 'static_blocked',
        message: '⛔ บล็อก QR คงที่ — ระบบเปิดโหมดกันแคปหน้าจอ (ต้องใช้ Dynamic QR สดจากหน้าเว็บนักเรียนเท่านั้น)',
      };
    }
    return { ok: true, kind: 'student_code', value: text.slice(7).trim(), dynamic: false };
  }

  // Raw static QR (plain student_code or raw UID without Dynamic signature) MUST ALSO be blocked in strict Dynamic mode!
  if (cfg.mode === 'dynamic' && !cfg.allow_static_cards) {
    return {
      ok: false,
      reason: 'static_blocked',
      message: '⛔ บล็อก QR คงที่ — ระบบเปิดโหมดกันแคปหน้าจอ (ไม่รับ QR คงที่หรือรหัสธรรมดา)',
    };
  }

  return { ok: true, kind: 'raw', value: text, dynamic: false };
}
