-- ====================================================================
-- สคริปต์ระบบเช็คชื่อ NFC (Supabase SQL) - เพิ่มระบบจำลองเวลา (Time Simulator)
-- วางทั้งหมดใน Supabase > SQL Editor แล้วกด Run
-- ====================================================================

-- 1. ตาราง system_settings (สำหรับบันทึกการตั้งค่าระบบ และการจำลองเวลา)
create table if not exists system_settings (
  key text primary key,
  value jsonb not null
);

alter table system_settings enable row level security;
drop policy if exists "settings read" on system_settings;
drop policy if exists "settings all" on system_settings;
create policy "settings read" on system_settings for select to anon, authenticated using (true);
create policy "settings all" on system_settings for all to authenticated using (true) with check (true);

-- ตั้งค่าเริ่มต้น: โหมดเวลาจริง (ปิดการจำลอง)
insert into system_settings (key, value)
values ('time_simulation', '{"enabled": false, "simulated_time": "07:00:00", "simulated_date": null}'::jsonb)
on conflict (key) do nothing;

-- 2. ฟังก์ชัน set_time_simulation สำหรับปรับเวลาจำลองจากหน้าเว็บ
create or replace function set_time_simulation(p_enabled boolean, p_time text, p_date text default null)
returns json language plpgsql security definer set search_path = public as $$
begin
  insert into system_settings (key, value)
  values ('time_simulation', json_build_object(
    'enabled', p_enabled,
    'simulated_time', p_time,
    'simulated_date', p_date
  )::jsonb)
  on conflict (key) do update
  set value = excluded.value;
  
  return json_build_object('success', true, 'enabled', p_enabled, 'simulated_time', p_time, 'simulated_date', p_date);
end $$;

revoke execute on function set_time_simulation(boolean, text, text) from anon;
grant execute on function set_time_simulation(boolean, text, text) to authenticated;

-- 3. ตาราง students
create table if not exists students (
  id uuid primary key default gen_random_uuid(),
  student_code text unique not null,
  full_name text not null,
  class_level text,
  department text,
  academic_year text default '2569',
  card_uid text unique,
  photo_url text,
  username text unique,
  password_plain text default '123456',
  created_at timestamptz default now()
);

do $$
begin
  if not exists (select 1 from information_schema.columns where table_name='students' and column_name='academic_year') then
    alter table students add column academic_year text default '2569';
  end if;
  if not exists (select 1 from information_schema.columns where table_name='students' and column_name='username') then
    alter table students add column username text;
  end if;
  if not exists (select 1 from information_schema.columns where table_name='students' and column_name='password_plain') then
    alter table students add column password_plain text default '123456';
  end if;
  alter table students alter column card_uid drop not null;
end $$;

update students set academic_year = '2569' where academic_year is null;
update students set username = student_code where username is null;
update students set password_plain = '123456' where password_plain is null;

create index if not exists idx_students_code on students(student_code);
create index if not exists idx_students_uid on students(card_uid);

-- 4. ตาราง attendance
create table if not exists attendance (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references students(id) on delete cascade,
  work_date date not null,
  time_in timestamptz not null default now(),
  time_out timestamptz,
  scan_method text default 'NFC',
  unique (student_id, work_date)
);
alter table attendance add column if not exists scan_method text default 'NFC';

create index if not exists idx_attendance_date on attendance(work_date);
create index if not exists idx_attendance_student on attendance(student_id);

-- 5. ตาราง unknown_scans
create table if not exists unknown_scans (
  id bigint generated always as identity primary key,
  card_uid text not null,
  scanned_at timestamptz default now()
);

-- 6. ตาราง live_scans
create table if not exists live_scans (
  id bigint generated always as identity primary key,
  student_id uuid references students(id) on delete cascade,
  student_code text,
  full_name text,
  class_level text,
  department text,
  academic_year text,
  photo_url text,
  card_uid text not null,
  status text not null,
  message text,
  total_days int default 1,
  time_in timestamptz,
  time_out timestamptz,
  scan_method text default 'NFC',
  scanned_at timestamptz default now()
);
alter table live_scans add column if not exists scan_method text default 'NFC';

