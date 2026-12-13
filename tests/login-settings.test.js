const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Login page redesign (welcome.html + js/welcome.js), no-guest policy
// (js/app.js gate + Main.html boot) and the standalone Settings page
// (settings.html + js/settings.js) keep their original features.
function cut(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, 'missing start marker: ' + startMarker);
  let end = source.indexOf(endMarker);
  assert.ok(end !== -1, 'missing end marker: ' + endMarker);
  return source.slice(start, end);
}

/* ---------------- welcome.html: design per the reference picture ---------------- */
const welcomeHtml = () => fs.readFileSync('welcome.html', 'utf8');

test('login page follows the reference design: black, email + Lanjutkan, Google asset, Daftar, corner shapes', () => {
  const html = welcomeHtml();
  assert.match(html, /background:\s*#000/, 'black background');
  assert.match(html, /Selamat datang kembali/);
  assert.match(html, /id="wl-email"/, 'email field');
  assert.match(html, />Lanjutkan</, 'green continue button');
  assert.match(html, /atau/, 'divider');
  assert.match(html, /Lanjutkan dengan Google/);
  assert.match(html, /src="assets\/img\/google-g\.svg"/, 'Google logo is an external SVG asset');
  assert.match(html, /id="wl-signup"/);
  assert.match(html, /Tidak punya akun\? <button[^>]*>Daftar<\/button>/, 'Daftar entry for new users');
  assert.match(html, /class="deco"/, 'geometric corner decoration');
  assert.match(html, /src="favicon\.svg"/, 'Chiroot logo asset');
  assert.ok(!/wl-guest|Lanjut sebagai Guest|guest/i.test(html), 'no guest entry on the login page');
  // no emoji glyphs in the page markup
  assert.ok(!/\p{Extended_Pictographic}/u.test(html.replace(/<svg[\s\S]*?<\/svg>/g, '')), 'no emojis outside SVGs');
});

test('the Google G asset exists and is a valid standalone SVG', () => {
  const svg = fs.readFileSync('assets/img/google-g.svg', 'utf8');
  assert.match(svg, /<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  for (const c of ['#EA4335', '#4285F4', '#FBBC05', '#34A853']) assert.ok(svg.includes(c), 'brand color ' + c);
});

/* ---------------- js/welcome.js: login flow ---------------- */
function makeEl(extra) {
  const el = Object.assign({
    children: [], _listeners: {}, className: '', id: '', innerHTML: '', textContent: '',
    type: '', disabled: false, value: '', style: {},
    classList: { _set: new Set(), add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); }, contains(c) { return this._set.has(c); } },
    setAttribute() {}, appendChild(ch) { el.children.push(ch); return ch; },
    addEventListener(n, f) { (el._listeners[n] = el._listeners[n] || []).push(f); }
  }, extra || {});
  return el;
}

function makeAuthStorageMock(store) {
  let txIndex = 0;
  const transactions = Object.create(null);
  const keyFor = id => 'chiroot_auth_account_v1:' + encodeURIComponent(String(id));
  const parse = value => { try { return value ? JSON.parse(value) : null; } catch (e) { return null; } };
  return {
    OAUTH_TRANSACTION_QUERY: 'chiroot_oauth_tx',
    activeUserId: () => String(store.chiroot_active_account_v1 || ''),
    readSession() {
      const active = String(store.chiroot_active_account_v1 || '');
      let raw = active ? parse(store[keyFor(active)]) : null;
      if (raw || active) return raw;
      raw = parse(store.chiroot_auth_v1);
      if (raw && raw.user && raw.user.id) {
        store[keyFor(raw.user.id)] = JSON.stringify(raw);
        store.chiroot_active_account_v1 = String(raw.user.id);
        delete store.chiroot_auth_v1;
      }
      return raw;
    },
    writeSession(session, options) {
      const id = String((options && options.userId) || (session.user && session.user.id) || '');
      if (!id || !session.refresh_token) return false;
      store[keyFor(id)] = JSON.stringify(session);
      if (!options || options.activate !== false) store.chiroot_active_account_v1 = id;
      return true;
    },
    createOAuthTransaction(verifier, details) {
      const id = 'test-tx-' + (++txIndex);
      transactions[id] = { verifier, details };
      return id;
    },
    readOAuthTransaction(id) { return transactions[id] || null; },
    readOAuthVerifier(id) { return transactions[id] ? transactions[id].verifier : ''; },
    clearOAuthTransaction(id) { delete transactions[id]; }
  };
}

