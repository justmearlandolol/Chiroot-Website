const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/Decor.js', 'utf8');
const DISMISSED_KEY = 'chiroot_after_dark_v1_dismissed';
const MOTION_KEY = 'chiroot_after_dark_v1_reduced_motion';
const REDUCED_MOTION_CLASS = 'chiroot-haunt-reduced-motion';

function setup({ allowed = false, consentResult, initialStorage = {} } = {}) {
  const values = new Map(Object.entries(initialStorage));
  const storageCalls = [];
  const listeners = {};
  const controls = {
    '.chiroot-haunt-close': makeElement(),
    '.chiroot-haunt-treat': makeElement(),
    '.chiroot-haunt-motion': makeElement(),
    '.chiroot-haunt-play': makeElement(),
    '.chiroot-haunt-feedback': makeElement()
  };
  const paper = makeElement();
  const topbar = makeElement();
  const documentElement = makeElement();
  const head = makeElement();
  const body = makeElement();
  const localStorage = {
    getItem(key) {
      key = String(key);
      storageCalls.push(['get', key]);
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      key = String(key);
      storageCalls.push(['set', key, String(value)]);
      values.set(key, String(value));
    },
    removeItem(key) {
      key = String(key);
      storageCalls.push(['remove', key]);
      values.delete(key);
    }
  };
  const consent = {
    allows(category) {
      if (category !== 'preferences') return false;
      return consentResult === undefined ? allowed : consentResult;
    }
  };
  const document = {
    readyState: 'complete',
    head,
    body,
    documentElement,
    createElement() {
      const node = makeElement();
      node.querySelector = selector => controls[selector] || null;
      return node;
    },
    querySelector(selector) { return selector === '.paper-card' ? paper : null; },
    getElementById(id) { return id === 'chiroot-topbar' ? topbar : null; },
    addEventListener(name, callback) { listeners[name] = callback; }
  };
  const window = { ChirootConsent: consent };

  class EventDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : ['2026-10-15T12:00:00+07:00']));
    }
  }

  const context = { document, window, localStorage, Date: EventDate, Math };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'js/Decor.js' });

  const wrapper = paper.children[0];
  assert.ok(wrapper, 'event UI should be installed during the active event');
  const badge = wrapper.children[0];
  const card = wrapper.children[1];
  card.querySelector = selector => controls[selector] || null;

  return {
    values,
    storageCalls,
    listeners,
    document,
    documentElement,
    badge,
    card,
    controls,
    setAllowed(value) { allowed = value; },
    fireConsentUpdated() { listeners['chiroot:consent-updated'](); }
  };
}

function makeElement() {
  const classes = new Set();
  const attributes = new Map();
  const eventHandlers = {};
  return {
    children: [],
    hidden: false,
    className: '',
    textContent: '',
    innerHTML: '',
    addEventListener(name, callback) {
      (eventHandlers[name] || (eventHandlers[name] = [])).push(callback);
    },
    fire(name) {
      (eventHandlers[name] || []).forEach(callback => callback({ target: this }));
    },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) || null; },
    appendChild(child) { this.children.push(child); return child; },
    insertBefore(child) { this.children.push(child); return child; },
    focus() { this.focused = true; },
    remove() { this.removed = true; },
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
      toggle(name, force) {
        const enabled = force === undefined ? !classes.has(name) : !!force;
        if (enabled) classes.add(name); else classes.delete(name);
        return enabled;
      }
    }
  };
}

