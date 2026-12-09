const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Exercise the real Discover / Search renderers without a browser or network.
function cut(source, start, end) {
  const i = source.indexOf(start);
  assert.notEqual(i, -1, `start marker not found: ${start}`);
  const j = source.indexOf(end, i + start.length);
  assert.notEqual(j, -1, `end marker not found: ${end}`);
  return source.slice(i, j);
}

function setup(options = {}) {
  const source = fs.readFileSync('js/app.js', 'utf8');
  const code = [
    cut(source, '  function greetingFor(date) {', '  /* ---------- viewing / playback of a mixed item'),
    cut(source, '  var searchState = {', '  document.querySelectorAll(\'.search-tab\')'),
  ].join('\n');

  const ids = ['disc-greeting', 'disc-avatar', 'disc-feature-wrap', 'disc-quick-section', 'disc-quick',
    'disc-mixes-section', 'disc-mixes', 'disc-artists-section', 'disc-artists',
    'disc-list', 'disc-all-count', 'disc-state', 'disc-more', 'disc-sort',
    'search-input', 'search-clear', 'search-results', 'search-sections', 'search-state',
    'search-recents', 'search-remove-all', 'recent-list', 'search-empty', 'search-empty-art',
    'search-recents-state'];
  const el = Object.fromEntries(ids.map(id => [id, { innerHTML: '', textContent: '', hidden: false, style: {}, value: '', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] }]));
  el['search-empty'].querySelector = () => ({ textContent: '' });
  el['disc-quick-section'].hidden = true;
  el['disc-mixes-section'].hidden = true;
  el['disc-artists-section'].hidden = true;

  const calls = [];
  const rows = options.rows || [];
  const recents = options.recents || [];
  const memberships = options.memberships || [];

  const ctx = {
    $: id => el[id] || null,
    document: { addEventListener() {}, querySelectorAll: () => [] },
    window: { location: { hash: options.hash || '#/search' }, setTimeout, clearTimeout, confirm: () => true },
    PAGE_SIZE: 24,
    SONGS: '/rest/v1/songs',
    SONG_SELECT: 'id,owner_id,owner_name,title,artist,album,duration_seconds,audio_path,cover_path,source_bucket,visibility,published_at,created_at',
    PLAYLISTS: '/rest/v1/playlists',
    PL_SELECT: 'id,owner_id,name,visibility,creator_name,creator_path,cover_path,created_at,playlist_items(id,position,added_at,song_id,songs(id,title,artist,cover_path,source_bucket))',
    ICONS: { note: '', play: '' },
    likedIds: options.likedIds || {},
    likeStateOwner: '',
    myPlaylists: [],
    publicPlaylists: [],
    discState: { items: [], home: null, loaded: false, loading: false, offset: 0, sort: 'newest', request: 0, homeRequest: 0, search: '' },
    searchState: null,
    esc: v => String(v == null ? '' : v).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])),
    initials: v => String(v || '?').slice(0, 2).toUpperCase(),
    fmtDur: () => '3:00',
    fmtDate: () => '1 Des 2026',
    cleanSearch: q => String(q || '').replace(/[,()*]/g, ' ').trim(),
    songCoverUrl: s => (s && s.cover_path ? 'https://cdn/' + s.cover_path : null),
    playlistCoverUrl: p => (p && p.cover_path ? 'https://cdn/' + p.cover_path : null),
    songAudioUrl: s => 'https://cdn/' + (s && s.audio_path),
    sortItems: list => (list || []).slice().sort((a, b) => a.position - b.position),
    authed: () => !!options.user,
    uid: () => options.user || '',
    profile: () => options.profile || null,
    tracks: [], currentIndex: 0, playQueue: [],
    ChirootAuth: { session: options.user ? { user: { id: options.user } } : null },
    showToast(msg) { calls.push(['toast', msg]); },
    logDeveloperError() {},
    friendlyErrorMessage: err => String((err && err.message) || err),
    updateLikeLabels() {},
    updateAddedIndicators() {},
    refreshLikeStates() {},
    refreshPlaylistMembership() {},
    saveState() {},
    renderPlaylist() {},
    loadTrack() {},
    upsertSongTrack: s => { ctx.tracks.push({ id: 'song:' + s.id, _songId: s.id }); return ctx.tracks.length - 1; },
    caPersistDynamicSongTracks() {},
    fetchPublicSongs: async opts => {
      calls.push(['fetchPublicSongs', JSON.stringify(opts || {})]);
      return rows.slice(opts && opts.offset ? opts.offset : 0, (opts && opts.offset ? opts.offset : 0) + 24);
    },
    publicApi: async path => {
      calls.push(['publicApi', path]);
      if (decodeURIComponent(path).includes('/rest/v1/playlists')) return [];
      return rows;
    },
    caApiCall: async (path, method, body) => {
      calls.push(['caApiCall', path, method, body]);
      if (path.startsWith('/rest/v1/rpc/playlist_my_song_ids')) return memberships;
      if (path.startsWith('/rest/v1/search_history')) {
        if (method === 'DELETE') return [];
        return recents;
      }
      if (path.includes('playlists?select=')) return [];
      return [];
    }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  // searchState is declared inside the slice, expose it for assertions.
  ctx.searchState = vm.runInContext('searchState', ctx);
  return { ctx, el, calls };
}

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };

