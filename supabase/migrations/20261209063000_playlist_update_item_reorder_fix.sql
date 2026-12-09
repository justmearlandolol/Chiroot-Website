-- Fix playlist item reordering in public.playlist_update_item(uuid, bigint).
--
-- The previous implementation pushed the displaced target item to
-- position + 10000000 before compacting with ROW_NUMBER() OVER (ORDER BY position).
-- That sent displaced items to the end of the playlist on move-up, turned
-- 2-item move-down into a no-op, corrupted relative ordering on 3+ items,
-- and could violate the non-deferrable UNIQUE (playlist_id, position)
-- constraint during multi-row compaction or when position gaps existed.
-- It also lacked a parent playlist row lock to serialize concurrent reorders.
create or replace function public.playlist_update_item(p_item_id uuid, p_new_position bigint)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_uid uuid := auth.uid();
  v_item public.playlist_items;
  v_playlist_id uuid;
  v_count bigint;
  v_old_rank bigint;
  v_matched_rank bigint;
  v_new_rank bigint;
  v_offset bigint;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  if p_item_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select pi.playlist_id into v_playlist_id
    from public.playlist_items pi
   where pi.id = p_item_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  -- Lock the parent playlist row so concurrent reorder/add operations on the
  -- same playlist serialize in a consistent lock order without deadlocks.
  perform 1 from public.playlists p where p.id = v_playlist_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  select pi.* into v_item
    from public.playlist_items pi
   where pi.id = p_item_id
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if not exists (
    select 1 from public.playlist_members m
     where m.playlist_id = v_playlist_id and m.user_id = v_uid
  ) and not exists (
    select 1 from public.playlists p
     where p.id = v_playlist_id and p.owner_id = v_uid
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_member');
  end if;

  if p_new_position is null or p_new_position < 1 then
    return jsonb_build_object('ok', false, 'error', 'invalid_position');
  end if;

  -- Lock all items in this playlist in deterministic order before computing ranks.
  perform 1
    from public.playlist_items pi
   where pi.playlist_id = v_playlist_id
   order by pi.position asc, pi.added_at asc, pi.id asc
     for update;

  select count(*),
         max(case when id = p_item_id then rn end),
         max(case when position = p_new_position then rn end),
         coalesce(max(position), 0) + 1000000
    into v_count, v_old_rank, v_matched_rank, v_offset
    from (
      select id, position,
             row_number() over (order by position asc, added_at asc, id asc) as rn
        from public.playlist_items
       where playlist_id = v_playlist_id
    ) ranked;

  if v_count is null or v_count < 1 or v_old_rank is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  v_new_rank := coalesce(v_matched_rank, least(greatest(p_new_position, 1), v_count));

  -- Phase 1: move any changing rows into a disjoint high range (v_offset + 1..N)
  -- so the non-deferrable UNIQUE (playlist_id, position) constraint never
  -- collides regardless of physical tuple update order.
  with ranked as (
    select id, position,
           row_number() over (order by position asc, added_at asc, id asc) as rn
      from public.playlist_items
     where playlist_id = v_playlist_id
  ),
  target as (
    select id, position,
           case
             when id = p_item_id then v_new_rank
             when v_new_rank < v_old_rank and rn >= v_new_rank and rn < v_old_rank then rn + 1
             when v_new_rank > v_old_rank and rn > v_old_rank and rn <= v_new_rank then rn - 1
             else rn
           end as new_pos
      from ranked
  )
  update public.playlist_items pi
     set position = v_offset + target.new_pos
    from target
   where pi.id = target.id
     and pi.position <> target.new_pos;

  -- Phase 2: normalize shifted rows down to their final 1..N positions.
  update public.playlist_items pi
     set position = pi.position - v_offset
   where pi.playlist_id = v_playlist_id
     and pi.position > v_offset;

  select pi.* into v_item
    from public.playlist_items pi
   where pi.id = p_item_id;
  return jsonb_build_object('ok', true, 'item', to_jsonb(v_item));
end;
$function$;

revoke all on function public.playlist_update_item(uuid, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.playlist_update_item(uuid, bigint)
  to authenticated;

notify pgrst, 'reload schema';
