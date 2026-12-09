-- Stop revoked, consumed, and expired invitation tokens from returning
-- playlist/member profile labels. Invitation links are capabilities only while
-- active; the join page needs only the status once they are no longer usable.
create or replace function public.playlist_invitation_info(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_uid uuid := auth.uid();
  v_row public.playlist_invitations;
  v_status text;
  v_role text;
  v_count int;
  v_owner_name text;
  v_owner_image text;
  v_pname text;
  v_cover text;
  v_visibility text;
  v_members jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  select i.* into v_row
    from public.playlist_invitations i where i.token = p_token;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  v_status := v_row.status;
  if v_status = 'active' and v_row.expires_at <= now() then
    update public.playlist_invitations
       set status = 'expired'
     where id = v_row.id and status = 'active';
    v_status := 'expired';
  end if;

  -- Once the capability is consumed or revoked, reveal only its status. This
  -- preserves the join page's error handling without exposing names, photos,
  -- membership, playlist metadata, or other IDs through an unusable token.
  if v_status <> 'active' then
    return jsonb_build_object(
      'ok', false,
      'error', case v_status
        when 'expired' then 'expired'
        when 'revoked' then 'revoked'
        when 'used' then 'used'
        else 'invalid' end,
      'status', v_status
    );
  end if;

  select p.name, p.cover_path, p.visibility
    into v_pname, v_cover, v_visibility
    from public.playlists p where p.id = v_row.playlist_id;
  select coalesce(nullif(btrim(pr.display_name), ''), 'Pengguna Chiroot'), nullif(pr.pfp, '')
    into v_owner_name, v_owner_image
    from public.profiles pr where pr.id = (select owner_id from public.playlists where id = v_row.playlist_id);
  -- The join page adds the owner separately, so this count is members only.
  select count(*) into v_count
    from public.playlist_members m
   where m.playlist_id = v_row.playlist_id
     and m.role <> 'owner';
  select public.playlist_member_role(v_row.playlist_id, v_uid) into v_role;
  select coalesce(jsonb_agg(jsonb_build_object(
      'display_name', coalesce(nullif(btrim(pr.display_name), ''), 'Pengguna Chiroot'),
      'pfp', nullif(pr.pfp, ''),
      'role', m.role
    ) order by m.role = 'owner' desc, pr.created_at asc), '[]'::jsonb)
    into v_members
    from public.playlist_members m
    join public.profiles pr on pr.id = m.user_id
    where m.playlist_id = v_row.playlist_id;
  return jsonb_build_object(
    'ok', true,
    'error', null,
    'status', v_status,
    'playlist_id', v_row.playlist_id,
    'playlist_name', v_pname,
    'playlist_cover', v_cover,
    'playlist_visibility', v_visibility,
    'owner_name', v_owner_name,
    'owner_image', v_owner_image,
    'member_count', v_count,
    'members', v_members,
    'already_member', v_role is not null,
    'expires_at', v_row.expires_at,
    'my_role', v_role
  );
end;
$function$;
revoke all on function public.playlist_invitation_info(text) from public, anon, authenticated, service_role;
grant execute on function public.playlist_invitation_info(text) to authenticated;
