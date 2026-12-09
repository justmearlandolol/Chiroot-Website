const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/app.js', 'utf8');
const html = fs.readFileSync('Main.html', 'utf8');

function cut(start, end) {
  const i = source.indexOf(start);
  const j = source.indexOf(end);
  assert.ok(i > -1 && j > i, 'slice markers: ' + start);
  return source.slice(i, j);
}

/* The artist page is rendered from the same catalog rows Discover uses, so it
   can be exercised without a browser: give it a document stub and a song list. */
function setup(options = {}) {
  const code = [
    cut('  function esc(s) {', '  function authed()'),
    cut('  function isHttpUrl(path) {', '  function songAudioUrl(song)'),
    cut('  function fmtDur(sec) {', '  function initials(name) {'),
    cut('  function songCoverUrl(song) {', '  function fmtDate(iso)'),
    cut('  function initials(name) {', '  function cleanSearch('),
    cut('  function isSongPlaying(songId) {', '  function songToTrack(song)'),
    cut('  function artistSongs(name, rows) {', '  function openArtist(name)'),
  ].join('\n');

  const nodes = Object.create(null);
  const node = id => ({
    id, hidden: false, disabled: false, textContent: '', innerHTML: '', style: {},
    dataset: {}, attrs: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    querySelector: () => null,
    querySelectorAll: () => [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {}
  });
  const $ = id => {
    if (!(id in nodes)) nodes[id] = node(id);
    return nodes[id];
  };

  const ctx = {
    $, document: { querySelectorAll: () => [] },
    window: {}, console,
    discState: { items: options.items || [], home: [] },
    likedIds: options.likedIds || Object.create(null),
    artistName: options.artist || '',
    artistEntries: options.entries || [],
    artistRequest: 0,
    SONGS_BUCKET: 'chiroot-shared', CRATE_BUCKET: 'chiroot-crate',
    SONGS: '/rest/v1/songs', SONG_SELECT: 'id,title,artist',
    ICONS: { note: '<svg/>', play: '<svg/>' },
    caBase: () => 'https://supabase.test',
    // helpers the renderer reaches for
    addedStatus: () => '',
    favBtn: null,
    loadArtistSongs: () => {},
    publicApi: options.publicApi || (() => Promise.resolve([])),
    escapeHtml: s => String(s)
  };
  Object.assign(ctx, options.extra || {});
  vm.createContext(ctx);
  // ctx.artistName is captured by the closure through `var artistName`; expose it.
  vm.runInContext('var ' + 'artistName = ' + JSON.stringify(options.artist || '') + ';\n' +
    'var artistEntries = [];\nvar artistRequest = 0;\n' + code +
    '\n__api = { renderArtistView: renderArtistView, artistSongs: artistSongs, setArtist: function (n) { artistName = n; } };', ctx, { filename: 'artist.js' });
  return { ctx, api: ctx.__api, nodes, $ };
}

const song = (id, artist, over) => Object.assign({
  id, title: 'Song ' + id, artist, album: null, audio_path: 'admin/' + id + '.mp3',
  cover_path: 'admin/' + id + '.jpg', source_bucket: 'chiroot-shared',
  visibility: 'public', duration_seconds: 180, published_at: '2026-12-01T00:00:00Z'
}, over || {});

test('the artist page exists as its own view with the reference layout', () => {
  assert.match(html, /data-view="artist" id="view-artist"/, 'a dedicated view, not a modal');
  for (const id of ['artist-back', 'artist-hero', 'artist-hero-img', 'artist-page-name',
    'artist-stats', 'artist-play', 'artist-follow', 'artist-tracks']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing #' + id);
  }
});

test('songs are matched to the artist case-insensitively and exactly', () => {
  const rows = [song('a1', 'EVE'), song('a2', 'eve'), song('a3', 'EVE feat. X'), song('a4', 'Other')];
  const { api } = setup({ items: rows });
  const found = api.artistSongs('EvE', rows);
  assert.equal(found.length, 2, 'only exact (case-insensitive) artist matches');
  assert.equal(found.map(s => s.id).join(','), 'a1,a2');
});

test('the profile fills its portrait, name, and real song count', () => {
  const rows = [song('a1', "Her's"), song('a2', "Her's")];
  const { api, nodes } = setup({ items: rows, artist: "Her's" });
  api.renderArtistView();
  assert.equal(nodes['artist-page-name'].textContent, "Her's", 'the name is not double-escaped');
  assert.equal(nodes['artist-hero-img'].hidden, false, 'a portrait is shown when artwork exists');
  assert.match(nodes['artist-hero-img'].src, /a1\.jpg/, "the artist's own cover is the portrait");
  assert.match(nodes['artist-stats'].innerHTML, /2<\/strong> lagu/);
  assert.equal((nodes['artist-tracks'].innerHTML.match(/data-artist-song="/g) || []).length, 2);
});

test('a different artist never inherits the previous portrait', () => {
  const rows = [song('a1', 'EVE'), song('b1', 'Red Velvet', { cover_path: 'admin/red.jpg' })];
  const { api, nodes } = setup({ items: rows, artist: 'EVE' });
  api.renderArtistView();
  assert.match(nodes['artist-hero-img'].src, /a1\.jpg/);
  api.setArtist('Red Velvet');
  api.renderArtistView();
  assert.match(nodes['artist-hero-img'].src, /red\.jpg/, 'the portrait follows the artist');
  assert.match(nodes['artist-page-name'].textContent, /Red Velvet/);
});

test('an artist with no artwork falls back to initials instead of a broken image', () => {
  const rows = [song('a1', 'EVE', { cover_path: null })];
  const { api, nodes } = setup({ items: rows, artist: 'EVE' });
  api.renderArtistView();
  assert.equal(nodes['artist-hero-img'].hidden, true, 'no image element is left empty');
  assert.equal(nodes['artist-hero-fallback'].hidden, false);
  assert.equal(nodes['artist-hero-fallback'].textContent, 'E');
});

test('an artist with no songs says so and disables play', () => {
  const { api, nodes } = setup({ items: [], artist: 'Ghost' });
  api.renderArtistView();
  assert.equal(nodes['artist-play'].disabled, true);
  assert.match(nodes['artist-state'].innerHTML, /Belum ada lagu/);
});

test('the page is addressable by hash so it survives a reload', () => {
  assert.match(source, /function hashArtistName\(\)/, 'the name is read back from the URL');
  assert.match(source, /navigate\('artist\/' \+ encodeURIComponent\(artistName\)\)/, 'opening pushes a shareable hash');
  assert.match(source, /ROUTES = \[[^\]]*'artist'/, 'the router accepts the route');
  // The retired rail must be gone from the app entirely.
  assert.ok(!source.includes('renderDiscNew'), 'New releases no longer has a renderer');
  assert.ok(!html.includes('disc-new-section'), 'and no markup');
});
