'use strict';

// Repeat mode: three states (off / all / one) on the transport repeat
// button. The artwork is the provided transparent inline SVG set; the
// playback behaviour is owned by one `ended` handler so repeat-one can
// never become an infinite loop.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('Main.html', 'utf8');
const css = fs.readFileSync('css/app.css', 'utf8');

const REFERENCE_PATHS = [
  'd="m17 2 4 4-4 4"',
  'd="M3 11V9a3 3 0 0 1 3-3h15"',
  'd="m7 22-4-4 4-4"',
  'd="M21 13v2a3 3 0 0 1-3 3H3"'
];
const REFERENCE_ONE_BADGE =
  '<text x="12" y="14.2" text-anchor="middle" fill="#FFFFFF" stroke="none" font-size="8" font-weight="700" font-family="Arial, sans-serif">1</text>';

function assertReferencePaths(markup) {
  REFERENCE_PATHS.forEach(d => {
    assert.ok(markup.includes(d), 'reference path ' + d + ' is used');
  });
}

function buttonMarkup(id) {
  const re = new RegExp('<button[^>]*id="' + id + '"[^>]*>[\\s\\S]*?</button>');
  const match = html.match(re);
  assert.ok(match, '#' + id + ' button is present');
  return match[0];
}

function repeatBlock() {
  const start = html.indexOf('/* ================= Repeat mode: OFF / ALL / ONE =================');
  const end = html.indexOf('/*REPEAT_END_HANDLER_END*/');
  assert.ok(start !== -1, 'repeat mode block is present');
  assert.ok(end !== -1 && end > start, 'repeat mode block is terminated');
  return html.slice(start, end + '/*REPEAT_END_HANDLER_END*/'.length);
}

/* ------------------------------------------------------------------ */
/* Artwork: the three reference SVGs are inline and transparent.       */
/* ------------------------------------------------------------------ */

