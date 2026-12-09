-- Collaborative-playlist RLS + RPC authorization checks.
-- Runs only inside the disposable CI database (after every migration).
-- Shared scratch table: the invitation token lives in playlist_invitations,
-- which is fully revoked from clients, so we pass it between DO blocks via
-- this session-scoped temp table instead of selecting it directly. Keep it for
-- the whole psql session (ON COMMIT DROP would remove it after this statement
-- under psql's default autocommit mode).
create temp table e2e_collab(play uuid, tok text);
create temp table e2e_public(play uuid);
create temp table e2e_expired_invitation(tok text);
grant select, insert on e2e_collab to authenticated, anon;
grant select, insert on e2e_public to authenticated, anon;
grant select, insert on e2e_expired_invitation to authenticated;
set role authenticated;

-- ---------- owner (user 001) ----------
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);

do $$
declare
  v_play uuid;
  v_public uuid;
  v_res jsonb;
  v_detail jsonb;
  v_contributors jsonb;
  v_tok text;
  v_exp timestamptz;
  v_gap interval;
  v_row_count int;
  v_cover_path text;
begin
  insert into public.playlists (owner_id, name, visibility)
  values (auth.uid(), 'Collab RLS', 'private') returning id into v_play;

  -- Owner membership is seeded automatically by the AFTER INSERT trigger.
  select count(*) into v_row_count from public.playlist_members m
   where m.playlist_id = v_play and m.user_id = auth.uid() and m.role = 'owner';
  if v_row_count <> 1 then
    raise exception 'owner membership not seeded on insert';
  end if;
  perform public.playlist_add_song(v_play, '20000000-0000-0000-0000-000000000001');
  perform public.playlist_add_song(v_play, '20000000-0000-0000-0000-000000000002');

  -- A separate public playlist exercises anonymous detail/contributor reads.
  insert into public.playlists (owner_id, name, visibility)
  values (auth.uid(), 'Public detail RLS', 'public') returning id into v_public;
  insert into e2e_public values (v_public);
  perform public.playlist_add_song(v_public, '20000000-0000-0000-0000-000000000001');

  -- These SECURITY DEFINER RPCs must still read only display labels through
  -- profiles after direct table reads are narrowed to own/admin rows.
  v_detail := public.playlist_detail_info(v_play);
  if not coalesce((v_detail->'ok')::text, 'false') = 'true'
     or v_detail->>'owner_name' <> 'User One' then
    raise exception 'owner cannot load playlist detail through RPC: %', v_detail;
  end if;
  if v_detail::text ilike '%"email"%' then raise exception 'detail RPC exposed profile email'; end if;
  v_contributors := public.playlist_contributors(v_play);
  if not coalesce((v_contributors->'ok')::text, 'false') = 'true'
     or jsonb_array_length(v_contributors->'contributors') <> 1 then
    raise exception 'owner cannot load playlist contributors through RPC: %', v_contributors;
  end if;
  if v_contributors::text ilike '%"email"%' then raise exception 'contributors RPC exposed profile email'; end if;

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

  -- Owner can set a cover only to a generated object key scoped to their
  -- playlist. Traversal, another user's path, and arbitrary URLs are rejected.
  v_res := public.playlist_set_cover(v_play, auth.uid() || '/playlist-cover/' || v_play || '_test1.png');
  if not coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'owner cover upload failed: %', coalesce(v_res->>'error', '?');
  end if;
  select cover_path into v_cover_path from public.playlists where id = v_play;
  if v_cover_path is null then
    raise exception 'cover_path not stored';
  end if;
  v_res := public.playlist_set_cover(v_play, auth.uid() || '/playlist-cover/' || v_play || '.png');
  if not coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'owner cannot retain a legacy plain-UUID cover key: %', v_res;
  end if;
  v_res := public.playlist_set_cover(v_play, '../../other-user/private.png');
  if v_res->>'error' <> 'invalid_path' then
    raise exception 'cover RPC accepted a traversal path: %', v_res;
  end if;
  v_res := public.playlist_set_cover(v_play,
    auth.uid() || '/playlist-cover/' || v_play || '_../secret.png');
  if v_res->>'error' <> 'invalid_path' then
    raise exception 'cover RPC accepted traversal after a valid owner/playlist prefix: %', v_res;
  end if;
  v_res := public.playlist_set_cover(v_play,
    '10000000-0000-0000-0000-000000000002/playlist-cover/' || v_play || '_other.png');
  if v_res->>'error' <> 'invalid_path' then
    raise exception 'cover RPC accepted an object path owned by another user: %', v_res;
  end if;
  v_res := public.playlist_set_cover(v_play,
    auth.uid() || '/playlist-cover/10000000-0000-0000-0000-000000000099_other.png');
  if v_res->>'error' <> 'invalid_path' then
    raise exception 'cover RPC accepted a path scoped to another playlist: %', v_res;
  end if;
  v_res := public.playlist_set_cover(v_play, 'https://tracker.example/pixel.png');
  if v_res->>'error' <> 'invalid_path' then
    raise exception 'cover RPC accepted an external URL: %', v_res;
  end if;
  begin
    update public.playlists set cover_path = 'https://tracker.example/pixel.png' where id = v_play;
    raise exception 'authenticated owner bypassed cover path validation with a direct table update';
  exception when insufficient_privilege then
    null;
  end;

  raise notice 'owner setup ok';
