const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');

function loadChirootQR(extraWindow) {
  const ctx = {
    window: Object.assign({
      location: { href: 'https://chiroot.app/welcome.html', origin: 'https://chiroot.app' }
    }, extraWindow || {}),
    location: { href: 'https://chiroot.app/welcome.html', origin: 'https://chiroot.app' },
    navigator: (extraWindow && extraWindow.navigator) || { userAgent: 'Mozilla/5.0 (Linux; Android 14;BRAVIA 4K VH2) AppleWebKit/537.36' },
    crypto: globalThis.crypto,
    btoa: globalThis.btoa,
    atob: globalThis.atob,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Uint8ClampedArray,
    Int32Array,
    Array,
    Math,
    Date,
    JSON,
    URL,
    URLSearchParams,
    Promise,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  };
  ctx.self = ctx.window;
  ctx.globalThis = ctx;
  if (extraWindow && extraWindow.WebSocket) {
    ctx.WebSocket = extraWindow.WebSocket;
    ctx.window.WebSocket = extraWindow.WebSocket;
  }
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/qr.js', 'utf8'), ctx);
  return ctx.window.ChirootQR;
}

const drain = async (n = 12) => {
  for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r));
};

function makeEl(extra) {
  const listeners = {};
  const classSet = new Set();
  const attrs = {};
  const el = Object.assign({
    id: '',
    value: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    disabled: false,
    className: '',
    dataset: {},
    style: {},
    files: [],
    classList: {
      add: (...cs) => cs.forEach(c => classSet.add(c)),
      remove: (...cs) => cs.forEach(c => classSet.delete(c)),
      toggle: (c, force) => {
        const on = force === undefined ? !classSet.has(c) : !!force;
        if (on) classSet.add(c); else classSet.delete(c);
        return on;
      },
      contains: c => classSet.has(c)
    },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: k => (k in attrs ? attrs[k] : null),
    removeAttribute: k => { delete attrs[k]; },
    addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
    querySelectorAll: () => [],
    querySelector: () => null,
    closest: () => null,
    focus() {},
    showModal() { el.open = true; },
    close() { el.open = false; },
    click() { (listeners.click || []).forEach(fn => fn({ preventDefault() {}, stopPropagation() {}, target: el })); },
    _listeners: listeners,
    _attrs: attrs
  }, extra);
  return el;
}

/* =========================================================================
   1. js/qr.js — Codec, Parser, SHA-256, Device Detection, Realtime Client
   ========================================================================= */

test('ChirootQR encodes a login URL into a QR matrix/SVG and decodes rasterized RGBA pixels back identically', () => {
  const QR = loadChirootQR();
  const sessionId = 'a1b2c3d4-e5f6-4789-abcd-ef0123456789';
  const scanCode = QR.randomSecret(24);
  const url = QR.buildQrUrl(sessionId, scanCode, 'https://chiroot.app/sub/welcome.html?foo=1');
  assert.equal(url, 'https://chiroot.app/sub/Main.html?qr=' + encodeURIComponent(sessionId + '.' + scanCode) + '#/settings');

  const svg = QR.encodeSvg(url, { margin: 3 });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /<path d="M/);

  // Rasterize matrix into RGBA ImageData and verify jsQR decodes the exact URL
  const { size: count, rows: modules } = QR.encodeMatrix(url, 'M');
  const scale = 6;
  const margin = 4;
  const dim = (count + margin * 2) * scale;
  const rgba = new Uint8ClampedArray(dim * dim * 4);
  rgba.fill(255);
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (!modules[r][c]) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const idx = (((r + margin) * scale + dy) * dim + ((c + margin) * scale + dx)) * 4;
          rgba[idx] = 0;
          rgba[idx + 1] = 0;
          rgba[idx + 2] = 0;
          rgba[idx + 3] = 255;
        }
      }
    }
  }
  const decoded = QR.decodeImageData(rgba, dim, dim);
  assert.equal(decoded, url);

  const parsed = QR.parseQrPayload(decoded);
  assert.equal(parsed.sessionId, sessionId);
  assert.equal(parsed.scanCode, scanCode);
});