const song = (id, over) => Object.assign({
  id, title: 'Song ' + id, artist: 'Artist ' + id, album: 'Album X',
  audio_path: 'admin/' + id + '.mp3', cover_path: 'admin/' + id + '.jpg',
  source_bucket: 'chiroot-shared', visibility: 'public', duration_seconds: 180,
  published_at: '2026-12-01T00:00:00Z'
}, over || {});

/* ---------------------------- Discover ---------------------------- */

test('greeting follows the local clock', () => {
  const { ctx } = setup();
  const at = h => new Date(2026, 11, 9, h, 0, 0);
  assert.equal(ctx.greetingFor(at(6)), 'Selamat pagi');
  assert.equal(ctx.greetingFor(at(12)), 'Selamat siang');
  assert.equal(ctx.greetingFor(at(17)), 'Selamat sore');
  assert.equal(ctx.greetingFor(at(21)), 'Selamat malam');
  assert.equal(ctx.greetingFor(at(2)), 'Selamat malam');
});

test('Discover renders the featured record from real catalog rows', () => {
  const { ctx, el } = setup({ rows: [song('a1'), song('a2')] });
  ctx.renderFeatured([song('a1', { title: 'Underdog', artist: 'EVE' }), song('a2')]);
  assert.match(el['disc-feature-wrap'].innerHTML, /Underdog/);
  assert.match(el['disc-feature-wrap'].innerHTML, /EVE/);
  assert.match(el['disc-feature-wrap'].innerHTML, /data-disc-play="a1"/);
  assert.match(el['disc-feature-wrap'].innerHTML, /data-disc-like="a1"/);
  assert.match(el['disc-feature-wrap'].innerHTML, /data-disc-more="a1"/);
});

test('an empty catalog shows an honest empty feature, never a demo list', () => {
  const { ctx, el } = setup({ rows: [] });
  ctx.renderFeatured([]);
  assert.match(el['disc-feature-wrap'].innerHTML, /Belum ada lagu di katalog/);
  assert.doesNotMatch(el['disc-feature-wrap'].innerHTML, /data-disc-play/);

  ctx.renderQuick([]);
  assert.equal(el['disc-quick-section'].hidden, true, 'quick access hides when there is nothing real to show');

  ctx.renderDiscArtists([song('a1')]);
  assert.equal(el['disc-artists-section'].hidden, true, 'a single artist is not a "popular artists" rail');
});

test('the New releases rail is gone: the catalogue grid replaced it', () => {
  assert.ok(!fs.readFileSync('Main.html', 'utf8').includes('disc-new-section'),
    'no second, duplicate catalogue list');
  assert.ok(!('renderDiscNew' in setup({}).ctx), 'and no renderer left behind');
});

test('Discover sections build from the catalog and hide below their threshold', () => {
  const { ctx, el } = setup({ rows: [song('a1'), song('a2'), song('a3')] });
  const rows = [song('a1'), song('a2'), song('a3')];

  ctx.renderQuick(rows);
  assert.equal(el['disc-quick-section'].hidden, false);
  assert.equal((el['disc-quick'].innerHTML.match(/disc-quick-item/g) || []).length, 3);

  ctx.renderDiscArtists(rows);
  assert.equal(el['disc-artists-section'].hidden, false);
  assert.match(el['disc-artists'].innerHTML, /data-disc-artist="Artist a1"/);
});

