// Supabase-compatible Local SQLite Client + Hybrid Offline Sync Helpers
const TOKEN_KEY = 'nfc_local_token';
const MODE_KEY = 'nfc_backend_mode'; // 'cloud' | 'hybrid' | 'local'
const LOCAL_URL_KEY = 'nfc_local_url';

export function getBackendMode() {
  const m = localStorage.getItem(MODE_KEY);
  if (m === 'hybrid') return 'auto';
  return ['auto', 'cloud', 'local'].includes(m) ? m : 'auto';
}

export function canReachLocalFromOrigin() {
  if (typeof window === 'undefined') return true;
  const h = window.location.hostname;
  const isLocalHost = h === 'localhost' || h === '127.0.0.1' || h.startsWith('192.168.') || h.startsWith('10.');
  // Avoid mixed-content errors when opened on HTTPS Vercel without a custom HTTPS local URL
  const url = getLocalServerUrl();
  if (window.location.protocol === 'https:' && url.startsWith('http://') && !isLocalHost) return false;
  return true;
}

export function getLocalServerUrl() {
  const saved = (localStorage.getItem(LOCAL_URL_KEY) || '').trim().replace(/\/+$/, '');
  if (saved) return saved;
  // If served directly from local-server.mjs (port 3001), use current origin automatically
  if (typeof window !== 'undefined' && window.location.port === '3001') {
    return window.location.origin;
  }
  return 'http://localhost:3001';
}

export function setBackendConfig(mode, localUrl) {
  const normalized = mode === 'hybrid' ? 'auto' : mode;
  if (['auto', 'cloud', 'local'].includes(normalized)) {
    localStorage.setItem(MODE_KEY, normalized);
  }
  if (localUrl !== undefined) {
    const clean = String(localUrl || '').trim().replace(/\/+$/, '');
    if (clean) localStorage.setItem(LOCAL_URL_KEY, clean);
    else localStorage.removeItem(LOCAL_URL_KEY);
  }
}

