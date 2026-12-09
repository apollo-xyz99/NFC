#!/usr/bin/env node
// Standalone Local Server (Node.js built-in HTTP + SQLite) — Zero external npm dependencies!
// Supports BOTH:
//   1. Plan B Standalone Mode: 100% offline/LAN school attendance system without Supabase
//   2. Hybrid Offline Backup: receives scans when internet/Supabase is down, then syncs up when online
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const PHOTOS_DIR = path.join(DATA_DIR, 'photos');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DB_PATH = path.join(DATA_DIR, 'local_nfc.db');

const PORT = Number(process.env.LOCAL_PORT || 3001);
const ADMIN_EMAIL = process.env.LOCAL_ADMIN_EMAIL || 'admin@local';
const ADMIN_PASSWORD = process.env.LOCAL_ADMIN_PASSWORD || 'admin1234';

fs.mkdirSync(PHOTOS_DIR, { recursive: true });

// Open SQLite database with WAL mode for durability & fast concurrent reads
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS students (
    id TEXT PRIMARY KEY,
    student_code TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    department TEXT DEFAULT '',
    class_level TEXT DEFAULT '',
    academic_year TEXT DEFAULT '2569',
    photo_url TEXT DEFAULT '',
    card_uid TEXT UNIQUE,
    username TEXT UNIQUE,
    password_plain TEXT DEFAULT '123456',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS attendance (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    work_date TEXT NOT NULL,
    time_in TEXT,
    time_out TEXT,
    scan_method TEXT DEFAULT 'NFC',
    UNIQUE(student_id, work_date)
  );

  CREATE TABLE IF NOT EXISTS live_scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT,
    student_code TEXT,
    full_name TEXT,
    class_level TEXT,
    department TEXT,
    academic_year TEXT,
    photo_url TEXT,
    card_uid TEXT,
    status TEXT,
    message TEXT,
    total_days INTEGER DEFAULT 0,
    time_in TEXT,
    time_out TEXT,
    scan_method TEXT DEFAULT 'NFC',
    scanned_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS unknown_scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    card_uid TEXT NOT NULL,
    scanned_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS system_backups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    note TEXT,
    student_count INTEGER DEFAULT 0,
    attendance_count INTEGER DEFAULT 0,
    payload TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS offline_sync_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_type TEXT NOT NULL DEFAULT 'NFC',
    card_uid TEXT,
    student_code TEXT,
    work_date TEXT,
    scanned_at TEXT NOT NULL,
    synced INTEGER DEFAULT 0,
    synced_at TEXT,
    last_error TEXT
  );