function welcomeSetup(opts) {
  opts = opts || {};
  const els = {};
  for (const id of ['wl-status', 'wl-email', 'wl-email-error', 'wl-continue', 'wl-google', 'wl-signup', 'auth-form']) els[id] = makeEl({ id });
  const store = Object.assign({}, opts.store);
  const assigned = [], replaced = [], historyReplaced = [];
  const domReady = [];
  const location = {
    search: opts.search || '',
    pathname: '/welcome.html',
    href: 'https://chiroot.test/welcome.html' + (opts.search || ''),
    origin: 'https://chiroot.test',
    assign: url => assigned.push(url),
    replace: url => replaced.push(url)
  };
  const ctx = {
    window: { location, ChirootAuthStorage: makeAuthStorageMock(store) },
    document: {
      readyState: 'loading',
      getElementById: id => els[id] || null,
      addEventListener(n, f) { if (n === 'DOMContentLoaded') domReady.push(f); }
    },
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    sessionStorage: { setItem() {}, getItem() { return null; }, removeItem() {} },
    location,
    history: { replaceState(state, title, url) { historyReplaced.push(url); } },
    crypto: globalThis.crypto,
    TextEncoder,
    URL, URLSearchParams, btoa: s => Buffer.from(s, 'binary').toString('base64')
  };
  ctx.window.crypto = globalThis.crypto;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/welcome.js', 'utf8'), ctx);
  domReady.forEach(f => f());
  return { ctx, els, assigned, replaced, historyReplaced, store };
}
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };
const waitFor = async (fn, ms = 1500) => { const t0 = Date.now(); while (!fn() && Date.now() - t0 < ms) await new Promise(r => setImmediate(r)); };

test('welcome.js has no guest flow at all', () => {
  const src = fs.readFileSync('js/welcome.js', 'utf8');
  assert.ok(!/continueAsGuest|GUEST_OK|wl-guest/.test(src), 'no guest code path');
  assert.ok(!/chiroot_guest_ok/.test(src));
});

test('Lanjutkan starts Google OAuth; a valid email becomes login_hint', async () => {
  const { ctx, els, assigned } = welcomeSetup();
  els['wl-email'].value = 'User@Example.com';
  els['auth-form']._listeners.submit[0]({ preventDefault() {} });
  await waitFor(() => assigned.length === 1);
  assert.equal(assigned.length, 1, 'redirects to the authorize endpoint');
  const url = new URL(assigned[0]);
  assert.equal(url.origin + url.pathname, 'https://astuagdezahmuuwjoghf.supabase.co/auth/v1/authorize');
  assert.equal(url.searchParams.get('provider'), 'google');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('login_hint'), 'User@Example.com');
  const redirect = new URL(url.searchParams.get('redirect_to'));
  assert.equal(redirect.pathname, '/Main.html');
  assert.equal(redirect.searchParams.get('chiroot_oauth_tx'), 'test-tx-1', 'PKCE verifier is associated with a one-time OAuth transaction');
  assert.ok(!url.searchParams.get('prompt'), 'no forced account picker for plain sign-in');
});

test('an invalid email shows an inline error and never navigates', async () => {
  const { els, assigned } = welcomeSetup();
  els['wl-email'].value = 'bukan-email';
  els['auth-form']._listeners.submit[0]({ preventDefault() {} });
  await flush();
  assert.equal(assigned.length, 0, 'no navigation');
  assert.match(els['wl-email-error'].textContent, /Format email tidak valid/);
  assert.equal(els['wl-email-error'].style.display, 'block');
});

test('empty email still proceeds without login_hint; Google button and Daftar work', async () => {
  const s1 = welcomeSetup();
  s1.els['auth-form']._listeners.submit[0]({ preventDefault() {} });
  await waitFor(() => s1.assigned.length === 1);
  assert.equal(s1.assigned.length, 1);
  assert.equal(new URL(s1.assigned[0]).searchParams.get('login_hint'), null);

  const s2 = welcomeSetup();
  s2.els['wl-google']._listeners.click[0]();
  await waitFor(() => s2.assigned.length === 1);
  assert.equal(s2.assigned.length, 1);
  assert.equal(new URL(s2.assigned[0]).searchParams.get('provider'), 'google');

  const s3 = welcomeSetup();
  s3.els['wl-signup']._listeners.click[0]();
  await waitFor(() => s3.assigned.length === 1);
  assert.equal(s3.assigned.length, 1, 'Daftar uses the same verified Google flow');
  assert.equal(new URL(s3.assigned[0]).searchParams.get('prompt'), 'select_account', 'Daftar picks/adds a Google account');
});