end $$;

-- ---------- non-member (user 002) ----------
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', false);

do $$
declare
  v_play uuid;
  v_tok text;
  v_info jsonb;
  v_detail jsonb;
  v_contributors jsonb;
  v_res jsonb;
  v_item public.playlist_items;
  v_row_count int;
begin
  select play, tok into v_play, v_tok from e2e_collab;

  -- The invoker-security role helper may accept an arbitrary ID, but table RLS
  -- must hide roles for members of this private playlist from non-members.
  if public.playlist_member_role(v_play, '10000000-0000-0000-0000-000000000001') is not null then
    raise exception 'non-member probed an owner role through the RLS-protected helper';
  end if;

  v_detail := public.playlist_detail_info(v_play);
  if coalesce((v_detail->'ok')::text, 'false') = 'true' or v_detail->>'error' <> 'forbidden' then
    raise exception 'private playlist detail leaked to a non-member';
  end if;
  v_contributors := public.playlist_contributors(v_play);
  if coalesce((v_contributors->'ok')::text, 'false') = 'true' or v_contributors->>'error' <> 'forbidden' then
    raise exception 'private playlist contributors leaked to a non-member';
  end if;

  -- Invitation info is visible to an authenticated non-member.
  v_info := public.playlist_invitation_info(v_tok);
  if not coalesce((v_info->'ok')::text, 'false') = 'true' or v_info->>'status' <> 'active' then
    raise exception 'invitation_info not active for valid token';
  end if;
  if coalesce((v_info->>'member_count')::int, -1) <> 0
     or jsonb_array_length(v_info->'members') <> 1 then
    raise exception 'member_count must exclude the sole owner while members includes them: %', v_info;
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_info->'members') as item(value)
     where value->>'role' = 'owner'
  ) then
    raise exception 'owner-only invitation preview omitted the owner from members: %', v_info;
  end if;
  if v_info::text ilike '%"email"%' then raise exception 'invitation RPC exposed profile email'; end if;
  if not (v_info ? 'members') or not (v_info ? 'owner_name') then
    raise exception 'active invitation omitted the limited member labels';
  end if;
  if (v_info->'members')::text ilike '%"user_id"%' then
    raise exception 'active invitation exposed member account identifiers';
  end if;
  if coalesce((v_info->'already_member')::text, 'false') = 'true' then
    raise exception 'non-member reported as already_member';
  end if;

  -- RLS: non-member cannot read the private playlist, its items, or its
  -- members; the client-callable policy helper cannot probe owner membership.
  if exists (select 1 from public.playlists where id = v_play) then
    raise exception 'non-member can read private playlist row';
  end if;
  if exists (select 1 from public.playlist_items where playlist_id = v_play) then
    raise exception 'non-member can read private playlist items';
  end if;
  if (select count(*) from public.playlist_members where playlist_id = v_play) <> 0 then
    raise exception 'non-member can read private playlist members';
  end if;
  if public.playlist_member_check(v_play, '10000000-0000-0000-0000-000000000001') then
    raise exception 'non-member used playlist_member_check to probe the owner';
  end if;
  v_res := public.playlist_generate_invitation(v_play);
  if coalesce((v_res->'ok')::text, 'false') = 'true' or v_res->>'error' <> 'not_owner' then
    raise exception 'non-owner generated an invitation: %', v_res;
  end if;
  v_res := public.playlist_revoke_invitation(v_play);
  if coalesce((v_res->'ok')::text, 'false') = 'true' or v_res->>'error' <> 'not_owner' then
    raise exception 'non-owner revoked invitations: %', v_res;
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
  v_res := public.playlist_set_cover(v_play, auth.uid() || '/playlist-cover/' || v_play || '_test1.png');
  if coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'non-member set the cover';
  end if;

  -- Join the playlist.
  v_res := public.playlist_join_via_invitation(v_tok);
  if not coalesce((v_res->'ok')::text, 'false') = 'true' or v_res->>'role' <> 'member' then
    raise exception 'join failed: %', coalesce(v_res->>'error', '?');
  end if;

  v_detail := public.playlist_detail_info(v_play);
  if not coalesce((v_detail->'ok')::text, 'false') = 'true'
     or jsonb_array_length(v_detail->'members') <> 2 then
    raise exception 'member cannot load playlist detail through RPC: %', v_detail;
  end if;
  if v_detail::text ilike '%"email"%' then raise exception 'detail RPC exposed member profile email'; end if;
  v_contributors := public.playlist_contributors(v_play);
  if not coalesce((v_contributors->'ok')::text, 'false') = 'true'
     or jsonb_array_length(v_contributors->'contributors') <> 2 then
    raise exception 'member cannot load contributor labels through RPC: %', v_contributors;
  end if;
  if v_contributors::text ilike '%"email"%' then raise exception 'contributors RPC exposed member profile email'; end if;

  -- Accepted members can load the private playlist row through the same REST
  -- path used by the UI, but song RLS still hides another user's private song.
  if not exists (select 1 from public.playlists where id = v_play and name = 'Collab RLS') then
    raise exception 'accepted member cannot read the private playlist row';
  end if;
  select count(*) into v_row_count from public.playlist_items where playlist_id = v_play;
  if v_row_count <> 1 then
    raise exception 'member item read ignored song privacy (expected one public song, got %)', v_row_count;
  end if;
  if exists (select 1 from public.playlist_items where playlist_id = v_play and song_id = '20000000-0000-0000-0000-000000000002') then
    raise exception 'member can read another user''s private playlist song';
  end if;
  v_res := public.playlist_my_playlists();
  if not coalesce((v_res->'ok')::text, 'false') = 'true'
     or not exists (
       select 1 from jsonb_array_elements(v_res->'playlists') as item(value)
        where value->>'id' = v_play::text
     ) then
    raise exception 'member playlist picker omitted the collaborative playlist: %', v_res;
  end if;

  -- Token is single-use: a second join must be rejected.
  v_res := public.playlist_join_via_invitation(v_tok);
  if coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'token reused successfully';
  end if;
  v_info := public.playlist_invitation_info(v_tok);
  if v_info->>'status' <> 'used' or v_info ? 'members' or v_info ? 'owner_name' then
    raise exception 'used invitation still exposes playlist/member labels: %', v_info;
  end if;

  -- Now a member: the helper reports only the caller's own membership, and
  -- cannot be used to probe the owner's membership.
  if not public.playlist_member_check(v_play, auth.uid())
     or public.playlist_member_check(v_play, '10000000-0000-0000-0000-000000000001') then
    raise exception 'playlist_member_check leaked or hid caller membership';
  end if;
  -- Members can read members, add a song, but still do not own the playlist.
  select count(*) into v_row_count from public.playlist_members where playlist_id = v_play;
  if v_row_count <> 2 then
    raise exception 'member cannot read all playlist members';
  end if;
  v_item := public.playlist_add_song(v_play, '20000000-0000-0000-0000-000000000003');
  if v_item.id is null or v_item.playlist_id <> v_play then
    raise exception 'member could not add a song';
  end if;
  select count(*) into v_row_count from public.playlist_items where playlist_id = v_play;
  if v_row_count <> 2 then
    raise exception 'member cannot read visible collaborative items after adding a song';
  end if;
  v_res := public.playlist_update_item(v_item.id, 2);
  if not coalesce((v_res->'ok')::text, 'false') = 'true'
     or (v_res->'item'->>'position')::bigint <> 2 then
    raise exception 'member could not move item up one position: %', v_res;
  end if;
  v_res := public.playlist_update_item(v_item.id, 1);
  if not coalesce((v_res->'ok')::text, 'false') = 'true'
     or (v_res->'item'->>'position')::bigint <> 1 then
    raise exception 'member could not reorder a visible item: %', v_res;
  end if;
  if not exists (
    select 1 from public.playlist_items
     where id = v_item.id and playlist_id = v_play and position = 1
  ) then
    raise exception 'member item did not move to its target position';
  end if;
  if not exists (
    select 1 from public.playlist_items
     where playlist_id = v_play
       and song_id = '20000000-0000-0000-0000-000000000001'
       and position = 2
  ) then
    raise exception 'displaced first song must shift to position 2, not the end of the playlist';
  end if;
  -- Moving the first item to position 1 is a safe boundary no-op.
  v_res := public.playlist_update_item(v_item.id, 1);
  if not coalesce((v_res->'ok')::text, 'false') = 'true'
     or (v_res->'item'->>'position')::bigint <> 1 then
    raise exception 'first-item boundary move failed: %', v_res;
  end if;
  -- Move the item back down one slot (1 -> 2) and verify song 1 returns to position 1.
  v_res := public.playlist_update_item(v_item.id, 2);
  if not coalesce((v_res->'ok')::text, 'false') = 'true'
     or (v_res->'item'->>'position')::bigint <> 2
     or not exists (
       select 1 from public.playlist_items
        where playlist_id = v_play
          and song_id = '20000000-0000-0000-0000-000000000001'
          and position = 1
     ) then
    raise exception 'move down did not restore song 1 to position 1: %', v_res;
  end if;
  -- Move to the last position and verify clamping beyond the playlist length.
  v_res := public.playlist_update_item(v_item.id, 99);
  if not coalesce((v_res->'ok')::text, 'false') = 'true'
     or (v_res->'item'->>'position')::bigint <> 3 then
    raise exception 'last-item boundary clamp failed: %', v_res;
  end if;
  -- Invalid positions and missing items return structured errors.
  v_res := public.playlist_update_item(v_item.id, 0);
  if coalesce((v_res->'ok')::text, 'false') = 'true' or v_res->>'error' <> 'invalid_position' then
    raise exception 'zero position was not rejected: %', v_res;
  end if;
  v_res := public.playlist_update_item('99999999-9999-9999-9999-999999999999', 1);
  if coalesce((v_res->'ok')::text, 'false') = 'true' or v_res->>'error' <> 'not_found' then
    raise exception 'missing item was not rejected: %', v_res;
  end if;
  delete from public.playlist_items where id = v_item.id and playlist_id = v_play;
  get diagnostics v_row_count = row_count;
  if v_row_count <> 1 then
    raise exception 'member could not remove a collaborative playlist item';
  end if;

  v_res := public.playlist_set_cover(v_play, auth.uid() || '/playlist-cover/' || v_play || '_test1.png');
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
  select play into v_play from e2e_collab;
  -- The first token was consumed by the member above; create a fresh one so
  -- this assertion covers the active-to-revoked transition explicitly.
  v_res := public.playlist_generate_invitation(v_play);
  if not coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'could not create invitation for revoke test';
  end if;
  v_tok := v_res->>'token';
  v_info := public.playlist_invitation_info(v_tok);
  if not coalesce((v_info->'ok')::text, 'false') = 'true'
     or coalesce((v_info->>'member_count')::int, -1) <> 1
     or jsonb_array_length(v_info->'members') <> 2 then
    raise exception 'member_count must count the joined member but exclude the owner: %', v_info;
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_info->'members') as item(value)
     where value->>'role' = 'owner'
  ) or not exists (
    select 1 from jsonb_array_elements(v_info->'members') as item(value)
     where value->>'role' = 'member'
  ) then
    raise exception 'owner-plus-member invitation preview must include both roles: %', v_info;
  end if;
  v_res := public.playlist_revoke_invitation(v_play);
  if not coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'revoke failed';
  end if;
  perform set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', false);
  v_info := public.playlist_invitation_info(v_tok);
  if v_info->>'status' <> 'revoked' then
    raise exception 'revoked invitation not reported as revoked';
  end if;
  if v_info ? 'playlist_id' or v_info ? 'playlist_name' or v_info ? 'owner_name' or v_info ? 'members' then
    raise exception 'revoked invitation still exposes playlist/member labels: %', v_info;
  end if;
  perform set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);
  v_res := public.playlist_generate_invitation(v_play);
  if not coalesce((v_res->'ok')::text, 'false') = 'true' then
    raise exception 'could not create invitation for expiry test';
  end if;
  insert into e2e_expired_invitation values (v_res->>'token');
