-- Old permissive policies OR together and allowed admin email alone to write
-- patch notes or read drafts. Keep published notes public, require AAL2 for
-- every admin operation. Service role retains its existing RLS bypass.
drop policy if exists "Admins delete patch notes" on public.chiroot_patch_notes;
drop policy if exists "Admins can manage patch notes" on public.chiroot_patch_notes;
drop policy if exists "Admins update patch notes" on public.chiroot_patch_notes;
drop policy if exists "Admins insert patch notes" on public.chiroot_patch_notes;
drop policy if exists "Public read published patch notes" on public.chiroot_patch_notes;
drop policy if exists "Anyone can view published patch notes" on public.chiroot_patch_notes;
create policy "Public read published patch notes" on public.chiroot_patch_notes for select to anon, authenticated using (is_published = true);
create policy "Verified admin manages patch notes" on public.chiroot_patch_notes for all to authenticated using (public.is_chiroot_admin()) with check (public.is_chiroot_admin());
revoke all on public.chiroot_patch_notes from public, anon, authenticated;
grant select on public.chiroot_patch_notes to anon;
grant select, insert, update, delete on public.chiroot_patch_notes to authenticated;
