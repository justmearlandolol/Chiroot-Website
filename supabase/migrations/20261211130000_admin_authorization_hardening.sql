-- Admin membership is determined by the authenticated identity, never by a
-- browser-supplied email or local configuration. 2FA is an additional gate.
alter table public.chiroot_admins enable row level security;
revoke all on table public.chiroot_admins from public, anon, authenticated;
grant select on table public.chiroot_admins to authenticated;

create or replace function public.chiroot_admin_membership()
returns boolean language sql stable security definer
set search_path = pg_catalog, public, auth
as $$
  select auth.uid() is not null and exists (
    select 1 from auth.users u
    join public.chiroot_admins a on lower(a.email) = lower(u.email)
    where u.id = auth.uid() and u.email_confirmed_at is not null
      and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.chiroot_admin_membership() from public, anon, authenticated;
grant execute on function public.chiroot_admin_membership() to authenticated;

create or replace function public.is_chiroot_admin()
returns boolean language sql stable security definer
set search_path = pg_catalog, public, auth
as $$
  select public.chiroot_admin_membership()
    and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;
revoke all on function public.is_chiroot_admin() from public, anon, authenticated;
grant execute on function public.is_chiroot_admin() to anon, authenticated;
