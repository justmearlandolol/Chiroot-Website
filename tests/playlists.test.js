const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Exercise the real playlist list/detail helpers without a browser or network.
function setup() {
  const source = fs.readFileSync('js/app.js', 'utf8');
  const code = source.slice(source.indexOf('  var PLAYLISTS = '), source.indexOf('  function openPlaylistForm('));
  const el = Object.fromEntries(['playlist-dialog','playlist-picker','my-playlists-state','my-playlists-list','public-playlist-state','public-playlist-list','discover-playlist-search','discover-playlist-sort','playlist-detail-state','playlist-detail','playlist-tracks'].map(id => [id, {innerHTML:'',textContent:'',style:{},value:''}]));
  el['discover-playlist-sort'].value = 'newest';
  let account = 'user-a';
  const songs = [
    {id:'item-2', position:2, added_at:'2026-01-02', songs:{id:'s2',title:'Second',artist:'Artist'}},
    {id:'item-1', position:1, added_at:'2026-01-01', songs:{id:'s1',title:'First',artist:'Artist'}},
    {id:'hidden', position:3, songs:null}
  ];
  const rows = [{id:'00000000-0000-0000-0000-000000000001',name:'<My list>',creator_name:'Owner',owner_id:'user-a',visibility:'private',created_at:'2026-01-01',playlist_items:songs}];
  const ctx = {
    $: id => el[id], SONG_SELECT:'id,title', ICONS:{note:'',play:''},
    likedIds: {},
    window:{location:{hash:'#/playlist/00000000-0000-0000-0000-000000000001'}},
    authed:()=>!!account, uid:()=>account, songCoverUrl:()=>null,
    esc: x => String(x || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),
    fmtDate:()=> '1 Jan 2026', fmtDur:()=> '', cleanSearch:x=>x, updateLikeLabels:()=>{},
    caApiCall:async()=> rows, publicApi:async()=>rows
  };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  return {ctx, el, songs, setAccount: x => { account=x; }};
}

test('playlist rows use stable order and exclude inaccessible songs', () => {
  const {ctx,songs}=setup();
  assert.deepEqual(Array.from(ctx.sortItems(songs), x=>x.id), ['item-1','item-2']);
  const card=ctx.cards([{id:'p',name:'<script>',creator_name:'Owner',playlist_items:songs}]);
  assert.match(card,/&lt;script&gt;/);
  assert.match(card,/2 lagu/);
});

test('playlist library shows the authenticated user\'s server results', async () => {
  const {ctx,el,setAccount}=setup();
  await ctx.refreshMyPlaylists();
  assert.match(el['my-playlists-list'].innerHTML,/&lt;My list&gt;/);
  setAccount(''); await ctx.refreshMyPlaylists();
  assert.equal(el['my-playlists-list'].innerHTML,'');
  assert.match(el['my-playlists-state'].innerHTML,/Login/);
});

test('detail shows owner controls and added timestamps in stable order', async () => {
  const {ctx,el}=setup();
  ctx.refreshPlaylistDetail();
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(el['playlist-detail'].innerHTML,/data-playlist-edit/);
  assert.match(el['playlist-tracks'].innerHTML,/Ditambahkan 1 Jan 2026/);
  assert.ok(el['playlist-tracks'].innerHTML.indexOf('First') < el['playlist-tracks'].innerHTML.indexOf('Second'));
  assert.doesNotMatch(el['playlist-tracks'].innerHTML,/hidden/);
});

