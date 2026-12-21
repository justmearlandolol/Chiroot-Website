'use strict';

// Mobile (compact player) three-dot action panel.
//
// The panel keeps five icon-first actions — Like, Add to Playlist, Copy Song
// Link, Queue and Poster — and drops Stop, Bluetooth, Settings and Reverb.
// The like heart is icon-only, turns the theme danger colour when the track is
// liked, and always exposes the state through aria-pressed + the accessible
// name so colour is never the only signal.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('Main.html', 'utf8');
const appCss = fs.readFileSync('css/app.css', 'utf8');
const styleCss = fs.readFileSync('css/style.css', 'utf8');
const appJs = fs.readFileSync('js/app.js', 'utf8');

function cut(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, 'missing start marker: ' + startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(end !== -1, 'missing end marker: ' + endMarker);
  return source.slice(start, end);
}

function drawerMarkup() {
  return cut(html, '<div class="cmp-more-drawer"', '</div>');
}

function buttonMarkup(id) {
  const re = new RegExp('<button[^>]*id="' + id + '"[^>]*>[\\s\\S]*?</button>');
  const match = drawerMarkup().match(re);
  assert.ok(match, '#' + id + ' is present in the mobile action panel');
  return match[0];
}

/* ------------------------------------------------------------------ */
/* Retained / removed actions.                                         */
/* ------------------------------------------------------------------ */

