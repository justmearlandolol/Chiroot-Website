-- Runs only in the disposable CI database after all migrations.
-- Validates the production profiles migration against a legacy broad-read fixture.
set role authenticated;
-- A non-admin caller gets no direct rows from the admin allow-list.
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"user1@chiroot.test","aal":"aal1"}', false);
do $$
begin
  if (select count(*) from public.chiroot_admins) <> 0 then
    raise exception 'non-admin can read the admin allow-list';
  end if;
  if public.is_chiroot_admin() then raise exception 'non-admin passed the helper'; end if;
end $$;

select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@chiroot.test","aal":"aal1"}', false);
do $$
declare visible_count integer;
begin
  if (select count(*) from public.chiroot_admins) <> 1 then
    raise exception 'admin UI must retain SELECT on the caller own allow-list row';
  end if;
  if public.is_chiroot_admin() then raise exception 'AAL1 account passed the admin helper'; end if;
  select count(*) into visible_count from public.profiles;
  if visible_count <> 1 then
    raise exception 'AAL1 admin must not receive the admin-wide profile read (visible=%)', visible_count;
  end if;
  if exists (select 1 from public.profiles where id = '10000000-0000-0000-0000-000000000002') then
    raise exception 'AAL1 admin can see another profile';
  end if;
end $$;

-- The account owner can insert and update only their own profile; the old
-- authenticated-wide SELECT policy must not permit reading other rows.
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000003', false);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"user3@chiroot.test","aal":"aal1"}', false);
do $$
declare visible_count integer; changed_count integer;
begin
  select count(*) into visible_count from public.profiles;
  if visible_count <> 0 then raise exception 'new user can read profiles before creating their own'; end if;
  insert into public.profiles (id, display_name, email)
    values ('10000000-0000-0000-0000-000000000003', 'User Three', 'user3@chiroot.test');
  if (select count(*) from public.profiles) <> 1 then raise exception 'new user cannot read their own inserted profile'; end if;
  update public.profiles set display_name = 'Unauthorized' where id = '10000000-0000-0000-0000-000000000002';
  get diagnostics changed_count = row_count;
  if changed_count <> 0 then raise exception 'user updated another profile'; end if;
  update public.profiles set display_name = 'User Three Updated' where id = auth.uid();
  get diagnostics changed_count = row_count;
  if changed_count <> 1 then raise exception 'owner cannot update their own profile'; end if;
  begin
    insert into public.profiles (id, display_name, email)
      values ('10000000-0000-0000-0000-000000000004', 'User Four', 'user4@chiroot.test');
    raise exception 'user inserted another profile';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.profiles where id = auth.uid();
    raise exception 'authenticated client unexpectedly has profile DELETE privilege';
  exception when insufficient_privilege then null;
  end;
end $$;

-- A non-admin with an AAL2 JWT still sees only their own row.
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"user2@chiroot.test","aal":"aal2"}', false);
do $$
declare visible_count integer;
begin
  select count(*) into visible_count from public.profiles;
  if visible_count <> 1 or not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'non-admin AAL2 session did not remain owner-scoped (visible=%)', visible_count;
  end if;
end $$;

-- A registered admin sees all rows only when the JWT has AAL2.
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000005', false);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000005","email":"admin@chiroot.test","aal":"aal2"}', false);
do $$
declare visible_count integer;
begin
  select count(*) into visible_count from public.profiles;
  if visible_count < 4 or not exists (select 1 from public.profiles where id = '10000000-0000-0000-0000-000000000002') then
    raise exception 'registered AAL2 admin cannot read the full profiles set (visible=%)', visible_count;
  end if;
end $$;
reset role;

