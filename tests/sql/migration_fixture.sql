-- Minimal test-only substitute for the pre-existing Supabase schema.
-- This is not a complete Supabase bootstrap and must never run on production.
-- PostgreSQL roles are cluster-wide, so the CI upgrade database must reuse
-- roles already created when the fresh-install fixture ran on the same server.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin;
  end if;
end
$$;
create schema auth;
-- Supabase installs pgcrypto into the `extensions` schema; model that so the
-- collaborative-invitation RPC is exercised at runtime in the disposable CI DB.
create schema extensions;
create extension if not exists pgcrypto with schema extensions;
create type auth.one_time_token_type as enum (
  'confirmation_token',
  'reauthentication_token',
  'recovery_token',
  'email_change_token_new',
  'email_change_token_current',
  'phone_change_token'
);
create table auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz default now(),
  banned_until timestamptz,
  recovery_token text,
  recovery_sent_at timestamptz,
  updated_at timestamptz default now()
);
create table auth.one_time_tokens (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  token_type auth.one_time_token_type not null,
  token_hash text not null check (char_length(token_hash) > 0),
  relates_to text not null,
  created_at timestamp not null default now(),
  updated_at timestamp not null default now(),
  expires_at timestamptz,
  link_token_hash text,
  unique (user_id, token_type)
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;
grant usage on schema auth, public to authenticated, anon;
grant execute on function auth.uid(), auth.jwt() to authenticated, anon;
create table public.chiroot_admins (email text primary key, role text not null default 'Developer');
insert into public.chiroot_admins (email, role) values ('admin@chiroot.test', 'Developer');
create function public.is_chiroot_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.chiroot_admins
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  ) and lower(coalesce(auth.jwt() ->> 'aal', '')) = 'aal2'
$$;
grant all privileges on table public.chiroot_admins to anon, authenticated, service_role;
alter table public.chiroot_admins enable row level security;
create policy chiroot_admin_self_read on public.chiroot_admins for select to authenticated
  using (email = lower(coalesce(auth.jwt() ->> 'email', '')) or public.is_chiroot_admin());
grant execute on function public.is_chiroot_admin() to anon, authenticated, service_role;
create table public.profiles (
  id uuid primary key references auth.users(id),
  display_name text,
  email text,
  pfp text,
  created_at timestamptz not null default now()
);
-- Reproduce the pre-existing broad profile grants and policies that the
-- profiles_select_own_only migration is intended to remove or narrow.
grant all privileges on table public.profiles to anon, authenticated;
alter table public.profiles enable row level security;
create policy profiles_select_authenticated on public.profiles for select to authenticated using (true);
create policy "profiles select own" on public.profiles for select to authenticated using (id = auth.uid());
create policy "profiles insert own" on public.profiles for insert to authenticated with check (id = auth.uid());
create policy "profiles update own" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy chiroot_admin_read_profiles on public.profiles for select to authenticated using (public.is_chiroot_admin());
-- Live songs schema (public sharing catalog). Modeled with the production
-- columns so catalog/administration migrations are exercised for real.
create table public.songs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  owner_name text,
  title text not null default 'Untitled',
  artist text,
  duration_seconds numeric,
  audio_path text not null default '',
  cover_path text,
  source_crate_track_id text,
  source_bucket text not null default 'chiroot-shared',
  visibility text not null default 'private' check (visibility in ('public', 'private')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.songs enable row level security;
grant all privileges on public.songs to anon, authenticated, service_role;
create policy test_song_read on public.songs for select to authenticated, anon
  using (visibility = 'public' or owner_id = auth.uid());
create policy "songs insert own" on public.songs for insert
  with check (owner_id = auth.uid());
create policy "songs update own" on public.songs for update
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "songs delete own or admin" on public.songs for delete
  using (owner_id = auth.uid() or public.is_chiroot_admin());

-- user_settings is provisioned outside this repository's historical migration
-- chain; model its live schema and broad API grants so the targeted ACL fix is
-- exercised on both fresh-install and existing-schema CI fixtures.
create table public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  theme text not null default 'dark',
  display_mode text not null default 'gramophone',
  prefs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.user_settings enable row level security;
grant all privileges on table public.user_settings to anon, authenticated, service_role;
create policy test_user_settings_all_own on public.user_settings for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
insert into auth.users (id, email) values
  ('10000000-0000-0000-0000-000000000001', 'user1@chiroot.test'),
  ('10000000-0000-0000-0000-000000000002', 'user2@chiroot.test'),
  ('10000000-0000-0000-0000-000000000003', 'user3@chiroot.test'),
  ('10000000-0000-0000-0000-000000000004', 'user4@chiroot.test'),
  ('10000000-0000-0000-0000-000000000005', 'admin@chiroot.test');
insert into public.profiles (id, display_name, email, pfp) values
  ('10000000-0000-0000-0000-000000000001', 'User One', 'user1@chiroot.test', null),
  ('10000000-0000-0000-0000-000000000002', 'User Two', 'user2@chiroot.test', null),
  ('10000000-0000-0000-0000-000000000005', 'Test Admin', 'admin@chiroot.test', null);
insert into public.songs (id, owner_id, visibility, title, artist, audio_path) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'public', 'Song One', 'User One', '10000000-0000-0000-0000-000000000001/s1.mp3'),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'private', 'Song Two', 'User One', '10000000-0000-0000-0000-000000000001/s2.mp3'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003', 'public', 'Song Three', 'User Three', '10000000-0000-0000-0000-000000000003/s3.mp3');

