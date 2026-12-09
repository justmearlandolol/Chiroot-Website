const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/auth-storage.js', 'utf8');
const sessionFor = (id, token) => ({
  access_token: token || ('access-' + id),
  refresh_token: 'refresh-' + id,
  expires_at: Date.now() + 60 * 60 * 1000,
  user: { id, email: id + '@example.test' }
});

function setup(initial) {
  const values = new Map(Object.entries(initial || {}));
  const localStorage = {
    getItem(key) { return values.has(String(key)) ? values.get(String(key)) : null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); },
    key(index) { return Array.from(values.keys())[index] || null; },
    get length() { return values.size; }
  };
  const sessionValues = new Map();
  const sessionStorage = {
    getItem(key) { return sessionValues.has(String(key)) ? sessionValues.get(String(key)) : null; },
    setItem(key, value) { sessionValues.set(String(key), String(value)); },
    removeItem(key) { sessionValues.delete(String(key)); }
  };
  const window = { localStorage, sessionStorage, navigator: {}, crypto: null };
  const context = { window, setTimeout, clearTimeout, Promise, Date, Math, Object, JSON, String, Number, Array, Uint8Array };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'js/auth-storage.js' });
  return { storage: window.ChirootAuthStorage, values, sessionValues };
}

const scopedKey = id => 'chiroot_auth_account_v1:' + encodeURIComponent(id);

test('Admin Studio does not collide with player auth or legacy PKCE storage keys', () => {
  const panel = fs.readFileSync('panel-gramo-7xk4q.html', 'utf8');
  assert.match(panel, /const AUTH_KEY = 'chiroot_admin_auth_v1'/);
  assert.match(panel, /const PKCE_KEY = 'chiroot_admin_pkce_v1'/);
  assert.doesNotMatch(panel, /const AUTH_KEY = 'chiroot_auth_v1'/);
  assert.doesNotMatch(panel, /const PKCE_KEY = 'chiroot_pkce_v1'/);
});

test('sessions are stored by user and reads honor the selected account', () => {
  const { storage, values } = setup();
  const a = sessionFor('user-a');
  const b = sessionFor('user-b');
  assert.equal(storage.writeSession(a, { userId: 'user-a', activate: true }), true);
  assert.equal(storage.writeSession(b, { userId: 'user-b', activate: true }), true);
  assert.equal(values.has('chiroot_auth_v1'), false, 'no new global session key is written');
  assert.equal(JSON.parse(values.get(scopedKey('user-a'))).refresh_token, a.refresh_token);
  assert.equal(JSON.parse(values.get(scopedKey('user-b'))).refresh_token, b.refresh_token);
  assert.equal(storage.activeUserId(), 'user-b');
  assert.equal(storage.readSession().user.id, 'user-b');
  assert.equal(storage.readSession('user-a').user.id, 'user-a');
});

test('legacy session is migrated once to its own key and the shared key is removed', () => {
  const legacy = sessionFor('legacy-user');
  const { storage, values } = setup({ chiroot_auth_v1: JSON.stringify(legacy) });
  const read = storage.readSession();
  assert.equal(read.user.id, 'legacy-user');
  assert.equal(storage.activeUserId(), 'legacy-user');
  assert.equal(JSON.parse(values.get(scopedKey('legacy-user'))).refresh_token, legacy.refresh_token);
  assert.equal(values.has('chiroot_auth_v1'), false);
});

test('writing a new login preserves another legacy user before replacing the shared session', () => {
  const legacy = sessionFor('old-user');
  const { storage, values } = setup({ chiroot_auth_v1: JSON.stringify(legacy) });
  const next = sessionFor('new-user');
  assert.equal(storage.writeSession(next, { userId: 'new-user', activate: true }), true);
  assert.equal(values.has('chiroot_auth_v1'), false);
  assert.equal(JSON.parse(values.get(scopedKey('old-user'))).refresh_token, legacy.refresh_token);
  assert.equal(JSON.parse(values.get(scopedKey('new-user'))).refresh_token, next.refresh_token);
  assert.equal(storage.activeUserId(), 'new-user');
});

test('a stale active-account pointer never adopts a different legacy account', () => {
  const other = sessionFor('other-user');
  const { storage, values } = setup({
    chiroot_active_account_v1: 'selected-user',
    chiroot_auth_v1: JSON.stringify(other)
  });
  assert.equal(storage.readSession(), null);
  assert.equal(storage.activeUserId(), 'selected-user');
  assert.equal(values.has('chiroot_auth_v1'), true, 'mismatched legacy session is left for explicit recovery');
  assert.equal(values.has(scopedKey('other-user')), false);
});

test('per-account refresh locks serialize work across callers when Web Locks are unavailable', async () => {
  const { storage } = setup();
  let active = 0;
  let maximum = 0;
  const work = async () => {
    active++;
    maximum = Math.max(maximum, active);
    await new Promise(resolve => setTimeout(resolve, 45));
    active--;
  };
  await Promise.all([
    storage.withAccountRefreshLock('same-user', work),
    storage.withAccountRefreshLock('same-user', work)
  ]);
  assert.equal(maximum, 1, 'one account refresh runs at a time');
});
