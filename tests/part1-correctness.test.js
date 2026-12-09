const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Part 1 correctness fixes (see docs/EGRESS_AUDIT.md §10.11-10.12):
//   Change 4 - playlist cover replacement writes a revisioned path, updates the
//              database BEFORE deleting, and never deletes the previous object
//              when the database write failed.
//   Change 6 - crate restore writes revisioned media paths with upsert:false so a
//              restore can never overwrite an existing object.
//   Change 7 - caFetchCrate de-duplicates concurrent boot loads and is
//              invalidated by every crate mutation.
//   Change 8 - patch-note fetching stays single-shot (regression pin only; the
//              production implementation was already correct).
//
// Part 1 deliberately changes NO caching behaviour. The last two tests are
// tripwires that fail if a future diff starts implementing Part 2
// (Cache-Control / cacheControl / caBustUrl changes) here.
function cut(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, 'missing start marker: ' + startMarker);
  let end = source.indexOf(endMarker, start);
  assert.ok(end !== -1, 'missing end marker: ' + endMarker);
  return source.slice(start, end);
}

const drain = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setImmediate(r)); };

// Same element mock used by tests/login-settings.test.js.
function makeEl(extra) {
  const el = Object.assign({
    children: [], _listeners: {}, className: '', id: '', innerHTML: '', textContent: '',
    type: '', disabled: false, value: '', style: {}, files: [],
    classList: { _set: new Set(), add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); }, contains(c) { return this._set.has(c); } },
    setAttribute() {}, appendChild(ch) { el.children.push(ch); return ch; },
    addEventListener(n, f) { (el._listeners[n] = el._listeners[n] || []).push(f); }
  }, extra || {});
  return el;
}

/* ---------------- Change 4: playlist cover ---------------- */