-- 7. เปิด RLS และ Policies
alter table students enable row level security;
alter table attendance enable row level security;
alter table unknown_scans enable row level security;
alter table live_scans enable row level security;

drop policy if exists "students read" on students;
drop policy if exists "students admin" on students;
drop policy if exists "attendance read" on attendance;
drop policy if exists "attendance admin" on attendance;
drop policy if exists "unknown read" on unknown_scans;
drop policy if exists "unknown insert" on unknown_scans;
drop policy if exists "unknown admin" on unknown_scans;
drop policy if exists "live_scans read" on live_scans;
drop policy if exists "live_scans all" on live_scans;

create policy "students read" on students for select to anon, authenticated using (true);
create policy "students admin" on students for all to authenticated using (true) with check (true);

create policy "attendance read" on attendance for select to anon, authenticated using (true);
create policy "attendance admin" on attendance for all to authenticated using (true) with check (true);

create policy "unknown read" on unknown_scans for select to authenticated using (true);
create policy "unknown insert" on unknown_scans for insert to anon, authenticated with check (true);
create policy "unknown admin" on unknown_scans for all to authenticated using (true) with check (true);

create policy "live_scans read" on live_scans for select to anon, authenticated using (true);
create policy "live_scans all" on live_scans for all to authenticated using (true) with check (true);

-- 8. ฟังก์ชัน record_scan รองรับการจำลองเวลา (Time Simulation) และจำกัดเวลาเข้า-ออกตามเงื่อนไข:
--    - เช้า: 05:00 - 07:50 น. ถึงจะเช็คเข้า
--    - ออก: 12:00 - 19:00 น. ถึงจะเช็คออก (และถ้าเช้าไม่มา เย็นจะไม่เช็คชื่อ)
--    - เวลาอื่นไม่นับ (invalid_time)
create or replace function record_scan(p_uid text)
returns json language plpgsql security definer set search_path = public as $$
declare
  s students;
  a attendance;
  st text;
  msg text;
  sim jsonb;
  nowth timestamptz;
  d date;
  t time;
  u text := upper(trim(p_uid));
  cnt int := 0;
  tin timestamptz;
  tout timestamptz;
  hol_name text;
  sched jsonb;
  v_in_start text := '05:00';
  v_in_end text := '07:50';
  v_out_start text := '12:00';
  v_out_end text := '19:00';
