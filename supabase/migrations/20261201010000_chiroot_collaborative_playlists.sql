-- Chiroot — Collaborative Playlists: members, invitations, playlist cover,
-- and the root-cause fix for the stale playlist owner/admin name.
--
-- Additive & idempotent: preserves all existing playlists/songs data.
-- Applied on top of 20261128042752_chiroot_playlists.sql.
--
-- Contains:
--   1. playlist_members        — Owner/Member role per playlist (seeded for
--                                existing playlists so old data keeps working).
--   2. playlist_invitations    — cryptographically random, 7-day invitation
--                                tokens. Writes go through SECURITY DEFINER
--                                RPCs only; no direct client access.
--   3. playlists.cover_path    — playlist cover image reference.
--   4. Owner-name sync         — profiles AFTER UPDATE trigger + backfill so
--                                playlists.creator_name/creator_image always
--                                mirror the authoritative profile (fixes the
--                                stale owner/admin name bug at the source).
--   5. RPCs                    — invitation generate/revoke/info/join, member
--                                listing, detail info, cover set, item edit,
--                                my-playlists, stale-invitation cleanup.
--   6. RLS                     — members readable per playlist visibility;
--                                invitations never directly accessible;
--                                members may add/edit/delete their playlist's
--                                songs (server-enforced, not just hidden UI).

create extension if not exists pgcrypto;

/* --------------------------------------------------------------------------
   1. Playlist members
   -------------------------------------------------------------------------- */
create table if not exists public.playlist_members (
  playlist_id uuid not null references public.playlists(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (playlist_id, user_id)
);
create index if not exists playlist_members_user_idx on public.playlist_members (user_id);

-- Existing playlists: their owner becomes the 'owner' member row. This keeps
-- one authoritative role model; the old owner_id column remains the identity
-- anchor and is never changed by this feature.
insert into public.playlist_members (playlist_id, user_id, role)
select id, owner_id, 'owner' from public.playlists
on conflict (playlist_id, user_id) do nothing;

-- New playlists (created via REST after this migration) get their owner
-- membership row automatically, so the owner always has a role and can
-- manage the playlist from the first second.
create or replace function public.playlist_member_seed()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
begin
  insert into public.playlist_members (playlist_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (playlist_id, user_id) do nothing;
  return new;
end;
$function$;
revoke all on function public.playlist_member_seed() from public;

drop trigger if exists playlist_member_seed on public.playlists;
create trigger playlist_member_seed
  after insert on public.playlists
  for each row execute function public.playlist_member_seed();

/* --------------------------------------------------------------------------
   2. Playlist invitations (7-day, server-time expiry)
   -------------------------------------------------------------------------- */
create table if not exists public.playlist_invitations (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  playlist_id uuid not null references public.playlists(id) on delete cascade,
  creator_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'used', 'revoked', 'expired')),
  used_at timestamptz
);
create index if not exists playlist_invitations_playlist_idx
  on public.playlist_invitations (playlist_id, status);
create index if not exists playlist_invitations_expires_idx
  on public.playlist_invitations (expires_at) where status = 'active';

/* --------------------------------------------------------------------------
   3. Playlist cover image reference
   -------------------------------------------------------------------------- */
alter table public.playlists add column if not exists cover_path text;

/* --------------------------------------------------------------------------
   4. Owner-name sync (root-cause fix for the stale owner/admin name)
   --------------------------------------------------------------------------
   playlists.creator_name/creator_image used to be written once at insert
   time and never refreshed, so profile renames left stale owner names on
   every existing playlist. The profiles AFTER UPDATE trigger below keeps
   them current for every playlist owned by the changed profile; the
   backfill function repairs historical rows immediately.
   -------------------------------------------------------------------------- */
create or replace function public.playlist_sync_creator()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
begin
  update public.playlists p
     set creator_name  = coalesce(nullif(btrim(new.display_name), ''), 'Pengguna Chiroot'),
         creator_image = nullif(new.pfp, ''),
         updated_at    = now()
   where p.owner_id = new.id;
  return new;