`);

// Active local admin session tokens (in-memory)
const activeTokens = new Map();

function bkkParts(dateObj = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(dateObj);
  const g = (t) => parts.find((p) => p.type === t)?.value || '00';
  const dateStr = `${g('year')}-${g('month')}-${g('day')}`;
  const timeStr = `${g('hour')}:${g('minute')}:${g('second')}`;
  const isoStr = `${dateStr}T${timeStr}+07:00`;
  return { dateStr, timeStr, isoStr };
}

function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return fallback;
  }
}

function setSetting(key, val) {
  db.prepare('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)').run(
    key,
    JSON.stringify(val)
  );
}

function getEffectiveClock() {
  const sim = getSetting('time_simulation', null);
  if (sim?.enabled && sim.simulated_time) {
    const nowBkk = bkkParts();
    const d = sim.simulated_date || nowBkk.dateStr;
    const tRaw = String(sim.simulated_time).trim();
    const t = tRaw.length === 5 ? `${tRaw}:00` : tRaw;
    return { d, t, iso: `${d}T${t}+07:00` };
  }
  const nowBkk = bkkParts();
  return { d: nowBkk.dateStr, t: nowBkk.timeStr, iso: nowBkk.isoStr };
}

function getSchedule() {
  const s = getSetting('scan_schedule', null) || {};
  return {
    in_start: s.in_start || '05:00',
    in_end: s.in_end || '07:50',
    out_start: s.out_start || '12:00',
    out_end: s.out_end || '19:00',
  };
}

function getIsoDow(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

function fmtBkkHms(iso) {
  if (!iso) return '';
  return bkkParts(new Date(iso)).timeStr;
}

function evaluateAttendanceScan(student, method, cardUidDisplay, queueForCloud = false) {
  const { d, t, iso } = getEffectiveClock();
  const sched = getSchedule();
  const holidays = getSetting('custom_holidays', []) || [];

  let cnt = db.prepare('SELECT COUNT(*) AS c FROM attendance WHERE student_id = ?').get(student.id)?.c || 0;
  let att = db.prepare('SELECT * FROM attendance WHERE student_id = ? AND work_date = ?').get(student.id, d);

  let st = '';
  let msg = '';
  let tin = att?.time_in || null;
  let tout = att?.time_out || null;

  const isoDow = getIsoDow(d);
  const hol = Array.isArray(holidays) ? holidays.find((h) => h?.date === d) : null;

  if (isoDow === 6 || isoDow === 7) {
    st = isoDow === 6 ? 'saturday' : 'sunday';
    msg =
      isoDow === 6
        ? 'วันนี้เป็นวันเสาร์ (วันหยุดสถานศึกษา) ไม่อนุญาตให้สแกนเช็คชื่อ'
        : 'วันนี้เป็นวันอาทิตย์ (วันหยุดสถานศึกษา) ไม่อนุญาตให้สแกนเช็คชื่อ';
    tin = null;
    tout = null;
  } else if (hol) {
    st = 'holiday';
    msg = `วันหยุดนักขัตฤกษ์ (${hol.name}) ไม่อนุญาตให้สแกนเช็คชื่อ`;
    tin = null;
    tout = null;
  } else if (t >= `${sched.in_start}:00` && t <= `${sched.in_end}:59`) {
    if (!att) {
      const attId = crypto.randomUUID();
      db.prepare(
        'INSERT INTO attendance (id, student_id, work_date, time_in, scan_method) VALUES (?, ?, ?, ?, ?)'
      ).run(attId, student.id, d, iso, method);
      cnt += 1;
      st = 'in';
      msg =
        method === 'QR'
          ? `เช็คชื่อเข้าสำเร็จผ่าน QR Code (รอบเช้า ${sched.in_start} - ${sched.in_end} น.)`
          : `เช็คชื่อเข้าเรียนสำเร็จ (รอบเช้า ${sched.in_start} - ${sched.in_end} น.) ขอให้สนุกกับการเรียน!`;
      tin = iso;
      tout = null;
    } else {
      st = 'already_in';
      msg = `เช็คชื่อเข้าเรียนไปแล้วในวันนี้ (เวลา ${fmtBkkHms(att.time_in)} น.)`;
    }
  } else if (t >= `${sched.out_start}:00` && t <= `${sched.out_end}:59`) {
    if (!att || !att.time_in) {
      st = 'no_morning_in';
      msg = 'ไม่สามารถสแกนออกได้ เนื่องจากไม่มีประวัติสแกนเข้าในช่วงเช้า';
      tin = null;
      tout = null;
    } else if (!att.time_out) {
      const diffSec = (new Date(iso).getTime() - new Date(att.time_in).getTime()) / 1000;
      if (diffSec >= 0 && diffSec < 5) {
        st = 'already_in';
        msg = 'เช็คชื่อเข้าเรียนแล้วในวันนี้';
      } else {
        db.prepare('UPDATE attendance SET time_out = ? WHERE id = ?').run(iso, att.id);
        st = 'out';
        msg =
          method === 'QR'
            ? `เช็คชื่อออกสำเร็จผ่าน QR Code (รอบบ่าย/เย็น ${sched.out_start} - ${sched.out_end} น.)`
            : `เช็คชื่อออกสำเร็จ (รอบบ่าย/เย็น ${sched.out_start} - ${sched.out_end} น.) ขอบคุณสำหรับการเรียนวันนี้!`;
        tout = iso;
      }
    } else {
      st = 'already_out';
      msg = `เช็คชื่อออกไปแล้วในวันนี้ (เวลา ${fmtBkkHms(att.time_out)} น.)`;
    }
  } else {
    st = 'invalid_time';
    msg = `อยู่นอกช่วงเวลาสแกน (เปิดให้เช็คเข้า: ${sched.in_start} - ${sched.in_end} น. และเช็คออก: ${sched.out_start} - ${sched.out_end} น.)`;
  }

  db.prepare(`
    INSERT INTO live_scans (
      student_id, student_code, full_name, class_level, department, academic_year,
      photo_url, card_uid, status, message, total_days, time_in, time_out, scan_method, scanned_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    student.id,
    student.student_code,
    student.full_name,
    student.class_level || '',
    student.department || '',
    student.academic_year || '2569',
    student.photo_url || '',
    cardUidDisplay,
    st,
    msg,
    cnt,
    tin,
    tout,
    method,
    iso
  );

  // Keep live_scans bounded (latest 200 rows) so SQLite stays compact over a full school year
  db.prepare('DELETE FROM live_scans WHERE id NOT IN (SELECT id FROM live_scans ORDER BY id DESC LIMIT 200)').run();

  if (queueForCloud) {
    db.prepare(
      'INSERT INTO offline_sync_queue (scan_type, card_uid, student_code, work_date, scanned_at) VALUES (?, ?, ?, ?, ?)'
    ).run(method, student.card_uid || cardUidDisplay, student.student_code, d, iso);
  }

  return {
    status: st,
    message: msg,
    scan_method: method,
    student_id: student.id,
    student_code: student.student_code,
    full_name: student.full_name,
    class_level: student.class_level,
    department: student.department,
    academic_year: student.academic_year,
    photo_url: student.photo_url,
    card_uid: cardUidDisplay,
    total_days: cnt,
    time_in: tin,
    time_out: tout,
    scanned_at: iso,
    time: t,
  };
}