end $$;

-- ---------- anonymous cannot read invitations directly ----------
reset role;
select set_config('request.jwt.claim.sub', '', false);
set role anon;

do $$
declare
  v_play uuid;
  v_public uuid;
  v_row_count int;
  v_detail jsonb;
  v_contributors jsonb;
begin
  select play into v_play from e2e_collab;
  select play into v_public from e2e_public;
  if has_table_privilege('anon', 'public.playlist_invitations', 'select') then
    raise exception 'anonymous has direct SELECT privilege on playlist_invitations';
  end if;
  select count(*) into v_row_count from public.playlist_members where playlist_id = v_play;
  if v_row_count <> 0 then
    raise exception 'anonymous can read private playlist members';
  end if;
  v_detail := public.playlist_detail_info(v_play);
  if coalesce((v_detail->'ok')::text, 'false') = 'true' or v_detail->>'error' <> 'forbidden' then
    raise exception 'anonymous can read private playlist details';
  end if;
  v_detail := public.playlist_detail_info(v_public);
  if not coalesce((v_detail->'ok')::text, 'false') = 'true'
     or v_detail->>'name' <> 'Public detail RLS' then
    raise exception 'anonymous cannot read public playlist details: %', v_detail;
  end if;
  v_contributors := public.playlist_contributors(v_public);
  if not coalesce((v_contributors->'ok')::text, 'false') = 'true'
     or jsonb_array_length(v_contributors->'contributors') <> 1 then
    raise exception 'anonymous cannot read public playlist contributors: %', v_contributors;
  end if;
  if v_detail::text ilike '%"email"%' or v_contributors::text ilike '%"email"%' then
    raise exception 'anonymous public playlist RPC exposed profile email';
  end if;
  if public.playlist_member_check(v_play, '10000000-0000-0000-0000-000000000001') then
    raise exception 'anonymous used playlist_member_check to probe membership';
  end if;
