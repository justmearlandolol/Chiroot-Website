'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Frontend Discord RPC bridge (js/discord-rpc.js): pure activity mapping plus
// the loopback channel client. The channel is exercised with stubbed fetch and
// timers so no real companion or Discord is needed.

const SOURCE = fs.readFileSync('js/discord-rpc.js', 'utf8');

function loadModule(extra) {
  const ctx = Object.assign({
    window: {},
    module: { exports: {} },
    location: { origin: 'https://chiroot.my.id', search: '' },
    URL,
    URLSearchParams,
    setTimeout: () => 0,
    clearTimeout: () => {},
    console: { warn() {}, error() {}, info() {} }
  }, extra || {});
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx);
  return ctx.module.exports;
}

/** Deterministic fetch stub: records requests and serves scripted responses. */
function makeFetch(handlers) {
  const calls = [];
  const fetch = (url, options) => {
    const entry = { url, options };
    calls.push(entry);
    const handler = handlers[url] || handlers.default;
    const result = handler ? handler(entry) : { ok: false };
    return Promise.resolve(result);
  };
  fetch.calls = calls;
  return fetch;
}

/** Manual timer registry so debounce/heartbeat timing is deterministic. */
function makeTimers() {
  const scheduled = [];
  let nextId = 1;
  return {
    scheduled,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      scheduled.push({ id, fn, ms });
      return id;
    },
    clearTimeout: (id) => {
      const i = scheduled.findIndex((t) => t.id === id);
      if (i >= 0) scheduled.splice(i, 1);
    },
    run: (ms) => {
      const t = scheduled.find((t) => t.ms === ms);
      if (!t) throw new Error('no timer scheduled with ms=' + ms);
      t.fn();
    },
    has: (ms) => scheduled.some((t) => t.ms === ms)
  };
}

const tick = () => new Promise((r) => setImmediate(r));

const FALLBACK = 'https://chiroot.my.id/assets/img/chiroot-cover.png';
const NOW = Date.UTC(2026, 0, 2, 12, 0, 0);

test('buildActivity maps a playing snapshot to a LISTENING activity', () => {
  const { buildActivity } = loadModule();
  const activity = buildActivity({
    title: 'Hymn for the Weekend',
    artist: 'Coldplay',
    cover: 'https://cdn.example.com/hymn.jpg',
    duration: 240,
    currentTime: 60,
    isPlaying: true
  }, NOW);

  assert.ok(activity);
  assert.equal(activity.type, 2);
  assert.equal(activity.details, 'Hymn for the Weekend');
  assert.equal(activity.state, 'Coldplay');
  assert.equal(activity.assets.large_image, 'https://cdn.example.com/hymn.jpg');
  assert.equal(activity.assets.large_text, 'Hymn for the Weekend — Coldplay');
  // 60s into a 240s song: start 60s ago, end 180s after that.
  assert.equal(activity.timestamps.start, NOW - 60_000);
  assert.equal(activity.timestamps.end, NOW - 60_000 + 240_000);
});

test('buildActivity omits timestamps while paused', () => {
  const { buildActivity } = loadModule();
  const activity = buildActivity({
    title: 'Song', artist: 'Artist', cover: 'https://cdn.example.com/a.jpg',
    duration: 240, currentTime: 60, isPlaying: false
  }, NOW);
  assert.ok(activity);
  assert.equal(activity.timestamps, undefined, 'paused activity shows no elapsed timer');
  assert.equal(activity.details, 'Song');
});

test('buildActivity returns null without a title', () => {
  const { buildActivity } = loadModule();
  assert.equal(buildActivity(null, NOW), null);
  assert.equal(buildActivity({ artist: 'A' }, NOW), null);
});

test('resolveLargeImage falls back to the app asset for non-public covers', () => {
  const { resolveLargeImage } = loadModule();
  assert.equal(resolveLargeImage('https://cdn.example.com/c.jpg', 'https://chiroot.my.id'), 'https://cdn.example.com/c.jpg');
  assert.equal(resolveLargeImage('blob:https://x/abc', 'https://chiroot.my.id'), FALLBACK);
  assert.equal(resolveLargeImage('data:image/png;base64,AA', 'https://chiroot.my.id'), FALLBACK);
  assert.equal(resolveLargeImage('assets/covers/x.jpg', 'https://chiroot.my.id'), FALLBACK);
  assert.equal(resolveLargeImage(null, 'https://chiroot.my.id'), FALLBACK);
  assert.equal(resolveLargeImage('blob:x', null), null);
});

