-- Chiroot — Secure Cross-Device QR Code Login (Chiroot TV & Web)
--
-- Architecture (defense-in-depth):
--   1. public.qr_login_sessions — non-sensitive Realtime status table.
--      Contains ZERO tokens, ZERO secrets, ZERO user IDs/emails.
--      Read-only SELECT for anon/authenticated on non-expired rows so
--      Supabase Realtime (postgres_changes) notifies the waiting TV/browser
--      the instant status changes ('pending' -> 'scanned' -> 'approved').
--      Direct INSERT/UPDATE/DELETE by anon/authenticated is denied.
--   2. public.qr_login_secrets  — server-only secret state (RLS enabled with
--      no client policies + all privileges revoked from anon/authenticated).
--      Stores only SHA-256 hashes of scan_code and claim_secret, short pair
--      code, and a transient one-time Magic Link OTP token_hash wiped
--      atomically on first claim.
--   3. Atomic SECURITY DEFINER RPCs (restricted exclusively to service_role,
--      invoked only by the qr-login Edge Function) enforce row locking
--      (FOR UPDATE), strict 180s TTL, IP rate-limiting, scanner lock against
--      hijacking, and single-use atomic token consumption.

create extension if not exists pgcrypto;

/* --------------------------------------------------------------------------
   1. Public status table (Realtime-enabled, zero sensitive columns)
   -------------------------------------------------------------------------- */