export async function checkLocalServerHealth(url = getLocalServerUrl()) {
  if (!canReachLocalFromOrigin()) return { ok: false, skipped: true, error: 'HTTPS origin' };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`${url}/api/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return await res.json();
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'เชื่อมต่อหมดเวลา (ตรวจสอบว่าเปิด npm run dev หรือ npm run local แล้ว)' : err.message };
  }
}

function makeQueryBuilder(baseUrl, table) {
  const state = {
    table,
    action: 'select',
    select: '*',
    filters: [],
    order: null,
    range: null,
    limit: null,
    data: null,
    onConflict: null,
    maybeSingle: false,
  };

  const exec = async () => {
    try {
      const token = localStorage.getItem(TOKEN_KEY) || '';
      const res = await fetch(`${baseUrl}/api/db/query`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(state),
      });
      const json = await res.json();
      if (!res.ok) return { data: null, error: json.error || { message: `HTTP ${res.status}` } };
      return json;
    } catch (err) {
      return { data: null, error: { message: `เชื่อมต่อ Local Server ไม่ได้: ${err.message}` } };
    }
  };

  const builder = {
    select(cols = '*') { state.select = cols; return builder; },
    insert(payload) { state.action = 'insert'; state.data = payload; return builder; },
    update(payload) { state.action = 'update'; state.data = payload; return builder; },
    upsert(payload, opts = {}) {
      state.action = 'upsert';
      state.data = payload;
      state.onConflict = opts.onConflict || null;
      return builder;
    },
    delete() { state.action = 'delete'; return builder; },
    eq(col, val) { state.filters.push({ op: 'eq', col, val }); return builder; },
    neq(col, val) { state.filters.push({ op: 'neq', col, val }); return builder; },
    gt(col, val) { state.filters.push({ op: 'gt', col, val }); return builder; },
    gte(col, val) { state.filters.push({ op: 'gte', col, val }); return builder; },
    lte(col, val) { state.filters.push({ op: 'lte', col, val }); return builder; },
    in(col, val) { state.filters.push({ op: 'in', col, val }); return builder; },
    order(col, opts = {}) { state.order = { col, ascending: opts.ascending !== false }; return builder; },
    range(from, to) { state.range = { from, to }; return builder; },
    limit(n) { state.limit = n; return builder; },
    maybeSingle() { state.maybeSingle = true; return builder; },
    then(resolve, reject) { return exec().then(resolve, reject); },
  };
  return builder;
}

export function createLocalClient(baseUrl = getLocalServerUrl()) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return {
    __isLocal: true,
    from(table) {
      return makeQueryBuilder(cleanBase, table);
    },
    async rpc(fnName, params = {}) {
      try {
        const token = localStorage.getItem(TOKEN_KEY) || '';
        const res = await fetch(`${cleanBase}/api/rpc/${encodeURIComponent(fnName)}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(params),
        });
        const json = await res.json();
        if (!res.ok) return { data: null, error: json.error || { message: `HTTP ${res.status}` } };
        return json;
      } catch (err) {
        return { data: null, error: { message: `เชื่อมต่อ Local Server ไม่ได้: ${err.message}` } };
      }
    },
    auth: {
      async getSession() {
        const token = localStorage.getItem(TOKEN_KEY) || '';
        if (!token) return { data: { session: null }, error: null };
        try {
          const res = await fetch(`${cleanBase}/api/auth/session`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          return await res.json();
        } catch {
          return { data: { session: null }, error: null };
        }
      },
      async signInWithPassword({ email, password }) {
        try {
          const res = await fetch(`${cleanBase}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password }),
          });
          const json = await res.json();
          if (!res.ok || json.error) return { data: null, error: json.error || { message: 'เข้าสู่ระบบ Local ไม่สำเร็จ' } };
          if (json.data?.session?.access_token) {
            localStorage.setItem(TOKEN_KEY, json.data.session.access_token);
          }
          return json;
        } catch (err) {
          return { data: null, error: { message: `เชื่อมต่อ Local Server ไม่ได้: ${err.message}` } };
        }
      },
      async signOut() {
        const token = localStorage.getItem(TOKEN_KEY) || '';
        localStorage.removeItem(TOKEN_KEY);
        if (token) {
          fetch(`${cleanBase}/api/auth/logout`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => {});
        }
        return { error: null };
      },
    },
    storage: {
      from() {
        return {
          async upload(filePath, blob) {
            try {
              const res = await fetch(`${cleanBase}/api/photos/${encodeURIComponent(filePath)}`, {
                method: 'POST',
                headers: { 'Content-Type': blob.type || 'image/jpeg' },
                body: blob,
              });
              const json = await res.json();
              if (!res.ok) return { data: null, error: json.error || { message: `HTTP ${res.status}` } };
              return { data: { path: filePath }, error: null };
            } catch (err) {
              return { data: null, error: { message: err.message } };
            }
          },
          getPublicUrl(filePath) {
            return { data: { publicUrl: `${cleanBase}/photos/${encodeURIComponent(filePath)}` } };
          },
        };
      },
    },
    channel() {
      const ch = {
        on() { return ch; },
        subscribe(cb) {
          setTimeout(() => cb?.('SUBSCRIBED'), 50);
          return ch;
        },
      };
      return ch;
    },
    removeChannel() {},
  };
}

// Hybrid Mode: fallback scan directly to Local PC SQLite & queue for later Supabase sync
export async function runLocalFallbackRpc(fnName, params = {}, queueForCloud = true) {
  const url = getLocalServerUrl();
  const res = await fetch(`${url}/rest/v1/rpc/${encodeURIComponent(fnName)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(queueForCloud ? { 'x-queue-sync': '1' } : {}),
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(`Local Server HTTP ${res.status}`);
  return await res.json();
}

export async function getLocalPendingQueue() {
  try {
    const res = await fetch(`${getLocalServerUrl()}/api/sync/queue`);
    if (!res.ok) return [];
    const json = await res.json();
    return json.items || [];
  } catch {
    return [];
  }
}

// Preserve original work_date & scanned_at when syncing offline scans hours later
export async function syncOfflineItemToCloud(cloudSb, item) {
  const workDate = item.work_date || String(item.scanned_at || '').slice(0, 10);
  const scannedAt = item.scanned_at;
  const method = item.scan_type === 'QR' ? 'QR' : 'NFC';

  // 1. Try direct timestamp-preserving upsert into attendance (requires Admin session on Supabase)
  if (workDate && scannedAt) {
    let stu = null;
    if (item.student_code) {
      const { data } = await cloudSb.from('students').select('id').eq('student_code', String(item.student_code).trim()).maybeSingle();
      stu = data;
    }
    if (!stu && item.card_uid) {
      const { data } = await cloudSb.from('students').select('id').eq('card_uid', String(item.card_uid).trim().toUpperCase()).maybeSingle();
      stu = data;
    }
    if (stu?.id) {
      const bkkHour = Number(
        new Date(scannedAt).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', hour12: false })
      );
      const isAfternoon = Number.isFinite(bkkHour) && bkkHour >= 12;
      const { data: existing } = await cloudSb
        .from('attendance')
        .select('id, time_in, time_out')
        .eq('student_id', stu.id)
        .eq('work_date', workDate)
        .maybeSingle();

      if (!isAfternoon) {
        if (existing?.time_in) return { ok: true, mode: 'direct_already_in' };
        const { error } = await cloudSb
          .from('attendance')
          .upsert({ student_id: stu.id, work_date: workDate, time_in: scannedAt, scan_method: method }, { onConflict: 'student_id,work_date' });
        if (!error) return { ok: true, mode: 'direct_in' };
      } else if (existing?.id && existing.time_in) {
        if (existing.time_out) return { ok: true, mode: 'direct_already_out' };
        const { error } = await cloudSb
          .from('attendance')
          .update({ time_out: scannedAt })
          .eq('id', existing.id);
        if (!error) return { ok: true, mode: 'direct_out' };
      }
    }
  }

  // 2. Fallback to RPC if direct attendance write was blocked (e.g. unauthenticated Kiosk)
  const rpcCall =
    method === 'QR' && item.student_code
      ? cloudSb.rpc('record_qr_scan', { p_student_code: item.student_code })
      : cloudSb.rpc('record_scan', { p_uid: item.card_uid });
  const { data, error } = await rpcCall;
  if (error) {
    if (method === 'QR' && item.card_uid) {
      const retry = await cloudSb.rpc('record_scan', { p_uid: item.card_uid });
      if (retry.error) return { ok: false };
      if (retry.data?.status === 'invalid_time') return { ok: false, reason: 'invalid_time' };
      return { ok: true, mode: 'rpc_fallback' };
    }
    return { ok: false };
  }
  // Never drop a valid offline morning scan if RPC rejected it as invalid_time hours later
  if (data?.status === 'invalid_time') return { ok: false, reason: 'invalid_time' };
  return { ok: true, mode: 'rpc' };
}

// Sync all pending offline scans from Local PC SQLite up to Supabase Cloud
export async function syncLocalQueueToSupabase(cloudSb) {
  const items = await getLocalPendingQueue();
  if (!items.length) return { total: 0, synced: 0, failed: 0 };

  const syncedIds = [];
  let failed = 0;
  for (const item of items) {
    try {
      const res = await syncOfflineItemToCloud(cloudSb, item);
      if (res.ok) syncedIds.push(item.id);
      else failed++;
    } catch {
      failed++;
    }
  }

  if (syncedIds.length > 0) {
    await fetch(`${getLocalServerUrl()}/api/sync/mark-synced`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: syncedIds }),
    });
  }
  return { total: items.length, synced: syncedIds.length, failed };
}

// Mirror students + settings from Supabase Cloud -> Local PC SQLite (prepares Plan B & Offline Fallback!)
export async function mirrorSupabaseToLocal(cloudSb, fetchAllFn) {
  const localSb = createLocalClient();
  const students = await fetchAllFn('students', '*', 'student_code', true);
  for (let i = 0; i < students.length; i += 100) {
    const { error } = await localSb.from('students').upsert(students.slice(i, i + 100), { onConflict: 'student_code' });
    if (error) throw new Error(error.message);
  }
  const { data: settings } = await cloudSb
    .from('system_settings')
    .select('key, value')
    .in('key', ['custom_holidays', 'scan_schedule', 'qr_config']);
  if (settings?.length) {
    await localSb.from('system_settings').upsert(settings, { onConflict: 'key' });
  }
  return { studentCount: students.length, settingsCount: settings?.length || 0 };
}
