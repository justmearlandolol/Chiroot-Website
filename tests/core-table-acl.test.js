const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = path => fs.readFileSync(path, 'utf8');

test('core table ACL migration keeps browser CRUD and removes non-RLS DDL powers', () => {
  const migration = read('supabase/migrations/20261209062000_core_table_client_acl.sql');
  const fixture = read('tests/sql/migration_fixture.sql');
  const sqlTest = read('tests/sql/core_table_acl.sql');
  const workflow = read('.github/workflows/ci.yml');
  const app = read('js/app.js');

  assert.match(migration, /revoke all privileges on table public\.songs\s+from public, anon, authenticated/i);
  assert.match(migration, /grant select on table public\.songs to anon/i);
  assert.match(migration, /grant select, insert, update, delete on table public\.songs to authenticated/i);
  assert.match(migration, /revoke all privileges on table public\.user_settings\s+from public, anon, authenticated/i);
  assert.match(migration, /grant select, insert, update on table public\.user_settings to authenticated/i);
  const executableSql = migration.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(executableSql, /service_role/i, 'trusted service-role table grants are left unchanged pending a separate caller inventory');
  assert.doesNotMatch(executableSql, /alter default privileges/i, 'schema-wide ACL defaults are outside this targeted change');

  assert.match(fixture, /grant all privileges on public\.songs to anon, authenticated, service_role/i);
  assert.match(fixture, /grant all privileges on table public\.user_settings to anon, authenticated, service_role/i);
  assert.match(sqlTest, /anon truncated songs despite revoked DDL grants/i);
  assert.match(sqlTest, /authenticated truncated songs despite revoked DDL grants/i);
  assert.match(sqlTest, /account-scoped user_settings/i);
  assert.match(workflow, /tests\/sql\/core_table_acl\.sql/);

  const settingsCalls = app.match(/caApiCall\(SETTINGS_TABLE[^\n]+/g) || [];
  assert.ok(settingsCalls.some(call => /'GET'/.test(call)), 'settings load uses SELECT');
  assert.ok(settingsCalls.some(call => /'PATCH'/.test(call)), 'settings save updates the existing row');
  assert.ok(settingsCalls.some(call => /'POST'/.test(call)), 'settings save creates the first row');
  assert.ok(settingsCalls.every(call => !/'DELETE'/.test(call)), 'browser has no settings delete caller');
});
