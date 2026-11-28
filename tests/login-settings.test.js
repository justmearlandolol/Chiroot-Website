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

function welcomeSetup(opts) {
  opts = opts || {};
  const els = {};
  for (const id of ['wl-status', 'wl-email', 'wl-email-error', 'wl-continue', 'wl-google', 'wl-signup', 'auth-form']) els[id] = makeEl({ id });
  const store = Object.assign({}, opts.store);
  const assigned = [], replaced = [];
  const domReady = [];
  const ctx = {
    window: {},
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
    sessionStorage: { setItem() {} },
    location: {
      search: opts.search || '',
      pathname: '/welcome.html',
      href: 'https://chiroot.test/welcome.html' + (opts.search || ''),
      origin: 'https://chiroot.test',
      assign: url => assigned.push(url),
      replace: url => replaced.push(url)
    },
    history: { replaceState() {} },
    crypto: globalThis.crypto,
    TextEncoder,
    URL, URLSearchParams, btoa: s => Buffer.from(s, 'binary').toString('base64')
  };
  ctx.window.location = ctx.location;
  ctx.window.crypto = globalThis.crypto;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/welcome.js', 'utf8'), ctx);
  domReady.forEach(f => f());
  return { ctx, els, assigned, replaced, store };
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
  assert.ok(url.searchParams.get('redirect_to').endsWith('Main.html'));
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
  const s1 = welcomeSetup({ store: { chiroot_auth_v1: JSON.stringify({ access_token: 'a', user: { id: 'u1' }, expires_at: Date.now() + 600000 }) } });
  assert.equal(s1.replaced.length, 1, 'session redirects to the app');
  assert.match(s1.replaced[0], /Main\.html/);

  const s2 = welcomeSetup({ search: '?error=access_denied&error_description=denied' });
  assert.equal(s2.replaced.length, 0, 'no auto-redirect on error');
  assert.match(s2.els['wl-status'].innerHTML, /Login dibatalkan/);
});

