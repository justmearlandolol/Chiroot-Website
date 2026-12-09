-- ============================================================================
-- Chiroot — per-user "already in my playlist" membership (green check)
-- ----------------------------------------------------------------------------
-- Additive, read-only helper. No table is created, changed or dropped.
--
-- Why
--   Search and Recent Searches must show a green status dot for every song that
--   the signed-in user already has in at least one of *their* playlists. The
--   status has to come from the database relationship (`playlist_items` joined
--   with the playlists the user owns or is a member of), never from a local
--   flag: a song can live in several playlists, and removing it from one must
--   not change the status while it still exists in another.
--
-- How
--   public.playlist_my_song_ids() returns the distinct set of song ids that
--   appear in any playlist where the caller is owner or member. It is
--   SECURITY DEFINER so the lookup is not filtered by the caller's row-level
--   policies, but it is hard-bound to auth.uid(): a caller can only ever learn
--   about their own memberships. An anonymous caller gets an empty set, which
--   is the correct answer (a guest has no playlists).
--
-- Why not a plain SELECT on playlist_items
--   playlist_items RLS is per playlist and joins songs; a client-side "OR"
--   over an unbounded number of playlist ids would need N requests. One stable
--   set-returning function keeps the check O(1) from the browser's point of
--   view and cannot leak another user's playlist contents (only ids of songs
--   the caller could already see through their own playlists).
-- ============================================================================

begin;

create or replace function public.playlist_my_song_ids()
returns setof uuid
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select distinct pi.song_id
    from public.playlist_items pi
    join public.playlist_members pm on pm.playlist_id = pi.playlist_id
   where auth.uid() is not null
     and pm.user_id = auth.uid()
$$;

revoke all on function public.playlist_my_song_ids() from public, anon, authenticated, service_role;
grant execute on function public.playlist_my_song_ids() to authenticated;

comment on function public.playlist_my_song_ids() is
  'Song ids that the calling user already has in at least one playlist they own or belong to. Read-only; used for the green "already added" status in Search and Discover.';

commit;
