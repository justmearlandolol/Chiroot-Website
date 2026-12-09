-- Test-only seed for the PostgreSQL 17 existing-schema upgrade path.
-- Run after the collaborative-playlist baseline, before hardening migrations.
-- The deterministic row models a live playlist with its legacy cover key.
insert into public.playlists (id, owner_id, name, visibility, cover_path)
values (
  '30000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001',
  'Upgrade fixture legacy cover',
  'private',
  '10000000-0000-0000-0000-000000000001/playlist-cover/30000000-0000-0000-0000-000000000001.png'
);
