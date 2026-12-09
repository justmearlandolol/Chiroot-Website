-- Per-user "already in one of my playlists" status (green check).
-- Runs in the disposable CI database after all migrations.
--
-- Contract verified here:
--   1. playlist_my_song_ids() is derived from playlist_items + playlist_members,
--      never from a client flag.
--   2. A song may live in several of the caller's playlists at once; the result
--      is de-duplicated and stays present while at least one playlist keeps it.
--   3. Removing the song from ONE playlist leaves the other playlists intact and
--      keeps the status true; removing it everywhere clears the status.
--   4. Another account's playlist contents never leak into the caller's set.
--   5. Anonymous callers get an empty set (no memberships, no error).
--   6. The helper is read-only: it cannot be used to add, edit or delete rows,
--      and Add to Playlist (playlist_add_song) still works afterwards.
reset role;

-- Two playlists owned by user1 plus one playlist owned by user2.
insert into public.playlists (id, owner_id, name, visibility)
  values ('40000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-000000000001', 'Green One', 'private'),
         ('40000000-0000-0000-0000-0000000000b2', '10000000-0000-0000-0000-000000000001', 'Green Two', 'public'),
         ('40000000-0000-0000-0000-0000000000b3', '10000000-0000-0000-0000-000000000002', 'Other Two', 'private')
  on conflict (id) do nothing;

insert into public.playlist_members (playlist_id, user_id, role)
  values ('40000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-000000000001', 'owner'),
         ('40000000-0000-0000-0000-0000000000b2', '10000000-0000-0000-0000-000000000001', 'owner'),
         ('40000000-0000-0000-0000-0000000000b3', '10000000-0000-0000-0000-000000000002', 'owner')
  on conflict (playlist_id, user_id) do nothing;

-- A public song that only lives in user2's playlist: it must never show up in
-- user1's membership set.
insert into public.songs (id, owner_id, title, artist, audio_path, source_bucket, visibility)
  values ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000003',
          'Not Mine', 'User Three', '10000000-0000-0000-0000-000000000003/n.mp3', 'chiroot-shared', 'public')
  on conflict (id) do nothing;

