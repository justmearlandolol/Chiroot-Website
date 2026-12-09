-- Correct the effective EXECUTE ACLs for the playlist routines.
--
-- The live project has public-schema default privileges that grant EXECUTE
-- directly to anon, authenticated, and service_role. REVOKE FROM PUBLIC alone
-- does not remove those direct role grants. This migration is intentionally
-- scoped to playlist routines; changing schema-wide defaults could alter other
-- RPCs and needs a separate inventory of their callers.
--
-- Trigger helpers and maintenance routines are owner-only. Client RPCs receive
-- only the roles required by their call sites and server-side authorization.

-- Trigger-only helpers: callers cannot invoke these routines directly.
revoke all on function public.playlist_set_creator()
  from public, anon, authenticated, service_role;
revoke all on function public.playlist_member_seed()
  from public, anon, authenticated, service_role;
revoke all on function public.playlist_sync_creator()
  from public, anon, authenticated, service_role;

-- Bulk profile-to-playlist repair is migration/owner maintenance only. It has
-- an optional NULL owner argument that updates every stale creator snapshot.
revoke all on function public.playlist_backfill_creator(uuid)
  from public, anon, authenticated, service_role;

-- This invoker helper is RLS-protected; preserve its existing read-only client
-- use while removing the unneeded service_role default grant.
revoke all on function public.playlist_member_role(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_member_role(uuid, uuid)
  to anon, authenticated;

-- Owner/member actions and authenticated invitation flows.
revoke all on function public.playlist_generate_invitation(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_generate_invitation(uuid)
  to authenticated;

revoke all on function public.playlist_revoke_invitation(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_revoke_invitation(uuid)
  to authenticated;

revoke all on function public.playlist_invitation_info(text)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_invitation_info(text)
  to authenticated;

revoke all on function public.playlist_join_via_invitation(text)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_join_via_invitation(text)
  to authenticated;

-- Expiry is enforced by invitation read/join. A global cleanup sweep has no
-- client caller and remains available to the function owner for manual/cron
-- maintenance, not to anon, authenticated, or service_role API clients.
revoke all on function public.playlist_expire_stale_invitations()
  from public, anon, authenticated, service_role;

-- Public-playlist detail/labels are intentionally readable by anon and
-- authenticated callers; each SECURITY DEFINER body enforces playlist access.
revoke all on function public.playlist_detail_info(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_detail_info(uuid)
  to anon, authenticated;

revoke all on function public.playlist_contributors(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_contributors(uuid)
  to anon, authenticated;

-- Owner/member actions authenticated by auth.uid() inside each RPC.
revoke all on function public.playlist_set_cover(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_set_cover(uuid, text)
  to authenticated;

revoke all on function public.playlist_update_item(uuid, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_update_item(uuid, bigint)
  to authenticated;

revoke all on function public.playlist_my_playlists()
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_my_playlists()
  to authenticated;

-- RLS invokes this helper as anon/authenticated, so keep those two grants. Its
-- body separately restricts the result to auth.uid() (see the prior local fix).
revoke all on function public.playlist_member_check(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_member_check(uuid, uuid)
  to anon, authenticated;

revoke all on function public.playlist_add_song(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_add_song(uuid, uuid)
  to authenticated;
