const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = path => fs.readFileSync(path, 'utf8');

const privacyMigration = 'supabase/migrations/20261209024157_profiles_select_own_only.sql';

test('profile migration removes the authenticated-wide read path and least-privilege client grants', () => {
  const sql = read(privacyMigration);
  const fixture = read('tests/sql/migration_fixture.sql');
  const rlsTest = read('tests/sql/profiles_rls.sql');
  const workflow = read('.github/workflows/ci.yml');
  assert.match(sql, /drop policy if exists profiles_select_authenticated on public\.profiles/i);
  assert.match(sql, /revoke all privileges on table public\.profiles from anon/i);
  assert.match(sql, /revoke all privileges on table public\.profiles from authenticated/i);
  assert.match(sql, /grant select, insert, update on table public\.profiles to authenticated/i);
  assert.doesNotMatch(sql, /create\s+policy\s+profiles_select_authenticated/i);
  assert.doesNotMatch(sql, /drop\s+policy[^;]*chiroot_admin_read_profiles/i);
  assert.match(fixture, /create policy profiles_select_authenticated on public\.profiles[\s\S]*?using \(true\)/i);
  assert.match(fixture, /create extension if not exists pgcrypto with schema extensions/i);
  assert.match(fixture, /create policy chiroot_admin_read_profiles on public\.profiles[\s\S]*?is_chiroot_admin\(\)/i);
  assert.match(rlsTest, /AAL2 admin cannot read the full profiles set/i);
  assert.match(workflow, /tests\/sql\/profiles_rls\.sql/);
  assert.match(workflow, /tests\/sql\/collaborative_playlists_rls\.sql/);
});

test('admin allow-list hides anonymous rows and removes direct write and unnecessary grants', () => {
  const migration = read('supabase/migrations/20261209061000_chiroot_admins_client_acl.sql');
  const fixture = read('tests/sql/migration_fixture.sql');
  const rlsTest = read('tests/sql/profiles_rls.sql');
  assert.match(migration, /revoke all on table public\.chiroot_admins\s+from public, anon, authenticated, service_role/i);
  assert.match(migration, /grant select on table public\.chiroot_admins\s+to authenticated/i);
  assert.match(migration, /alter function public\.is_chiroot_admin\(\)\s+set search_path = pg_catalog, public, auth/i);
  assert.match(migration, /revoke all on function public\.is_chiroot_admin\(\)\s+from public, anon, authenticated, service_role/i);
  assert.match(migration, /grant execute on function public\.is_chiroot_admin\(\)\s+to anon, authenticated/i);
  assert.match(fixture, /grant all privileges on table public\.chiroot_admins to anon, authenticated, service_role/i);
  assert.match(fixture, /grant execute on function public\.is_chiroot_admin\(\) to anon, authenticated, service_role/i);
  assert.match(rlsTest, /anon retains direct chiroot_admins SELECT privilege/i);
  assert.match(rlsTest, /service_role retains unnecessary direct allow-list access/i);
  assert.match(rlsTest, /PUBLIC retains EXECUTE on is_chiroot_admin\(\)/i);
});

test('inactive invitation tokens reveal status without playlist or profile labels', () => {
  const migration = read('supabase/migrations/20261209040000_playlist_invitation_info_hide_inactive.sql');
  const guard = migration.indexOf("if v_status <> 'active' then");
  const profileRead = migration.indexOf('from public.profiles');
  assert.ok(guard >= 0 && profileRead > guard, 'inactive statuses return before profile reads');
  assert.match(migration, /'status', v_status/i);
  assert.doesNotMatch(migration, /'user_id', m\.user_id/i, 'invitation preview should not disclose member UUIDs');
  assert.match(migration, /revoke all on function public\.playlist_invitation_info\(text\) from public, anon, authenticated, service_role/i);
  assert.match(migration, /grant execute on function public\.playlist_invitation_info\(text\) to authenticated/i);
});

test('client-callable playlist membership checks are scoped to the JWT user', () => {
  const migration = read('supabase/migrations/20261209043000_playlist_member_check_own_only.sql');
  assert.match(migration, /p_user_id\s*=\s*auth\.uid\(\)/i);
  assert.match(migration, /m\.user_id\s*=\s*auth\.uid\(\)/i);
  assert.match(migration, /revoke all on function public\.playlist_member_check\(uuid, uuid\) from public, anon, authenticated, service_role/i);
  assert.match(migration, /grant execute on function public\.playlist_member_check\(uuid, uuid\) to anon, authenticated/i);
});

test('client profile reads remain owner-filtered while collaborative playlist RPCs expose limited labels', () => {
  const main = read('Main.html');
  const accountSwitcher = read('js/account-switcher.js');
  const join = read('js/join.js');
  const adminPanel = read('panel-gramo-7xk4q.html');
  const archiveMain = read('archive/Main.html');
  const playlists = read('supabase/migrations/20261201010000_chiroot_collaborative_playlists.sql');
  const legacyPlaylist = read('supabase/migrations/20261128042752_chiroot_playlists.sql');

  const profileQuery = main.slice(main.indexOf('async function caFetchProfile()'), main.indexOf('async function caCreateProfile('));
  assert.match(profileQuery, /profiles\?select=id,display_name,email,pfp,banner_color,description,created_at/);
  assert.match(profileQuery, /filter = '&id=eq\.' \+ encodeURIComponent\(uid\)/);
  assert.match(profileQuery, /caApiCall\(url \+ ',banner_path' \+ filter, 'GET'\)/);
  assert.match(profileQuery, /caApiCall\(url \+ filter, 'GET'\)/, 'older schemas are still owner-filtered');
  assert.match(accountSwitcher, /profiles\?select=id,display_name,email,pfp,banner_color,description,created_at&id=eq\./);
  assert.match(join, /profiles\?select=display_name,pfp&id=eq\./);
  assert.match(adminPanel, /profiles\?select=id,display_name,pfp&id=eq\./);
  assert.match(adminPanel, /profiles\?select=id,display_name,email,pfp,created_at&order=created_at\.desc/);
  assert.match(archiveMain, /profiles\?select=id,display_name,email,pfp,banner_color,description,created_at&id=eq\./);
  assert.doesNotMatch(main + accountSwitcher + join + adminPanel + archiveMain, /profiles\?select=\*/);

  for (const name of ['playlist_detail_info', 'playlist_contributors', 'playlist_invitation_info']) {
    const start = playlists.indexOf('create or replace function public.' + name + '(');
    const end = playlists.indexOf('revoke all on function public.' + name, start);
    assert.ok(start >= 0 && end > start, name + ' definition and grants are present');
    const definition = playlists.slice(start, end);
    assert.match(definition, /security definer/i, name + ' can read profiles without broad table SELECT');
    assert.match(definition, /public\.profiles/i, name + ' still projects profile labels');
    assert.doesNotMatch(definition, /pr\.email|profiles\.email/i, name + ' must not expose profile email');
  }
  assert.match(playlists, /grant execute on function public\.playlist_detail_info\(uuid\) to authenticated, anon/i);
  assert.match(playlists, /grant execute on function public\.playlist_contributors\(uuid\) to authenticated, anon/i);
  assert.match(playlists, /grant execute on function public\.playlist_invitation_info\(text\) to authenticated/i);
  assert.match(legacyPlaylist, /language plpgsql security definer set search_path[^;]*public\.profiles/i);
});
