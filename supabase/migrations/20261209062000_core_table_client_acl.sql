-- Narrow direct REST grants for the two core tables whose browser callers
-- were inventoried. API roles need DML on songs (owners publish/edit/delete)
-- and anon needs SELECT for the public catalog; neither API role needs table
-- DDL privileges, which are not constrained by RLS. user_settings is only
-- read/created/updated by authenticated sessions; there is no anonymous or
-- browser DELETE caller. Keep service_role unchanged pending its separate
-- server-side caller inventory. Schema-wide default privileges are untouched.
revoke all privileges on table public.songs
  from public, anon, authenticated;
grant select on table public.songs to anon;
grant select, insert, update, delete on table public.songs to authenticated;

revoke all privileges on table public.user_settings
  from public, anon, authenticated;
grant select, insert, update on table public.user_settings to authenticated;
