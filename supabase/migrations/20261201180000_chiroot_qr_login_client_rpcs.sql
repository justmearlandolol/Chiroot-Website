-- Chiroot — PostgREST Client RPCs for Cross-Device QR Code Login
--
-- Exposes tightly-scoped SECURITY DEFINER PostgREST endpoints so browsers,
-- Chiroot TV, and Android WebView talk directly to /rest/v1/rpc/... with
-- native PostgREST CORS, zero Edge Function cold-start, and atomic ACID
-- integration with Supabase GoTrue one-time recovery/magiclink tokens.
--
-- Security invariants preserved:
--   1. public.qr_login_secrets remains 100% inaccessible to anon/authenticated.
--   2. Only SHA-256 hashes of claim_secret and scan_code are ever persisted.
--   3. inspect & approve require a valid authenticated JWT (auth.uid() IS NOT NULL)
--      and verify the account is active and unbanned.
--   4. approve mints a single-use GoTrue recovery_token in auth.one_time_tokens
--      + auth.users ONLY inside the same transaction after qr_login_approve
--      validates row locks, TTL, and scanner ownership.
--   5. claim requires the original waiting device's raw 256-bit claim_secret,
--      verifies its SHA-256 hash, atomically wipes otp_token_hash on first
--      read, and returns token_hash once for immediate /auth/v1/verify exchange.

create or replace function public.qr_login_client_create(
  p_claim_secret_hash text,
  p_device_label text default 'Chiroot TV / Web'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_scan_code text;
  v_scan_hash text;
  v_rand_bytes bytea;
  v_pair_code text := '';
  v_headers jsonb;
  v_ip text := '';
  v_ip_hash text := null;
  v_res jsonb;
  i integer;
begin
  if p_claim_secret_hash is null or btrim(p_claim_secret_hash) !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object(
      'ok', false,
      'code', 'invalid_claim_hash',
      'error', 'Hash rahasia perangkat tidak valid.'
    );
  end if;

  -- 192 bits of CSPRNG entropy for the QR scan code; only SHA-256 stored in DB.
  v_scan_code := replace(gen_random_uuid()::text, '-', '')
              || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
  v_scan_hash := encode(pg_catalog.sha256(convert_to(v_scan_code, 'UTF8')), 'hex');

  -- 4-character human anti-phishing verification code (20 bits, unambiguous charset).
  v_rand_bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
  for i in 0..3 loop
    v_pair_code := v_pair_code || substr(v_alphabet, (get_byte(v_rand_bytes, i) % 32) + 1, 1);
  end loop;

  -- Hash caller IP from PostgREST request.headers for per-IP rate limiting (never store raw IP).
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
    if v_headers is not null then
      v_ip := btrim(split_part(coalesce(
        nullif(v_headers->>'x-forwarded-for', ''),
        nullif(v_headers->>'cf-connecting-ip', ''),
        nullif(v_headers->>'x-real-ip', ''),
        ''
      ), ',', 1));
    end if;
  exception when others then
    v_ip := '';
  end;

  if length(v_ip) > 0 then
    v_ip_hash := encode(pg_catalog.sha256(convert_to('chiroot-qr-ip:' || v_ip, 'UTF8')), 'hex');
  end if;

  v_res := public.qr_login_create(
    lower(btrim(p_claim_secret_hash)),
    v_scan_hash,
    v_pair_code,
    coalesce(nullif(btrim(left(coalesce(p_device_label, ''), 80)), ''), 'Chiroot TV / Web'),
    v_ip_hash,
    180
  );

  if coalesce((v_res->>'ok')::boolean, false) then
    return v_res || jsonb_build_object('scan_code', v_scan_code);
  end if;

  return v_res;
end;
$function$;

create or replace function public.qr_login_client_inspect(
  p_session_id uuid,
  p_scan_code text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_uid uuid := auth.uid();
  v_scan text := btrim(coalesce(p_scan_code, ''));
  v_scan_hash text;
  v_email text;
  v_banned_until timestamptz;
  v_res jsonb;
begin
  if v_uid is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'unauthorized',
      'error', 'Sesi login tidak valid. Silakan login ulang di perangkat ini.'
    );
  end if;

  if p_session_id is null or v_scan !~ '^[A-Za-z0-9_-]{16,128}$' then
    return jsonb_build_object(
      'ok', false,
      'code', 'bad_request',
      'error', 'Kode QR tidak valid.'
    );
  end if;

  select u.email, u.banned_until
    into v_email, v_banned_until
  from auth.users u
  where u.id = v_uid;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'code', 'unauthorized',
      'error', 'Akun pengguna tidak ditemukan.'
    );
  end if;

  if v_banned_until is not null and v_banned_until > now() then
    return jsonb_build_object(
      'ok', false,
      'code', 'user_banned',
      'error', 'Akun ini sedang dinonaktifkan.'
    );
  end if;

  v_scan_hash := encode(pg_catalog.sha256(convert_to(v_scan, 'UTF8')), 'hex');
  v_res := public.qr_login_inspect(p_session_id, v_scan_hash, v_uid);

  if coalesce((v_res->>'ok')::boolean, false) then
    return v_res || jsonb_build_object('account_email', coalesce(v_email, ''));
  end if;

  return v_res;
end;
$function$;

