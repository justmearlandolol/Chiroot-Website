-- Runs only inside the disposable CI database.
-- Verifies QR Login RLS, secret isolation, atomic state transitions,
-- anti-hijacking scanner lock, single-use token wipe, and rate limiting.

do $$
declare
  v_res jsonb;
  v_sid uuid;
  v_claim text := repeat('a', 64);
  v_scan  text := repeat('b', 64);
  v_u1 uuid := '10000000-0000-0000-0000-000000000001';
  v_u2 uuid := '10000000-0000-0000-0000-000000000002';
begin
  -- 1. Create session (as server/superuser)
  v_res := public.qr_login_create(v_claim, v_scan, 'A7K9', 'Chiroot TV Ruang Tamu', 'ip_test_1', 180);
  if (v_res->>'ok')::boolean is not true then
    raise exception 'qr_login_create failed: %', v_res;
  end if;
  v_sid := (v_res->>'session_id')::uuid;

  -- 2. Wrong scan code rejected
  v_res := public.qr_login_inspect(v_sid, repeat('f', 64), v_u1);
  if (v_res->>'code') <> 'invalid_qr' then
    raise exception 'wrong scan code accepted: %', v_res;
  end if;

  -- 3. User 1 scans -> status 'scanned', locked to User 1
  v_res := public.qr_login_inspect(v_sid, v_scan, v_u1);
  if (v_res->>'ok')::boolean is not true or (v_res->>'pair_code') <> 'A7K9' then
    raise exception 'inspect failed: %', v_res;
  end if;

  -- 4. User 2 cannot hijack a QR session already scanned by User 1
  v_res := public.qr_login_inspect(v_sid, v_scan, v_u2);
  if (v_res->>'code') <> 'locked' then
    raise exception 'scanner hijacking not blocked: %', v_res;
  end if;
  v_res := public.qr_login_approve(v_sid, v_scan, v_u2, 'u2@test.dev', 'tok_hijack');
  if (v_res->>'code') <> 'locked' then
    raise exception 'approve hijacking not blocked: %', v_res;
  end if;

  -- 5. User 1 approves -> status 'approved'
  v_res := public.qr_login_approve(v_sid, v_scan, v_u1, 'u1@test.dev', 'tok_secret_once');
  if (v_res->>'status') <> 'approved' then
    raise exception 'approve failed: %', v_res;
  end if;

  -- 6. Wrong claim secret cannot steal the approved token
  v_res := public.qr_login_claim(v_sid, repeat('c', 64));
  if (v_res->>'code') <> 'forbidden' then
    raise exception 'wrong claim secret accepted: %', v_res;
  end if;

  -- 7. Legitimate waiting device claims once -> receives token, DB wipes otp_token_hash
  v_res := public.qr_login_claim(v_sid, v_claim);
  if (v_res->>'status') <> 'claimed' or (v_res->>'token_hash') <> 'tok_secret_once' then
    raise exception 'legitimate claim failed: %', v_res;
  end if;
  if (select otp_token_hash from public.qr_login_secrets where session_id = v_sid) is not null then
    raise exception 'otp_token_hash remained in DB after claim';
  end if;

  -- 8. Replay claim rejected
  v_res := public.qr_login_claim(v_sid, v_claim);
  if (v_res->>'code') <> 'already_claimed' then
    raise exception 'replay claim accepted: %', v_res;
  end if;
end $$;

-- 9. RLS & privilege enforcement for anon
set role anon;
do $$
declare
  v_sid uuid;
begin
  -- anon CAN read non-expired public status rows (for Supabase Realtime)
  select id into v_sid from public.qr_login_sessions limit 1;
  if v_sid is null then
    raise exception 'anon could not read non-expired qr_login_sessions status row';
  end if;

  -- anon CANNOT read qr_login_secrets
  begin
    perform 1 from public.qr_login_secrets;
    raise exception 'anon read qr_login_secrets!';
  exception when insufficient_privilege then null; end;

  -- anon CANNOT insert/update/delete qr_login_sessions directly
  begin
    insert into public.qr_login_sessions(status, expires_at) values ('approved', now() + interval '5 minutes');
    raise exception 'anon inserted into qr_login_sessions!';
  exception when insufficient_privilege then null; end;

  begin
    update public.qr_login_sessions set status = 'pending' where id = v_sid;
    raise exception 'anon updated qr_login_sessions!';
  exception when insufficient_privilege then null; end;

  -- anon CANNOT invoke server-only RPCs directly
  begin
    perform public.qr_login_create(repeat('1', 64), repeat('2', 64), 'ABCD', 'TV', 'ip', 180);
    raise exception 'anon called qr_login_create!';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 10. RLS & privilege enforcement for authenticated