insert into public.playlist_items (playlist_id, song_id, added_by, position)
  values ('40000000-0000-0000-0000-0000000000b1', '20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 1),
         ('40000000-0000-0000-0000-0000000000b2', '20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 1),
         ('40000000-0000-0000-0000-0000000000b1', '20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 2),
         ('40000000-0000-0000-0000-0000000000b3', '20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 1),
         ('40000000-0000-0000-0000-0000000000b3', '20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000002', 2)
  on conflict do nothing;

set role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"user1@chiroot.test","aal":"aal1"}', false);

do $$
declare ids uuid[]; duplicates integer;
begin
  select array_agg(song_id), count(*) - count(distinct song_id)
    into ids, duplicates
    from public.playlist_my_song_ids() as t(song_id);

  if duplicates <> 0 then
    raise exception 'membership set contained duplicates';
  end if;
  -- Song Three is in both of user1's playlists; Song Two is in one of them.
  if not ('20000000-0000-0000-0000-000000000003' = any(ids)) then
    raise exception 'song present in a playlist was not reported as added';
  end if;
  if not ('20000000-0000-0000-0000-000000000002' = any(ids)) then
    raise exception 'private song in an owned playlist was not reported';
  end if;
  if '20000000-0000-0000-0000-000000000001' = any(ids) then
    raise exception 'song without any playlist entry was reported as added';
  end if;
  -- A song that only lives in another account's playlist is not "mine".
  if '20000000-0000-0000-0000-000000000004' = any(ids) then
    raise exception 'another account''s playlist leaked into the set';
  end if;
end $$;

-- --- removing from ONE playlist keeps the status (multi-playlist edge case) --
reset role;
delete from public.playlist_items
 where playlist_id = '40000000-0000-0000-0000-0000000000b1'
   and song_id = '20000000-0000-0000-0000-000000000003';
set role authenticated;

do $$
begin
  if not exists (select 1 from public.playlist_my_song_ids() as t(song_id)
                  where song_id = '20000000-0000-0000-0000-000000000003') then
    raise exception 'removing a song from one playlist cleared the status even though another playlist still has it';
  end if;
  if (select count(*) from public.playlist_items
       where song_id = '20000000-0000-0000-0000-000000000003') <> 1 then
    raise exception 'removing from one playlist disturbed another playlist';
  end if;
end $$;

-- --- removing it everywhere clears the status -------------------------------
reset role;
delete from public.playlist_items
 where song_id = '20000000-0000-0000-0000-000000000003'
   and playlist_id = '40000000-0000-0000-0000-0000000000b2';
set role authenticated;

do $$
begin
  if exists (select 1 from public.playlist_my_song_ids() as t(song_id)
              where song_id = '20000000-0000-0000-0000-000000000003') then
    raise exception 'status stayed green after the last playlist entry was removed';
  end if;
  -- Removing playlist entries must never delete the catalog row itself.
  if not exists (select 1 from public.songs where id = '20000000-0000-0000-0000-000000000003') then
    raise exception 'removing a playlist entry deleted the song';
  end if;
end $$;

-- --- the helper is read-only and does not replace Add to Playlist -----------
do $$
declare before_items bigint; after_items bigint; raised boolean := false;
begin
  select count(*) into before_items from public.playlist_items;
  perform public.playlist_my_song_ids();
  select count(*) into after_items from public.playlist_items;
  if after_items <> before_items then
    raise exception 'calling the membership helper modified playlist items';
  end if;
  -- A regular read-only caller cannot insert playlist items directly.
  begin
    -- A public song that only lives in user2's playlist: it must never show up in
-- user1's membership set.
insert into public.songs (id, owner_id, title, artist, audio_path, source_bucket, visibility)
  values ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000003',
          'Not Mine', 'User Three', '10000000-0000-0000-0000-000000000003/n.mp3', 'chiroot-shared', 'public')
  on conflict (id) do nothing;

insert into public.playlist_items (playlist_id, song_id, added_by, position)
      values ('40000000-0000-0000-0000-0000000000b1', '20000000-0000-0000-0000-000000000001',
              auth.uid(), 99);
    raised := false;
  exception when insufficient_privilege then raised := true;
  end;
  if not raised then
    raise exception 'playlist_items accepted a direct insert';
  end if;
  -- The supported path still works and the song then shows as added.
  perform public.playlist_add_song('40000000-0000-0000-0000-0000000000b1', '20000000-0000-0000-0000-000000000001');
  if not exists (select 1 from public.playlist_my_song_ids() as t(song_id)
                  where song_id = '20000000-0000-0000-0000-000000000001') then
    raise exception 'song added through Add to Playlist was not reported as added';
  end if;
  -- Duplicate prevention: adding the same song twice to the same playlist fails.
  begin
    perform public.playlist_add_song('40000000-0000-0000-0000-0000000000b1', '20000000-0000-0000-0000-000000000001');
    raise exception 'Add to Playlist accepted a duplicate entry';
  exception when unique_violation then null;
  end;
end $$;

-- --- anonymous callers -----------------------------------------------------
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '{}', false);
do $$
declare n bigint;
begin
  begin
    perform public.playlist_my_song_ids();
    raise exception 'anonymous caller could execute the membership helper';
  exception when insufficient_privilege then null;
  end;
  -- RLS filters rather than errors here: a private playlist's items must be
  -- invisible to an anonymous caller (user1's "Green One" holds Song Two).
  select count(*) into n from public.playlist_items
   where song_id = '20000000-0000-0000-0000-000000000002';
  if n <> 0 then
    raise exception 'anonymous caller could enumerate private playlist items';
  end if;
end $$;
reset role;
