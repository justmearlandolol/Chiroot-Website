const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('Main.html', 'utf8');

function cut(source, start, end) {
  const i = source.indexOf(start);
  const j = source.indexOf(end);
  assert.ok(i > -1 && j > i, 'slice markers: ' + start);
  return source.slice(i, j);
}

/* Minimal DOM good enough for the prompt: elements remember listeners so the
   test can drive submit/cancel like a browser would. */
function makeDoc() {
  const nodes = Object.create(null);
  const el = id => {
    const listeners = Object.create(null);
    return {
      id, hidden: true, disabled: false, setAttribute() {}, value: '', textContent: '', innerHTML: '',
      classList: {
        set: new Set(),
        add(c) { this.set.add(c); },
        remove(c) { this.set.delete(c); },
        contains(c) { return this.set.has(c); }
      },
      addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
      removeEventListener(t, fn) { listeners[t] = (listeners[t] || []).filter(f => f !== fn); },
      fire(t, ev) { (listeners[t] || []).slice().forEach(fn => fn(ev || { preventDefault() {} })); },
      focus() {},
      /* caRender2fa() fills the factor name and the error line through
         querySelector, so the stub has to answer those two selectors. */
      querySelector(sel) {
        if (sel === '[data-ca-2fa-factor]') return (nodes['ca-2fa-factor'] = nodes['ca-2fa-factor'] || el('ca-2fa-factor'));
        if (sel === '[data-ca-2fa-error]') return (nodes['ca-2fa-error'] = nodes['ca-2fa-error'] || el('ca-2fa-error'));
        return el(sel);
      }
    };
  };
  return {
    nodes,
    getElementById(id) {
      if (!(id in nodes)) nodes[id] = el(id);
      return nodes[id];
    },
    addEventListener() {}, removeEventListener() {}
  };
}

/* Build a JWT-shaped token so the aal claim can be read without a crypto lib. */
function token(claims) {
  const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(claims) + '.sig';
}

function setup(options = {}) {
  const doc = makeDoc();
  const store = Object.create(null);
  const calls = [];
  const ctx = {
    document: doc,
    window: {},
    console,
    atob: s => Buffer.from(String(s), 'base64').toString('binary'),
    sessionStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    caBase: () => 'https://sb.test',
    caApiKey: () => 'anon-key',
    caErrorFrom: (data, fallback) => (data && (data.msg || data.message || data.error_description)) || fallback,
    caExpireMs: (value, fallback) => Number(value) || fallback,
    caSaveSession: (s) => { ctx.saved = s; return true; },
    caCaptureAuthContext: () => ({ id: ctx.ChirootAuth.session.user.id }),
    caAuthContextIsCurrent: context => ctx.ChirootAuth.session.user.id === context.id,
    caFetch: (...args) => ctx.fetch(...args),
    ChirootAuth: {
      session: {
        access_token: options.accessToken || token({ sub: 'u1', aal: 'aal1' }),
        refresh_token: 'r1',
        user: { id: 'u1', email: 'admin@chiroot.test' }
      }
    },
    caActiveUserId: () => 'u1',
    caActiveUserIdSafe: () => 'u1',
    caShowToast: null,
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/auth/v1/user')) {
        if (options.userFailure) return { ok: false, status: 401, json: async () => ({ message: 'Session expired' }) };
        return { ok: true, status: 200, json: async () => ({ id: options.userId || 'u1', factors: options.factors || [
          { id: 'f1', factor_type: 'totp', status: 'verified', friendly_name: 'iPhone' }
        ] }) };
      }
      if (url.endsWith('/challenge')) {
        return { ok: true, status: 200, json: async () => ({ id: 'ch1' }) };
      }
      if (url.endsWith('/verify')) {
        if (options.badCode) return { ok: false, status: 400, json: async () => ({ msg: 'Invalid TOTP code' }) };
        return {
          ok: true, status: 200, json: async () => ({
            access_token: token({ sub: 'u1', aal: 'aal2', exp: Math.floor(Date.now() / 1000) + 3600 }),
            refresh_token: 'r2'
          })
        };
      }
      throw new Error('unexpected fetch ' + url);
    }
  };
  // Main.html publishes the live object as window.ChirootAuth; the 2FA helpers
  // read it from there, so the harness must too.
  ctx.window.ChirootAuth = ctx.ChirootAuth;
  vm.createContext(ctx);
  const start = html.indexOf('2FA step-up state (AAL2)');
  assert.ok(start > -1, 'the 2FA helper block exists');
  const end = html.indexOf('async function caSignOutSession(session) {', start);
  assert.ok(end > start, 'the helper block is terminated');
  const code = html.slice(html.lastIndexOf('/*', start), end);
  vm.runInContext(code + '\nthis.__api = { caAdminToken, caAdminSession, caRequest2fa, caTokenAal, caAal2TokenValid };', ctx);
  return { ctx, api: ctx.__api, doc, calls, store };
}

