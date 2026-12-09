-- Canonical catalog authority and per-user search history.
-- Runs in the disposable CI database after all migrations.
--
-- Contract verified here:
--   1. A regular authenticated user cannot insert, edit or delete catalog rows,
--      even with a fully verified (AAL2) session or when talking to the API
--      directly instead of through the UI.
--   2. An administrator (chiroot_admins + AAL2) can create and edit records and
--      an edit keeps the row id stable so playlist references survive.
--   3. search_history is isolated per account, supports single-row and bulk
--      removal, and cannot reference content the caller may not see.
-- The playlist used by the history checks is seeded as the fixture owner so
-- the test does not depend on playlist column grants.
reset role;
insert into public.playlists (id, owner_id, name, visibility)
  values ('30000000-0000-0000-0000-0000000000a1',
          '10000000-0000-0000-0000-000000000001',
          'History Test List', 'private')
  on conflict (id) do nothing;
insert into public.songs (id, owner_id, title, artist, audio_path, source_bucket, visibility)
  values ('20000000-0000-0000-0000-0000000000aa',
          '10000000-0000-0000-0000-000000000003',
          'Foreign Private', 'User Three', '10000000-0000-0000-0000-000000000003/p.mp3', 'chiroot-shared', 'private')
  on conflict (id) do nothing;
set role authenticated;

-- --- regular user: no catalog writes ---------------------------------------
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"user2@chiroot.test","aal":"aal2"}', false);
do $$
declare updated_rows integer;
begin
  if public.chiroot_is_admin() then
    raise exception 'non-admin was reported as an administrator';
  end if;
  begin
    insert into public.songs (owner_id, title, artist, audio_path, visibility)
      values (auth.uid(), 'Injected', 'Nobody', 'x/y.mp3', 'public');
    raise exception 'non-admin inserted a catalog row';
  exception when insufficient_privilege then null;
  end;
  update public.songs set title = 'Hijacked' where id = '20000000-0000-0000-0000-000000000003';
  get diagnostics updated_rows = row_count;
  if updated_rows <> 0 then raise exception 'non-admin edited a catalog row'; end if;
  delete from public.songs where id = '20000000-0000-0000-0000-000000000003';
  get diagnostics updated_rows = row_count;
  if updated_rows <> 0 then raise exception 'non-admin deleted a catalog row'; end if;
  begin
    perform public.chiroot_catalog_upsert(null, 'Injected', 'Nobody', 'x/y.mp3', null);
    raise exception 'non-admin reached chiroot_catalog_upsert';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.songs set title = 'Hijacked' where id = '20000000-0000-0000-0000-000000000003';
    if found then raise exception 'non-admin owned a write path'; end if;
  exception when insufficient_privilege then null;
  end;
end $$;

-- --- administrator: create + edit keeps the id stable ----------------------
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000005', false);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000005","email":"admin@chiroot.test","aal":"aal1"}', false);
do $$
begin
  if public.chiroot_is_admin() then
    raise exception 'Google sign-in without 2FA granted administrator rights';
  end if;
  begin
    perform public.chiroot_catalog_upsert(null, 'No 2FA', 'Nobody', 'x/y.mp3', null);
    raise exception 'AAL1 session reached chiroot_catalog_upsert';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000005","email":"admin@chiroot.test","aal":"aal2"}', false);
