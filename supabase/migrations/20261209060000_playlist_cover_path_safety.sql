-- Make the playlist cover RPC the only client write path for cover_path.
-- The original column-level UPDATE grant allowed clients to bypass the RPC's
-- path validation with arbitrary URLs or path traversal.
revoke update (cover_path) on table public.playlists
  from public, anon, authenticated;

-- A playlist cover must be an object key owned by the playlist owner and
-- scoped to this playlist. Accept both the legacy `<pid>.<ext>` key and the
-- current `<pid>_<random-revision>.<ext>` key. This avoids URL/path
-- interpretation ambiguity, cross-user references, and traversal.
create or replace function public.playlist_set_cover(p_playlist_id uuid, p_cover_path text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_uid uuid := auth.uid();
  v_is_owner bool;
  v_prefix text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  select p.owner_id = v_uid into v_is_owner
    from public.playlists p where p.id = p_playlist_id;
  if not coalesce(v_is_owner, false) then
    return jsonb_build_object('ok', false, 'error', 'not_owner');
  end if;
  if p_cover_path is null or btrim(p_cover_path) = '' then
    update public.playlists
       set cover_path = null, updated_at = now()
     where id = p_playlist_id;
    return jsonb_build_object('ok', true, 'cover_path', null);
  end if;

  v_prefix := v_uid::text || '/playlist-cover/' || p_playlist_id::text;
  if char_length(p_cover_path) > 256
     or left(p_cover_path, char_length(v_prefix)) <> v_prefix
     or substring(p_cover_path from char_length(v_prefix) + 1) !~ '^(_[a-z0-9]+)?[.](jpg|png)$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_path');
  end if;

  update public.playlists
     set cover_path = p_cover_path, updated_at = now()
   where id = p_playlist_id;
  return jsonb_build_object('ok', true, 'cover_path', p_cover_path);
end;
$function$;

-- Preserve the intended API boundary even if this migration is applied after
-- another change that modified the function grants.
revoke all on function public.playlist_set_cover(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_set_cover(uuid, text)
  to authenticated;
