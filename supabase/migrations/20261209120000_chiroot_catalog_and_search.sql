-- ============================================================================
-- Chiroot — canonical catalog authority + per-user search history
-- ----------------------------------------------------------------------------
-- Additive migration. It does NOT touch existing song/playlist rows, does not
-- change any existing column and is reversible (see the ROLLBACK block at the
-- bottom of supabase/migrations/README.md).
--
-- Purpose
--  1. The public music catalog (`public.songs`) becomes administrator-managed.
--     Before this migration every authenticated user could insert / update /
--     delete their own rows because the policies were keyed on owner_id only.
--     Discover, Search and Admin Studio all read the same table, so catalog
--     writes must be gated on `public.is_chiroot_admin()`.
--     The legacy "publish from my Crate" flow is therefore retired: a normal
--     user can read the catalog but cannot add, edit or remove records.
--  2. Administration helpers that are safe to expose over PostgREST:
--       - public.chiroot_is_admin()      -> boolean for the caller
--       - public.chiroot_catalog_upsert  -> create / edit one canonical song
--      Both verify the caller server-side through is_chiroot_admin(); hiding
--      buttons in the browser is never the only protection.
--  3. `public.search_history` stores recent searches per authenticated user
--     (RLS: a user only ever sees and mutates their own rows). Individual rows
--      can be removed, and a bulk delete clears only the caller's history.
--
-- Notes
--  - `is_chiroot_admin()` keeps its existing AAL2 (2FA) requirement. That is
--    intentional: Google OAuth alone never grants Studio access.
--  - Storage policies for `chiroot-shared` already allow administrators to
--    write anywhere (`chiroot-shared admin all` + `is_chiroot_admin()`), while
--    the bucket stays public-read so the player can stream published audio.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Canonical catalog: administrator-only writes
-- ---------------------------------------------------------------------------
-- Drop the owner-keyed write policies. Reads stay as they are: the public
-- catalog is visible to everyone, and a private row stays visible to its owner
-- (there are no administrator-created private rows in normal use, but keeping
-- the rule means no existing row becomes invisible to its owner).
drop policy if exists "songs insert own" on public.songs;
drop policy if exists "songs update own" on public.songs;
drop policy if exists "songs delete own or admin" on public.songs;

drop policy if exists songs_insert_admin on public.songs;
create policy songs_insert_admin on public.songs for insert to authenticated
  with check (public.is_chiroot_admin());

drop policy if exists songs_update_admin on public.songs;
create policy songs_update_admin on public.songs for update to authenticated
  using (public.is_chiroot_admin())
  with check (public.is_chiroot_admin());

drop policy if exists songs_delete_admin on public.songs;
create policy songs_delete_admin on public.songs for delete to authenticated
  using (public.is_chiroot_admin());

-- Client table privileges stay narrow: authenticated keeps DML so that the
-- policies above are the only gate, anon keeps SELECT for the public catalog.
revoke all privileges on table public.songs from public, anon, authenticated;
grant select on table public.songs to anon;
grant select, insert, update, delete on table public.songs to authenticated;

comment on table public.songs is
  'Canonical Chiroot music catalog. Written only by administrators (RLS + chiroot_catalog_upsert); read by Main.html Discover/Search and Admin Studio.';

-- ---------------------------------------------------------------------------
-- 2. Administration helpers (server-side authorization)
-- ---------------------------------------------------------------------------
-- Thin boolean wrapper so the browser can show / hide Studio affordances
-- without exposing the allow-list table. The lookup itself stays inside the
-- SECURITY DEFINER helper that owns public.chiroot_admins.
create or replace function public.chiroot_is_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select public.is_chiroot_admin()
$$;
revoke all on function public.chiroot_is_admin() from public, anon, authenticated, service_role;
grant execute on function public.chiroot_is_admin() to authenticated;

-- Create or edit one canonical catalog row.
--   * create: owner_id becomes the calling administrator, published_at is set
--     by the same call so a row is never half-published.
--   * edit: only the four metadata columns can change. The row id, owner and
--     playlist references therefore stay stable, which keeps every existing
--     playlist entry pointing at the same song.

-- 1e. `songs.album`
--     The catalog form, Discover, Search and the upsert RPC all read and write
--     an album field, but the production table never had the column. Additive
--     and nullable, so every existing row and query keeps working.
alter table public.songs add column if not exists album text;

create or replace function public.chiroot_catalog_upsert(
  p_id uuid,
  p_title text,
  p_artist text,
  p_audio_path text,
  p_cover_path text,
  p_duration_seconds numeric default null,
  p_album text default null,
  p_publish boolean default true
)
returns public.songs
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller uuid := auth.uid();
  clean_title text := btrim(coalesce(p_title, ''));
  clean_artist text := btrim(coalesce(p_artist, ''));
  clean_audio text := btrim(coalesce(p_audio_path, ''));
  clean_cover text := nullif(btrim(coalesce(p_cover_path, '')), '');
  result public.songs;
