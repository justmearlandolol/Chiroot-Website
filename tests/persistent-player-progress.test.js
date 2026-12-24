'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/app.js', 'utf8');
const start = source.indexOf('  /* Desktop bar uses the same legacy audio element');
const end = source.indexOf('  /* Playlists:', start);
assert.ok(start !== -1 && end > start, 'persistent player block is present');
const persistentPlayerBlock = source.slice(start, end);

function setup() {
  const elements = {};
  const documentHandlers = {};
  const audioHandlers = {};

  function makeElement(id) {
    const handlers = {};
    return {
      id,
      hidden: false,
      disabled: false,
      value: 0,
      textContent: '',
      src: '',
      style: {},
      _attrs: {},
      _handlers: handlers,
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      setAttribute(name, value) { this._attrs[name] = String(value); },
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this._attrs, name) ? this._attrs[name] : null;
      },
      removeAttribute(name) { delete this._attrs[name]; },
      addEventListener(type, handler) {
        (handlers[type] = handlers[type] || []).push(handler);
      },
      dispatch(type) {
        (handlers[type] || []).forEach(handler => handler({ target: this, currentTarget: this }));
      }
    };
  }

  const $ = id => elements[id] || (elements[id] = makeElement(id));
  const document = {
    activeElement: null,
    body: makeElement('body'),
    getElementById(id) {
      return id === 'btn-shuffle' || id === 'btn-loop' ? null : $(id);
    },
    addEventListener(type, handler) {
      (documentHandlers[type] = documentHandlers[type] || []).push(handler);
    },
    dispatch(type) {
      (documentHandlers[type] || []).forEach(handler => handler({ target: document }));
    }
  };
  const audio = {
    currentTime: 0,
    duration: 223,
    paused: false,
    volume: 0.8,
    loop: false,
    getAttribute(name) { return name === 'src' ? 'blob:audio' : null; },
    addEventListener(type, handler) {
      (audioHandlers[type] = audioHandlers[type] || []).push(handler);
    }
  };
  const track = { title: 'Test Song', artist: 'Test Artist', cover: '' };
  const ctx = {
    console,
    document,
    window: { __chirootIsShuffle: false },
    audio,
    $: $,
    displayedPlayerTrack: () => track,
    updateLikeLabels() {},
    fmtDur(seconds) {
      const value = Math.max(0, Math.floor(Number(seconds) || 0));
      return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0');
    },
    doTrackAction() {},
    play() {},
    pause() {},
    prevTrack() {},
    nextTrack() {},
    syncDiscTileState() {},
    renderArtistView() {},
    artistName: null,
    showToast() {}
  };
  vm.createContext(ctx);
  vm.runInContext(persistentPlayerBlock, ctx, { filename: 'persistent-player.js' });

  return {
    audio,
    document,
    elements,
    emitAudio(type) {
      (audioHandlers[type] || []).forEach(handler => handler({ target: audio }));
    }
  };
}

test('a focused persistent seek bar rewinds and keeps tracking after repeat', () => {
  const env = setup();
  const seek = env.elements['persistent-seek'];
  const currentTime = env.elements['persistent-time'];

  // Clicking/dragging a range leaves it focused. The old focus guard then
  // froze its value at 100% even after the main player rewound the audio.
  env.document.activeElement = seek;
  env.audio.currentTime = env.audio.duration;
  seek.value = 100;
  env.emitAudio('ended');

  env.audio.currentTime = 0; // the main repeat-one handler rewinds here
  env.emitAudio('play');
  assert.equal(Number(seek.value), 0, 'the slider returns to the start on replay');

  env.audio.currentTime = 20;
  env.emitAudio('timeupdate');
  assert.ok(Math.abs(Number(seek.value) - (20 / 223) * 100) < 0.0001,
    'the slider keeps tracking while it still has focus');
  assert.equal(currentTime.textContent, '0:20');
});

test('timeupdate does not fight an active persistent seek drag', () => {
  const env = setup();
  const seek = env.elements['persistent-seek'];

  seek.dispatch('pointerdown');
  seek.value = 80;
  seek.dispatch('input');
  const draggedTime = env.audio.currentTime;
  assert.ok(Math.abs(draggedTime - 223 * 0.8) < 0.0001, 'input still seeks the audio');

  env.audio.currentTime = 20; // stale playback update while the drag is active
  env.emitAudio('timeupdate');
  assert.equal(Number(seek.value), 80, 'the drag position is preserved');

  env.audio.currentTime = draggedTime;
  env.document.dispatch('pointerup');
  assert.ok(Math.abs(Number(seek.value) - 80) < 0.0001,
    'releasing the drag resumes normal synchronization');
});