begin
  -- 0. โหลดช่วงเวลาเข้า-ออกที่ Admin ตั้งค่าไว้ (ถ้าไม่มีใช้ค่าเริ่มต้น 05:00-07:50 / 12:00-19:00)
  select value into sched from system_settings where key = 'scan_schedule';
  if sched is not null then
    v_in_start := coalesce(nullif(sched->>'in_start', ''), '05:00');
    v_in_end := coalesce(nullif(sched->>'in_end', ''), '07:50');
    v_out_start := coalesce(nullif(sched->>'out_start', ''), '12:00');
    v_out_end := coalesce(nullif(sched->>'out_end', ''), '19:00');
  end if;

  -- 1. ตรวจสอบการจำลองเวลาจาก system_settings
  select value into sim from system_settings where key = 'time_simulation';
  if sim is not null and (sim->>'enabled')::boolean = true and sim->>'simulated_time' is not null and sim->>'simulated_time' <> '' then
    -- ใช้เวลาที่จำลองไว้ (ระบุ time zone Asia/Bangkok ให้ถูกต้องแม่นยำ)
    d := coalesce(nullif(sim->>'simulated_date', '')::date, (clock_timestamp() at time zone 'Asia/Bangkok')::date);
    t := (sim->>'simulated_time')::time;
    nowth := ((d || ' ' || t)::timestamp at time zone 'Asia/Bangkok');
  else
    -- ใช้เวลาจริงตามเวลาประเทศไทย
    nowth := clock_timestamp();
    d := (nowth at time zone 'Asia/Bangkok')::date;
    t := (nowth at time zone 'Asia/Bangkok')::time;
  end if;

  -- 2. ค้นหานักเรียนจากรหัสบัตร UID
  select * into s from students where upper(trim(card_uid)) = u;
  
  if not found then
    insert into unknown_scans(card_uid, scanned_at) values (u, nowth);
    insert into live_scans(card_uid, status, message, scanned_at)
    values (u, 'unknown', 'ไม่พบบัตรนี้ในระบบ (' || u || ')', nowth);
    
    return json_build_object(
      'status', 'unknown',
      'card_uid', u,
      'message', 'ไม่พบบัตรนี้ในระบบ',
      'time', to_char(t, 'HH24:MI:SS')
    );
  end if;

  -- 3. นับจำนวนวันที่มาเรียนสะสม
  select count(*) into cnt from attendance where student_id = s.id;
  select * into a from attendance where student_id = s.id and work_date = d;

  -- ตรวจสอบวันหยุดสุดสัปดาห์ (วันเสาร์ หรือ วันอาทิตย์ ไม่อนุญาตให้สแกนเช็คชื่อ)
  if extract(isodow from d) in (6, 7) then
    if extract(isodow from d) = 6 then
      st := 'saturday';
      msg := 'วันนี้เป็นวันเสาร์ (วันหยุดสถานศึกษา) ไม่อนุญาตให้สแกนเช็คชื่อ';
    else
      st := 'sunday';
      msg := 'วันนี้เป็นวันอาทิตย์ (วันหยุดสถานศึกษา) ไม่อนุญาตให้สแกนเช็คชื่อ';
    end if;
    tin := null;
    tout := null;

    insert into live_scans(student_id, full_name, student_code, class_level, department,
                           photo_url, card_uid, status, message, total_days, time_in, time_out, scanned_at)
    values (s.id, s.full_name, s.student_code, s.class_level, s.department,
            s.photo_url, u, st, msg, cnt, tin, tout, nowth);

    return json_build_object(
      'status', st,
      'student_id', s.id,
      'full_name', s.full_name,
      'student_code', s.student_code,
      'class_level', s.class_level,
      'department', s.department,
      'card_uid', u,
      'total_days', cnt,
      'time_in', null,
      'time_out', null,
      'message', msg,
      'time', to_char(t, 'HH24:MI:SS')
    );
  end if;

  -- ตรวจสอบวันหยุดนักขัตฤกษ์ที่แอดมินตั้งไว้ใน system_settings (custom_holidays)
  select elem->>'name' into hol_name
  from system_settings, jsonb_array_elements(value) as elem
  where key = 'custom_holidays' and elem->>'date' = to_char(d, 'YYYY-MM-DD')
  limit 1;

  if hol_name is not null then
    st := 'holiday';
    msg := 'วันหยุดนักขัตฤกษ์ (' || hol_name || ') ไม่อนุญาตให้สแกนเช็คชื่อ';
    insert into live_scans(student_id, full_name, student_code, class_level, department,
                           photo_url, card_uid, status, message, total_days, time_in, time_out, scanned_at)
    values (s.id, s.full_name, s.student_code, s.class_level, s.department,
            s.photo_url, u, st, msg, cnt, null, null, nowth);
    return json_build_object(
      'status', st, 'student_id', s.id, 'full_name', s.full_name, 'student_code', s.student_code,
      'class_level', s.class_level, 'department', s.department, 'card_uid', u,
      'total_days', cnt, 'time_in', null, 'time_out', null, 'message', msg, 'time', to_char(t, 'HH24:MI:SS')
    );
  end if;

  -- 4. ประเมินการเช็คชื่อเข้า-ออกตามเงื่อนไขเวลา (อ่านจาก system_settings.scan_schedule):
  -- เงื่อนไข 1: รอบเช้า -> เช็คเข้า
  if t >= (v_in_start || ':00')::time and t <= (v_in_end || ':59')::time then
    if a.id is null then
      -- แตะบัตรครั้งแรกของวันในช่วงเช้า -> บันทึกเวลาเข้าสำเร็จ
      insert into attendance(student_id, work_date, time_in)
      values (s.id, d, nowth)
      returning * into a;

      st := 'in';
      msg := 'เช็คชื่อเข้าเรียนสำเร็จ (รอบเช้า ' || v_in_start || ' - ' || v_in_end || ' น.) ขอให้สนุกกับการเรียน!';
      cnt := cnt + 1;
      tin := a.time_in;
      tout := null;
    else
      -- สแกนซ้ำในช่วงเช้า
      st := 'already_in';
      msg := 'เช็คชื่อเข้าเรียนไปแล้วในวันนี้ (เวลา ' || to_char(a.time_in at time zone 'Asia/Bangkok', 'HH24:MI:SS') || ' น.)';
      tin := a.time_in;
      tout := a.time_out;
    end if;

  -- เงื่อนไข 2: รอบบ่าย/เย็น -> เช็คออก (ถ้าเช้าไม่มา เย็นก็จะไม่เช็ค)
  elsif t >= (v_out_start || ':00')::time and t <= (v_out_end || ':59')::time then
    if a.id is null or a.time_in is null then
      -- ถ้าเช้าไม่มา เย็นจะไม่เช็คชื่อ!
      st := 'no_morning_in';
      msg := 'ไม่สามารถสแกนออกได้ เนื่องจากไม่มีประวัติสแกนเข้าในช่วงเช้า (ถ้าเช้าไม่มา เย็นจะไม่เช็คชื่อ)';
      tin := null;
      tout := null;
    elsif a.time_out is null then
      -- ป้องกันกรณีแตะบัตรซ้ำเร็วเกินไปภายใน 5 วินาที
      if extract(epoch from (nowth - a.time_in)) < 5 then
        st := 'already_in';
        msg := 'เช็คชื่อเข้าเรียนแล้วในวันนี้';
        tin := a.time_in;
        tout := null;
      else
        update attendance set time_out = nowth where id = a.id
        returning * into a;

        st := 'out';
        msg := 'เช็คชื่อออกสำเร็จ (รอบบ่าย/เย็น ' || v_out_start || ' - ' || v_out_end || ' น.) ขอบคุณสำหรับการเรียนวันนี้!';
        tin := a.time_in;
        tout := a.time_out;
      end if;
    else
      -- เคยเช็คชื่อออกไปแล้ว
      st := 'already_out';
      msg := 'เช็คชื่อออกไปแล้วในวันนี้ (เวลา ' || to_char(a.time_out at time zone 'Asia/Bangkok', 'HH24:MI:SS') || ' น.)';
      tin := a.time_in;
      tout := a.time_out;
    end if;

  -- เงื่อนไข 3: เวลาอื่นไม่นับ!
  else
    st := 'invalid_time';
    msg := 'อยู่นอกช่วงเวลาสแกน (เปิดให้เช็คเข้า: ' || v_in_start || ' - ' || v_in_end || ' น. และเช็คออก: ' || v_out_start || ' - ' || v_out_end || ' น.) เวลาอื่นไม่นับ';
    if a.id is not null then
      tin := a.time_in;
      tout := a.time_out;
    else
      tin := null;
      tout := null;
    end if;
  end if;

  -- 5. บันทึกลง live_scans เพื่อส่งสัญญาณ Realtime ขึ้นหน้าจอทันที
  insert into live_scans(
    student_id, student_code, full_name, class_level, department, academic_year,
    photo_url, card_uid, status, message, total_days, time_in, time_out, scan_method, scanned_at
  ) values (
    s.id, s.student_code, s.full_name, s.class_level, s.department, s.academic_year,
    s.photo_url, u, st, msg, cnt, tin, tout, 'NFC', nowth
  );

  return json_build_object(
    'status', st,
    'message', msg,
    'scan_method', 'NFC',
    'student_id', s.id,
    'student_code', s.student_code,
    'full_name', s.full_name,
    'class_level', s.class_level,
    'department', s.department,
    'academic_year', s.academic_year,
    'photo_url', s.photo_url,
    'card_uid', u,
    'total_days', cnt,
    'time_in', tin,
    'time_out', tout,
    'simulated', (sim is not null and (sim->>'enabled')::boolean = true)
  );