test('After Dark does not read or write optional storage without preferences consent', () => {
  const app = setup({
    allowed: false,
    initialStorage: {
      [DISMISSED_KEY]: 'true',
      [MOTION_KEY]: 'true'
    }
  });

  assert.deepEqual(app.storageCalls, [], 'initialization must not inspect saved optional preferences');
  assert.equal(app.card.hidden, false, 'a saved dismissal is ignored without consent');
  assert.equal(app.badge.getAttribute('aria-expanded'), 'true');
  assert.equal(app.documentElement.classList.contains(REDUCED_MOTION_CLASS), false);

  app.controls['.chiroot-haunt-close'].fire('click');
  assert.equal(app.card.hidden, true, 'dismissal still works for this page view');
  app.controls['.chiroot-haunt-motion'].fire('click');
  assert.equal(app.documentElement.classList.contains(REDUCED_MOTION_CLASS), true, 'motion toggle still works in memory');
  app.badge.fire('click');
  assert.equal(app.card.hidden, false, 'the card can be reopened');
  assert.deepEqual(app.storageCalls, [], 'dismissal, reopening, and motion changes must not access storage');
});

test('After Dark applies preferences only while allowed and resets on consent withdrawal', () => {
  const app = setup({
    allowed: true,
    initialStorage: {
      [DISMISSED_KEY]: 'true',
      [MOTION_KEY]: 'true'
    }
  });

  assert.equal(app.card.hidden, true);
  assert.equal(app.badge.getAttribute('aria-expanded'), 'false');
  assert.equal(app.documentElement.classList.contains(REDUCED_MOTION_CLASS), true);
  assert.equal(app.controls['.chiroot-haunt-motion'].textContent, 'Reduced motion: on');
  assert.deepEqual(new Set(app.storageCalls.map(call => call[1])), new Set([DISMISSED_KEY, MOTION_KEY]));

  app.values.delete(DISMISSED_KEY); // consent.js purges optional data before dispatching this event
  app.values.delete(MOTION_KEY);
  app.storageCalls.length = 0;
  app.setAllowed(false);
  app.fireConsentUpdated();
  assert.equal(app.card.hidden, false, 'withdrawal restores the default visible card');
  assert.equal(app.badge.getAttribute('aria-expanded'), 'true');
  assert.equal(app.documentElement.classList.contains(REDUCED_MOTION_CLASS), false);
  assert.deepEqual(app.storageCalls, [], 'withdrawal handling must not read or write optional storage');

  app.controls['.chiroot-haunt-close'].fire('click');
  app.controls['.chiroot-haunt-motion'].fire('click');
  assert.deepEqual(app.storageCalls, [], 'post-withdrawal interaction remains session-only');

  app.values.set(DISMISSED_KEY, 'true');
  app.values.set(MOTION_KEY, 'false');
  app.setAllowed(true);
  app.storageCalls.length = 0;
  app.fireConsentUpdated();
  assert.equal(app.card.hidden, true, 'newly allowed preferences are applied');
  assert.equal(app.documentElement.classList.contains(REDUCED_MOTION_CLASS), false);
  assert.deepEqual(new Set(app.storageCalls.map(call => call[1])), new Set([DISMISSED_KEY, MOTION_KEY]));
});

test('After Dark requires an actual boolean true consent result before touching storage', () => {
  for (const consentResult of ['true', 1, {}]) {
    const app = setup({ consentResult });
    assert.deepEqual(app.storageCalls, [], 'truthy non-boolean consent must not read storage');
    app.controls['.chiroot-haunt-close'].fire('click');
    app.controls['.chiroot-haunt-motion'].fire('click');
    assert.deepEqual(app.storageCalls, [], 'truthy non-boolean consent must not persist preference changes');
  }
});

test('After Dark continues to persist preference changes when consent allows them', () => {
  const app = setup({ allowed: true });
  app.controls['.chiroot-haunt-close'].fire('click');
  app.controls['.chiroot-haunt-motion'].fire('click');

  assert.equal(app.values.get(DISMISSED_KEY), 'true');
  assert.equal(app.values.get(MOTION_KEY), 'true');
  assert.deepEqual(app.storageCalls, [
    ['get', DISMISSED_KEY],
    ['get', MOTION_KEY],
    ['set', DISMISSED_KEY, 'true'],
    ['set', MOTION_KEY, 'true']
  ]);
});