do $$
declare created uuid; edited public.songs; playlist_items_before bigint; playlist_items_after bigint;
begin
  if not public.chiroot_is_admin() then
    raise exception 'AAL2 administrator was not recognised';
  end if;
  /* The RPC reads and writes `songs.album`. Production never had that column
     (the migration adds it), so assert it exists before the call: otherwise a
     fixture with an invented column would hide a "column does not exist" error
     that only shows up in production. */
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'songs' and column_name = 'album'
  ) then
    raise exception 'songs.album is missing: chiroot_catalog_upsert would fail';
  end if;

  created := (public.chiroot_catalog_upsert(
    null, '  Studio Track  ', '  Studio Artist ', 'admin/new.mp3', 'admin/new.jpg', 201.5, 'Album X', true)).id;
  if created is null then raise exception 'administrator could not create a catalog row'; end if;
  if not exists (select 1 from public.songs where id = created and visibility = 'public' and published_at is not null) then
    raise exception 'created row was not published atomically';
  end if;
  if not exists (select 1 from public.songs where id = created and title = 'Studio Track' and artist = 'Studio Artist') then
    raise exception 'created row was not trimmed / stored as expected';
  end if;
  /* The album reaches the row, and Search/Discover can filter on it. */
  if not exists (select 1 from public.songs where id = created and album = 'Album X') then
    raise exception 'album was not stored on the created row';
  end if;

  select count(*) into playlist_items_before from public.playlist_items where song_id = created;

  edited := public.chiroot_catalog_upsert(created, 'Studio Track v2', 'Studio Artist v2', 'admin/new.mp3', 'admin/new.jpg', 201.5, null, true);
  if edited.id is distinct from created then
    raise exception 'editing a record changed its id';
  end if;
  select count(*) into playlist_items_after from public.playlist_items where song_id = created;
  if playlist_items_after <> playlist_items_before then
    raise exception 'editing a record disturbed playlist references';
  end if;

  -- Direct table writes are allowed for administrators, and only for them.
  insert into public.songs (owner_id, title, artist, audio_path, visibility, published_at)
    values (auth.uid(), 'Direct Admin Row', 'Admin', 'admin/direct.mp3', 'public', now());
end $$;

-- Edit must not be able to hijack another row's identity: unknown ids fail.
do $$
begin
  begin
    perform public.chiroot_catalog_upsert('20000000-0000-0000-0000-0000000000ff', 'Ghost', 'Ghost', 'g/g.mp3', null);
    raise exception 'upsert accepted an unknown id';
  exception when no_data_found then null;
  end;
end $$;

-- --- search history is per user -------------------------------------------
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"user1@chiroot.test","aal":"aal1"}', false);
do $$
declare visible_count integer; removed integer;
begin
  insert into public.search_history (user_id, kind, label, song_id)
    values (auth.uid(), 'song', 'Song One', '20000000-0000-0000-0000-000000000001');
  insert into public.search_history (user_id, kind, label, playlist_id)
    values (auth.uid(), 'playlist', 'History Test List', '30000000-0000-0000-0000-0000000000a1');
  select count(*) into visible_count from public.search_history;
  if visible_count <> 2 then raise exception 'owner cannot see their own search history'; end if;

  -- Another account's history never appears and cannot be created.
  begin
    insert into public.search_history (user_id, kind, label, song_id)
      values ('10000000-0000-0000-0000-000000000003', 'song', 'Foreign', '20000000-0000-0000-0000-000000000003');
    raise exception 'wrote another account''s search history';
  exception when insufficient_privilege then null;
  end;

  -- A private song of another account is not referenceable.
  begin
    insert into public.search_history (user_id, kind, label, song_id)
      values (auth.uid(), 'song', 'Private other', '20000000-0000-0000-0000-0000000000aa');
    raise exception 'search history accepted a foreign private song';
  exception when insufficient_privilege then null;
  end;

  -- Single-row removal touches exactly one entry.
  delete from public.search_history where user_id = auth.uid() and kind = 'song';
  get diagnostics removed = row_count;
  if removed <> 1 then raise exception 'single-row removal affected % rows', removed; end if;
  if (select count(*) from public.search_history) <> 1 then
    raise exception 'single-row removal deleted more than one entry';
  end if;

  -- Bulk removal clears the caller's remaining entries only.
  insert into public.search_history (user_id, kind, label, song_id)
    values (auth.uid(), 'song', 'Song Three', '20000000-0000-0000-0000-000000000003');
  delete from public.search_history where user_id = auth.uid();
  if exists (select 1 from public.search_history) then
    raise exception 'bulk removal left entries behind';
  end if;

  -- Removing history never deletes catalog rows or playlists.
  if not exists (select 1 from public.songs where id = '20000000-0000-0000-0000-000000000001') then
    raise exception 'clearing search history deleted a song';
  end if;
  if not exists (select 1 from public.playlists where id = '30000000-0000-0000-0000-0000000000a1') then
    raise exception 'clearing search history deleted a playlist';
  end if;
end $$;

-- Anonymous requests never reach search history.
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '{}', false);
do $$
begin
  begin
    perform count(*) from public.search_history;
    raise exception 'anonymous caller could read search history';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