-- Pre-existing recap tables (created outside migrations in production).
create table public.recap_usage_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  usage_seconds bigint not null default 0,
  listen_seconds bigint not null default 0,
  night_seconds bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);
create table public.recap_track_stats (
  user_id uuid not null references auth.users(id) on delete cascade,
  month_key text not null,
  track_id text not null,
  title text, artist text, cover_url text,
  play_count bigint not null default 0,
  loop_count bigint not null default 0,
  listen_seconds bigint not null default 0,
  last_played_at timestamptz not null default now(),
  primary key (user_id, month_key, track_id)
);
create table public.recap_shown (
  user_id uuid not null references auth.users(id) on delete cascade,
  period_key text not null,
  shown_at timestamptz not null default now(),
  primary key (user_id, period_key)
);
alter table public.recap_usage_daily enable row level security;
alter table public.recap_track_stats enable row level security;
alter table public.recap_shown enable row level security;
grant select, insert, update on public.recap_usage_daily, public.recap_track_stats, public.recap_shown to authenticated;
create policy recap_usage_daily_select on public.recap_usage_daily for select using (auth.uid() = user_id);
create policy recap_track_stats_select on public.recap_track_stats for select using (auth.uid() = user_id);
create policy recap_shown_select on public.recap_shown for select using (auth.uid() = user_id);
create policy recap_shown_insert on public.recap_shown for insert with check (auth.uid() = user_id);

-- Model the live Supabase public-schema defaults confirmed for functions
-- created by this migration role: direct EXECUTE grants go to the API roles.
-- The built-in PUBLIC default is left intact so migrations must revoke both
-- kinds of access. Playlist ACL tests verify the direct grants are removed.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

-- Production patch-note table and legacy policies predate repository migrations.
create table public.chiroot_patch_notes (
  id uuid primary key default gen_random_uuid(),
  is_published boolean not null default false
);
alter table public.chiroot_patch_notes enable row level security;
grant all privileges on table public.chiroot_patch_notes to anon, authenticated, service_role;

-- Subset of the existing Supabase Storage schema relevant to profile uploads.
create schema storage;
create table storage.buckets (id text primary key, allowed_mime_types text[], file_size_limit bigint);
insert into storage.buckets select id, array['audio/mpeg', 'image/jpeg', 'image/png'], 26214400
  from unnest(array['chiroot-crate','chiroot-shared']) as id;
create table storage.objects (
  bucket_id text references storage.buckets,
  name text,
  metadata jsonb,
  primary key (bucket_id, name)
);
grant usage on schema storage to authenticated, anon;
grant select, insert, update, delete on storage.objects to authenticated, anon;
alter table storage.objects enable row level security;
create policy test_crate_read on storage.objects for select using (bucket_id = 'chiroot-crate');
create policy test_crate_owner on storage.objects for all to authenticated
  using (bucket_id = 'chiroot-crate' and split_part(name, '/', 1) = auth.uid()::text)
  with check (bucket_id = 'chiroot-crate' and split_part(name, '/', 1) = auth.uid()::text);