test('isPublicHttpsUrl rejects loopback and private hosts', () => {
  const { isPublicHttpsUrl } = loadModule();
  assert.equal(isPublicHttpsUrl('https://cdn.example.com/a.jpg'), true);
  assert.equal(isPublicHttpsUrl('http://cdn.example.com/a.jpg'), false);
  assert.equal(isPublicHttpsUrl('https://localhost:8080/a.jpg'), false);
  assert.equal(isPublicHttpsUrl('https://127.0.0.1/a.jpg'), false);
  assert.equal(isPublicHttpsUrl('https://192.168.1.10/a.jpg'), false);
  assert.equal(isPublicHttpsUrl('data:image/png;base64,AA'), false);
});

test('bridge discovers the companion, obtains the token and pushes state', async () => {
  const timers = makeTimers();
  const fetch = makeFetch({
    'http://127.0.0.1:51841/api/health': () => ({ ok: true, json: async () => ({ ok: true }) }),
    'http://127.0.0.1:51841/api/token': () => ({ ok: true, json: async () => ({ token: 'secret-token' }) }),
    'http://127.0.0.1:51841/api/state': (entry) => {
      entry.stateBody = JSON.parse(entry.options.body);
      return { ok: true, json: async () => ({ ok: true }) };
    }
  });
  const { init } = loadModule({ fetchImpl: fetch });
  const bridge = init({
    port: 51841,
    fetchImpl: fetch,
    getSnapshot: () => ({ title: 'Song', artist: 'Artist', cover: 'https://cdn.example.com/a.jpg', duration: 100, currentTime: 10, isPlaying: true }),
    setTimeoutImpl: timers.setTimeout,
    clearTimeoutImpl: timers.clearTimeout,
    now: () => NOW
  });

  await tick();
  await tick();
  await tick();

  assert.equal(fetch.calls[0].url, 'http://127.0.0.1:51841/api/health', 'probe first');
  assert.equal(fetch.calls[1].url, 'http://127.0.0.1:51841/api/token', 'token second');
  const stateCall = fetch.calls[2];
  assert.equal(stateCall.url, 'http://127.0.0.1:51841/api/state');
  assert.equal(stateCall.options.headers['X-Chiroot-RPC-Token'], 'secret-token');
  assert.equal(stateCall.stateBody.activity.details, 'Song');
  assert.equal(stateCall.stateBody.activity.type, 2);
  assert.equal(stateCall.stateBody.activity.timestamps.start, NOW - 10_000);
  assert.ok(timers.has(15000), 'heartbeat scheduled');

  await bridge.stop();
});

test('bridge clears the activity when playback stops', async () => {
  const timers = makeTimers();
  const fetch = makeFetch({
    'http://127.0.0.1:51841/api/health': () => ({ ok: true, json: async () => ({ ok: true }) }),
    'http://127.0.0.1:51841/api/token': () => ({ ok: true, json: async () => ({ token: 't' }) }),
    'http://127.0.0.1:51841/api/state': (entry) => {
      entry.stateBody = JSON.parse(entry.options.body);
      return { ok: true, json: async () => ({ ok: true }) };
    }
  });
  const { init } = loadModule({ fetchImpl: fetch });
  let snapshot = { title: 'Song', artist: 'Artist', isPlaying: true };
  const bridge = init({
    port: 51841,
    fetchImpl: fetch,
    getSnapshot: () => snapshot,
    setTimeoutImpl: timers.setTimeout,
    clearTimeoutImpl: timers.clearTimeout,
    now: () => NOW
  });
  await tick(); await tick(); await tick();

  // Playback stops/pauses: the song stays visible but the elapsed timer is
  // frozen — timestamps must be omitted, never left running.
  snapshot = { title: 'Song', artist: 'Artist', isPlaying: false };
  await bridge.pushState();
  await tick();
  const last = fetch.calls[fetch.calls.length - 1];
  assert.equal(last.stateBody.activity.details, 'Song');
  assert.equal(last.stateBody.activity.timestamps, undefined, 'paused/stopped activity has no running timer');

  // No title at all also clears.
  snapshot = null;
  await bridge.pushState();
  await tick();
  const last2 = fetch.calls[fetch.calls.length - 1];
  assert.equal(last2.stateBody.activity, null);

  await bridge.stop();
});