test('Discover mixes are built from the user collection, not hardcoded playlists', () => {
  const guest = setup({});
  guest.ctx.renderDiscMixes([]);
  assert.match(guest.el['disc-mixes'].innerHTML, /Masuk untuk mix pribadi/);
  assert.doesNotMatch(guest.el['disc-mixes'].innerHTML, /data-disc-mix="liked"/, 'a guest gets no Liked Songs mix');
  assert.doesNotMatch(guest.el['disc-mixes'].innerHTML, /data-disc-playlist=/, 'no playlist mix without a session');

  const member = setup({ user: 'u1', likedIds: { a1: true } });
  member.ctx.myPlaylists = [{ id: 'p1', name: 'Late Night', cover_path: null, playlist_items: [] }];
  member.ctx.renderDiscMixes([song('a1')]);
  assert.match(member.el['disc-mixes'].innerHTML, /Liked Songs/);
  assert.match(member.el['disc-mixes'].innerHTML, /Late Night/);
  assert.match(member.el['disc-mixes'].innerHTML, /data-disc-playlist="p1"/);
});

test('all-songs list is paged and reflects the selected sort', async () => {
  const rows = Array.from({ length: 24 }, (_, i) => song('s' + i));
  const { ctx, el, calls } = setup({ rows, user: 'u1' });
  await ctx.loadAllSongs(true);
  assert.equal(ctx.discState.items.length, 24);
  assert.equal(el['disc-state'].style.display, 'none');
  assert.equal(el['disc-more'].hidden, false, 'a full page keeps "load more" available');
  assert.match(calls.find(c => c[0] === 'fetchPublicSongs')[1], /"sort":"newest"/);

  ctx.discState.sort = 'title';
  await ctx.loadAllSongs(true);
  assert.match(calls.filter(c => c[0] === 'fetchPublicSongs').pop()[1], /"sort":"title"/);
});

/* ----------------------------- Search ----------------------------- */

test('recents are read per account and rendered with a per-row remove control', async () => {
  const recents = [
    { id: 'r1', kind: 'song', label: 'Underdog', subtitle: 'EVE', song_id: 'a1', playlist_id: null, cover_url: null, songs: song('a1') },
    { id: 'r2', kind: 'playlist', label: 'Late Night', subtitle: 'me', song_id: null, playlist_id: 'p1', cover_url: null, playlists: { id: 'p1', name: 'Late Night', cover_path: null } }
  ];
  const { ctx, el, calls } = setup({ user: 'u1', recents });
  await ctx.loadRecents();
  const path = calls.find(c => c[0] === 'caApiCall')[1];
  assert.match(path, /user_id=eq\.u1/, 'history is scoped to the signed-in account');
  assert.equal(ctx.searchState.recents.length, 2);
  assert.match(el['recent-list'].innerHTML, /data-recent-song="a1"/);
  assert.match(el['recent-list'].innerHTML, /data-recent-playlist="p1"/);
  assert.match(el['recent-list'].innerHTML, /data-recent-remove="r1"/);
  assert.equal(el['search-empty'].hidden, true);
  assert.equal(el['search-remove-all'].hidden, false);
});

test('empty history shows the cracked Chiroot state and no "Remove all"', async () => {
  const { ctx, el } = setup({ user: 'u1', recents: [] });
  ctx.ensureSearchEmptyArt();
  await ctx.loadRecents();
  assert.equal(el['search-empty'].hidden, false);
  assert.equal(el['search-remove-all'].hidden, true);
  assert.match(el['search-empty-art'].innerHTML, /<svg/);
  assert.equal(el['recent-list'].innerHTML, '');
});

test('a guest never reads a history and is told to sign in', () => {
  const { ctx, el, calls } = setup({});
  ctx.ensureSearchEmptyArt();
  return ctx.loadRecents().then(() => {
    assert.equal(calls.filter(c => c[0] === 'caApiCall').length, 0, 'no request without a session');
    assert.equal(el['search-remove-all'].hidden, true);
    assert.equal(el['search-empty'].hidden, false);
  });
});