end $$;

grant execute on function record_scan(text) to anon, authenticated;

-- 8B. ฟังก์ชัน record_qr_scan (รองรับเช็คชื่อด้วย QR Code แม้ยังไม่ได้ผูกบัตร NFC!)
create or replace function record_qr_scan(p_student_code text)
returns json language plpgsql security definer set search_path = public as $$
declare
  s students;
  a attendance;
  st text;
  msg text;
  sim jsonb;
  nowth timestamptz;
  d date;
  t time;
  code_clean text := trim(p_student_code);
  cnt int := 0;
  tin timestamptz;
  tout timestamptz;
  hol_name text;
  sched jsonb;
  v_in_start text := '05:00';
  v_in_end text := '07:50';
  v_out_start text := '12:00';
  v_out_end text := '19:00';
begin
  select value into sched from system_settings where key = 'scan_schedule';
  if sched is not null then
    v_in_start := coalesce(nullif(sched->>'in_start', ''), '05:00');
    v_in_end := coalesce(nullif(sched->>'in_end', ''), '07:50');
    v_out_start := coalesce(nullif(sched->>'out_start', ''), '12:00');
    v_out_end := coalesce(nullif(sched->>'out_end', ''), '19:00');
  end if;

  select value into sim from system_settings where key = 'time_simulation';
  if sim is not null and (sim->>'enabled')::boolean = true and sim->>'simulated_time' is not null and sim->>'simulated_time' <> '' then
    d := coalesce(nullif(sim->>'simulated_date', '')::date, (clock_timestamp() at time zone 'Asia/Bangkok')::date);
    t := (sim->>'simulated_time')::time;
    nowth := ((d || ' ' || t)::timestamp at time zone 'Asia/Bangkok');
  else
    nowth := clock_timestamp();
    d := (nowth at time zone 'Asia/Bangkok')::date;
    t := (nowth at time zone 'Asia/Bangkok')::time;
  end if;

  select * into s from students where trim(student_code) = code_clean;
  if not found then
    return json_build_object('status', 'unknown', 'scan_method', 'QR', 'message', 'ไม่พบรหัสนักเรียน ' || code_clean || ' ในระบบ');
  end if;

  select count(*) into cnt from attendance where student_id = s.id;
  select * into a from attendance where student_id = s.id and work_date = d;

  if extract(isodow from d) in (6, 7) then
    st := case when extract(isodow from d) = 6 then 'saturday' else 'sunday' end;
    msg := case when st = 'saturday' then 'วันนี้เป็นวันเสาร์ (วันหยุดสถานศึกษา) ไม่อนุญาตให้สแกนเช็คชื่อ' else 'วันนี้เป็นวันอาทิตย์ (วันหยุดสถานศึกษา) ไม่อนุญาตให้สแกนเช็คชื่อ' end;
  else
    select elem->>'name' into hol_name
    from system_settings, jsonb_array_elements(value) as elem
    where key = 'custom_holidays' and elem->>'date' = to_char(d, 'YYYY-MM-DD') limit 1;

    if hol_name is not null then
      st := 'holiday';
      msg := 'วันหยุดนักขัตฤกษ์ (' || hol_name || ') ไม่อนุญาตให้สแกนเช็คชื่อ';
    elsif t >= (v_in_start || ':00')::time and t <= (v_in_end || ':59')::time then
      if a.id is null then
        insert into attendance(student_id, work_date, time_in, scan_method) values (s.id, d, nowth, 'QR') returning * into a;
        cnt := cnt + 1;
        st := 'in';
        msg := 'เช็คชื่อเข้าสำเร็จผ่าน QR Code (รอบเช้า ' || v_in_start || ' - ' || v_in_end || ' น.)';
        tin := a.time_in;
      else
        st := 'already_in';
        msg := 'เช็คชื่อเข้าเรียนไปแล้วในวันนี้ (เวลา ' || to_char(a.time_in at time zone 'Asia/Bangkok', 'HH24:MI:SS') || ' น.)';
        tin := a.time_in; tout := a.time_out;
      end if;
    elsif t >= (v_out_start || ':00')::time and t <= (v_out_end || ':59')::time then
      if a.id is null or a.time_in is null then
        st := 'no_morning_in';
        msg := 'ไม่สามารถสแกนออกได้ เนื่องจากไม่มีประวัติสแกนเข้าในช่วงเช้า';
      elsif a.time_out is null then
        update attendance set time_out = nowth where id = a.id returning * into a;
        st := 'out';
        msg := 'เช็คชื่อออกสำเร็จผ่าน QR Code (รอบบ่าย/เย็น ' || v_out_start || ' - ' || v_out_end || ' น.)';
        tin := a.time_in; tout := a.time_out;
      else
        st := 'already_out';
        msg := 'เช็คชื่อออกไปแล้วในวันนี้ (เวลา ' || to_char(a.time_out at time zone 'Asia/Bangkok', 'HH24:MI:SS') || ' น.)';
        tin := a.time_in; tout := a.time_out;
      end if;
    else
      st := 'invalid_time';
      msg := 'อยู่นอกช่วงเวลาสแกน (เปิดให้เช็คเข้า: ' || v_in_start || ' - ' || v_in_end || ' น. และเช็คออก: ' || v_out_start || ' - ' || v_out_end || ' น.)';
      tin := a.time_in; tout := a.time_out;
    end if;
  end if;

  insert into live_scans(
    student_id, student_code, full_name, class_level, department, academic_year,
    photo_url, card_uid, status, message, total_days, time_in, time_out, scan_method, scanned_at
  ) values (
    s.id, s.student_code, s.full_name, s.class_level, s.department, s.academic_year,
    s.photo_url, coalesce(s.card_uid, 'QR-' || s.student_code), st, msg, cnt, tin, tout, 'QR', nowth
  );

  return json_build_object(
    'status', st, 'message', msg, 'scan_method', 'QR',
    'student_id', s.id, 'student_code', s.student_code, 'full_name', s.full_name,
    'class_level', s.class_level, 'department', s.department, 'academic_year', s.academic_year,
    'photo_url', s.photo_url, 'card_uid', coalesce(s.card_uid, 'QR-' || s.student_code),
    'total_days', cnt, 'time_in', tin, 'time_out', tout
  );