end;
$function$;
revoke all on function public.playlist_sync_creator() from public;

drop trigger if exists playlist_creator_sync on public.profiles;
create trigger playlist_creator_sync
  after update on public.profiles
  for each row execute function public.playlist_sync_creator();

-- Repair historical rows (optionally for one owner). Called once at the end
-- of this migration; safe to re-run — it only touches rows that differ.
create or replace function public.playlist_backfill_creator(p_owner_id uuid default null)
returns int
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_cnt int;
begin
  if p_owner_id is null then
    update public.playlists p
       set creator_name  = coalesce(nullif(btrim(pr.display_name), ''), 'Pengguna Chiroot'),
           creator_image = nullif(pr.pfp, ''),
           updated_at    = now()
      from public.profiles pr
     where pr.id = p.owner_id
       and (pr.display_name is distinct from p.creator_name
            or pr.pfp is distinct from p.creator_image);
  else
    update public.playlists p
       set creator_name  = coalesce(nullif(btrim(pr.display_name), ''), 'Pengguna Chiroot'),
           creator_image = nullif(pr.pfp, ''),
           updated_at    = now()
      from public.profiles pr
     where pr.id = p.owner_id
       and pr.id = p_owner_id
       and (pr.display_name is distinct from p.creator_name
            or pr.pfp is distinct from p.creator_image);
  end if;
  get diagnostics v_cnt = row_count;
  return v_cnt;
end;
$function$;
revoke all on function public.playlist_backfill_creator(uuid) from public;
grant execute on function public.playlist_backfill_creator(uuid) to authenticated;

select public.playlist_backfill_creator();

/* --------------------------------------------------------------------------
   5. RPCs (all SECURITY DEFINER; auth.uid() comes from the request JWT)
   -------------------------------------------------------------------------- */

-- Role lookup helper (used by policies and RPCs).
create or replace function public.playlist_member_role(p_playlist_id uuid, p_user_id uuid)
returns text
language sql
stable
set search_path = public
as $function$
  select m.role from public.playlist_members m
   where m.playlist_id = p_playlist_id and m.user_id = p_user_id
$function$;
revoke all on function public.playlist_member_role(uuid, uuid) from public;
grant execute on function public.playlist_member_role(uuid, uuid) to authenticated, anon;

