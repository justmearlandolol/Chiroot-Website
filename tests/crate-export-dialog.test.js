const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Phase 1 patch:
// 1) Settings -> Data & Backup -> Export ZIP asks for a filename after the
//    ZIP is built and before the download fires (rename / default / cancel).
// 2) The Crate header no longer shows standalone Bluetooth/Settings buttons,
//    while their other entry points (compact player, app nav) keep working.

function cut(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, 'missing start marker: ' + startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(end !== -1, 'missing end marker: ' + endMarker);
  return source.slice(start, end);
}

function makeEl(extra) {
  const el = Object.assign({
    children: [], _listeners: {}, className: '', id: '', innerHTML: '', textContent: '',
    type: '', disabled: false, value: '', hidden: false, open: false, style: {},
    classList: { _set: new Set(), add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); }, contains(c) { return this._set.has(c); } },
    setAttribute() {}, removeAttribute() {}, focus() {}, select() {},
    appendChild(ch) { el.children.push(ch); return ch; },
    addEventListener(n, f) { (el._listeners[n] = el._listeners[n] || []).push(f); },
    removeEventListener(n, f) {
      const arr = el._listeners[n] || [];
      const i = arr.indexOf(f);
      if (i !== -1) arr.splice(i, 1);
    },
    _fire(n, ev) { (el._listeners[n] || []).slice().forEach(f => f(ev || { preventDefault() {} })); }
  }, extra || {});
  return el;
}

function dialogEl() {
  const el = makeEl({ id: 'crate-export-dialog' });
  el._shown = 0;
  el.showModal = function () { el.open = true; el._shown++; };
  el.close = function () {
    if (!el.open) return;
    el.open = false;
    el._fire('close', {});
  };
  return el;
}

function exportSetup(opts) {
  opts = opts || {};
  const mainHtml = fs.readFileSync('Main.html', 'utf8');
  const authSlice = [
    cut(mainHtml, 'async function caFetch(url, options, retried, context)', 'async function caFetchProfile()'),
    cut(mainHtml, 'async function caFetchCrate()', 'function caLoginRedirectUrl()')
  ].join('\n');
  const zipSlice = cut(mainHtml, "const CRATE_ZIP_META = 'chiroot-backup.json';", 'function setupSettings(){');

  const els = {};
  for (const id of ['btn-crate-export', 'btn-crate-import', 'crate-zip-input', 'crate-zip-status',
    'crate-export-form', 'crate-export-name', 'crate-export-error',
    'crate-export-cancel', 'crate-export-default', 'crate-export-download']) {
    els[id] = makeEl({ id });
  }
  els['crate-export-error'].hidden = true;
  els['crate-export-dialog'] = opts.noDialog ? null : dialogEl();

  const downloads = [];
  const blobs = [];
  const toasts = [];
  const rows = opts.crateRows || [{
    id: 't1', title: 'Song A', artist: 'Art', audio_path: 'user-9/t1.mp3',
    cover_path: null, label_color: '#d84a3a', vinyl_color: '#1e1e24', position: 0
  }];
  const session = { access_token: 'a', user: { id: 'user-9', email: 'u@test.dev' }, expires_at: Date.now() + 600000 };
  const resOk = data => ({
    ok: true, status: 200, clone() { return this; },
    text: async () => JSON.stringify(data),
    json: async () => data,
    blob: async () => new Blob([new TextEncoder().encode('mp3-bytes')])
  });
  const anchorFor = () => {
    const a = makeEl({ tagName: 'a', href: '', download: '' });
    a.click = () => downloads.push({ download: a.download, href: a.href });
    a.remove = () => {};
    return a;
  };

  const ctx = {
    window: null,
    ChirootAuth: { session, profile: { id: session.user.id, display_name: 'Tester' }, isAuthed: () => true },
    CHIROOT_CRATE_BUCKET: 'chiroot-crate',
    caBase: () => 'https://astuagdezahmuuwjoghf.supabase.co',
    caApiKey: () => 'pub-key',
    caEnsureFreshToken: async () => ({ access_token: session.access_token }),
    caCaptureAuthContext: () => ({ userId: session.user.id, version: 0 }),
    caAuthContextIsCurrent: context => !!context && context.userId === session.user.id,
    caFetchWithTimeout: (url, o) => ctx.fetch(url, o),
    caBustUrl: u => u,
    caMapCrateRow: r => ({
      id: r.id, title: r.title, artist: r.artist,
      src: 'https://astuagdezahmuuwjoghf.supabase.co/storage/v1/object/public/chiroot-crate/' + r.audio_path,
      cover: r.cover_path ? 'https://astuagdezahmuuwjoghf.supabase.co/storage/v1/object/public/chiroot-crate/' + r.cover_path : null,
      labelColor: r.label_color || '#d84a3a', vinylColor: r.vinyl_color || '#1e1e24',
      _audioPath: r.audio_path, _coverPath: r.cover_path, _audioUrl: r.audio_url || null
    }),
    caSanitizeProfile: r => r,
    caCleanText: (s, max) => String(s || '').trim().slice(0, max || 80),
    caCleanColor: (c, fb) => c || fb,
    caStorageUpload: async () => {},
    caStorageDelete: async () => {},
    loadPlaylist: async () => [],
    renderPlaylist() {},
    showToast: m => toasts.push(m),
    tracks: [],
    document: {
      getElementById: id => els[id] || null,
      createElement: () => anchorFor(),
      body: { appendChild() {} }
    },
    fetch: async (url, o) => {
      const method = (o && o.method) || 'GET';
      const u = String(url);
      if (u.includes('/rest/v1/crate_tracks') && method === 'GET') return resOk(rows);
      return resOk(null);
    },
    Blob: globalThis.Blob,
    Response: globalThis.Response,
    TextEncoder, TextDecoder,
    DecompressionStream: undefined,
    URL: Object.assign(Object.create(null), URL, {
      createObjectURL: blob => { blobs.push(blob); return 'blob:x'; },
      revokeObjectURL() {}
    }),
    crypto: globalThis.crypto,
    setTimeout: () => 0, clearTimeout() {},
    console: { error() {}, warn() {} }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(authSlice + '\n' + zipSlice + '\nsetupCrateBackup();', ctx);
  return { ctx, els, downloads, blobs, toasts, dialog: els['crate-export-dialog'] };
}

const drain = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r)); };
const startExport = async s => { s.els['btn-crate-export']._fire('click'); await drain(); };
const confirmDownload = s => s.els['crate-export-download']._fire('click');