end $$;

grant execute on function record_qr_scan(text) to anon, authenticated;

-- 9. ฟังก์ชัน student_login
create or replace function student_login(p_username text, p_password text)
returns json language plpgsql security definer set search_path = public as $$
declare
  s students;
  cnt int := 0;
begin
  select * into s from students 
  where (username = trim(p_username) or student_code = trim(p_username))
    and password_plain = trim(p_password);

  if not found then
    return json_build_object('success', false, 'message', 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
  end if;

  select count(*) into cnt from attendance where student_id = s.id;

  return json_build_object(
    'success', true,
    'student', json_build_object(
      'id', s.id,
      'student_code', s.student_code,
      'full_name', s.full_name,
      'class_level', s.class_level,
      'department', s.department,
      'academic_year', s.academic_year,
      'card_uid', s.card_uid,
      'photo_url', s.photo_url,
      'username', s.username,
      'total_days', cnt
    )
  );
end $$;

grant execute on function student_login(text, text) to anon, authenticated;

-- 10. ฟังก์ชัน student_change_password
create or replace function student_change_password(p_student_id uuid, p_old_password text, p_new_password text)
returns json language plpgsql security definer set search_path = public as $$
declare
  s students;
begin
  select * into s from students where id = p_student_id;
  if not found then
    return json_build_object('success', false, 'message', 'ไม่พบข้อมูลนักเรียน');
  end if;

  if s.password_plain <> trim(p_old_password) then
    return json_build_object('success', false, 'message', 'รหัสผ่านเดิมไม่ถูกต้อง');
  end if;

  if length(trim(p_new_password)) < 4 then
    return json_build_object('success', false, 'message', 'รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร');
  end if;

  update students set password_plain = trim(p_new_password) where id = p_student_id;

  return json_build_object('success', true, 'message', 'เปลี่ยนรหัสผ่านสำเร็จแล้ว');
end $$;

grant execute on function student_change_password(uuid, text, text) to anon, authenticated;

-- 11. ฟังก์ชัน quick_pair_nfc
create or replace function quick_pair_nfc(p_student_id uuid, p_card_uid text)
returns json language plpgsql security definer set search_path = public as $$
declare
  u text := upper(trim(p_card_uid));
  existing_student students;
begin
  select * into existing_student from students where card_uid = u and id <> p_student_id;
  if found then
    return json_build_object(
      'success', false, 
      'message', 'บัตรนี้ถูกผูกไว้กับ ' || existing_student.full_name || ' (' || existing_student.student_code || ') แล้ว'
    );
  end if;

  update students set card_uid = u where id = p_student_id;
  delete from unknown_scans where upper(trim(card_uid)) = u;

  return json_build_object('success', true, 'card_uid', u);
end $$;

revoke execute on function quick_pair_nfc(uuid, text) from anon;
grant execute on function quick_pair_nfc(uuid, text) to authenticated;

-- 12. ฟังก์ชัน bulk_delete_cohort
create or replace function bulk_delete_cohort(p_academic_year text, p_class_level text, p_department text)
returns json language plpgsql security definer set search_path = public as $$
declare
  deleted_count int := 0;
begin
  if (p_academic_year is null or p_academic_year = '') and 
     (p_class_level is null or p_class_level = '') and 
     (p_department is null or p_department = '') then
    return json_build_object('success', false, 'message', 'กรุณาระบุเงื่อนไขอย่างน้อย 1 รายการ');
  end if;

  delete from students
  where (p_academic_year is null or p_academic_year = '' or academic_year = p_academic_year)
    and (p_class_level is null or p_class_level = '' or class_level = p_class_level)
    and (p_department is null or p_department = '' or department = p_department);

  get diagnostics deleted_count = row_count;

  return json_build_object('success', true, 'deleted_count', deleted_count);
end $$;

revoke execute on function bulk_delete_cohort(text, text, text) from anon;
grant execute on function bulk_delete_cohort(text, text, text) to authenticated;

-- 13. Storage
insert into storage.buckets (id, name, public) 
values ('photos', 'photos', true)
on conflict (id) do update set public = true;

drop policy if exists "photos upload" on storage.objects;
drop policy if exists "photos public read" on storage.objects;

create policy "photos upload" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'photos');
create policy "photos public read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'photos');