test('?song= deep links survive the login round-trip', async () => {
  const s = welcomeSetup({ search: '?song=abc-123' });
  s.els['wl-google']._listeners.click[0]();
  await waitFor(() => s.assigned.length === 1);
  const target = new URL(s.assigned[0]).searchParams.get('redirect_to');
  assert.equal(target, 'https://chiroot.test/Main.html?song=abc-123');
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
      caStartBootWatchdog() {}, caBootRunId: 0, pf: { classList: { contains: () => false } },
      caGateShow() {}, caRenderTopbar() {}, caRenderGreeting() {},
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

/* ---------------- settings page ---------------- */
test('settings.html keeps the original settings contents on a single page', () => {
  const html = fs.readFileSync('settings.html', 'utf8');
  assert.match(html, /Backup &amp; Restore ZIP/);
  assert.match(html, /Simpan semua lagu crate ke satu file ZIP, atau pulihkan lagu dari file ZIP backup\./);
  assert.match(html, /id="btn-crate-export"/, '⬇ Export ZIP');
  assert.match(html, /id="btn-crate-import"/, '⬆ Import ZIP');
  assert.match(html, /id="crate-zip-input"/);
  assert.match(html, /Hapus seluruh data dan kembalikan ke piringan hitam demo\./);
  assert.match(html, /id="btn-reset-settings"/, '↺ Reset Entire Crate');
  assert.match(html, /Developer: <span[^>]*>\[Arlando D\.A\]<\/span>/);
  assert.match(html, /Website Designer: <span[^>]*>Mancaw \| Figma<\/span>/);
  assert.match(html, /Illustrator: <span[^>]*>\[Nuclear \| Open Source Audio Player\]<\/span>/);
  assert.match(html, /Special Thanks: <span[^>]*>\[ChirootDevTeam\]<\/span>/);
  assert.match(html, /Kelola crate dan data kamu\. Lagu tersinkron di akun Google\./);
  assert.match(html, /src="js\/settings\.js"/);
  assert.ok(!/id="settings-modal"/.test(fs.readFileSync('Main.html', 'utf8')), 'modal removed from Main.html');
});

function settingsSetup(opts) {
  opts = opts || {};
  const els = {};
  for (const id of ['st-account', 'st-back', 'btn-crate-export', 'btn-crate-import', 'crate-zip-input', 'btn-reset-settings', 'crate-zip-status', 'st-confirm', 'st-confirm-yes', 'st-confirm-no']) els[id] = makeEl({ id });
  els['st-confirm'].onclick = null;
  els['st-confirm-yes'].onclick = null;
  els['st-confirm-no'].onclick = null;
  const store = Object.assign({}, opts.store);
  const replaced = [];
  const calls = [];
  const downloads = [];
  const domReady = [];
  const rows = opts.crateRows || [];
  const ctx = {
    window: {},
    document: {
      readyState: 'loading',
      getElementById: id => els[id] || null,
      createElement: tag => makeEl({ tagName: tag, href: '', download: '', click: () => downloads.push(tag), remove() {} }),
      body: { appendChild() {} },
      addEventListener(n, f) { if (n === 'DOMContentLoaded') domReady.push(f); }
    },
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    fetch: async (url, o) => {
      const method = (o && o.method) || 'GET';
      const u = String(url);
      calls.push({ method, url: u, body: o && o.body });
      await Promise.resolve();
      if (u.includes('/rest/v1/crate_tracks') && method === 'GET') return res.ok(rows);
      if (u.includes('/rest/v1/songs') && method === 'GET') return res.ok((opts.referenced || []).map(p2 => ({ id: 's1', audio_path: p2, cover_path: p2 })));
      if (u.includes('/rest/v1/crate_tracks') && method === 'POST') return res.ok([{ id: 'new-1' }]);
      if (u.includes('/rest/v1/crate_tracks') && method === 'DELETE') return res.ok(null);
      if (u.includes('/storage/v1/object/')) return res.ok(null);
      return res.ok(null);
    },
    Blob: globalThis.Blob,
    TextEncoder, TextDecoder,
    DecompressionStream: undefined,
    URL: Object.assign(Object.create(null), URL, { createObjectURL: () => 'blob:x', revokeObjectURL() {} }),
    setTimeout, clearTimeout, requestAnimationFrame: f => f(),
    console: { error() {}, warn() {} }
  };
  const res = {
    ok: data => ({
      ok: true, status: 200, clone() { return this; },
      text: async () => JSON.stringify(data),
      json: async () => data
    })
  };
  ctx.window.location = { replace: url => replaced.push(url), assign() {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/settings.js', 'utf8'), ctx);
  domReady.forEach(f => f());
  return { ctx, els, store, replaced, calls, downloads, hook: ctx.window.__chirootSettingsTest };
}
const drain = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
const SESSION = { access_token: 'a', user: { id: 'user-9', email: 'u@test.dev' }, expires_at: Date.now() + 600000 };

test('settings page requires login: no session goes to the login page, a session shows the account', () => {
  const s0 = settingsSetup({});
  assert.deepEqual(s0.replaced, ['welcome.html'], 'guests cannot enter settings');
  assert.equal(s0.els['st-account'].textContent, '');

  const s1 = settingsSetup({ store: { chiroot_auth_v1: JSON.stringify(SESSION) } });
  assert.equal(s1.replaced.length, 0);
  assert.equal(s1.els['st-account'].textContent, 'u@test.dev');
});

test('ZIP store/read round-trip is byte-compatible with the app backup format', async () => {
  const s = settingsSetup({ store: { chiroot_auth_v1: JSON.stringify(SESSION) } });
  const files = [
    { name: 'chiroot-backup.json', data: s.hook.cbSafeId('x').length ? new TextEncoder().encode(JSON.stringify({ app: 'chiroot', type: 'crate-backup', version: 1, tracks: [] })) : null },
    { name: 'audio/a.mp3', data: new TextEncoder().encode('abc') }
  ].filter(f => f.data);
  const zip = s.hook.cbZipStore(files);
  assert.ok(ArrayBuffer.isView(zip) && zip.length > 50, 'a real zip archive came back');
  const readBack = await s.hook.cbZipRead(zip.buffer);
  assert.deepEqual(Buffer.from(readBack['audio/a.mp3']).toString(), 'abc');
  assert.equal(JSON.parse(new TextDecoder().decode(readBack['chiroot-backup.json'])).type, 'crate-backup');
});

test('export downloads a ZIP built from the account crate', async () => {
  const s = settingsSetup({
    store: { chiroot_auth_v1: JSON.stringify(SESSION) },
    crateRows: [{ id: 't1', title: 'Song A', artist: 'Art', audio_path: 'user-9/t1.mp3', cover_path: null, label_color: '#d84a3a', vinyl_color: '#1e1e24', position: 0 }]
  });
  s.els['btn-crate-export']._listeners.click[0]();
  await drain();
  const gets = s.calls.filter(c => c.method === 'GET');
  assert.ok(gets.some(c => c.url.includes('/rest/v1/crate_tracks')), 'crate fetched from the account');
  assert.ok(gets.every(c => !c.url.includes('chiroot_guest')), 'no guest storage involved');
  assert.ok(s.downloads.includes('a'), 'the ZIP download was triggered');
  assert.match(s.els['crate-zip-status'].textContent, /Backup diunduh/);
});

test('import uploads media to the user folder and inserts crate_tracks rows', async () => {
  const s = settingsSetup({ store: { chiroot_auth_v1: JSON.stringify(SESSION) }, crateRows: [] });
  const meta = {
    app: 'chiroot', type: 'crate-backup', version: 1, exported_at: '2026-01-01',
    tracks: [{ id: 't1', title: 'From Backup', artist: 'X', labelColor: '#d84a3a', vinylColor: '#1e1e24', position: 0, audio_url: null, audio_file: 'audio/t1.mp3', cover_file: null }]
  };
  const files = [
    { name: 'chiroot-backup.json', data: new TextEncoder().encode(JSON.stringify(meta)) },
    { name: 'audio/t1.mp3', data: new TextEncoder().encode('fake-mp3-bytes') }
  ];
  const zipBuf = s.hook.cbZipStore(files).buffer;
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
  const referenced = settingsSetup({
    store: { chiroot_auth_v1: JSON.stringify(SESSION) },
    crateRows: [
      { id: 'keep', title: 'Published', artist: 'A', audio_path: 'user-9/keep.mp3', cover_path: 'user-9/keep.jpg', position: 0 },
      { id: 'drop', title: 'Local only', artist: 'A', audio_path: 'user-9/drop.mp3', cover_path: null, position: 1 }
    ],
    referenced: ['user-9/keep.mp3', 'user-9/keep.jpg']
  });
  referenced.els['btn-reset-settings']._listeners.click[0]();
  referenced.els['st-confirm-yes'].onclick();
  await drain();
  const deletes = referenced.calls.filter(c => c.method === 'DELETE');
  assert.ok(deletes.some(c => c.url.includes('crate_tracks?id=eq.keep')));
  assert.ok(deletes.some(c => c.url.includes('crate_tracks?id=eq.drop')));
  const objDeletes = deletes.filter(c => c.url.includes('/storage/v1/object/chiroot-crate/'));
  assert.ok(objDeletes.some(c => c.url.endsWith('user-9/drop.mp3')), 'unreferenced audio removed');
  assert.ok(!objDeletes.some(c => c.url.includes('keep')), 'referenced files kept');
});

test('a 401 on the settings page clears the session and returns to the login page', async () => {
  const s = settingsSetup({ store: { chiroot_auth_v1: JSON.stringify(SESSION) } });
  // Force a 401 crate fetch via the export flow.
  s.ctx.window.__chirootSettingsTest && (s.ctx.fetch = async () => ({ ok: false, status: 401, clone() { return this; }, text: async () => '{}', json: async () => ({}) }));
  s.els['btn-crate-export']._listeners.click[0]();
  await drain();
  assert.equal(s.replaced.length, 1, 'kicked back to the login page');
  assert.match(s.replaced[0], /welcome\.html\?error=/);
  assert.equal(s.store.chiroot_auth_v1, undefined, 'stale session cleared');
});