function setupReorderEnv(initialItems, options = {}) {
  const source = fs.readFileSync('js/app.js', 'utf8');
  const code = source.slice(source.indexOf('  var PLAYLISTS = '), source.indexOf('  function openPlaylistForm('));
  const el = Object.fromEntries([
    'playlist-dialog','playlist-picker','playlist-share-dialog','playlist-cover-dialog',
    'my-playlists-state','my-playlists-list','public-playlist-state','public-playlist-list',
    'discover-playlist-search','discover-playlist-sort','playlist-detail-state','playlist-detail','playlist-tracks'
  ].map(id => [id, {innerHTML:'',textContent:'',style:{},value:''}]));
  el['discover-playlist-sort'].value = 'newest';

  let account = options.account !== undefined ? options.account : 'user-owner';
  const ownerId = options.ownerId || 'user-owner';
  const role = options.role || (account === ownerId ? 'owner' : '');
  const playlistId = '00000000-0000-0000-0000-000000000001';
  const items = (initialItems || [
    {id:'item-1', position:1, added_at:'2026-01-01T00:00:01Z', songs:{id:'s1',title:'Track 1',artist:'Artist',visibility:'public'}},
    {id:'item-2', position:2, added_at:'2026-01-01T00:00:02Z', songs:{id:'s2',title:'Track 2',artist:'Artist',visibility:'public'}},
    {id:'item-3', position:3, added_at:'2026-01-01T00:00:03Z', songs:{id:'s3',title:'Track 3',artist:'Artist',visibility:'public'}},
    {id:'item-4', position:4, added_at:'2026-01-01T00:00:04Z', songs:{id:'s4',title:'Track 4',artist:'Artist',visibility:'public'}}
  ]).map(item => ({ ...item, songs: item.songs ? { ...item.songs } : null }));

  // Simulate the PostgreSQL rank-based playlist_update_item(p_item_id, p_new_position) RPC.
  function runServerReorder(p_item_id, p_new_position) {
    const ranked = items.slice().sort((a, b) =>
      a.position - b.position || String(a.added_at).localeCompare(String(b.added_at)) || String(a.id).localeCompare(String(b.id))
    );
    const oldIdx = ranked.findIndex(x => x.id === p_item_id);
    if (oldIdx === -1) return { ok: false, error: 'not_found' };
    if (p_new_position === null || p_new_position === undefined || p_new_position < 1) {
      return { ok: false, error: 'invalid_position' };
    }
    const matchedIdx = ranked.findIndex(x => x.position === p_new_position);
    const newIdx = matchedIdx !== -1
      ? matchedIdx
      : Math.min(Math.max(Number(p_new_position), 1), ranked.length) - 1;
    const [moved] = ranked.splice(oldIdx, 1);
    ranked.splice(newIdx, 0, moved);
    ranked.forEach((row, idx) => { row.position = idx + 1; });
    return { ok: true, item: { ...moved } };
  }

  const rpcCalls = [];
  const toasts = [];
  const devErrors = [];

  const ctx = {
    $: id => el[id],
    SONG_SELECT: 'id,title',
    ICONS: { note: '', play: '' },
    likedIds: {},
    window: { location: { hash: '#/playlist/' + playlistId } },
    authed: () => !!account,
    uid: () => account,
    songCoverUrl: () => null,
    initials: name => String(name || 'U').slice(0, 2).toUpperCase(),
    isHttpUrl: u => /^https?:\/\//i.test(String(u || '')),
    storageUrl: (b, p) => 'https://example.test/' + b + '/' + p,
    esc: x => String(x || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),
    fmtDate: () => '1 Jan 2026',
    fmtDur: () => '',
    cleanSearch: x => x,
    updateLikeLabels: () => {},
    showToast: msg => { toasts.push(String(msg)); },
    console: {
      error: (...args) => { devErrors.push(args); },
      warn: (...args) => { devErrors.push(args); }
    },
    publicApi: async () => [{
      id: playlistId,
      name: 'Playlist Reorder Test',
      creator_name: 'Owner',
      owner_id: ownerId,
      visibility: 'private',
      created_at: '2026-01-01',
      playlist_items: items.map(it => ({ ...it, songs: it.songs ? { ...it.songs } : null }))
    }],
    caApiCall: async (path, method, body) => {
      if (path === '/rest/v1/rpc/playlist_detail_info') {
        return {
          ok: true,
          my_role: role,
          is_owner: role === 'owner',
          members: [{ display_name: 'Owner', role: 'owner', pfp: null }]
        };
      }
      if (path === '/rest/v1/rpc/playlist_contributors') {
        return { ok: true, contributors: [] };
      }
      if (path === '/rest/v1/rpc/playlist_update_item') {
        rpcCalls.push({ path, method, body: JSON.parse(JSON.stringify(body)) });
        if (options.onUpdateItem) {
          return await options.onUpdateItem(body, runServerReorder);
        }
        return runServerReorder(body.p_item_id, body.p_new_position);
      }
      return [];
    }
  };

  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return {
    ctx,
    el,
    items,
    rpcCalls,
    toasts,
    devErrors,
    setAccount: next => { account = next; }
  };
}

