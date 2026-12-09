const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('Main.html', 'utf8');
const app = fs.readFileSync('js/app.js', 'utf8');

const declaredIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));

/* app.js is a single top-level IIFE, so one unguarded `$('gone-id').something`
   aborts the whole module and leaves every view dead behind a closed gate.
   That is exactly how the Discover search box removal broke the app. */
/* Only load-time statements are fatal: app.js is one IIFE, so a throw while it
   is being evaluated skips every binding after it. Statements inside a function
   body can only throw when that function runs, and those already guard their
   optional elements. The file indents module-body statements by exactly two
   spaces, so that is what identifies a top-level binding. */
function riskyReferences(source) {
  const hits = [];
  for (const m of source.matchAll(/\$\('([^']+)'\)(\s*\.)/g)) {
    const id = m[1];
    if (declaredIds.has(id)) continue;
    const lineStart = source.lastIndexOf('\n', m.index) + 1;
    const indent = m.index - lineStart;
    if (indent !== 2) continue;
    hits.push({ id, index: m.index });
  }
  return hits;
}

test('every element app.js reaches into unguarded exists in the markup', () => {
  const hits = riskyReferences(app);
  const detail = hits.map(h => {
    const line = app.slice(0, h.index).split('\n').length;
    return `js/app.js:${line} #${h.id}`;
  });
  assert.deepEqual(detail, [], 'these ids are dereferenced but never declared in Main.html');
});

test('ids that app.js creates at runtime are not treated as markup', () => {
  // `liked-retry` is injected by the likes error state, so it may be absent from
  // the static markup as long as the renderer still creates it.
  if (declaredIds.has('liked-retry')) return;
  assert.ok(app.includes('id="liked-retry"'), 'the element is still created by the renderer');
});

test('the removed Discover search box is not wired unguarded', () => {
  assert.ok(!declaredIds.has('disc-search'), 'the redesigned Discover has no search box');
  const unguarded = /\n {2}\$\('disc-search'\)\.addEventListener/.test(app);
  assert.ok(!unguarded, 'binding directly to #disc-search throws at load and kills the module');
  assert.ok(!app.includes("on('disc-search'"), 'no handler is bound to the retired control at all');
});

test('app.js loads to completion against the real markup', () => {
  // Boot the module with a DOM stub that knows only the ids Main.html declares,
  // mirroring a browser where a stale id returns null.
  const vm = require('node:vm');
  const element = () => ({
    hidden: false, value: '', textContent: '', innerHTML: '', checked: false, dataset: {},
    style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, appendChild() {}, remove() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, closest: () => null,
    querySelector: () => null, querySelectorAll: () => [], focus() {}, blur() {}, click() {},
    scrollTo() {}, offsetWidth: 0, offsetHeight: 0, children: [], parentNode: null, files: null, options: [],
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 })
  });
  const cache = new Map();
  const getElementById = id => {
    if (!declaredIds.has(id)) return null;
    if (!cache.has(id)) cache.set(id, element());
    return cache.get(id);
  };
  const noop = () => {};
  const sandbox = {
    console,
    document: { getElementById, querySelector: () => null, querySelectorAll: () => [], addEventListener: noop, removeEventListener: noop, createElement: element, body: element(), documentElement: element(), readyState: 'complete', cookie: '', title: '' },
    window: { addEventListener: noop, removeEventListener: noop, scrollTo: noop, location: { hash: '#/discover', pathname: '/Main.html', href: 'http://x/Main.html', search: '' }, setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame: f => f(), matchMedia: () => ({ matches: false, addEventListener: noop, addListener: noop }), localStorage: { getItem: () => null, setItem: noop, removeItem: noop }, dispatchEvent: noop, CustomEvent: function () {}, crypto: { randomUUID: () => 'uuid' } },
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop, key: () => null, length: 0 },
    navigator: { userAgent: 'node', clipboard: { writeText: async () => {} } },
    location: { hash: '#/discover', pathname: '/Main.html', href: 'http://x/Main.html', search: '' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: async () => ({ ok: true, status: 200, json: async () => [], text: async () => '', headers: { get: () => null } }),
    requestAnimationFrame: f => f(), matchMedia: () => ({ matches: false, addEventListener: noop, addListener: noop }),
    CustomEvent: function () {}, Event: function () {},
    MutationObserver: function () { this.observe = noop; this.disconnect = noop; },
    IntersectionObserver: function () { this.observe = noop; this.disconnect = noop; },
    Audio: function () { return { play: async () => {}, pause: noop, addEventListener: noop, removeEventListener: noop, load: noop }; },
    Image: function () { return { addEventListener: noop, set src(v) {} }; },
    XMLHttpRequest: function () { return { open: noop, send: noop, setRequestHeader: noop, addEventListener: noop, upload: {} }; },
    alert: noop, confirm: () => true, prompt: () => null, crypto: { randomUUID: () => 'uuid' },
    ChirootAuth: { session: { access_token: 'tok', user: { id: 'u1', email: 'a@b.c', user_metadata: { full_name: 'T' } } }, onSignedIn: null },
    caBase: () => 'https://supabase.test', caApiKey: () => 'key',
    audio: element(), tracks: [], playQueue: [], queueIndex: -1, currentIndex: -1, currentTrack: null, volume: 1, repeat: 0, shuffle: false
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.location = sandbox.location;
  sandbox.window.localStorage = sandbox.localStorage;
  sandbox.window.navigator = sandbox.navigator;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox.window;
  vm.createContext(sandbox);
  assert.doesNotThrow(() => vm.runInContext(app, sandbox, { filename: 'app.js' }),
    'a throw here means part of the UI never receives its handlers');
});

/* ------------------------- login gate integrity ------------------------- */

const main = html;
const switcher = fs.readFileSync('js/account-switcher.js', 'utf8');

test('a half-finished signup keeps the login gate visible', () => {
  /* The onboarding form is mandatory when a Google session has no profile.
     Hiding the gate there left a visitor with a closed overlay, no way back to
     sign-in, and an app that looked like it had skipped the login. */
  const i = main.indexOf('caOpenOnboarding();');
  assert.ok(i > -1, 'onboarding is still offered');
  const after = main.slice(i, i + 220);
  assert.match(after, /caGateShow\('register'\)/, 'the gate stays up behind the form');
  assert.ok(!/caGateHide\(\);\s*caOpenOnboarding\(\)/.test(main), 'the gate is never closed before onboarding');
});

test('the login fallback navigates this tab instead of reloading the app', () => {
  assert.match(switcher, /window\.location\.assign\(url\)/, 'assign keeps the page in the same tab');
  assert.match(switcher, /caShowLoginFallback/);
  assert.ok(!/window\.location\.replace\(caLoginFallbackUrl\(message\)\)/.test(switcher),
    'replace() reloaded the whole app and could strand a broken boot');
});