-- Owner-only: generate a fresh invitation token (revokes previous active
-- invitations first, so regenerating invalidates the old link). Expiry is
-- exactly 7 days from creation, computed with server time (now()).
create or replace function public.playlist_generate_invitation(p_playlist_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_uid uuid := auth.uid();
  v_is_owner bool;
  v_token text;
  v_expires timestamptz;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  select p.owner_id = v_uid into v_is_owner
    from public.playlists p where p.id = p_playlist_id;
  if not coalesce(v_is_owner, false) then
    return jsonb_build_object('ok', false, 'error', 'not_owner');
  end if;
  update public.playlist_invitations
     set status = 'revoked'
   where playlist_id = p_playlist_id and status = 'active';
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  v_expires := now() + interval '7 days';
  insert into public.playlist_invitations (token, playlist_id, creator_id, expires_at)
  values (v_token, p_playlist_id, v_uid, v_expires);
  return jsonb_build_object('ok', true, 'token', v_token,
                            'playlist_id', p_playlist_id, 'expires_at', v_expires);
end;
$function$;
revoke all on function public.playlist_generate_invitation(uuid) from public;
grant execute on function public.playlist_generate_invitation(uuid) to authenticated;

-- Owner-only: revoke every active invitation of a playlist.
create or replace function public.playlist_revoke_invitation(p_playlist_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_uid uuid := auth.uid();
  v_is_owner bool;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  select p.owner_id = v_uid into v_is_owner
    from public.playlists p where p.id = p_playlist_id;
  if not coalesce(v_is_owner, false) then
    return jsonb_build_object('ok', false, 'error', 'not_owner');
  end if;
  update public.playlist_invitations
     set status = 'revoked'
   where playlist_id = p_playlist_id and status = 'active';
  return jsonb_build_object('ok', true);
end;
$function$;
revoke all on function public.playlist_revoke_invitation(uuid) from public;
grant execute on function public.playlist_revoke_invitation(uuid) to authenticated;

-- Read-only invitation validation for the join page. Enforces expiry with
-- server time: an active invitation whose expires_at has passed is marked
-- 'expired' here (lazy expiration) and reported as such. Returns only
-- non-sensitive playlist info plus the caller's own role.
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
  select p.name, p.cover_path, p.visibility
    into v_pname, v_cover, v_visibility
    from public.playlists p where p.id = v_row.playlist_id;
  select coalesce(nullif(btrim(pr.display_name), ''), 'Pengguna Chiroot'), nullif(pr.pfp, '')
    into v_owner_name, v_owner_image
    from public.profiles pr where pr.id = (select owner_id from public.playlists where id = v_row.playlist_id);
  select count(*) into v_count
    from public.playlist_members m where m.playlist_id = v_row.playlist_id;
  if v_status = 'active' then
    select public.playlist_member_role(v_row.playlist_id, v_uid) into v_role;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', m.user_id,
      'display_name', coalesce(nullif(btrim(pr.display_name), ''), 'Pengguna Chiroot'),
      'pfp', nullif(pr.pfp, ''),
      'role', m.role
    ) order by m.role = 'owner' desc, pr.created_at asc), '[]'::jsonb)
    into v_members
    from public.playlist_members m
    join public.profiles pr on pr.id = m.user_id
    where m.playlist_id = v_row.playlist_id;
  return jsonb_build_object(
    'ok', v_status = 'active',
    'error', case v_status
      when 'active' then null
      when 'expired' then 'expired'
      when 'revoked' then 'revoked'
      when 'used' then 'used'
      else 'invalid' end,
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
revoke all on function public.playlist_invitation_info(text) from public;
grant execute on function public.playlist_invitation_info(text) to authenticated;

-- Join a playlist through a valid invitation. Server-side validation only:
-- auth required, token exists, not expired/revoked/used, no duplicate
-- membership (primary key + row lock). Marks the invitation 'used'.
create or replace function public.playlist_join_via_invitation(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_uid uuid := auth.uid();
  v_row public.playlist_invitations;
  v_playlist public.playlists;
  v_role text;
  v_inserted bool;
  v_cnt int;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  select i.* into v_row
    from public.playlist_invitations i where i.token = p_token for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if v_row.status = 'active' and v_row.expires_at <= now() then
    update public.playlist_invitations
       set status = 'expired'
     where id = v_row.id and status = 'active';
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  if v_row.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', v_row.status);
  end if;
  select p.* into v_playlist
    from public.playlists p where p.id = v_row.playlist_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_role := case when v_playlist.owner_id = v_uid then 'owner' else 'member' end;
  insert into public.playlist_members (playlist_id, user_id, role)
  values (v_row.playlist_id, v_uid, v_role)
  on conflict (playlist_id, user_id) do nothing;
  get diagnostics v_cnt = row_count;
  v_inserted := v_cnt > 0;
  update public.playlist_invitations
     set status = 'used', used_at = now()
   where id = v_row.id and status = 'active';
  return jsonb_build_object(
    'ok', true,
    'playlist_id', v_row.playlist_id,
    'role', v_role,
    'already_member', not v_inserted
  );
end;
$function$;
revoke all on function public.playlist_join_via_invitation(text) from public;
grant execute on function public.playlist_join_via_invitation(text) to authenticated;

-- Idempotent cleanup: mark every active invitation whose expiry has passed
-- as 'expired'. Safe to run repeatedly; never touches playlists or members.
-- NOTE: pg_cron is not enabled on this Supabase project, so there is no
-- scheduled job that calls this automatically. Expiry is still enforced
-- server-side on every invitation read/join (see playlist_invitation_info /
-- playlist_join_via_invitation). Run this manually or wire it into a cron
-- (Supabase Cron / pg_cron) when available.
create or replace function public.playlist_expire_stale_invitations()
returns int
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_cnt int;
begin
  update public.playlist_invitations
     set status = 'expired'
   where status = 'active' and expires_at <= now();
  get diagnostics v_cnt = row_count;
  return v_cnt;
end;
$function$;
revoke all on function public.playlist_expire_stale_invitations() from public;
grant execute on function public.playlist_expire_stale_invitations() to authenticated;

-- Authoritative playlist header for the collaborative UI: current owner
-- display name/picture straight from profiles (never stale), member count
-- and the member list (owner first). View access mirrors the existing
-- privacy model: public playlists are visible to everyone; private ones
-- only to the owner and members.
create or replace function public.playlist_detail_info(p_playlist_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_uid uuid := auth.uid();
  v_p public.playlists;
  v_role text;
  v_count int;
  v_owner_name text;
  v_owner_image text;
  v_can_view bool;
  v_members jsonb;
begin
  select p.* into v_p from public.playlists p where p.id = p_playlist_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_uid is null then
    v_can_view := v_p.visibility = 'public';
  else
    v_can_view := v_p.visibility = 'public'
      or v_p.owner_id = v_uid
      or exists (select 1 from public.playlist_members m
                  where m.playlist_id = v_p.id and m.user_id = v_uid);
  end if;
  if not v_can_view then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  select coalesce(nullif(btrim(pr.display_name), ''), 'Pengguna Chiroot'), nullif(pr.pfp, '')
    into v_owner_name, v_owner_image
    from public.profiles pr where pr.id = v_p.owner_id;
  select count(*) into v_count
    from public.playlist_members m where m.playlist_id = v_p.id;
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', m.user_id,
      'role', m.role,
      'joined_at', m.joined_at,
      'display_name', coalesce(nullif(btrim(pr.display_name), ''), 'Pengguna Chiroot'),
      'pfp', nullif(pr.pfp, '')
    ) order by (m.role = 'owner') desc, m.joined_at asc), '[]'::jsonb)
    into v_members
    from public.playlist_members m
    left join public.profiles pr on pr.id = m.user_id
   where m.playlist_id = v_p.id;
  select public.playlist_member_role(v_p.id, v_uid) into v_role;
  return jsonb_build_object(
    'ok', true,
    'id', v_p.id,
    'name', v_p.name,
    'visibility', v_p.visibility,
    'cover_path', v_p.cover_path,
    'created_at', v_p.created_at,
    'updated_at', v_p.updated_at,
    'owner_name', v_owner_name,
    'owner_image', v_owner_image,
    'member_count', v_count,
    'members', v_members,
    'my_role', v_role,
    'is_owner', v_uid is not null and v_p.owner_id = v_uid
  );
