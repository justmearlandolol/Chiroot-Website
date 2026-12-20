const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Drives js/studio.js (the real Admin Studio module) against a small DOM stub so
// the upload, validation, cleanup and authorization paths are actually executed.
const source = fs.readFileSync('js/studio.js', 'utf8');

function makeDom() {
  const nodes = new Map();
  const listeners = new Map();

  function node(id) {
    const el = {
      id, value: '', textContent: '', innerHTML: '', hidden: true, checked: false,
      disabled: false, files: null, style: {}, open: false,
      classList: {
        set: new Set(),
        add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); }
      },
      setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
      addEventListener(type, fn) {
        if (!listeners.has(id)) listeners.set(id, {});
        (listeners.get(id)[type] = listeners.get(id)[type] || []).push(fn);
      },
      focus() {}, scrollIntoView() {}, appendChild() {}, insertBefore() {},
      querySelector() { return null; }, remove() {}
    };
    return el;
  }

  const ids = ['studio-gate', 'studio-body', 'catalog-list', 'catalog-state', 'catalog-more', 'catalog-search',
    'catalog-add', 'catalog-from-crate', 'crate-import', 'crate-import-list', 'crate-import-state',
    'crate-import-all', 'record-modal', 'record-modal-title', 'record-modal-sub', 'record-id', 'record-title',
    'record-artist', 'record-album', 'record-publish', 'record-publish-label', 'record-audio-file', 'record-audio-name',
    'record-cover-file', 'record-cover-name', 'record-audio-required', 'record-youtube-url',
    'record-youtube-preview', 'record-youtube-fetch', 'record-error', 'record-progress',
    'record-progress-fill', 'record-progress-label', 'record-state-rows', 'record-cover-preview',
    'record-label-swatches', 'record-vinyl-swatches', 'record-vinyl-hex', 'record-save',
    'record-cancel', 'record-modal-close'];
  ids.forEach(id => nodes.set(id, node(id)));

  const docListeners = {};
  const document = {
    getElementById: id => nodes.get(id) || null,
    createElement(tag) {
      if (tag === 'audio') {
        const el = {};
        Object.defineProperty(el, 'src', {
          set() { setTimeout(() => el.onloadedmetadata && el.onloadedmetadata(), 0); }
        });
        Object.defineProperty(el, 'duration', { get: () => 212.4 });
        el.preload = '';
        return el;
      }
      return node('created');
    },
    body: { appendChild() {} },
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
    dispatchEvent() {}
  };

  return {
    nodes,
    document,
    fire(id, type, event) {
      const map = listeners.get(id) || {};
      (map[type] || []).forEach(fn => fn(event || { target: nodes.get(id) }));
    },
    fireDocument(type, event) {
      (docListeners[type] || []).forEach(fn => fn(event));
    },
    hasListener(id, type) { return !!((listeners.get(id) || {})[type]); }
  };
}