function handleRpc(fnName, params = {}, headers = {}) {
  const queueForCloud = headers['x-queue-sync'] === '1';

  if (fnName === 'record_scan') {
    const uid = String(params.p_uid || '').trim().toUpperCase();
    const stu = db.prepare("SELECT * FROM students WHERE UPPER(TRIM(COALESCE(card_uid, ''))) = ?").get(uid);
    const { d, t, iso } = getEffectiveClock();
    if (!stu) {
      db.prepare('INSERT INTO unknown_scans (card_uid, scanned_at) VALUES (?, ?)').run(uid, iso);
      db.prepare('INSERT INTO live_scans (card_uid, status, message, scan_method, scanned_at) VALUES (?, ?, ?, ?, ?)').run(
        uid,
        'unknown',
        `ไม่พบบัตรนี้ในระบบ (${uid})`,
        'NFC',
        iso
      );
      if (queueForCloud) {
        db.prepare(
          'INSERT INTO offline_sync_queue (scan_type, card_uid, student_code, work_date, scanned_at) VALUES (?, ?, ?, ?, ?)'
        ).run('NFC', uid, null, d, iso);
      }
      return { status: 'unknown', card_uid: uid, scan_method: 'NFC', message: 'ไม่พบบัตรนี้ในระบบ', time: t };
    }
    return evaluateAttendanceScan(stu, 'NFC', uid, queueForCloud);
  }

  if (fnName === 'record_qr_scan') {
    const code = String(params.p_student_code || '').trim();
    const stu = db.prepare('SELECT * FROM students WHERE TRIM(student_code) = ?').get(code);
    if (!stu) {
      return { status: 'unknown', scan_method: 'QR', message: `ไม่พบรหัสนักเรียน ${code} ในระบบ` };
    }
    return evaluateAttendanceScan(stu, 'QR', stu.card_uid || `QR-${stu.student_code}`, queueForCloud);
  }

  if (fnName === 'set_time_simulation') {
    const val = {
      enabled: Boolean(params.p_enabled),
      simulated_time: params.p_time || '06:30:00',
      simulated_date: params.p_date || null,
    };
    setSetting('time_simulation', val);
    return { success: true, value: val };
  }

  if (fnName === 'student_login') {
    const u = String(params.p_username || '').trim();
    const p = String(params.p_password || '').trim();
    const stu = db
      .prepare('SELECT * FROM students WHERE (username = ? OR student_code = ?) AND password_plain = ?')
      .get(u, u, p);
    if (!stu) return { success: false, message: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' };
    return { success: true, student: stu };
  }

  if (fnName === 'student_change_password') {
    const stu = db
      .prepare('SELECT * FROM students WHERE id = ? AND password_plain = ?')
      .get(params.p_student_id, String(params.p_old_password || '').trim());
    if (!stu) return { success: false, message: 'รหัสผ่านเดิมไม่ถูกต้อง' };
    db.prepare('UPDATE students SET password_plain = ? WHERE id = ?').run(
      String(params.p_new_password || '').trim(),
      stu.id
    );
    return { success: true };
  }

  if (fnName === 'quick_pair_nfc') {
    const uid = String(params.p_card_uid || '').trim().toUpperCase();
    const stuId = params.p_student_id;
    db.prepare("UPDATE students SET card_uid = NULL WHERE UPPER(TRIM(COALESCE(card_uid, ''))) = ?").run(uid);
    db.prepare('UPDATE students SET card_uid = ? WHERE id = ?').run(uid, stuId);
    db.prepare('DELETE FROM unknown_scans WHERE UPPER(TRIM(card_uid)) = ?').run(uid);
    const updated = db.prepare('SELECT * FROM students WHERE id = ?').get(stuId);
    return { success: true, full_name: updated?.full_name || '', card_uid: uid };
  }

  if (fnName === 'purge_old_attendance') {
    const before = params.p_before_date;
    const info = db.prepare('DELETE FROM attendance WHERE work_date < ?').run(before);
    return { success: true, deleted_count: info.changes };
  }

  if (fnName === 'bulk_delete_cohort') {
    const conds = [];
    const args = [];
    if (params.p_academic_year) { conds.push('academic_year = ?'); args.push(String(params.p_academic_year)); }
    if (params.p_class_level) { conds.push('class_level = ?'); args.push(String(params.p_class_level)); }
    if (params.p_department) { conds.push('department = ?'); args.push(String(params.p_department)); }
    if (!conds.length) return { success: false, message: 'กรุณาระบุเงื่อนไขอย่างน้อย 1 อย่าง' };
    const info = db.prepare(`DELETE FROM students WHERE ${conds.join(' AND ')}`).run(...args);
    return { success: true, deleted_students: info.changes };
  }

  throw new Error(`Unknown RPC: ${fnName}`);
}

const ALLOWED_TABLES = new Set([
  'students', 'attendance', 'live_scans', 'unknown_scans', 'system_settings', 'system_backups', 'offline_sync_queue',
]);
const SAFE_COL_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function assertCol(col) {
  if (!SAFE_COL_RE.test(col)) throw new Error(`Invalid column: ${col}`);
  return col;
}

function buildWhere(filters = []) {
  if (!filters.length) return { sql: '', args: [] };
  const parts = [];
  const args = [];
  for (const f of filters) {
    const col = assertCol(f.col);
    if (f.op === 'eq') { parts.push(`${col} = ?`); args.push(f.val); }
    else if (f.op === 'neq') { parts.push(`${col} != ?`); args.push(f.val); }
    else if (f.op === 'gt') { parts.push(`${col} > ?`); args.push(f.val); }
    else if (f.op === 'gte') { parts.push(`${col} >= ?`); args.push(f.val); }
    else if (f.op === 'lte') { parts.push(`${col} <= ?`); args.push(f.val); }
    else if (f.op === 'in' && Array.isArray(f.val)) {
      if (!f.val.length) { parts.push('1 = 0'); }
      else {
        parts.push(`${col} IN (${f.val.map(() => '?').join(',')})`);
        args.push(...f.val);
      }
    }
  }
  return { sql: parts.length ? `WHERE ${parts.join(' AND ')}` : '', args };
}

function normalizeRowOut(table, row) {
  if (!row) return row;
  const out = { ...row };
  if (table === 'system_settings' && typeof out.value === 'string') {
    try { out.value = JSON.parse(out.value); } catch {}
  }
  if (table === 'system_backups' && typeof out.payload === 'string') {
    try { out.payload = JSON.parse(out.payload); } catch {}
  }
  return out;
}

function handleDbQuery(body) {
  const { table, action, select = '*', filters = [], order, range, limit, data, onConflict, maybeSingle } = body;
  if (!ALLOWED_TABLES.has(table)) throw new Error(`Disallowed table: ${table}`);

  if (action === 'select') {
    const { sql: whereSql, args } = buildWhere(filters);
    let orderSql = '';
    if (order?.col) {
      orderSql = `ORDER BY ${assertCol(order.col)} ${order.ascending === false ? 'DESC' : 'ASC'}`;
    }
    let limitSql = '';
    if (range && Number.isFinite(range.from) && Number.isFinite(range.to)) {
      limitSql = `LIMIT ${Math.max(0, range.to - range.from + 1)} OFFSET ${Math.max(0, range.from)}`;
    } else if (Number.isFinite(limit)) {
      limitSql = `LIMIT ${Math.max(0, limit)}`;
    }

    const rows = db.prepare(`SELECT * FROM ${table} ${whereSql} ${orderSql} ${limitSql}`).all(...args);
    let mapped = rows.map((r) => normalizeRowOut(table, r));

    // Join nested students(...) when querying attendance with Supabase join syntax
    if (table === 'attendance' && String(select).includes('students(')) {
      const stuMap = new Map();
      for (const s of db.prepare('SELECT id, student_code, full_name, class_level, department, photo_url FROM students').all()) {
        stuMap.set(s.id, s);
      }
      mapped = mapped.map((r) => ({ ...r, students: stuMap.get(r.student_id) || null }));
    }

    return { data: maybeSingle ? mapped[0] || null : mapped, error: null };
  }

  if (action === 'insert' || action === 'upsert') {
    const items = Array.isArray(data) ? data : [data];
    for (const raw of items) {
      const item = { ...raw };
      if ((table === 'students' || table === 'attendance') && !item.id) {
        item.id = crypto.randomUUID();
      }
      if (table === 'students' && !item.username && item.student_code) {
        item.username = String(item.student_code).trim();
      }
      if (table === 'students' && item.card_uid === '') item.card_uid = null;
      if (table === 'system_settings' && typeof item.value !== 'string') {
        item.value = JSON.stringify(item.value);
      }
      if (table === 'system_backups' && item.payload && typeof item.payload !== 'string') {
        item.payload = JSON.stringify(item.payload);
      }

      const cols = Object.keys(item).filter((k) => SAFE_COL_RE.test(k));
      const vals = cols.map((k) => (item[k] === undefined ? null : item[k]));

      if (action === 'upsert') {
        const conflictCols = (onConflict || (table === 'system_settings' ? 'key' : 'id'))
          .split(',')
          .map((c) => assertCol(c.trim()));
        const updateCols = cols.filter((c) => !conflictCols.includes(c) && c !== 'id');
        if (updateCols.length) {
          const setClause = updateCols.map((c) => `${c} = excluded.${c}`).join(', ');
          db.prepare(
            `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
             ON CONFLICT(${conflictCols.join(',')}) DO UPDATE SET ${setClause}`
          ).run(...vals);
        } else {
          db.prepare(
            `INSERT OR REPLACE INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
          ).run(...vals);
        }
      } else {
        db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals);
      }
    }
    return { data: items, error: null };
  }

  if (action === 'update') {
    const { sql: whereSql, args } = buildWhere(filters);
    if (!whereSql) throw new Error('Refusing UPDATE without filter');
    const item = { ...data };
    if (table === 'students' && item.card_uid === '') item.card_uid = null;
    if (table === 'system_settings' && typeof item.value !== 'string') {
      item.value = JSON.stringify(item.value);
    }
    const cols = Object.keys(item).filter((k) => SAFE_COL_RE.test(k));
    const vals = cols.map((k) => (item[k] === undefined ? null : item[k]));
    db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} ${whereSql}`).run(...vals, ...args);
    return { data: null, error: null };
  }

  if (action === 'delete') {
    const { sql: whereSql, args } = buildWhere(filters);
    if (!whereSql) throw new Error('Refusing DELETE without filter');
    db.prepare(`DELETE FROM ${table} ${whereSql}`).run(...args);
    return { data: null, error: null };
  }

  throw new Error(`Unsupported action: ${action}`);
}

function readBody(req, maxBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  });
  res.end(JSON.stringify(obj));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
};

const ADMIN_RPCS = new Set(['set_time_simulation', 'quick_pair_nfc', 'purge_old_attendance', 'bulk_delete_cohort']);

// shortcut: trusts loopback (127.0.0.1) for host-PC Hybrid sync; LAN clients must present Admin Bearer token
function isAuthorizedAdmin(req) {
  const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (auth && activeTokens.has(auth)) return true;
  if (req.headers['x-enforce-auth'] === '1') return false;
  const ip = req.socket?.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    });
    return res.end();
  }

  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  try {
    // 1. Health & Stats
    if (pathname === '/api/health' && req.method === 'GET') {
      const stuCnt = db.prepare('SELECT COUNT(*) AS c FROM students').get().c;
      const attCnt = db.prepare('SELECT COUNT(*) AS c FROM attendance').get().c;
      const pendingSync = db.prepare('SELECT COUNT(*) AS c FROM offline_sync_queue WHERE synced = 0').get().c;
      return sendJson(res, 200, {
        ok: true,
        mode: 'local-sqlite',
        dbPath: DB_PATH,
        counts: { students: stuCnt, attendance: attCnt, pendingSync },
      });
    }

    // 2. Local Admin Auth
    if (pathname === '/api/auth/login' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const email = String(body.email || '').trim().toLowerCase();
      const pwd = String(body.password || '').trim();
      if (pwd !== ADMIN_PASSWORD || (email !== ADMIN_EMAIL.toLowerCase() && email !== 'admin')) {
        return sendJson(res, 401, { error: { message: `อีเมลหรือรหัสผ่านไม่ถูกต้อง (Local Admin: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD})` } });
      }
      const token = crypto.randomBytes(24).toString('hex');
      const user = { id: 'local-admin', email: ADMIN_EMAIL, role: 'admin' };
      activeTokens.set(token, user);
      return sendJson(res, 200, { data: { user, session: { access_token: token, user } }, error: null });
    }

    if (pathname === '/api/auth/session' && req.method === 'GET') {
      const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      const user = activeTokens.get(auth) || null;
      return sendJson(res, 200, { data: { session: user ? { access_token: auth, user } : null }, error: null });
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      activeTokens.delete(auth);
      return sendJson(res, 200, { error: null });
    }

    // 3. Generic Supabase-compatible DB Query (require Admin auth on all writes from LAN)
    if (pathname === '/api/db/query' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      if (body.action && body.action !== 'select' && !isAuthorizedAdmin(req)) {
        return sendJson(res, 401, { data: null, error: { message: 'ต้องเข้าสู่ระบบ Local Admin ก่อนแก้ไขข้อมูลผ่านเครือข่าย LAN' } });
      }
      const result = handleDbQuery(body);
      return sendJson(res, 200, result);
    }

    // 4. Supabase-compatible RPC endpoint (works for BOTH Frontend AND ESP32 sketch.ino!)
    if ((pathname.startsWith('/rest/v1/rpc/') || pathname.startsWith('/api/rpc/')) && req.method === 'POST') {
      const fnName = pathname.split('/').pop();
      if (ADMIN_RPCS.has(fnName) && !isAuthorizedAdmin(req)) {
        return sendJson(res, 401, { data: null, error: { message: 'ต้องเข้าสู่ระบบ Local Admin ก่อนเรียกใช้คำสั่งนี้' } });
      }
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const data = handleRpc(fnName, body, req.headers);
      return sendJson(res, 200, pathname.startsWith('/rest/v1/rpc/') ? data : { data, error: null });
    }

    // 5. Hybrid Sync Queue Endpoints
    if (pathname === '/api/sync/queue' && req.method === 'GET') {
      const rows = db.prepare('SELECT * FROM offline_sync_queue WHERE synced = 0 ORDER BY id ASC').all();
      return sendJson(res, 200, { ok: true, items: rows });
    }

    if (pathname === '/api/sync/mark-synced' && req.method === 'POST') {
      if (!isAuthorizedAdmin(req)) return sendJson(res, 401, { error: { message: 'Unauthorized' } });
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const ids = Array.isArray(body.ids) ? body.ids : [];
      const nowIso = bkkParts().isoStr;
      for (const id of ids) {
        db.prepare('UPDATE offline_sync_queue SET synced = 1, synced_at = ?, last_error = NULL WHERE id = ?').run(nowIso, id);
      }
      return sendJson(res, 200, { ok: true, syncedCount: ids.length });
    }

    // 6. Local Student Photos Upload & Serve
    if (pathname.startsWith('/api/photos/') && req.method === 'POST') {
      if (!isAuthorizedAdmin(req)) return sendJson(res, 401, { error: { message: 'Unauthorized' } });
      const safeName = path.basename(decodeURIComponent(pathname.slice('/api/photos/'.length)));
      if (!safeName || safeName.includes('..')) return sendJson(res, 400, { error: { message: 'Invalid filename' } });
      const buf = await readBody(req, 5 * 1024 * 1024);
      fs.writeFileSync(path.join(PHOTOS_DIR, safeName), buf);
      return sendJson(res, 200, { ok: true, publicUrl: `/photos/${encodeURIComponent(safeName)}` });
    }

    if (pathname.startsWith('/photos/') && req.method === 'GET') {
      const safeName = path.basename(decodeURIComponent(pathname.slice('/photos/'.length)));
      const filePath = path.join(PHOTOS_DIR, safeName);
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        return res.end('Not found');
      }
      const ext = path.extname(safeName).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
      return fs.createReadStream(filePath).pipe(res);
    }

    // 7. Serve built production frontend (dist/) if available — 1-command standalone school server!
    if (req.method === 'GET' && fs.existsSync(DIST_DIR)) {
      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      let filePath = path.join(DIST_DIR, rel);
      if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST_DIR, 'index.html');
      }
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        return fs.createReadStream(filePath).pipe(res);
      }
    }

    sendJson(res, 404, { error: { message: 'Route not found' } });
  } catch (err) {
    sendJson(res, 400, { data: null, error: { message: err.message } });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n=========================================================`);
  console.log(`  NFC Local SQLite Server (Plan B & Hybrid Backup)`);
  console.log(`  URL (PC):   http://localhost:${PORT}`);
  console.log(`  ESP32 RPC:  http://<PC-LAN-IP>:${PORT}/rest/v1/rpc/record_scan`);
  console.log(`  SQLite DB:  ${DB_PATH}`);
  console.log(`  Admin:      ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}`);
  console.log(`=========================================================\n`);
});