test('move song up moves it 1 position higher, preserves other songs, and sends exact 2-parameter RPC payload', async () => {
  const { ctx, el, rpcCalls, toasts } = setupReorderEnv();
  await ctx.refreshPlaylistDetail();

  // Move Track 3 (index 2, position 3) UP one position to position 2.
  const ok = await ctx.handleMoveTrack(2, -1);
  assert.equal(ok, true);
  assert.equal(toasts.length, 0);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].path, '/rest/v1/rpc/playlist_update_item');
  assert.equal(rpcCalls[0].method, 'POST');
  assert.deepEqual(rpcCalls[0].body, {
    p_item_id: 'item-3',
    p_new_position: 2
  });
  assert.equal(Object.prototype.hasOwnProperty.call(rpcCalls[0].body, 'p_playlist_id'), false);

  assert.deepEqual(Array.from(ctx.detailSongs, x => x.id), ['item-1', 'item-3', 'item-2', 'item-4']);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.position), [1, 2, 3, 4]);
  const html = el['playlist-tracks'].innerHTML;
  assert.ok(html.indexOf('Track 1') < html.indexOf('Track 3'));
  assert.ok(html.indexOf('Track 3') < html.indexOf('Track 2'));
  assert.ok(html.indexOf('Track 2') < html.indexOf('Track 4'));
});

test('move song down moves it 1 position lower in both 2-song and 4-song playlists', async () => {
  // 2-song playlist (regression for old +10000000 swap no-op bug)
  const twoSongEnv = setupReorderEnv([
    {id:'item-1', position:1, added_at:'2026-01-01T00:00:01Z', songs:{id:'s1',title:'First',artist:'Artist',visibility:'public'}},
    {id:'item-2', position:2, added_at:'2026-01-01T00:00:02Z', songs:{id:'s2',title:'Second',artist:'Artist',visibility:'public'}}
  ]);
  await twoSongEnv.ctx.refreshPlaylistDetail();
  const okTwo = await twoSongEnv.ctx.handleMoveTrack(0, 1);
  assert.equal(okTwo, true);
  assert.deepEqual(twoSongEnv.rpcCalls[0].body, { p_item_id: 'item-1', p_new_position: 2 });
  assert.deepEqual(Array.from(twoSongEnv.ctx.detailSongs, x => x.id), ['item-2', 'item-1']);
  assert.deepEqual(Array.from(twoSongEnv.ctx.detailSongs, x => x.position), [1, 2]);

  // 4-song playlist
  const fourSongEnv = setupReorderEnv();
  await fourSongEnv.ctx.refreshPlaylistDetail();
  const okFour = await fourSongEnv.ctx.handleMoveTrack(1, 1);
  assert.equal(okFour, true);
  assert.deepEqual(fourSongEnv.rpcCalls[0].body, { p_item_id: 'item-2', p_new_position: 3 });
  assert.deepEqual(Array.from(fourSongEnv.ctx.detailSongs, x => x.id), ['item-1', 'item-3', 'item-2', 'item-4']);
  assert.deepEqual(Array.from(fourSongEnv.ctx.detailSongs, x => x.position), [1, 2, 3, 4]);
});

test('first and last song boundaries disable boundary buttons and prevent out-of-bounds RPC calls', async () => {
  const { ctx, el, rpcCalls, toasts } = setupReorderEnv();
  await ctx.refreshPlaylistDetail();

  // First song move-up button and last song move-down button are rendered disabled.
  assert.match(el['playlist-tracks'].innerHTML, /data-move-up="0"[^>]*disabled/);
  assert.doesNotMatch(el['playlist-tracks'].innerHTML, /data-move-down="0"[^>]*disabled/);
  assert.doesNotMatch(el['playlist-tracks'].innerHTML, /data-move-up="3"[^>]*disabled/);
  assert.match(el['playlist-tracks'].innerHTML, /data-move-down="3"[^>]*disabled/);

  // Attempting to move first song up or last song down is a safe no-op.
  const upFirst = await ctx.handleMoveTrack(0, -1);
  const downLast = await ctx.handleMoveTrack(3, 1);
  const invalidNeg = await ctx.handleMoveTrack(-1, -1);
  const invalidPast = await ctx.handleMoveTrack(99, 1);

  assert.equal(upFirst, false);
  assert.equal(downLast, false);
  assert.equal(invalidNeg, false);
  assert.equal(invalidPast, false);
  assert.equal(rpcCalls.length, 0);
  assert.equal(toasts.length, 0);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.id), ['item-1', 'item-2', 'item-3', 'item-4']);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.position), [1, 2, 3, 4]);
});

