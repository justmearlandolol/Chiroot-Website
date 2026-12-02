'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Main.html player integration: the Discord RPC hooks must fire on every
// playback transition without touching playback logic itself.

function cut(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, 'missing start marker: ' + startMarker);
  let end = source.indexOf(endMarker);
  assert.ok(end !== -1, 'missing end marker: ' + endMarker);
  return source.slice(start, end);
}

function setup() {
  const source = fs.readFileSync('Main.html', 'utf8');
  const code = [
    cut(source, 'window.__chirootRpcSnapshot = function () {', 'function loadTrack(index, autoPlay = false, withTransition = true) {'),
    cut(source, 'function play() {', 'function pause(updateState = true) {'),
    cut(source, 'function pause(updateState = true) {', 'function stop() {'),
    cut(source, 'function stop() {', 'function nextTrack() {')
  ].join('\n');

  const pushed = [];
  const cleared = [];
  const seeks = [];
  const bridge = {
    pushState: () => { pushed.push('state'); },
    clear: () => { cleared.push('clear'); },
    notifySeek: () => { seeks.push('seek'); }
  };
  const rpc = { bridge: () => bridge };

  const track = { id: 't1', title: 'Hymn for the Weekend', artist: 'Coldplay', cover: 'https://cdn.example.com/hymn.jpg', duration_seconds: 240 };
  const ctx = {
    window: { ChirootDiscordRpc: rpc, __ChirootAudioContext: undefined },
    ChirootDiscordRpc: rpc,
    document: { body: { classList: { add() {}, remove() {} } }, addEventListener() {} },
    chirootDisplayedTrack: () => track,
    tracks: [track],
    currentIndex: 0,
    isPlaying: false,
    isEggActive: false,
    activeEggTrack: null,
    audio: {
      play: () => Promise.resolve(),
      pause: () => {},
      paused: false,
      duration: 240,
      currentTime: 60
    },
    recordEl: { classList: { add() {}, remove() {} } },
    tonearm: { classList: { add() {}, remove() {} } },
    playIcon: { innerHTML: '' },
    playBtn: { setAttribute() {} },
    showToast: () => {},
    updatePlayPauseUI: () => {},
    updateProgressUI: () => {},
    saveState: () => {},
    console: { warn() {}, error() {} }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { ctx, pushed, cleared, seeks };
}

test('__chirootRpcSnapshot maps the displayed track to playback metadata', () => {
  const { ctx } = setup();
  const snapshot = ctx.window.__chirootRpcSnapshot();
  assert.ok(snapshot, 'snapshot is present');
  assert.equal(snapshot.title, 'Hymn for the Weekend');
  assert.equal(snapshot.artist, 'Coldplay');
  assert.equal(snapshot.cover, 'https://cdn.example.com/hymn.jpg');
  assert.equal(snapshot.duration, 240);
  assert.equal(snapshot.currentTime, 60);
  assert.equal(snapshot.isPlaying, false);
});

test('__chirootRpcSnapshot returns null when nothing is displayed', () => {
  const { ctx } = setup();
  ctx.chirootDisplayedTrack = () => null;
  assert.equal(ctx.window.__chirootRpcSnapshot(), null);
});

test('play pushes the new playing state to the bridge', async () => {
  const { ctx, pushed } = setup();
  ctx.isPlaying = true; // as set by play() itself
  await ctx.play();
  await new Promise((r) => setImmediate(r));
  assert.ok(pushed.length >= 1, 'play() notifies the RPC bridge');
});

test('pause and stop notify the bridge (frozen timer / clear)', () => {
  const { ctx, pushed } = setup();
  ctx.pause();
  assert.ok(pushed.length >= 1, 'pause() notifies the bridge');
  ctx.stop();
  assert.ok(pushed.length >= 2, 'stop() notifies the bridge');
});

test('clear and seek helpers reach the bridge', () => {
  const { ctx, cleared, seeks } = setup();
  ctx.chirootRpcClear();
  assert.equal(cleared.length, 1);
  ctx.chirootRpcSeek();
  assert.equal(seeks.length, 1);
});

test('the hooks are no-ops when the companion is absent', () => {
  const { ctx } = setup();
  ctx.window.ChirootDiscordRpc = undefined;
  ctx.ChirootDiscordRpc = undefined;
  // Must not throw even though the bridge is gone.
  ctx.chirootRpcNotify();
  ctx.chirootRpcClear();
  ctx.chirootRpcSeek();
});