create table if not exists public.qr_login_sessions (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'pending'
    check (status in ('pending', 'scanned', 'approved', 'claimed', 'cancelled', 'expired')),
  device_label text not null default 'Chiroot TV / Web'
    check (char_length(device_label) between 1 and 80),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists qr_login_sessions_expires_idx
  on public.qr_login_sessions (expires_at);

alter table public.qr_login_sessions replica identity full;
alter table public.qr_login_sessions enable row level security;

revoke all on public.qr_login_sessions from public, anon, authenticated;
grant select on public.qr_login_sessions to anon, authenticated;

drop policy if exists qr_login_sessions_realtime_select on public.qr_login_sessions;
create policy qr_login_sessions_realtime_select
  on public.qr_login_sessions
  for select
  to anon, authenticated
  using (expires_at > now() - interval '60 seconds');

/* --------------------------------------------------------------------------
   2. Private secrets table (service_role / server-only; never client-readable)
   -------------------------------------------------------------------------- */
create table if not exists public.qr_login_secrets (
  session_id uuid primary key references public.qr_login_sessions(id) on delete cascade,
  claim_secret_hash text not null check (claim_secret_hash ~ '^[0-9a-f]{64}$'),
  scan_code_hash text not null check (scan_code_hash ~ '^[0-9a-f]{64}$'),
  pair_code text not null check (pair_code ~ '^[A-Z0-9]{4,8}$'),
  created_ip_hash text,
  scanned_by uuid references auth.users(id) on delete set null,
  scanned_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  approved_email text,
  approved_at timestamptz,
  otp_token_hash text,
  claimed_at timestamptz
);

create index if not exists qr_login_secrets_ip_idx
  on public.qr_login_secrets (created_ip_hash)
  where created_ip_hash is not null;

alter table public.qr_login_secrets enable row level security;
revoke all on public.qr_login_secrets from public, anon, authenticated;

/* --------------------------------------------------------------------------
   3. Atomic server-only state machine RPCs (Edge Function -> service_role)
   -------------------------------------------------------------------------- */
create or replace function public.qr_login_create(
  p_claim_secret_hash text,
  p_scan_code_hash text,
  p_pair_code text,
  p_device_label text default 'Chiroot TV / Web',
  p_ip_hash text default null,
  p_ttl_seconds integer default 180
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_ttl integer := greatest(60, least(coalesce(p_ttl_seconds, 180), 300));
  v_label text := coalesce(nullif(btrim(left(coalesce(p_device_label, ''), 80)), ''), 'Chiroot TV / Web');
  v_recent integer := 0;
  v_session_id uuid;
  v_expires timestamptz;
begin
  if p_claim_secret_hash is null or p_claim_secret_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_claim_hash', 'error', 'Hash rahasia perangkat tidak valid.');
  end if;
  if p_scan_code_hash is null or p_scan_code_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_scan_hash', 'error', 'Hash kode QR tidak valid.');
  end if;
  if p_pair_code is null or p_pair_code !~ '^[A-Z0-9]{4,8}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_pair_code', 'error', 'Kode pasangan tidak valid.');
  end if;

  -- Purge stale rows opportunistically so secrets never linger.
  delete from public.qr_login_sessions
  where expires_at < now() - interval '10 minutes';

  -- Rate-limit per hashed IP (max 20 sessions created within 3 minutes).
  if p_ip_hash is not null and length(p_ip_hash) > 0 then
    select count(*) into v_recent
    from public.qr_login_secrets sec
    join public.qr_login_sessions s on s.id = sec.session_id
    where sec.created_ip_hash = p_ip_hash
      and s.created_at > now() - interval '3 minutes';
    if v_recent >= 20 then
      return jsonb_build_object('ok', false, 'code', 'rate_limited', 'error', 'Terlalu banyak permintaan QR baru. Tunggu sebentar lalu coba lagi.');
    end if;
  end if;

  v_expires := now() + make_interval(secs => v_ttl);

  insert into public.qr_login_sessions (status, device_label, expires_at)
  values ('pending', v_label, v_expires)
  returning id into v_session_id;

  insert into public.qr_login_secrets (
    session_id, claim_secret_hash, scan_code_hash, pair_code, created_ip_hash
  ) values (
    v_session_id, p_claim_secret_hash, p_scan_code_hash, p_pair_code, p_ip_hash
  );

  return jsonb_build_object(
    'ok', true,
    'session_id', v_session_id,
    'device_label', v_label,
    'pair_code', p_pair_code,
    'expires_at', v_expires,
    'ttl_seconds', v_ttl
  );
end;
$function$;

create or replace function public.qr_login_inspect(
  p_session_id uuid,
  p_scan_code_hash text,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_sess public.qr_login_sessions%rowtype;
  v_sec public.qr_login_secrets%rowtype;
begin
  if p_session_id is null or p_user_id is null or p_scan_code_hash is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request', 'error', 'Data QR tidak lengkap.');
  end if;

  select * into v_sess
  from public.qr_login_sessions
  where id = p_session_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'Sesi QR tidak ditemukan atau sudah kedaluwarsa.');
  end if;

  select * into v_sec
  from public.qr_login_secrets
  where session_id = p_session_id
  for update;

  if not found or v_sec.scan_code_hash <> p_scan_code_hash then
    return jsonb_build_object('ok', false, 'code', 'invalid_qr', 'error', 'Kode QR tidak valid.');
  end if;

  if v_sess.expires_at <= now() then
    if v_sess.status in ('pending', 'scanned', 'approved') then
      update public.qr_login_sessions set status = 'expired', updated_at = now() where id = p_session_id;
      update public.qr_login_secrets set otp_token_hash = null where session_id = p_session_id;
    end if;
    return jsonb_build_object('ok', false, 'code', 'expired', 'error', 'Kode QR sudah kedaluwarsa. Muat ulang QR di perangkat tujuan.');
  end if;

  if v_sess.status not in ('pending', 'scanned') then
    return jsonb_build_object('ok', false, 'code', 'already_used', 'error', 'Kode QR ini sudah digunakan atau dibatalkan.');
  end if;

  if v_sec.scanned_by is not null and v_sec.scanned_by <> p_user_id then
    return jsonb_build_object('ok', false, 'code', 'locked', 'error', 'Kode QR ini sedang diproses oleh akun lain.');
  end if;

  update public.qr_login_secrets
  set scanned_by = p_user_id,
      scanned_at = coalesce(scanned_at, now())
  where session_id = p_session_id;

  if v_sess.status <> 'scanned' then
    update public.qr_login_sessions
    set status = 'scanned',
        updated_at = now()
    where id = p_session_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'session_id', v_sess.id,
    'status', 'scanned',
    'device_label', v_sess.device_label,
    'pair_code', v_sec.pair_code,
    'expires_at', v_sess.expires_at
  );