test('ordering remains exact and duplicate-free after multiple sequential up/down operations and position gaps', async () => {
  const { ctx, rpcCalls } = setupReorderEnv([
    {id:'item-1', position:1, added_at:'2026-01-01T00:00:01Z', songs:{id:'s1',title:'Track 1',artist:'Artist',visibility:'public'}},
    {id:'item-2', position:2, added_at:'2026-01-01T00:00:02Z', songs:{id:'s2',title:'Track 2',artist:'Artist',visibility:'public'}},
    {id:'item-3', position:5, added_at:'2026-01-01T00:00:03Z', songs:{id:'s3',title:'Track 3',artist:'Artist',visibility:'public'}},
    {id:'item-4', position:9, added_at:'2026-01-01T00:00:04Z', songs:{id:'s4',title:'Track 4',artist:'Artist',visibility:'public'}}
  ]);
  await ctx.refreshPlaylistDetail();

  // 1) Move item-4 (index 3, pos 9) UP to item-3's slot (pos 5) -> [1, 2, 4, 3]
  await ctx.handleMoveTrack(3, -1);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.id), ['item-1', 'item-2', 'item-4', 'item-3']);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.position), [1, 2, 3, 4]);

  // 2) Move item-4 (now index 2) UP to index 1 -> [1, 4, 2, 3]
  await ctx.handleMoveTrack(2, -1);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.id), ['item-1', 'item-4', 'item-2', 'item-3']);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.position), [1, 2, 3, 4]);

  // 3) Move item-1 (index 0) DOWN to index 1 -> [4, 1, 2, 3]
  await ctx.handleMoveTrack(0, 1);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.id), ['item-4', 'item-1', 'item-2', 'item-3']);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.position), [1, 2, 3, 4]);

  // 4) Move item-1 (index 1) DOWN to index 2 -> [4, 2, 1, 3]
  await ctx.handleMoveTrack(1, 1);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.id), ['item-4', 'item-2', 'item-1', 'item-3']);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.position), [1, 2, 3, 4]);

  assert.equal(rpcCalls.length, 4);
  const uniquePositions = new Set(Array.from(ctx.detailSongs, x => x.position));
  assert.equal(uniquePositions.size, 4);
});

test('concurrent reorder operations serialize cleanly without race conditions or inconsistent positions', async () => {
  const { ctx, rpcCalls } = setupReorderEnv(undefined, {
    onUpdateItem: async (body, runServerReorder) => {
      await new Promise(resolve => setTimeout(resolve, 15));
      return runServerReorder(body.p_item_id, body.p_new_position);
    }
  });
  await ctx.refreshPlaylistDetail();

  // Trigger two moves concurrently: move index 0 down (to index 1), then move index 1 down (to index 2).
  // Because operations are serialized, item-1 moves 0 -> 1 first, then item-1 (now at index 1) moves 1 -> 2.
  const [r1, r2] = await Promise.all([
    ctx.handleMoveTrack(0, 1),
    ctx.handleMoveTrack(1, 1)
  ]);

  assert.equal(r1, true);
  assert.equal(r2, true);
  assert.equal(rpcCalls.length, 2);
  assert.deepEqual(rpcCalls[0].body, { p_item_id: 'item-1', p_new_position: 2 });
  assert.deepEqual(rpcCalls[1].body, { p_item_id: 'item-1', p_new_position: 3 });
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.id), ['item-2', 'item-3', 'item-1', 'item-4']);
  assert.deepEqual(Array.from(ctx.detailSongs, x => x.position), [1, 2, 3, 4]);
});

test('permission and ownership rules allow owners and collaborative members but block non-members', async () => {
  // Collaborative member can reorder tracks and retains member role across refreshes.
  const memberEnv = setupReorderEnv(undefined, {
    account: 'user-member',
    ownerId: 'user-owner',
    role: 'member'
  });
  await memberEnv.ctx.refreshPlaylistDetail();
  assert.equal(memberEnv.ctx.canEditTracks(), true);
  assert.match(memberEnv.el['playlist-tracks'].innerHTML, /data-move-up=/);
  const memberMoveOk = await memberEnv.ctx.handleMoveTrack(1, -1);
  assert.equal(memberMoveOk, true);
  assert.deepEqual(Array.from(memberEnv.ctx.detailSongs, x => x.id), ['item-2', 'item-1', 'item-3', 'item-4']);

  // Non-member viewer cannot see reorder buttons and direct handleMoveTrack calls are blocked with friendly message.
  const viewerEnv = setupReorderEnv(undefined, {
    account: 'user-stranger',
    ownerId: 'user-owner',
    role: ''
  });
  await viewerEnv.ctx.refreshPlaylistDetail();
  assert.equal(viewerEnv.ctx.canEditTracks(), false);
  assert.doesNotMatch(viewerEnv.el['playlist-tracks'].innerHTML, /data-move-up=/);
  assert.doesNotMatch(viewerEnv.el['playlist-tracks'].innerHTML, /data-move-down=/);

  const viewerMoveOk = await viewerEnv.ctx.handleMoveTrack(1, -1);
  assert.equal(viewerMoveOk, false);
  assert.equal(viewerEnv.rpcCalls.length, 0);
  assert.deepEqual(viewerEnv.toasts, ['Kamu tidak memiliki izin untuk melakukan tindakan ini.']);
});