test('a plain login is not treated as administrator-ready', () => {
  const { api } = setup();
  assert.equal(api.caTokenAal(token({ aal: 'aal1' })), 'aal1');
  assert.equal(api.caAdminToken(), '', 'no elevated token yet, so no admin token');
});

test('the step-up posts a challenge and sends the code to verify', async () => {
  const { api, doc, calls } = setup();
  const pending = api.caRequest2fa();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(doc.getElementById('ca-2fa').hidden, false, 'the prompt opens');
  assert.equal(doc.getElementById('ca-2fa-code').value, '');
  doc.getElementById('ca-2fa-code').value = '123456';
  doc.getElementById('ca-2fa-form').fire('submit');
  const ok = await pending;
  assert.equal(ok, true, 'a correct code resolves the prompt');
  assert.equal(calls.filter(c => c.url.endsWith('/verify')).length, 1);
  const body = JSON.parse(calls.find(c => c.url.endsWith('/verify')).init.body);
  assert.deepEqual(Object.keys(body).sort(), ['challenge_id', 'code']);
  assert.equal(body.challenge_id, 'ch1', 'the challenge from the server is reused');
  assert.equal(body.code, '123456');
  assert.equal(doc.getElementById('ca-2fa').hidden, true, 'the prompt closes');
});

test('after step-up the admin token is the elevated one, not the login token', async () => {
  const { api, doc } = setup();
  const pending = api.caRequest2fa();
  await new Promise(r => setTimeout(r, 20));
  doc.getElementById('ca-2fa-code').value = '654321';
  doc.getElementById('ca-2fa-form').fire('submit');
  await pending;
  const admin = api.caAdminToken();
  assert.ok(admin, 'a token is offered for admin calls');
  assert.equal(api.caTokenAal(admin), 'aal2', 'and it carries AAL2');
  assert.equal(api.caAdminSession().access_token, admin);
});

test('a wrong code keeps the prompt open, explains why, and clears the field', async () => {
  const { api, doc } = setup({ badCode: true });
  const pending = api.caRequest2fa();
  await new Promise(r => setTimeout(r, 20));
  const input = doc.getElementById('ca-2fa-code');
  input.value = '000000';
  doc.getElementById('ca-2fa-form').fire('submit');
  await new Promise(r => setTimeout(r, 30));
  const modal = doc.getElementById('ca-2fa');
  assert.equal(modal.hidden, false, 'still open');
  assert.match(doc.getElementById('ca-2fa-error').textContent, /Invalid TOTP code|salah/i);
  assert.equal(input.value, '', 'the rejected code is not left in the field');
  assert.equal(api.caAdminToken(), '', 'no admin token is fabricated');
  modal.classList.add('open');
  doc.getElementById('ca-2fa-cancel').fire('click');
  assert.equal(await pending, false, 'cancelling resolves the prompt as refused');
});

test('a code must be six digits before anything is sent', async () => {
  const { api, doc, calls } = setup();
  const pending = api.caRequest2fa();
  await new Promise(r => setTimeout(r, 20));
  doc.getElementById('ca-2fa-code').value = '12';
  doc.getElementById('ca-2fa-form').fire('submit');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.filter(c => c.url.endsWith('/verify')).length, 0, 'no request for a short code');
  assert.match(doc.getElementById('ca-2fa-error').textContent, /6 angka/);
  doc.getElementById('ca-2fa-cancel').fire('click');
  await pending;
});

test('an account with no enrolled authenticator is told so instead of a dead prompt', async () => {
  const { api, doc, calls } = setup({ factors: [] });
  await assert.rejects(api.caRequest2fa(), /Authenticator belum terdaftar/);
  assert.equal(doc.getElementById('ca-2fa').hidden, true, 'the prompt never opens');
  assert.equal(calls.filter(c => c.url.endsWith('/challenge')).length, 0);
});