end;
$function$;

create or replace function public.qr_login_approve(
  p_session_id uuid,
  p_scan_code_hash text,
  p_user_id uuid,
  p_user_email text,
  p_otp_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_sess public.qr_login_sessions%rowtype;
  v_sec public.qr_login_secrets%rowtype;
begin
  if p_session_id is null or p_user_id is null or p_scan_code_hash is null
     or p_otp_token_hash is null or length(btrim(p_otp_token_hash)) = 0 then
    return jsonb_build_object('ok', false, 'code', 'bad_request', 'error', 'Data persetujuan QR tidak lengkap.');
  end if;

  select * into v_sess
  from public.qr_login_sessions
  where id = p_session_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'Sesi QR tidak ditemukan.');
  end if;

  select * into v_sec
  from public.qr_login_secrets
  where session_id = p_session_id
  for update;

  if not found or v_sec.scan_code_hash <> p_scan_code_hash then
    return jsonb_build_object('ok', false, 'code', 'invalid_qr', 'error', 'Kode QR tidak valid.');
  end if;

  if v_sess.expires_at <= now() then
    if v_sess.status in ('pending', 'scanned', 'approved') then
      update public.qr_login_sessions set status = 'expired', updated_at = now() where id = p_session_id;
      update public.qr_login_secrets set otp_token_hash = null where session_id = p_session_id;
    end if;
    return jsonb_build_object('ok', false, 'code', 'expired', 'error', 'Kode QR sudah kedaluwarsa.');
  end if;

  if v_sess.status not in ('pending', 'scanned') then
    return jsonb_build_object('ok', false, 'code', 'already_used', 'error', 'Kode QR ini sudah diproses.');
  end if;

  if v_sec.scanned_by is not null and v_sec.scanned_by <> p_user_id then
    return jsonb_build_object('ok', false, 'code', 'locked', 'error', 'Kode QR ini sedang diproses oleh akun lain.');
  end if;

  update public.qr_login_secrets
  set scanned_by = coalesce(scanned_by, p_user_id),
      scanned_at = coalesce(scanned_at, now()),
      approved_by = p_user_id,
      approved_email = p_user_email,
      approved_at = now(),
      otp_token_hash = p_otp_token_hash
  where session_id = p_session_id;

  update public.qr_login_sessions
  set status = 'approved',
      updated_at = now()
  where id = p_session_id;

  return jsonb_build_object(
    'ok', true,
    'session_id', v_sess.id,
    'status', 'approved'
  );
end;
$function$;

