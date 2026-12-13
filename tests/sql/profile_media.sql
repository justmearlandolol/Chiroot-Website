-- Disposable storage fixture, not the production Storage API.
begin;
do $$
begin
  if not exists (select 1 from storage.buckets where id = 'chiroot-crate'
    and file_size_limit = 26214400 and allowed_mime_types = array['audio/mpeg','image/jpeg','image/png','image/gif'])
    or exists (select 1 from storage.buckets where id <> 'chiroot-crate' and 'image/gif' = any(allowed_mime_types))
    then raise exception 'unexpected bucket changes'; end if;
  if exists (select 1 from public.profiles where banner_path is not null)
    then raise exception 'existing profiles must default to no banner'; end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);
do $$
declare
  owner text := auth.uid()::text;
  other text := '10000000-0000-0000-0000-000000000002';
  rev text := repeat('a', 32);
  avatar text := '/profile/avatar-' || rev || '.jpg';
  banner text := '/profile/banner-' || rev;
  bad record;
begin
  insert into storage.objects values
    ('chiroot-crate', owner || avatar, '{"mimetype":"image/jpeg","size":512000}'),
    ('chiroot-crate', owner || '/profile/avatar-' || rev || '.png', '{"mimetype":"image/png","size":512000}'),
    ('chiroot-crate', owner || banner || '.gif', '{"mimetype":"image/gif","contentLength":1572864}'),
    ('chiroot-crate', owner || banner || '.png', '{"mimetype":"image/png","size":1048576}'),
    ('chiroot-crate', owner || '/profile/avatar-mx16f6e7-wyr99i.jpg', '{"mimetype":"image/jpeg","size":12345}'),
    ('chiroot-crate', owner || '/song.mp3', '{"mimetype":"audio/mpeg","size":10000000}'),
    ('chiroot-crate', owner || '/playlist-cover/test.png', '{"mimetype":"image/png","size":2000000}');
  update storage.objects set metadata = '{"mimetype":"audio/mpeg","size":5000000}' where name = owner || '/song.mp3';
  if not found then raise exception 'crate audio updates broken'; end if;
  update public.profiles set banner_path = owner || banner || '.gif' where id = auth.uid();
  if not found then raise exception 'owner cannot set banner'; end if;
  update public.profiles set banner_path = owner || banner || '.png' where id = auth.uid();
  update public.profiles set banner_path = null where id = auth.uid();
  begin
    update public.profiles set banner_path = other || banner || '.png' where id = auth.uid();
    raise exception 'foreign banner reference accepted';
  exception when check_violation then null; end;
  begin
    update public.profiles set banner_path = owner || '/profile/../song.mp3' where id = auth.uid();
    raise exception 'unsafe banner path accepted';
  exception when check_violation then null; end;

  update storage.objects set metadata = '{}' where name = owner || avatar;
  if found then raise exception 'profile object overwritten'; end if;
  begin
    update storage.objects set name = owner || '/profile/avatar-moved.jpg' where name = owner || '/song.mp3';
    raise exception 'move into profile namespace allowed';
  exception when insufficient_privilege then null; end;

  for bad in select * from (values
    (other || banner || '.gif', 'image/gif', 50),
    (owner || '/profile/avatar-bad.jpg', 'image/jpeg', 50),
    (owner || '/profile/avatar-old-key.jpg', 'image/jpeg', 512001),
    (owner || '/profile/avatar-' || repeat('b',32) || '.png', 'image/png', 512001),
    (owner || '/profile/banner-' || repeat('b',32) || '.png', 'image/png', 1048577),
    (owner || '/profile/banner-' || repeat('b',32) || '.gif', 'image/gif', 1572865),
    (owner || '/profile/banner-' || repeat('b',32) || '.gif', 'image/png', 50),
    (owner || '/profile/banner-' || repeat('b',32) || '.gif', 'image/gif', null),
    (owner || '/profile/banner-' || repeat('b',32) || '.png', 'image/png', 0),
    (owner || '/elsewhere.gif', 'image/gif', 50)
  ) as rows(path, mime, bytes) loop
    begin
      insert into storage.objects values ('chiroot-crate', bad.path, jsonb_build_object('mimetype',bad.mime,'size',bad.bytes));
      raise exception 'invalid upload accepted: %', bad;
    exception when insufficient_privilege then null; end;
  end loop;

  perform set_config('request.jwt.claim.sub', other, true);
  delete from storage.objects where name = owner || avatar;
  if found then raise exception 'other account can delete avatar'; end if;
  perform set_config('request.jwt.claim.sub', owner, true);
  delete from storage.objects where name = owner || avatar;
  if not found then raise exception 'owner cannot remove avatar'; end if;
end $$;
rollback;