test('search queries title, artist and album and matches the real catalog', async () => {
  const { ctx, el, calls } = setup({ rows: [song('a1')], user: 'u1' });
  ctx.runSearch('under dog');
  await flush();
  const path = calls.filter(c => c[0] === 'publicApi').map(c => c[1]).find(p => p.includes('/rest/v1/songs'));
  assert.match(path, /title\.ilike/);
  assert.match(path, /artist\.ilike/);
  assert.match(path, /album\.ilike/);
  assert.match(path, /visibility=eq\.public/);
  assert.equal(el['search-results'].hidden, false);
  assert.equal(el['search-recents'].hidden, true);
  assert.match(el['search-sections'].innerHTML, /Song a1/);
});

test('no matches renders the empty result state instead of stale rows', async () => {
  const { ctx, el } = setup({ rows: [], user: 'u1' });
  ctx.runSearch('zzz');
  await flush();
  assert.match(el['search-sections'].innerHTML, /Tidak ada hasil/);
  assert.match(el['search-sections'].innerHTML, /search-empty/);
});

test('clearing the query returns to the recents section', async () => {
  const { ctx, el } = setup({ user: 'u1', recents: [] });
  ctx.runSearch('underdog');
  await flush();
  ctx.runSearch('');
  await flush();
  assert.equal(el['search-results'].hidden, true);
  assert.equal(el['search-recents'].hidden, false);
  assert.equal(el['search-clear'].hidden, true);
});

