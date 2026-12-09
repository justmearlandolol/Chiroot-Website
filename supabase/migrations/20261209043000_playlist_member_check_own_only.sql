-- playlist_member_check is callable by client roles because RLS policies use
-- it to avoid recursive reads. Restrict its result to the authenticated
-- caller's own membership so it cannot be used as an oracle for other users.
create or replace function public.playlist_member_check(p_playlist_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
set search_path = pg_catalog, public, auth
as $function$
  select auth.uid() is not null
     and p_user_id = auth.uid()
     and exists (
       select 1 from public.playlist_members m
        where m.playlist_id = p_playlist_id and m.user_id = auth.uid()
     )
$function$;
revoke all on function public.playlist_member_check(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.playlist_member_check(uuid, uuid) to anon, authenticated;
