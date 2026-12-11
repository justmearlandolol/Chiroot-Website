/* ============================================================================
   Chiroot Admin Studio — canonical catalog management (browser module)
   ----------------------------------------------------------------------------
   Single source of truth: `public.songs`. Everything published here appears in
   Main.html Discover and Search immediately, because both read the same table
   through PostgREST. No second database, no manual transfer step.

   Server-side authorization (not just hidden buttons):
     * public.chiroot_is_admin()     — is this session an administrator?
     * public.chiroot_catalog_upsert — create/edit, raises 42501 for non-admins
     * RLS on public.songs           — insert/update/delete require admin
     * storage policies              — chiroot-shared writes require admin
   A regular user calling these endpoints directly gets "Akses admin diperlukan".

   Session: the caller passes the access token of the Admin Studio session
   (same Supabase project, PKCE). Tokens are never stored by this module.
   ========================================================================== */
(function () {
  'use strict';

  var AUDIO_MAX_BYTES = 25 * 1024 * 1024;   // bucket limit of chiroot-shared
  var COVER_MAX_BYTES = 8 * 1024 * 1024;    // artwork limit from the spec
  var BUCKET = 'chiroot-shared';
  var PAGE = 20;
  var YOUTUBE_FN = '/functions/v1/youtube-fetch';

  var LABEL_COLORS = ['#d84a3a', '#f5b73e', '#2f9e6f', '#5b6ee1', '#c253a4', '#d28a3a', '#7a4b26'];
  var VINYL_COLORS = ['#16161c', '#1e1e26', '#24242c', '#2a2a33', '#3a3a45', '#4a4a55'];

  var state = {
    cfg: null,
    session: null,
    isAdmin: false,
    list: [],
    offset: 0,
    catalogRequest: 0,
    hasMore: false,
    query: '',
    editing: null,
    files: { audio: null, cover: null },
    colors: { label: LABEL_COLORS[1], vinyl: VINYL_COLORS[0] },
    uploading: false
  };

  /* ------------------------------------------------------------------ util */
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }
  function $(id) { return document.getElementById(id); }
  function uuidHint() {
    try {
      if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    } catch (e) {}
    return String(Date.now()) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function fmtBytes(n) {
    if (!n && n !== 0) return '';
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }
  function toast(msg, kind) {
    if (typeof window.showToast === 'function') { window.showToast(msg); return; }
    var el = $('studio-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'studio-toast';
      el.className = 'studio-toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.dataset.kind = kind || '';
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.hidden = true; }, 4200);
  }

  /* --------------------------------------------------------------- backend */
  function headers(extra) {
    var h = Object.assign({
      apikey: state.cfg.key,
      Authorization: 'Bearer ' + state.session.access_token
    }, extra || {});
    return h;
  }

  function api(path, options) {
    var opts = options || {};
    var init = { method: opts.method || 'GET', headers: headers(opts.headers) };
    if (opts.prefer) init.headers.Prefer = opts.prefer;
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return fetch(state.cfg.url + path, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
        if (!res.ok) {
          var msg = (data && (data.message || data.hint || data.error_description || data.error)) || ('HTTP ' + res.status);
          var err = new Error(msg);
          err.status = res.status;
          err.code = data && data.code;
          throw err;
        }
        return data;
      });
    });
  }

  function friendlyError(err) {
    var msg = String((err && err.message) || '');
    if (/akses admin diperlukan/i.test(msg) || (err && err.status === 403 && /row-level security/i.test(msg))) {
      return 'Sesi ini bukan admin terverifikasi (2FA). Keluar lalu masuk lagi lewat Admin Studio.';
    }
    if (/login diperlukan/i.test(msg)) return 'Sesi sudah berakhir. Muat ulang halaman lalu login ulang.';
    if (/duplicate key/i.test(msg)) return 'Lagu ini sudah tercatat — muat ulang daftar katalog.';
    if (/mime|content type|unsupported/i.test(msg)) return 'Jenis file ditolak Storage. Pakai MP3 untuk audio dan JPG/PNG untuk cover.';
    if (/too large|exceeded the maximum/i.test(msg)) return 'File terlalu besar untuk Storage (maks. 25 MB).';
    if (/failed to fetch|network/i.test(msg)) return 'Koneksi ke Supabase gagal. Periksa internet lalu coba lagi.';
    if (/jwt|token/i.test(msg)) return 'Sesi login kedaluwarsa. Login ulang lewat Admin Studio.';
    return msg || 'Terjadi kesalahan.';
  }

  /* ------------------------------------------------------ catalog listing */
  function loadCatalog(reset) {
    if (!state.cfg || !state.session) return Promise.resolve();
    if (reset) { state.offset = 0; state.list = []; state.hasMore = false; }
    var request = ++state.catalogRequest;
    var moreButton = $('catalog-more');
    if (moreButton) moreButton.disabled = true;
    var path = '/rest/v1/songs?select=id,owner_id,owner_name,title,artist,album,duration_seconds,audio_path,cover_path,source_bucket,visibility,published_at,created_at'
      + '&order=created_at.desc&limit=' + PAGE + '&offset=' + state.offset;
    var q = state.query.replace(/[,()*%]/g, ' ').trim();
    if (q) path += '&or=(title.ilike.*' + encodeURIComponent(q) + '*,artist.ilike.*' + encodeURIComponent(q) + '*)';
    return api(path).then(function (rows) {
      if (request !== state.catalogRequest) return [];
      state.hasMore = (rows || []).length === PAGE;
      state.list = state.list.concat(rows || []);
      state.offset += (rows || []).length;
      renderCatalog();
      return rows || [];
    }).catch(function (err) {
      if (request !== state.catalogRequest) return;
      var box = $('catalog-state');
      if (box) { box.hidden = false; box.textContent = friendlyError(err); }
    }).finally(function () {
      if (request === state.catalogRequest && moreButton) moreButton.disabled = false;
    });
  }

  function coverUrl(path) {
    if (!path) return '';
    if (/^https:\/\//i.test(path)) return path;
    return state.cfg.url + '/storage/v1/object/public/' + BUCKET + '/' + String(path).replace(/^\/+/, '');
  }

  function renderCatalog() {
    var list = $('catalog-list');
    var stateEl = $('catalog-state');
    var more = $('catalog-more');
    if (!list) return;
    if (stateEl) stateEl.hidden = true;
    if (!state.list.length) {
      list.innerHTML = state.query.trim()
        ? '<div class="empty-state"><div class="empty-icon">⌕</div><div class="empty-title">Lagu tidak ditemukan</div><div>Coba kata kunci judul atau artis yang lain.</div></div>'
        : '<div class="empty-state"><div class="empty-icon">♫</div><div class="empty-title">Belum ada lagu di katalog</div><div>Tekan “+ Tambah lagu” untuk mengunggah record pertama ✦</div></div>';
      if (more) more.hidden = true;
      return;
    }
    list.innerHTML = state.list.map(function (s, i) {
      var cover = coverUrl(s.cover_path);
      var title = s.title || 'Tanpa judul';
      var publicSong = s.visibility === 'public';
      return '<div class="catalog-row" data-catalog-row="' + i + '">' +
        '<div class="catalog-cover" aria-hidden="true"><span>♫</span>' + (cover ? '<img src="' + esc(cover) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '</div>' +
        '<div class="catalog-info">' +
          '<p class="catalog-title" title="' + esc(title) + '">' + esc(title) + '</p>' +
          '<p class="catalog-sub">' + esc(s.artist || 'Tanpa artis') +
            (s.album ? ' · ' + esc(s.album) : '') +
            (s.duration_seconds ? ' · ' + fmtDur(s.duration_seconds) : '') + '</p>' +
          '<span class="catalog-status ' + (publicSong ? 'is-public' : 'is-private') + '">' + (publicSong ? 'Publik' : 'Privat') + '</span>' +
        '</div>' +
        '<div class="catalog-actions">' +
          '<button type="button" class="song-btn catalog-edit" data-catalog-edit="' + i + '" aria-label="Edit ' + esc(title) + '">Edit</button>' +
          '<button type="button" class="song-btn catalog-delete" data-catalog-delete="' + i + '" aria-label="Hapus ' + esc(title) + '">Hapus</button>' +
        '</div>' +
      '</div>';
    }).join('');
    if (more) more.hidden = !state.hasMore;
  }

  function fmtDur(sec) {
    var s = Math.round(Number(sec) || 0);
    if (!s) return '';
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  /* -------------------------------------------------------------- modal UI */
  function swatches(container, values, key) {
    if (!container) return;
    container.innerHTML = values.map(function (c) {
      return '<button type="button" class="rec-swatch" data-color="' + esc(c) + '" aria-pressed="' + (state.colors[key] === c) + '" style="background:' + esc(c) + '" aria-label="Warna ' + esc(c) + '"></button>';
    }).join('') + (key === 'vinyl'
      ? '<button type="button" class="rec-swatch rec-swatch-custom" data-color-custom="1" aria-label="Warna vinyl kustom">✎</button>'
      : '');
  }

  /* The vinyl hex chip doubles as a hint (reference modal shows the value). */
  function syncVinylHex() {
    var el = $('record-vinyl-hex');
    if (el) el.textContent = String(state.colors.vinyl || '').toLowerCase();
  }

  function openModal(record) {
    state.editing = record || null;
    state.files = { audio: null, cover: null };
    state.colors = {
      label: (record && record.label_color) || LABEL_COLORS[1],
      vinyl: (record && record.vinyl_color) || VINYL_COLORS[0]
    };
    var modal = $('record-modal');
    if (!modal) return;
    $('record-modal-title').textContent = record ? 'Edit record' : 'Add a new record';
    $('record-modal-sub').textContent = record
      ? 'Perubahan judul, artis, cover, atau MP3 disimpan ke katalog yang sama dengan Discover & Search.'
      : 'Drop your own 78 — it gets its own label :>';
    $('record-id').value = record ? record.id : '';
    $('record-title').value = record ? (record.title || '') : '';
    $('record-artist').value = record ? (record.artist || '') : '';
    $('record-album').value = record ? (record.album || '') : '';
    $('record-publish').checked = record ? record.visibility === 'public' : true;
    $('record-audio-file').value = '';
    $('record-cover-file').value = '';
    $('record-audio-name').textContent = record ? 'Audio saat ini dipertahankan' : 'No file chosen';
    $('record-cover-name').textContent = record ? 'Cover saat ini dipertahankan' : 'No file chosen';
    $('record-audio-required').hidden = !!record;
    $('record-youtube-url').value = '';
    $('record-youtube-preview').innerHTML = '';
    $('record-error').hidden = true;
    $('record-error').textContent = '';
    swatches($('record-label-swatches'), LABEL_COLORS, 'label');
    swatches($('record-vinyl-swatches'), VINYL_COLORS, 'vinyl');
    syncVinylHex();
    renderCoverPreview(record ? coverUrl(record.cover_path) : '');
    setProgress(0, '');
    setSavedState(record ? ['done', 'done', 'done'] : ['idle', 'idle', 'idle']);
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    setTimeout(function () { var t = $('record-title'); if (t) t.focus(); }, 40);
  }

  function closeModal() {
    var modal = $('record-modal');
    if (!modal || state.uploading) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    state.editing = null;
  }

  function renderCoverPreview(url) {
    var box = $('record-cover-preview');
    if (!box) return;
    box.hidden = !url;
    box.innerHTML = url
      ? '<img src="' + esc(url) + '" alt="Pratinjau cover" onerror="this.parentNode.innerHTML=\'<div class=\\\'rec-cover-placeholder\\\'>♫</div>\'">'
      : '<div class="rec-cover-placeholder">♫</div>';
  }

  function setProgress(pct, label) {
    var bar = $('record-progress-fill');
    var txt = $('record-progress-label');
    var wrap = $('record-progress');
    if (wrap) wrap.hidden = !label && !pct;
    if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
    if (txt) txt.textContent = label || '';
  }

  /* Four visible states: uploading / processing / published / failed. */
  function setSavedState(statuses) {
    var rows = $('record-state-rows');
    if (!rows) return;
    var steps = ['Upload audio', 'Upload cover', 'Simpan ke katalog'];
    rows.innerHTML = steps.map(function (label, i) {
      var s = statuses[i] || 'idle';
      var text = s === 'done' ? 'selesai' : s === 'active' ? 'berjalan…' : s === 'failed' ? 'gagal' : 'menunggu';
      return '<li class="rec-state-row is-' + s + '"><span class="rec-state-dot"></span><span>' + esc(label) + ' — ' + text + '</span></li>';
    }).join('');
  }

  /* ----------------------------------------------------- file validation */
  function readAudioMeta(file) {
    return new Promise(function (resolve) {
      try {
        var url = URL.createObjectURL(file);
        var probe = document.createElement('audio');
        var done = false;
        var finish = function (seconds) {
          if (done) return;
          done = true;
          URL.revokeObjectURL(url);
          resolve(isFinite(seconds) && seconds > 0 ? Math.round(seconds * 10) / 10 : null);
        };
        probe.preload = 'metadata';
        probe.onloadedmetadata = function () { finish(probe.duration); };
        probe.onerror = function () { finish(null); };
        probe.src = url;
        setTimeout(function () { finish(probe.duration); }, 4000);
      } catch (e) { resolve(null); }
    });
  }

  function isMp3(file) {
    var okType = !file.type || /audio\/(mpeg|mp3)/i.test(file.type);
    return okType && /\.mp3$/i.test(file.name);
  }

  function isImage(file) {
    var okType = /^image\/(jpeg|jpg|png)$/i.test(file.type || '');
    return okType && /\.(jpe?g|png)$/i.test(file.name);
  }

  function extOf(name) {
    var m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
    return (m ? m[1] : '').toLowerCase().replace('jpeg', 'jpg');
  }

  /* --------------------------------------------------------- storage upload */
  function uploadObject(path, file, contentType, onProgress) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', state.cfg.url + '/storage/v1/object/' + BUCKET + '/' + path, true);
      xhr.setRequestHeader('apikey', state.cfg.key);
      xhr.setRequestHeader('Authorization', 'Bearer ' + state.session.access_token);
      xhr.setRequestHeader('Content-Type', contentType);
      xhr.setRequestHeader('x-upsert', 'false');
      xhr.upload.onprogress = function (ev) {
        if (ev.lengthComputable && onProgress) onProgress(Math.round((ev.loaded / ev.total) * 100));
      };
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300) return resolve(path);
        var msg = 'Upload gagal (HTTP ' + xhr.status + ')';
        try {
          var data = JSON.parse(xhr.responseText);
          msg = data.message || data.error || msg;
        } catch (e) {}
        var err = new Error(msg);
        err.status = xhr.status;
        reject(err);
      };
      xhr.onerror = function () { reject(new Error('Koneksi upload terputus.')); };
      xhr.send(file);
    });
  }

  function deleteObject(path) {
    if (!path) return Promise.resolve();
    return fetch(state.cfg.url + '/storage/v1/object/' + BUCKET + '/' + path, {
      method: 'DELETE',
      headers: headers()
    }).catch(function () {});
  }

  /* ------------------------------------------------------------ submission */
  function submitRecord() {
    if (state.uploading) return;
    var errEl = $('record-error');
    var showErr = function (msg) {
      if (!errEl) return;
      errEl.hidden = false;
      errEl.textContent = msg;
      errEl.scrollIntoView({ block: 'nearest' });
    };
    errEl.hidden = true;

    var title = ($('record-title').value || '').trim();
    var artist = ($('record-artist').value || '').trim();
    var album = ($('record-album').value || '').trim();
    var publish = !!($('record-publish') && $('record-publish').checked);
    var audio = state.files.audio;
    var cover = state.files.cover;

    if (!title) { showErr('Song Title wajib diisi.'); return; }
    if (!artist) { showErr('Artist wajib diisi.'); return; }
    if (!state.editing && !audio) { showErr('File MP3 wajib dipilih untuk lagu baru.'); return; }
    if (!state.editing && !cover) { showErr('Cover image wajib dipilih untuk lagu baru.'); return; }

    state.uploading = true;
    var saveBtn = $('record-save');
    var cancelBtn = $('record-cancel');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Menyimpan…'; }
    if (cancelBtn) cancelBtn.disabled = true;

    var songId = state.editing ? state.editing.id : uuidHint();
    var uploaded = { audio: '', cover: '' };          // objects created by THIS attempt
    var oldPaths = state.editing ? { audio: state.editing.audio_path, cover: state.editing.cover_path } : {};
    var statuses = ['active', 'idle', 'idle'];
    setSavedState(statuses);

    var audioPath = state.editing ? state.editing.audio_path : '';
    var coverPath = state.editing ? state.editing.cover_path : '';
    var duration = state.editing ? state.editing.duration_seconds : null;

    /* Audio first: read the real duration from the chosen file, then upload.
       Nothing is started here that is not awaited below, so a rejected upload
       is always handled by the single .catch() of this chain. */
    var audioStep = audio
      ? readAudioMeta(audio).then(function (seconds) {
          duration = seconds;
          audioPath = 'admin/' + songId + '.' + (extOf(audio.name) || 'mp3');
          /* Recorded before the request: a partially-written object must be
             removed even when this upload is the one that fails. */
          uploaded.audio = audioPath;
          return uploadObject(audioPath, audio, 'audio/mpeg', function (pct) {
            setProgress(pct * 0.6, 'Mengunggah audio… ' + pct + '%');
          });
        })
      : Promise.resolve();

    /* Cover upload, built lazily so it only starts once audio succeeded. */
    function uploadCover() {
      if (!cover) return Promise.resolve();
      /* A replacement cover gets a new object name: overwriting the current one
         would invalidate the cover of the record that is still published. The
         old object is deleted only after the new path is committed. */
      var nextExt = extOf(cover.name) || 'jpg';
      var base = state.editing ? 'admin/' + songId + '-cover-' + Date.now() : 'admin/' + songId + '-cover';
      coverPath = base + '.' + nextExt;
      uploaded.cover = coverPath;
      return uploadObject(coverPath, cover, cover.type === 'image/png' ? 'image/png' : 'image/jpeg', function (pct) {
        setProgress(60 + pct * 0.3, 'Mengunggah cover… ' + pct + '%');
      });
    }

    /* The two uploads run one after the other; an upload rejection or a failed
       catalog write both land in .catch() below, so a failed attempt always
       cleans up after itself and never leaves an unhandled rejection. */
    audioStep.then(function () {
      statuses[0] = 'done';
      statuses[1] = 'active';
      setSavedState(statuses);
      setProgress(60, 'Memproses cover…');
      return uploadCover();
    }).then(function () {
      statuses[1] = 'done';
      statuses[2] = 'active';
      setSavedState(statuses);
      setProgress(92, 'Menyimpan ke katalog…');
      var payload = {
        p_id: songId || null,
        p_title: title,
        p_artist: artist,
        p_audio_path: audioPath,
        p_cover_path: coverPath || null,
        p_duration_seconds: duration || null,
        p_album: album || null,
        p_publish: publish
      };
      // A brand-new row must let the database generate its id.
      if (!state.editing) payload.p_id = null;
      return api('/rest/v1/rpc/chiroot_catalog_upsert', { method: 'POST', body: payload });
    }).then(function (row) {
      statuses[2] = 'done';
      setSavedState(statuses);
      setProgress(100, publish ? 'Published ✓' : 'Tersimpan sebagai privat ✓');
      var saved = Array.isArray(row) ? row[0] : row;
      toast(publish ? 'Lagu dipublikasikan ke Discover & Search ✓' : 'Lagu tersimpan ✓', 'ok');
      cleanupReplacedObjects(oldPaths, saved || {});
      state.uploading = false;
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Press Record'; }
      if (cancelBtn) cancelBtn.disabled = false;
      closeModalForce();
      loadCatalog(true);
      notifyCatalogChanged(saved);
    }).catch(function (err) {
      statuses[statuses.indexOf('active')] = 'failed';
      setSavedState(statuses);
      setProgress(0, 'Gagal');
      // A failed attempt must not leave published-looking objects behind.
      deleteObject(uploaded.audio);
      deleteObject(uploaded.cover);
      showErr(friendlyError(err));
      state.uploading = false;
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Press Record'; }
      if (cancelBtn) cancelBtn.disabled = false;
    });
  }

  function closeModalForce() {
    var modal = $('record-modal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    state.editing = null;
  }

  /* Only remove the *replaced* object, and only when it is no longer used by
     the row we just saved. Other files (older revisions, playlist covers) are
     never touched. */
  function cleanupReplacedObjects(oldPaths, saved) {
    if (!oldPaths.audio && !oldPaths.cover) return;
    if (oldPaths.audio && saved.audio_path && oldPaths.audio !== saved.audio_path) deleteObject(oldPaths.audio);
    if (oldPaths.cover && saved.cover_path && oldPaths.cover !== saved.cover_path) deleteObject(oldPaths.cover);
  }

  function deleteRecord(record) {
    if (!record) return;
    var ok = window.confirm('Hapus "' + record.title + '" dari katalog Chiroot?\n\nLagu akan hilang dari Discover, Search, dan semua playlist yang memuatnya. Tindakan ini tidak bisa dibatalkan.');
    if (!ok) return;
    /* Prefer is set so PostgREST reports how many rows were removed; a
       rejected delete (non-admin) therefore fails loudly instead of looking
       like a success. */
    api('/rest/v1/songs?id=eq.' + encodeURIComponent(record.id), { method: 'DELETE', prefer: 'return=representation' })
      .then(function () {
        toast('Lagu dihapus dari katalog', 'ok');
        deleteObject(record.audio_path);
        deleteObject(record.cover_path);
        loadCatalog(true);
        notifyCatalogChanged(null);
      })
      .catch(function (err) { toast(friendlyError(err), 'err'); });
  }

  function notifyCatalogChanged(row) {
    try { window.dispatchEvent(new CustomEvent('chiroot:catalog-changed', { detail: row || null })); } catch (e) {}
  }

  /* ------------------------------------------------------ YouTube autofill */
  function extractVideoId(url) {
    var s = String(url || '').trim();
    var m = s.match(/[?&]v=([A-Za-z0-9_-]{11})/) || s.match(/youtu\.be\/([A-Za-z0-9_-]{11})/) ||
      s.match(/youtube\.com\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})/) ||
      s.match(/music\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
    return /^[A-Za-z0-9_-]{11}$/.test(s) ? s : '';
  }

  function splitTitleArtist(rawTitle, channel) {
    var title = String(rawTitle || '').trim();
    var chan = String(channel || '').replace(/\s*-\s*Topic$/i, '').trim();
    var junk = /\s*[\(\[]\s*(official\s*(music\s*)?video|official\s*audio|lyrics?|lyric\s*video|visuali[sz]er|audio|mv|m\/v|hd|hq|4k|music\s*video)[\s\)\]]*/gi;
    var dash = title.match(/^(.+?)\s*[-–—]\s*(.+)$/);
    if (dash) {
      var left = dash[1].trim(), right = dash[2].trim();
      var l = left.toLowerCase().replace(/[^a-z0-9]/g, '');
      var c = chan.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (l && c && (l.indexOf(c.slice(0, 5)) >= 0 || c.indexOf(l.slice(0, 5)) >= 0)) {
        return { title: right.replace(junk, '').trim(), artist: left };
      }
      return { title: right.replace(junk, '').trim(), artist: left.replace(junk, '').trim() };
    }
    return { title: title.replace(junk, '').trim() || title, artist: chan };
  }

  function fetchYouTube() {
    var url = ($('record-youtube-url').value || '').trim();
    var videoId = extractVideoId(url);
    var btn = $('record-youtube-fetch');
    var preview = $('record-youtube-preview');
    if (!videoId) { toast('Link YouTube tidak valid.', 'err'); return; }
    if (btn) { btn.disabled = true; btn.textContent = 'Mengambil…'; }
    if (preview) preview.innerHTML = '<p class="rec-hint">Mengambil metadata dari YouTube…</p>';

    fetch(state.cfg.url + YOUTUBE_FN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: state.cfg.key },
      body: JSON.stringify({ videoId: videoId })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error((data && (data.error && data.error.message || data.error)) || ('HTTP ' + res.status));
        return data;
      });
    }).then(function (data) {
      var snippet = data.items && data.items[0] && data.items[0].snippet;
      if (!snippet) throw new Error('Video tidak ditemukan.');
      var parsed = splitTitleArtist(snippet.title, snippet.channelTitle);
      $('record-title').value = parsed.title.slice(0, 200);
      $('record-artist').value = parsed.artist.slice(0, 200);
      var thumb = 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg';
      if (preview) {
        preview.innerHTML = '<div class="rec-cover-preview"><img src="' + esc(thumb) + '" alt="Thumbnail YouTube" onerror="this.remove()">' +
          '<p class="rec-hint">Judul &amp; artis terisi otomatis. MP3 dan cover tetap harus diunggah sendiri — link YouTube bukan file audio.</p></div>';
      }
      toast('Metadata YouTube terisi — periksa sebelum upload ✓', 'ok');
    }).catch(function (err) {
      if (preview) preview.innerHTML = '<p class="rec-hint">Auto-fill gagal: ' + esc(err.message || err) + '. Isi judul &amp; artis manual.</p>';
    }).then(function () {
      if (btn) { btn.disabled = false; btn.textContent = 'Ambil Data'; }
    });
  }

  /* ---------------------------------------------------------- event wiring */
  function bind() {
    var overlay = $('record-modal');
    if (overlay) {
      overlay.addEventListener('click', function (e) { if (e.target === overlay) closeModal(); });
    }
    var cancel = $('record-cancel');
    if (cancel) cancel.addEventListener('click', closeModal);
    var save = $('record-save');
    if (save) save.addEventListener('click', submitRecord);
    var yt = $('record-youtube-fetch');
    if (yt) yt.addEventListener('click', fetchYouTube);

    var audioInput = $('record-audio-file');
    if (audioInput) audioInput.addEventListener('change', function () {
      var f = audioInput.files && audioInput.files[0];
      if (!f) return;
      if (!isMp3(f)) { audioInput.value = ''; state.files.audio = null; toast('File harus MP3 asli (.mp3).', 'err'); return; }
      if (f.size > AUDIO_MAX_BYTES) { audioInput.value = ''; state.files.audio = null; toast('MP3 maksimal 25 MB.', 'err'); return; }
      state.files.audio = f;
      $('record-audio-name').textContent = f.name + ' · ' + fmtBytes(f.size);
    });

    var coverInput = $('record-cover-file');
    if (coverInput) coverInput.addEventListener('change', function () {
      var f = coverInput.files && coverInput.files[0];
      if (!f) return;
      if (!isImage(f)) { coverInput.value = ''; state.files.cover = null; toast('Cover harus JPG atau PNG.', 'err'); return; }
      if (f.size > COVER_MAX_BYTES) { coverInput.value = ''; state.files.cover = null; toast('Cover maksimal 8 MB.', 'err'); return; }
      state.files.cover = f;
      $('record-cover-name').textContent = f.name + ' · ' + fmtBytes(f.size);
      try { renderCoverPreview(URL.createObjectURL(f)); } catch (e) {}
    });

    document.addEventListener('click', function (e) {
      var sw = e.target.closest('[data-color]');
      if (sw && sw.closest('#record-modal')) {
        var key = sw.closest('#record-label-swatches') ? 'label' : 'vinyl';
        state.colors[key] = sw.dataset.color;
        swatches($(key === 'label' ? 'record-label-swatches' : 'record-vinyl-swatches'),
          key === 'label' ? LABEL_COLORS : VINYL_COLORS, key);
        if (key === 'vinyl') syncVinylHex();
        return;
      }
      var custom = e.target.closest('[data-color-custom]');
      if (custom && custom.closest('#record-modal')) {
        var pick = window.prompt('Warna vinyl (hex, contoh #1e1e26):', state.colors.vinyl);
        if (pick && /^#?[0-9a-f]{6}$/i.test(pick.trim())) {
          state.colors.vinyl = '#' + pick.trim().replace('#', '').toLowerCase();
          swatches($('record-vinyl-swatches'), VINYL_COLORS, 'vinyl');
          syncVinylHex();
        }
        return;
      }
      var edit = e.target.closest('[data-catalog-edit]');
      if (edit) { openModal(state.list[Number(edit.dataset.catalogEdit)]); return; }
      var del = e.target.closest('[data-catalog-delete]');
      if (del) { deleteRecord(state.list[Number(del.dataset.catalogDelete)]); return; }
      if (e.target.closest('[data-record-open]')) { openModal(null); }
    });

    var search = $('catalog-search');
    if (search) {
      var timer = null;
      search.addEventListener('input', function () {
        clearTimeout(timer);
        timer = setTimeout(function () { state.query = search.value; loadCatalog(true); }, 320);
      });
    }
    var more = $('catalog-more');
    if (more) more.addEventListener('click', function () { loadCatalog(false); });
    var add = $('catalog-add');
    if (add) add.addEventListener('click', function () { openModal(null); });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var m = $('record-modal');
      if (m && m.classList.contains('open')) closeModal();
    });
  }

  /* ----------------------------------------------------------- public API */
  function sessionIsAdmin() {
    if (!state.session) return Promise.resolve(false);
    return api('/rest/v1/rpc/chiroot_is_admin', { method: 'POST', body: {} })
      .then(function (res) { return res === true; })
      .catch(function () { return false; });
  }

  function show(view, session, cfg) {
    state.session = session || null;
    state.cfg = cfg || null;
    if (!state.cfg || !state.session) {
      /* Signed in, but this session has not proven 2FA yet: say that plainly
         instead of claiming there is no session at all. */
      var needs2fa = !!window.__chirootRequest2fa && !(window.__chirootAdminToken && window.__chirootAdminToken());
      setGate(needs2fa
        ? 'Sesi ini belum diverifikasi 2FA. Admin Studio butuh kode dari aplikasi authenticator kamu.'
        : 'Sesi Admin Studio tidak ditemukan. Login lewat halaman Admin Studio, lalu kembali ke sini.',
        { retry: needs2fa });
      return Promise.resolve(false);
    }
    return sessionIsAdmin().then(function (ok) {
      state.isAdmin = ok;
      if (!ok) {
        setGate('Akun ini bukan admin terverifikasi (2FA). Login lewat Admin Studio dengan akun yang terdaftar di chiroot_admins.', { retry: true });
        return false;
      }
      var gate = $('studio-gate');
      if (gate) gate.hidden = true;
      var body = $('studio-body');
      if (body) body.hidden = false;
      loadCatalog(true);
      return true;
    });
  }

  function setGate(message, options) {
    var opts = options || {};
    var gate = $('studio-gate');
    var body = $('studio-body');
    if (body) body.hidden = true;
    if (!gate) return;
    gate.hidden = false;
    /* A 2FA refusal is recoverable in place: offer the verification prompt
       instead of sending the administrator off to sign in again. */
    var action = opts.retry
      ? '<button type="button" class="song-btn primary" data-studio-2fa>Verifikasi 2FA →</button> <a class="song-btn" href="panel-gramo-7xk4q.html">Panel Admin lengkap</a>'
      : '<a class="song-btn primary" href="panel-gramo-7xk4q.html">Buka Admin Studio →</a>';
    gate.innerHTML = '<div class="studio-gate-card"><div class="studio-gate-icon">🔒</div>' +
      '<h2>Admin Studio diperlukan</h2><p>' + esc(message) + '</p>' + action + '</div>';
    var retry = gate.querySelector('[data-studio-2fa]');
    if (retry) {
      retry.addEventListener('click', function () {
        if (typeof window.__chirootOpenStudioRoute !== 'function') {
          setGate('Verifikasi belum siap. Muat ulang halaman dan coba lagi.', { retry: true });
          return;
        }
        retry.disabled = true;
        retry.textContent = 'Memeriksa…';
        Promise.resolve(window.__chirootOpenStudioRoute()).catch(function (error) {
          setGate((error && error.message) || 'Verifikasi gagal. Coba lagi.', { retry: true });
        });
      });
    }
  }

  function hide() {
    var modal = $('record-modal');
    if (modal && modal.classList.contains('open')) closeModalForce();
  }

  bind();

  /* Re-run the gate after a successful 2FA step-up, with the elevated token. */
  window.__chirootReloadStudio = function () {
    if (!state.cfg) return Promise.resolve(false);
    /* Pick the elevated token up before re-checking the role, otherwise the
       retry would present the same AAL1 token that was just refused. */
    var session = state.session;
    if (typeof window.__chirootAdminSession === 'function') {
      try { session = window.__chirootAdminSession() || session; } catch (e) {}
    }
    return show(document.getElementById('view-studio'), session, state.cfg);
  };

  window.ChirootStudio = {
    show: show,
    showGateError: function (message) { setGate(message, { retry: true }); },
    hide: hide,
    refresh: function () { return loadCatalog(true); },
    openNew: function () { openModal(null); },
    isAdmin: function () { return state.isAdmin; }
  };
})();
