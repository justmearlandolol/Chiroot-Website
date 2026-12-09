-- Effective EXECUTE grants for playlist routines under Supabase-like function
-- defaults. Runs only after all migrations in the disposable CI database.
do $$
declare
  v_check record;
  v_actual boolean;
begin
  if (select count(*)
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname like 'playlist_%') <> 18 then
    raise exception 'Playlist function inventory changed; review and update the EXECUTE grant matrix';
  end if;

  for v_check in
    select * from (values
      ('public.playlist_set_creator()',                 false, false, false),
      ('public.playlist_member_seed()',                 false, false, false),
      ('public.playlist_sync_creator()',                false, false, false),
      ('public.playlist_backfill_creator(uuid)',         false, false, false),
      ('public.playlist_member_role(uuid, uuid)',        true,  true,  false),
      ('public.playlist_generate_invitation(uuid)',      false, true,  false),
      ('public.playlist_revoke_invitation(uuid)',        false, true,  false),
      ('public.playlist_invitation_info(text)',          false, true,  false),
      ('public.playlist_join_via_invitation(text)',      false, true,  false),
      ('public.playlist_expire_stale_invitations()',     false, false, false),
      ('public.playlist_detail_info(uuid)',              true,  true,  false),
      ('public.playlist_contributors(uuid)',             true,  true,  false),
      ('public.playlist_set_cover(uuid, text)',          false, true,  false),
      ('public.playlist_update_item(uuid, bigint)',      false, true,  false),
      ('public.playlist_my_playlists()',                 false, true,  false),
      ('public.playlist_member_check(uuid, uuid)',       true,  true,  false),
      ('public.playlist_add_song(uuid, uuid)',           false, true,  false),
      ('public.playlist_my_song_ids()',                  false, true,  false)
    ) as expected(signature, anon_execute, authenticated_execute, service_execute)
  loop
    v_actual := has_function_privilege('anon', v_check.signature, 'EXECUTE');
    if v_actual is distinct from v_check.anon_execute then
      raise exception 'Unexpected anon EXECUTE privilege for %: expected %, got %',
        v_check.signature, v_check.anon_execute, v_actual;
    end if;

    v_actual := has_function_privilege('authenticated', v_check.signature, 'EXECUTE');
    if v_actual is distinct from v_check.authenticated_execute then
      raise exception 'Unexpected authenticated EXECUTE privilege for %: expected %, got %',
        v_check.signature, v_check.authenticated_execute, v_actual;
    end if;

    v_actual := has_function_privilege('service_role', v_check.signature, 'EXECUTE');
    if v_actual is distinct from v_check.service_execute then
      raise exception 'Unexpected service_role EXECUTE privilege for %: expected %, got %',
        v_check.signature, v_check.service_execute, v_actual;
    end if;
  end loop;

  -- Assert PUBLIC itself has no EXECUTE grant on any playlist routine. The
  -- API-role matrix above also detects PUBLIC grants through effective access.
  if exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      cross join lateral aclexplode(
        coalesce(p.proacl, acldefault('f', p.proowner))
      ) a
     where n.nspname = 'public'
       and p.proname like 'playlist_%'
       and a.grantee = 0
       and a.privilege_type = 'EXECUTE'
  ) then
    raise exception 'PUBLIC has EXECUTE on a playlist routine';
  end if;

  -- The cover RPC validates and writes this field as its SECURITY DEFINER
  -- owner. A direct column grant would let clients bypass that validation.
  if has_column_privilege('anon', 'public.playlists', 'cover_path', 'UPDATE')
     or has_column_privilege('authenticated', 'public.playlists', 'cover_path', 'UPDATE') then
    raise exception 'A client role can bypass playlist_set_cover via direct cover_path UPDATE';
  end if;
end
$$;