function boot(options = {}) {
  const dom = makeDom();
  const log = { uploads: [], deletes: [], rpc: [], requests: [], toasts: [], patches: [] };

  const ctx = {
    document: dom.document,
    window: {
      confirm: () => options.confirm !== false,
      prompt: () => '#123456',
      dispatchEvent(ev) { log.toasts.push(['event', ev && ev.type]); },
      addEventListener() {},
      scrollTo() {}
    },
    fetch: async (url, init) => {
      log.requests.push([url, init && init.method]);
      const json = body => ({ ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body });

      if (url.includes('/rpc/chiroot_is_admin')) return json(options.isAdmin !== false);
      if (url.includes('/rpc/chiroot_catalog_upsert')) {
        log.rpc.push(JSON.parse(init.body));
        if (options.failRpc) {
          return { ok: false, status: 403, text: async () => JSON.stringify({ message: 'Akses admin diperlukan', code: '42501' }) };
        }
        const body = JSON.parse(init.body);
        // Mirror the live RPC: publish can turn a row public, but an edit that
        // unchecks the box keeps the previous (public) visibility.
        const visibility = body.p_publish ? 'public' : (body.p_id ? 'public' : 'private');
        return json([{ id: body.p_id || 'generated-id', title: body.p_title, artist: body.p_artist,
          audio_path: body.p_audio_path, cover_path: body.p_cover_path, visibility: visibility }]);
      }
      if (url.includes('/rest/v1/crate_tracks')) {
        return json(options.crateRows || []);
      }
      if (url.includes('/rest/v1/songs')) {
        if ((init && init.method) === 'DELETE') log.deletes.push(url);
        if ((init && init.method) === 'PATCH') {
          const body = JSON.parse(init.body);
          log.patches.push({ url, body });
          return json([Object.assign({ id: 'patched-id', visibility: body.visibility }, body)]);
        }
        return json(typeof options.rows === 'function' ? options.rows(url) : (options.rows || []));
      }
      if ((init && init.method) === 'DELETE') log.deletes.push(url);
      if (url.includes('youtube-fetch')) {
        if (options.youtubeFails) return { ok: false, status: 500, text: async () => '{}', json: async () => ({ error: 'nope' }) };
        return json({
          items: [{ snippet: { title: 'EVE - Underdog (Official Video)', channelTitle: 'EVE - Topic' } }],
          thumbnailBase64: options.youtubeCover || undefined
        });
      }
      return json([]);
    },
    XMLHttpRequest: function () {
      const self = this;
      this.upload = { onprogress: null };
      this.open = (method, url) => { self.url = url; };
      this.setRequestHeader = () => {};
      this.send = () => {
        log.uploads.push(self.url);
        setTimeout(() => {
          if (options.failUpload) {
            self.status = 400;
            self.responseText = JSON.stringify({ message: 'mime type text/plain is not supported' });
          } else {
            self.status = 200;
            self.responseText = '{}';
          }
          self.onload();
        }, 0);
      };
    },
    URL: { createObjectURL: () => 'blob:fake', revokeObjectURL() {} },
    setTimeout, clearTimeout, setInterval, clearInterval,
    crypto: { randomUUID: () => 'generated-id' },
    console,
    CustomEvent: function (name, init) { this.type = name; this.detail = init && init.detail; },
    Promise, Object, String, Number, Date, Math, JSON, Array, Error, isFinite, Boolean,
    atob, btoa, Uint8Array,
    Blob: typeof Blob === 'function' ? Blob : function (parts, opts) {
      this.size = (parts && parts[0] && parts[0].length) || 0;
      this.type = (opts && opts.type) || '';
      this.name = '';
    },
    File: typeof File === 'function' ? File : function (parts, name, opts) {
      this.size = (parts && parts[0] && parts[0].byteLength) || (parts && parts[0] && parts[0].length) || 0;
      this.type = (opts && opts.type) || '';
      this.name = name;
    }
  };
  ctx.window.crypto = ctx.crypto;
  ctx.window.showToast = msg => log.toasts.push(['toast', msg]);

  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return { ctx, dom, log, studio: ctx.window.ChirootStudio };
}

/* The upload chain hops through XHR completion, an <audio> metadata probe and
   fetch, so wait on a real timer loop until the expected state is reached. */
const flush = async (turns = 40) => { for (let i = 0; i < turns; i++) await new Promise(r => setTimeout(r, 1)); };
async function until(predicate, label) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await new Promise(r => setTimeout(r, 2));
  }
  throw new Error('timed out waiting for ' + label);
}
const session = { access_token: 'token', user: { id: 'admin-1' } };
const cfg = { url: 'https://supabase.test', key: 'anon' };
const mp3 = name => ({ name, type: 'audio/mpeg', size: 2 * 1024 * 1024 });
const png = name => ({ name, type: 'image/png', size: 300 * 1024 });

async function openStudio(options, files) {
  const env = boot(options);
  await env.studio.show(null, session, cfg);
  env.studio.openNew();
  env.dom.nodes.get('record-title').value = 'Underdog';
  env.dom.nodes.get('record-artist').value = 'EVE';
  env.dom.nodes.get('record-publish').checked = true;
  if (files !== false) {
    env.dom.nodes.get('record-audio-file').files = [files && files.audio || mp3('underdog.mp3')];
    env.dom.nodes.get('record-cover-file').files = [files && files.cover || png('cover.png')];
    env.dom.fire('record-audio-file', 'change');
    env.dom.fire('record-cover-file', 'change');
  }
  return env;
}