test('the tab filter narrows results', async () => {
  const rows = [song('a1'), song('a2', { album: 'Other' })];
  const { ctx, el } = setup({ rows, user: 'u1' });
  ctx.runSearch('song');
  await flush();
  assert.match(el['search-sections'].innerHTML, /Lagu/);
  assert.match(el['search-sections'].innerHTML, /Album/);

  ctx.searchState.tab = 'album';
  ctx.renderSearchResults();
  assert.doesNotMatch(el['search-sections'].innerHTML, /search-group-title">Lagu/);
  assert.match(el['search-sections'].innerHTML, /Album/);
});

/* --------------------- green added indicator ---------------------- */

test('the added indicator is a database-derived status, hidden until it exists', () => {
  const { ctx, el } = setup({ user: 'u1', memberships: [{ playlist_my_song_ids: 'a1' }] });
  const html = ctx.addedDot('a1') + ctx.addedDot('a2');
  assert.match(html, /data-added-for="a1"/);
  assert.match(html, /hidden/, 'hidden by default: no indicator before the server answers');
  assert.equal(ctx.inAnyPlaylist('a1'), false, 'nothing is "added" before the membership read');

  return ctx.refreshPlaylistMembership().then(() => {
    assert.equal(ctx.inAnyPlaylist('a1'), true);
    assert.equal(ctx.inAnyPlaylist('a2'), false, 'a song in no playlist stays without the indicator');
  });
});

test('the status slot shows a plus until the database says the song is in a playlist', () => {
  const { ctx, el } = setup({ user: 'u1', memberships: [{ playlist_my_song_ids: 'a1' }] });
  const added = [];
  const plus = [];
  el['recent-list'] = el['recent-list'];
  ctx.document = {
    addEventListener() {},
    querySelectorAll: sel => {
      if (sel === '[data-added-for]') return added;
      if (sel === '[data-added-add]') return plus;
      return [];
    }
  };
  el['recent-list'].innerHTML = ctx.addedStatus('a1') + ctx.addedStatus('a2');
  assert.match(el['recent-list'].innerHTML, /data-added-add="a1"/, 'the Add-to-Playlist action exists before the status is known');
  assert.match(el['recent-list'].innerHTML, /data-added-for="a1" hidden/, 'the green check starts hidden');
  assert.match(ctx.addedStatus('a1'), /status-check/, 'a dedicated status element, not a removed button');

  const check = { hidden: true, setAttribute() {}, getAttribute: () => 'a1', title: '' };
  const other = { hidden: true, setAttribute() {}, getAttribute: () => 'a2', title: '' };
  const addA = { hidden: false, disabled: false, getAttribute: () => 'a1' };
  const addB = { hidden: false, disabled: false, getAttribute: () => 'a2' };
  added.push(check, other);
  plus.push(addA, addB);
  return ctx.refreshPlaylistMembership().then(() => {
    assert.equal(check.hidden, false, 'song in a playlist shows the green check');
    assert.equal(other.hidden, true, 'song in no playlist keeps the plus');
    assert.equal(addA.hidden, true, 'the plus gives way to the check once added');
    assert.equal(addB.hidden, false, 'the plus stays available for songs not yet added');
  });
});

test('a guest has no membership set and cannot show the indicator', () => {
  const { ctx, calls } = setup({});
  return ctx.refreshPlaylistMembership().then(() => {
    assert.equal(ctx.inAnyPlaylist('a1'), false);
    assert.equal(calls.filter(c => c[0] === 'caApiCall').length, 0);
  });
});

test('a failed membership read leaves the status off instead of breaking search', async () => {
  const { ctx } = setup({ user: 'u1' });
  ctx.caApiCall = async () => { throw new Error('rpc missing'); };
  await ctx.refreshPlaylistMembership();
  assert.equal(ctx.inAnyPlaylist('a1'), false);
});

/* ------------------- catalogue grid, likes, artist page ------------------ */

test('the catalogue is a cover grid: every tile plays and has its own heart', () => {
  const { ctx, el } = setup({ rows: [song('a1'), song('a2')] });
  ctx.discState.items = [song('a1'), song('a2')];
  ctx.discState.loaded = true;
  ctx.renderAllSongs();

  const html = el['disc-list'].innerHTML;
  assert.ok(!html.includes('<ul'), 'no leftover list markup');
  assert.equal((html.match(/class="disc-tile(?![-\w])/g) || []).length, 2, 'one tile per song');
  assert.equal((html.match(/disc-tile-art/g) || []).length, 2, 'each tile has a large cover button');
  assert.equal((html.match(/data-song-play="/g) || []).length, 2, 'the cover is the play target');
  assert.equal((html.match(/data-tile-like="/g) || []).length, 2, 'each tile has its own heart');
  assert.match(html, /aria-pressed="false"/, 'the heart starts unpressed');
  assert.equal(el['disc-all-count'].textContent, '2 lagu');
});

test('a liked song renders a filled heart and the pressed state', () => {
  const { ctx, el } = setup({ rows: [song('a1')], user: 'u1', likedIds: { a1: true } });
  ctx.discState.items = [song('a1')];
  ctx.renderAllSongs();
  assert.match(el['disc-list'].innerHTML, /disc-tile-like is-liked/);
  assert.match(el['disc-list'].innerHTML, /aria-pressed="true"/);
});

test('artist tiles use each artist\'s own artwork and never invent a name', () => {
  const rows = [
    { ...song('a1'), artist: "Her's", cover_path: 'a/1.jpg' },
    { ...song('a2'), artist: 'EVE', cover_path: 'b/2.jpg' },
    { ...song('a3'), artist: "Her's", cover_path: 'a/3.jpg' },
    { ...song('a4'), artist: '   ', cover_path: 'c/4.jpg' },
  ];
  const artists = setup({}).ctx.discArtists(rows);
  assert.equal(artists.map(a => a.name).join('|'), "Her's|EVE", 'blank artists are skipped, not relabelled');
  assert.equal(artists[0].songs.length, 2, 'songs are grouped per artist');
  const { ctx, el } = setup({ rows });
  ctx.renderDiscArtists(rows);
  const html = el['disc-artists'].innerHTML;
  assert.match(html, /data-disc-artist="Her&#39;s"/, 'the card opens that artist');
  assert.match(html, /disc-card-round/, 'portraits stay circular');
  assert.match(html, /2 lagu/, 'the subtitle counts real songs');
});

test('carousel card labels stack instead of running together', () => {
  const css = fs.readFileSync('css/app.css', 'utf8');
  const rule = name => {
    const i = css.indexOf(name + ' {');
    assert.ok(i > -1, 'missing ' + name);
    return css.slice(i, css.indexOf('}', i));
  };
  const title = rule('.disc-card-title');
  const sub = rule('.disc-card-sub');
  /* Both live inside a <button> as <span>s, so inline layout would concatenate
     them into one string ("Liked Songs0 lagu disukai"). They must be blocks. */
  assert.match(title, /display: block/, 'the title takes its own line');
  assert.match(sub, /display: block/, 'so does the subtitle');
  const titleGap = Number((title.match(/margin:\s*(\d+)px/) || [])[1] || 0);
  const subGap = Number((sub.match(/margin:\s*(\d+)px/) || [])[1] || 0);
  assert.ok(titleGap >= 10, 'the title is not glued to the artwork');
  assert.ok(subGap >= 4, 'the subtitle is not glued to the title');
  assert.match(title, /line-height/, 'the title has breathing room');
  assert.match(sub, /line-height/, 'so does the subtitle');
});