create or replace function public.qr_login_client_approve(
  p_session_id uuid,
  p_scan_code text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_uid uuid := auth.uid();
  v_scan text := btrim(coalesce(p_scan_code, ''));
  v_scan_hash text;
  v_email text;
  v_banned_until timestamptz;
  v_otp_hash text;
  v_relates_to text;
  v_res jsonb;
begin
  if v_uid is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'unauthorized',
      'error', 'Sesi login tidak valid. Silakan login ulang di perangkat ini.'
    );
  end if;

  if p_session_id is null or v_scan !~ '^[A-Za-z0-9_-]{16,128}$' then
    return jsonb_build_object(
      'ok', false,
      'code', 'bad_request',
      'error', 'Kode QR tidak valid.'
    );
  end if;

  select u.email, u.banned_until
    into v_email, v_banned_until
  from auth.users u
  where u.id = v_uid
  for update;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'code', 'unauthorized',
      'error', 'Akun pengguna tidak ditemukan.'
    );
  end if;

  if v_banned_until is not null and v_banned_until > now() then
    return jsonb_build_object(
      'ok', false,
      'code', 'user_banned',
      'error', 'Akun ini sedang dinonaktifkan.'
    );
  end if;

  v_scan_hash := encode(pg_catalog.sha256(convert_to(v_scan, 'UTF8')), 'hex');

  -- Generate 224-bit cryptographic hex token_hash matching GoTrue OTP format.
  v_otp_hash := substr(
    encode(
      pg_catalog.sha256(
        convert_to(gen_random_uuid()::text || ':' || gen_random_uuid()::text, 'UTF8')
      ),
      'hex'
    ),
    1,
    56
  );

  -- Validate and transition QR session first; only mint GoTrue OTT if approved.
  v_res := public.qr_login_approve(
    p_session_id,
    v_scan_hash,
    v_uid,
    coalesce(v_email, ''),
    v_otp_hash
  );

  if not coalesce((v_res->>'ok')::boolean, false) then
    return v_res;
  end if;

  v_relates_to := lower(coalesce(nullif(btrim(v_email), ''), v_uid::text));

  update auth.users
  set recovery_token = v_otp_hash,
      recovery_sent_at = now(),
      updated_at = now()
  where id = v_uid;

  delete from auth.one_time_tokens
  where user_id = v_uid
    and token_type = 'recovery_token'::auth.one_time_token_type;

  insert into auth.one_time_tokens (
    id,
    user_id,
    token_type,
    token_hash,
    relates_to,
    created_at,
    updated_at,
    expires_at
  ) values (
    gen_random_uuid(),
    v_uid,
    'recovery_token'::auth.one_time_token_type,
    v_otp_hash,
    v_relates_to,
    now()::timestamp,
    now()::timestamp,
    now() + interval '5 minutes'
  );

  return v_res;
end;
$function$;

create or replace function public.qr_login_client_claim(
  p_session_id uuid,
  p_claim_secret text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_secret text := btrim(coalesce(p_claim_secret, ''));
  v_claim_hash text;
begin
  if p_session_id is null or length(v_secret) < 16 or length(v_secret) > 128 then
    return jsonb_build_object(
      'ok', false,
      'code', 'bad_request',
      'error', 'Permintaan klaim sesi tidak valid.'
    );
  end if;

  v_claim_hash := encode(pg_catalog.sha256(convert_to(v_secret, 'UTF8')), 'hex');
  return public.qr_login_claim(p_session_id, v_claim_hash);
end;
$function$;

create or replace function public.qr_login_client_cancel(
  p_session_id uuid,
  p_claim_secret text default null,
  p_scan_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_claim text := btrim(coalesce(p_claim_secret, ''));
  v_scan text := btrim(coalesce(p_scan_code, ''));
  v_claim_hash text := null;
  v_scan_hash text := null;
begin
  if p_session_id is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'bad_request',
      'error', 'session_id wajib diisi.'
    );
  end if;

  if length(v_claim) >= 16 and length(v_claim) <= 128 then
    v_claim_hash := encode(pg_catalog.sha256(convert_to(v_claim, 'UTF8')), 'hex');
  end if;

  if v_scan ~ '^[A-Za-z0-9_-]{16,128}$' then
    v_scan_hash := encode(pg_catalog.sha256(convert_to(v_scan, 'UTF8')), 'hex');
  end if;

  return public.qr_login_cancel(p_session_id, v_claim_hash, v_scan_hash, auth.uid());
end;
$function$;

revoke all on function public.qr_login_client_create(text, text) from public;
revoke all on function public.qr_login_client_inspect(uuid, text) from public, anon;
revoke all on function public.qr_login_client_approve(uuid, text) from public, anon;
revoke all on function public.qr_login_client_claim(uuid, text) from public;
revoke all on function public.qr_login_client_cancel(uuid, text, text) from public;

grant execute on function public.qr_login_client_create(text, text) to anon, authenticated, service_role;
grant execute on function public.qr_login_client_inspect(uuid, text) to authenticated, service_role;
grant execute on function public.qr_login_client_approve(uuid, text) to authenticated, service_role;
grant execute on function public.qr_login_client_claim(uuid, text) to anon, authenticated, service_role;
grant execute on function public.qr_login_client_cancel(uuid, text, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