create or replace function public.qr_login_claim(
  p_session_id uuid,
  p_claim_secret_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_sess public.qr_login_sessions%rowtype;
  v_sec public.qr_login_secrets%rowtype;
  v_token text;
begin
  if p_session_id is null or p_claim_secret_hash is null or p_claim_secret_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'bad_request', 'error', 'Permintaan klaim sesi tidak valid.');
  end if;

  select * into v_sess
  from public.qr_login_sessions
  where id = p_session_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'Sesi QR tidak ditemukan.');
  end if;

  select * into v_sec
  from public.qr_login_secrets
  where session_id = p_session_id
  for update;

  if not found or v_sec.claim_secret_hash <> p_claim_secret_hash then
    return jsonb_build_object('ok', false, 'code', 'forbidden', 'error', 'Rahasia klaim perangkat tidak cocok.');
  end if;

  if v_sess.expires_at <= now() and v_sess.status in ('pending', 'scanned', 'approved') then
    update public.qr_login_sessions set status = 'expired', updated_at = now() where id = p_session_id;
    update public.qr_login_secrets set otp_token_hash = null where session_id = p_session_id;
    return jsonb_build_object('ok', true, 'status', 'expired', 'expires_at', v_sess.expires_at);
  end if;

  if v_sess.status in ('pending', 'scanned', 'cancelled', 'expired') then
    return jsonb_build_object('ok', true, 'status', v_sess.status, 'expires_at', v_sess.expires_at);
  end if;

  if v_sess.status = 'claimed' then
    return jsonb_build_object('ok', false, 'code', 'already_claimed', 'error', 'Sesi QR sudah diklaim.');
  end if;

  -- status = 'approved': consume one-time token atomically and wipe from DB.
  v_token := v_sec.otp_token_hash;
  if v_token is null or length(v_token) = 0 then
    return jsonb_build_object('ok', false, 'code', 'missing_token', 'error', 'Token login tidak tersedia.');
  end if;

  update public.qr_login_secrets
  set otp_token_hash = null,
      claimed_at = now()
  where session_id = p_session_id;

  update public.qr_login_sessions
  set status = 'claimed',
      updated_at = now()
  where id = p_session_id;

  return jsonb_build_object(
    'ok', true,
    'status', 'claimed',
    'token_hash', v_token,
    'email', v_sec.approved_email
  );
end;
$function$;

create or replace function public.qr_login_cancel(
  p_session_id uuid,
  p_secret_hash text,
  p_mode text,
  p_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_sess public.qr_login_sessions%rowtype;
  v_sec public.qr_login_secrets%rowtype;
begin
  if p_session_id is null or p_secret_hash is null or p_mode not in ('claim', 'scan') then
    return jsonb_build_object('ok', false, 'code', 'bad_request', 'error', 'Permintaan pembatalan tidak valid.');
  end if;

  select * into v_sess
  from public.qr_login_sessions
  where id = p_session_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'Sesi QR tidak ditemukan.');
  end if;

  select * into v_sec
  from public.qr_login_secrets
  where session_id = p_session_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'Sesi QR tidak ditemukan.');
  end if;

  if p_mode = 'claim' and v_sec.claim_secret_hash <> p_secret_hash then
    return jsonb_build_object('ok', false, 'code', 'forbidden', 'error', 'Rahasia klaim tidak cocok.');
  end if;

  if p_mode = 'scan' then
    if v_sec.scan_code_hash <> p_secret_hash then
      return jsonb_build_object('ok', false, 'code', 'forbidden', 'error', 'Kode QR tidak cocok.');
    end if;
    if v_sec.scanned_by is not null and p_user_id is distinct from v_sec.scanned_by then
      return jsonb_build_object('ok', false, 'code', 'locked', 'error', 'Sesi QR milik pengguna lain.');
    end if;
  end if;

  if v_sess.status in ('pending', 'scanned') then
    update public.qr_login_secrets set otp_token_hash = null where session_id = p_session_id;
    update public.qr_login_sessions set status = 'cancelled', updated_at = now() where id = p_session_id;
  end if;

  return jsonb_build_object('ok', true, 'status', 'cancelled');
end;
$function$;

revoke all on function public.qr_login_create(text, text, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.qr_login_inspect(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.qr_login_approve(uuid, text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.qr_login_claim(uuid, text) from public, anon, authenticated;
revoke all on function public.qr_login_cancel(uuid, text, text, uuid) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.qr_login_sessions, public.qr_login_secrets to service_role;
    grant execute on function public.qr_login_create(text, text, text, text, text, integer) to service_role;
    grant execute on function public.qr_login_inspect(uuid, text, uuid) to service_role;
    grant execute on function public.qr_login_approve(uuid, text, uuid, text, text) to service_role;
    grant execute on function public.qr_login_claim(uuid, text) to service_role;
    grant execute on function public.qr_login_cancel(uuid, text, text, uuid) to service_role;
  end if;

  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'qr_login_sessions'
     ) then
    alter publication supabase_realtime add table public.qr_login_sessions;
  end if;
end $$;