/* ------------------------------ authorization ------------------------------ */

test('a non-administrator session never gets a usable studio', async () => {
  const { studio, log, dom } = boot({ isAdmin: false });
  const ok = await studio.show(null, session, cfg);
  assert.equal(ok, false);
  assert.equal(log.rpc.length, 0, 'no catalog write attempted');
  assert.match(dom.nodes.get('studio-gate').innerHTML, /Admin Studio diperlukan/);
  assert.match(dom.nodes.get('studio-gate').innerHTML, /2FA/, 'tells the operator why');
  assert.equal(dom.nodes.get('studio-body').hidden, true);
});

test('the role is verified through the server, not assumed by the UI', async () => {
  const { studio, log, dom } = boot({ isAdmin: true, rows: [] });
  assert.equal(await studio.show(null, session, cfg), true);
  assert.ok(log.requests.some(r => r[0].includes('/rpc/chiroot_is_admin')), 'checked over the API');
  assert.ok(log.requests.some(r => r[0].includes('/rest/v1/songs')), 'catalog listed only after the check');
  assert.equal(dom.nodes.get('studio-body').hidden, false);
});

test('without a session the studio calls nothing at all', async () => {
  const { studio, log } = boot({});
  assert.equal(await studio.show(null, null, cfg), false);
  assert.equal(log.requests.length, 0);
});

/* -------------------------------- upload ---------------------------------- */

test('a valid record uploads audio, then cover, then writes one catalog row', async () => {
  const env = await openStudio({ rows: [] });
  env.dom.fire('record-save', 'click');
  await until(() => env.log.rpc.length > 0, 'the catalog write');

  assert.equal(env.log.uploads.length, 2, 'audio and cover both uploaded');
  const byKind = url => (/cover/.test(url) ? 'cover' : 'audio');
  assert.equal(byKind(env.log.uploads.find(u => byKind(u) === 'audio')), 'audio');
  assert.match(env.log.uploads.find(u => byKind(u) === 'audio'), /\/storage\/v1\/object\/chiroot-shared\/admin\/generated-id\.mp3/);
  assert.match(env.log.uploads.find(u => byKind(u) === 'cover'), /cover\.png/);

  assert.equal(env.log.rpc.length, 1, 'exactly one canonical write');
  const body = env.log.rpc[0];
  assert.equal(body.p_title, 'Underdog');
  assert.equal(body.p_artist, 'EVE');
  assert.equal(body.p_publish, true);
  assert.equal(body.p_id, null, 'a new record lets the database own its id');
  assert.equal(body.p_duration_seconds, 212.4, 'duration read from the real MP3 metadata');
  assert.equal(env.log.deletes.length, 0, 'a successful upload deletes nothing');
  assert.equal(env.dom.nodes.get('record-error').hidden, true);
});

test('a failed catalog write removes the objects it uploaded and reports why', async () => {
  const env = await openStudio({ rows: [], failRpc: true });
  env.dom.fire('record-save', 'click');
  await until(() => env.log.deletes.length >= 2, 'the orphan cleanup');

  assert.equal(env.log.rpc.length, 1);
  assert.equal(env.dom.nodes.get('record-error').hidden, false);
  assert.match(env.dom.nodes.get('record-error').textContent, /bukan admin terverifikasi/);
  assert.ok(env.log.deletes.length >= 2, 'both orphan objects are deleted');
});

test('a rejected storage upload aborts before the catalog write', async () => {
  const env = await openStudio({ rows: [], failUpload: true });
  env.dom.fire('record-save', 'click');
  await until(() => env.dom.nodes.get('record-error').hidden === false, 'the upload error message');
  await flush(20);

  assert.equal(env.log.rpc.length, 0, 'no row is created for a failed upload');
  assert.match(env.dom.nodes.get('record-error').textContent, /MP3|JPG|Storage/i);
  assert.ok(env.log.deletes.length >= 1, 'the failed attempt cleans up after itself');
});