test('ChirootQR.parseQrPayload accepts valid QR URLs/tokens and rejects untrusted or malformed payloads', () => {
  const QR = loadChirootQR();
  const id = '12345678-9abc-4def-8123-456789abcdef';
  const code = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd';

  assert.deepEqual(
    { ...QR.parseQrPayload('https://chiroot.app/welcome.html?qr=' + id + '.' + code) },
    { sessionId: id, scanCode: code }
  );
  assert.deepEqual(
    { ...QR.parseQrPayload('https://chiroot.app/Main.html?qr=' + id + '.' + code + '#/settings') },
    { sessionId: id, scanCode: code }
  );
  assert.deepEqual(
    { ...QR.parseQrPayload('chiroot://qr-login?s=' + id + '&c=' + code) },
    { sessionId: id, scanCode: code }
  );
  assert.deepEqual(
    { ...QR.parseQrPayload('chiroot-qr:v1:' + id + ':' + code) },
    { sessionId: id, scanCode: code }
  );
  assert.deepEqual(
    { ...QR.parseQrPayload(id + '.' + code) },
    { sessionId: id, scanCode: code }
  );

  // Rejections
  assert.equal(QR.parseQrPayload(''), null);
  assert.equal(QR.parseQrPayload('https://evil.example/phish'), null);
  assert.equal(QR.parseQrPayload('not-a-uuid.' + code), null);
  assert.equal(QR.parseQrPayload(id + '.too_short'), null);
  assert.equal(QR.parseQrPayload('javascript:alert(1)'), null);
});

test('ChirootQR.sha256Hex matches Node crypto SHA-256 and detectDeviceLabel identifies Chiroot TV & common platforms', async () => {
  const QR = loadChirootQR();
  const sample = 'chiroot-qr-secret-check-2026';
  const expected = crypto.createHash('sha256').update(sample).digest('hex');
  assert.equal(await QR.sha256Hex(sample), expected);

  assert.equal(QR.detectDeviceLabel('ChirootTV/1.0 (Android 13)'), 'Chiroot TV');
  assert.equal(QR.detectDeviceLabel('Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0)'), 'Chiroot TV / Smart TV');
  assert.equal(QR.detectDeviceLabel('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/124.0'), 'Android · Chrome');
  assert.equal(QR.detectDeviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Safari/604.1'), 'iPhone / iPad · Safari');
  assert.equal(QR.detectDeviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/124.0'), 'Windows PC · Edge');
});

test('ChirootQR.subscribeSession joins Supabase Realtime postgres_changes and forwards session row updates', () => {
  const sockets = [];
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
    }
    send(msg) { this.sent.push(JSON.parse(msg)); }
    close() { this.readyState = 3; if (this.onclose) this.onclose(); }
  }

  const QR = loadChirootQR({ WebSocket: FakeWebSocket });
  const statuses = [];
  const sid = '11111111-2222-4333-8444-555555555555';
  const sub = QR.subscribeSession(
    'https://astuagdezahmuuwjoghf.supabase.co',
    'sb_pub_test',
    sid,
    (st, rec) => statuses.push({ st, id: rec.id })
  );

  assert.equal(sockets.length, 1);
  assert.match(sockets[0].url, /^wss:\/\/astuagdezahmuuwjoghf\.supabase\.co\/realtime\/v1\/websocket\?apikey=sb_pub_test&vsn=1\.0\.0$/);

  sockets[0].readyState = 1;
  sockets[0].onopen();
  assert.equal(sockets[0].sent.length, 1);
  assert.equal(sockets[0].sent[0].event, 'phx_join');
  assert.equal(
    sockets[0].sent[0].payload.config.postgres_changes[0].filter,
    'id=eq.' + sid
  );

  sockets[0].onmessage({
    data: JSON.stringify({
      topic: 'realtime:qr-login-' + sid,
      event: 'postgres_changes',
      payload: { data: { record: { id: sid, status: 'approved' } } }
    })
  });

  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].st, 'approved');
  assert.equal(statuses[0].id, sid);

  sub.close();
  assert.equal(sockets[0].readyState, 3);
});