// handleCoverFile / removePlaylistCover live inside an IIFE in js/app.js. They
// only use $, detailPlaylist, caStorageUpload, caStorageDelete, caApiCall,
// showToast, coverDialog and refreshPlaylistDetail, so a targeted slice plus a
// small context is enough to exercise the real code.
function coverSetup(opts) {
  opts = opts || {};
  const source = fs.readFileSync('js/app.js', 'utf8');
  const code = cut(source, '  function newPlaylistCoverRevision() {', '  /* ---- Reorder tracks');

  const events = [];
  const els = {
    'pl-cover-error': { textContent: '' },
    'pl-cover-file': { value: '' }
  };
  const ctx = {
    window: { crypto: { getRandomValues(bytes) { for (let i = 0; i < bytes.length; i++) bytes[i] = i + 1; return bytes; } } },
    Uint8Array,
    detailPlaylist: opts.coverPath
      ? { id: 'pl-1', owner_id: 'user-a', cover_path: opts.coverPath }
      : { id: 'pl-1', owner_id: 'user-a', cover_path: null },
    $: id => els[id] || { textContent: '', style: {} },
    coverDialog: { open: true, close() { events.push({ type: 'dialog-close' }); } },
    showToast: m => events.push({ type: 'toast', message: m }),
    refreshPlaylistDetail: () => events.push({ type: 'refresh' }),
    caStorageUpload: async (path, blob, contentType, upsert, strictNoOverwrite) => {
      events.push({ type: 'upload', path: path, upsert: upsert, strictNoOverwrite: strictNoOverwrite });
      if (opts.uploadFails) throw new Error('upload failed');
      return path;
    },
    caStorageDelete: async (path) => {
      events.push({ type: 'delete', path: path });
      return true;
    },
    caApiCall: async (path, method, body) => {
      events.push({ type: 'rpc', path: path, body: body });
      if (opts.rpcFails) throw new Error('rpc failed');
      if (opts.rpcResult) return opts.rpcResult;
      return { ok: true, cover_path: body && body.p_cover_path ? body.p_cover_path : null };
    },
    console: { error() {}, warn() {}, log() {} }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { ctx, events, els };
}

const FILE = { size: 1024, type: 'image/jpeg' };

test('Change 4: replacing a playlist cover uploads to a revisioned path, not the old one', async () => {
  const s = coverSetup({ coverPath: 'user-a/playlist-cover/pl-1.jpg' });
  s.ctx.handleCoverFile(FILE);
  await drain();

  const upload = s.events.find(e => e.type === 'upload');
  assert.ok(upload, 'cover was uploaded');
  assert.notEqual(upload.path, 'user-a/playlist-cover/pl-1.jpg', 'must not overwrite the previous object');
  assert.match(
    upload.path,
    /^user-a\/playlist-cover\/pl-1_[a-z0-9]+\.jpg$/,
    'revisioned under the same owner folder, accepted by the bucket path rule'
  );
});

test('Change 4: a confirmed RPC commit precedes deletion of a scoped previous object', async () => {
  const s = coverSetup({ coverPath: 'user-a/playlist-cover/pl-1.jpg' });
  s.ctx.handleCoverFile(FILE);
  await drain();

  const rpc = s.events.findIndex(e => e.type === 'rpc');
  const del = s.events.findIndex(e => e.type === 'delete');
  assert.ok(rpc !== -1, 'RPC called');
  assert.ok(del !== -1, 'valid previous object cleaned up');
  assert.ok(rpc < del, 'RPC must complete before the delete (DB-first ordering)');
  assert.equal(s.events.find(e => e.type === 'upload').upsert, false, 'revision key upload cannot overwrite an existing object');
  assert.equal(s.events.find(e => e.type === 'upload').strictNoOverwrite, true, 'strict upload bypasses overwrite fallback');

  const newPath = s.events.find(e => e.type === 'upload').path;
  const deleted = s.events.find(e => e.type === 'delete').path;
  assert.equal(deleted, 'user-a/playlist-cover/pl-1.jpg', 'deletes the previous object only after confirmation');
  assert.notEqual(deleted, newPath, 'never deletes the object it just uploaded');
  assert.equal(s.events.find(e => e.type === 'rpc').body.p_cover_path, newPath, 'row points at the new object');
});

test('Change 4: a failed or ambiguous RPC never deletes either cover object', async () => {
  const s = coverSetup({ coverPath: 'user-a/playlist-cover/pl-1.jpg', rpcFails: true });
  s.ctx.handleCoverFile(FILE);
  await drain();

  assert.equal(s.events.filter(e => e.type === 'upload').length, 1);
  assert.deepEqual(s.events.filter(e => e.type === 'delete'), [], 'an RPC timeout may follow a committed write, so cleanup is deferred');
  assert.equal(s.ctx.detailPlaylist.cover_path, 'user-a/playlist-cover/pl-1.jpg');
  assert.match(s.els['pl-cover-error'].textContent, /Gagal menyimpan cover/);
});

test('Change 4: an explicit HTTP 200 ok:false deletes only the successfully uploaded new object', async () => {
  const s = coverSetup({ coverPath: 'user-a/playlist-cover/pl-1.jpg', rpcResult: { ok: false, error: 'invalid_path' } });
  s.ctx.handleCoverFile(FILE);
  await drain();

  const uploaded = s.events.find(e => e.type === 'upload').path;
  assert.deepEqual(s.events.filter(e => e.type === 'delete').map(e => e.path), [uploaded], 'confirmed rejection can clean up only this attempt\'s completed upload');
  assert.equal(s.ctx.detailPlaylist.cover_path, 'user-a/playlist-cover/pl-1.jpg');
  assert.match(s.els['pl-cover-error'].textContent, /invalid_path/);
});

test('Change 4: a failed no-overwrite upload never calls RPC or deletes the colliding key', async () => {
  const collision = 'user-a/playlist-cover/pl-1_0102030405060708090a0b0c0d0e0f10.jpg';
  const s = coverSetup({ coverPath: collision, uploadFails: true });
  s.ctx.handleCoverFile(FILE);
  await drain();

  assert.equal(s.events.find(e => e.type === 'upload').path, collision, 'fixture forces a revision collision');
  assert.deepEqual(s.events.filter(e => e.type === 'delete'), [], 'a conflicted path might already be referenced');
  assert.ok(!s.events.some(e => e.type === 'rpc'), 'conflicting object must not be overwritten or committed');
});

test('Change 4: a failed upload never touches the previous cover', async () => {
  const s = coverSetup({ coverPath: 'user-a/playlist-cover/pl-1.jpg', uploadFails: true });
  s.ctx.handleCoverFile(FILE);
  await drain();

  assert.deepEqual(s.events.filter(e => e.type === 'delete'), []);
  assert.ok(!s.events.some(e => e.type === 'rpc'), 'no database write after a failed upload');
});

test('Change 4: successful replacement preserves cross-playlist or malformed prior keys', async () => {
  const s = coverSetup({ coverPath: 'user-a/playlist-cover/another-playlist_abcdef.png' });
  s.ctx.handleCoverFile(FILE);
  await drain();
  assert.deepEqual(s.events.filter(e => e.type === 'delete'), [], 'a different playlist may still reference this key');
});

test('Change 4: a first cover upload has nothing to delete', async () => {
  const s = coverSetup({});
  s.ctx.handleCoverFile(FILE);
  await drain();

  assert.equal(s.events.filter(e => e.type === 'delete').length, 0, 'no previous object exists');
  assert.ok(s.events.some(e => e.type === 'rpc'), 'row still updated');
});

test('Change 4: removing a cover writes the database first, then deletes', async () => {
  const s = coverSetup({ coverPath: 'user-a/playlist-cover/pl-1.jpg' });
  s.ctx.removePlaylistCover();
  await drain();

  const rpc = s.events.findIndex(e => e.type === 'rpc');
  const del = s.events.findIndex(e => e.type === 'delete');
  assert.ok(rpc !== -1 && del !== -1);
  assert.ok(rpc < del, 'RPC before delete: a failed clear must not orphan a live cover');
  assert.equal(s.events[del].path, 'user-a/playlist-cover/pl-1.jpg');
});

test('Change 4: successful removal preserves a cross-playlist key that may still be referenced', async () => {
  const s = coverSetup({ coverPath: 'user-a/playlist-cover/another-playlist.jpg' });
  s.ctx.removePlaylistCover();
  await drain();
  assert.deepEqual(s.events.filter(e => e.type === 'delete'), [], 'only exact owner/playlist-scoped keys are eligible for cleanup');
});

test('Change 4: a mismatched successful response does not trigger replacement cleanup', async () => {
  const s = coverSetup({
    coverPath: 'user-a/playlist-cover/pl-1.jpg',
    rpcResult: { ok: true, cover_path: 'different/playlist-cover/key.jpg' }
  });
  s.ctx.handleCoverFile(FILE);
  await drain();
  assert.deepEqual(s.events.filter(e => e.type === 'delete'), [], 'a protocol mismatch may still follow a committed write');
  assert.equal(s.ctx.detailPlaylist.cover_path, 'user-a/playlist-cover/pl-1.jpg');
});

test('Change 4: a failed cover-removal RPC keeps the object on screen', async () => {
  const s = coverSetup({ coverPath: 'user-a/playlist-cover/pl-1.jpg', rpcFails: true });
  s.ctx.removePlaylistCover();
  await drain();

  assert.equal(s.events.filter(e => e.type === 'delete').length, 0, 'object must survive a failed clear');
  assert.match(s.els['pl-cover-error'].textContent, /Gagal menghapus cover/);
});

test('Change 4: a cover-removal RPC with ok:false does not orphan the stored object', async () => {
  const s = coverSetup({ coverPath: 'user-a/playlist-cover/pl-1.jpg', rpcResult: { ok: false, error: 'not_owner' } });
  s.ctx.removePlaylistCover();
  await drain();

  assert.equal(s.events.filter(e => e.type === 'delete').length, 0, 'denied clear cannot delete the referenced object');
  assert.equal(s.ctx.detailPlaylist.cover_path, 'user-a/playlist-cover/pl-1.jpg');
  assert.match(s.els['pl-cover-error'].textContent, /not_owner/);
});

test('Change 4: strict cover upload never falls back to PUT/upsert or deletes on conflict', async () => {
  const source = fs.readFileSync('Main.html', 'utf8');
  const code = cut(source, 'async function caStorageUpload(path, blob, contentType, upsert, strictNoOverwrite)', 'async function caStorageDelete(path)');
  const calls = [];
  const conflict = {
    ok: false,
    status: 409,
    clone() { return this; },
    json: async () => ({ message: 'already exists' })
  };
  const ctx = {
    CHIROOT_CRATE_BUCKET: 'chiroot-crate',
    caBase: () => 'https://chiroot.test',
    caErrorFrom: (data, fallback) => (data && data.message) || fallback,
    caFetch: async (url, options) => { calls.push({ url, options }); return conflict; },
    caStorageDelete: async path => { calls.push({ method: 'DELETE', path }); }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  await assert.rejects(ctx.caStorageUpload('owner/playlist-cover/pid_rev.png', FILE, 'image/png', false, true), /already exists/);
  assert.equal(calls.length, 1, 'only the non-upsert POST is attempted');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers['x-upsert'], 'false');
  assert.equal(calls.some(call => call.options && call.options.method === 'PUT'), false);
  assert.equal(calls.some(call => call.method === 'DELETE'), false);
});

/* ---------------- Change 6: crate restore ---------------- */

// cbImportCrateZip needs the real ZIP reader, so feed it a real backup archive
// built with the app's own cbZipStore writer.
function restoreSetup(opts) {
  opts = opts || {};
  const html = fs.readFileSync('Main.html', 'utf8');
  const code = [
    cut(html, 'const CRATE_ZIP_META', 'async function cbExportCrateZip'),
    cut(html, 'async function cbImportCrateZip', 'function setupSettings(){')
  ].join('\n');

  const uploads = [];
  const deletes = [];
  const calls = [];
  const status = { textContent: '', style: {} };
  const toasts = [];
  const els = {
    'crate-zip-status': status,
    'crate-zip-input': makeEl({ id: 'crate-zip-input' }),
    'btn-crate-import': makeEl({ id: 'btn-crate-import' })
  };

  const resOk = data => ({
    ok: true, status: 200, clone() { return this; },
    text: async () => JSON.stringify(data),
    json: async () => data
  });

  const ctx = {
    window: null,
    ChirootAuth: { session: { user: { id: 'user-9' } }, isAuthed: () => true },
    tracks: [],
    CRATE_BUCKET: 'chiroot-crate',
    document: { getElementById: id => els[id] || null },
    showToast: m => toasts.push(m),
    console: { error() {}, warn() {}, log() {} },
    TextDecoder, TextEncoder, Blob: globalThis.Blob, setTimeout: () => 0, clearTimeout() {},
    crypto: globalThis.crypto,
    caCleanText: (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max),
    caCleanColor: (c, fb) => c || fb,
    caSafePathToken: v => String(v || 't').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 't',
    caStorageUpload: async (path, blob, mime, upsert) => {
      uploads.push({ path, mime, upsert });
      return path;
    },
    caStorageDelete: async (path) => { deletes.push(path); return true; },
    caFetchCrate: Object.assign(async () => (opts.crateRows || []).slice(), { invalidate() {} }),
    loadPlaylist: async () => [],
    renderPlaylist() {},
    renderTop10() {},
    caApiCall: async (path, method, body) => {
      calls.push({ path, method, body });
      if (method === 'POST' && path.includes('/rest/v1/crate_tracks') && opts.postFails) {
        throw new Error('insert failed');
      }
      return resOk([{ id: 'row-1' }]);
    },
    fetch: async () => resOk(null)
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(code + '\nsetupCrateBackup();', ctx);
  return { ctx, uploads, deletes, calls, status, toasts, els };
}

async function runRestore(opts) {
  const s = restoreSetup(opts);
  const meta = {
    app: 'chiroot', type: 'crate-backup', version: 1, exported_at: '2026-01-01',
    tracks: (opts.tracks || []).map((t, i) => Object.assign({
      id: t.id, title: t.title, artist: 'X', labelColor: '#d84a3a', vinylColor: '#1e1e24',
      position: i, audio_url: null, cover_file: t.cover_file || null
    }, { audio_file: t.audio_file }))
  };
  const files = [{ name: 'chiroot-backup.json', data: new TextEncoder().encode(JSON.stringify(meta)) }];
  for (const t of (opts.tracks || [])) {
    files.push({ name: t.audio_file, data: new TextEncoder().encode('fake-mp3-bytes') });
    if (t.cover_file) files.push({ name: t.cover_file, data: new TextEncoder().encode('fake-jpg-bytes') });
  }
  const zipBuf = s.ctx.cbZipStore(files).buffer;
  const input = s.els['crate-zip-input'];
  input.files = [{ size: 100, arrayBuffer: async () => zipBuf }];
  input._listeners.change[0]();
  await drain();
  return s;
}

test('Change 6: restore uploads audio to a revisioned path, never the legacy <id>.mp3', async () => {
  const s = await runRestore({ crateRows: [], tracks: [{ id: 't1', title: 'A', audio_file: 'audio/t1.mp3' }] });
  const audio = s.uploads.find(u => u.mime === 'audio/mpeg');
  assert.ok(audio, 'audio uploaded');
  assert.notEqual(audio.path, 'user-9/t1.mp3', 'legacy in-place path is no longer used');
  assert.match(audio.path, /^user-9\/t1_[a-z0-9]+\.mp3$/, 'owner folder + safe id + revision token');
});

test('Change 6: restore uploads covers to a revisioned path too', async () => {
  const s = await runRestore({
    crateRows: [],
    tracks: [{ id: 't1', title: 'A', audio_file: 'audio/t1.mp3', cover_file: 'audio/t1.jpg' }]
  });
  const cover = s.uploads.find(u => u.mime === 'image/jpeg');
  assert.ok(cover);
  assert.notEqual(cover.path, 'user-9/t1_cover.jpg');
  assert.match(cover.path, /^user-9\/t1_[a-z0-9]+_cover\.jpg$/);
});

test('Change 6: restore uploads with upsert disabled so a collision fails loudly', async () => {
  const s = await runRestore({
    crateRows: [],
    tracks: [{ id: 't1', title: 'A', audio_file: 'audio/t1.mp3', cover_file: 'audio/t1.jpg' }]
  });
  assert.equal(s.uploads.length, 2);
  for (const u of s.uploads) {
    assert.equal(u.upsert, false, u.path + ' must not be written with upsert');
  }
});

test('Change 6: the inserted row points at the uploaded revisioned paths', async () => {
  const s = await runRestore({
    crateRows: [],
    tracks: [{ id: 't1', title: 'A', audio_file: 'audio/t1.mp3', cover_file: 'audio/t1.jpg' }]
  });
  const post = s.calls.find(c => c.method === 'POST' && c.path.includes('/rest/v1/crate_tracks'));
  assert.ok(post, 'row inserted');
  const body = post.body;
  const audio = s.uploads.find(u => u.mime === 'audio/mpeg');
  const cover = s.uploads.find(u => u.mime === 'image/jpeg');
  assert.equal(body.audio_path, audio.path, 'row stores the revisioned audio path');
  assert.equal(body.cover_path, cover.path, 'row stores the revisioned cover path');
  assert.equal(body.user_id, 'user-9');
});

test('Change 6: an id collision produces a distinct id and distinct paths', async () => {
  const s = await runRestore({
    crateRows: [{ id: 't1', title: 'Existing', position: 0 }],
    tracks: [{ id: 't1', title: 'A', audio_file: 'audio/t1.mp3' }]
  });
  const audio = s.uploads.find(u => u.mime === 'audio/mpeg');
  const post = s.calls.find(c => c.method === 'POST' && c.path.includes('/rest/v1/crate_tracks'));
  assert.notEqual(post.body.id, 't1', 'collision avoids reusing the existing row id');
  assert.ok(
    !audio.path.startsWith('user-9/t1_'),
    'collision path must not shadow the existing track id: ' + audio.path
  );
});

test('Change 6: a failed row insert cleans up the media it just uploaded (no orphans)', async () => {
  const s = await runRestore({
    crateRows: [],
    postFails: true,
    tracks: [{ id: 't1', title: 'A', audio_file: 'audio/t1.mp3', cover_file: 'audio/t1.jpg' }]
  });
  const uploadedAudio = s.uploads.find(u => u.mime === 'audio/mpeg');
  const uploadedCover = s.uploads.find(u => u.mime === 'image/jpeg');
  assert.ok(uploadedAudio && uploadedCover, 'both objects were uploaded before the insert failed');
  assert.deepEqual(
    s.deletes.sort(),
    [uploadedAudio.path, uploadedCover.path].sort(),
    'exactly the objects uploaded by this failed iteration are removed'
  );
  assert.match(s.status.textContent, /0 lagu diimpor/, 'nothing counted as imported');
});

test('Change 6: a failed iteration never deletes a pre-existing object', async () => {
  const s = await runRestore({
    crateRows: [{ id: 'old', title: 'Existing', position: 0 }],
    postFails: true,
    tracks: [{ id: 't1', title: 'A', audio_file: 'audio/t1.mp3' }]
  });
  for (const d of s.deletes) {
    assert.ok(
      /^user-9\/t1_[a-z0-9]+\.mp3$/.test(d),
      'only this iteration\'s revisioned upload is eligible for cleanup, got ' + d
    );
  }
});

test('Change 6: position only advances for rows that were actually stored', async () => {
  const s = await runRestore({
    crateRows: [],
    tracks: [
      { id: 't1', title: 'A', audio_file: 'audio/t1.mp3' },
      { id: 't2', title: 'B', audio_file: 'audio/t2.mp3' }
    ]
  });
  const posts = s.calls.filter(c => c.method === 'POST' && c.path.includes('/rest/v1/crate_tracks'));
  assert.equal(posts.length, 2);
  assert.equal(posts[0].body.position, 0);
  assert.equal(posts[1].body.position, 1, 'contiguous positions, no holes');
});

/* ---------------- Change 7: single-flight caFetchCrate ---------------- */

function crateFetchSetup(opts) {
  opts = opts || {};
  const html = fs.readFileSync('Main.html', 'utf8');
  const code = [
    cut(html, '/* caFetchCrate dipanggil dari beberapa titik', 'async function caNextPosition()'),
    cut(html, 'async function caCrateDelete(track)', 'async function caCrateReset()')
  ].join('\n');

  const gets = [];
  const deletes = [];
  const rows = opts.rows || [{ id: 't1', title: 'A', artist: 'B', audio_path: 'user-9/a.mp3', cover_path: null, position: 0 }];
  let fail = !!opts.failFirst;

  const ctx = {
    ChirootAuth: { session: { user: { id: 'user-9' } } },
    caApiCall: async (path, method) => {
      if (method === 'GET' && path.includes('/rest/v1/crate_tracks')) {
        gets.push(path);
        if (fail) { fail = false; throw new Error('network'); }
        return rows;
      }
      if (method === 'GET' && path.includes('/rest/v1/songs')) return [];
      if (method === 'DELETE') { deletes.push(path); return null; }
      return [];
    },
    caStorageDelete: async (path) => { deletes.push(path); return true; },
    caMapCrateRow: r => ({
      id: r.id, title: r.title, artist: r.artist, src: 'http://x/' + r.audio_path,
      cover: r.cover_path ? 'http://x/' + r.cover_path : null,
      _audioPath: r.audio_path || null, _coverPath: r.cover_path || null, _audioUrl: null
    }),
    caBustUrl: u => u + (u.includes('?') ? '&' : '?') + 'v=stamp',
    console: { error() {}, warn() {}, log() {} }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { ctx, gets, deletes };
}

test('Change 7: concurrent boot loads share one request', async () => {
  const s = crateFetchSetup({});
  const [a, b, c] = await Promise.all([s.ctx.caFetchCrate(), s.ctx.caFetchCrate(), s.ctx.caFetchCrate()]);
  assert.equal(s.gets.length, 1, '3 concurrent callers -> 1 HTTP GET');
  assert.equal(a.length, 1);
  assert.deepEqual(a.map(t => t.id), b.map(t => t.id));
  assert.deepEqual(a.map(t => t.id), c.map(t => t.id));
});

test('Change 7: all callers receive the same array instance', async () => {
  const s = crateFetchSetup({});
  const [a, b] = await Promise.all([s.ctx.caFetchCrate(), s.ctx.caFetchCrate()]);
  assert.equal(a, b, 'dedupe shares the resolved value');
});

test('Change 7: invalidate() forces the next call to refetch', async () => {
  const s = crateFetchSetup({});
  await s.ctx.caFetchCrate();
  assert.equal(s.gets.length, 1);
  s.ctx.caFetchCrate.invalidate();
  await s.ctx.caFetchCrate();
  assert.equal(s.gets.length, 2, 'invalidation discards the boot cache');
});

test('Change 7: a failed fetch is not cached', async () => {
  const s = crateFetchSetup({ failFirst: true });
  await assert.rejects(() => s.ctx.caFetchCrate());
  const rows = await s.ctx.caFetchCrate();
  assert.equal(s.gets.length, 2, 'the retry actually hits the network');
  assert.equal(rows.length, 1);
});

test('Change 7: caCrateDelete invalidates the boot cache', async () => {
  const s = crateFetchSetup({});
  await s.ctx.caFetchCrate();
  const before = s.gets.length;
  await s.ctx.caCrateDelete({ id: 't1', _audioPath: 'user-9/a.mp3', _coverPath: null });
  await s.ctx.caFetchCrate();
  assert.ok(s.gets.length > before, 'a delete must not leave a stale crate list behind');
});

test('Change 7: a stale in-flight request cannot clobber newer state', async () => {
  // Request A starts, is invalidated away, request B starts, then A settles
  // LAST. A must not clear or replace B's in-flight state.
  const source = fs.readFileSync('Main.html', 'utf8');
  const code = cut(source, '/* caFetchCrate dipanggil', 'async function caNextPosition()');

  const rejecters = [];
  const ctx = {
    ChirootAuth: { session: { user: { id: 'user-9' } } },
    caApiCall: () => new Promise((res, rej) => { rejecters.push(rej); }),
    caMapCrateRow: r => ({ id: r.id }),
    caBustUrl: u => u,
    console: { error() {}, warn() {}, log() {} }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);

  const a = ctx.caFetchCrate().catch(() => 'a-failed');   // request A
  ctx.caFetchCrate.invalidate();                          // A is now stale
  const b = ctx.caFetchCrate().catch(() => 'b-failed');   // request B, current
  rejecters[1]();                                          // B settles first
  await b;
  rejecters[0](new Error('stale failure'));                // A fails last
  await a;

  const st = ctx.caFetchCrate._state;
  assert.ok(st, 'state object still exists');
  assert.equal(st.inFlight, null, 'state is clean after the active request settled');
});

test('Change 7: a stale request does not discard a live newer request', async () => {
  const source = fs.readFileSync('Main.html', 'utf8');
  const code = cut(source, '/* caFetchCrate dipanggil', 'async function caNextPosition()');

  const rejecters = [];
  const resolvers = [];
  let gets = 0;
  const ctx = {
    ChirootAuth: { session: { user: { id: 'user-9' } } },
    caApiCall: () => { gets++; return new Promise((res, rej) => { resolvers.push(res); rejecters.push(rej); }); },
    caMapCrateRow: r => ({ id: r.id }),
    caBustUrl: u => u,
    console: { error() {}, warn() {}, log() {} }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);

  const a = ctx.caFetchCrate().catch(() => 'a-failed');   // request A
  ctx.caFetchCrate.invalidate();
  const b = ctx.caFetchCrate();                            // request B, still live
  rejecters[0](new Error('stale failure'));                // A fails while B is live
  await a;

  const st = ctx.caFetchCrate._state;
  assert.ok(st.inFlight, 'B is still in flight and must remain the shared promise');
  const before = gets;
  ctx.caFetchCrate();
  assert.equal(gets, before, 'B is still deduped: no extra request issued');

  // Settle B successfully so nothing is left dangling.
  resolvers[1]([]);
  const rows = await b;
  assert.deepEqual(rows, [], 'B resolves to its own result, not the stale rejection');
});

test('Change 7: caFetchCrate still applies caBustUrl (Part 2 has NOT been implemented)', async () => {
  const s = crateFetchSetup({ rows: [{ id: 't1', title: 'A', artist: 'B', audio_path: 'user-9/a.mp3', cover_path: 'user-9/a.jpg', position: 0 }] });
  const [t] = await s.ctx.caFetchCrate();
  assert.match(t.src, /[?&]v=stamp$/, 'read-path busting is untouched by Part 1');
  assert.match(t.cover, /[?&]v=stamp$/, 'cover read-path busting is untouched by Part 1');
});

/* ---------------- Change 8: single-shot patch notes (regression pin) ---------------- */

test('Change 8: patch notes are fetched once even when scheduled twice at boot', async () => {
  const html = fs.readFileSync('Main.html', 'utf8');
  const code = cut(html, '  var pnInFlight = false;', '  document.getElementById(\'btn-patchnotes-open\')');

  let fetches = 0;
  const els = {};
  const ctx = {
    SUPABASE_URL: 'https://x.supabase.test',
    SUPABASE_PUBLISHABLE_KEY: 'anon',
    PN_TABLE: 'chiroot_patch_notes',
    window: {},
    document: { getElementById: id => (els[id] = els[id] || { style: {}, textContent: '' }) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    allPatches: [],
    isFirstVisit: () => false,
    seedSeen() {},
    checkUnseen() {},
    setTimeout: () => 0,
    console: { warn() {}, error() {}, log() {} },
    fetch: async () => {
      fetches++;
      await Promise.resolve();
      return { ok: true, json: async () => [] };
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(code + '\nfetchPatchNotes(); fetchPatchNotes(); fetchPatchNotes();', ctx);
  await drain();
  assert.equal(fetches, 1, 'the in-flight guard collapses the duplicate boot schedules');
});

/* ---------------- Part 1 / Part 2 boundary tripwires ---------------- */

test('Part 1 boundary: caStorageUpload adds only the strict overwrite guard, not cache policy', () => {
  const html = fs.readFileSync('Main.html', 'utf8');
  const fn = cut(html, 'async function caStorageUpload(', 'async function caStorageDelete(');
  assert.match(fn, /async function caStorageUpload\(path, blob, contentType, upsert, strictNoOverwrite\)\s*\{/,
    'optional argument is only for strict no-overwrite mode');
  assert.ok(!/cacheControl/i.test(fn), 'no cacheControl parameter');
  assert.ok(!/Cache-Control/i.test(fn), 'no Cache-Control header');
});

test('Part 1 boundary: no storage upload gained a caching header', () => {
  const html = fs.readFileSync('Main.html', 'utf8');
  const app = fs.readFileSync('js/app.js', 'utf8');
  for (const [name, src] of [['Main.html', html], ['js/app.js', app]]) {
    assert.ok(!/cacheControl/i.test(src), name + ': no cacheControl introduced');
    assert.ok(!/['"]Cache-Control['"]/i.test(src), name + ': no Cache-Control header introduced');
  }
});

test('Part 1 boundary: the bucket and its public URL helper are unchanged', () => {
  const html = fs.readFileSync('Main.html', 'utf8');
  assert.match(html, /CHIROOT_CRATE_BUCKET\s*=\s*'chiroot-crate'/, 'bucket name untouched');
  assert.match(html, /function caCratePublicUrl\(path\) \{\s*return caBase\(\) \+ '\/storage\/v1\/object\/public\/'/, 'public URL shape untouched');
});