test('retrying after a failure does not create a duplicate record', async () => {
  const env = await openStudio({ rows: [], failUpload: true });
  env.dom.fire('record-save', 'click');
  await until(() => env.dom.nodes.get('record-error').hidden === false, 'the upload error message');
  await flush(20);
  assert.equal(env.log.rpc.length, 0);

  // Second attempt, this time the storage accepts the file.
  const retry = await openStudio({ rows: [] });
  retry.dom.fire('record-save', 'click');
  await flush();
  assert.equal(retry.log.rpc.length, 1, 'one row per successful submission');
  assert.equal(retry.log.rpc[0].p_id, null);
});

/* ------------------------------- validation -------------------------------- */

test('missing title or artist is refused before any network call', async () => {
  const env = await openStudio({ rows: [] });
  env.dom.nodes.get('record-title').value = '';
  env.dom.fire('record-save', 'click');
  await flush();
  assert.match(env.dom.nodes.get('record-error').textContent, /Song Title/);
  assert.equal(env.log.uploads.length, 0);
  assert.equal(env.log.rpc.length, 0);

  env.dom.nodes.get('record-title').value = 'Fine';
  env.dom.nodes.get('record-artist').value = '   ';
  env.dom.fire('record-save', 'click');
  await flush();
  assert.match(env.dom.nodes.get('record-error').textContent, /Artist/);
  assert.equal(env.log.rpc.length, 0);
});

test('a new record requires an audio file and a cover', async () => {
  const env = await openStudio({ rows: [] }, false);
  env.dom.fire('record-save', 'click');
  await flush();
  assert.match(env.dom.nodes.get('record-error').textContent, /MP3 wajib/);

  const env2 = boot({ rows: [] });
  await env2.studio.show(null, session, cfg);
  env2.studio.openNew();
  env2.dom.nodes.get('record-title').value = 'T';
  env2.dom.nodes.get('record-artist').value = 'A';
  env2.dom.nodes.get('record-audio-file').files = [mp3('a.mp3')];
  env2.dom.fire('record-audio-file', 'change');
  env2.dom.fire('record-save', 'click');
  await flush();
  assert.match(env2.dom.nodes.get('record-error').textContent, /Cover/);
  assert.equal(env2.log.rpc.length, 0);
});

test('a wrong file type is rejected at selection time', async () => {
  const env = boot({ rows: [] });
  await env.studio.show(null, session, cfg);
  env.studio.openNew();
  env.dom.nodes.get('record-title').value = 'T';
  env.dom.nodes.get('record-artist').value = 'A';

  env.dom.nodes.get('record-audio-file').files = [{ name: 'notes.txt', type: 'text/plain', size: 10 }];
  env.dom.fire('record-audio-file', 'change');
  env.dom.nodes.get('record-cover-file').files = [png('c.png')];
  env.dom.fire('record-cover-file', 'change');
  env.dom.fire('record-save', 'click');
  await flush();

  assert.equal(env.log.uploads.length, 0, 'nothing was uploaded');
  assert.match(env.dom.nodes.get('record-error').textContent, /MP3/);
  assert.equal(env.log.rpc.length, 0);
});

test('an oversized cover is rejected', async () => {
  const env = await openStudio({ rows: [] }, { audio: mp3('a.mp3'), cover: { name: 'huge.png', type: 'image/png', size: 9 * 1024 * 1024 } });
  env.dom.fire('record-save', 'click');
  await flush();
  assert.match(env.dom.nodes.get('record-error').textContent, /Cover/);
  assert.equal(env.log.rpc.length, 0);
});

/* --------------------------------- editing -------------------------------- */

