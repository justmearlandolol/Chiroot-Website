const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = path => fs.readFileSync(path, 'utf8');
const migrationPath = 'supabase/migrations/20261209050000_playlist_rpc_execute_least_privilege.sql';

test('playlist RPC ACL migration removes Supabase default grants and restores least-privilege callers', () => {
  const sql = read(migrationPath).toLowerCase().replace(/\s+/g, ' ');
  const fixture = read('tests/sql/migration_fixture.sql').toLowerCase();
  const grantsTest = read('tests/sql/playlist_rpc_grants.sql');
  const workflow = read('.github/workflows/ci.yml');

  const expected = [
    ['playlist_set_creator()', []],
    ['playlist_member_seed()', []],
    ['playlist_sync_creator()', []],
    ['playlist_backfill_creator(uuid)', []],
    ['playlist_member_role(uuid, uuid)', ['anon', 'authenticated']],
    ['playlist_generate_invitation(uuid)', ['authenticated']],
    ['playlist_revoke_invitation(uuid)', ['authenticated']],
    ['playlist_invitation_info(text)', ['authenticated']],
    ['playlist_join_via_invitation(text)', ['authenticated']],
    ['playlist_expire_stale_invitations()', []],
    ['playlist_detail_info(uuid)', ['anon', 'authenticated']],
    ['playlist_contributors(uuid)', ['anon', 'authenticated']],
    ['playlist_set_cover(uuid, text)', ['authenticated']],
    ['playlist_update_item(uuid, bigint)', ['authenticated']],
    ['playlist_my_playlists()', ['authenticated']],
    ['playlist_member_check(uuid, uuid)', ['anon', 'authenticated']],
    ['playlist_add_song(uuid, uuid)', ['authenticated']],
  ];

  for (const [signature, roles] of expected) {
    const qualified = `public.${signature}`;
    assert.ok(
      sql.includes(`revoke all on function ${qualified} from public, anon, authenticated, service_role;`),
      `${qualified} revokes PUBLIC and every Supabase API role before any grant`,
    );
    if (roles.length) {
      assert.ok(
        sql.includes(`grant execute on function ${qualified} to ${roles.join(', ')};`),
        `${qualified} is granted only to ${roles.join(', ')}`,
      );
    }
  }

  assert.match(fixture, /alter default privileges in schema public grant execute on functions to anon, authenticated, service_role/i);
  assert.match(grantsTest, /playlist function inventory changed/i);
  assert.match(grantsTest, /has_function_privilege\('anon'/i);
  assert.match(grantsTest, /has_function_privilege\('authenticated'/i);
  assert.match(grantsTest, /has_function_privilege\('service_role'/i);
  assert.match(grantsTest, /aclexplode/i);
  assert.match(workflow, /tests\/sql\/playlist_rpc_grants\.sql/);
});