/* =========================================================================
   2. welcome.html & js/welcome.js — QR Login Below Google Login
   ========================================================================= */

test('welcome.html places #wl-qr directly below #wl-google, renders containerless tutorial steps, and removes legacy footer note', () => {
  const html = fs.readFileSync('welcome.html', 'utf8');
  assert.match(html, /connect-src[^"]*wss:\/\/astuagdezahmuuwjoghf\.supabase\.co/);
  assert.match(html, /<script src="js\/qr\.js" defer><\/script>\s*<script src="js\/welcome\.js" defer><\/script>/);

  const googleIdx = html.indexOf('id="wl-google"');
  const qrIdx = html.indexOf('id="wl-qr"');
  const signupIdx = html.indexOf('id="wl-signup"');
  assert.ok(googleIdx > 0 && qrIdx > googleIdx && signupIdx > qrIdx, '#wl-qr sits directly below #wl-google and above Daftar');
  assert.match(html, /id="wl-qr-modal"/);
  assert.match(html, /id="wl-qr-pair"/);
  assert.match(html, /class="qr-steps-heading"/);

  // Tutorial steps must NOT have a container/box background or border
  const stepsCss = html.match(/\.qr-steps\s*\{[^}]*\}/);
  assert.ok(stepsCss, '.qr-steps CSS exists');
  assert.doesNotMatch(stepsCss[0], /background\s*:/);
  assert.doesNotMatch(stepsCss[0], /border\s*:/);

  // Old footer info note below the tutorial is removed
  assert.doesNotMatch(html, /Sesi dienkripsi sekali[- ]pakai/i);
  assert.doesNotMatch(html, /qr-security-note/);
});

function setupWelcomeQr(opts) {
  opts = opts || {};
  const QR = loadChirootQR({ navigator: { userAgent: 'ChirootTV/1.0 (Android 13)' } });
  let rtCallback = null;
  let closedRt = false;
  QR.subscribeSession = (_url, _key, _sid, onStatus) => {
    rtCallback = onStatus;
    return { close() { closedRt = true; } };
  };

  const els = {};
  const getEl = id => els[id] || (els[id] = makeEl({ id }));

  const store = Object.assign({}, opts.store);
  const keyForAccount = id => 'chiroot_auth_account_v1:' + encodeURIComponent(String(id));
  const authStorage = {
    OAUTH_TRANSACTION_QUERY: 'chiroot_oauth_tx',
    activeUserId: () => String(store.chiroot_active_account_v1 || ''),
    readSession() {
      const id = String(store.chiroot_active_account_v1 || '');
      let raw = id && store[keyForAccount(id)] ? JSON.parse(store[keyForAccount(id)]) : null;
      if (!raw && !id && store.chiroot_auth_v1) {
        raw = JSON.parse(store.chiroot_auth_v1);
        if (raw && raw.user && raw.user.id) {
          store[keyForAccount(raw.user.id)] = JSON.stringify(raw);
          store.chiroot_active_account_v1 = String(raw.user.id);
          delete store.chiroot_auth_v1;
        }
      }
      return raw;
    },
    writeSession(session, options) {
      const id = String((options && options.userId) || (session.user && session.user.id) || '');
      if (!id || !session.refresh_token) return false;
      store[keyForAccount(id)] = JSON.stringify(session);
      if (!options || options.activate !== false) store.chiroot_active_account_v1 = id;
      return true;
    }
  };
  const replaced = [];
  const assigned = [];
  const fetchCalls = [];

  const vmCrypto = {
    getRandomValues(arr) {
      const tmp = new Uint8Array(arr.length);
      globalThis.crypto.getRandomValues(tmp);
      for (let i = 0; i < tmp.length; i++) arr[i] = tmp[i];
      return arr;
    },
    subtle: {
      digest(alg, data) {
        const copy = new Uint8Array(data.length);
        for (let i = 0; i < data.length; i++) copy[i] = data[i];
        return globalThis.crypto.subtle.digest(alg, copy);
      }
    }
  };

  const ctx = {
    window: null,
    history: { replaceState() {} },
    navigator: { userAgent: 'ChirootTV/1.0 (Android 13)' },
    crypto: vmCrypto,
    btoa: globalThis.btoa,
    atob: globalThis.atob,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    document: {
      readyState: 'complete',
      getElementById: getEl,
      addEventListener() {}
    },
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: async (url, init) => {
      const body = init && init.body ? JSON.parse(init.body) : null;
      fetchCalls.push({ url: String(url), method: (init && init.method) || 'GET', headers: init && init.headers, body });
      if (opts.onFetch) return opts.onFetch(String(url), body, init);
      throw new Error('unexpected fetch: ' + url);
    },
    URL,
    URLSearchParams,
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {}
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.ChirootAuthStorage = authStorage;
  ctx.ChirootQR = QR;
  ctx.window.location = {
    href: opts.href || 'https://chiroot.app/welcome.html',
    origin: 'https://chiroot.app',
    pathname: '/welcome.html',
    search: opts.search || '',
    hash: opts.hash || '',
    replace: u => replaced.push(u),
    assign: u => assigned.push(u)
  };
  ctx.location = ctx.window.location;
  ctx.window.addEventListener = () => {};

  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/welcome.js', 'utf8'), ctx);
  return {
    els,
    getEl,
    store,
    replaced,
    assigned,
    fetchCalls,
    triggerRealtime: status => rtCallback && rtCallback(status),
    isUnsubscribed: () => closedRt
  };
}

test('welcome.js QR login flow creates session, renders QR + pair_code, reacts to Realtime approval, claims Magic Link OTP, and signs in', async () => {
  let savedClaimHash = '';
  const sessionId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const scanCode = 'ScanCodeSecret1234567890abcdefghijklmnop';

  const env = setupWelcomeQr({
    search: '?song=song-77',
    onFetch: async (url, body, init) => {
      if (url.endsWith('/rest/v1/rpc/qr_login_client_create')) {
        assert.ok(init && init.headers && init.headers.apikey, 'PostgREST apikey header sent');
        assert.match(String(init.headers.Authorization || ''), /^Bearer /, 'PostgREST Bearer header sent');
        savedClaimHash = body.p_claim_secret_hash;
        assert.equal(savedClaimHash.length, 64, 'SHA-256 hex hash sent, never raw claim_secret');
        assert.equal(body.p_device_label, 'Chiroot TV');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            session_id: sessionId,
            scan_code: scanCode,
            pair_code: 'K7M9',
            expires_at: new Date(Date.now() + 180000).toISOString()
          })
        };
      }
      if (url.endsWith('/rest/v1/rpc/qr_login_client_claim')) {
        const actualHash = crypto.createHash('sha256').update(body.p_claim_secret).digest('hex');
        assert.equal(actualHash, savedClaimHash, 'claim proves ownership of the original claim_secret');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            status: 'claimed',
            token_hash: 'otp_token_hash_xyz',
            email: 'tvuser@chiroot.dev'
          })
        };
      }
      if (url.endsWith('/auth/v1/verify')) {
        assert.deepEqual(body, { type: 'magiclink', token_hash: 'otp_token_hash_xyz' });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: 'jwt-access-tv',
            refresh_token: 'jwt-refresh-tv',
            expires_in: 3600,
            token_type: 'bearer',
            user: { id: 'user-tv-1', email: 'tvuser@chiroot.dev' }
          })
        };
      }
      throw new Error('Unexpected URL: ' + url);
    }
  });

  // Click "Masuk dengan QR Code" below Google button
  env.getEl('wl-qr').click();
  await drain();

  assert.equal(env.getEl('wl-qr-modal').classList.contains('open'), true, 'QR modal opened');
  assert.match(env.getEl('wl-qr-box').innerHTML, /<svg /, 'QR code SVG rendered');
  assert.equal(env.getEl('wl-qr-pair').textContent, 'K7M9', '4-char pair code displayed');

  // Approving device approves -> Supabase Realtime pushes status = approved
  env.triggerRealtime('approved');
  await drain(20);

  assert.equal(env.isUnsubscribed(), true, 'Realtime channel cleaned up on claim');
  const stored = JSON.parse(env.store['chiroot_auth_account_v1:user-tv-1']);
  assert.equal(stored.access_token, 'jwt-access-tv');
  assert.equal(stored.user.id, 'user-tv-1');
  assert.equal(env.store.chiroot_active_account_v1, 'user-tv-1');
  assert.equal(env.store.chiroot_auth_v1, undefined, 'QR login does not write a shared session');
  assert.deepEqual(env.replaced, ['Main.html?song=song-77'], 'automatically signed in and preserved ?song= deep link');
});