set role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);
do $$
begin
  -- authenticated CANNOT read qr_login_secrets directly
  begin
    perform 1 from public.qr_login_secrets;
    raise exception 'authenticated read qr_login_secrets!';
  exception when insufficient_privilege then null; end;

  -- authenticated CANNOT invoke server-only RPCs directly (must go through Edge Function)
  begin
    perform public.qr_login_claim('00000000-0000-0000-0000-000000000000', repeat('1', 64));
    raise exception 'authenticated called qr_login_claim!';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 11. Per-IP rate limit check (max 20 sessions per 3 minutes)
do $$
declare
  i integer;
  v_res jsonb;
begin
  for i in 1..20 loop
    v_res := public.qr_login_create(repeat('e', 64), repeat('d', 64), 'RATE', 'TV', 'ip_flood_test', 180);
    if (v_res->>'ok')::boolean is not true then
      raise exception 'unexpected failure at #% : %', i, v_res;
    end if;
  end loop;
  v_res := public.qr_login_create(repeat('e', 64), repeat('d', 64), 'RATE', 'TV', 'ip_flood_test', 180);
  if (v_res->>'code') <> 'rate_limited' then
    raise exception '21st session was not rate_limited: %', v_res;
  end if;
end $$;

-- 12. PostgREST client RPCs end-to-end (anon create/claim + authenticated inspect/approve + GoTrue OTT)
do $$
declare
  v_claim_secret text := 'client_rpc_claim_secret_0123456789abcdef';
  v_claim_hash text := encode(pg_catalog.sha256(convert_to(v_claim_secret, 'UTF8')), 'hex');
  v_create jsonb;
  v_inspect jsonb;
  v_approve jsonb;
  v_claim jsonb;
  v_sid uuid;
  v_scan_code text;
  v_ott_hash text;
begin
  -- anon creates QR session via PostgREST RPC
  execute 'set local role anon';
  v_create := public.qr_login_client_create(v_claim_hash, 'Chiroot TV Kamar');
  if coalesce((v_create->>'ok')::boolean, false) is not true then
    raise exception 'qr_login_client_create failed: %', v_create;
  end if;
  v_sid := (v_create->>'session_id')::uuid;
  v_scan_code := v_create->>'scan_code';

  -- anon CANNOT call inspect or approve
  begin
    perform public.qr_login_client_inspect(v_sid, v_scan_code);
    raise exception 'anon called qr_login_client_inspect!';
  exception when insufficient_privilege then null; end;

  begin
    perform public.qr_login_client_approve(v_sid, v_scan_code);
    raise exception 'anon called qr_login_client_approve!';
  exception when insufficient_privilege then null; end;

  -- authenticated User 1 inspects & approves -> mints GoTrue recovery_token in auth.one_time_tokens
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);
  execute 'set local role authenticated';
  v_inspect := public.qr_login_client_inspect(v_sid, v_scan_code);
  if (v_inspect->>'ok')::boolean is not true or (v_inspect->>'account_email') <> 'user1@chiroot.test' then
    raise exception 'qr_login_client_inspect failed: %', v_inspect;
  end if;

  v_approve := public.qr_login_client_approve(v_sid, v_scan_code);
  if (v_approve->>'status') <> 'approved' then
    raise exception 'qr_login_client_approve failed: %', v_approve;
  end if;

  -- anon waiting TV claims token_hash once
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';
  v_claim := public.qr_login_client_claim(v_sid, v_claim_secret);
  if (v_claim->>'status') <> 'claimed' or length(coalesce(v_claim->>'token_hash', '')) <> 56 then
    raise exception 'qr_login_client_claim failed: %', v_claim;
  end if;

  execute 'reset role';
  select token_hash into v_ott_hash
  from auth.one_time_tokens
  where user_id = '10000000-0000-0000-0000-000000000001'
    and token_type = 'recovery_token'::auth.one_time_token_type;
  if v_ott_hash <> (v_claim->>'token_hash') then
    raise exception 'auth.one_time_tokens mismatch: % vs %', v_ott_hash, v_claim->>'token_hash';
  end if;
end $$;
