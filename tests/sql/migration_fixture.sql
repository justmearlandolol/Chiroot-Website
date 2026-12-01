-- Minimal test-only substitute for the pre-existing Supabase schema.
-- This is not a complete Supabase bootstrap and must never run on production.
create role authenticated nologin;
create role anon nologin;
create role service_role nologin;
create schema auth;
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
grant usage on schema auth, public to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;
create table public.profiles (id uuid primary key references auth.users(id), display_name text, pfp text);
create table public.songs (
  id uuid primary key,
  owner_id uuid not null references auth.users(id),
  visibility text not null check (visibility in ('public', 'private'))
);
alter table public.songs enable row level security;
grant select on public.songs to authenticated, anon;
create policy test_song_read on public.songs for select to authenticated, anon
  using (visibility = 'public' or owner_id = auth.uid());
insert into auth.users (id, email) values
  ('10000000-0000-0000-0000-000000000001', 'user1@chiroot.test'),
  ('10000000-0000-0000-0000-000000000002', 'user2@chiroot.test');
insert into public.profiles values ('10000000-0000-0000-0000-000000000001', 'User One', null), ('10000000-0000-0000-0000-000000000002', 'User Two', null);
insert into public.songs values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'public'),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'private');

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