test('the elevated token is never written to browser storage', async () => {
  const { api, doc, store } = setup();
  const pending = api.caRequest2fa();
  await new Promise(r => setTimeout(r, 20));
  doc.getElementById('ca-2fa-code').value = '424242';
  doc.getElementById('ca-2fa-form').fire('submit');
  await pending;
  assert.ok(api.caAdminToken(), 'elevation works for this tab');
  /* A 2FA credential must not sit on disk next to the ordinary session. */
  const written = Object.entries(store).map(([k, v]) => k + '=' + String(v).slice(0, 24));
  assert.deepEqual(written, [], 'nothing persisted: ' + written.join(', '));
});

test('elevation does not leak across accounts', async () => {
  const { api, ctx, doc } = setup();
  const pending = api.caRequest2fa();
  await new Promise(r => setTimeout(r, 20));
  doc.getElementById('ca-2fa-code').value = '999999';
  doc.getElementById('ca-2fa-form').fire('submit');
  await pending;
  assert.ok(api.caAdminToken(), 'elevated for u1');
  // Switch the active account: the old elevation must not apply to it.
  ctx.ChirootAuth.session = {
    access_token: token({ sub: 'u2', aal: 'aal1' }),
    refresh_token: 'r2',
    user: { id: 'u2', email: 'someone@else.test' }
  };
  assert.equal(api.caAdminToken(), '', 'a different user is not elevated');
});

test('Studio is no longer reachable with an A1 session', () => {
  // The gate must ask for 2FA before mounting, not just render a lock icon.
  const app = fs.readFileSync('js/app.js', 'utf8');
  assert.match(app, /function openStudioRoute\(\)/, 'a dedicated gate runner exists');
  assert.match(app, /if \(r === 'studio'\) openStudioRoute\(\)/, 'the route uses it');
  assert.ok(!/if \(r === 'studio'\) mountStudio\(\)/.test(app), 'the old unconditional mount is gone');
  assert.match(app, /window\.__chirootRequest2fa/, 'it asks for the step-up');
  const studio = fs.readFileSync('js/studio.js', 'utf8');
  assert.match(studio, /data-studio-2fa/, 'the gate offers a retry instead of a dead end');
});

test('the elevated token is what the Studio module is given', () => {
  const app = fs.readFileSync('js/app.js', 'utf8');
  const fn = cut(app, 'function studioSession() {', 'try {\n    window.addEventListener(\'chiroot:catalog-changed\'');
  assert.match(fn, /caAdminToken\(\)/, 'it looks up the 2FA token');
  assert.ok(!/return s;/.test(fn) || /var token = caAdminToken\(\)/.test(fn), 'it does not blindly return the plain session');
});

test('a caller-supplied Authorization header beats the refreshed session token', () => {
  const fetchFn = cut(html, 'async function caFetch(url, options, retried, context) {', 'function caBustUrl(url)');
  assert.match(fetchFn, /if \(!headers\['Authorization'\]\)/, 'the elevated token is not overwritten');
  const api = cut(html, 'async function caApiCall(path, method, body, options) {', 'function caBustUrl(url)');
  assert.match(api, /opts\.token/, 'caApiCall accepts an explicit token');
});

test('factors come from the authenticated user endpoint and only verified TOTP is accepted', async () => {
  const { api, calls } = setup({ factors: [
    { id: 'phone', factor_type: 'phone', status: 'verified' },
    { id: 'pending', factor_type: 'totp', status: 'unverified' }
  ] });
  await assert.rejects(api.caRequest2fa(), /Authenticator belum terdaftar/);
  assert.ok(calls.some(c => c.url.endsWith('/auth/v1/user')));
  assert.ok(!calls.some(c => c.url.endsWith('/auth/v1/factors')));
});

test('expired sessions and mismatched identities produce actionable errors', async () => {
  await assert.rejects(setup({ userFailure: true }).api.caRequest2fa(), /Session expired/);
  await assert.rejects(setup({ userId: 'someone-else' }).api.caRequest2fa(), /Identitas sesi berubah/);
});

test('the submit button works when opening the prompt again after success', async () => {
  const { api, doc } = setup();
  const first = api.caRequest2fa();
  await new Promise(r => setTimeout(r, 10));
  doc.getElementById('ca-2fa-code').value = '123456';
  doc.getElementById('ca-2fa-form').fire('submit');
  assert.equal(await first, true);
  assert.equal(doc.getElementById('ca-2fa-submit').disabled, true);
  const second = api.caRequest2fa();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(doc.getElementById('ca-2fa-submit').disabled, false);
  assert.equal(doc.getElementById('ca-2fa-submit').textContent, 'Verifikasi');
  doc.getElementById('ca-2fa-cancel').fire('click');
  assert.equal(await second, false);
});