end;
$function$;
revoke all on function public.playlist_detail_info(uuid) from public;
grant execute on function public.playlist_detail_info(uuid) to authenticated, anon;

-- Contributor profile map for the track list: added_by is always a playlist
-- member, so join through playlist_members. Only public profile fields are
-- exposed (never email). Visible under the same view-access rules.
create or replace function public.playlist_contributors(p_playlist_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_uid uuid := auth.uid();
  v_can_view bool;
  v_out jsonb;
begin
  select (p.visibility = 'public'
          or (v_uid is not null and (p.owner_id = v_uid
              or exists (select 1 from public.playlist_members m
                          where m.playlist_id = p.id and m.user_id = v_uid))))
    into v_can_view
    from public.playlists p where p.id = p_playlist_id;
  if not coalesce(v_can_view, false) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', m.user_id,
      'display_name', coalesce(nullif(btrim(pr.display_name), ''), 'Pengguna Chiroot'),
      'pfp', nullif(pr.pfp, ''),
      'role', m.role
    ) order by (m.role = 'owner') desc, m.joined_at asc), '[]'::jsonb)
    into v_out
    from public.playlist_members m
    left join public.profiles pr on pr.id = m.user_id
   where m.playlist_id = p_playlist_id;
  return jsonb_build_object('ok', true, 'contributors', v_out);