test('friendly error messages classify failures in Indonesian, suppress duplicate toasts, and never leak technical errors', async () => {
  let simulatedFailure = null;
  const { ctx, toasts, devErrors } = setupReorderEnv(undefined, {
    onUpdateItem: async () => {
      if (simulatedFailure instanceof Error) throw simulatedFailure;
      return simulatedFailure;
    }
  });
  await ctx.refreshPlaylistDetail();

  // 1) PostgREST schema cache / RPC signature error -> friendly move error + developer log
  ctx.resetErrorNotifications();
  simulatedFailure = new Error('Could not find the function public.playlist_update_item(p_item_id, p_new_position, p_playlist_id) in the schema cache');
  const resSchema = await ctx.handleMoveTrack(1, -1);
  assert.equal(resSchema, false);
  assert.equal(toasts[toasts.length - 1], 'Gagal mengubah urutan lagu. Silakan coba lagi.');
  assert.ok(devErrors.length >= 1);

  // Duplicate error within deduplication window is suppressed (no toast spam).
  const toastCountBeforeRepeat = toasts.length;
  await ctx.handleMoveTrack(1, -1);
  assert.equal(toasts.length, toastCountBeforeRepeat);

  // 2) Network error -> friendly network message
  ctx.resetErrorNotifications();
  simulatedFailure = new Error('TypeError: Failed to fetch');
  await ctx.handleMoveTrack(1, -1);
  assert.equal(toasts[toasts.length - 1], 'Koneksi bermasalah. Periksa internet dan coba lagi.');

  // 3) Permission / RLS error -> friendly permission message
  ctx.resetErrorNotifications();
  simulatedFailure = { ok: false, error: 'not_member' };
  await ctx.handleMoveTrack(1, -1);
  assert.equal(toasts[toasts.length - 1], 'Kamu tidak memiliki izin untuk melakukan tindakan ini.');

  // 4) Song not found / deleted item -> friendly song missing message
  ctx.resetErrorNotifications();
  simulatedFailure = { ok: false, error: 'not_found' };
  await ctx.handleMoveTrack(1, -1);
  assert.equal(toasts[toasts.length - 1], 'Lagu tidak ditemukan atau sudah dihapus.');

  // 5) Playlist unavailable -> friendly playlist message
  assert.equal(
    ctx.friendlyErrorMessage(new Error('playlist_not_found: relation public.playlists unavailable'), 'playlist'),
    'Playlist tidak dapat diakses saat ini.'
  );

  // 6) Unexpected SQL / internal error -> friendly unexpected message
  assert.equal(
    ctx.friendlyErrorMessage(new Error('SQLSTATE 42601: syntax error at or near "SELECT" in public.playlists'), 'general'),
    'Terjadi kesalahan. Silakan coba lagi nanti.'
  );

  // Ensure no toast ever leaked technical details.
  for (const msg of toasts) {
    assert.doesNotMatch(msg, /public\.|playlist_update_item|p_item_id|p_new_position|p_playlist_id|schema cache|SQLSTATE|TypeError|Failed to fetch|not_member|not_found/i);
  }
});

test('playlist_update_item migration fixes two-phase rank reordering and reloads PostgREST schema cache', () => {
  const sql = fs.readFileSync('supabase/migrations/20261209063000_playlist_update_item_reorder_fix.sql', 'utf8');
  assert.match(sql, /create or replace function public\.playlist_update_item\(p_item_id uuid, p_new_position bigint\)/i);
  assert.match(sql, /from public\.playlists p where p\.id = v_playlist_id for update/i);
  assert.match(sql, /when v_new_rank < v_old_rank and rn >= v_new_rank and rn < v_old_rank then rn \+ 1/i);
  assert.match(sql, /when v_new_rank > v_old_rank and rn > v_old_rank and rn <= v_new_rank then rn - 1/i);
  assert.match(sql, /set position = v_offset \+ target\.new_pos/i);
  assert.match(sql, /set position = pi\.position - v_offset/i);
  assert.match(sql, /grant execute on function public\.playlist_update_item\(uuid, bigint\)\s+to authenticated;/i);
  assert.match(sql, /notify pgrst, 'reload schema';/i);
});