-- 14. Realtime
do $$
begin
  alter publication supabase_realtime add table live_scans;
exception when others then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table attendance;
exception when others then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table unknown_scans;
exception when others then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table students;
exception when others then null;
end $$;

-- 15. ตารางสำรองข้อมูลระบบ (System Backups) แยกรายวันและอัตโนมัติ
create table if not exists system_backups (
  id uuid primary key default gen_random_uuid(),
  backup_date date not null default (clock_timestamp() at time zone 'Asia/Bangkok')::date,
  backup_type text not null default 'auto', -- 'auto' (อัตโนมัติประจำวัน) หรือ 'manual' (กดเอง)
  student_count int not null default 0,
  attendance_count int not null default 0,
  file_size_kb numeric(10, 2) default 0,
  notes text,
  backup_data jsonb not null, -- Snapshot เต็มรูปแบบ: { students: [...], attendance: [...] }
  created_at timestamptz not null default now()
);

alter table system_backups enable row level security;
drop policy if exists "system_backups admin" on system_backups;
create policy "system_backups admin" on system_backups for all to authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table system_backups;
exception when others then null;
end $$;

-- 16. ฟังก์ชัน purge_old_attendance (ล้างประวัติการเช็คชื่อเก่าเพื่อคืนพื้นที่)
create or replace function purge_old_attendance(p_before_date date, p_academic_year text)
returns json language plpgsql security definer set search_path = public as $$
declare
  deleted_count int := 0;
begin
  if p_before_date is not null then
    delete from attendance where work_date < p_before_date;
    get diagnostics deleted_count = row_count;
  elsif p_academic_year is not null and p_academic_year <> '' then
    delete from attendance 
    where student_id in (select id from students where academic_year = p_academic_year);
    get diagnostics deleted_count = row_count;
  else
    return json_build_object('success', false, 'message', 'กรุณาระบุวันที่สิ้นสุดหรือปีการศึกษาที่ต้องการล้างประวัติ');
  end if;

  return json_build_object('success', true, 'deleted_count', deleted_count);
end $$;

revoke execute on function purge_old_attendance(date, text) from anon;
grant execute on function purge_old_attendance(date, text) to authenticated;