test('welcome.html?qr=... forwards already-logged-in scanner straight to Main.html?qr=...#/settings', () => {
  const qrParam = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.ScanCodeSecret1234567890abcdefghijklmnop';
  const env = setupWelcomeQr({
    href: 'https://chiroot.app/welcome.html?qr=' + qrParam,
    search: '?qr=' + qrParam,
    store: {
      chiroot_active_account_v1: 'u1',
      'chiroot_auth_account_v1:u1': JSON.stringify({
        access_token: 'valid-tok',
        refresh_token: 'refresh-u1',
        user: { id: 'u1', email: 'u1@chiroot.dev' },
        expires_at: Date.now() + 600000
      })
    }
  });
  assert.deepEqual(env.replaced, ['Main.html?qr=' + qrParam + '#/settings']);
});

/* =========================================================================
   3. Main.html & js/app.js — Settings Subpage & Camera QR Scanner
   ========================================================================= */

function setupAppSettingsScanner(opts) {
  opts = opts || {};
  const QR = loadChirootQR();
  const qrPayload = opts.decodedQr || '';
  QR.decodeImageData = () => qrPayload;

  const els = {};
  const getEl = id => els[id] || (els[id] = makeEl({ id }));
  const tabs = ['account', 'personalization', 'data', 'tentang'].map(id => {
    const tab = getEl('st-tab-' + id);
    tab.setAttribute('aria-controls', 'st-panel-' + id);
    return tab;
  });
  getEl('st-tabs').querySelectorAll = () => tabs;
  getEl('qr-scanner-panel').hidden = true;
  getEl('qr-approve-card').hidden = true;
  getEl('qr-video').readyState = 4;
  getEl('qr-video').videoWidth = 640;
  getEl('qr-video').videoHeight = 480;
  getEl('qr-video').play = async () => {};
  getEl('qr-video').pause = () => {};
  getEl('qr-canvas').getContext = () => ({
    drawImage() {},
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) })
  });

  const views = ['home', 'discover', 'songs', 'liked', 'playlists', 'playlist', 'settings'].map(v =>
    makeEl({ id: 'view-' + v, dataset: { view: v } })
  );
  const navButtons = ['home', 'discover', 'songs', 'playlists', 'settings'].map(r => {
    const b = makeEl({ dataset: { route: r } });
    b.setAttribute('data-route', r);
    return b;
  });

  let trackStoppedCount = 0;
  const fakeStream = {
    getTracks: () => [{ stop: () => { trackStoppedCount++; } }]
  };

  let rafCb = null;
  const winListeners = {};
  const docListeners = {};
  const apiCalls = [];
  const toasts = [];
  const replacedStates = [];

  const locationObj = {
    href: opts.href || 'https://chiroot.app/Main.html#/home',
    origin: 'https://chiroot.app',
    pathname: '/Main.html',
    search: opts.search || '',
    hash: opts.hash || '#/home',
    replace() {}
  };

  const ctx = {
    window: null,
    document: {
      hidden: false,
      body: makeEl({ tagName: 'BODY' }),
      documentElement: makeEl({ style: {} }),
      getElementById: getEl,
      querySelector: () => null,
      querySelectorAll: sel => {
        if (sel === '.app-view') return views;
        if (sel === '[data-route]') return navButtons;
        return [];
      },
      addEventListener: (ev, fn) => { (docListeners[ev] = docListeners[ev] || []).push(fn); }
    },
    navigator: {
      mediaDevices: {
        getUserMedia: opts.getUserMedia || (async () => fakeStream)
      }
    },
    history: {
      replaceState: (_s, _t, url) => replacedStates.push(url)
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ChirootQR: QR,
    ChirootProfileView: {
      renderAccount(profile, email) {
        getEl('st-profile-name').textContent = profile.display_name;
        getEl('st-profile-email').textContent = email;
      },
      picture() {}
    },
    ChirootAuth: {
      session: { access_token: 'scanner-jwt', user: { id: 'scanner-u1', email: 'scanner@chiroot.dev' } },
      profile: { id: 'scanner-u1', display_name: 'Arlando' },
      isAuthed: () => true,
      waitReady: () => Promise.resolve(true)
    },
    caBase: () => 'https://astuagdezahmuuwjoghf.supabase.co',
    caApiKey: () => 'sb_pub',
    caApiCall: async () => [],
    caFetch: async (url, init) => {
      const body = init && init.body ? JSON.parse(init.body) : null;
      const rpcMatch = String(url).match(/\/rest\/v1\/rpc\/(qr_login_client_[a-z_]+)$/);
      apiCalls.push({ url: String(url), rpc: rpcMatch ? rpcMatch[1] : '', body });
      if (opts.onQrRpc && rpcMatch) {
        const resData = await opts.onQrRpc(rpcMatch[1], body);
        return { ok: true, status: 200, json: async () => resData };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
    showToast: msg => toasts.push(msg),
    audio: makeEl({ id: 'audio' }),
    tracks: [],
    currentIndex: -1,
    playQueue: [],
    loadTrack() {},
    saveState() {},
    renderPlaylist() {},
    URL,
    URLSearchParams,
    MutationObserver: class { observe() {} },
    requestAnimationFrame: cb => { rafCb = cb; return 1; },
    cancelAnimationFrame: () => { rafCb = null; },
    setTimeout,
    clearTimeout,
    console: { warn() {}, error() {}, log() {} }
  };
  ctx.window = ctx;
  ctx.window.location = locationObj;
  ctx.location = locationObj;
  ctx.window.scrollTo = () => {};
  ctx.window.addEventListener = (ev, fn) => { (winListeners[ev] = winListeners[ev] || []).push(fn); };

  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/app.js', 'utf8'), ctx);

  return {
    els,
    getEl,
    views,
    navButtons,
    locationObj,
    winListeners,
    apiCalls,
    toasts,
    replacedStates,
    runScanFrame: ts => { if (rafCb) rafCb(ts); },
    getTrackStoppedCount: () => trackStoppedCount,
    navigateTo: hash => {
      locationObj.hash = hash;
      (winListeners.hashchange || []).forEach(fn => fn());
    }
  };
}

test('Main.html #/settings subpage switches views in-app, scans QR via camera, shows pair_code confirmation, and approves login', async () => {
  const sessionId = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
  const scanCode = 'CameraScannedSecretCode_0123456789abcdef';
  const qrUrl = 'https://chiroot.app/Main.html?qr=' + sessionId + '.' + scanCode + '#/settings';

  const app = setupAppSettingsScanner({
    decodedQr: qrUrl,
    onQrRpc: async (rpc, body) => {
      if (rpc === 'qr_login_client_inspect') {
        assert.equal(body.p_session_id, sessionId);
        assert.equal(body.p_scan_code, scanCode);
        return { ok: true, status: 'scanned', pair_code: 'W4R8', device_label: 'Chiroot TV', account_email: 'scanner@chiroot.dev' };
      }
      if (rpc === 'qr_login_client_approve') {
        assert.equal(body.p_session_id, sessionId);
        assert.equal(body.p_scan_code, scanCode);
        return { ok: true, status: 'approved', device_label: 'Chiroot TV' };
      }
      throw new Error('Unexpected RPC: ' + rpc);
    }
  });

  // Navigate to #/settings subpage
  app.navigateTo('#/settings');
  const settingsView = app.views.find(v => v.dataset.view === 'settings');
  const homeView = app.views.find(v => v.dataset.view === 'home');
  const settingsNav = app.navButtons.find(b => b.getAttribute('data-route') === 'settings');
  assert.equal(settingsView.classList.contains('active'), true, '#/settings subpage is active');
  assert.equal(homeView.classList.contains('active'), false, '#/home is hidden');
  assert.equal(settingsNav.classList.contains('active'), true, 'Settings navbar button highlighted');
  assert.equal(app.getEl('st-profile-name').textContent, 'Arlando');
  assert.equal(app.getEl('st-profile-email').textContent, 'scanner@chiroot.dev');

  // Click "Buka Kamera untuk Scan"
  app.getEl('btn-qr-scan-open').click();
  await drain();
  assert.equal(app.getEl('qr-scanner-panel').hidden, false, 'camera viewfinder opened');

  // Simulate one video frame decoded by camera loop
  app.runScanFrame(500);
  await drain();

  assert.equal(app.getTrackStoppedCount(), 1, 'camera MediaStream stopped immediately upon valid QR scan');
  assert.equal(app.getEl('qr-scanner-panel').hidden, true, 'camera panel closed to show confirmation');
  assert.equal(app.getEl('qr-approve-card').hidden, false, 'security confirmation card shown');
  assert.equal(app.getEl('qr-approve-device').textContent, 'Chiroot TV');
  assert.equal(app.getEl('qr-approve-pair').textContent, 'W4R8');
  assert.equal(app.getEl('qr-approve-account').textContent, 'scanner@chiroot.dev');

  // Approve login
  app.getEl('btn-qr-approve').click();
  await drain();

  assert.equal(app.apiCalls.length, 2);
  assert.equal(app.apiCalls[0].rpc, 'qr_login_client_inspect');
  assert.equal(app.apiCalls[1].rpc, 'qr_login_client_approve');
  assert.equal(app.getEl('qr-approve-card').hidden, true);
  assert.ok(app.toasts.includes('Login QR disetujui ✓'));
  assert.match(app.getEl('qr-scan-status').textContent, /Berhasil! Chiroot TV/);
});

test('Settings keeps one active page, stops the scanner when leaving Akun and reopens on Akun', async () => {
  const app = setupAppSettingsScanner({ hash: '#/settings' });
  const assertSelected = selected => {
    for (const id of ['account', 'personalization', 'data', 'tentang']) {
      const tab = app.getEl('st-tab-' + id);
      assert.equal(tab.getAttribute('aria-selected'), String(id === selected));
      assert.equal(tab.classList.contains('is-active'), id === selected);
      assert.equal(tab.tabIndex, id === selected ? 0 : -1);
      assert.equal(app.getEl('st-panel-' + id).hidden, id !== selected);
    }
  };
  assertSelected('account');
  app.getEl('btn-qr-scan-open').click();
  await drain();
  app.getEl('st-tab-personalization').click();
  assert.equal(app.getTrackStoppedCount(), 1);
  assertSelected('personalization');
  app.getEl('st-tab-personalization')._listeners.keydown[0]({ key: 'ArrowRight', preventDefault() {} });
  assertSelected('data');
  app.getEl('st-tab-tentang').click();
  assertSelected('tentang');
  app.navigateTo('#/home');
  app.navigateTo('#/settings');
  assertSelected('account');
});

test('late camera permission cannot reopen a canceled scan after switching pages', async () => {
  let resolve, stopped = 0;
  const pending = new Promise(r => { resolve = r; });
  const app = setupAppSettingsScanner({ hash: '#/settings', getUserMedia: () => pending });
  app.getEl('btn-qr-scan-open').click();
  app.getEl('st-tab-data').click();
  app.getEl('st-tab-account').click();
  resolve({ getTracks: () => [{ stop: () => stopped++ }] });
  await drain();
  assert.equal(stopped, 1);
  assert.equal(app.getEl('qr-scanner-panel').hidden, true);
});

test('leaving #/settings subpage stops an active camera stream and deep-link ?qr= auto-opens Settings approval', async () => {
  const sessionId = 'cccccccc-dddd-4eee-8fff-000000000000';
  const scanCode = 'DeepLinkScannedSecretCode_0123456789abcd';

  const app = setupAppSettingsScanner({
    href: 'https://chiroot.app/Main.html?qr=' + sessionId + '.' + scanCode,
    search: '?qr=' + sessionId + '.' + scanCode,
    hash: '',
    onQrRpc: async rpc => ({
      ok: true,
      status: rpc === 'qr_login_client_cancel' ? 'cancelled' : 'scanned',
      pair_code: 'Z3X2',
      device_label: 'Windows PC'
    })
  });

  await drain();
  assert.equal(app.replacedStates.length, 1, '?qr= removed from URL history immediately');
  assert.ok(!app.replacedStates[0].includes('qr='), 'secret scan_code stripped from address bar');
  assert.equal(app.locationObj.hash, '#/settings', 'automatically routed to #/settings subpage');
  assert.equal(app.getEl('qr-approve-card').hidden, false, 'auto-inspected deep-linked QR session');
  assert.equal(app.getEl('qr-approve-pair').textContent, 'Z3X2');

  // Reject button cancels session
  app.getEl('btn-qr-reject').click();
  await drain();
  assert.equal(app.apiCalls[app.apiCalls.length - 1].rpc, 'qr_login_client_cancel');

  // Start camera, then navigate to #/discover -> camera stops automatically
  app.getEl('btn-qr-scan-open').click();
  await drain();
  assert.equal(app.getEl('qr-scanner-panel').hidden, false);
  app.navigateTo('#/discover');
  assert.equal(app.getTrackStoppedCount(), 1, 'camera stopped when navigating away from #/settings');
});

/* =========================================================================
   4. Backend Migration & PostgREST RPC Security Invariants
   ========================================================================= */

test('Supabase QR login migrations enforce hashed secrets, Realtime publication, RLS isolation, and GoTrue one-time tokens', () => {
  const sql = fs.readFileSync('supabase/migrations/20261201150000_chiroot_qr_login.sql', 'utf8');
  assert.match(sql, /create table if not exists public\.qr_login_sessions/i);
  assert.match(sql, /create table if not exists public\.qr_login_secrets/i);
  assert.match(sql, /alter table public\.qr_login_sessions enable row level security/i);
  assert.match(sql, /alter table public\.qr_login_secrets enable row level security/i);
  assert.match(sql, /revoke all on public\.qr_login_secrets from public, anon, authenticated/i);
  assert.match(sql, /alter publication supabase_realtime add table public\.qr_login_sessions/i);

  const clientRpcSql = fs.readFileSync('supabase/migrations/20261201180000_chiroot_qr_login_client_rpcs.sql', 'utf8');
  assert.match(clientRpcSql, /create or replace function public\.qr_login_client_create/i);
  assert.match(clientRpcSql, /create or replace function public\.qr_login_client_inspect/i);
  assert.match(clientRpcSql, /create or replace function public\.qr_login_client_approve/i);
  assert.match(clientRpcSql, /create or replace function public\.qr_login_client_claim/i);
  assert.match(clientRpcSql, /create or replace function public\.qr_login_client_cancel/i);
  assert.match(clientRpcSql, /revoke all on function public\.qr_login_client_inspect\(uuid, text\) from public, anon/i);
  assert.match(clientRpcSql, /revoke all on function public\.qr_login_client_approve\(uuid, text\) from public, anon/i);
  assert.match(clientRpcSql, /insert into auth\.one_time_tokens/i);
});
