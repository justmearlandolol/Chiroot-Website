const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const main = fs.readFileSync('Main.html', 'utf8');
const css = fs.readFileSync('css/style.css', 'utf8');
const switcher = fs.readFileSync('js/account-switcher.js', 'utf8');

function cut(source, from, to) {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start);
  return source.slice(start, end);
}

test('onboarding is accessible above the login gate and the register gate offers no looping login buttons', () => {
  assert.match(css, /\.auth-overlay\s*\{[^}]*z-index:\s*300/s);
  assert.match(css, /#onboard-modal\s*\{\s*z-index:\s*301/);
  assert.match(main, /id="onboard-modal"[^>]*role="dialog"[^>]*aria-modal="true"/);
  const gate = cut(main, 'function caGateShow(mode)', 'function caGateHide()');
  assert.match(gate, /mode === 'register'[\s\S]*?return;/);
});

function setupValidation(profileResponse, authResponse) {
  let calls = [];
  const session = { user: { id: 'u1', email: 'u@example.test' }, access_token: 'access', refresh_token: 'refresh', expires_at: Date.now() + 3600000 };
  const ctx = {
    caValidateSessionShape: s => s,
    caBase: () => 'https://test.invalid',
    caSanitizeProfile: row => row,
    caErrorFrom: (data, fallback) => fallback,
    caFetchAsAccount: async (id, current, url) => {
      calls.push(url);
      const isAuth = url.endsWith('/auth/v1/user');
      const answer = isAuth ? authResponse : profileResponse;
      return { session: current, response: { ok: answer.ok !== false, status: answer.status || 200,
        text: async () => JSON.stringify(answer.body), json: async () => answer.body } };
    }
  };
  vm.createContext(ctx);
  vm.runInContext(cut(switcher, 'async function caValidateRememberedAccount(', 'function caIsInvalidSessionError('), ctx);
  return { ctx, session, calls };
}

test('incomplete signup can resume only after Auth confirms the selected identity', async () => {
  const t = setupValidation({ body: [] }, { body: { id: 'u1' } });
  const result = await t.ctx.caValidateRememberedAccount('u1', t.session);
  assert.equal(result.profile, null);
  assert.equal(result.session.user.id, 'u1');
  assert.equal(t.calls.length, 2);
  assert.match(t.calls[1], /auth\/v1\/user$/);
  const wrong = setupValidation({ body: [] }, { body: { id: 'other' } });
  await assert.rejects(wrong.ctx.caValidateRememberedAccount('u1', wrong.session), /Identitas akun tidak cocok/);
  const expired = setupValidation({ body: [] }, { ok: false, status: 401, body: {} });
  await assert.rejects(expired.ctx.caValidateRememberedAccount('u1', expired.session), /HTTP 401/);
});

test('existing profiles do not need the incomplete-signup path', async () => {
  const t = setupValidation({ body: [{ id: 'u1', display_name: 'A' }] }, null);
  const result = await t.ctx.caValidateRememberedAccount('u1', t.session);
  assert.equal(result.profile.display_name, 'A');
  assert.equal(t.calls.length, 1);
});

test('picker no longer erases validation errors while restoring controls', () => {
  const render = cut(switcher, 'function caRenderAccountList()', 'function caOpenAccountSwitcher(');
  assert.doesNotMatch(render.slice(render.indexOf('const continueButton')), /caSetAccountHint\(''\)/);
  const busy = cut(switcher, 'function caSetSwitcherBusy(', 'function caStopPlaybackForSwitch(');
  assert.match(busy, /button\.disabled = false/);
});

test('callback popup detection cannot be triggered by a stale global timestamp', () => {
  const initial = cut(main, "const CHIROOT_AUTH_KEY =", "let caAdminRole =");
  assert.match(initial, /window\.opener/);
  assert.doesNotMatch(initial, /chiroot_oauth_popup_ts/);
});

test('choosing an unfinished account activates it for the next boot', async () => {
  const session = { user: { id: 'u1', email: 'u@example.test' }, access_token: 'a' };
  const actions = [];
  const ctx = {
    caSwitchBusy: false, caSelectedAccountId: 'u1',
    caAccountRow: () => ({ user_id: 'u1', email: 'u@example.test' }),
    caActiveUserId: () => '', ChirootAuth: { session: null },
    caLoadSession: () => session,
    caSetSwitcherBusy: x => actions.push('busy:' + x),
    caValidateRememberedAccount: async () => ({ session, profile: null }),
    caSaveSession: () => true, caAccountPutMetadata: data => actions.push('metadata:' + data.user_id),
    caRememberSelectedAccount: id => actions.push('remember:' + id),
    ChirootAuthStorage: { setActiveUserId: id => actions.push('active:' + id) },
    caAuthContextVersion: 0,
    caStopPlaybackForSwitch() {},
    caSetPendingAccountBoot: id => { actions.push('pending:' + id); return true; },
    window: { location: { reload: () => actions.push('reload') } }
  };
  ctx.window.ChirootAuthStorage = ctx.ChirootAuthStorage;
  vm.createContext(ctx);
  vm.runInContext(cut(switcher, 'async function caAccountActivate(', 'async function caRemoveRememberedAccount('), ctx);
  await ctx.caAccountActivate('u1');
  assert.deepEqual(actions, ['busy:true', 'metadata:u1', 'remember:u1', 'active:u1', 'pending:u1', 'reload', 'busy:false']);
});

test('new device without a session or remembered accounts goes to welcome, not the account picker', async () => {
  const ctx = {
    window: {}, ChirootAuth: { session: null, profile: null },
    ChirootAuthStorage: { activeUserId: () => '', setActiveUserId() {} },
    CHIROOT_LAST_ACCOUNT_KEY: 'last', caBootRunId: 0,
    caStartBootWatchdog() {}, caGateShow() {}, caRenderTopbar() {}, caRenderGreeting() {},
    caHandleAuthCallback: async () => false,
    caConsumePendingAccountBoot: () => ({ forcePicker: false, userId: '' }),
    caRememberChoice: () => true, caStorageGet: () => '', caLegacyAuthIdAtLoad: '',
    caLoadSession: () => null, caAccountRows: () => [],
    caShowAccountPicker: () => { ctx.destination = 'picker'; },
    caShowLoginFallback: () => { ctx.destination = 'welcome'; }
  };
  vm.createContext(ctx);
  vm.runInContext(cut(main, 'async function caBoot() {', "document.addEventListener('DOMContentLoaded', function () {\n  const obInput"), ctx);
  await ctx.caBoot();
  assert.equal(ctx.destination, 'welcome');
});

test('a valid callback with no profile opens onboarding without settling as authenticated', async () => {
  const calls = [];
  const ctx = {
    caBootRunId: 1, ChirootAuth: { session: { user: { id: 'u1' } }, profile: null },
    caGateShow: mode => calls.push('gate:' + mode), caFetchProfile: async () => null,
    caOpenOnboarding: () => calls.push('onboarding'), caSettled: () => calls.push('settled')
  };
  vm.createContext(ctx);
  vm.runInContext(cut(main, 'async function caBootProfileStep(', 'async function caBoot()'), ctx);
  await ctx.caBootProfileStep(true, 1);
  assert.deepEqual(calls, ['gate:checking', 'onboarding', 'gate:register']);
});