test('bridge is dormant when the companion is unavailable', async () => {
  const timers = makeTimers();
  const fetch = makeFetch({ default: () => Promise.reject(new Error('ECONNREFUSED')) });
  const { init } = loadModule({ fetchImpl: fetch });
  const bridge = init({
    port: 51841,
    fetchImpl: fetch,
    getSnapshot: () => ({ title: 'Song', artist: 'Artist', isPlaying: true }),
    setTimeoutImpl: timers.setTimeout,
    clearTimeoutImpl: timers.clearTimeout,
    now: () => NOW
  });
  await tick(); await tick(); await tick();

  // No state endpoint was ever called and nothing threw. A later pushState
  // re-probes (auto-recovery when the companion starts later) but still
  // never touches the state endpoint while disconnected.
  assert.equal(fetch.calls.length, 1, 'only the health probe ran');
  await bridge.pushState();
  await tick();
  assert.equal(
    fetch.calls.filter((c) => c.url.endsWith('/api/state')).length,
    0,
    'state push is skipped while disconnected',
  );
  await bridge.stop();
});

test('seeking is debounced into a single state update', async () => {
  const timers = makeTimers();
  const fetch = makeFetch({
    'http://127.0.0.1:51841/api/health': () => ({ ok: true, json: async () => ({ ok: true }) }),
    'http://127.0.0.1:51841/api/token': () => ({ ok: true, json: async () => ({ token: 't' }) }),
    'http://127.0.0.1:51841/api/state': () => ({ ok: true, json: async () => ({ ok: true }) })
  });
  const { init } = loadModule({ fetchImpl: fetch });
  const bridge = init({
    port: 51841,
    fetchImpl: fetch,
    getSnapshot: () => ({ title: 'Song', artist: 'Artist', duration: 200, currentTime: 50, isPlaying: true }),
    setTimeoutImpl: timers.setTimeout,
    clearTimeoutImpl: timers.clearTimeout,
    now: () => NOW
  });
  await tick(); await tick(); await tick();

  const stateCallsBefore = fetch.calls.filter((c) => c.url.endsWith('/api/state')).length;
  bridge.notifySeek();
  bridge.notifySeek();
  bridge.notifySeek();
  assert.equal(fetch.calls.filter((c) => c.url.endsWith('/api/state')).length, stateCallsBefore, 'no immediate post while debouncing');

  timers.run(1200);
  await tick();
  const stateCallsAfter = fetch.calls.filter((c) => c.url.endsWith('/api/state')).length;
  assert.equal(stateCallsAfter, stateCallsBefore + 1, 'one debounced update after the seek settles');

  await bridge.stop();
});

test('heartbeat re-pushes state periodically while playing', async () => {
  const timers = makeTimers();
  const fetch = makeFetch({
    'http://127.0.0.1:51841/api/health': () => ({ ok: true, json: async () => ({ ok: true }) }),
    'http://127.0.0.1:51841/api/token': () => ({ ok: true, json: async () => ({ token: 't' }) }),
    'http://127.0.0.1:51841/api/state': () => ({ ok: true, json: async () => ({ ok: true }) })
  });
  const { init } = loadModule({ fetchImpl: fetch });
  const bridge = init({
    port: 51841,
    fetchImpl: fetch,
    getSnapshot: () => ({ title: 'Song', artist: 'Artist', duration: 200, currentTime: 30, isPlaying: true }),
    setTimeoutImpl: timers.setTimeout,
    clearTimeoutImpl: timers.clearTimeout,
    now: () => NOW
  });
  await tick(); await tick(); await tick();

  const stateCallsAfterConnect = fetch.calls.filter((c) => c.url.endsWith('/api/state')).length;
  timers.run(15000);
  await tick();
  const stateCallsAfterHeartbeat = fetch.calls.filter((c) => c.url.endsWith('/api/state')).length;
  assert.equal(stateCallsAfterHeartbeat, stateCallsAfterConnect + 1, 'heartbeat pushes the current state');

  await bridge.stop();
});

test('default port can be overridden via query string', () => {
  const { init } = loadModule({
    location: { origin: 'https://chiroot.my.id', search: '?rpcPort=51999' }
  });
  const timers = makeTimers();
  const fetch = makeFetch({ default: () => ({ ok: false }) });
  const bridge = init({
    getSnapshot: () => null,
    fetchImpl: fetch,
    setTimeoutImpl: timers.setTimeout,
    clearTimeoutImpl: timers.clearTimeout
  });
  assert.equal(bridge.port, 51999);
});