/* ---------------- filename sanitizing (unit) ---------------- */

test('export filename sanitizer yields exactly one .zip and rejects unusable names', () => {
  const s = exportSetup({});
  const san = s.ctx.cbSanitizeExportBaseName;
  const full = s.ctx.cbExportFileName;
  assert.equal(full('my backup'), 'my backup.zip');
  assert.equal(full('name.zip'), 'name.zip', 'pasted extension is not duplicated');
  assert.equal(full('name.ZIP.ZIP'), 'name.zip', 'repeated extensions collapse to one');
  assert.equal(full('  padded  '), 'padded.zip');
  assert.equal(full('a/b\\c:d*e?f"g<h>i|j'), 'a-b-c-d-e-f-g-h-i-j.zip', 'invalid characters are replaced');
  assert.equal(full('lagu: favorit?'), 'lagu- favorit.zip');
  assert.equal(full(''), '', 'empty stays empty (caller blocks the download)');
  assert.equal(full('   '), '');
  assert.equal(full('.zip'), '');
  assert.equal(full('///'), '');
  assert.equal(full('...'), '');
  assert.equal(san('CON'), 'CON-backup', 'Windows reserved device name is made safe');
  assert.equal(full('x'.repeat(500)).length, 184, 'base capped at 180 chars + .zip');
  assert.ok(!/[\\/:*?"<>|\u0000-\u001F]/.test(full('a/b:c?d')), 'no invalid characters survive');
});

/* ---------------- dialog flow (behavioral) ---------------- */

test('default filename: dialog opens after ZIP generation, prepopulated, download uses the default name', async () => {
  const s = exportSetup({});
  await startExport(s);
  assert.equal(s.dialog._shown, 1, 'rename dialog shown once ZIP is ready');
  assert.equal(s.dialog.open, true);
  assert.equal(s.downloads.length, 0, 'no download before the user chooses');
  const today = new Date();
  const pad = x => String(x).padStart(2, '0');
  const expectedBase = 'chiroot-backup-' + today.getFullYear() + pad(today.getMonth() + 1) + pad(today.getDate());
  assert.equal(s.els['crate-export-name'].value, expectedBase, 'input prepopulated with the existing default (extension excluded)');
  confirmDownload(s);
  await drain();
  assert.equal(s.downloads.length, 1);
  assert.equal(s.downloads[0].download, expectedBase + '.zip');
  assert.match(s.els['crate-zip-status'].textContent, /Backup diunduh: chiroot-backup-/);
  assert.ok(s.toasts.includes('Backup ZIP dibuat ✦'), 'success toast preserved');
});

test('custom filename: edited name downloads with exactly one .zip', async () => {
  const s = exportSetup({});
  await startExport(s);
  s.els['crate-export-name'].value = 'backup juni 2026.zip';
  confirmDownload(s);
  await drain();
  assert.deepEqual(s.downloads.map(d => d.download), ['backup juni 2026.zip']);
  assert.match(s.els['crate-zip-status'].textContent, /Backup diunduh: backup juni 2026\.zip/);
});

test('"Nama default" button downloads the default name even after edits', async () => {
  const s = exportSetup({});
  await startExport(s);
  const defaultBase = s.els['crate-export-name'].value;
  s.els['crate-export-name'].value = 'something else entirely';
  s.els['crate-export-default']._fire('click');
  await drain();
  assert.deepEqual(s.downloads.map(d => d.download), [defaultBase + '.zip']);
});

test('empty/invalid names block the download, show the error, and keep the dialog open', async () => {
  const s = exportSetup({});
  await startExport(s);
  for (const bad of ['', '   ', '///', '.zip']) {
    s.els['crate-export-name'].value = bad;
    confirmDownload(s);
    await drain();
    assert.equal(s.downloads.length, 0, 'no download for invalid name ' + JSON.stringify(bad));
    assert.equal(s.dialog.open, true, 'dialog stays open');
    assert.equal(s.els['crate-export-error'].hidden, false, 'inline error visible');
    assert.match(s.els['crate-export-error'].textContent, /tidak boleh kosong/);
    assert.equal(s.els['crate-export-download'].disabled, false, 'actions re-enabled to fix the name');
  }
  s.els['crate-export-name'].value = 'finally valid';
  confirmDownload(s);
  await drain();
  assert.deepEqual(s.downloads.map(d => d.download), ['finally valid.zip']);
});

test('cancel (button and native dialog close) downloads nothing and shows no success toast', async () => {
  const s1 = exportSetup({});
  await startExport(s1);
  s1.els['crate-export-cancel']._fire('click');
  await drain();
  assert.equal(s1.downloads.length, 0);
  assert.equal(s1.dialog.open, false);
  assert.equal(s1.els['crate-zip-status'].textContent, 'Export dibatalkan.');
  assert.ok(!s1.toasts.includes('Backup ZIP dibuat ✦'));

  const s2 = exportSetup({});
  await startExport(s2);
  s2.dialog.close(); // Escape / native close path
  await drain();
  assert.equal(s2.downloads.length, 0);
  assert.equal(s2.els['crate-zip-status'].textContent, 'Export dibatalkan.');
});

test('duplicate clicks and duplicate export starts produce exactly one download', async () => {
  const s = exportSetup({});
  s.els['btn-crate-export']._fire('click');
  s.els['btn-crate-export']._fire('click'); // ignored while ZIP generation is busy
  await drain();
  assert.equal(s.dialog._shown, 1, 'dialog opened once');
  s.els['btn-crate-export']._fire('click'); // ignored while dialog is open
  confirmDownload(s);
  confirmDownload(s);
  s.els['crate-export-form']._fire('submit');
  s.els['crate-export-default']._fire('click');
  await drain();
  assert.equal(s.downloads.length, 1, 'exactly one download despite repeated clicks');
  assert.equal(s.dialog._shown, 1);
});

test('ZIP contents are byte-identical regardless of the chosen filename', async () => {
  const run = async custom => {
    const s = exportSetup({});
    await startExport(s);
    if (custom) s.els['crate-export-name'].value = custom;
    confirmDownload(s);
    await drain();
    assert.equal(s.blobs.length, 1);
    const entries = await s.ctx.cbZipRead(await s.blobs[0].arrayBuffer());
    const meta = JSON.parse(new TextDecoder().decode(entries['chiroot-backup.json']));
    return { meta, entries, downloads: s.downloads };
  };
  const def = await run(null);
  const custom = await run('renamed backup');
  assert.equal(def.meta.type, 'crate-backup');
  assert.deepEqual(custom.meta.tracks, def.meta.tracks, 'track metadata unchanged by renaming');
  assert.equal(def.meta.tracks.length, 1);
  assert.equal(def.meta.tracks[0].title, 'Song A');
  assert.equal(def.meta.tracks[0].audio_file, 'audio/t1.mp3');
  assert.equal(Buffer.from(custom.entries['audio/t1.mp3']).toString(), 'mp3-bytes', 'audio bytes unchanged');
  assert.equal(custom.downloads[0].download, 'renamed backup.zip');
});

test('without a dialog element (legacy harness / very old WebView) export still downloads with the default name', async () => {
  const s = exportSetup({ noDialog: true });
  await startExport(s);
  assert.equal(s.downloads.length, 1);
  assert.match(s.downloads[0].download, /^chiroot-backup-\d{8}\.zip$/);
});

/* ---------------- The Crate header (static) ---------------- */

test('The Crate header drops Bluetooth/Settings buttons but keeps Add Music and the other entry points', () => {
  const html = fs.readFileSync('Main.html', 'utf8');
  const header = cut(html, '<div class="playlist-actions">', 'id="btn-add-open"');
  assert.ok(!header.includes('btn-bluetooth-open'), 'standalone Bluetooth button removed from The Crate');
  assert.ok(!header.includes('btn-settings-open'), 'standalone Settings button removed from The Crate');
  assert.ok(html.includes('id="btn-add-open"'), '"+ Add Music" kept');
  assert.ok(/id="btn-add-open"[^>]*>\s*<span class="plus">\+<\/span> Add Music/.test(html), 'Add Music label kept');

  // Bluetooth support itself is untouched (modal + published opener); only
  // the redundant action was dropped from the compact player's panel.
  assert.ok(!html.includes('id="cmp-act-bt"'), 'compact player Bluetooth action removed from the action panel');
  assert.ok(html.includes('id="bluetooth-modal"'), 'Bluetooth modal kept');
  assert.ok(html.includes('window.__chirootOpenBluetooth = openModal'), 'Bluetooth modal opener still published');

  // Main Settings navigation/page preserved.
  assert.ok(html.includes('id="app-nav-settings"'), 'main app nav Settings kept');
  assert.ok(html.includes("window.location.hash = '#/settings'"), 'main Settings navigation still works');
  assert.ok(!html.includes('id="cmp-act-settings"'), 'compact player Settings action removed from the action panel');
  assert.ok(html.includes('id="btn-crate-export"'), 'Settings data/backup section kept');

  // Export rename dialog markup.
  const dialog = cut(html, '<dialog id="crate-export-dialog"', '</dialog>');
  assert.ok(dialog.includes('id="crate-export-name"'), 'filename input present');
  assert.ok(dialog.includes('class="crate-export-ext"') && dialog.includes('>.zip<'), 'static .zip suffix shown outside the editable name');
  for (const id of ['crate-export-cancel', 'crate-export-default', 'crate-export-download']) {
    assert.ok(dialog.includes('id="' + id + '"'), id + ' present');
  }
});

test('Add Music stays right-aligned after the removals (flex auto margin, mobile rule kept)', () => {
  const css = fs.readFileSync('css/style.css', 'utf8');
  assert.match(css, /\.playlist-actions\{[^}]*margin-left:auto/, 'actions anchored to trailing edge');
  assert.match(css, /@media \(max-width:560px\)\{\s*\.playlist-actions\{ width:100%; justify-content: flex-end; \}/, 'mobile full-width trailing layout kept');
  const appCss = fs.readFileSync('css/app.css', 'utf8');
  assert.ok(appCss.includes('#crate-export-dialog'), 'export dialog styled with the settings dialogs');
  assert.ok(appCss.includes('.crate-export-actions'), 'export dialog actions styled');
});
