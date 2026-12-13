const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/consent.js', 'utf8');

function setup(initial) {
  const values = new Map(Object.entries(initial || {}));
  const localStorage = {
    getItem(key) { return values.has(String(key)) ? values.get(String(key)) : null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); },
    key(index) { return Array.from(values.keys())[index] || null; },
    get length() { return values.size; }
  };
  function element() {
    const classes = new Set();
    const attributes = new Map();
    return {
      className: '', id: '', innerHTML: '', dataset: {}, children: [],
      classList: {
        add(name) { classes.add(name); },
        remove(name) { classes.delete(name); },
        contains(name) { return classes.has(name); },
        toggle(name, force) {
          const shouldAdd = (force === undefined) ? !classes.has(name) : !!force;
          if (shouldAdd) classes.add(name); else classes.delete(name);
          return shouldAdd;
        }
      },
      setAttribute(name, value) { attributes.set(name, String(value)); },
      getAttribute(name) { return attributes.get(name) || null; },
      appendChild(child) { this.children.push(child); },
      addEventListener() {},
      querySelector() { return element(); },
      querySelectorAll() { return []; },
      focus() {}
    };
  }
  const dialog = element();
  const body = element();
  const document = {
    readyState: 'complete',
    body,
    documentElement: { dataset: {} },
    activeElement: null,
    listeners: {},
    dispatched: [],
    createElement() {
      const node = element();
      node.querySelector = selector => selector === '.cookie-settings-dialog' ? dialog : element();
      return node;
    },
    addEventListener(name, callback) { this.listeners[name] = callback; },
    dispatchEvent(event) { this.dispatched.push(event); return true; },
    contains() { return false; }
  };
  const window = { localStorage, addEventListener() {} };
  class CustomEvent {
    constructor(type, options) { this.type = type; this.detail = options && options.detail; }
  }
  const context = { window, document, localStorage, CustomEvent, Date, JSON };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'js/consent.js' });
  return { values, localStorage, document, consent: window.ChirootConsent };
}

const record = preferences => JSON.stringify({
  status: preferences ? 'custom' : 'rejected',
  categories: { essential: true, preferences, analytics: false, marketing: false },
  updated_at: '2026-12-09T00:00:00.000Z',
  version: '2026-12-09'
});

const optionalData = {
  chiroot_lang: 'en',
  'chiroot_theme_v1:user-a': 'light',
  'chiroot_display_v1:user-b': 'cover',
  'chiroot_sidebar_v1:user-a': 'collapsed',
  'chiroot_disable_preloader_v1:user-a': '1',
  'chiroot_autoplay_next_v1:user-b': '0',
  'chiroot_played_tracks_v1:user-a': '[{"title":"Private listening history"}]',
  chiroot_pn_seen_v1: '{"note-1":true}',
  chiroot_audio_output_v1: '{"deviceId":"device-secret","label":"Headset"}',
  chiroot_after_dark_v1_dismissed: 'true',
  chiroot_after_dark_v1_reduced_motion: 'true'
};

test('a missing or rejected preference choice removes optional device data but preserves essential account state', () => {
  const noChoice = setup({
    ...optionalData,
    chiroot_accounts_v1: '[{"user_id":"user-a"}]',
    chiroot_auth_account_v1: '{"access_token":"session"}',
    'chiroot_dynamic_songs_v1:user-a': '["song-id"]'
  });
  for (const key of Object.keys(optionalData)) assert.equal(noChoice.values.has(key), false, key + ' is purged without consent');
  assert.equal(noChoice.values.has('chiroot_accounts_v1'), true);

  const values = {
    ...optionalData,
    chiroot_device_consent_v1: record(false),
    chiroot_accounts_v1: '[{"user_id":"user-a"}]',
    chiroot_auth_account_v1: '{"access_token":"session"}',
    'chiroot_dynamic_songs_v1:user-a': '["song-id"]'
  };
  const result = setup(values);
  for (const key of Object.keys(optionalData)) assert.equal(result.values.has(key), false, key + ' is purged after rejection');
  assert.equal(result.values.has('chiroot_accounts_v1'), true);
  assert.equal(result.values.has('chiroot_auth_account_v1'), true);
  assert.equal(result.values.has('chiroot_dynamic_songs_v1:user-a'), true, 'core playback restoration remains available');
});

test('essential storage disclosure covers Guest IndexedDB media and the legal inventory covers admin and Recap storage', () => {
  const policy = fs.readFileSync('privacy-policy.html', 'utf8');
  assert.match(source, /mode Guest disimpan lokal di IndexedDB/i);
  assert.match(policy, /IndexedDB/i);
  assert.match(policy, /sesi admin pada kunci terpisah/i);
  assert.match(policy, /role overlay/i);
  assert.match(policy, /pilihan tersebut tidak menghentikan pencatatan atau sinkronisasi Recap/i);
});

test('malformed consent records fail closed and purge optional preferences', () => {
  const malformed = JSON.stringify({
    status: 'accepted',
    categories: { essential: true, preferences: 'true', analytics: true, marketing: true },
    updated_at: '2026-12-09T00:00:00.000Z',
    version: '2026-12-09'
  });
  const result = setup({
    ...optionalData,
    chiroot_device_consent_v1: malformed
  });
  assert.equal(result.consent.get(), null);
  assert.equal(result.consent.allows('preferences'), false);
  for (const key of Object.keys(optionalData)) assert.equal(result.values.has(key), false, key + ' is purged');
  assert.equal(result.document.documentElement.dataset.consent, 'unknown');
});

test('rejecting optional consent clears preference copies across accounts', () => {
  const result = setup({ ...optionalData, chiroot_device_consent_v1: record(true) });
  result.consent.rejectOptional();
  for (const key of Object.keys(optionalData)) assert.equal(result.values.has(key), false, key + ' is purged');
  const saved = JSON.parse(result.values.get('chiroot_device_consent_v1'));
  assert.equal(saved.categories.preferences, false);
  assert.equal(result.document.documentElement.dataset.consent, 'rejected');
  assert.equal(result.document.dispatched.length, 1);
});