-- The migration revokes all direct profile access from anon and removes client
-- DELETE privilege, while retaining authenticated SELECT/INSERT/UPDATE.
do $$
begin
  if has_table_privilege('anon', 'public.profiles', 'select')
     or has_table_privilege('anon', 'public.profiles', 'insert')
     or has_table_privilege('anon', 'public.profiles', 'update')
     or has_table_privilege('anon', 'public.profiles', 'delete')
     or has_table_privilege('anon', 'public.profiles', 'truncate')
     or has_table_privilege('anon', 'public.profiles', 'references')
     or has_table_privilege('anon', 'public.profiles', 'trigger') then
    raise exception 'anon retains direct privileges on profiles';
  end if;
  if has_table_privilege('authenticated', 'public.profiles', 'delete')
     or has_table_privilege('authenticated', 'public.profiles', 'truncate')
     or has_table_privilege('authenticated', 'public.profiles', 'references')
     or has_table_privilege('authenticated', 'public.profiles', 'trigger') then
    raise exception 'authenticated retains unnecessary profile DELETE/DDL privilege';
  end if;
  if not has_table_privilege('authenticated', 'public.profiles', 'select')
     or not has_table_privilege('authenticated', 'public.profiles', 'insert')
     or not has_table_privilege('authenticated', 'public.profiles', 'update') then
    raise exception 'authenticated profile SELECT/INSERT/UPDATE grant is missing';
  end if;

  -- chiroot_admins SELECT is authenticated-only for the admin panel; public
  -- policy checks use the SECURITY DEFINER helper instead of exposing the table.
  if has_table_privilege('anon', 'public.chiroot_admins', 'select') then
    raise exception 'anon retains direct chiroot_admins SELECT privilege';
  end if;
  if not has_table_privilege('authenticated', 'public.chiroot_admins', 'select') then
    raise exception 'authenticated admin UI SELECT is missing';
  end if;
  if has_table_privilege('service_role', 'public.chiroot_admins', 'select') then
    raise exception 'service_role retains unnecessary direct allow-list access';
  end if;
  if has_table_privilege('anon', 'public.chiroot_admins', 'insert')
     or has_table_privilege('anon', 'public.chiroot_admins', 'update')
     or has_table_privilege('anon', 'public.chiroot_admins', 'delete')
     or has_table_privilege('anon', 'public.chiroot_admins', 'truncate')
     or has_table_privilege('anon', 'public.chiroot_admins', 'references')
     or has_table_privilege('anon', 'public.chiroot_admins', 'trigger')
     or has_table_privilege('authenticated', 'public.chiroot_admins', 'insert')
     or has_table_privilege('authenticated', 'public.chiroot_admins', 'update')
     or has_table_privilege('authenticated', 'public.chiroot_admins', 'delete')
     or has_table_privilege('authenticated', 'public.chiroot_admins', 'truncate')
     or has_table_privilege('authenticated', 'public.chiroot_admins', 'references')
     or has_table_privilege('authenticated', 'public.chiroot_admins', 'trigger')
     or has_table_privilege('service_role', 'public.chiroot_admins', 'insert')
     or has_table_privilege('service_role', 'public.chiroot_admins', 'update')
     or has_table_privilege('service_role', 'public.chiroot_admins', 'delete')
     or has_table_privilege('service_role', 'public.chiroot_admins', 'truncate')
     or has_table_privilege('service_role', 'public.chiroot_admins', 'references')
     or has_table_privilege('service_role', 'public.chiroot_admins', 'trigger') then
    raise exception 'API role retains a write/DDL privilege on chiroot_admins';
  end if;
  if has_function_privilege('anon', 'public.is_chiroot_admin()', 'execute') = false
     or has_function_privilege('authenticated', 'public.is_chiroot_admin()', 'execute') = false then
    raise exception 'RLS callers lost is_chiroot_admin() EXECUTE';
  end if;
  if has_function_privilege('service_role', 'public.is_chiroot_admin()', 'execute') then
    raise exception 'service_role retains an unnecessary is_chiroot_admin() RPC grant';
  end if;
  if exists (
    select 1
      from pg_proc p
      cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where p.oid = 'public.is_chiroot_admin()'::regprocedure
       and a.grantee = 0 and a.privilege_type = 'EXECUTE'
  ) then
    raise exception 'PUBLIC retains EXECUTE on is_chiroot_admin()';
  end if;
  if not exists (
    select 1 from pg_proc p
     where p.oid = 'public.is_chiroot_admin()'::regprocedure
       and p.prosecdef
       and p.proconfig @> array['search_path=pg_catalog, public, auth']
  ) then
    raise exception 'is_chiroot_admin() SECURITY DEFINER search_path is not pinned';
  end if;
end $$;

set role anon;
select set_config('request.jwt.claims', '{}', false);
do $$
begin
  begin
    perform count(*) from public.chiroot_admins;
    raise exception 'anon queried the admin allow-list despite revoked table grants';
  exception when insufficient_privilege then null;
  end;
  if public.is_chiroot_admin() then raise exception 'anonymous request was classified as an admin'; end if;
  begin
    perform count(*) from public.profiles;
    raise exception 'anon queried profiles despite revoked table grants';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