begin
  if not public.is_chiroot_admin() then
    raise exception 'Akses admin diperlukan' using errcode = '42501';
  end if;
  if caller is null then
    raise exception 'Login diperlukan' using errcode = '42501';
  end if;
  if clean_title = '' or char_length(clean_title) > 200 then
    raise exception 'Judul wajib diisi (maks. 200 karakter)' using errcode = '22023';
  end if;
  if clean_artist = '' or char_length(clean_artist) > 200 then
    raise exception 'Nama artis wajib diisi (maks. 200 karakter)' using errcode = '22023';
  end if;
  if clean_audio = '' then
    raise exception 'File audio wajib diisi' using errcode = '22023';
  end if;
  if p_duration_seconds is not null and p_duration_seconds <= 0 then
    raise exception 'Durasi tidak valid' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.songs (
      owner_id, owner_name, title, artist, album, duration_seconds,
      audio_path, cover_path, source_bucket, visibility, published_at
    ) values (
      caller,
      coalesce(nullif(btrim((select display_name from public.profiles where id = caller)), ''), 'Chiroot Studio'),
      left(clean_title, 200),
      left(clean_artist, 200),
      nullif(left(btrim(coalesce(p_album, '')), 120), ''),
      p_duration_seconds,
      clean_audio,
      clean_cover,
      'chiroot-shared',
      case when p_publish then 'public' else 'private' end,
      case when p_publish then now() else null end
    )
    returning * into result;
  else
    update public.songs set
      title = left(clean_title, 200),
      artist = left(clean_artist, 200),
      audio_path = clean_audio,
      cover_path = clean_cover,
      duration_seconds = coalesce(p_duration_seconds, duration_seconds),
      album = coalesce(nullif(left(btrim(coalesce(p_album, '')), 120), ''), album),
      visibility = case when p_publish then 'public' else visibility end,
      published_at = case when p_publish then coalesce(published_at, now()) else published_at end,
      updated_at = now()
    where id = p_id
    returning * into result;
    if not found then
      raise exception 'Lagu tidak ditemukan' using errcode = 'P0002';
    end if;
  end if;
  return result;
end;
$$;
revoke all on function public.chiroot_catalog_upsert(uuid, text, text, text, text, numeric, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.chiroot_catalog_upsert(uuid, text, text, text, text, numeric, text, boolean)
  to authenticated;

-- Current canonical duration for a song (the first search record may be
-- created before the MP3 metadata has been read in the browser).
create or replace function public.chiroot_song_duration(p_song_id uuid)
returns numeric
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select duration_seconds from public.songs
   where id = p_song_id and (visibility = 'public' or owner_id = auth.uid())
$$;
revoke all on function public.chiroot_song_duration(uuid) from public, anon, authenticated, service_role;
grant execute on function public.chiroot_song_duration(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Per-user search history
-- ---------------------------------------------------------------------------
create table if not exists public.search_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('song', 'artist', 'album', 'playlist')),
  label text not null check (char_length(btrim(label)) between 1 and 200),
  subtitle text check (subtitle is null or char_length(subtitle) <= 200),
  cover_url text check (cover_url is null or char_length(cover_url) <= 2048),
  song_id uuid references public.songs(id) on delete cascade,
  playlist_id uuid references public.playlists(id) on delete cascade,
  play_count integer not null default 1,
  last_played_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (
    (kind = 'song' and song_id is not null)
    or (kind <> 'song' and playlist_id is not null)
  )
);

-- One row per song / playlist per user; re-opening an item bumps it instead of
-- creating a duplicate. NULLs are distinct in a unique index, so the partial
-- indexes keep "kind + no reference" combinations out of the way.
create unique index if not exists search_history_user_song_idx
  on public.search_history (user_id, song_id) where song_id is not null;
create unique index if not exists search_history_user_playlist_idx
  on public.search_history (user_id, playlist_id) where playlist_id is not null;
create index if not exists search_history_user_recent_idx
  on public.search_history (user_id, last_played_at desc);

alter table public.search_history enable row level security;

revoke all on table public.search_history from public, anon, authenticated;
grant select, insert, update, delete on table public.search_history to authenticated;

drop policy if exists search_history_select_own on public.search_history;
create policy search_history_select_own on public.search_history for select to authenticated
  using (user_id = auth.uid());

drop policy if exists search_history_insert_own on public.search_history;
create policy search_history_insert_own on public.search_history for insert to authenticated
  with check (
    user_id = auth.uid()
    and (
      (kind = 'song' and exists (
        select 1 from public.songs s
         where s.id = search_history.song_id
           and (s.visibility = 'public' or s.owner_id = auth.uid())))
      or (kind <> 'song' and exists (
        select 1 from public.playlists p
         where p.id = search_history.playlist_id
           and (p.visibility = 'public' or p.owner_id = auth.uid())))
    )
  );

drop policy if exists search_history_update_own on public.search_history;
create policy search_history_update_own on public.search_history for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists search_history_delete_own on public.search_history;
create policy search_history_delete_own on public.search_history for delete to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 4. Optional realtime signal so an open Discover/Search view can refetch
--    immediately after an administrator publishes. Never required: the client
--    also refetches on route entry and after any Studio action.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'songs') then
    alter publication supabase_realtime add table public.songs;
  end if;
end $$;

commit;
