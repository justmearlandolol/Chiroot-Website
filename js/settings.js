/* Chiroot Settings — halaman tunggal (dipisah dari modal Main.html).
   Konten asli dipertahankan: Backup & Restore ZIP, Danger Zone (reset crate),
   dan Credits. Halaman ini hanya untuk sesi login (Chiroot tanpa mode guest);
   pengunjung tanpa sesi diarahkan ke welcome.html.
   Logika crate/ZIP diporting 1:1 dari Main.html (REST + Storage Supabase,
   format backup 'crate-backup' v1 sama persis). */
(function () {
  'use strict';

  var SUPABASE_URL = (window.CHIROOT_CONFIG && window.CHIROOT_CONFIG.SUPABASE_URL) ||
    'https://astuagdezahmuuwjoghf.supabase.co';
  var SUPABASE_PUBLISHABLE_KEY =
    ((window.CHIROOT_CONFIG && (
      window.CHIROOT_CONFIG.SUPABASE_PUBLISHABLE_KEY ||
      window.CHIROOT_CONFIG.SUPABASE_ANON_KEY)) ||
      'sb_publishable_NXhR-MquEMwYDrCBPAOgAQ_MZ4BXQlT');

  var AUTH_KEY = 'chiroot_auth_v1';
  var WELCOME_URL = 'welcome.html';
  var CRATE_BUCKET = 'chiroot-crate';
  var CRATE_ZIP_META = 'chiroot-backup.json';
  var CA_FETCH_TIMEOUT_MS = 15000;

  var session = null;
  var zipBusy = false;

  function $(id) { return document.getElementById(id); }
  function base() { return String(SUPABASE_URL).trim().replace(/\/+$/, ''); }
  function apiKey() { return String(SUPABASE_PUBLISHABLE_KEY).trim(); }

  /* ---------- sesi ---------- */
  function readSession() {
    try {
      var raw = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return null;
      if (typeof raw.access_token !== 'string' || !raw.access_token) return null;
      if (!raw.user || typeof raw.user.id !== 'string') return null;
      if (typeof raw.expires_at !== 'number' || raw.expires_at <= Date.now()) return null;
      return raw;
    } catch (e) { return null; }
  }

  function kickToLogin(reason) {
    try { localStorage.removeItem(AUTH_KEY); } catch (e) {}
    window.location.replace(WELCOME_URL + '?error=' + encodeURIComponent('sesi_berakhir') +
      '&error_description=' + encodeURIComponent(reason));
  }

  /* ---------- jaringan ---------- */
  function caErrorFrom(data, fallback) {
    if (data && typeof data === 'object') {
      var msg = data.error_description || data.msg || data.message || data.error;
      if (typeof msg === 'string' && msg.trim()) return msg.replace(/\+/g, ' ').trim();
    }
    if (typeof data === 'string' && data.trim()) return data.trim();
    return fallback;
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    options = options || {};
    if (timeoutMs === undefined) timeoutMs = CA_FETCH_TIMEOUT_MS;
    var body = options.body;
    var isMediaUpload = !!body && typeof Blob === 'function' && body instanceof Blob;
    if (!timeoutMs || isMediaUpload || typeof AbortController !== 'function') return fetch(url, options);
    var ctrl = new AbortController();
    var timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, timeoutMs);
    var p = fetch(url, Object.assign({}, options, { signal: ctrl.signal }));
    p.then(function () { clearTimeout(timer); }, function () { clearTimeout(timer); });
    return p;
  }

  async function caFetch(url, options, retried) {
    options = options || {};
    var headers = Object.assign({}, options.headers || {});
    headers['apikey'] = apiKey();
    headers['Authorization'] = 'Bearer ' + session.access_token;
    var res;
    try {
      res = await fetchWithTimeout(url, Object.assign({}, options, { headers: headers }));
    } catch (netErr) {
      throw new Error('Tidak bisa terhubung ke server. Periksa koneksi internetmu.');
    }
    if (res.status === 401 && !retried) {
      // Sesi tidak berlaku lagi di halaman ini — kembali ke halaman login.
      kickToLogin('Sesi login sudah tidak valid. Silakan login lagi.');
      throw new Error('Sesi tidak valid.');
    }
    return res;
  }

  async function caApiCall(path, method, body) {
    var headers = {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Prefer'] = 'return=representation';
    }
    var res = await caFetch(base() + path, {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    var text = await res.text();
    var data = null;
    if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
    if (!res.ok) {
      var detail = caErrorFrom(data, 'HTTP ' + res.status);
      if (Array.isArray(data) && data.length && data[0] && typeof data[0].message === 'string') detail = data[0].message;
      throw new Error(detail);
    }
    return data;
  }

  /* ---------- util crate (port dari Main.html) ---------- */
  function caCleanText(value, maxLen) {
    return String(value == null ? '' : value).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }

  function caCleanColor(value, fallback) {
    var c = String(value == null ? '' : value).trim().toLowerCase();
    if (/^#([0-9a-f]{3})$/.test(c)) c = '#' + c[1] + c[1] + c[2] + c[2] + c[3] + c[3];
    return /^#([0-9a-f]{6})$/.test(c) ? c : fallback;
  }

  function caBustUrl(url) {
    if (typeof url !== 'string' || !url) return url;
    if (!/^https?:\/\//i.test(url)) return url;
    var cleaned = url.replace(/([?&])v=[a-z0-9_-]+(&?)/gi, function (_, p1, p2) {
      if (p1 === '?' && p2 === '&') return '?';
      if (p1 === '&' && p2 === '&') return '&';
      return '';
    }).replace(/[?&]$/, '');
    return cleaned + (cleaned.indexOf('?') >= 0 ? '&' : '?') + 'v=' + Date.now().toString(36);
  }

  function caCratePublicUrl(path) {
    return base() + '/storage/v1/object/public/' + CRATE_BUCKET + '/' + path;
  }

  function caMapCrateRow(row) {
    if (!row || typeof row !== 'object') return null;
    var title = caCleanText(row.title, 80);
    if (!title) return null;
    var artist = caCleanText(row.artist, 80) || 'Unknown Artist';
    var src = '';
    if (typeof row.audio_url === 'string' && row.audio_url.length <= 2048 && /^https:\/\/[^\s"'<>]+$/i.test(row.audio_url)) {
      src = row.audio_url;
    } else if (typeof row.audio_path === 'string' && row.audio_path.length <= 512 && /^[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+$/.test(row.audio_path)) {
      src = caCratePublicUrl(row.audio_path);
    }
    if (!src) return null;
    var cover = null;
    if (typeof row.cover_path === 'string' && row.cover_path.length <= 512 && /^[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+$/.test(row.cover_path)) {
      cover = caCratePublicUrl(row.cover_path);
    }
    return {
      id: String(row.id || ('r_' + Date.now())),
      title: title,
      artist: artist,
      src: src,
      cover: cover,
      labelColor: caCleanColor(row.label_color, '#d84a3a'),
      vinylColor: caCleanColor(row.vinyl_color, '#1e1e24'),
      isDemo: false,
      _audioPath: (typeof row.audio_path === 'string' && row.audio_path) ? row.audio_path : null,
      _coverPath: (typeof row.cover_path === 'string' && row.cover_path) ? row.cover_path : null,
      _audioUrl: (typeof row.audio_url === 'string' && row.audio_url) ? row.audio_url : null
    };
  }

  async function caFetchCrate() {
    var uid = session.user.id;
    var rows = await caApiCall('/rest/v1/crate_tracks?select=*&user_id=eq.' + encodeURIComponent(uid) + '&order=position.asc', 'GET');
    if (!Array.isArray(rows)) return [];
    return rows.map(caMapCrateRow).filter(Boolean).map(function (t) {
      if (t.src && t._audioPath) t.src = caBustUrl(t.src);
      if (t.cover && t._coverPath) t.cover = caBustUrl(t.cover);
      return t;
    });
  }

  /* Path storage yang masih dipakai baris songs tidak boleh dihapus. */
  async function caSongsReferencedObjectPaths(paths) {
    var list = (paths || []).filter(Boolean);
    var found = [];
    if (!list.length) return found;
    var filters = [];
    list.forEach(function (p) { filters.push('audio_path.eq.' + encodeURIComponent(p), 'cover_path.eq.' + encodeURIComponent(p)); });
    var rows = await caApiCall('/rest/v1/songs?select=id,audio_path,cover_path&or=(' + filters.join(',') + ')', 'GET');
    var seen = {};
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      if (r.audio_path) seen[r.audio_path] = true;
      if (r.cover_path) seen[r.cover_path] = true;
    });
    list.forEach(function (p) { if (seen[p]) found.push(p); });
    return found;
  }

  async function caStorageUpload(path, blob, contentType, upsert) {
    var url = base() + '/storage/v1/object/' + CRATE_BUCKET + '/' + path;
    var wantUpsert = upsert === true;
    var res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': contentType, 'apikey': apiKey(), 'Authorization': 'Bearer ' + session.access_token, 'x-upsert': wantUpsert ? 'true' : 'false' },
      body: blob
    });
    if (!res.ok) {
      var firstErr = await res.clone().json().catch(function () { return {}; });
      var errMsg = caErrorFrom(firstErr, '');
      var isConflictOrRls = res.status === 400 || res.status === 403 || res.status === 409 || /already exists|duplicate/i.test(errMsg);
      if (wantUpsert || isConflictOrRls) {
        res = await fetch(url, {
          method: 'PUT',
          headers: { 'Content-Type': contentType, 'apikey': apiKey(), 'Authorization': 'Bearer ' + session.access_token, 'x-upsert': 'true' },
          body: blob
        });
        if (!res.ok) {
          try { await caStorageDelete(path); } catch (e) {}
          res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': contentType, 'apikey': apiKey(), 'Authorization': 'Bearer ' + session.access_token, 'x-upsert': 'false' },
            body: blob
          });
        }
      }
    }
    if (!res.ok) {
      var data = await res.json().catch(function () { return {}; });
      throw new Error(caErrorFrom(data, 'Upload file gagal (HTTP ' + res.status + ')'));
    }
    return path;
  }

  async function caStorageDelete(path) {
    var res = await fetch(base() + '/storage/v1/object/' + CRATE_BUCKET + '/' + path, {
      method: 'DELETE',
      headers: { 'apikey': apiKey(), 'Authorization': 'Bearer ' + session.access_token }
    });
    return res.ok || res.status === 404 || res.status === 400 || res.status === 406;
  }

  /* Reset crate akun: hapus baris crate_tracks, lalu objek storage yang TIDAK
     lagi dipakai baris songs (cek referensi dulu; gagal cek = biarkan file). */
  async function caCrateReset() {
    var rows = await caFetchCrate();
    var allPaths = [];
    rows.forEach(function (t) { if (t._audioPath) allPaths.push(t._audioPath); if (t._coverPath) allPaths.push(t._coverPath); });
    var usedPaths = null;
    try { usedPaths = {}; (await caSongsReferencedObjectPaths(allPaths)).forEach(function (p) { usedPaths[p] = true; }); } catch (e) { usedPaths = null; }
    for (var i = 0; i < rows.length; i++) {
      var t = rows[i];
      try { await caApiCall('/rest/v1/crate_tracks?id=eq.' + encodeURIComponent(t.id), 'DELETE'); } catch (e) {}
      var referenced = !usedPaths || !!usedPaths[t._audioPath] || !!usedPaths[t._coverPath];
      if (referenced) continue; // aman: jangan hapus objek yang masih dipakai baris songs
      if (t._audioPath) { try { await caStorageDelete(t._audioPath); } catch (e) {} }
      if (t._coverPath) { try { await caStorageDelete(t._coverPath); } catch (e) {} }
    }
  }

  /* ---------- ZIP (port dari Main.html, store/deflate-raw identik) ---------- */
  var __crcTable = null;
  function cbCrcTable() {
    if (__crcTable) return __crcTable;
    var t = new Uint32Array(256);
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    __crcTable = t;
    return t;
  }
  function cbCrc32(u8) {
    var t = cbCrcTable();
    var c = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) c = t[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function cbTextBytes(str) { return new TextEncoder().encode(str); }
  function cbSafeId(id) {
    var s = String(id == null ? '' : id).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
    return s || ('track_' + Date.now().toString(36));
  }
  async function cbFetchBlob(url) {
    var res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.blob();
  }
  function cbZipStore(files) {
    var enc = new TextEncoder();
    var now = new Date();
    var dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((Math.floor(now.getSeconds() / 2)) & 31);
    var dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    var locals = [];
    var centrals = [];
    var offset = 0;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var nameB = enc.encode(f.name);
      var data = f.data;
      var crc = cbCrc32(data);
      var lh = new Uint8Array(30 + nameB.length);
      var ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0x0800, true);
      ldv.setUint16(10, dosTime, true);
      ldv.setUint16(12, dosDate, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, data.length, true);
      ldv.setUint32(22, data.length, true);
      ldv.setUint16(26, nameB.length, true);
      lh.set(nameB, 30);
      locals.push(lh, data);
      var ch = new Uint8Array(46 + nameB.length);
      var cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(12, dosTime, true);
      cdv.setUint16(14, dosDate, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, data.length, true);
      cdv.setUint32(24, data.length, true);
      cdv.setUint16(28, nameB.length, true);
      cdv.setUint32(42, offset, true);
      ch.set(nameB, 46);
      centrals.push(ch);
      offset += lh.length + data.length;
    }
    var cdSize = 0;
    for (var j = 0; j < centrals.length; j++) cdSize += centrals[j].length;
    var eocd = new Uint8Array(22);
    var edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, files.length, true);
    edv.setUint16(10, files.length, true);
    edv.setUint32(12, cdSize, true);
    edv.setUint32(16, offset, true);
    var out = new Uint8Array(offset + cdSize + 22);
    var p = 0;
    for (var a = 0; a < locals.length; a++) { out.set(locals[a], p); p += locals[a].length; }
    for (var b = 0; b < centrals.length; b++) { out.set(centrals[b], p); p += centrals[b].length; }
    out.set(eocd, p);
    return out;
  }
  async function cbZipRead(buffer) {
    var u8 = new Uint8Array(buffer);
    var dv = new DataView(buffer);
    var n = u8.length;
    var eocd = -1;
    var minPos = Math.max(0, n - 65558);
    for (var i = n - 22; i >= minPos; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('File bukan ZIP yang valid.');
    var count = dv.getUint16(eocd + 10, true);
    var ptr = dv.getUint32(eocd + 16, true);
    var out = {};
    var dec = new TextDecoder();
    for (var e = 0; e < count; e++) {
      if (ptr + 46 > n || dv.getUint32(ptr, true) !== 0x02014b50) break;
      var method = dv.getUint16(ptr + 10, true);
      var compSize = dv.getUint32(ptr + 20, true);
      var nameLen = dv.getUint16(ptr + 28, true);
      var extraLen = dv.getUint16(ptr + 30, true);
      var commentLen = dv.getUint16(ptr + 32, true);
      var localOff = dv.getUint32(ptr + 42, true);
      var name = dec.decode(u8.subarray(ptr + 46, ptr + 46 + nameLen));
      if (localOff + 30 > n) throw new Error('Struktur ZIP rusak.');
      var lNameLen = dv.getUint16(localOff + 26, true);
      var lExtraLen = dv.getUint16(localOff + 28, true);
      var dataStart = localOff + 30 + lNameLen + lExtraLen;
      var raw = u8.subarray(dataStart, dataStart + compSize);
      var data;
      if (method === 0) {
        data = raw;
      } else if (method === 8) {
        if (typeof DecompressionStream === 'undefined') throw new Error('Browser kamu tidak mendukung decompress ZIP. Pakai browser terbaru.');
        var stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        data = new Uint8Array(await new Response(stream).arrayBuffer());
      } else {
        throw new Error('Metode kompresi ZIP tidak didukung (method ' + method + ').');
      }
      out[name] = data;
      ptr += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  }

  /* ---------- UI kecil halaman ---------- */
  function cbStatus(msg, isErr) {
    var el = $('crate-zip-status');
    if (el) { el.textContent = msg || ''; el.style.color = isErr ? '#b42318' : '#5a7a4a'; }
  }

  function showToast(msg) {
    var t = document.createElement('div');
    t.style.cssText = 'position:fixed;bottom:22px;left:50%;transform:translateX(-50%) translateY(12px);background:#fff9e8;border:2.3px solid #1a1a1a;padding:10px 16px;border-radius:16px;font-family:Kalam,sans-serif;z-index:99;box-shadow:0 8px 20px rgba(40,24,8,.18);opacity:0;transition:all .28s cubic-bezier(.22,1,.36,1);max-width:min(90vw,420px);';
    t.textContent = msg;
    document.body.appendChild(t);
    requestAnimationFrame(function () { t.style.opacity = '1'; t.style.transform = 'translateX(-50%) translateY(0)'; });
    setTimeout(function () {
      t.style.opacity = '0';
      t.style.transform = 'translateX(-50%) translateY(12px)';
      setTimeout(function () { try { t.remove(); } catch (e) {} }, 320);
    }, 2100);
  }

  /* Konfirmasi hapus bergaya Chiroot (pengganti showDeleteConfirm modal app). */
  function confirmReset(onYes) {
    var overlay = document.getElementById('st-confirm');
    if (!overlay) return;
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    var yes = $('st-confirm-yes');
    var no = $('st-confirm-no');
    var closeFn = function () {
      overlay.classList.remove('open');
      overlay.setAttribute('aria-hidden', 'true');
      if (yes) yes.onclick = null;
      if (no) no.onclick = null;
    };
    if (yes) yes.onclick = function () { closeFn(); onYes(); };
    if (no) no.onclick = closeFn;
    overlay.onclick = function (e) { if (e.target === overlay) closeFn(); };
  }

  /* ---------- Export / Import ZIP (port, alur login-only) ---------- */
  async function cbExportCrateZip() {
    if (zipBusy) return;
    zipBusy = true;
    try {
      cbStatus('Memuat daftar lagu…');
      var crate = await caFetchCrate();
      if (!crate.length) { cbStatus('Crate masih kosong, tidak ada yang bisa di-backup.', true); return; }
      var files = [];
      var metaTracks = [];
      var failed = 0;
      for (var i = 0; i < crate.length; i++) {
        var t = crate[i];
        cbStatus('Menyiapkan backup ' + (i + 1) + '/' + crate.length + ' lagu…');
        var sid = cbSafeId(t.id);
        var meta = {
          id: String(t.id),
          title: t.title,
          artist: t.artist,
          labelColor: t.labelColor,
          vinylColor: t.vinylColor,
          position: i,
          audio_url: t._audioUrl || null,
          audio_file: null,
          cover_file: null
        };
        try {
          var b = await cbFetchBlob(t.src);
          meta.audio_file = 'audio/' + sid + '.mp3';
          files.push({ name: meta.audio_file, data: new Uint8Array(await b.arrayBuffer()) });
        } catch (e) { failed++; }
        if (t.cover) {
          try {
            var c = await cbFetchBlob(t.cover);
            meta.cover_file = 'covers/' + sid + '_cover.jpg';
            files.push({ name: meta.cover_file, data: new Uint8Array(await c.arrayBuffer()) });
          } catch (e) {}
        }
        metaTracks.push(meta);
      }
      var metaDoc = { app: 'chiroot', type: 'crate-backup', version: 1, exported_at: new Date().toISOString(), tracks: metaTracks };
      files.unshift({ name: CRATE_ZIP_META, data: cbTextBytes(JSON.stringify(metaDoc)) });
      cbStatus('Membungkus ZIP…');
      var blob = new Blob([cbZipStore(files)], { type: 'application/zip' });
      var d = new Date();
      var pad = function (x) { return String(x).padStart(2, '0'); };
      var fname = 'chiroot-backup-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.zip';
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      cbStatus('✓ Backup diunduh: ' + fname + ' (' + crate.length + ' lagu' + (failed ? ', ' + failed + ' gagal diambil' : '') + ')');
      showToast('Backup ZIP dibuat ✦');
    } catch (err) {
      cbStatus('Gagal export: ' + (err && err.message ? err.message : err), true);
    } finally {
      zipBusy = false;
    }
  }

  async function cbImportCrateZip(file) {
    if (zipBusy) return;
    if (!file) return;
    if (file.size > 300 * 1024 * 1024) { cbStatus('File ZIP terlalu besar (maks 300 MB).', true); return; }
    zipBusy = true;
    try {
      cbStatus('Membaca file ZIP…');
      var entries = await cbZipRead(await file.arrayBuffer());
      var metaKey = null;
      for (var k in entries) {
        var lk = k.toLowerCase();
        if (lk === CRATE_ZIP_META || lk.endsWith('/' + CRATE_ZIP_META)) { metaKey = k; break; }
      }
      if (!metaKey) throw new Error('chiroot-backup.json tidak ditemukan di ZIP. Pastikan ini file backup Chiroot.');
      var meta;
      try { meta = JSON.parse(new TextDecoder().decode(entries[metaKey])); } catch (e) { throw new Error('Metadata di dalam ZIP rusak.'); }
      if (!meta || meta.type !== 'crate-backup' || !Array.isArray(meta.tracks)) throw new Error('Format backup tidak dikenali.');
      var lower = {};
      for (var kk in entries) lower[kk.toLowerCase()] = kk;
      var grab = function (name) {
        if (!name) return null;
        var key = lower[String(name).toLowerCase()];
        return key ? entries[key] : null;
      };
      var existing = await caFetchCrate();
      var usedIds = new Set(existing.map(function (t) { return String(t.id); }));
      var pos = 0;
      for (var i2 = 0; i2 < existing.length; i2++) { var pnum = Number(existing[i2].position); if (isFinite(pnum) && pnum >= pos) pos = pnum + 1; }
      var uid = session.user.id;
      var ok = 0, skipped = 0;
      for (var i3 = 0; i3 < meta.tracks.length; i3++) {
        var m = meta.tracks[i3] || {};
        cbStatus('Mengimpor ' + (i3 + 1) + '/' + meta.tracks.length + ' lagu…');
        var title = caCleanText(m.title, 80);
        if (!title) { skipped++; continue; }
        var audioBytes = grab(m.audio_file);
        var audioUrl = (typeof m.audio_url === 'string' && /^https:\/\//.test(m.audio_url) && m.audio_url.length <= 2048) ? m.audio_url : null;
        if (!audioBytes && audioUrl) {
          try { audioBytes = new Uint8Array(await (await cbFetchBlob(audioUrl)).arrayBuffer()); } catch (e) {}
        }
        if (!audioBytes) { skipped++; continue; }
        try {
          var id = cbSafeId(m.id);
          if (usedIds.has(id)) id = 't_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
          usedIds.add(id);
          var coverBytes = grab(m.cover_file);
          var audioPath = uid + '/' + id + '.mp3';
          await caStorageUpload(audioPath, new Blob([audioBytes], { type: 'audio/mpeg' }), 'audio/mpeg', true);
          var coverPath = null;
          if (coverBytes) {
            coverPath = uid + '/' + id + '_cover.jpg';
            try {
              await caStorageUpload(coverPath, new Blob([coverBytes], { type: 'image/jpeg' }), 'image/jpeg', true);
            } catch (e) { coverPath = null; }
          }
          await caApiCall('/rest/v1/crate_tracks', 'POST', {
            id: id,
            user_id: uid,
            title: title,
            artist: caCleanText(m.artist, 80) || 'Unknown Artist',
            label_color: caCleanColor(m.labelColor, '#d84a3a'),
            vinyl_color: caCleanColor(m.vinylColor, '#1e1e24'),
            audio_path: audioPath,
            audio_url: null,
            cover_path: coverPath,
            position: pos++
          });
          ok++;
        } catch (e) { skipped++; }
      }
      cbStatus('✓ Selesai: ' + ok + ' lagu diimpor' + (skipped ? ', ' + skipped + ' dilewati' : '') + '.');
      showToast(ok ? 'Restore berhasil ✦ (' + ok + ' lagu)' : 'Tidak ada lagu yang bisa diimpor.');
    } catch (err) {
      cbStatus('Gagal import: ' + (err && err.message ? err.message : err), true);
    } finally {
      zipBusy = false;
    }
  }

  function setupCrateBackup() {
    var btnExport = $('btn-crate-export');
    var btnImport = $('btn-crate-import');
    var input = $('crate-zip-input');
    if (btnExport) btnExport.addEventListener('click', cbExportCrateZip);
    if (btnImport && input) btnImport.addEventListener('click', function () {
      if (!zipBusy) input.click();
    });
    if (input) input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      input.value = '';
      if (f) cbImportCrateZip(f);
    });
  }

  function setupReset() {
    var btnReset = $('btn-reset-settings');
    if (!btnReset) return;
    btnReset.addEventListener('click', function () {
      confirmReset(async function () {
        try {
          showToast('Menghapus crate…');
          await caCrateReset();
          showToast('Crate dikosongkan ✦');
        } catch (err) {
          console.error(err);
          showToast('Gagal reset crate: ' + (err && err.message ? err.message : err));
        }
      });
    });
  }

  /* ---------- boot halaman ---------- */
  function boot() {
    session = readSession();
    if (!session) {
      // Chiroot tanpa mode guest: wajib login dulu.
      window.location.replace(WELCOME_URL);
      return;
    }
    var email = (session.user && typeof session.user.email === 'string' && session.user.email) || session.user.id;
    var chip = $('st-account');
    if (chip) chip.textContent = email;

    setupCrateBackup();
    setupReset();
    var back = $('st-back');
    if (back) back.addEventListener('click', function () { window.location.assign('Main.html'); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  /* Hook pengujian: helper murni untuk test vm (tanpa efek samping). */
  window.__chirootSettingsTest = {
    boot: boot,
    cbZipStore: cbZipStore,
    cbZipRead: cbZipRead,
    cbSafeId: cbSafeId,
    caCleanText: caCleanText,
    caCleanColor: caCleanColor
  };
})();