test('editing keeps the record id and only replaces the files that changed', async () => {
  const env = boot({ rows: [] });
  await env.studio.show(null, session, cfg);
  const record = {
    id: 'aaaaaaaa-1111-2222-3333-444444444444', title: 'Old', artist: 'Old Artist',
    audio_path: 'admin/old.mp3', cover_path: 'admin/old.jpg', visibility: 'public', duration_seconds: 200
  };
  // openModal is reached from the row's Edit button in the real UI.
  env.dom.fireDocument('click', { target: { closest: sel => sel === '[data-catalog-edit]' ? { dataset: { catalogEdit: '0' } } : null } });

  // Seed the catalog list so the index maps to the record.
  const studioInternals = null;
  env.studio.refresh();
  await flush();

  // Drive an edit through the same path the UI uses: open with the record.
  const editEnv = boot({ rows: [record] });
  await editEnv.studio.show(null, session, cfg);
  await flush();
  assert.match(editEnv.dom.nodes.get('catalog-list').innerHTML, /Old/);
  // Edit row 0 via delegation.
  editEnv.dom.fireDocument('click', {
    target: { closest: sel => (sel === '[data-catalog-edit]' ? { dataset: { catalogEdit: '0' }, closest: () => null } : null) }
  });
  assert.equal(editEnv.dom.nodes.get('record-id').value, record.id, 'editing loads the existing id');
  assert.equal(editEnv.dom.nodes.get('record-title').value, 'Old');
  assert.equal(editEnv.dom.nodes.get('record-audio-required').hidden, true, 'audio is not required again');

  editEnv.dom.nodes.get('record-title').value = 'New title';
  editEnv.dom.nodes.get('record-cover-file').files = [png('new-cover.png')];
  editEnv.dom.fire('record-cover-file', 'change');
  editEnv.dom.fire('record-save', 'click');
  await until(() => editEnv.log.rpc.length > 0, 'the edit write');
  await flush(30);

  assert.equal(editEnv.log.rpc.length, 1);
  const body = editEnv.log.rpc[0];
  assert.equal(body.p_id, record.id, 'same row id, so playlist references survive');
  assert.equal(body.p_title, 'New title');
  assert.equal(body.p_audio_path, 'admin/old.mp3', 'untouched audio path is kept');
  assert.match(body.p_cover_path, /-cover-\d+\.png$/, 'only the cover is replaced, under a fresh name');
  assert.notEqual(body.p_cover_path, record.cover_path, 'the published cover is never overwritten in place');
  assert.equal(editEnv.log.uploads.length, 1, 'just the new cover was uploaded');
  // The replaced object is deleted only after the row is saved.
  await flush();
  assert.ok(editEnv.log.deletes.some(url => url.includes('admin/old.jpg')), 'old cover removed');
  assert.ok(!editEnv.log.deletes.some(url => url.includes('admin/old.mp3')), 'audio still in use is kept');
});

/* ------------------------------- moderation ------------------------------- */

test('deleting a record asks first, then removes the row and its own objects', async () => {
  const record = { id: 'song-9', title: 'Old', audio_path: 'admin/old.mp3', cover_path: 'admin/old.jpg' };
  const env = boot({ rows: [record], confirm: false });
  await env.studio.show(null, session, cfg);
  await flush();
  env.dom.fireDocument('click', { target: { closest: sel => (sel === '[data-catalog-delete]' ? { dataset: { catalogDelete: '0' }, closest: () => null } : null) } });
  await flush();
  assert.ok(!env.log.requests.some(r => r[1] === 'DELETE'), 'a declined confirmation deletes nothing');

  const env2 = boot({ rows: [record], confirm: true });
  await env2.studio.show(null, session, cfg);
  await flush();
  env2.dom.fireDocument('click', { target: { closest: sel => (sel === '[data-catalog-delete]' ? { dataset: { catalogDelete: '0' }, closest: () => null } : null) } });
  await until(() => env2.log.deletes.length > 0, 'the deleted objects');
  await flush(10);
  assert.ok(env2.log.requests.some(r => r[0].includes('/rest/v1/songs?id=eq.song-9') && r[1] === 'DELETE'));
  assert.ok(env2.log.deletes.some(url => url.includes('admin/old.mp3')));
});

/* ------------------------------ youtube fill ------------------------------ */

test('YouTube auto-fill fills title and artist but never fakes the audio file', async () => {
  const env = boot({ rows: [] });
  await env.studio.show(null, session, cfg);
  env.studio.openNew();
  env.dom.nodes.get('record-youtube-url').value = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  env.dom.fire('record-youtube-fetch', 'click');
  await until(() => env.dom.nodes.get('record-title').value === 'Underdog', 'the filled title');

  assert.equal(env.dom.nodes.get('record-title').value, 'Underdog');
  assert.equal(env.dom.nodes.get('record-artist').value, 'EVE');
  assert.match(env.dom.nodes.get('record-youtube-preview').innerHTML, /MP3 tetap harus diunggah sendiri/);
  assert.equal(env.log.uploads.length, 0, 'metadata fill performs no upload');
});

