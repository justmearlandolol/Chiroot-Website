const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Frontend polish regression tests:
//  1. Liked Songs is pinned inside Playlists as a derived system playlist (no records).
//  2. Profile picture: strict validation, storage upload, safe old-file cleanup.
//  3. Duplicate playback: stable song IDs prevent duplicate player entries and
//     duplicate songs rows.
//  4. App-link menu actions use only verified fallbacks (no invented scheme).
function cut(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, 'missing start marker: ' + startMarker);
  let end = source.indexOf(endMarker);
  assert.ok(end !== -1, 'missing end marker: ' + endMarker);
  if (endMarker.startsWith('     ')) end = source.lastIndexOf('/*', end);
  return source.slice(start, end);
}

const UUID = '11111111-1111-1111-1111-111111111111';

/* ---------------- 1. Liked Songs pinned in Playlists ---------------- */
function playlistSetup() {
  const source = fs.readFileSync('js/app.js', 'utf8');
  const code = cut(source, '  var PLAYLISTS = ', '  function openPlaylistForm(');
  const el = Object.fromEntries(['my-playlists-state', 'my-playlists-list', 'playlist-dialog', 'playlist-picker', 'discover-playlist-search', 'discover-playlist-sort'].map(id => [id, { innerHTML: '', textContent: '', style: {}, value: '' }]));
  el['discover-playlist-sort'].value = 'newest';
  const posts = [];
  const rows = [{ id: UUID, name: 'My list', creator_name: 'Owner', owner_id: 'user-a', visibility: 'private', created_at: '2026-01-01', playlist_items: [] }];
  const ctx = {
    $: id => el[id], SONG_SELECT: 'id,title', PL_SELECT: 'id,name,playlist_items(id,songs(id))', ICONS: { note: '', play: '' },
    likedIds: { 's1': true, 's2': true },
    window: { location: { hash: '' } },
    authed: () => !!ctx.__user, uid: () => ctx.__user || '', songCoverUrl: () => null,
    esc: x => String(x || ''), fmtDate: () => '1 Jan 2026', cleanSearch: x => x, updateLikeLabels: () => {},
    caApiCall: async (path, method) => { if (method === 'POST') posts.push(path); return rows; },
    publicApi: async () => rows
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { ctx, el, posts, rows, setUser: u => { ctx.__user = u; } };
}

test('Liked Songs is pinned first in Playlists as a derived system playlist', async () => {
  const { ctx, el, posts, setUser } = playlistSetup();
  setUser('user-a');
  await ctx.refreshMyPlaylists();
  const html = el['my-playlists-list'].innerHTML;
  const likedIdx = html.indexOf('data-open-liked');
  assert.ok(likedIdx !== -1, 'Liked Songs card rendered');
  assert.ok(likedIdx < html.indexOf('My list'), 'Liked card comes before user playlists');
  assert.match(html, /liked-songs-default\.png/, 'existing Liked artwork preserved');
  assert.match(html, /Liked Songs/);
  assert.match(html, /2 lagu/, 'count derived from the user\u2019s likes');
  assert.match(html, /collection-card/, 'uses the same playlist card styling');
  assert.deepEqual(posts, [], 'no playlist record is created for Liked Songs');
  assert.match(el['my-playlists-list'].innerHTML, /data-open-playlist/, 'user playlists still render');
});

test('Liked Songs count follows the user, guests get the login state', async () => {
  const { ctx, el, setUser } = playlistSetup();
  setUser('user-a');
  await ctx.refreshMyPlaylists();
  assert.match(el['my-playlists-list'].innerHTML, /2 lagu/);
  ctx.likedIds = { 's1': true };
  await ctx.refreshMyPlaylists();
  assert.match(el['my-playlists-list'].innerHTML, /1 lagu/, 'count follows the current user\u2019s likes');
  setUser('');
  await ctx.refreshMyPlaylists();
  assert.doesNotMatch(el['my-playlists-list'].innerHTML, /data-open-liked/, 'no Liked card content leaks to guests');
  assert.match(el['my-playlists-state'].innerHTML, /Login/);
});

/* ---------------- 3. Duplicate playback / library entries ---------------- */
const COMMON_APP_SLICES = source => [
  cut(source, '  function isHttpUrl(path) {', '  function canonicalShareUrl(songId)'),
  cut(source, '  function songToTrack(song) {', '     6. MY SONGS')
];

function playerSetup() {
  const source = fs.readFileSync('js/app.js', 'utf8');
  const code = COMMON_APP_SLICES(source).concat([
    cut(source, '  function ensureTrackSong(track) {', '  function doTrackAction(track, action) {'),
    cut(source, '  function playPlaylistSongs(shuffle) {', "  $('playlist-create')")
  ]).join('\n');
  const els = { 'disc-list': { addEventListener() {} }, 'disc-state': { innerHTML: '', style: {} }, 'disc-more': { addEventListener() {}, style: {}, disabled: false }, 'disc-search': { addEventListener() {} }, 'disc-sort': { addEventListener() {} } };
  const posts = [];
  const ctx = {
    SONG_SELECT: 'id,owner_id,owner_name,title,artist,duration_seconds,audio_path,cover_path,source_crate_track_id,source_bucket,visibility,published_at,created_at',
    SONGS: '/rest/v1/songs', SONGS_BUCKET: 'chiroot-shared', CRATE_BUCKET: 'chiroot-crate',
    $: id => els[id] || ({ addEventListener() {}, style: {}, textContent: '' }),
    document: { addEventListener() {}, querySelectorAll: () => [] },
    window: {},
    authed: () => !!ctx.__user, uid: () => ctx.__user || 'user-1',
    caBase: () => 'https://supabase.test', caApiKey: () => 'anon-key',
    caCratePublicUrl: p => 'https://supabase.test/storage/v1/object/public/chiroot-crate/' + p,
    showToast: () => {}, refreshDiscover: () => {}, renderPlaylist: () => {}, loadTrack: () => {},
    tracks: [], playQueue: [], playlistLoopIds: [], currentIndex: 0, discState: { items: [] },
    caApiCall: async (path, method) => { if (method === 'POST') posts.push([path, method]); return []; },
    fetch: async () => ({ ok: true, json: async () => [] })
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { ctx, posts, setUser: u => { ctx.__user = u; } };
}
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };
const song = over => Object.assign({ id: UUID, title: 'Shared', artist: 'A', audio_path: 'someone/s1.mp3', cover_path: null, source_bucket: 'chiroot-shared', visibility: 'public' }, over || {});

test('playing the same song repeatedly keeps a single player entry', () => {
  const { ctx } = playerSetup();
  ctx.playSong(song());
  ctx.playSong(song());
  ctx.playSong(song({ title: 'Renamed' }));
  assert.equal(ctx.tracks.length, 1, 'no duplicate entry for repeated playback');
  assert.equal(ctx.tracks[0].id, 'song:' + UUID);
  assert.equal(ctx.tracks[0]._songId, UUID);
  assert.equal(ctx.tracks[0].title, 'Renamed', 'entry updated in place');
});

test('playing a library song whose crate track is already present updates it in place', () => {
  const { ctx } = playerSetup();
  const crateTrack = { id: 'crate-9', title: 'Old title', artist: 'Old artist', src: 'https://supabase.test/storage/v1/object/public/chiroot-crate/user/crate-9.mp3', labelColor: '#d84a3a', vinylColor: '#1e1e24', isDemo: false, _audioPath: 'user/crate-9.mp3', _coverPath: 'user/crate-9.jpg' };
  ctx.tracks = [crateTrack];
  ctx.playSong(song({ source_crate_track_id: 'crate-9', title: 'New title' }));
  assert.equal(ctx.tracks.length, 1, 'no second entry for the same audio');
  assert.equal(ctx.tracks[0].id, 'crate-9', 'stable crate id preserved (queue stays valid)');
  assert.equal(ctx.tracks[0]._songId, UUID, 'entry now linked to the song row');
  assert.equal(ctx.tracks[0].title, 'New title');
  assert.equal(ctx.tracks[0]._audioPath, 'user/crate-9.mp3', 'crate file fields preserved');
});

test('guest mode also dedupes playback without touching the network', () => {
  const { ctx, posts, setUser } = playerSetup();
  setUser('');
  ctx.playSong(song());
  ctx.playSong(song());
  assert.equal(ctx.tracks.length, 1);
  assert.deepEqual(posts, [], 'playback never inserts song rows, guest or not');
});

test('ensureTrackSong never creates a songs row from a song-id track', async () => {
  const { ctx, posts, setUser } = playerSetup();
  setUser('user-1');
  const viaId = await ctx.ensureTrackSong({ id: 'song:' + UUID, title: 'Shared' });
  assert.equal(viaId.id, UUID, 'the existing song id is used directly');
  await flush();
  assert.deepEqual(posts, [], 'no POST to songs for a track that is already a song row');
  await assert.rejects(() => ctx.ensureTrackSong({ id: 'song:not-a-uuid', title: 'x' }));
});

test('playPlaylistSongs does not stack duplicate queue entries', () => {
  const { ctx } = playerSetup();
  ctx.detailSongs = [{ songs: song() }, { songs: song() }, { songs: song({ id: '22222222-2222-2222-2222-222222222222' }) }];
  ctx.queueTrackIndex = id => ctx.tracks.findIndex(t => String(t.id) === String(id));
  ctx.saveState = () => {};
  ctx.playPlaylistSongs(false);
  const first = ctx.tracks.find(t => t.id === 'song:' + UUID);
  assert.deepEqual(ctx.playQueue, ['song:22222222-2222-2222-2222-222222222222'],
    'repeated play-all keeps one queue entry per song (first song is now playing)');
  assert.ok(first, 'tracks contain the playlist song once');
  assert.equal(ctx.tracks.filter(t => t.id === 'song:' + UUID).length, 1);
});

test('playPlaylistSongs reuses existing gramophone crate tracks without adding duplicates', () => {
  const { ctx } = playerSetup();
  const UUID2 = '22222222-2222-2222-2222-222222222222';
  let loadedIdx = -1;
  ctx.tracks = [
    { id: 'crate-1', title: 'Crate One', artist: 'A', src: 'https://supabase.test/signed/crate-1.mp3', cover: 'https://supabase.test/signed/crate-1.jpg', labelColor: '#d84a3a', vinylColor: '#1e1e24', _audioPath: 'u/crate-1.mp3' },
    { id: 'crate-2', title: 'Crate Two', artist: 'B', src: 'https://supabase.test/signed/crate-2.mp3', cover: null, labelColor: '#2f8f5b', vinylColor: '#1e1e24', _linkedSongId: UUID2, _audioPath: 'u/crate-2.mp3' },
    { id: 'song:' + UUID, title: 'Stale Duplicate', artist: 'A', src: 'https://supabase.test/old.mp3', _songId: UUID }
  ];
  ctx.detailSongs = [
    { songs: song({ id: UUID, title: 'Crate One', source_crate_track_id: 'crate-1' }) },
    { songs: song({ id: UUID2, title: 'Crate Two', source_crate_track_id: null }) }
  ];
  ctx.queueTrackIndex = id => ctx.tracks.findIndex(t => String(t.id) === String(id));
  ctx.loadTrack = idx => { loadedIdx = idx; };
  ctx.saveState = () => {};

  ctx.playPlaylistSongs(false);
  assert.equal(ctx.tracks.length, 2);
  assert.deepEqual(Array.from(ctx.tracks, t => t.id), ['crate-1', 'crate-2']);
  assert.equal(ctx.tracks[0].src, 'https://supabase.test/signed/crate-1.mp3');
  assert.equal(ctx.tracks[0].labelColor, '#d84a3a');
  assert.equal(ctx.tracks[0].cover, 'https://supabase.test/signed/crate-1.jpg');
  assert.deepEqual(ctx.playQueue, ['crate-2']);
  assert.equal(loadedIdx, 0);

  ctx.playPlaylistSongs(true);
  ctx.playSong(ctx.detailSongs[0].songs);
  assert.equal(ctx.tracks.length, 2);
  assert.deepEqual(Array.from(ctx.tracks, t => t.id), ['crate-1', 'crate-2']);
});

function songMenuSetup(viewport) {
  const source = fs.readFileSync('js/app.js', 'utf8');
  const code = cut(source, '  function closeSongMenus(except) {', '  function displayedPlayerTrack()');
  const docCapture = [], docBubble = [], docKey = [], docInput = [], winScroll = [], winResize = [];
  let vw = (viewport && viewport.w) || 1440;
  let vh = (viewport && viewport.h) || 900;
  const bars = {};
  function makeClassList() {
    const set = new Set();
    return {
      add: c => set.add(c),
      remove: c => set.delete(c),
      contains: c => set.has(c)
    };
  }
  const body = {
    children: [],
    appendChild(child) {
      if (child.parentNode && child.parentNode.removeChild) child.parentNode.removeChild(child);
      child.parentNode = body;
      body.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = body.children.indexOf(child);
      if (idx !== -1) body.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    contains(node) {
      let cur = node;
      while (cur) { if (cur === body) return true; cur = cur.parentNode; }
      return false;
    }
  };
  function makeMenu(opts) {
    const scroller = opts.scroller || null;
    const summary = {
      attrs: {},
      focused: false,
      parentNode: null,
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] || null; },
      focus() { this.focused = true; },
      getBoundingClientRect: () => opts.anchorRect(),
      closest(sel) {
        if (sel === '.song-menu summary') return summary;
        if (sel === '.song-menu') return menu;
        return null;
      }
    };
    const btn = {
      parentNode: null,
      closest(sel) {
        if (sel === '.song-menu-panel button') return btn;
        if (sel === '.song-menu') return panel.parentNode === menu ? menu : null;
        return null;
      }
    };
    const panel = {
      style: {},
      classList: makeClassList(),
      parentNode: null,
      children: [btn],
      getBoundingClientRect: () => ({ left: 0, top: 0, width: opts.panelW || 210, height: opts.panelH || 180 }),
      contains(node) { return node === panel || node === btn; },
      closest(sel) { return sel === '.song-menu' && panel.parentNode === menu ? menu : null; }
    };
    btn.parentNode = panel;
    const menu = {
      open: false,
      isConnected: true,
      children: [summary, panel],
      appendChild(child) {
        if (child.parentNode && child.parentNode.removeChild) child.parentNode.removeChild(child);
        child.parentNode = menu;
        if (!menu.children.includes(child)) menu.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = menu.children.indexOf(child);
        if (idx !== -1) menu.children.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      querySelector(sel) {
        if (sel === 'summary') return summary;
        if (sel === '.song-menu-panel') return menu.children.includes(panel) ? panel : null;
        return null;
      },
      closest(sel) { return sel === '.playlist-wrap' ? scroller : null; }
    };
    summary.parentNode = menu;
    panel.parentNode = menu;
    menus.push(menu);
    return { menu, summary, panel, btn };
  }
  const menus = [];
  const document = {
    documentElement: { get clientWidth() { return vw; } },
    body,
    getElementById: id => bars[id] || null,
    querySelector(sel) {
      if (sel === 'details.song-menu[open]') return menus.find(m => m.open) || null;
      if (sel === '.app-bottomnav') return bars['app-bottomnav'] || null;
      if (sel === '#chiroot-mobile-player .cmp-mini') return bars['cmp-mini'] || null;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'details.song-menu[open]') return menus.filter(m => m.open);
      return [];
    },
    addEventListener(type, fn, capture) {
      if (type === 'click') (capture ? docCapture : docBubble).push(fn);
      if (type === 'keydown') docKey.push(fn);
      if (type === 'input') docInput.push(fn);
    }
  };
  const window = {
    get innerWidth() { return vw; },
    get innerHeight() { return vh; },
    getComputedStyle: el => ({ display: el && el._display ? el._display : 'block', pointerEvents: el && el._pe ? el._pe : 'auto' }),
    requestAnimationFrame: fn => fn(),
    addEventListener(type, fn) {
      if (type === 'scroll') winScroll.push(fn);
      if (type === 'resize') winResize.push(fn);
    }
  };
  const ctx = {
    document, window,
    updateLikeLabels: () => {},
    toggleLike: () => {},
    playSong: () => {},
    discState: { items: [] }, songsCache: [], detailSongs: [], likedSongs: []
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  function click(target) {
    let prevented = false;
    const ev = { target, preventDefault() { prevented = true; } };
    docCapture.forEach(fn => fn(ev));
    docBubble.forEach(fn => fn(ev));
    return prevented;
  }
  return {
    ctx, body, bars, makeMenu, click,
    setViewport(w, h) { vw = w; vh = h; winResize.forEach(fn => fn()); },
    scroll(target) { winScroll.forEach(fn => fn({ target })); },
    keydown(key) { docKey.forEach(fn => fn({ key })); }
  };
}

test('three-dot song menus omit desktop and mobile open-in-app options everywhere', () => {
  const app = fs.readFileSync('js/app.js', 'utf8');
  const main = fs.readFileSync('Main.html', 'utf8');
  for (const forbidden of ['SONG_APP_BUTTONS', 'data-song-app', 'openSongInApp', 'CHIROOT_APP_SONG_URL', 'Buka di aplikasi desktop', 'Buka di aplikasi mobile']) {
    assert.ok(!app.includes(forbidden), 'js/app.js omits ' + forbidden);
    assert.ok(!main.includes(forbidden), 'Main.html omits ' + forbidden);
  }
});

test('three-dot song menu portals to body and positions cleanly across desktop, tablet, and mobile viewports', () => {
  const env = songMenuSetup({ w: 1440, h: 900 });
  env.bars['persistent-player'] = { hidden: false, getBoundingClientRect: () => ({ top: 810, height: 90 }) };
  let anchor = { left: 920, right: 960, top: 700, bottom: 734, width: 40, height: 34 };
  const scroller = { getBoundingClientRect: () => ({ top: 440, bottom: 760 }) };
  const m1 = env.makeMenu({ scroller, anchorRect: () => anchor, panelW: 210, panelH: 180 });

  const prevented = env.click(m1.summary);
  assert.equal(prevented, true);
  assert.equal(m1.menu.open, true);
  assert.equal(m1.panel.parentNode, env.body);
  assert.equal(m1.panel.classList.contains('song-menu-floating'), true);
  assert.equal(m1.panel.style.position, 'fixed');
  assert.equal(m1.panel.style.left, '750px');
  assert.equal(m1.panel.style.top, '514px');

  env.bars['persistent-player'].hidden = true;
  env.bars['app-bottomnav'] = { hidden: false, getBoundingClientRect: () => ({ top: 1120, height: 60 }) };
  anchor = { left: 740, right: 780, top: 500, bottom: 534, width: 40, height: 34 };
  env.setViewport(820, 1180);
  assert.equal(m1.panel.style.left, '570px');
  assert.equal(m1.panel.style.top, '540px');

  env.bars['app-bottomnav'] = { hidden: false, getBoundingClientRect: () => ({ top: 784, height: 60 }) };
  env.bars['cmp-mini'] = { getBoundingClientRect: () => ({ top: 716, height: 58 }) };
  anchor = { left: 108, right: 148, top: 620, bottom: 654, width: 40, height: 34 };
  m1.menu.closest = () => null;
  env.setViewport(390, 844);
  assert.equal(m1.panel.style.left, '108px');
  assert.equal(m1.panel.style.top, '434px');

  anchor = { left: 260, right: 300, top: 120, bottom: 154, width: 40, height: 34 };
  env.setViewport(320, 568);
  assert.equal(m1.panel.style.left, '90px');
  assert.equal(m1.panel.style.top, '160px');

  env.click(m1.summary);
  assert.equal(m1.menu.open, false);
  assert.equal(m1.panel.parentNode, m1.menu);
  assert.equal(m1.panel.classList.contains('song-menu-floating'), false);
});

test('three-dot song menu restores panel on action click, Escape, outside click, and scroll out of crate bounds', () => {
  const env = songMenuSetup({ w: 1280, h: 800 });
  let a1 = { left: 800, right: 840, top: 500, bottom: 534, width: 40, height: 34 };
  let a2 = { left: 800, right: 840, top: 560, bottom: 594, width: 40, height: 34 };
  const scroller = { getBoundingClientRect: () => ({ top: 380, bottom: 640 }) };
  const m1 = env.makeMenu({ scroller, anchorRect: () => a1, panelW: 200, panelH: 150 });
  const m2 = env.makeMenu({ scroller, anchorRect: () => a2, panelW: 200, panelH: 150 });

  env.click(m1.summary);
  assert.equal(m1.panel.parentNode, env.body);
  env.click(m2.summary);
  assert.equal(m1.menu.open, false);
  assert.equal(m1.panel.parentNode, m1.menu);
  assert.equal(m2.menu.open, true);
  assert.equal(m2.panel.parentNode, env.body);

  env.click(m2.btn);
  assert.equal(m2.menu.open, false);
  assert.equal(m2.panel.parentNode, m2.menu);
  assert.equal(m2.summary.focused, true);

  env.click(m1.summary);
  a1 = { left: 800, right: 840, top: 470, bottom: 504, width: 40, height: 34 };
  env.scroll(scroller);
  assert.equal(m1.menu.open, true);
  assert.equal(m1.panel.style.top, '510px');

  a1 = { left: 800, right: 840, top: 320, bottom: 354, width: 40, height: 34 };
  env.scroll(scroller);
  assert.equal(m1.menu.open, false);
  assert.equal(m1.panel.parentNode, m1.menu);

  a1 = { left: 800, right: 840, top: 470, bottom: 504, width: 40, height: 34 };
  env.click(m1.summary);
  env.keydown('Escape');
  assert.equal(m1.menu.open, false);
  assert.equal(m1.panel.parentNode, m1.menu);

  env.click(m1.summary);
  env.click({ closest: () => null });
  assert.equal(m1.menu.open, false);
  assert.equal(m1.panel.parentNode, m1.menu);
});

/* Profile media drafts, confirmed writes and safe replacement. */
function pfpSetup() {
  const html = fs.readFileSync('Main.html', 'utf8');
  const profile = { id: 'user-1', display_name: 'User', email: 'u@example.com', pfp: '', banner_path: null };
  const events = [];
  const ctx = {
    crypto: globalThis.crypto, Blob, DOMException, clearTimeout, setTimeout,
    CHIROOT_CRATE_BUCKET: 'chiroot-crate',
    caBase: () => 'https://supabase.test',
    ChirootAuth: { session: { user: { id: profile.id } }, profile },
    caStorageUpload: async (path, blob, type, upsert, strict, signal) => {
      events.push({ op: 'upload', path, size: blob.size, type, upsert, strict, signal });
    },
    caStorageDelete: async path => { events.push({ op: 'delete', path }); },
    caApiCall: async (path, method, fields) => {
      events.push({ op: method, path, fields });
      if (path.startsWith('/rest/v1/playlists?')) return [];
      return [{ ...profile, ...fields }];
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(cut(html, 'const caRefreshPromises', 'async function caRefreshAccountSession(') +
    cut(html, 'function caCratePublicUrl(path)', 'function caLoadImage(url)') +
    fs.readFileSync('js/profile-media.js', 'utf8'), ctx);
  const media = ctx.ChirootProfileMedia;
  const controller = new AbortController();
  const context = ctx.caCaptureAuthContext();
  const save = (assets, original = profile) => media.save({
    context, original, fields: { display_name: 'Updated' }, assets, signal: controller.signal
  });
  return { ctx, media, profile, controller, save, events };
}

const jpeg = new Blob(['photo'], { type: 'image/jpeg' });
const gif = new Blob(['animation'], { type: 'image/gif' });
const png = new Blob(['transparent'], { type: 'image/png' });
const oldBanner = 'user-1/profile/banner-' + 'c'.repeat(32) + '.gif';

test('profile image validation requires matching extension and MIME, with separate 5/15 MiB limits', () => {
  const { media } = pfpSetup();
  const f = (name, type, size = 100) => ({ name, type, size });
  const mb = 1024 * 1024;
  for (const [name, type] of [['a.png','image/png'], ['a.JPG','image/jpeg'], ['a.jpeg','image/jpeg'], ['a.webp','image/webp']]) {
    media.validate('avatar', f(name, type, 5 * mb));
  }
  for (const file of [f('a.gif','image/gif'), f('a.txt','image/png'), f('a.png',''), f('', 'image/png'), f('a.png','image/jpeg')]) {
    assert.throws(() => media.validate('avatar', file), /PNG, JPEG/);
  }
  media.validate('banner', f('a.gif', 'image/gif', 15 * mb));
  media.validate('banner', f('a.PNG', 'image/png'));
  assert.throws(() => media.validate('banner', f('a.png', 'image/gif')), /GIF atau PNG/);
  assert.throws(() => media.validate('banner', f('a.jpg', 'image/jpeg')), /GIF atau PNG/);
  assert.throws(() => media.validate('avatar', f('a.png', 'image/png', 5 * mb + 1)), /5 MB/);
  assert.throws(() => media.validate('banner', f('a.gif', 'image/gif', 15 * mb + 1)), /15 MB/);
  assert.throws(() => media.validate('avatar', null), /Pilih file/);
  assert.throws(() => media.validate('avatar', f('empty.png', 'image/png', 0)), /kosong/);
});

test('optimization is a local draft; completion and abort both release the worker', async () => {
  const { ctx, media, controller, events } = pfpSetup();
  let worker, stopped = 0;
  ctx.Worker = class {
    constructor() { worker = this; }
    postMessage(data) { this.job = data; }
    terminate() { stopped++; }
  };
  const file = new File([gif], 'moving.gif', { type: gif.type });
  const draft = media.prepare('banner', file, controller.signal);
  assert.equal(worker.job.limit, 1572864);
  worker.onmessage({ data: { result: gif } });
  assert.equal(await draft, gif);
  assert.equal(stopped, 1);
  const pending = media.prepare('banner', file, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(stopped, 2);
  assert.deepEqual(events, [], 'neither selection touched Storage or profiles');
});

test('oversized or wrong-format optimization results never reach storage', async () => {
  const { save, events } = pfpSetup();
  for (const [kind, type, max] of [['avatar','image/jpeg',512000], ['avatar','image/png',512000],
    ['banner','image/gif',1572864], ['banner','image/png',1048576]]) {
    await assert.rejects(save({ [kind]: new Blob([new Uint8Array(max + 1)], { type }) }), /melebihi batas/);
  }
  await assert.rejects(save({ avatar: gif }), /tidak valid/);
  await assert.rejects(save({ banner: jpeg }), /tidak valid/);
  assert.deepEqual(events, []);
});

test('profile media is uploaded once per fresh key, then committed together with guarded old references', async () => {
  const { ctx, profile, events, save, controller } = pfpSetup();
  const avatar = 'user-1/profile/avatar-mx16f6e7-wyr99i.jpg';
  profile.pfp = ctx.caCratePublicUrl(avatar);
  profile.banner_path = oldBanner;
  const updated = await save({ avatar: jpeg, banner: gif });
  assert.deepEqual(events.map(e => e.op), ['upload','upload','PATCH','delete','GET','delete']);
  const [photo, banner, patch] = events;
  assert.match(photo.path, /^user-1\/profile\/avatar-[a-f0-9]{32}\.jpg$/);
  assert.match(banner.path, /^user-1\/profile\/banner-[a-f0-9]{32}\.gif$/);
  assert.equal(photo.type, jpeg.type);
  assert.equal(banner.type, gif.type);
  for (const upload of [photo, banner]) {
    assert.ok(upload.size > 0 && upload.strict && !upload.upsert);
    assert.equal(upload.signal, controller.signal);
  }
  const filter = new URL(patch.path, ctx.caBase()).searchParams;
  assert.equal(filter.get('id'), 'eq.user-1');
  assert.equal(filter.get('pfp'), 'eq.' + profile.pfp);
  assert.equal(filter.get('banner_path'), 'eq.' + oldBanner);
  assert.equal(updated.pfp, ctx.caCratePublicUrl(photo.path));
  assert.equal(updated.banner_path, banner.path);
  assert.equal(updated.display_name, 'Updated');
  assert.equal(events[3].path, oldBanner);
  assert.ok(events[4].path.includes('creator_image=eq.'));
  assert.equal(events[5].path, avatar);
  events.length = 0;
  await save({});
  assert.deepEqual(Object.keys(events[0].fields), ['display_name'], 'name-only changes do not rewrite media');
});

test('onboarding creates one profile after upload and does not PATCH a non-existent row', async () => {
  const { events, save } = pfpSetup();
  const result = await save({ avatar: png }, null);
  assert.match(result.pfp, /\/user-1\/profile\/avatar-[0-9a-f]{32}\.png$/);
  assert.deepEqual(events.map(e => e.op), ['upload', 'POST']);
  assert.equal(events[1].fields.id, 'user-1');
});

test('a failed second upload cleans the confirmed first upload, never the conflicting key or old media', async () => {
  const { ctx, events, save, profile } = pfpSetup();
  profile.banner_path = oldBanner;
  const upload = ctx.caStorageUpload;
  ctx.caStorageUpload = async (...args) => {
    if (args[2] === gif.type) throw new Error('conflict');
    await upload(...args);
  };
  await assert.rejects(save({ avatar: jpeg, banner: gif }), /conflict/);
  assert.deepEqual(events.map(e => e.op), ['upload', 'delete']);
  assert.equal(events[1].path, events[0].path);
  assert.equal(profile.banner_path, oldBanner);
});

test('an unconfirmed PATCH rechecks the profile before cleaning up; a lost success is not rolled back', async () => {
  const { ctx, events, save, profile } = pfpSetup();
  profile.banner_path = oldBanner;
  ctx.caUpdateProfile = async () => null;
  await assert.rejects(save({ banner: png }));
  assert.deepEqual(events.map(e => e.op), ['upload','GET','delete']);
  assert.equal(events[2].path, events[0].path);
  events.length = 0;
  let committed;
  ctx.caUpdateProfile = async fields => { committed = { ...profile, ...fields }; throw new Error('lost response'); };
  ctx.caFetchProfile = async () => committed;
  assert.equal((await save({ banner: png })).banner_path, events[0].path);
  assert.equal(events[1].path, oldBanner);
  events.length = 0;
  ctx.caFetchProfile = async () => { throw new Error('offline'); };
  await assert.rejects(save({ banner: png }));
  assert.deepEqual(events.map(e => e.op), ['upload'], 'both objects survive an ambiguous commit');
});

test('removal never touches foreign objects, referenced avatar snapshots, or paths whose references could not be checked', async () => {
  const { ctx, profile, events, save, media } = pfpSetup();
  profile.pfp = ctx.caCratePublicUrl('user-2/profile/avatar-foreign.jpg');
  profile.banner_path = oldBanner.replace('user-1', 'user-2');
  const updated = await save({ avatar: null, banner: null });
  assert.deepEqual(events.map(e => e.op), ['PATCH']);
  assert.equal(updated.pfp, '');
  assert.equal(updated.banner_path, null);
  assert.equal(media.ownPath('avatar', 'data:image/png;base64,xx', profile.id), null);
  assert.equal(media.ownPath('banner', 'user-1/profile/../music.mp3', profile.id), null);
  profile.pfp = ctx.caCratePublicUrl('user-1/profile/avatar-old.jpg');
  const call = ctx.caApiCall;
  for (const refs of [[{ id: 'playlist' }], null]) {
    ctx.caApiCall = async (...args) => {
      if (!args[0].startsWith('/rest/v1/playlists?')) return call(...args);
      if (!refs) throw new Error('offline');
      return refs;
    };
    await save({ avatar: null });
    assert.ok(!events.some(e => e.op === 'delete'));
  }
});

test('cancelled uploads and account switches cannot publish another user’s draft', async () => {
  const { ctx, save, events, controller } = pfpSetup();
  const pending = save({ avatar: jpeg });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(events.map(e => e.op), ['upload','delete']);
  const second = pfpSetup();
  const saving = second.save({ avatar: jpeg, banner: gif });
  second.ctx.ChirootAuth.session.user.id = 'user-2';
  await assert.rejects(saving, /Akun berubah/);
  assert.deepEqual(second.events.map(e => e.op), ['upload']);
  ctx.ChirootAuth.session = null;
  await assert.rejects(save({ avatar: jpeg }), /Akun berubah/);
});

test('caSanitizeProfile preserves both https storage URLs and data URLs while rejecting unsafe values', () => {
  const { ctx } = pfpSetup();
  const storageUrl = 'https://astuagdezahmuuwjoghf.supabase.co/storage/v1/object/public/chiroot-crate/f8fc9e57-6bee-4ac0-ade1-c5c60d77ab7d/profile/avatar-mx16f6e7-wyr99i.jpg';
  const sanitized = ctx.caSanitizeProfile({
    id: 'user-1',
    display_name: 'Arlando type',
    email: 'arlando.1703014@bpkpenabur.sch.id',
    pfp: storageUrl,
    description: '',
    banner_color: '#d84a3a'
  }, 'user-1');
  assert.equal(sanitized.pfp, storageUrl);

  const dataUrl = 'data:image/jpeg;base64,iVBORw0KGgoAAAANSUhEUg==';
  assert.equal(ctx.caSanitizeProfile({ id: 'user-1', pfp: dataUrl }, 'user-1').pfp, dataUrl);
  assert.equal(ctx.caSanitizeProfile({ id: 'user-1', pfp: 'http://insecure.example/a.jpg' }, 'user-1').pfp, '');
  assert.equal(ctx.caSanitizeProfile({ id: 'user-1', pfp: 'javascript:alert(1)' }, 'user-1').pfp, '');
  assert.equal(ctx.caSanitizeProfile({ id: 'user-1', pfp: 'https://bad.example/"onerror="1' }, 'user-1').pfp, '');
  assert.equal(ctx.caSanitizeProfile({ id: 'user-1', banner_path: oldBanner }, 'user-1').banner_path, oldBanner);
  assert.equal(ctx.caSanitizeProfile({ id: 'user-1', banner_path: 'https://bad.test/a.png' }, 'user-1').banner_path, null);
});