test('a valid session goes straight to the app; OAuth errors show a message instead', () => {
  const s1 = welcomeSetup({ store: { chiroot_auth_v1: JSON.stringify({ access_token: 'a', refresh_token: 'r', user: { id: 'u1' }, expires_at: Date.now() + 600000 }) } });
  assert.equal(s1.replaced.length, 1, 'session redirects to the app');
  assert.match(s1.replaced[0], /Main\.html/);

  const s2 = welcomeSetup({
    search: '?error=login_gagal&error_description=expired&song=abc-123&qr=invite-token&mode=qr',
    store: { chiroot_auth_v1: JSON.stringify({ access_token: 'a', refresh_token: 'r', user: { id: 'u1' }, expires_at: Date.now() + 600000 }) }
  });
  assert.equal(s2.replaced.length, 0, 'an error does not auto-redirect even if an old session remains');
  assert.match(s2.els['wl-status'].innerHTML, /Login gagal/);
  assert.equal(s2.els['wl-google']._listeners.click.length, 1, 'Google retry is wired after the error');
  assert.equal(s2.els['auth-form']._listeners.submit.length, 1, 'email retry is wired after the error');
  const clean = new URL(s2.historyReplaced[0], 'https://chiroot.test');
  assert.equal(clean.searchParams.get('error'), null, 'error details are removed from the address bar');
  assert.equal(clean.searchParams.get('song'), 'abc-123', 'song deep link survives the error');
  assert.equal(clean.searchParams.get('qr'), 'invite-token', 'QR invitation survives the error');
  assert.equal(clean.searchParams.get('mode'), 'qr', 'QR entry mode survives the error');
});

test('?song= deep links survive the login round-trip', async () => {
  const s = welcomeSetup({ search: '?song=abc-123' });
  s.els['wl-google']._listeners.click[0]();
  await waitFor(() => s.assigned.length === 1);
  const target = new URL(new URL(s.assigned[0]).searchParams.get('redirect_to'));
  assert.equal(target.origin + target.pathname, 'https://chiroot.test/Main.html');
  assert.equal(target.searchParams.get('song'), 'abc-123');
  assert.equal(target.searchParams.get('chiroot_oauth_tx'), 'test-tx-1');
});