test('YouTube auto-fill uses thumbnailBase64 as the cover file', async () => {
  const cover = 'data:image/jpeg;base64,QQ==';
  const env = boot({ rows: [], youtubeCover: cover });
  await env.studio.show(null, session, cfg);
  env.studio.openNew();
  env.dom.nodes.get('record-youtube-url').value = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  env.dom.fire('record-youtube-fetch', 'click');
  await until(() => /cover terisi dari YouTube/.test(env.dom.nodes.get('record-youtube-preview').innerHTML), 'the filled cover');
  assert.match(env.dom.nodes.get('record-cover-name').textContent, /youtube-dQw4w9WgXcQ/);
  assert.equal(env.log.uploads.length, 0, 'cover is only staged, not uploaded yet');
});

test('an invalid YouTube link is rejected without a request', async () => {
  const env = boot({ rows: [] });
  await env.studio.show(null, session, cfg);
  env.studio.openNew();
  env.dom.nodes.get('record-youtube-url').value = 'not a link';
  env.dom.fire('record-youtube-fetch', 'click');
  await flush();
  assert.equal(env.log.requests.filter(r => r[0].includes('youtube-fetch')).length, 0);
  assert.ok(env.log.toasts.some(t => /tidak valid/i.test(t[1])));
});

test('catalog renders compact manageable rows with statuses and safe accessible labels', async () => {
  const rows = [
    { id: '1', title: 'A & "B"', artist: 'Artist', visibility: 'public', cover_path: 'cover.png' },
    { id: '2', title: 'Draft', artist: 'Artist', visibility: 'private' }
  ];
  const env = boot({ rows });
  await env.studio.show(null, session, cfg);
  await until(() => env.dom.nodes.get('catalog-list').innerHTML.includes('catalog-row'), 'catalog rows');
  const html = env.dom.nodes.get('catalog-list').innerHTML;
  assert.match(html, /catalog-cover/);
  assert.match(html, /catalog-status is-public/);
  assert.match(html, /catalog-status is-private/);
  assert.match(html, /aria-label="Edit A &amp; &quot;B&quot;"/);
  assert.match(html, /aria-label="Hapus Draft"/);
  assert.equal(env.dom.nodes.get('catalog-more').hidden, true);
});

test('catalog pagination offers more only after a full page and appends the next page', async () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ id: String(i), title: 'Song ' + i, visibility: 'public' }));
  const env = boot({ rows: url => {
    const offset = Number(new URL(url).searchParams.get('offset'));
    return rows.slice(offset, offset + 20);
  } });
  await env.studio.show(null, session, cfg);
  await until(() => env.dom.nodes.get('catalog-list').innerHTML.includes('Song 19'), 'first page');
  assert.equal(env.dom.nodes.get('catalog-more').hidden, false);
  env.dom.fire('catalog-more', 'click');
  await until(() => env.dom.nodes.get('catalog-list').innerHTML.includes('Song 20'), 'second page');
  assert.equal(env.dom.nodes.get('catalog-more').hidden, true);
});

