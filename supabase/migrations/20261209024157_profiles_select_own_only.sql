-- Restrict profile reads to the signed-in account and authorized admins.
-- Cross-profile playlist labels remain available only through the existing
-- SECURITY DEFINER RPCs, which return display_name/pfp rather than email.
-- Direct profile CRUD is intentionally limited to the frontend operations in
-- Main.html and the account-validation flow.
drop policy if exists profiles_select_authenticated on public.profiles;

-- Supabase had granted the client roles every table privilege here. Anonymous
-- clients have no direct profile use; authenticated clients need only their
-- own/admin SELECT plus profile INSERT/UPDATE guarded by the existing RLS rules.
revoke all privileges on table public.profiles from anon;
revoke all privileges on table public.profiles from authenticated;
grant select, insert, update on table public.profiles to authenticated;
