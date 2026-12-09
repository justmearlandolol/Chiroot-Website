-- Keep the admin allow-list readable only through its existing authenticated
-- self/admin RLS policy. The admin panel reads roles with the user's JWT;
-- administrators are managed out of band (SQL), not through browser writes.
-- Neither anon nor service_role has a direct table caller in this repository.
-- Public-content RLS policies use is_chiroot_admin(), whose SECURITY DEFINER
-- owner reads this table; anon therefore needs helper EXECUTE, not table SELECT.
-- No schema-wide default privileges are changed here.
revoke all on table public.chiroot_admins
  from public, anon, authenticated, service_role;
grant select on table public.chiroot_admins
  to authenticated;

-- is_chiroot_admin() is referenced by authenticated/public RLS policies, so
-- anon and authenticated need EXECUTE. Its SECURITY DEFINER body owns the table
-- lookup, and it has no browser RPC caller beyond those policy expressions.
-- Pin built-ins ahead of application schemas and keep the trusted objects
-- resolvable without the caller's implicit search path.
alter function public.is_chiroot_admin()
  set search_path = pg_catalog, public, auth;

-- Remove default PUBLIC/service_role grants while preserving the policy callers.
revoke all on function public.is_chiroot_admin()
  from public, anon, authenticated, service_role;
grant execute on function public.is_chiroot_admin()
  to anon, authenticated;
