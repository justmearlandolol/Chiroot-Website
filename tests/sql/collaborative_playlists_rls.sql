-- Collaborative-playlist RLS + RPC authorization checks.
-- Runs only inside the disposable CI database (after every migration).
set role authenticated;

-- Shared scratch table: the invitation token lives in playlist_invitations,
-- which is fully revoked from clients, so we pass it between DO blocks via
-- this session-scoped temp table instead of selecting it directly.
create temp table e2e_collab(play uuid, tok text) on commit drop;

-- ---------- owner (user 001) ----------
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);

do $$
declare
  v_play uuid;
  v_res jsonb;
  v_tok text;
  v_exp timestamptz;
  v_gap interval;
begin
  insert into public.playlists (owner_id, name, visibility)
  values (auth.uid(), 'Collab RLS', 'private') returning id into v_play;

  -- Owner membership is seeded automatically by the AFTER INSERT trigger.
  if (select count(*) from public.playlist_members m
        where m.playlist_id = v_play and m.user_id = auth.uid() and m.role = 'owner') <> 1 then
    raise exception 'owner membership not seeded on insert';
  end if;

  v_res := public.playlist_generate_invitation(v_play);
  v_tok := v_res->>'token';
  insert into e2e_collab values (v_play, v_tok);
  v_exp := (v_res->>'expires_at')::timestamptz;
  v_gap := v_exp - now();
  if v_gap < interval '6 days 23 hours' or v_gap > interval '7 days 1 hour' then
    raise exception 'invitation expiry is not ~7 days';
  end if;
  if length(v_tok) < 64 then
    raise exception 'token is not cryptographically long';
  end if;

  -- Owner can set a cover (valid storage path).
  v_res := public.playlist_set_cover(v_play, auth.uid() || '/playlist-cover/' || v_play || '.png');
  if not coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'owner cover upload failed: %', coalesce(v_res->>'error', '?');
  end if;
  if (select cover_path from public.playlists where id = v_play) is null then
    raise exception 'cover_path not stored';
  end if;

  raise notice 'owner setup ok';
end $$;

-- ---------- non-member (user 002) ----------
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', false);

do $$
declare
  v_play uuid;
  v_tok text;
  v_info jsonb;
  v_res jsonb;
  v_row_count int;
begin
  select play, tok into v_play, v_tok from e2e_collab;

  -- Invitation info is visible to an authenticated non-member.
  v_info := public.playlist_invitation_info(v_tok);
  if not coalesce((v_info->'ok')::text, 'false') = 'true' or v_info->>'status' <> 'active' then
    raise exception 'invitation_info not active for valid token';
  end if;
  if coalesce((v_info->'already_member')::text, 'false') = 'true' then
    raise exception 'non-member reported as already_member';
  end if;

  -- RLS: non-member cannot read the members table of a private playlist.
  if (select count(*) from public.playlist_members where playlist_id = v_play) <> 0 then
    raise exception 'non-member can read private playlist members';
  end if;

  -- Non-member cannot add a song (RPC rejects).
  begin
    perform public.playlist_add_song(v_play, '20000000-0000-0000-0000-000000000001');
    raise exception 'non-member added a song';
  exception when insufficient_privilege then null;
  end;

  -- Non-member cannot update the playlist name via REST (owner-only policy).
  -- RLS filters the private playlist out, so the UPDATE affects 0 rows.
  begin
    update public.playlists set name = 'Hacked' where id = v_play;
    get diagnostics v_row_count = row_count;
  exception when insufficient_privilege then v_row_count := -1;
  end;
  if v_row_count <> 0 then
    raise exception 'non-member modified playlist (rows=%)', v_row_count;
  end if;

  -- Non-member cannot set the cover (RPC rejects with not_owner).
  v_res := public.playlist_set_cover(v_play, auth.uid() || '/playlist-cover/' || v_play || '.png');
  if coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'non-member set the cover';
  end if;

  -- Join the playlist.
  v_res := public.playlist_join_via_invitation(v_tok);
  if not coalesce((v_res->'ok')::text, 'false') = 'true' or v_res->>'role' <> 'member' then
    raise exception 'join failed: %', coalesce(v_res->>'error', '?');
  end if;

  -- Token is single-use: a second join must be rejected.
  v_res := public.playlist_join_via_invitation(v_tok);
  if coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'token reused successfully';
  end if;

  -- Now a member: can read members, add a song, but still not own the playlist.
  if (select count(*) from public.playlist_members where playlist_id = v_play) <> 2 then
    raise exception 'member cannot read all playlist members';
  end if;
  v_res := public.playlist_add_song(v_play, '20000000-0000-0000-0000-000000000001');
  if v_res is null then
    raise exception 'member could not add a song';
  end if;
  v_res := public.playlist_set_cover(v_play, auth.uid() || '/playlist-cover/' || v_play || '.png');
  if coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'member set the cover (owner-only)';
  end if;

  raise notice 'member checks ok';
end $$;

-- ---------- owner revokes, invitation becomes unusable ----------
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);

do $$
declare
  v_play uuid;
  v_tok text;
  v_res jsonb;
  v_info jsonb;
begin
  select play, tok into v_play, v_tok from e2e_collab;
  v_res := public.playlist_revoke_invitation(v_play);
  if not coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'revoke failed';
  end if;
  select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', false);
  v_info := public.playlist_invitation_info(v_tok);
  if v_info->>'status' <> 'revoked' then
    raise exception 'revoked invitation not reported as revoked';
  end if;
end $$;

-- ---------- anonymous cannot read invitations directly ----------
reset role;
set role anon;

do $$
declare
  v_play uuid;
begin
  select play into v_play from e2e_collab;
  if (select count(*) from public.playlist_invitations) <> 0 then
    raise exception 'anonymous can read playlist_invitations';
  end if;
  if (select count(*) from public.playlist_members where playlist_id = v_play) <> 0 then
    raise exception 'anonymous can read private playlist members';
  end if;
end $$;

reset role;

-- ---------- cleanup (as the privileged role: children have no client grants) ----------
delete from public.playlist_invitations where playlist_id = (select play from e2e_collab);
delete from public.playlist_members where playlist_id = (select play from e2e_collab);
delete from public.playlist_items where playlist_id = (select play from e2e_collab);
delete from public.playlists where id = (select play from e2e_collab);
reset role;