end $$;

reset role;

-- Force an active invite to expire using the privileged test role, then check
-- the authenticated RPC reports only status and no stale playlist/member data.
update public.playlist_invitations
   set expires_at = now() - interval '1 minute'
 where token = (select tok from e2e_expired_invitation);
set role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000003', false);
do $$
declare
  v_play uuid;
  v_tok text;
  v_info jsonb;
  v_res jsonb;
begin
  select play into v_play from e2e_collab;
  select tok into v_tok from e2e_expired_invitation;
  v_res := public.playlist_join_via_invitation(v_tok);
  if coalesce((v_res->'ok')::text, 'false') = 'true' or v_res->>'error' <> 'expired' then
    raise exception 'expired invitation was accepted: %', v_res;
  end if;
  if public.playlist_member_check(v_play, auth.uid()) then
    raise exception 'expired invitation created a membership';
  end if;
  v_info := public.playlist_invitation_info(v_tok);
  if v_info->>'status' <> 'expired' or v_info->>'error' <> 'expired' then
    raise exception 'expired invitation not reported as expired: %', v_info;
  end if;
  if v_info ? 'playlist_id' or v_info ? 'playlist_name' or v_info ? 'owner_name'
     or v_info ? 'members' or v_info ? 'expires_at' then
    raise exception 'expired invitation still exposes playlist/member labels: %', v_info;
  end if;
end $$;
reset role;

-- ---------- cleanup (as the privileged role: children have no client grants) ----------
delete from public.playlist_invitations
 where playlist_id in (select play from e2e_collab union select play from e2e_public);
delete from public.playlist_members
 where playlist_id in (select play from e2e_collab union select play from e2e_public);
delete from public.playlist_items
 where playlist_id in (select play from e2e_collab union select play from e2e_public);
delete from public.playlists
 where id in (select play from e2e_collab union select play from e2e_public);
reset role;