/* ---------------- no-guest gating ---------------- */
test('app.js gate: a visitor without a session always goes to the login page (guest flag ignored)', () => {
  const source = fs.readFileSync('js/app.js', 'utf8');
  const code = cut(source, 'var _guestMode = window.caEnterGuestMode;', 'var SETTINGS_TABLE');
  const replaced = [];
  let legacyCalled = 0;
  const ctx = {
    WELCOME_URL: 'welcome.html',
    window: {
      caEnterGuestMode: function () { legacyCalled++; return Promise.resolve(); },
      location: { replace: url => replaced.push(url) }
    },
    localStorage: { getItem: () => '1' } // even a leftover guest flag must not bypass login
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  ctx.window.caEnterGuestMode();
  assert.deepEqual(replaced, ['welcome.html'], 'redirects to the login page');
  assert.equal(legacyCalled, 0, 'legacy guest mode never runs');
  assert.ok(!/LS_GUEST_OK/.test(source), 'guest-ok flag removed from app.js');
});

test('Main.html boot: no session or failed login redirects to the login page, popup flow preserved', async () => {
  const source = fs.readFileSync('Main.html', 'utf8');
  const code = cut(source, 'async function caBoot() {', "document.addEventListener('DOMContentLoaded', function () {\n  const obInput");
  const replaced = [];
  const mk = opts => {
    const ctx = {
      document: { getElementById: () => ({ textContent: '', innerHTML: '', classList: { add() {}, remove() {}, contains: () => false }, setAttribute() {}, querySelectorAll: () => [] }) },
      window: { location: { replace: url => replaced.push(url) }, setTimeout() {}, __CHIROOT_OAUTH_POPUP_RECEIVER__: opts.popup || false },
      ChirootAuth: { session: null, profile: null },
      CHIROOT_LAST_ACCOUNT_KEY: 'chiroot_last_account_v1',
      ChirootAuthStorage: { activeUserId: () => '', setActiveUserId: () => true },
      caStartBootWatchdog() {}, caBootRunId: 0, pf: { classList: { contains: () => false } },
      caGateShow() {}, caRenderTopbar() {}, caRenderGreeting() {},
      caConsumePendingAccountBoot: () => ({ forcePicker: false, userId: '' }),
      caRememberChoice: () => true, caStorageGet: () => null, caLegacyAuthIdAtLoad: '',
      caAccountRows: () => [], caShowLoginFallback: message => {
        replaced.push(message ? 'welcome.html?error=login_gagal&error_description=' + encodeURIComponent(String(message).slice(0, 180)) : 'welcome.html');
      },
      caHandleAuthCallback: opts.handle, caLoadSession: opts.load || (() => null),
      caFinishPopupOAuth: (ok) => { ctx.__popup = ok; },
      caEnterGuestMode: () => { throw new Error('guest mode must not be entered'); },
      caBootProfileStep: async () => { ctx.__stepped = true; }
    };
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    return ctx;
  };

  // no session -> login page
  const noSession = mk({ handle: async () => false, load: () => null });
  await noSession.caBoot();
  assert.deepEqual([...replaced], ['welcome.html'], 'no guests: straight to the login page');
  assert.equal(noSession.__stepped, undefined);

  // callback failure -> login page with an error message (no guest mode)
  replaced.length = 0;
  const failed = mk({ handle: async () => { throw new Error('Gagal menukar kode OAuth.'); } });
  await failed.caBoot();
  assert.equal(replaced.length, 1);
  assert.match(replaced[0], /welcome\.html\?error=/);
  assert.match(replaced[0], /Gagal%20menukar/);

  // popup OAuth receiver keeps working inside Main.html (no redirect)
  replaced.length = 0;
  const popup = mk({ handle: async () => false, popup: true });
  await popup.caBoot();
  assert.equal(popup.__popup, false, 'popup receiver reports failure without redirecting');
  assert.equal(replaced.length, 0, 'no redirect for the popup flow');
});

test('Main OAuth callback rejects a missing transaction even if an orphaned verifier remains', async () => {
  const source = fs.readFileSync('Main.html', 'utf8');
  const code = cut(source, 'async function caHandleAuthCallback() {', 'async function caSignOutSession(session) {');
  const cleared = [];
  const historyCalls = [];
  const sessionReads = [];
  let fetchCalls = 0;
  const ctx = {
    window: { location: { search: '?code=oauth-code&chiroot_oauth_tx=orphaned-tx', pathname: '/Main.html', hash: '' } },
    URLSearchParams,
    history: { replaceState: (_state, _title, url) => historyCalls.push(url) },
    sessionStorage: { getItem: key => { sessionReads.push(key); return 'orphaned-verifier'; }, removeItem() {} },
    ChirootAuthStorage: {
      OAUTH_TRANSACTION_QUERY: 'chiroot_oauth_tx',
      readOAuthTransaction: () => null,
      readOAuthVerifier: () => 'orphaned-verifier',
      clearOAuthTransaction: id => cleared.push(id)
    },
    caFetchWithTimeout: async () => { fetchCalls++; return { ok: true, json: async () => ({}) }; },
    caBase: () => 'https://supabase.test',
    caApiKey: () => 'public-key',
    caErrorFrom: (_data, fallback) => fallback
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  await assert.rejects(ctx.caHandleAuthCallback(), /Sesi login tidak ditemukan/);
  assert.equal(fetchCalls, 0, 'callback is rejected before any code exchange');
  assert.deepEqual(sessionReads, [], 'a transaction-bound callback cannot borrow the legacy tab verifier');
  assert.deepEqual(cleared, ['orphaned-tx']);
  assert.deepEqual(historyCalls, ['/Main.html']);
});

test('join OAuth callback rejects a missing transaction before reading an orphaned verifier', async () => {
  const source = fs.readFileSync('js/join.js', 'utf8');
  const code = cut(source, 'function exchangeOAuthCode() {', 'function boot() {');
  const cleared = [];
  const statuses = [];
  const historyCalls = [];
  const sessionReads = [];
  let fetchCalls = 0;
  const ctx = {
    window: { location: { search: '?token=invite-token&code=oauth-code&chiroot_oauth_tx=orphaned-tx', pathname: '/join.html' } },
    URLSearchParams,
    history: { replaceState: (_state, _title, url) => historyCalls.push(url) },
    sessionStorage: {
      getItem: key => { sessionReads.push(key); return 'orphaned-verifier'; },
      removeItem() {}
    },
    localStorage: { removeItem() {} },
    ChirootAuthStorage: undefined,
    setStatus: (message, isError) => statuses.push({ message, isError }),
    readToken: () => 'invite-token',
    fetch: async () => { fetchCalls++; throw new Error('code exchange must not run'); }
  };
  ctx.window.ChirootAuthStorage = {
    OAUTH_TRANSACTION_QUERY: 'chiroot_oauth_tx',
    readOAuthTransaction: () => null,
    readOAuthVerifier: () => 'orphaned-verifier',
    clearOAuthTransaction: id => cleared.push(id)
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  assert.equal(await ctx.exchangeOAuthCode(), false);
  assert.equal(fetchCalls, 0, 'rejects before exchanging the OAuth code');
  assert.deepEqual(sessionReads, [], 'transaction-bound callbacks cannot read the legacy verifier');
  assert.deepEqual(cleared, ['orphaned-tx']);
  assert.match(statuses[0].message, /Sesi login tidak ditemukan/);
  assert.deepEqual(historyCalls, ['/join.html?token=invite-token']);
});

test('remember-choice opt-out still lets an explicitly selected account continue this session', async () => {
  const source = fs.readFileSync('Main.html', 'utf8');
  const code = cut(source, 'async function caBoot() {', "document.addEventListener('DOMContentLoaded', function () {\n  const obInput");
  async function boot(pendingUserId) {
    const ctx = {
      window: { __CHIROOT_OAUTH_POPUP_RECEIVER__: false },
      ChirootAuth: { session: null, profile: null },
      ChirootAuthStorage: {
        activeUserId: () => 'user1',
        setActiveUserId: () => true
      },
      caStartBootWatchdog() {},
      caBootRunId: 0,
      caGateShow() {},
      caRenderTopbar() {},
      caRenderGreeting() {},
      caHandleAuthCallback: async () => false,
      caConsumePendingAccountBoot: () => ({ forcePicker: false, userId: pendingUserId }),
      caRememberChoice: () => false,
      caStorageGet: () => null,
      caLegacyAuthIdAtLoad: '',
      caLoadSession: id => id === 'user1' ? { user: { id: 'user1' }, access_token: 'access', refresh_token: 'refresh', expires_at: Date.now() + 60000 } : null,
      caMigrateLegacyAccountData() {},
      caAccountRows: () => [{ user_id: 'user1' }],
      caShowAccountPicker() { ctx.__picker = true; },
      caShowLoginFallback() { ctx.__fallback = true; },
      caBootProfileStep: async () => { ctx.__stepped = true; }
    };
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    await ctx.caBoot();
    return ctx;
  }

  const selected = await boot('user1');
  assert.equal(selected.__stepped, true, 'pending account selection bypasses only the repeat picker on this boot');
  assert.equal(selected.__picker, undefined);
  const nextVisit = await boot('');
  assert.equal(nextVisit.__picker, true, 'the picker still appears next time when remembering is disabled');
  assert.equal(nextVisit.__stepped, undefined);
});

test('login fallback carries approved deep-link params without forwarding unrelated query data', () => {
  const source = fs.readFileSync('js/account-switcher.js', 'utf8');
  const helper = cut(source, 'function caLoginFallbackUrl(message) {', 'function caShowLoginFallback(message) {');
  const ctx = {
    window: { location: { search: '?song=abc-123&qr=invite-token&mode=qr&token=private&redirect=https%3A%2F%2Fevil.test' } },
    URLSearchParams,
    __message: 'Session expired'
  };
  vm.createContext(ctx);
  vm.runInContext(helper + '\nthis.__url = caLoginFallbackUrl(__message);', ctx);
  const url = new URL(ctx.__url, 'https://chiroot.test');
  assert.equal(url.pathname, '/welcome.html');
  assert.equal(url.searchParams.get('song'), 'abc-123');
  assert.equal(url.searchParams.get('qr'), 'invite-token');
  assert.equal(url.searchParams.get('mode'), 'qr');
  assert.equal(url.searchParams.get('error'), 'login_gagal');
  assert.equal(url.searchParams.get('error_description'), 'Session expired');
  assert.equal(url.searchParams.get('token'), null);
  assert.equal(url.searchParams.get('redirect'), null);
});

/* ---------------- settings subpage & legacy redirect shim ---------------- */
test('Main.html renders Settings as an in-app subpage (#/settings) with QR login, backup, reset, and credits', () => {
  const mainHtml = fs.readFileSync('Main.html', 'utf8');
  assert.match(mainHtml, /id="app-nav-settings"\s+data-route="settings"/, 'sidebar navbar routes to #/settings');
  assert.match(mainHtml, /<section class="app-view" data-view="settings" id="view-settings"/, 'Settings is an app-view subpage');

  const settings = mainHtml.slice(mainHtml.indexOf('id="view-settings"'), mainHtml.indexOf('<dialog id="playlist-dialog"'));
  assert.deepEqual([...settings.matchAll(/<span class="st-nav-label">([^<]+)<\/span>/g)].map(m => m[1]),
    ['Akun', 'Personalization', 'Data &amp; Backup', 'Tentang']);
  assert.doesNotMatch(settings, /Umum|Lanjutan|st-overview|data-st-target/);
  const tabs = [...settings.matchAll(/role="tab" aria-selected="(true|false)" aria-controls="(st-panel-\w+)"/g)];
  assert.deepEqual(tabs.map(t => t[1]), ['true', 'false', 'false', 'false']);
  const panels = settings.split('<section class="st-panel"').slice(1);
  assert.equal(panels.length, 4);
  panels.forEach((panel, i) => {
    assert.ok(panel.startsWith(` id="${tabs[i][2]}" role="tabpanel"`));
    assert.equal(panel.split('>')[0].includes('hidden'), i !== 0);
  });
  for (const [i, ids] of [
    ['settings-edit-profile', 'settings-switch-account', 'settings-logout', 'btn-qr-scan-open'],
    ['st-theme-seg', 'st-display-seg', 'st-cover-toggle', 'st-autoplay-toggle', 'st-preloader-toggle'],
    ['btn-crate-export', 'btn-crate-import', 'btn-reset-settings'],
    ['st-tentang-title', 'st-studio-card']
  ].entries()) {
    for (const id of ids) assert.ok(panels[i].includes(`id="${id}"`), `${id} is on the correct page`);
  }

  // QR login / device section
  assert.match(mainHtml, /Login Perangkat/, 'QR login card present in Settings subpage');
  assert.match(mainHtml, /id="btn-qr-scan-open"/, 'camera scan button present');
  assert.match(mainHtml, /id="qr-video"/, 'camera video element present');
  assert.match(mainHtml, /id="btn-qr-upload"/, 'QR image upload button present');
  assert.match(mainHtml, /id="qr-file-input"/, 'QR file input present');

  // Backup & restore
  assert.match(mainHtml, /Data &amp; Backup/);
  assert.match(mainHtml, /Simpan semua lagu crate ke satu file ZIP\./);
  assert.match(mainHtml, /id="btn-crate-export"/, '⬇ Export ZIP');
  assert.match(mainHtml, /id="btn-crate-import"/, '⬆ Import ZIP');
  assert.match(mainHtml, /id="crate-zip-input"/);

  // Reset / danger zone
  assert.match(panels[2], /Danger Zone[\s\S]*secara permanen/);
  assert.match(mainHtml, /<dialog id="st-reset-dialog"[\s\S]*value="cancel"[^>]*autofocus[\s\S]*value="reset"/);
  assert.match(mainHtml, /id="btn-reset-settings"/, '↺ Reset Entire Crate');

  // Credits
  assert.match(mainHtml, /Developer[\s\S]*?Arlando D\.A/);
  assert.match(mainHtml, /Website Designer[\s\S]*?Mancaw \| Figma/);
  assert.match(mainHtml, /Illustrator[\s\S]*?Nuclear \| Open Source Audio Player/);
  assert.match(mainHtml, /Special Thanks[\s\S]*?ChirootDevTeam/);

  assert.match(mainHtml, /<script src="js\/qr\.js" defer><\/script>/);
  assert.ok(!/id="settings-modal"/.test(mainHtml), 'modal removed from Main.html');

  const shimHtml = fs.readFileSync('settings.html', 'utf8');
  assert.match(shimHtml, /src="js\/settings\.js"/);
});

function settingsShimSetup(opts) {
  opts = opts || {};
  const store = Object.assign({}, opts.store);
  const replaced = [];
  const ctx = {
    window: {
      location: {
        search: opts.search || '',
        replace: url => replaced.push(url)
      },
      ChirootAuthStorage: makeAuthStorageMock(store)
    },
    URLSearchParams,
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    }
  };
  ctx.location = ctx.window.location;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/settings.js', 'utf8'), ctx);
  return { replaced };
}

function mainCrateBackupSetup(opts) {
  opts = opts || {};
  const mainHtml = fs.readFileSync('Main.html', 'utf8');
  const authSlice = [
    cut(mainHtml, 'async function caFetch(url, options, retried, context)', 'async function caFetchProfile()'),
    cut(mainHtml, 'async function caFetchCrate()', 'function caLoginRedirectUrl()')
  ].join('\n');
  const zipSlice = cut(mainHtml, "const CRATE_ZIP_META = 'chiroot-backup.json';", 'function setupSettings(){');
  const els = {};
  for (const id of ['btn-crate-export', 'btn-crate-import', 'crate-zip-input', 'btn-reset-settings', 'crate-zip-status']) {
    els[id] = makeEl({ id });
  }
  const calls = [];
  const downloads = [];
  const toasts = [];
  const rows = opts.crateRows || [];
  const session = opts.session || { access_token: 'a', user: { id: 'user-9', email: 'u@test.dev' }, expires_at: Date.now() + 600000 };

  const resOk = data => ({
    ok: true, status: 200, clone() { return this; },
    text: async () => JSON.stringify(data),
    json: async () => data,
    blob: async () => new Blob([new TextEncoder().encode('mp3-bytes')])
  });

  const ctx = {
    window: null,
    ChirootAuth: {
      session,
      profile: { id: session.user.id, display_name: 'Tester' },
      isAuthed: () => true
    },
    CHIROOT_CRATE_BUCKET: 'chiroot-crate',
    caBase: () => 'https://astuagdezahmuuwjoghf.supabase.co',
    caApiKey: () => 'pub-key',
    caEnsureFreshToken: async () => ({ access_token: session.access_token }),
    caCaptureAuthContext: () => ({ userId: session.user.id, version: 0 }),
    caAuthContextIsCurrent: context => !!context && context.userId === session.user.id,
    caFetchWithTimeout: (url, o) => ctx.fetch(url, o),
    caBustUrl: u => u,
    caMapCrateRow: r => ({
      id: r.id,
      title: r.title,
      artist: r.artist,
      src: 'https://astuagdezahmuuwjoghf.supabase.co/storage/v1/object/public/chiroot-crate/' + r.audio_path,
      cover: r.cover_path ? ('https://astuagdezahmuuwjoghf.supabase.co/storage/v1/object/public/chiroot-crate/' + r.cover_path) : null,
      labelColor: r.label_color || '#d84a3a',
      vinylColor: r.vinyl_color || '#1e1e24',
      _audioPath: r.audio_path,
      _coverPath: r.cover_path,
      _audioUrl: r.audio_url || null
    }),
    caSanitizeProfile: r => r,
    caCleanText: (s, max) => String(s || '').trim().slice(0, max || 80),
    caCleanColor: (c, fb) => c || fb,
    caStorageUpload: async (path, blob, mime) => {
      await ctx.fetch('https://astuagdezahmuuwjoghf.supabase.co/storage/v1/object/chiroot-crate/' + path, { method: 'POST', headers: { 'Content-Type': mime }, body: blob });
    },
    caStorageDelete: async path => {
      await ctx.fetch('https://astuagdezahmuuwjoghf.supabase.co/storage/v1/object/chiroot-crate/' + path, { method: 'DELETE' });
    },
    loadPlaylist: async () => [],
    renderPlaylist() {},
    renderTop10() {},
    showToast: m => toasts.push(m),
    tracks: [],
    document: {
      getElementById: id => els[id] || null,
      createElement: tag => makeEl({ tagName: tag, href: '', download: '', click: () => downloads.push(tag), remove() {} }),
      body: { appendChild() {} }
    },
    fetch: async (url, o) => {
      const method = (o && o.method) || 'GET';
      const u = String(url);
      calls.push({ method, url: u, body: o && o.body });
      await Promise.resolve();
      if (u.includes('/rest/v1/crate_tracks') && method === 'GET') return resOk(rows);
      if (u.includes('/rest/v1/songs') && method === 'GET') {
        return resOk((opts.referenced || []).map(p2 => ({ id: 's1', audio_path: p2, cover_path: p2 })));
      }
      if (u.includes('/rest/v1/crate_tracks') && method === 'POST') return resOk([{ id: 'new-1' }]);
      if (u.includes('/rest/v1/crate_tracks') && method === 'DELETE') return resOk(null);
      if (u.includes('/storage/v1/object/')) return resOk(null);
      return resOk(null);
    },
    Blob: globalThis.Blob,
    Response: globalThis.Response,
    TextEncoder, TextDecoder,
    DecompressionStream: undefined,
    URL: Object.assign(Object.create(null), URL, { createObjectURL: () => 'blob:x', revokeObjectURL() {} }),
    crypto: globalThis.crypto,
    setTimeout: () => 0, clearTimeout() {},
    console: { error() {}, warn() {} }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(authSlice + '\n' + zipSlice + '\nsetupCrateBackup();', ctx);
  return { ctx, els, calls, downloads, toasts };
}

const drain = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
const SESSION = { access_token: 'a', refresh_token: 'r', user: { id: 'user-9', email: 'u@test.dev' }, expires_at: Date.now() + 600000 };

test('settings.html shim redirects guests to welcome.html and logged-in users to Main.html#/settings', () => {
  const s0 = settingsShimSetup({});
  assert.deepEqual(s0.replaced, ['welcome.html'], 'guests go to login');

  const s1 = settingsShimSetup({ store: { chiroot_auth_v1: JSON.stringify(SESSION) } });
  assert.deepEqual(s1.replaced, ['Main.html#/settings'], 'authenticated users go straight to #/settings subpage');

  const s2 = settingsShimSetup({
    store: { chiroot_auth_v1: JSON.stringify(SESSION) },
    search: '?qr=11111111-2222-3333-4444-555555555555.abcdefghijklmnopqrstuvwx'
  });
  assert.deepEqual(
    s2.replaced,
    ['Main.html?qr=11111111-2222-3333-4444-555555555555.abcdefghijklmnopqrstuvwx#/settings'],
    '?qr= parameter forwarded into Main.html#/settings'
  );
});

test('ZIP store/read round-trip is byte-compatible with the app backup format', async () => {
  const s = mainCrateBackupSetup({});
  const files = [
    { name: 'chiroot-backup.json', data: s.ctx.cbSafeId('x').length ? new TextEncoder().encode(JSON.stringify({ app: 'chiroot', type: 'crate-backup', version: 1, tracks: [] })) : null },
    { name: 'audio/a.mp3', data: new TextEncoder().encode('abc') }
  ].filter(f => f.data);
  const zip = s.ctx.cbZipStore(files);
  assert.ok(ArrayBuffer.isView(zip) && zip.length > 50, 'a real zip archive came back');
  const readBack = await s.ctx.cbZipRead(zip.buffer);
  assert.deepEqual(Buffer.from(readBack['audio/a.mp3']).toString(), 'abc');
  assert.equal(JSON.parse(new TextDecoder().decode(readBack['chiroot-backup.json'])).type, 'crate-backup');
});

test('export downloads a ZIP built from the account crate', async () => {
  const s = mainCrateBackupSetup({
    crateRows: [{ id: 't1', title: 'Song A', artist: 'Art', audio_path: 'user-9/t1.mp3', cover_path: null, label_color: '#d84a3a', vinyl_color: '#1e1e24', position: 0 }]
  });
  s.els['btn-crate-export']._listeners.click[0]();
  await drain();
  const gets = s.calls.filter(c => c.method === 'GET');
  assert.ok(gets.some(c => c.url.includes('/rest/v1/crate_tracks')), 'crate fetched from the account');
  assert.ok(s.downloads.includes('a'), 'the ZIP download was triggered');
  assert.match(s.els['crate-zip-status'].textContent, /Backup diunduh/);
});

test('import uploads media to the user folder and inserts crate_tracks rows', async () => {
  const s = mainCrateBackupSetup({ crateRows: [] });
  const meta = {
    app: 'chiroot', type: 'crate-backup', version: 1, exported_at: '2026-01-01',
    tracks: [{ id: 't1', title: 'From Backup', artist: 'X', labelColor: '#d84a3a', vinylColor: '#1e1e24', position: 0, audio_url: null, audio_file: 'audio/t1.mp3', cover_file: null }]
  };
  const files = [
    { name: 'chiroot-backup.json', data: new TextEncoder().encode(JSON.stringify(meta)) },
    { name: 'audio/t1.mp3', data: new TextEncoder().encode('fake-mp3-bytes') }
  ];
  const zipBuf = s.ctx.cbZipStore(files).buffer;
  const input = s.els['crate-zip-input'];
  input._listeners.change[0] && (input.files = [{ size: 100, arrayBuffer: async () => zipBuf }], input._listeners.change[0]());
  await drain();
  const uploads = s.calls.filter(c => c.method === 'POST' && c.url.includes('/storage/v1/object/chiroot-crate/'));
  assert.equal(uploads.length, 1, 'audio uploaded once');
  assert.ok(uploads[0].url.includes('user-9/'), 'stored in the user folder');
  const posts = s.calls.filter(c => c.method === 'POST' && c.url.includes('/rest/v1/crate_tracks'));
  assert.equal(posts.length, 1, 'one crate_tracks row inserted');
  const body = JSON.parse(posts[0].body);
  assert.equal(body.user_id, 'user-9');
  assert.equal(body.title, 'From Backup');
  assert.match(s.els['crate-zip-status'].textContent, /1 lagu diimpor/);
});

test('reset deletes crate rows and storage objects but keeps files still referenced by songs', async () => {
  const referenced = mainCrateBackupSetup({
    crateRows: [
      { id: 'keep', title: 'Published', artist: 'A', audio_path: 'user-9/keep.mp3', cover_path: 'user-9/keep.jpg', position: 0 },
      { id: 'drop', title: 'Local only', artist: 'A', audio_path: 'user-9/drop.mp3', cover_path: null, position: 1 }
    ],
    referenced: ['user-9/keep.mp3', 'user-9/keep.jpg']
  });
  await referenced.ctx.caCrateReset();
  await drain();
  const deletes = referenced.calls.filter(c => c.method === 'DELETE');
  assert.ok(deletes.some(c => c.url.includes('crate_tracks?id=eq.keep')));
  assert.ok(deletes.some(c => c.url.includes('crate_tracks?id=eq.drop')));
  const objDeletes = deletes.filter(c => c.url.includes('/storage/v1/object/chiroot-crate/'));
  assert.ok(objDeletes.some(c => c.url.endsWith('user-9/drop.mp3')), 'unreferenced audio removed');
  assert.ok(!objDeletes.some(c => c.url.includes('keep')), 'referenced files kept');
});