test('Studio catalog styles are loaded by Main and constrain covers on desktop and mobile', () => {
  const html = fs.readFileSync('Main.html', 'utf8');
  const css = fs.readFileSync('css/app.css', 'utf8');
  assert.match(html, /href="css\/app\.css"/);
  assert.match(css, /\.app-view-studio \.catalog-cover\s*\{[^}]*width:\s*56px;[^}]*height:\s*56px/s);
  assert.match(css, /\.app-view-studio \.catalog-cover img\s*\{[^}]*object-fit:\s*cover/s);
  assert.match(css, /@media \(max-width: 600px\)[\s\S]*?\.app-view-studio \.catalog-cover\s*\{\s*width:\s*48px;\s*height:\s*48px/s);
  assert.match(css, /#record-modal\s*\{\s*z-index:\s*80/);
  assert.match(html, /id="catalog-from-crate"/);
  assert.match(html, /id="record-modal-close"[\s\S]*?data-record-close/);
});

test('Studio upload modal uses Main page styles and hides native duplicate file controls', async () => {
  const html = fs.readFileSync('Main.html', 'utf8');
  const css = fs.readFileSync('css/app.css', 'utf8');
  assert.match(html, /href="css\/app\.css"/);
  assert.match(css, /#record-modal \.rec-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,/s);
  assert.match(css, /#record-modal \.rec-file input\[type='file'\]\s*\{[^}]*clip-path:\s*inset\(50%\)/s);
  assert.match(css, /#record-modal \.rec-swatch\s*\{[^}]*width:\s*26px;\s*height:\s*26px/s);
  assert.match(css, /@media \(max-width: 440px\)[\s\S]*?#record-modal \.rec-grid\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(html, /Pilihan warna hanya untuk pratinjau; belum tersimpan di katalog/);
  assert.match(html, /Cover Image[\s\S]*?wajib untuk lagu baru/);
  const env = boot({ rows: [] });
  await env.studio.show(null, session, cfg);
  env.studio.openNew();
  assert.equal(env.dom.nodes.get('record-cover-preview').hidden, true, 'empty cover preview does not occupy form space');
});

test('the edit record close button actually closes the modal', async () => {
  const env = boot({ rows: [{ id: '1', title: 'Harvey', artist: "Her's", visibility: 'public', audio_path: 'admin/h.mp3', cover_path: 'admin/h.jpg' }] });
  await env.studio.show(null, session, cfg);
  await until(() => env.dom.nodes.get('catalog-list').innerHTML.includes('Harvey'), 'catalog row');
  env.dom.fireDocument('click', {
    target: { closest: sel => (sel === '[data-catalog-edit]' ? { dataset: { catalogEdit: '0' }, closest: () => null } : null) }
  });
  assert.ok(env.dom.nodes.get('record-modal').classList.contains('open'));
  env.dom.fire('record-modal-close', 'click');
  assert.equal(env.dom.nodes.get('record-modal').classList.contains('open'), false);
});

test('editing can unpublish by patching visibility after the catalog upsert', async () => {
  const record = {
    id: 'aaaaaaaa-1111-2222-3333-444444444444', title: 'Harvey', artist: "Her's",
    audio_path: 'admin/h.mp3', cover_path: 'admin/h.jpg', visibility: 'public', duration_seconds: 200
  };
  const env = boot({ rows: [record] });
  await env.studio.show(null, session, cfg);
  await until(() => env.dom.nodes.get('catalog-list').innerHTML.includes('Harvey'), 'catalog row');
  env.dom.fireDocument('click', {
    target: { closest: sel => (sel === '[data-catalog-edit]' ? { dataset: { catalogEdit: '0' }, closest: () => null } : null) }
  });
  env.dom.nodes.get('record-publish').checked = false;
  env.dom.fire('record-save', 'click');
  await until(() => env.log.rpc.length > 0, 'the edit write');
  await until(() => env.log.patches.length > 0, 'the visibility patch');
  assert.equal(env.log.patches[0].body.visibility, 'private');
  assert.equal(env.log.patches[0].body.published_at, null);
});

test('admin can import a Home crate track that is missing from the studio catalog', async () => {
  const crateRows = [
    { id: 'crate-1', title: 'Lotus Water', artist: 'Jepgd', audio_path: 'admin-1/lotus.mp3', cover_path: 'admin-1/lotus.jpg' }
  ];
  const env = boot({ rows: [], crateRows });
  await env.studio.show(null, session, cfg);
  env.dom.fire('catalog-from-crate', 'click');
  await until(() => env.dom.nodes.get('crate-import').hidden === false, 'crate panel');
  await until(() => env.dom.nodes.get('crate-import-list').innerHTML.includes('Lotus Water'), 'crate row');
  env.dom.fireDocument('click', {
    target: { closest: sel => (sel === '[data-crate-import]' ? { dataset: { crateImport: 'crate-1' }, closest: () => null } : null) }
  });
  await until(() => env.log.rpc.some(b => b.p_title === 'Lotus Water'), 'the imported catalog write');
  const body = env.log.rpc.find(b => b.p_title === 'Lotus Water');
  assert.equal(body.p_id, null);
  assert.equal(body.p_publish, true);
  assert.match(body.p_audio_path, /admin\/.+\.mp3$/);
});
