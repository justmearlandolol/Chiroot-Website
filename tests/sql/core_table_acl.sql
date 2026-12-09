-- Targeted least-privilege checks for songs and user_settings.
-- Runs only in the disposable CI database after all migrations.
do $$
begin
  if not has_table_privilege('anon', 'public.songs', 'select') then
    raise exception 'anon lost public song catalog SELECT';
  end if;
  if has_table_privilege('anon', 'public.songs', 'insert')
     or has_table_privilege('anon', 'public.songs', 'update')
     or has_table_privilege('anon', 'public.songs', 'delete')
     or has_table_privilege('anon', 'public.songs', 'truncate')
     or has_table_privilege('anon', 'public.songs', 'references')
     or has_table_privilege('anon', 'public.songs', 'trigger') then
    raise exception 'anon retains unnecessary write/DDL privileges on songs';
  end if;

  if not has_table_privilege('authenticated', 'public.songs', 'select')
     or not has_table_privilege('authenticated', 'public.songs', 'insert')
     or not has_table_privilege('authenticated', 'public.songs', 'update')
     or not has_table_privilege('authenticated', 'public.songs', 'delete') then
    raise exception 'authenticated songs CRUD privilege is missing';
  end if;
  if has_table_privilege('authenticated', 'public.songs', 'truncate')
     or has_table_privilege('authenticated', 'public.songs', 'references')
     or has_table_privilege('authenticated', 'public.songs', 'trigger') then
    raise exception 'authenticated retains unnecessary DDL privileges on songs';
  end if;

  if has_table_privilege('anon', 'public.user_settings', 'select')
     or has_table_privilege('anon', 'public.user_settings', 'insert')
     or has_table_privilege('anon', 'public.user_settings', 'update')
     or has_table_privilege('anon', 'public.user_settings', 'delete')
     or has_table_privilege('anon', 'public.user_settings', 'truncate')
     or has_table_privilege('anon', 'public.user_settings', 'references')
     or has_table_privilege('anon', 'public.user_settings', 'trigger') then
    raise exception 'anon retains privileges on account-scoped user_settings';
  end if;
  if not has_table_privilege('authenticated', 'public.user_settings', 'select')
     or not has_table_privilege('authenticated', 'public.user_settings', 'insert')
     or not has_table_privilege('authenticated', 'public.user_settings', 'update') then
    raise exception 'authenticated user_settings SELECT/INSERT/UPDATE is missing';
  end if;
  if has_table_privilege('authenticated', 'public.user_settings', 'delete')
     or has_table_privilege('authenticated', 'public.user_settings', 'truncate')
     or has_table_privilege('authenticated', 'public.user_settings', 'references')
     or has_table_privilege('authenticated', 'public.user_settings', 'trigger') then
    raise exception 'authenticated retains unnecessary DELETE/DDL privileges on user_settings';
  end if;
end $$;

set role anon;
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '{}', false);
do $$
declare visible_count integer;
begin
  select count(*) into visible_count from public.songs;
  if visible_count <> 2 or exists (select 1 from public.songs where visibility <> 'public') then
    raise exception 'anon catalog SELECT did not return exactly the public songs';
  end if;
  begin
    perform count(*) from public.user_settings;
    raise exception 'anon queried user_settings despite revoked table grants';
  exception when insufficient_privilege then null;
  end;
  begin
    execute 'truncate table public.songs';
    raise exception 'anon truncated songs despite revoked DDL grants';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"user1@chiroot.test","aal":"aal1"}', false);
do $$
declare changed_count integer;
begin
  insert into public.user_settings (user_id) values (auth.uid());
  update public.user_settings set theme = 'light', display_mode = 'cover' where user_id = auth.uid();
  get diagnostics changed_count = row_count;
  if changed_count <> 1 then raise exception 'owner could not update account settings'; end if;
  if (select count(*) from public.user_settings) <> 1 then raise exception 'settings are not visible to owner'; end if;

  begin
    insert into public.user_settings (user_id)
      values ('10000000-0000-0000-0000-000000000002');
    raise exception 'user inserted another account''s settings';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.user_settings where user_id = auth.uid();
    raise exception 'authenticated unexpectedly has user_settings DELETE';
  exception when insufficient_privilege then null;
  end;
  begin
    execute 'truncate table public.songs';
    raise exception 'authenticated truncated songs despite revoked DDL grants';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