end;
$function$;
revoke all on function public.playlist_contributors(uuid) from public;
grant execute on function public.playlist_contributors(uuid) to authenticated, anon;

-- Owner-only: set the playlist cover image reference (path inside the
-- chiroot-crate storage bucket). Client uploads the file to Storage first;
-- this RPC is the authorization gate — non-owners cannot overwrite covers.
create or replace function public.playlist_set_cover(p_playlist_id uuid, p_cover_path text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_uid uuid := auth.uid();
  v_is_owner bool;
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
    -- Empty path clears the cover.
    update public.playlists
       set cover_path = null, updated_at = now()
     where id = p_playlist_id;
    return jsonb_build_object('ok', true, 'cover_path', null);
  end if;
  if not (p_cover_path ~ '^[a-zA-Z0-9._/-]+$')
     or p_cover_path ~ '(\.\.|^/)' then
    return jsonb_build_object('ok', false, 'error', 'invalid_path');
  end if;
  update public.playlists
     set cover_path = p_cover_path, updated_at = now()
   where id = p_playlist_id;
  return jsonb_build_object('ok', true, 'cover_path', p_cover_path);
end;
$function$;
revoke all on function public.playlist_set_cover(uuid, text) from public;
grant execute on function public.playlist_set_cover(uuid, text) to authenticated;

-- Members (owner included) may edit a playlist item: reordering is the
-- editable property of an entry (song metadata itself stays with the song's
-- creator). The target position is freed first, then the item is placed and
-- positions are compacted back to 1..N — safe under the unique constraint.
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
  v_other uuid;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  select pi.* into v_item
    from public.playlist_items pi where pi.id = p_item_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_playlist_id := v_item.playlist_id;
  if not exists (select 1 from public.playlist_members m
                  where m.playlist_id = v_playlist_id and m.user_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'not_member');
  end if;
  if p_new_position is null or p_new_position < 1 then
    return jsonb_build_object('ok', false, 'error', 'invalid_position');
  end if;
  if v_item.position = p_new_position then
    return jsonb_build_object('ok', true, 'item', to_jsonb(v_item));
  end if;
  select id into v_other
    from public.playlist_items
   where playlist_id = v_playlist_id and position = p_new_position;
  if v_other is not null then
    update public.playlist_items set position = position + 10000000 where id = v_other;
  end if;
  update public.playlist_items set position = p_new_position where id = p_item_id;
  with ord as (
    select id, row_number() over (order by position) as rn
      from public.playlist_items where playlist_id = v_playlist_id
  )
  update public.playlist_items pi
     set position = ord.rn
    from ord
   where pi.id = ord.id and pi.position <> ord.rn;
  select pi.* into v_item from public.playlist_items pi where pi.id = p_item_id;
  return jsonb_build_object('ok', true, 'item', to_jsonb(v_item));
end;
$function$;
revoke all on function public.playlist_update_item(uuid, bigint) from public;
grant execute on function public.playlist_update_item(uuid, bigint) to authenticated;

-- Playlists the caller owns OR is a member of — used by the add-to-playlist
-- picker so members can contribute to collaborative playlists.
create or replace function public.playlist_my_playlists()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_uid uuid := auth.uid();
  v_out jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'visibility', p.visibility
    ) order by p.created_at desc), '[]'::jsonb)
    into v_out
    from public.playlists p
   where p.owner_id = v_uid
      or exists (select 1 from public.playlist_members m
                  where m.playlist_id = p.id and m.user_id = v_uid);
  return jsonb_build_object('ok', true, 'playlists', v_out);
