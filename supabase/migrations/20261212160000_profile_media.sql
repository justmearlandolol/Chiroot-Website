-- Keep profiles' existing owner/write and owner/admin read policies. Store the
-- relative path, never a user-supplied URL. All existing rows default to NULL.
alter table public.profiles add column banner_path text
  constraint profiles_own_banner check (
    banner_path is null or
    banner_path ~ ('^' || id::text || '/profile/banner-[0-9a-f]{32}[.](gif|png)$')
  );

-- The existing public crate bucket also holds music and covers. Keep its size
-- limit, visibility, and permissive policies. RESTRICTIVE policies only narrow
-- those grants; they cannot confer access to a bucket or another user's folder.
-- Supabase supplies contentLength for binary upload checks and size for stored
-- object metadata. Require a known positive length and a matching MIME type.
create policy chiroot_profile_media_insert on storage.objects
  as restrictive for insert with check (
    case
      when bucket_id <> 'chiroot-crate' then true
      when split_part(name, '/', 2) <> 'profile' then
        lower(coalesce(metadata->>'mimetype', '')) <> 'image/gif'
      when split_part(name, '/', 1) = (select auth.uid())::text
        and coalesce(metadata->>'size', metadata->>'contentLength') ~ '^[1-9][0-9]{0,8}$'
      then coalesce(metadata->>'size', metadata->>'contentLength')::integer <=
        case
          -- Accept the prior timestamp-random JPEG names during deployment.
          when metadata->>'mimetype' = 'image/jpeg'
            and name ~ '^[^/]+/profile/avatar-([0-9a-f]{32}|[a-z0-9]+-[a-z0-9]+)[.]jpg$' then 512000
          when metadata->>'mimetype' = 'image/png'
            and name ~ '^[^/]+/profile/avatar-[0-9a-f]{32}[.]png$' then 512000
          when metadata->>'mimetype' = 'image/png'
            and name ~ '^[^/]+/profile/banner-[0-9a-f]{32}[.]png$' then 1048576
          when metadata->>'mimetype' = 'image/gif'
            and name ~ '^[^/]+/profile/banner-[0-9a-f]{32}[.]gif$' then 1572864
          else 0
        end
      else false
    end
  );

-- Profile keys are immutable (long-lived public URLs). Replace via a fresh
-- INSERT, profile PATCH and owner DELETE, never PUT, upsert or move-in-place.
create policy chiroot_profile_media_immutable on storage.objects
  as restrictive for update
  using (bucket_id <> 'chiroot-crate' or split_part(name, '/', 2) <> 'profile')
  with check (
    bucket_id <> 'chiroot-crate' or (
      split_part(name, '/', 2) <> 'profile' and
      lower(coalesce(metadata->>'mimetype', '')) <> 'image/gif'
    )
  );

update storage.buckets
set allowed_mime_types = array_append(allowed_mime_types, 'image/gif')
where id = 'chiroot-crate' and allowed_mime_types is not null
  and not ('image/gif' = any(allowed_mime_types));