test('the mobile action panel keeps exactly the five required actions', () => {
  const drawer = drawerMarkup();
  const kept = ['cmp-act-like', 'cmp-act-playlist', 'cmp-act-link', 'cmp-act-queue', 'cmp-act-share'];
  const ids = (drawer.match(/id="cmp-act-[a-z]+"/g) || []).map(tag => tag.slice(4, -1));
  assert.deepEqual(ids.slice().sort(), kept.slice().sort(),
    'only the five required actions remain in the panel');
  assert.equal((drawer.match(/class="cmp-more-item/g) || []).length, 5,
    'the panel renders five buttons');
});

test('Stop, Bluetooth, Settings and Reverb are removed from the action panel', () => {
  const drawer = drawerMarkup();
  ['cmp-act-stop', 'cmp-act-bt', 'cmp-act-settings', 'cmp-act-reverb'].forEach(id => {
    assert.ok(!drawer.includes('id="' + id + '"'), id + ' is gone from the panel');
    assert.ok(!html.includes('id="' + id + '"'), id + ' is not rendered anywhere');
  });
  // No dangling handlers/variables for the removed actions either.
  ['actStop', 'actBt', 'actSettings', 'actReverb'].forEach(name => {
    assert.ok(!new RegExp('\\bvar ' + name + '\\b').test(html), 'variable ' + name + ' removed');
    assert.ok(!new RegExp('\\b' + name + '\\.addEventListener').test(html), 'handler for ' + name + ' removed');
  });
});

test('removing the four actions does not delete their features elsewhere', () => {
  // Reverb: the main transport button stays.
  assert.ok(html.includes('id="btn-reverb"'), 'main Reverb control kept');
  // Stop: the main transport stop button stays.
  assert.ok(html.includes('id="btn-stop"'), 'main Stop control kept');
  // Settings: app navigation and the #/settings route stay.
  assert.ok(html.includes('id="app-nav-settings"'), 'main app nav Settings kept');
  assert.ok(html.includes("window.location.hash = '#/settings'"), 'Settings route kept');
  // Bluetooth: the modal and its published opener stay.
  assert.ok(html.includes('id="bluetooth-modal"'), 'Bluetooth modal kept');
  assert.ok(html.includes('window.__chirootOpenBluetooth = openModal'), 'Bluetooth opener kept');
});

/* ------------------------------------------------------------------ */
/* Icon-first actions and accessible names.                            */
/* ------------------------------------------------------------------ */

test('icon-only actions have no visible label text and a meaningful accessible name', () => {
  ['cmp-act-like', 'cmp-act-playlist', 'cmp-act-link', 'cmp-act-queue'].forEach(id => {
    const markup = buttonMarkup(id);
    const text = markup.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').trim();
    assert.equal(text, '', '#' + id + ' shows no visible text');
    assert.match(markup, /aria-label="[^"]+"/, '#' + id + ' has an accessible name');
    assert.match(markup, /title="[^"]+"/, '#' + id + ' has a tooltip');
    assert.match(markup, /<svg/, '#' + id + ' renders an inline icon');
  });
});

test('Poster keeps its visible text next to an icon', () => {
  const markup = buttonMarkup('cmp-act-share');
  assert.ok(/<span>\s*Poster\s*<\/span>/.test(markup), 'Poster label text is kept');
  assert.match(markup, /<svg/, 'Poster may be accompanied by an icon');
  assert.match(markup, /aria-label="Poster"/, 'Poster accessible name is kept');
});

test('the drawer uses inline SVG only (no external .svg dependency)', () => {
  const drawer = drawerMarkup();
  assert.ok(!/src="[^"]+\.svg"|href="[^"]+\.svg"/.test(drawer), 'no external .svg files');
  assert.ok((drawer.match(/<svg/g) || []).length >= 5, 'every action has an inline icon');
});

/* ------------------------------------------------------------------ */
/* Like state: muted grey when unliked, danger red when liked.         */
/* ------------------------------------------------------------------ */

test('the like heart is muted grey by default and danger red when liked', () => {
  assert.match(appCss, /#cmp-act-like\s*\{[^}]*color:\s*var\(--cr-muted\)\s*!important/s,
    'unliked heart uses the muted theme colour');
  assert.match(appCss, /#cmp-act-like\.is-liked\s*\{[^}]*color:\s*var\(--cr-danger\)\s*!important/s,
    'liked heart uses the danger theme colour');
  assert.match(appCss, /#cmp-act-like svg\s*\{[^}]*fill:\s*none/s, 'unliked heart is outlined');
  assert.match(appCss, /#cmp-act-like\.is-liked svg\s*\{[^}]*fill:\s*currentColor/s,
    'liked heart is filled with the same colour');
});

function makeButton(id) {
  const classes = new Set();
  const attrs = {};
  return {
    id,
    hidden: false,
    textContent: '',
    title: '',
    classList: {
      toggle(name, force) {
        const on = force === undefined ? !classes.has(name) : !!force;
        if (on) classes.add(name); else classes.delete(name);
      },
      contains(name) { return classes.has(name); }
    },
    setAttribute(name, value) { attrs[name] = String(value); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null; }
  };
}

function likeApi() {
  const code = cut(appJs, '  function updateLikeLabels() {', '  var likesOwner');
  const els = {
    'persistent-like': makeButton('persistent-like'),
    'cmp-act-like': makeButton('cmp-act-like')
  };
  const state = { track: { id: 'crate-1' }, likedIds: Object.create(null) };
  const ctx = {
    $: id => els[id] || null,
    document: { querySelectorAll: () => ({ forEach() {} }) },
    likedIds: state.likedIds,
    tracks: [state.track],
    songsCache: [],
    displayedPlayerTrack: () => state.track
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { ctx, els, state };
}

test('the like action reflects the unliked state', () => {
  const { ctx, els, state } = likeApi();
  state.track._songId = 'song-1';
  ctx.updateLikeLabels();
  const btn = els['cmp-act-like'];
  assert.equal(btn.classList.contains('is-liked'), false, 'no liked styling');
  assert.equal(btn.getAttribute('aria-pressed'), 'false', 'aria-pressed is false');
  assert.equal(btn.getAttribute('aria-label'), 'Tambah ke Liked Songs');
  assert.equal(btn.title, 'Tambah ke Liked Songs');
  assert.equal(els['persistent-like'].getAttribute('aria-label'), 'Tambah ke Liked Songs',
    'mobile and desktop labels agree');
});

test('the like action reflects the liked state immediately', () => {
  const { ctx, els, state } = likeApi();
  state.track._songId = 'song-1';
  state.likedIds['song-1'] = true;
  ctx.updateLikeLabels();
  const btn = els['cmp-act-like'];
  assert.equal(btn.classList.contains('is-liked'), true, 'liked styling applied');
  assert.equal(btn.getAttribute('aria-pressed'), 'true', 'aria-pressed is true');
  assert.equal(btn.getAttribute('aria-label'), 'Hapus dari Liked Songs');
  assert.equal(btn.title, 'Hapus dari Liked Songs');
  assert.equal(els['persistent-like'].textContent, '♥', 'desktop heart is filled too');
});

test('the like action follows the displayed track', () => {
  const { ctx, els, state } = likeApi();
  state.track._songId = 'song-1';
  state.likedIds['song-1'] = true;
  ctx.updateLikeLabels();
  assert.equal(els['cmp-act-like'].classList.contains('is-liked'), true);

  // Switching to a track that is not liked clears the state.
  state.track = { id: 'crate-2', _songId: 'song-2' };
  ctx.updateLikeLabels();
  assert.equal(els['cmp-act-like'].classList.contains('is-liked'), false, 'state follows the new track');
  assert.equal(els['cmp-act-like'].getAttribute('aria-pressed'), 'false');
  assert.equal(els['cmp-act-like'].getAttribute('aria-label'), 'Tambah ke Liked Songs');
});

test('a crate track resolves its liked state through the linked song row', () => {
  const { ctx, els, state } = likeApi();
  state.track = { id: 'crate-9' };
  ctx.songsCache = [{ source_crate_track_id: 'crate-9', id: 'song-9' }];
  state.likedIds['song-9'] = true;
  ctx.updateLikeLabels();
  assert.equal(els['cmp-act-like'].classList.contains('is-liked'), true,
    'the linked published song decides the heart state');
});

/* ------------------------------------------------------------------ */
/* Responsive layout: two full rows, no empty cell, no overflow.       */
/* ------------------------------------------------------------------ */

test('the five actions fill two grid rows with no empty cell', () => {
  const drawer = drawerMarkup();
  const items = drawer.match(/<button[^>]*class="cmp-more-item[^"]*"[^>]*>/g) || [];
  assert.equal(items.length, 5, 'five action buttons');
  const wide = items.filter(tag => /cmp-more-item--wide/.test(tag)).length;
  assert.equal(wide, 1, 'Poster spans two columns');
  // 3 columns per row: (5 - wide) single cells + wide * 2 = 6 = 2 full rows.
  assert.equal((items.length - wide) + wide * 2, 6, 'the grid is filled exactly');
  assert.ok((items.length - wide) >= 3, 'the first row has three actions');
});

test('the panel grid is mobile-only and cannot overflow', () => {
  const media = styleCss.indexOf('@media (max-width: 768px)');
  assert.ok(media !== -1, 'the mobile breakpoint exists');
  assert.ok(media < styleCss.indexOf('.cmp-more-drawer'),
    'the action panel grid lives inside the mobile media query');
  assert.match(styleCss, /\.cmp-more-drawer\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/s,
    'columns use minmax(0, 1fr) so long content cannot blow out the row');
  assert.match(styleCss, /\.cmp-more-item--wide\s*\{[^}]*grid-column:\s*span 2/s,
    'the wide Poster item spans two columns');
  // Desktop keeps its own player: the compact sheet never renders above 768px.
  assert.match(styleCss, /#chiroot-mobile-player\s*\{\s*display:\s*none/s,
    'the compact player is hidden on desktop');
});

test('icon sizing, radius and spacing stay consistent across the panel', () => {
  assert.match(appCss, /\.cmp-more-item svg\s*\{[^}]*width:\s*18px[^}]*height:\s*18px/s,
    'all panel icons share one size');
  const drawer = drawerMarkup();
  const strokes = drawer.match(/stroke-width="2"/g) || [];
  assert.equal(strokes.length, 5, 'all five icons share the same stroke weight');
});
