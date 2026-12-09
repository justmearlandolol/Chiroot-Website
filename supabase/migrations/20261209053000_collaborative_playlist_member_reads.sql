-- Make the existing collaborative playlist UI readable to accepted members.
--
-- A member needs the private playlist row to load the detail view, and the
-- playlist_items row policy must admit visible songs from that playlist.
-- The joined songs table remains under its own RLS: members see public songs
-- and their own private songs, never another user's private song metadata.

-- Existing owner/public read policy remains in place. This additive policy
-- opens only the row for a caller whose own membership is verified by the
-- SECURITY DEFINER helper (which rejects arbitrary user-id probes).
drop policy if exists playlists_read_members on public.playlists;
create policy playlists_read_members on public.playlists
  for select to authenticated
  using (public.playlist_member_check(playlists.id, auth.uid()));

-- Preserve song privacy while allowing accepted members to read playlist-item
-- rows for songs they can already select. The base policy still governs public
-- playlists; this policy adds membership access for collaborative playlists.
drop policy if exists playlist_items_read_members on public.playlist_items;
create policy playlist_items_read_members on public.playlist_items
  for select to authenticated
  using (
    exists (
      select 1
        from public.playlists p
        join public.songs s on s.id = playlist_items.song_id
       where p.id = playlist_items.playlist_id
         and public.playlist_member_check(p.id, auth.uid())
         and (s.visibility = 'public' or s.owner_id = auth.uid())
    )
  );