end;
$function$;
revoke all on function public.playlist_my_playlists() from public;
grant execute on function public.playlist_my_playlists() to authenticated;

/* --------------------------------------------------------------------------
   6. Row Level Security
   -------------------------------------------------------------------------- */

-- Helper: is the given user a member of the playlist? SECURITY DEFINER so it
-- runs with the definer's privileges and bypasses RLS on playlist_members —
-- a plain SQL function here would re-enter the playlist_members policy from
-- inside its own USING clause and trigger infinite policy recursion.
create or replace function public.playlist_member_check(p_playlist_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
set search_path = pg_catalog, public, auth
as $function$
  select exists (select 1 from public.playlist_members m
                 where m.playlist_id = p_playlist_id and m.user_id = p_user_id)
$function$;
revoke all on function public.playlist_member_check(uuid, uuid) from public;
grant execute on function public.playlist_member_check(uuid, uuid) to anon, authenticated;

-- Members: readable when the caller is a member of the playlist (checked via
-- the SECURITY DEFINER helper, which bypasses RLS), or the playlist is public
-- or owned by the caller. The membership check must be a top-level OR term:
-- a subquery against playlists is filtered by playlists' own RLS, so for a
-- non-owner member of a private playlist it would return no rows and wrongly
-- deny access. Direct inserts/updates/deletes are NOT granted — membership
-- changes go through the invitation RPCs only.
alter table public.playlist_members enable row level security;
revoke all on public.playlist_members from anon, authenticated;
grant select on public.playlist_members to anon, authenticated;
create policy playlist_members_read on public.playlist_members for select to anon, authenticated
  using (public.playlist_member_check(playlist_members.playlist_id, auth.uid())
         or exists (select 1 from public.playlists p
                     where p.id = playlist_members.playlist_id
                       and (p.visibility = 'public' or p.owner_id = auth.uid())));

-- Invitations: never directly accessible — validation, generation, revoke
-- and join all go through the SECURITY DEFINER RPCs above. This keeps the
-- token table un-enumerable from the client and prevents tampering.
alter table public.playlist_invitations enable row level security;
revoke all on public.playlist_invitations from anon, authenticated, public;

-- Member song permissions: members may delete their playlist's items
-- (previously owner-only). Adding/editing goes through the RPCs.
drop policy if exists playlist_items_delete_own on public.playlist_items;
create policy playlist_items_delete_member on public.playlist_items for delete to authenticated
  using (public.playlist_member_check(playlist_items.playlist_id, auth.uid()));

-- Cover path is owner-editable through the same update policy as name/visibility.
revoke update on public.playlists from authenticated;
grant update (name, visibility, cover_path) on public.playlists to authenticated;

-- Existing owner-only add-song RPC now accepts members.
create or replace function public.playlist_add_song(p_playlist_id uuid, p_song_id uuid)
returns public.playlist_items
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  result public.playlist_items;
  next_position bigint;
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'Login diperlukan' using errcode = '42501';
  end if;
  perform 1 from public.playlists where id = p_playlist_id for update;
  if not exists (select 1 from public.playlist_members m
                  where m.playlist_id = p_playlist_id and m.user_id = caller) then
    raise exception 'Playlist tidak ditemukan atau kamu bukan anggota' using errcode = '42501';
  end if;
  if not exists (select 1 from public.songs where id = p_song_id
                   and (visibility = 'public' or owner_id = caller)) then
    raise exception 'Lagu tidak tersedia' using errcode = '42501';
  end if;
  select coalesce(max(position), 0) + 1 into next_position
    from public.playlist_items where playlist_id = p_playlist_id;
  insert into public.playlist_items (playlist_id, song_id, added_by, position)
  values (p_playlist_id, p_song_id, caller, next_position)
  returning * into result;
  return result;
end;
$function$;
revoke all on function public.playlist_add_song(uuid, uuid) from public, anon;
grant execute on function public.playlist_add_song(uuid, uuid) to authenticated;
