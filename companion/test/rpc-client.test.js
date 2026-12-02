'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { DiscordRpcClient, isKnownDiscordIpcNoise } = require('../dist/rpc-client');

/** Fake Discord RPC transport recording every call and emitting events. */
class FakeTransport {
  constructor({ loginError = null } = {}) {
    this.loginError = loginError;
    this.loginCalls = [];
    this.activities = [];
    this.cleared = 0;
    this.destroyed = 0;
    this._listeners = new Map();
  }

  login(options) {
    this.loginCalls.push(options);
    this.loginSettled = new Promise((resolve, reject) => {
      setTimeout(() => {
        if (this.loginError) reject(this.loginError);
        else resolve();
      }, 0);
    });
    return this.loginSettled;
  }

  setActivity(activity) {
    this.activities.push(activity);
    return Promise.resolve();
  }

  clearActivity() {
    this.cleared += 1;
    return Promise.resolve();
  }

  destroy() {
    this.destroyed += 1;
  }

  on(event, listener) {
    if (!this._listeners.has(event)) this._listeners.set(event, []);
    this._listeners.get(event).push(listener);
    return this;
  }

  off(event, listener) {
    const list = this._listeners.get(event);
    if (list) this._listeners.set(event, list.filter((l) => l !== listener));
    return this;
  }

  emit(event, ...args) {
    (this._listeners.get(event) || []).forEach((l) => l(...args));
  }

  async waitFor(condition, timeoutMs = 2000) {
    const start = Date.now();
    while (!condition()) {
      if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout');
      await new Promise((r) => setTimeout(r, 5));
    }
  }
}

const SILENT_LOGGER = { info() {}, warn() {}, error() {} };

function makeClient(createTransport, logger) {
  return new DiscordRpcClient({
    clientId: '1577483833044107404',
    createTransport,
    logger: logger || SILENT_LOGGER,
    reconnectBaseMs: 10,
    reconnectMaxMs: 40,
  });
}

/** Factory handing out queued transports, then fresh ones. */
function queuedFactory(transports) {
  const queue = transports.slice();
  return () => (queue.length ? queue.shift() : new FakeTransport());
}

test('handshake uses the Chiroot application id', async () => {
  const transport = new FakeTransport();
  const client = makeClient(() => transport);
  client.start();
  await transport.loginSettled;
  assert.deepEqual(transport.loginCalls[0], { clientId: '1577483833044107404' });
  transport.emit('ready');
  await client.stop();
});

test('setActivity is forwarded once connected and re-applied after reconnect', async () => {
  const first = new FakeTransport();
  const second = new FakeTransport();
  const client = makeClient(queuedFactory([first, second]));
  client.start();

  await first.loginSettled;
  first.emit('ready');
  const activity = { type: 2, details: 'Song', state: 'Artist' };
  await client.setActivity(activity);
  assert.equal(first.activities.length, 1);
  assert.deepEqual(first.activities[0], activity);

  first.emit('disconnected');
  await second.waitFor(() => second.loginCalls.length >= 1);
  await second.loginSettled;
  second.emit('ready');
  await second.waitFor(() => second.activities.length >= 1);
  assert.deepEqual(second.activities[0], activity, 'activity re-applied after reconnect');
  assert.ok(first.destroyed >= 1, 'old transport destroyed on reconnect');
  await client.stop();
});

test('login failure (Discord not running) never throws and retries', async () => {
  let attempt = 0;
  const client = makeClient(() => {
    attempt += 1;
    return new FakeTransport({
      loginError: attempt === 1 ? new Error('ECONNREFUSED') : null,
    });
  });
  client.start();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(client.isConnected(), false);
  assert.ok(attempt >= 2, 'reconnect attempts continue after login failure');
  await client.stop();
});

test('setActivity before connection is stored and applied on ready', async () => {
  const transport = new FakeTransport();
  const client = makeClient(() => transport);
  client.start();
  await transport.loginSettled;

  const activity = { type: 2, details: 'Queued' };
  await client.setActivity(activity);
  assert.equal(transport.activities.length, 0, 'not sent before ready');

  transport.emit('ready');
  await transport.waitFor(() => transport.activities.length >= 1);
  assert.deepEqual(transport.activities[0], activity);
  await client.stop();
});

test('clearActivity forwards to Discord and cleared state is not re-applied', async () => {
  const first = new FakeTransport();
  const second = new FakeTransport();
  const client = makeClient(queuedFactory([first, second]));
  client.start();
  await first.loginSettled;
  first.emit('ready');

  await client.setActivity({ type: 2, details: 'Song' });
  await client.clearActivity();
  assert.equal(first.cleared, 1);

  first.emit('disconnected');
  await second.waitFor(() => second.loginCalls.length >= 1);
  await second.loginSettled;
  second.emit('ready');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(second.activities.length, 0, 'cleared activity stays cleared');
  await client.stop();
});

test('stop clears the activity, destroys the transport and halts reconnects', async () => {
  const transport = new FakeTransport();
  const client = makeClient(() => transport);
  client.start();
  await transport.loginSettled;
  transport.emit('ready');
  await client.setActivity({ type: 2, details: 'Song' });

  await client.stop();
  assert.equal(transport.cleared, 1, 'activity cleared on shutdown');
  assert.equal(transport.destroyed, 1, 'transport destroyed on shutdown');

  const attemptsBefore = transport.loginCalls.length;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(transport.loginCalls.length, attemptsBefore, 'no reconnects after stop');
});

test('transport errors trigger a reconnect', async () => {
  const first = new FakeTransport();
  const second = new FakeTransport();
  const client = makeClient(queuedFactory([first, second]));
  client.start();
  await first.loginSettled;
  first.emit('ready');
  assert.equal(client.isConnected(), true);

  first.emit('error', new Error('socket hang up'));
  await second.waitFor(() => second.loginCalls.length >= 1, 3000);
  await second.loginSettled;
  assert.equal(client.isConnected(), false);
  await client.stop();
});

test('isKnownDiscordIpcNoise filters the library-internal IPC write rejection', () => {
  const noise = new TypeError("Cannot read properties of null (reading 'write')");
  assert.equal(isKnownDiscordIpcNoise(noise), true);
  assert.equal(isKnownDiscordIpcNoise(new TypeError('socket hang up')), true);
  assert.equal(isKnownDiscordIpcNoise(new TypeError('something else entirely')), false);
  assert.equal(isKnownDiscordIpcNoise(new Error("Cannot read properties of null (reading 'write')")), false);
  assert.equal(isKnownDiscordIpcNoise('plain string'), false);
  assert.equal(isKnownDiscordIpcNoise(null), false);
});