test('the repeat button carries all three reference SVG states', () => {
  const markup = buttonMarkup('btn-loop');
  assert.equal((markup.match(/class="repeat-icon /g) || []).length, 3,
    'off / all / one icons are all inline');
  assert.ok(markup.includes('stroke="#8A8A8A"'), 'off icon is the reference gray');
  assert.equal((markup.match(/stroke="#FFFFFF"/g) || []).length, 2,
    'all and one icons are the reference white');
  assertReferencePaths(markup);
  assert.ok(markup.includes(REFERENCE_ONE_BADGE), 'repeat-one carries the 1 badge');
  assert.ok(!/src="[^"]+\.svg"|href="[^"]+\.svg"/.test(markup),
    'no external .svg dependency');
  assert.ok(/data-repeat="off"/.test(markup), 'initial state is off');
  assert.ok(/aria-pressed="false"/.test(markup), 'initial aria-pressed is false');
});

test('the compact and mobile repeat controls use the same three states', () => {
  ['persistent-loop', 'cmp-btn-loop'].forEach(id => {
    const markup = buttonMarkup(id);
    assert.equal((markup.match(/class="repeat-icon /g) || []).length, 3,
      '#' + id + ' has off / all / one icons');
    assertReferencePaths(markup);
    assert.ok(markup.includes(REFERENCE_ONE_BADGE), '#' + id + ' has the 1 badge');
    assert.ok(/data-repeat="off"/.test(markup), '#' + id + ' starts off');
  });
});

test('repeat icons cross-fade and are shown by data-repeat state', () => {
  assert.match(css, /\.repeat-icon-stack > \.repeat-icon\s*\{[^}]*transition:[^}]*opacity/s,
    'icon opacity is transitioned');
  assert.match(css, /#btn-loop\[data-repeat="off"\] \.repeat-icon-off/s, 'off state is styled');
  assert.match(css, /#btn-loop\[data-repeat="all"\] \.repeat-icon-all/s, 'all state is styled');
  assert.match(css, /#btn-loop\[data-repeat="one"\] \.repeat-icon-one/s, 'one state is styled');
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*?\.repeat-icon-stack > \.repeat-icon/s,
    'transitions are disabled for reduced motion');
  // The button keeps its dimensions: the stack is a 20px grid, same as the old svg.
  assert.match(css, /\.repeat-icon-stack\s*\{[^}]*width:\s*20px[^}]*height:\s*20px/s,
    'icon stack keeps the original 20px footprint');
});

/* ------------------------------------------------------------------ */
/* Cycle: OFF -> ALL -> ONE -> OFF.                                    */
/* ------------------------------------------------------------------ */

function makeButton(id) {
  const classes = new Set();
  return {
    id,
    attrs: {},
    title: '',
    classList: {
      toggle(name, force) {
        const on = force === undefined ? !classes.has(name) : !!force;
        if (on) classes.add(name); else classes.delete(name);
      },
      contains(name) { return classes.has(name); },
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); }
    },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; }
  };
}

function repeatApi() {
  const calls = { play: 0, next: [], stop: 0, empty: 0 };
  const els = {
    'btn-loop': makeButton('btn-loop'),
    'persistent-loop': makeButton('persistent-loop'),
    'cmp-btn-loop': makeButton('cmp-btn-loop')
  };
  const ctx = {
    console,
    recordEl: { classList: { remove() {} } },
    tonearm: { classList: { remove() {} } },
    document: {
      body: { classList: { remove() {} } },
      dispatchEvent() {},
      getElementById(id) { return els[id] || null; }
    },
    window: { __chirootAutoplayNext: () => true },
    audio: { currentTime: 0, loop: false },
    CustomEvent: function () {},
    saveState() {},
    loopBtn: els['btn-loop'],
    tracks: [{ id: 'a' }],
    isEggActive: false,
    activeEggTrack: null,
    isPlaying: true,
    play() { calls.play++; },
    nextTrack(wrap) { calls.next.push(wrap); },
    stop() { calls.stop++; },
    showEmptyState() { calls.empty++; },
    updatePlayPauseUI() {}
  };
  vm.createContext(ctx);
  const harness = '\n;globalThis.__repeatTestApi = { ' +
    'handleTrackEnded: handleTrackEnded, ' +
    'planRepeatEnded: planRepeatEnded, ' +
    'nextRepeatMode: nextRepeatMode, ' +
    'setRepeatMode: setRepeatMode, ' +
    'cycleRepeatMode: cycleRepeatMode, ' +
    'REPEAT_OFF: REPEAT_OFF, REPEAT_ALL: REPEAT_ALL, REPEAT_ONE: REPEAT_ONE, ' +
    'setMode: function (m) { repeatMode = m; }, ' +
    'getPending: function () { return repeatOneReplayPending; }, ' +
    'setPending: function (v) { repeatOneReplayPending = v; } };';
  vm.runInContext(repeatBlock() + harness, ctx, { filename: 'repeat-block.js' });
  return { ctx, api: ctx.__repeatTestApi, calls, els };
}

test('the button cycle is OFF -> ALL -> ONE -> OFF', () => {
  const { api } = repeatApi();
  assert.equal(api.nextRepeatMode(api.REPEAT_OFF), api.REPEAT_ALL);
  assert.equal(api.nextRepeatMode(api.REPEAT_ALL), api.REPEAT_ONE);
  assert.equal(api.nextRepeatMode(api.REPEAT_ONE), api.REPEAT_OFF);
  assert.equal(api.nextRepeatMode(99), api.REPEAT_OFF, 'unknown modes fall back to off');
});

test('the repeat button cycles OFF -> ALL -> ONE -> OFF', () => {
  const { api, els } = repeatApi();
  api.setRepeatMode(api.REPEAT_OFF);
  api.cycleRepeatMode();
  assert.equal(els['btn-loop'].getAttribute('data-repeat'), 'all', 'first click activates repeat-all');
  api.cycleRepeatMode();
  assert.equal(els['btn-loop'].getAttribute('data-repeat'), 'one', 'second click activates repeat-one');
  api.cycleRepeatMode();
  assert.equal(els['btn-loop'].getAttribute('data-repeat'), 'off', 'third click returns to off');
});

test('setRepeatMode drives every repeat control to the matching state', () => {
  const { api, els } = repeatApi();
  api.setRepeatMode(api.REPEAT_OFF);
  assert.equal(els['btn-loop'].getAttribute('data-repeat'), 'off');
  assert.equal(els['btn-loop'].classList.contains('active'), false);
  assert.equal(els['btn-loop'].getAttribute('aria-pressed'), 'false');
  assert.equal(els['persistent-loop'].getAttribute('data-repeat'), 'off');
  assert.equal(els['cmp-btn-loop'].getAttribute('data-repeat'), 'off');

  api.setRepeatMode(api.REPEAT_ALL);
  assert.equal(els['btn-loop'].getAttribute('data-repeat'), 'all');
  assert.equal(els['btn-loop'].classList.contains('active'), true);
  assert.equal(els['btn-loop'].getAttribute('aria-label'), 'Repeat: All');
  assert.equal(els['persistent-loop'].getAttribute('data-repeat'), 'all');
  assert.equal(els['cmp-btn-loop'].getAttribute('data-repeat'), 'all');
  assert.equal(els['cmp-btn-loop'].classList.contains('is-active'), true);

  api.setRepeatMode(api.REPEAT_ONE);
  assert.equal(els['btn-loop'].getAttribute('data-repeat'), 'one');
  assert.equal(els['btn-loop'].getAttribute('aria-label'), 'Repeat: One');
  assert.equal(els['persistent-loop'].getAttribute('data-repeat'), 'one');
  assert.equal(els['cmp-btn-loop'].getAttribute('data-repeat'), 'one');
  assert.equal(els['cmp-btn-loop'].getAttribute('aria-label'), 'Repeat: One');
});

test('planRepeatEnded distinguishes the three states', () => {
  const { api } = repeatApi();
  assert.equal(api.planRepeatEnded(api.REPEAT_OFF, false), 'next');
  assert.equal(api.planRepeatEnded(api.REPEAT_ALL, false), 'next-wrap');
  assert.equal(api.planRepeatEnded(api.REPEAT_ONE, false), 'replay');
  assert.equal(api.planRepeatEnded(api.REPEAT_ONE, true), 'next',
    'the second ending of repeat-one advances instead of replaying again');
});

/* ------------------------------------------------------------------ */
/* The single ended handler drives the real behaviour.                 */
/* ------------------------------------------------------------------ */

test('repeat off advances without wrapping and never replays', () => {
  const { api, calls } = repeatApi();
  api.setMode(api.REPEAT_OFF);
  api.setPending(false);
  api.handleTrackEnded();
  assert.deepEqual(calls.next, [false], 'off advances with wrap disabled');
  assert.equal(calls.play, 0, 'off does not replay the track');
});

test('repeat all advances with wrapping', () => {
  const { api, calls } = repeatApi();
  api.setMode(api.REPEAT_ALL);
  api.handleTrackEnded();
  assert.deepEqual(calls.next, [true], 'all wraps at the end of the queue');
  assert.equal(calls.play, 0, 'all does not replay the same track');
});

test('repeat one replays exactly once, then advances', () => {
  const { api, calls } = repeatApi();
  api.setMode(api.REPEAT_ONE);
  api.setPending(false);

  api.handleTrackEnded(); // first ending -> the single extra play
  assert.equal(calls.play, 1, 'the track is replayed once');
  assert.equal(api.getPending(), true, 'the replay debt is recorded');
  assert.equal(calls.next.length, 0, 'no advance happens on the first ending');

  api.handleTrackEnded(); // second ending -> normal advance
  assert.equal(calls.play, 1, 'the replay is not repeated a second time');
  assert.equal(api.getPending(), false, 'the replay debt is cleared');
  assert.deepEqual(calls.next, [false], 'playback advances after the single replay');

  // A new track is armed by nextTrack/loadTrack, so every track gets at
  // most one replay. Alternate the two endings to prove the same track
  // never loops forever.
  for (let i = 0; i < 5; i++) {
    api.setPending(false);       // simulates the track change after nextTrack()
    api.handleTrackEnded();      // first ending of the new track -> replay
    api.handleTrackEnded();      // second ending -> advance
  }
  assert.equal(calls.play, 6, 'exactly one replay per track');
  assert.equal(calls.next.length, 6, 'every track advances after its replay');
});

test('entering repeat-one clears any stale replay debt', () => {
  const { api, calls } = repeatApi();
  api.setPending(true); // stale debt from a previous track
  api.setRepeatMode(api.REPEAT_ONE);
  assert.equal(api.getPending(), false,
    'a freshly armed repeat-one track owes exactly one replay');
  api.handleTrackEnded();
  assert.equal(calls.play, 1, 'the current track gets its one replay');
});

test('the easter egg keeps its existing ended behaviour', () => {
  const { api, calls, ctx } = repeatApi();
  ctx.isEggActive = true;
  api.handleTrackEnded();
  assert.equal(calls.next.length, 1, 'egg completion advances');
  assert.equal(calls.play, 0, 'egg completion never replays');
});

test('autoplay-off still stops instead of advancing', () => {
  const { api, calls, ctx } = repeatApi();
  ctx.window.__chirootAutoplayNext = () => false;
  api.setMode(api.REPEAT_OFF);
  api.handleTrackEnded();
  assert.equal(calls.next.length, 0, 'no auto-advance when the setting is off');
  assert.equal(ctx.isPlaying, false, 'playback state is reset');
});

/* ------------------------------------------------------------------ */
/* Wiring: one ended listener, no native loop, state persisted.        */
/* ------------------------------------------------------------------ */

test('there is exactly one ended listener and no native audio.loop reliance', () => {
  assert.equal((html.match(/safeOn\(audio,'ended'/g) || []).length, 1,
    'the ended event is handled once');
  assert.ok(html.includes("safeOn(audio,'ended', handleTrackEnded)"),
    'the named handler is the single listener');
  assert.ok(!html.includes('audio.loop = isLoop'),
    'repeat does not depend on the native loop flag');
  assert.ok(html.includes('audio.loop = false'),
    'native looping is explicitly disabled');
});

test('repeat mode is persisted and legacy loop state is migrated', () => {
  assert.match(html, /repeatMode,\s*\n\s*isShuffle/,
    'repeatMode is written with the player state');
  assert.match(html, /repeatMode = s\.repeatMode/,
    'repeatMode is restored');
  assert.match(html, /repeatMode = s\.isLoop \? REPEAT_ALL : REPEAT_OFF/,
    'legacy isLoop state maps to the first active repeat state');
});

test('the widget bridges expose the repeat state and a repeat command', () => {
  const inlineBridge = html.slice(html.indexOf('function buildState()'), html.indexOf('var sig = JSON.stringify([ s.trackId'));
  assert.ok(inlineBridge.includes('repeatMode'), 'inline bridge reports repeatMode');
  assert.match(html, /repeatMode,\s*\n\s*isShuffle/, 'inline bridge signature covers repeatMode');
  assert.match(html, /case "repeat":/, 'inline bridge accepts an explicit repeat state');

  const bridge = fs.readFileSync('chiroot-widget-bridge.html', 'utf8');
  assert.match(bridge, /repeatMode:\s*typeof repeatMode/, 'external bridge reports repeatMode');
  assert.match(bridge, /s\.repeatMode/, 'external bridge signature covers repeatMode');
  assert.match(bridge, /case 'repeat':/, 'external bridge accepts an explicit repeat state');
});

test('updateRepeatUI keeps every repeat control in sync', () => {
  const source = repeatBlock();
  assert.match(source, /loopBtn\.setAttribute\('data-repeat', key\)/);
  assert.match(source, /pl\.setAttribute\('data-repeat', key\)/);
  assert.match(source, /cmp\.setAttribute\('data-repeat', key\)/);
  assert.match(source, /loopBtn\.classList\.toggle\('active', mode !== REPEAT_OFF\)/);
  assert.match(source, /cmp\.classList\.toggle\('is-active', mode !== REPEAT_OFF\)/);
});
