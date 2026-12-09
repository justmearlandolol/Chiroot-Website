
(function () {
  'use strict';

  if (!document.getElementById('chiroot-topbar')) return; // hanya di Main.html

  /* ---------- konstanta ---------- */
  var SONGS_BUCKET = 'chiroot-shared';
  var CRATE_BUCKET = 'chiroot-crate';
  var LS_THEME = 'chiroot_theme_v1';
  var LS_DISPLAY = 'chiroot_display_v1';
  var WELCOME_URL = 'welcome.html';
  var PAGE_SIZE = 24;

  /* Deep-link ?song= dan ?qr= dicekap SEKARANG (sebelum handler OAuth legacy
     membersihkan query string saat callback login). */
  var PENDING_SONG = (function () {
    try { return new URLSearchParams(window.location.search).get('song') || ''; } catch (e) { return ''; }
  })();
  var PENDING_QR = (function () {
    try { return new URLSearchParams(window.location.search).get('qr') || ''; } catch (e) { return ''; }
  })();

  var ICONS = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>',
    disc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/></svg>',
    music: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>',
    cog: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.01a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.01a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z"/></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5Z"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07L12 4.93"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07L12 19.07"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
    globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4-4"/></svg>',
    note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>'
  };

  /* ---------- util ---------- */
  function $(id) { return document.getElementById(id); }

  function esc(s) {
    try { return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    }); } catch (e) { return ''; }
  }

  function authed() { return !!(window.ChirootAuth && ChirootAuth.isAuthed()); }
  function uid() { return (ChirootAuth.session && ChirootAuth.session.user && ChirootAuth.session.user.id) || ''; }
  function profile() { return (window.ChirootAuth && ChirootAuth.profile) || null; }

  function isHttpUrl(path) {
    return /^https:\/\/[^\s"'<>]+$/i.test(String(path || ''));
  }

  function storageUrl(bucket, path) {
    return caBase() + '/storage/v1/object/public/' + bucket + '/' + String(path || '').replace(/^\/+/, '');
  }

  /* audio_path/cover_path bisa berupa URL langsung (lagu URL-only) atau path objek storage. */
  function songAudioUrl(song) {
    var path = String(song.audio_path || '');
    if (isHttpUrl(path)) return path;
    var bucket = song.source_bucket || SONGS_BUCKET;
    if (bucket === CRATE_BUCKET) return caCratePublicUrl(path);
    return storageUrl(bucket, path);
  }

  function songCoverUrl(song) {
    var path = String(song.cover_path || '');
    if (!path) return null;
    if (isHttpUrl(path)) return path;
    return storageUrl(song.source_bucket === CRATE_BUCKET ? CRATE_BUCKET : SONGS_BUCKET, path);
  }

  function fmtDate(iso) {
    try {
      return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) { return ''; }
  }

  function fmtDur(sec) {
    var n = Number(sec);
    if (!isFinite(n) || n <= 0) return '';
    var m = Math.floor(n / 60), s = Math.floor(n % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function initials(name) {
    var w = String(name || '?').trim().split(/\s+/).slice(0, 2);
    return w.map(function (x) { return (x.charAt(0) || '').toUpperCase(); }).join('') || '?';
  }

  function cleanSearch(q) { return String(q || '').replace(/[,()*]/g, ' ').trim().slice(0, 60); }

  function canonicalShareUrl(songId) {
    try {
      var u = new URL(window.location.href);
      u.hash = '';
      u.search = '?song=' + encodeURIComponent(songId);
      return u.toString();
    } catch (e) { return window.location.origin + '/Main.html?song=' + encodeURIComponent(songId); }
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  /* ==================================================================
     1. GATE: Chiroot tanpa mode guest — pengunjung tanpa sesi SELALU
        diarahkan ke welcome.html untuk login (Google) lebih dulu.
     ================================================================== */
  var _guestMode = window.caEnterGuestMode;
  window.caEnterGuestMode = function () {
    if (!(window.ChirootAuth && ChirootAuth.session)) {
      window.location.replace(WELCOME_URL);
      return Promise.resolve();
    }
    return _guestMode.apply(this, arguments);
  };

  /* The account manager owns sign-out and returns to the device account picker.
     Do not race it with an unconditional welcome.html redirect. */
  var _doSignOut = window.caDoSignOut;
  window.caDoSignOut = function () {
    var r = _doSignOut.apply(this, arguments);
    try { localStorage.removeItem('chiroot_guest_ok'); } catch (e) {}
    return r;
  };

  /* ==================================================================
     2. TEMA & MODE TAMPILAN (dark default, persist ke user_settings)
     ================================================================== */
  var SETTINGS_TABLE = '/rest/v1/user_settings';

  function accountStorageId() {
    try {
      if (window.ChirootAuth && ChirootAuth.session && ChirootAuth.session.user && ChirootAuth.session.user.id) return String(ChirootAuth.session.user.id);
      if (window.ChirootAuthStorage) return String(ChirootAuthStorage.activeUserId() || '');
    } catch (e) {}
    return '';
  }
  function accountStorageKey(key, id) {
    var owner = String(id || accountStorageId() || '');
    return String(key) + ':' + (owner ? encodeURIComponent(owner) : 'guest');
  }
  function localPreferencesAllowed() {
    try { return !!(window.ChirootConsent && ChirootConsent.allows('preferences')); } catch (e) { return false; }
  }
  function lsGet(key) {
    if (!localPreferencesAllowed()) return null;
    try {
      var owner = accountStorageId();
      var scoped = accountStorageKey(key, owner);
      var value = localStorage.getItem(scoped);
      if (value !== null) return value;
      // One-time migration only for the account proven by the legacy auth key.
      var legacyOwner = (typeof caLegacyAuthIdAtLoad !== 'undefined') ? String(caLegacyAuthIdAtLoad || '') : '';
      if (owner && legacyOwner === owner) {
        value = localStorage.getItem(key);
        if (value !== null) {
          localStorage.setItem(scoped, value);
          localStorage.removeItem(key);
          return value;
        }
      }
      return null;
    } catch (e) { return null; }
  }
  function lsSet(key, val) {
    if (!localPreferencesAllowed()) return;
    try { localStorage.setItem(accountStorageKey(key), val); } catch (e) {}
  }

  document.addEventListener('chiroot:consent-updated', function (event) {
    var detail = event && event.detail || {};
    var allowed = !!(detail.categories && detail.categories.preferences);
    var keys = ['chiroot_theme_v1', 'chiroot_display_v1', 'chiroot_sidebar_v1'];
    if (allowed) {
      applyTheme(currentTheme());
      applyDisplay(currentDisplay());
      if (authed()) loadRemoteSettings();
      return;
    }
    // Consent is device-wide: clear local preference copies for every account,
    // including unscoped legacy keys, while leaving account/cloud settings intact.
    keys.forEach(function (base) {
      try { localStorage.removeItem(base); } catch (e) {}
      try {
        for (var i = localStorage.length - 1; i >= 0; i--) {
          var key = localStorage.key(i);
          if (key && key.indexOf(base + ':') === 0) localStorage.removeItem(key);
        }
      } catch (e) {}
    });
    applyTheme('dark');
    applyDisplay('gramophone');
    // The toggle controls device-local preference storage. Account-scoped
    // user_settings remain available and synced as described in the consent UI.
    if (authed()) loadRemoteSettings();
  });

  var OS_LIGHT_MQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  function applyColorScheme(t) {
    var v = t === 'light' ? 'light' : (t === 'dark' ? 'dark' : ((OS_LIGHT_MQ && OS_LIGHT_MQ.matches) ? 'light' : 'dark'));
    document.documentElement.style.colorScheme = v;
  }

  function renderThemeToggle() {
    var t = document.documentElement.getAttribute('data-theme') || 'dark';
    var wrap = $('app-theme-toggle');
    if (wrap) {
      var resolved = t === 'light' ? 'light' : (t === 'dark' ? 'dark' : ((OS_LIGHT_MQ && OS_LIGHT_MQ.matches) ? 'light' : 'dark'));
      Array.prototype.forEach.call(wrap.querySelectorAll('button[data-theme-value]'), function (b) {
        var on = b.dataset.themeValue === resolved;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    var stSeg = $('st-theme-seg');
    if (stSeg) {
      Array.prototype.forEach.call(stSeg.querySelectorAll('button[data-value]'), function (b) {
        var on = b.dataset.value === t;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
  }

  function applyTheme(theme) {
    var t = (theme === 'light' || theme === 'system') ? theme : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    applyColorScheme(t);
    renderThemeToggle();
  }

  if (OS_LIGHT_MQ && OS_LIGHT_MQ.addEventListener) {
    OS_LIGHT_MQ.addEventListener('change', function () {
      if (currentTheme() === 'system') { applyColorScheme('system'); renderThemeToggle(); }
    });
  }

  function applyDisplay(mode) {
    var m = mode === 'cover' ? 'cover' : 'gramophone';
    document.documentElement.setAttribute('data-display', m);
    document.querySelectorAll('.display-toggle').forEach(function (el) {
      el.setAttribute('aria-label', m === 'cover'
        ? 'Tap untuk kembali ke mode gramophone'
        : 'Tap untuk ganti ke mode cover art');
    });
    var stDisp = $('st-display-seg');
    if (stDisp) {
      Array.prototype.forEach.call(stDisp.querySelectorAll('button[data-value]'), function (b) {
        var on = b.dataset.value === m;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
  }

  function saveSettingsRemote(patch) {
    if (!authed() || !window.caApiCall) return;
    var u = uid();
    caApiCall(SETTINGS_TABLE + '?select=user_id&user_id=eq.' + encodeURIComponent(u), 'GET')
      .then(function (rows) {
        if (Array.isArray(rows) && rows.length) {
          return caApiCall(SETTINGS_TABLE + '?user_id=eq.' + encodeURIComponent(u), 'PATCH', patch);
        }
        var seed = { user_id: u, theme: 'dark', display_mode: 'gramophone' };
        for (var k in patch) { if (Object.prototype.hasOwnProperty.call(patch, k)) seed[k] = patch[k]; }
        return caApiCall(SETTINGS_TABLE, 'POST', seed);
      })
      .catch(function (err) { console.warn('save settings failed', err); });
  }

  function loadRemoteSettings() {
    if (!authed() || !window.caApiCall) return;
    caApiCall(SETTINGS_TABLE + '?select=theme,display_mode&user_id=eq.' + encodeURIComponent(uid()), 'GET')
      .then(function (rows) {
        var row = Array.isArray(rows) && rows[0];
        if (!row) return;
        if (row.theme) { applyTheme(row.theme); lsSet(LS_THEME, row.theme); }
        if (row.display_mode) { applyDisplay(row.display_mode); lsSet(LS_DISPLAY, row.display_mode); }
      })
      .catch(function (err) { console.warn('load settings failed', err); });
  }

  function currentTheme() {
    return lsGet(LS_THEME) || 'dark';
  }

  function currentDisplay() {
    return lsGet(LS_DISPLAY) || 'gramophone';
  }

  function bindSeg(seg, onPick) {
    if (!seg) return;
    seg.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-value]');
      if (!b) return;
      onPick(b.dataset.value);
    });
  }

  applyTheme(currentTheme());
  applyDisplay(currentDisplay());
  /* Toggle tema sun/moon di sidebar (lihat juga Settings untuk opsi System) */
  var themeToggle = $('app-theme-toggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-theme-value]');
      if (!b) return;
      applyTheme(b.dataset.themeValue);
      lsSet(LS_THEME, b.dataset.themeValue);
      saveSettingsRemote({ theme: b.dataset.themeValue });
    });
  }

  /* Sidebar collapsible (desktop) — status dipersist di localStorage */
  var LS_SIDEBAR = 'chiroot_sidebar_v1';
  function applySidebar(collapsed) {
    document.documentElement.setAttribute('data-sidebar', collapsed ? 'collapsed' : 'open');
    var btn = $('app-sidebar-toggle');
    if (btn) {
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      btn.title = collapsed ? 'Buka sidebar' : 'Tutup sidebar';
    }
  }
  var sidebarToggleBtn = $('app-sidebar-toggle');
  if (sidebarToggleBtn) {
    applySidebar(lsGet(LS_SIDEBAR) === 'collapsed');
    sidebarToggleBtn.addEventListener('click', function () {
      var isCollapsed = document.documentElement.getAttribute('data-sidebar') === 'collapsed';
      applySidebar(!isCollapsed); // buka jika sedang collapsed, tutup jika sedang open
      lsSet(LS_SIDEBAR, isCollapsed ? 'open' : 'collapsed');
    });
  }
  /* Mode tampilan: TAP gramophone / cover di halaman utama untuk berganti.
     Perpindahan instan — audio, progres, dan antrean tidak terganggu. */
  (function () {
    var targets = Array.prototype.slice.call(document.querySelectorAll('.gramophone-wrap, .cover-stage'));
    function toggleDisplay() {
      var next = currentDisplay() === 'cover' ? 'gramophone' : 'cover';
      applyDisplay(next); lsSet(LS_DISPLAY, next); saveSettingsRemote({ display_mode: next });
    }
    targets.forEach(function (el) {
      el.classList.add('display-toggle');
      el.setAttribute('role', 'button');
      el.setAttribute('tabindex', '0');
      el.addEventListener('click', toggleDisplay);
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleDisplay(); }
      });
    });
    applyDisplay(currentDisplay());
  })();

  /* ==================================================================
     3. ROUTER (hash): #/home | #/discover | #/songs | #/settings
     ================================================================== */
  var ROUTES = ['home', 'discover', 'songs', 'liked', 'playlists', 'playlist', 'settings'];
  var stopQrCameraHook = null;
  var refreshSettingsHook = null;

  function currentRoute() {
    var h = String(window.location.hash || '').replace(/^#\/?/, '').split('/')[0];
    return ROUTES.indexOf(h) >= 0 ? h : 'home';
  }

  function navigate(route) {
    if (window.location.hash !== '#/' + route) {
      window.location.hash = '#/' + route;
      return; // hashchange akan render
    }
    renderRoute();
  }

  function renderRoute() {
    var r = currentRoute();
    if (r !== 'settings' && typeof stopQrCameraHook === 'function') stopQrCameraHook();
    document.querySelectorAll('.app-view').forEach(function (v) {
      v.classList.toggle('active', v.dataset.view === r || (r === 'home' && v.dataset.view === 'home'));
    });
    document.querySelectorAll('[data-route]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-route') === r);
    });
    if (r === 'discover' && !discState.loaded) refreshDiscover(true);
    if (r === 'songs') refreshSongs();
    if (r === 'liked') refreshLikes();
    if (r === 'playlists') refreshMyPlaylists();
    if (r === 'playlist') refreshPlaylistDetail();
    if (r === 'settings' && typeof refreshSettingsHook === 'function') refreshSettingsHook();
    closeSongMenus();
    window.scrollTo(0, 0);
  }

  window.addEventListener('hashchange', renderRoute);

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-route]');
    if (!b) return;
    e.preventDefault();
    navigate(b.getAttribute('data-route'));
  });

  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-open-settings]')) {
      e.preventDefault();
      navigate('settings');
    }
  });

  /* ==================================================================
     4. DATA LAYER: songs
     ================================================================== */
  var SONGS = '/rest/v1/songs';
  var SONG_SELECT = 'id,owner_id,owner_name,title,artist,duration_seconds,audio_path,cover_path,source_crate_track_id,source_bucket,visibility,published_at,created_at';

  function publicApi(path) {
    if (authed()) return caApiCall(path, 'GET');
    return fetch(caBase() + path, { headers: { apikey: caApiKey(), Authorization: 'Bearer ' + caApiKey() } }).then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); });
  }

  function fetchPublicSongs(opts) {
    var q = SONGS + '?select=' + SONG_SELECT + '&visibility=eq.public';
    if (opts.search) {
      q += '&or=(title.ilike.*' + encodeURIComponent(opts.search) + '*,owner_name.ilike.*' + encodeURIComponent(opts.search) + '*)';
    }
    var order = 'published_at.desc.nullslast';
    if (opts.sort === 'oldest') order = 'published_at.asc.nullslast';
    if (opts.sort === 'title') order = 'title.asc';
    q += '&order=' + order + '&limit=' + (opts.limit || PAGE_SIZE);
    if (opts.offset) q += '&offset=' + opts.offset;
    return publicApi(q);
  }

  function fetchSongPublic(id) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return Promise.reject(new Error('ID tidak valid'));
    return publicApi(SONGS + '?select=' + SONG_SELECT + '&id=eq.' + encodeURIComponent(id) + '&visibility=eq.public')
      .then(function (rows) { return (Array.isArray(rows) && rows[0]) || null; });
  }

  function fetchMySongs() {
    return caApiCall(SONGS + '?select=' + SONG_SELECT + '&owner_id=eq.' + encodeURIComponent(uid()) + '&order=created_at.desc', 'GET');
  }

  function storageCopy(sourceBucket, sourceKey, destBucket, destKey) {
    var url = caBase() + '/storage/v1/object/copy';
    var options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucketId: sourceBucket, sourceKey: sourceKey, destinationBucket: destBucket, destinationKey: destKey })
    };
    var request = typeof caFetch === 'function' ? caFetch(url, options) : fetch(url, options);
    return request.then(function (res) {
      if (!res.ok) throw new Error('Copy storage gagal (HTTP ' + res.status + ')');
      return true;
    });
  }

  function storageDeleteIn(bucket, key) {
    var url = caBase() + '/storage/v1/object/' + bucket + '/' + key;
    var request = typeof caFetch === 'function'
      ? caFetch(url, { method: 'DELETE' })
      : fetch(url, { method: 'DELETE', headers: { apikey: caApiKey(), Authorization: 'Bearer ' + ChirootAuth.session.access_token } });
    return request.catch(function () {});
  }

  /* ==================================================================
     5. DISCOVER
     ================================================================== */
  var discState = { loaded: false, loading: false, offset: 0, search: '', sort: 'newest', items: [], request: 0 };

  function refreshDiscover(reset) {
    var listEl = $('disc-list');
    var stateEl = $('disc-state');
    var moreBtn = $('disc-more');
    if (!listEl || !stateEl) return;
    if (reset) {
      discState.offset = 0;
      discState.items = [];
    }
    if (discState.loading && !reset) return;
    var request = ++discState.request;
    discState.loading = true;
    moreBtn.disabled = true;
    if (!discState.items.length) {
      stateEl.innerHTML = '<span class="crd-spin"></span><br>Memuat katalog lagu…';
      stateEl.style.display = 'block';
    }
    fetchPublicSongs({ search: discState.search, sort: discState.sort, offset: discState.offset })
      .then(function (rows) {
        if (request !== discState.request) return;
        discState.items = discState.items.concat(rows || []);
        discState.offset += (rows && rows.length) || 0;
        renderDiscover();
        updateLikeLabels();
        if (rows && rows.length >= PAGE_SIZE) {
          moreBtn.style.display = '';
          moreBtn.disabled = false;
        } else {
          moreBtn.style.display = 'none';
        }
        discState.loaded = true;
      })
      .catch(function (err) {
        if (request !== discState.request) return;
        stateEl.innerHTML = '<strong>Gagal memuat katalog</strong>' + esc(err && err.message ? err.message : 'Cek koneksi internet kamu.') +
          '<br><button class="song-btn" id="disc-retry" style="margin-top:10px;">↻ Coba lagi</button>';
        stateEl.style.display = 'block';
        var retry = $('disc-retry');
        if (retry) retry.addEventListener('click', function () { refreshDiscover(true); });
      })
      .then(function () { if (request === discState.request) discState.loading = false; });
  }

  function renderDiscover() {
    var listEl = $('disc-list');
    var stateEl = $('disc-state');
    var items = discState.items;
    if (!items.length) {
      listEl.innerHTML = '';
      stateEl.innerHTML = discState.search
        ? '<strong>Tidak ada hasil</strong>Tidak ada lagu publik yang cocok dengan pencarianmu.'
        : '<strong>Belum ada lagu yang dibagikan</strong>Jadilah yang pertama! Buka My Songs lalu publikasikan lagu dari Crate-mu.';
      stateEl.style.display = 'block';
      return;
    }
    if (typeof closeSongMenus === 'function') closeSongMenus();
    stateEl.style.display = 'none';
    listEl.innerHTML = items.map(function (s, i) {
      var mine = authed() && s.owner_id === uid();
      var cover = songCoverUrl(s);
      return '<li class="song-row' + (isSongPlaying(s.id) ? ' playing' : '') + '" data-song-idx="' + i + '">' +
        '<div class="song-cover"><span class="song-cover-fallback">' + ICONS.note + '</span>' + (cover ? '<img src="' + esc(cover) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '</div>' +
        '<div class="song-meta">' +
          '<p class="song-title">' + esc(s.title) + '</p>' +
          '<p class="song-sub">' + esc(s.artist || s.owner_name || 'Pengguna Chiroot') +
            (s.duration_seconds ? ' · ' + esc(fmtDur(s.duration_seconds)) : '') +
            (s.published_at ? ' · ' + esc(fmtDate(s.published_at)) : '') + '</p>' +
        '</div>' +
        '<div class="song-actions">' +
          '<button type="button" class="song-btn primary" data-song-play="' + i + '">' + ICONS.play + ' Putar</button>' +
          '<details class="song-menu"><summary class="song-btn" aria-label="Aksi lagu">⋯</summary><div class="song-menu-panel">' +
          '<button type="button" data-add-source="discover" data-add-index="' + i + '">＋ Tambah ke playlist</button>' +
          '<button type="button" data-like-source="discover" data-like-index="' + i + '">♡ Suka / batal suka</button>' +
          '<button type="button" data-song-share="' + i + '">Salin link</button>' +
          (mine ? '<button type="button" data-song-unpublish="' + i + '">Jadikan privat</button><button type="button" data-song-del="' + i + '">Hapus lagu</button>' : '') +
          '</div></details>' +
        '</div>' +
      '</li>';
    }).join('');
  }

  function isSongPlaying(songId) {
    try {
      var t = tracks && tracks[currentIndex];
      return t && t._songId === songId;
    } catch (e) { return false; }
  }

  function songToTrack(song) {
    return {
      id: 'song:' + song.id,
      title: String(song.title || 'Tanpa judul'),
      artist: String(song.artist || song.owner_name || 'Pengguna Chiroot'),
      src: songAudioUrl(song),
      cover: songCoverUrl(song) || null,
      labelColor: '#f5b73e',
      vinylColor: '#1e1e24',
      _songId: song.id,
      isDemo: false
    };
  }

  function findTrackForSong(song) {
    var songId = String((song && song.id) || '');
    if (!songId || typeof tracks === 'undefined' || !Array.isArray(tracks)) return -1;
    var linkedCrateId = song.source_crate_track_id ? String(song.source_crate_track_id) : '';
    var i, t;
    for (i = 0; i < tracks.length; i++) {
      t = tracks[i];
      if (!t || String(t.id).indexOf('song:') === 0) continue;
      if (linkedCrateId && String(t.id) === linkedCrateId) return i;
      if (t._songId && String(t._songId) === songId) return i;
      if (t._linkedSongId && String(t._linkedSongId) === songId) return i;
    }
    for (i = 0; i < tracks.length; i++) {
      t = tracks[i];
      if (!t) continue;
      if (String(t.id) === 'song:' + songId) return i;
      if (t._songId && String(t._songId) === songId) return i;
      if (t._linkedSongId && String(t._linkedSongId) === songId) return i;
    }
    return -1;
  }

  function mergeSongIntoTrack(existing, song) {
    var t = songToTrack(song);
    var isCrate = String((existing && existing.id) || '').indexOf('song:') !== 0;
    return Object.assign({}, existing, t, {
      id: existing.id,
      _songId: String(song.id),
      src: (isCrate && existing.src) ? existing.src : t.src,
      cover: (isCrate && existing.cover) ? existing.cover : (t.cover || existing.cover || null),
      labelColor: (isCrate && existing.labelColor) ? existing.labelColor : t.labelColor,
      vinylColor: (isCrate && existing.vinylColor) ? existing.vinylColor : t.vinylColor
    });
  }

  function upsertSongTrack(song) {
    var idx = findTrackForSong(song);
    if (idx < 0) {
      tracks.push(songToTrack(song));
      return tracks.length - 1;
    }
    tracks[idx] = mergeSongIntoTrack(tracks[idx], song);
    var songId = String(song.id);
    var canonId = String(tracks[idx].id);
    for (var j = tracks.length - 1; j >= 0; j--) {
      if (j === idx) continue;
      var other = tracks[j];
      if (!other) continue;
      var sameSong = String(other.id) === 'song:' + songId ||
        (other._songId && String(other._songId) === songId) ||
        (other._linkedSongId && String(other._linkedSongId) === songId);
      if (!sameSong) continue;
      tracks.splice(j, 1);
      if (j < idx) idx--;
      if (typeof currentIndex === 'number') {
        if (currentIndex === j) currentIndex = idx;
        else if (currentIndex > j) currentIndex--;
      }
      if (typeof playQueue !== 'undefined' && Array.isArray(playQueue)) {
        for (var q = 0; q < playQueue.length; q++) {
          if (String(playQueue[q]) === String(other.id)) playQueue[q] = canonId;
        }
      }
    }
    return idx;
  }

  function playSong(song) {
    var idx = upsertSongTrack(song);
    caPersistDynamicSongTracks();
    try {
      renderPlaylist();
      loadTrack(idx, true, true);
    } catch (e) {
      showToast('Gagal memutar: ' + (e && e.message ? e.message : e));
      return;
    }
  }

  document.addEventListener('click', function (e) {
    var playBtn = e.target.closest('[data-song-play]');
    var shareBtn = e.target.closest('[data-song-share]');
    var unpBtn = e.target.closest('[data-song-unpublish]');
    var delBtn = e.target.closest('[data-song-del]');
    if (playBtn) {
      var s1 = discState.items[Number(playBtn.dataset.songPlay)];
      if (s1) playSong(s1);
    } else if (shareBtn) {
      var s2 = discState.items[Number(shareBtn.dataset.songShare)];
      if (s2) copyText(canonicalShareUrl(s2.id)).then(function (ok) {
        showToast(ok ? 'Link lagu disalin ✓' : 'Gagal menyalin link');
      });
    } else if (unpBtn) {
      var s3 = discState.items[Number(unpBtn.dataset.songUnpublish)];
      if (s3 && window.confirm('Jadikan "' + s3.title + '" privat? Lagu akan hilang dari katalog publik.')) {
        unpublishSong(s3);
      }
    } else if (delBtn) {
      var s4 = discState.items[Number(delBtn.dataset.songDel)];
      if (s4 && window.confirm('Hapus permanen "' + s4.title + '" dari Chiroot? Tindakan ini tidak bisa dibatalkan.')) {
        deleteSong(s4);
      }
    }
  });

  function unpublishSong(song) {
    showToast('Menjadikan privat…');
    caApiCall(SONGS + '?id=eq.' + encodeURIComponent(song.id) + '&owner_id=eq.' + encodeURIComponent(uid()), 'PATCH', { visibility: 'private', published_at: null })
      .then(function () {
        // Catatan: objek audio di chiroot-shared sengaja dipertahankan supaya
        // lagu bisa dipublikasikan lagi nanti tanpa copy ulang, dan supaya
        // audio_path baris ini tidak menunjuk ke objek yang sudah terhapus.
        showToast('"' + song.title + '" sekarang privat ✓');
        refreshDiscover(true);
      })
      .catch(function (err) { showToast('Gagal: ' + (err && err.message ? err.message : err)); });
  }

  /* Referensi objek storage yang dipakai baris lagu ini, per bucket sumber.
     audio_path/cover_path berupa URL langsung tidak punya objek storage. */
  function songObjectRefs(song) {
    var bucket = song.source_bucket || SONGS_BUCKET;
    var refs = [];
    if (song.audio_path && !isHttpUrl(song.audio_path)) refs.push({ bucket: bucket, path: String(song.audio_path) });
    if (song.cover_path && !isHttpUrl(song.cover_path)) refs.push({ bucket: bucket, path: String(song.cover_path) });
    return refs;
  }

  /* Hapus objek audio/cover milik baris lagu yang sudah dihapus, TAPI hanya bila
     tidak ada baris songs atau crate_tracks lain yang masih memakai objek yang sama.
     Gagal memeriksa referensi -> objek dibiarkan tetap ada (aman, tidak ada lagu lain yang rusak). */
  function deleteSongObjectsIfUnused(song) {
    var refs = songObjectRefs(song);
    if (!refs.length) return;
    var filters = [];
    refs.forEach(function (r) {
      filters.push('audio_path.eq.' + encodeURIComponent(r.path), 'cover_path.eq.' + encodeURIComponent(r.path));
    });
    var orFilter = 'or=(' + filters.join(',') + ')';
    caApiCall(SONGS + '?select=id,audio_path,cover_path&' + orFilter, 'GET').then(function (rows) {
      var used = {};
      (rows || []).forEach(function (r) {
        if (r.audio_path) used[r.audio_path] = true;
        if (r.cover_path) used[r.cover_path] = true;
      });
      // Baris privat di chiroot-crate bisa berbagi objek dengan crate_tracks sendiri.
      return caApiCall('/rest/v1/crate_tracks?select=id,audio_path,cover_path&user_id=eq.' + encodeURIComponent(uid()) + '&' + orFilter, 'GET').then(function (crateRows) {
        (crateRows || []).forEach(function (r) {
          if (r.audio_path) used[r.audio_path] = true;
          if (r.cover_path) used[r.cover_path] = true;
        });
        return used;
      });
    }).then(function (used) {
      refs.forEach(function (r) {
        if (used[r.path]) return; // masih direferensikan lagu/crate lain — jangan dihapus
        storageDeleteIn(r.bucket, r.path);
      });
    }).catch(function () { /* gagal cek referensi -> jangan hapus objek apa pun */ });
  }

  function deleteSong(song) {
    showToast('Menghapus…');
    caApiCall(SONGS + '?id=eq.' + encodeURIComponent(song.id) + '&owner_id=eq.' + encodeURIComponent(uid()), 'DELETE')
      .then(function () {
        deleteSongObjectsIfUnused(song);
        showToast('Lagu dihapus ✓');
        refreshDiscover(true);
      })
      .catch(function (err) { showToast('Gagal: ' + (err && err.message ? err.message : err)); });
  }

  var searchTimer = null;
  $('disc-search').addEventListener('input', function (e) {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(function () {
      discState.search = cleanSearch(e.target.value);
      refreshDiscover(true);
    }, 350);
  });
  $('disc-sort').addEventListener('change', function (e) {
    discState.sort = e.target.value || 'newest';
    refreshDiscover(true);
  });
  $('disc-more').addEventListener('click', function () { refreshDiscover(false); });

  /* ==================================================================
     5b. LAGU DINAMIS DI ANTRIAN (tetap ada setelah reload)
     ==================================================================
     Lagu dari Discover/Liked/Playlist dimasukkan ke `tracks` secara dinamis
     (id "song:<uuid>") dan tidak tersimpan di crate_tracks, jadi setelah reload
     entri antrean (playQueue) yang menunjuk ke lagu itu biasanya terbuang oleh
     restoreState(). Daftar lagu dinamis dipersistenkan per akun (atau guest)
     dan dimuat ulang sebelum restoreState() dijalankan oleh Main.html. */
  var LS_DYN_SONGS = 'chiroot_dynamic_songs_v1';
  var DYN_SONGS_MAX = 100;

  function dynSongsKey() {
    var owner = 'guest';
    try { if (authed() && uid()) owner = String(uid()); } catch (e) {}
    return LS_DYN_SONGS + ':' + owner;
  }

  function readDynSongIds() {
    try {
      var v = JSON.parse(localStorage.getItem(dynSongsKey()) || '[]');
      return Array.isArray(v) ? v.map(String) : [];
    } catch (e) { return []; }
  }

  function writeDynSongIds(ids) {
    try { localStorage.setItem(dynSongsKey(), JSON.stringify(ids.slice(0, DYN_SONGS_MAX))); } catch (e) {}
  }

  function crateLinkedSongIds() {
    var map = Object.create(null);
    (tracks || []).forEach(function (t) {
      if (!t || String(t.id).indexOf('song:') === 0) return;
      if (t._songId) map[String(t._songId)] = true;
      if (t._linkedSongId) map[String(t._linkedSongId)] = true;
    });
    return map;
  }

  function dynSongIdsInTracks() {
    var ids = [];
    var crateLinked = crateLinkedSongIds();
    (tracks || []).forEach(function (t) {
      if (t && t._songId && String(t.id).indexOf('song:') === 0 && !crateLinked[String(t._songId)] && ids.indexOf(String(t._songId)) === -1) {
        ids.push(String(t._songId));
      }
    });
    return ids;
  }

  function caPersistDynamicSongTracks() {
    try {
      var crateLinked = crateLinkedSongIds();
      var current = dynSongIdsInTracks();
      var stored = readDynSongIds();
      var next = stored.filter(function (id) { return !crateLinked[String(id)]; });
      var changed = next.length !== stored.length;
      current.forEach(function (id) {
        if (next.indexOf(id) === -1) {
          next.push(id);
          changed = true;
        }
      });
      if (changed) writeDynSongIds(next);
    } catch (e) {}
  }

  function caRestoreDynamicSongTracks() {
    var stored = readDynSongIds();
    var valid = [];
    stored.forEach(function (id) {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) && valid.indexOf(id) === -1) valid.push(id);
    });
    if (!valid.length) return Promise.resolve();
    var q = SONGS + '?select=' + SONG_SELECT + '&id=in.(' + valid.join(',') + ')';
    var req = authed() ? caApiCall(q, 'GET') :
      fetch(caBase() + q, { headers: { apikey: caApiKey(), Authorization: 'Bearer ' + caApiKey() } }).then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); });
    return req.then(function (rows) {
      var kept = [];
      (rows || []).forEach(function (song) {
        if (!song || !song.id) return;
        var idx = upsertSongTrack(song);
        if (tracks[idx] && String(tracks[idx].id).indexOf('song:') === 0 && kept.indexOf(String(song.id)) === -1) {
          kept.push(String(song.id));
        }
      });
      writeDynSongIds(kept);
    }).catch(function () {});
  }
  window.caPersistDynamicSongTracks = caPersistDynamicSongTracks;
  window.caRestoreDynamicSongTracks = caRestoreDynamicSongTracks;

  /* ==================================================================
     6. MY SONGS
     ================================================================== */
  var songsCache = [];
  var crateOnlyCache = [];
  var bulkPublishing = false;

  function refreshSongs() {
    var cloudEl = $('songs-cloud');
    var crateEl = $('songs-crate');
    var stateEl = $('songs-state');
    if (!cloudEl || !crateEl || !stateEl) return;
    if (!authed()) {
      stateEl.innerHTML = '<strong>My Songs butuh akun</strong>Login dengan Google untuk melihat & mempublikasikan lagumu.' +
        '<br><button class="song-btn primary" id="songs-login" style="margin-top:12px;">Login with Google</button>';
      stateEl.style.display = 'block';
      cloudEl.innerHTML = '';
      crateEl.innerHTML = '';
      var lb = $('songs-login');
      if (lb) lb.addEventListener('click', function () { if (window.caLoginRedirect) caLoginRedirect(); });
      crateOnlyCache = [];
      updatePublishAllButton();
      return;
    }
    stateEl.innerHTML = '<span class="crd-spin"></span><br>Memuat lagu milikmu…';
    stateEl.style.display = 'block';
    fetchMySongs()
      .then(function (rows) {
        songsCache = rows || [];
        var crateTracks = (tracks || []).filter(function (t) { return t && !String(t.id).startsWith('song:'); });
        var publishedIds = {};
        songsCache.forEach(function (s) {
          if (s.source_crate_track_id) publishedIds[s.source_crate_track_id] = true;
        });
        var localOnly = crateTracks.filter(function (t) { return !publishedIds[String(t.id)]; });
        crateOnlyCache = localOnly;
        renderMySongs(cloudEl, crateEl, localOnly);
        updateLikeLabels();
        updatePublishAllButton();
        stateEl.style.display = 'none';
      })
      .catch(function (err) {
        stateEl.innerHTML = '<strong>Gagal memuat</strong>' + esc(err && err.message ? err.message : '');
        stateEl.style.display = 'block';
      });
  }

  function renderMySongs(cloudEl, crateEl, localOnly) {
    if (typeof closeSongMenus === 'function') closeSongMenus();
    if (songsCache.length) {
      cloudEl.innerHTML = songsCache.map(function (s, i) {
        var isPub = s.visibility === 'public';
        var cover = songCoverUrl(s);
        return '<li class="song-row" data-song-idx="' + i + '">' +
          '<div class="song-cover"><span class="song-cover-fallback">' + ICONS.note + '</span>' + (cover ? '<img src="' + esc(cover) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '</div>' +
          '<div class="song-meta">' +
            '<p class="song-title">' + esc(s.title) + '</p>' +
            '<p class="song-sub">' + (isPub ? 'Publik' : 'Privat') + (s.created_at ? ' · ' + esc(fmtDate(s.created_at)) : '') + '</p>' +
          '</div>' +
          '<div class="song-actions">' +
            '<button type="button" class="song-btn primary" data-my-play="' + i + '">' + ICONS.play + ' Putar</button>' +
            '<details class="song-menu"><summary class="song-btn" aria-label="Aksi lagu">⋯</summary><div class="song-menu-panel">' +
            '<button type="button" data-add-source="mine" data-add-index="' + i + '">＋ Tambah ke playlist</button>' +
            '<button type="button" data-like-source="mine" data-like-index="' + i + '">♡ Suka / batal suka</button>' +
            (isPub ? '<button type="button" data-my-share="' + i + '">Salin link</button>' : '') +
            (isPub ? '<button type="button" data-my-unpub="' + i + '">Jadikan privat</button>' : '<button type="button" data-my-pub="' + i + '">Publikasikan</button>') +
            '<button type="button" data-my-del="' + i + '">Hapus lagu</button></div></details>' +
          '</div>' +
        '</li>';
      }).join('');
    } else {
      cloudEl.innerHTML = '<li class="crd-state" style="list-style:none;"><strong>Belum ada lagu di Chiroot</strong>Publikasikan lagu dari Crate-mu lewat daftar di bawah.</li>';
    }
    if (localOnly.length) {
      crateEl.innerHTML = localOnly.map(function (t, i) {
        return '<li class="song-row" data-crate-idx="' + i + '">' +
          '<div class="song-cover"><span class="song-cover-fallback">' + ICONS.note + '</span>' + (t.cover ? '<img src="' + esc(t.cover) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '</div>' +
          '<div class="song-meta">' +
            '<p class="song-title">' + esc(t.title) + '</p>' +
            '<p class="song-sub">' + esc(t.artist || '') + '</p>' +
          '</div>' +
          '<div class="song-actions">' +
            '<span class="song-badge local">Crate</span>' +
            '<button class="song-btn primary" data-crate-publish="' + i + '">Publikasikan…</button>' +
          '</div>' +
        '</li>';
      }).join('');
    } else {
      crateEl.innerHTML = '<li class="crd-state" style="list-style:none;">Semua lagu Crate-mu sudah terhubung ke Chiroot ✓</li>';
    }
  }

  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-my-play]')) {
      var p = e.target.closest('[data-my-play]').dataset.myPlay;
      var s1 = songsCache[Number(p)];
      if (s1) playSong(s1);
    } else if (e.target.closest('[data-my-share]')) {
      var sh = e.target.closest('[data-my-share]').dataset.myShare;
      var s2 = songsCache[Number(sh)];
      if (s2) copyText(canonicalShareUrl(s2.id)).then(function (ok) {
        showToast(ok ? 'Link lagu disalin ✓' : 'Gagal menyalin link');
      });
    } else if (e.target.closest('[data-my-unpub]')) {
      var u = e.target.closest('[data-my-unpub]').dataset.myUnpub;
      var s3 = songsCache[Number(u)];
      if (s3 && window.confirm('Jadikan "' + s3.title + '" privat? Lagu akan hilang dari katalog publik.')) {
        unpublishSong(s3);
        window.setTimeout(refreshSongs, 800);
      }
    } else if (e.target.closest('[data-my-pub]')) {
      var toPublish = songsCache[Number(e.target.closest('[data-my-pub]').dataset.myPub)];
      var crateTrack = toPublish && (tracks || []).find(function (t) { return String(t.id) === String(toPublish.source_crate_track_id); });
      if (crateTrack) openPublishModal(crateTrack); else showToast('Lagu sumber tidak ditemukan di Crate.');
    } else if (e.target.closest('[data-my-del]')) {
      var d = e.target.closest('[data-my-del]').dataset.myDel;
      var s4 = songsCache[Number(d)];
      if (s4 && window.confirm('Hapus permanen "' + s4.title + '"?')) {
        deleteSong(s4);
        window.setTimeout(refreshSongs, 800);
      }
    } else if (e.target.closest('[data-crate-publish]')) {
      var cIdx = Number(e.target.closest('[data-crate-publish]').dataset.cratePublish);
      var crateTracks2 = (tracks || []).filter(function (t) { return t && !String(t.id).startsWith('song:'); });
      var t = crateTracks2[cIdx];
      if (t) openPublishModal(t);
    }
  });

  /* ==================================================================
     7. PUBLISH FLOW (dari Crate -> chiroot-shared, tanpa re-upload)
     ================================================================== */
  var pubCtx = null; // { track }

  function openPublishModal(track) {
    pubCtx = { track: track };
    $('pub-song-title').textContent = track.title || 'Tanpa judul';
    $('pub-status').textContent = (!track._audioPath && track._audioUrl)
      ? 'Lagu ini memakai tautan audio (URL) — akan dibagikan sebagai link, bukan salinan file.'
      : '';
    setPubChoice('private');
    setModalOpen('publish-modal', true);
  }

  function setPubChoice(v) {
    $('pub-choice').dataset.value = v;
    Array.prototype.forEach.call($('pub-choice').querySelectorAll('button'), function (b) {
      b.classList.toggle('active', b.dataset.value === v);
    });
  }

  $('pub-choice').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-value]');
    if (b) setPubChoice(b.dataset.value);
  });
  $('pub-cancel').addEventListener('click', function () { setModalOpen('publish-modal', false); });
  var pubCloseBtn = $('pub-close');
  if (pubCloseBtn) pubCloseBtn.addEventListener('click', function () { setModalOpen('publish-modal', false); });
  $('pub-go').addEventListener('click', doPublish);

  function extOf(path) {
    var m = /\.([a-z0-9]+)$/i.exec(String(path || ''));
    return m ? m[1].toLowerCase() : 'mp3';
  }

  /* Salin audio/cover milik baris lagu ke bucket publik chiroot-shared SEBELUM
     baris dijadikan publik. audio_path berupa URL langsung tidak perlu disalin.
     Bila ada yang gagal, objek yang sudah tersalin dibersihkan dan error dilempar. */
  function copySongFilesToShared(songId, audioPath, coverPath, setStatus) {
    var patch = { source_bucket: SONGS_BUCKET };
    var copied = [];
    var undoCopies = function () {
      copied.forEach(function (key) { storageDeleteIn(SONGS_BUCKET, key); });
    };
    var chain = Promise.resolve();
    if (audioPath && !isHttpUrl(audioPath)) {
      var destAudio = uid() + '/' + songId + '.' + extOf(audioPath);
      chain = chain.then(function () {
        if (setStatus) setStatus('Menyiapkan audio publik…');
        return storageCopy(CRATE_BUCKET, audioPath, SONGS_BUCKET, destAudio);
      }).then(function () { copied.push(destAudio); patch.audio_path = destAudio; });
    }
    if (coverPath && !isHttpUrl(coverPath)) {
      var destCover = uid() + '/' + songId + '-cover.' + extOf(coverPath);
      chain = chain.then(function () {
        if (setStatus) setStatus('Menyalin cover…');
        return storageCopy(CRATE_BUCKET, coverPath, SONGS_BUCKET, destCover);
      }).then(function () { copied.push(destCover); patch.cover_path = destCover; });
    }
    return chain.then(function () { return patch; }).catch(function (err) {
      undoCopies();
      throw err;
    });
  }

  function publishTrack(track, isPublic, statusEl) {
    if (!authed()) return Promise.reject(new Error('Butuh login'));
    var crateAudioPath = track._audioPath || '';
    var audioUrl = isHttpUrl(track._audioUrl) ? track._audioUrl : null;
    if (!crateAudioPath && !audioUrl) return Promise.reject(new Error('Lagu tidak punya file audio di cloud atau URL audio'));
    var crateCoverPath = track._coverPath || '';
    var setStatus = function (m) { if (statusEl) statusEl.textContent = m; };
    var patchMeta = { title: String(track.title || 'Tanpa judul'), artist: track.artist || null };

    // idempoten: cek apakah track crate ini sudah pernah dipublikasikan
    return caApiCall(SONGS + '?select=' + SONG_SELECT + '&owner_id=eq.' + encodeURIComponent(uid()) + '&source_crate_track_id=eq.' + encodeURIComponent(track.id), 'GET')
      .then(function (rows) {
        var existing = Array.isArray(rows) && rows[0];
        if (existing) {
          if (!isPublic) {
            return caApiCall(SONGS + '?id=eq.' + encodeURIComponent(existing.id), 'PATCH', Object.assign({ visibility: 'private', published_at: null }, patchMeta))
              .then(function () { return { existing: true }; });
          }
          var audioInShared = isHttpUrl(existing.audio_path) || (existing.source_bucket || SONGS_BUCKET) === SONGS_BUCKET;
          var needsCoverCopy = !!existing.cover_path && !isHttpUrl(existing.cover_path) && (existing.source_bucket || SONGS_BUCKET) !== SONGS_BUCKET;
          if (audioInShared && !needsCoverCopy) {
            // File publik sudah ada di chiroot-shared (termasuk lagu URL-only) — cukup ubah visibilitas.
            return caApiCall(SONGS + '?id=eq.' + encodeURIComponent(existing.id), 'PATCH', Object.assign({ visibility: 'public', published_at: existing.published_at || new Date().toISOString() }, patchMeta))
              .then(function () { return { existing: true }; });
          }
          // Baris lama masih menunjuk ke objek di chiroot-crate (mis. disimpan privat
          // lewat like/playlist): salin dulu ke chiroot-shared, baru dijadikan publik.
          return copySongFilesToShared(existing.id, audioInShared ? '' : existing.audio_path, needsCoverCopy ? existing.cover_path : '', setStatus)
            .catch(function (err) {
              throw new Error('Gagal menyiapkan file publik: ' + (err && err.message ? err.message : err) + '. Lagu tetap privat, coba publikasikan lagi nanti.');
            })
            .then(function (patch) {
              patch.visibility = 'public';
              patch.published_at = existing.published_at || new Date().toISOString();
              return caApiCall(SONGS + '?id=eq.' + encodeURIComponent(existing.id), 'PATCH', Object.assign(patch, patchMeta)).then(function () { return { existing: true }; });
            });
        }
        // 1) buat baris sebagai PRIVAT dulu (audio masih di chiroot-crate atau URL) —
        //    lagu baru terlihat publik SETELAH salinan beres.
        return caApiCall(SONGS, 'POST', {
          owner_id: uid(),
          owner_name: (profile() && (profile().display_name || profile().email)) || 'Pengguna Chiroot',
          title: String(track.title || 'Tanpa judul'),
          artist: track.artist || null,
          audio_path: crateAudioPath || audioUrl,
          cover_path: crateCoverPath || null,
          source_crate_track_id: String(track.id),
          source_bucket: (crateAudioPath || crateCoverPath) ? CRATE_BUCKET : SONGS_BUCKET,
          visibility: 'private',
          published_at: null
        }).then(function (created) {
          var row = Array.isArray(created) && created[0];
          if (!row || !row.id) throw new Error('Gagal membuat catatan lagu');
          if (!isPublic) return row; // privat: audio tetap di crate/URL, tidak ada penyalinan
          // 2) salin audio + cover ke bucket publik chiroot-shared (server-side, tanpa re-upload)
          return copySongFilesToShared(row.id, crateAudioPath, crateCoverPath, setStatus)
            .catch(function (err) {
              // gagal copy -> baris tetap PRIVAT dengan path sumber (bisa dicoba lagi),
              // dan tidak pernah dijadikan publik dengan file yang belum siap.
              throw new Error('Gagal menyiapkan file publik: ' + (err && err.message ? err.message : err) + '. Lagu tersimpan privat, coba publikasikan lagi nanti.');
            })
            .then(function (patch) {
              // 3) baru jadikan publik
              patch.visibility = 'public';
              patch.published_at = new Date().toISOString();
              return caApiCall(SONGS + '?id=eq.' + encodeURIComponent(row.id), 'PATCH', patch).then(function () { return row; });
            });
        });
      });
  }

  function doPublish() {
    if (!pubCtx || !authed()) return;
    var isPublic = $('pub-choice').dataset.value === 'public';
    var btn = $('pub-go');
    btn.disabled = true;
    var status = $('pub-status');
    status.textContent = '';
    publishTrack(pubCtx.track, isPublic, status)
      .then(function (res) {
        setModalOpen('publish-modal', false);
        showToast(res && res.existing
          ? 'Lagu sudah ada di My Songs — visibilitas diperbarui ✓'
          : (isPublic ? 'Lagu dipublikasikan! Sekarang terlihat di Discover ✓' : 'Lagu disimpan sebagai privat ✓'));
        if (isPublic && currentRoute() === 'discover') refreshDiscover(true);
        if (currentRoute() === 'songs') refreshSongs();
      })
      .catch(function (err) {
        status.textContent = 'Gagal: ' + (err && err.message ? err.message : err);
      })
      .then(function () { btn.disabled = false; });
  }

  /* Publikasikan SEMUA lagu Crate yang belum terhubung ke Chiroot (berurutan, dengan progres) */
  function updatePublishAllButton() {
    var btn = $('btn-publish-all');
    if (!btn) return;
    btn.style.display = (authed() && crateOnlyCache.length && !bulkPublishing) ? '' : 'none';
    btn.disabled = bulkPublishing;
  }

  function publishAllPublic() {
    if (!authed() || bulkPublishing) return;
    var targets = crateOnlyCache.filter(function (t) { return t && (t._audioPath || isHttpUrl(t._audioUrl)); });
    var skipped = crateOnlyCache.length - targets.length;
    if (!targets.length) {
      showToast('Tidak ada lagu Crate yang bisa dipublikasikan.');
      return;
    }
    if (!window.confirm('Publikasikan ' + targets.length + ' lagu ke Discover?\n\nSemua lagu ini akan terlihat & bisa diputar publik. Lanjutkan?')) return;
    bulkPublishing = true;
    updatePublishAllButton();
    var status = $('publish-all-status');
    if (status) { status.style.display = ''; status.textContent = 'Mempublikasikan 1/' + targets.length + '…'; }
    var done = 0, failed = 0;
    function next(i) {
      if (i >= targets.length) {
        bulkPublishing = false;
        crateOnlyCache = [];
        updatePublishAllButton();
        if (status) status.style.display = 'none';
        showToast('Selesai: ' + (done - failed) + ' lagu dipublikasikan' +
          (failed ? ', ' + failed + ' gagal' : '') +
          (skipped ? ', ' + skipped + ' dilewati (tanpa audio cloud/URL)' : '') + '.');
        refreshSongs();
        if (currentRoute() === 'discover') refreshDiscover(true);
        return;
      }
      if (status) status.textContent = 'Mempublikasikan ' + (i + 1) + '/' + targets.length + '…';
      publishTrack(targets[i], true, null)
        .then(function () { done++; })
        .catch(function (err) { console.warn('bulk publish failed:', targets[i] && targets[i].title, err); failed++; })
        .then(function () { next(i + 1); });
    }
    next(0);
  }

  var pubAllBtn = $('btn-publish-all');
  if (pubAllBtn) pubAllBtn.addEventListener('click', publishAllPublic);

  /* ==================================================================
     8. MODAL HELPERS
     ================================================================== */
  function setModalOpen(id, open) {
    var m = $(id);
    if (!m) return;
    m.classList.toggle('open', !!open);
    m.setAttribute('aria-hidden', open ? 'false' : 'true');
  }

  document.addEventListener('click', function (e) {
    if (e.target.classList && e.target.classList.contains('modal-overlay') && e.target.id === 'publish-modal') {
      setModalOpen('publish-modal', false);
    }
  });

  /* ==================================================================
     9. SIDEBAR / PROFIL / BOTTOM NAV
     ================================================================== */
  function renderProfileBox() {
    var p = profile();
    var nameEl = $('app-profile-name');
    var mailEl = $('app-profile-mail');
    var avEl = $('app-profile-avatar');
    var av2 = $('bn-avatar');
    if (!nameEl) return;
    if (p) {
      nameEl.textContent = p.display_name || (p.email || '').split('@')[0] || 'Pengguna';
      mailEl.textContent = p.email || '';
      var inner = p.pfp
        ? '<img src="' + esc(p.pfp) + '" alt="">'
        : esc(initials(p.display_name || p.email));
      if (avEl) avEl.innerHTML = inner;
      if (av2) av2.innerHTML = inner;
    } else {
      nameEl.textContent = 'Mode Guest';
      mailEl.textContent = 'Login untuk sinkron cloud';
      var g = esc(initials('G'));
      if (avEl) avEl.innerHTML = g;
      if (av2) av2.innerHTML = g;
    }
  }
  window.__chirootRenderProfileBox = renderProfileBox;

  var _appLogout = $('app-logout');
  if (_appLogout) _appLogout.addEventListener('click', function () {
    if (window.caAskSignOut) caAskSignOut();
  });

  /* Profil di sidebar: klik -> Edit Profile (modal legacy) */
  var profileBox = document.querySelector('.app-sidebar-footer .app-profile');
  if (profileBox) {
    profileBox.classList.add('app-profile-clickable');
    profileBox.setAttribute('role', 'button');
    profileBox.setAttribute('tabindex', '0');
    profileBox.setAttribute('title', 'Edit profil');
    profileBox.addEventListener('click', function () {
      if (!authed()) { showToast('Login dulu untuk mengedit profil.'); return; }
      if (window.caOpenProfileModal) caOpenProfileModal();
    });
    profileBox.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); profileBox.click(); }
    });
  }

  /* Ganti Akun di sidebar -> account switcher legacy */
  var switchBtn = $('app-switch-account');
  if (switchBtn) {
    switchBtn.addEventListener('click', function () {
      if (window.caOpenAccountSwitcher) caOpenAccountSwitcher();
      else showToast('Fitur ganti akun tidak tersedia.');
    });
  }

  /* wrap hooks legacy supaya profil & settings ikut ter-render */
  function wrapHook(name, after) {
    var hooks = window.ChirootHooks;
    if (!hooks || typeof hooks[name] !== 'function') return;
    var orig = hooks[name];
    hooks[name] = function () {
      var self = this, args = arguments;
      var r = orig.apply(self, args);
      if (r && typeof r.then === 'function') {
        return r.then(function (val) {
          try { after.apply(self, args); } catch (e) { console.warn('hook wrap failed', e); }
          return val;
        });
      }
      try { after.apply(self, args); } catch (e) { console.warn('hook wrap failed', e); }
      return r;
    };
  }

  wrapHook('onProfileReady', function () {
    // The page may have booted before an OAuth callback selected its final
    // account. Re-apply that account's local preferences before remote sync.
    applyTheme(currentTheme());
    applyDisplay(currentDisplay());
    loadRemoteSettings();
    renderProfileBox();
    refreshLikeStates();
    if (currentRoute() === 'liked') refreshLikes();
    if (currentRoute() === 'playlists') refreshMyPlaylists();
    if (currentRoute() === 'playlist') refreshPlaylistDetail();
    handleDeepLink();
    if (currentRoute() === 'songs') refreshSongs();
  });
  wrapHook('onProfileUpdated', function () { renderProfileBox(); });

  /* ==================================================================
     10. DEEP LINK ?song=<id> (tanpa autoplay)
     ================================================================== */
  function handleDeepLink() {
    var id = PENDING_SONG;
    if (!id) {
      try { id = new URLSearchParams(window.location.search).get('song') || ''; } catch (e) {}
    }
    if (!id) return;
    PENDING_SONG = '';
    try { history.replaceState(null, '', window.location.pathname + window.location.hash); } catch (e) {}
    fetchSongPublic(id)
      .then(function (song) {
        if (!song) {
          showToast('Lagu tidak ditemukan atau sudah dibuat privat.');
          return;
        }
        var exists = upsertSongTrack(song);
        caPersistDynamicSongTracks();
        renderPlaylist();
        loadTrack(exists, false, true);
        navigate('home');
        showToast('"' + song.title + '" — dibagikan oleh ' + (song.owner_name || 'pengguna Chiroot') + '. Tekan play untuk mendengarkan.');
      })
      .catch(function (err) {
        showToast('Gagal membuka lagu: ' + (err && err.message ? err.message : err));
      });
  }

  /* A user's likes are always loaded from the server; no sample entries. */
  var likedSongs = [];
  var likedIds = Object.create(null);
  var likeStateOwner = '';
  function refreshLikeStates() {
    var owner = authed() ? uid() : '';
    likedIds = Object.create(null); likeStateOwner = owner;
    if (!owner) return;
    caApiCall('/rest/v1/song_likes?select=song_id&user_id=eq.' + encodeURIComponent(owner), 'GET').then(function (rows) {
      if (!authed() || uid() !== owner || likeStateOwner !== owner) return;
      (rows || []).forEach(function (row) { likedIds[row.song_id] = true; });
      updateLikeLabels();
    }).catch(function () { /* The collection view reports loading errors explicitly. */ });
  }
  function updateLikeLabels() {
    document.querySelectorAll('[data-like-source]').forEach(function (button) {
      if (button.dataset.likeSource === 'liked') return;
      var i = Number(button.dataset.likeIndex);
      var song = button.dataset.likeSource === 'discover' ? discState.items[i] : button.dataset.likeSource === 'playlist' ? detailSongs[i] && detailSongs[i].songs : songsCache[i];
      if (song) button.textContent = likedIds[song.id] ? '♥ Hapus dari Liked Songs' : '♡ Tambah ke Liked Songs';
    });
    if (typeof tracks !== 'undefined' && tracks) {
      document.querySelectorAll('[data-crate-action="like"]').forEach(function (button) {
        var t = tracks[Number(button.dataset.crateIndex)];
        var cache = typeof songsCache !== 'undefined' && songsCache ? songsCache : [];
        var linked = t && (t._songId || t._linkedSongId || (cache.find(function (s) { return String(s.source_crate_track_id) === String(t.id); }) || {}).id);
        button.textContent = linked && likedIds[linked] ? '♥ Hapus dari Liked Songs' : '♡ Tambah ke Liked Songs';
      });
    }
    var track = typeof displayedPlayerTrack === 'function' ? displayedPlayerTrack() : null, btn = $('persistent-like');
    if (btn && track) { var linked = track._songId || track._linkedSongId || (((typeof songsCache !== 'undefined' && songsCache) || []).find(function (s) { return String(s.source_crate_track_id) === String(track.id); }) || {}).id; btn.textContent = linked && likedIds[linked] ? '♥' : '♡'; btn.setAttribute('aria-label', linked && likedIds[linked] ? 'Hapus dari Liked Songs' : 'Tambah ke Liked Songs'); }
  }
  var likesOwner = '';
  var likesRequest = 0;
  function refreshLikes() {
    var state = $('liked-state'), list = $('liked-list'), count = $('liked-count');
    var owner = authed() ? uid() : '';
    var request = ++likesRequest;
    likedSongs = []; likesOwner = owner; list.innerHTML = ''; count.textContent = '';
    if (!owner) {
      state.style.display = 'block';
      state.innerHTML = '<strong>Login untuk melihat Liked Songs</strong>Koleksi ini disimpan secara pribadi di akunmu.';
      return Promise.resolve();
    }
    state.style.display = 'block'; state.innerHTML = '<span class="crd-spin"></span><br>Memuat lagu…';
    return caApiCall('/rest/v1/song_likes?select=added_at,songs(' + SONG_SELECT + ')&user_id=eq.' + encodeURIComponent(owner) + '&order=added_at.desc', 'GET')
      .then(function (rows) {
        if (request !== likesRequest || !authed() || uid() !== owner) return;
        likedSongs = (rows || []).filter(function (row) { return !!row.songs; });
        renderLikes();
      }).catch(function (err) {
        if (request !== likesRequest || !authed() || uid() !== owner) return;
        state.style.display = 'block';
        state.innerHTML = '<strong>Gagal memuat Liked Songs</strong>' + esc(err.message || 'Coba lagi.') + '<br><button class="song-btn" id="liked-retry">Coba lagi</button>';
        $('liked-retry').addEventListener('click', refreshLikes);
      });
  }
  function renderLikes() {
    if (typeof closeSongMenus === 'function') closeSongMenus();
    var state = $('liked-state'), list = $('liked-list');
    $('liked-count').textContent = likedSongs.length + ' lagu';
    if (!likedSongs.length) {
      list.innerHTML = '';
      state.style.display = 'block';
      state.innerHTML = '<img class="liked-empty-art" src="assets/covers/liked-songs-default.png" alt=""><strong>Belum ada lagu yang disukai</strong>Lagu yang kamu sukai akan muncul di sini.<br><button type="button" class="song-btn primary" data-route="discover">Cari lagu di Discover</button>';
      return;
    }
    state.style.display = 'none';
    list.innerHTML = likedSongs.map(function (row, i) {
      var song = row.songs, cover = songCoverUrl(song);
      return '<li class="song-row"><div class="song-cover"><span class="song-cover-fallback">' + ICONS.note + '</span>' + (cover ? '<img src="' + esc(cover) + '" alt="" onerror="this.remove()">' : '') + '</div>' +
        '<div class="song-meta"><p class="song-title">' + esc(song.title) + '</p><p class="song-sub">' + esc(song.artist || song.owner_name || 'Pengguna Chiroot') + ' · Disukai ' + esc(fmtDate(row.added_at)) + '</p></div>' +
        '<div class="song-actions"><button type="button" class="song-btn primary" data-liked-play="' + i + '">' + ICONS.play + ' Putar</button><details class="song-menu"><summary class="song-btn" aria-label="Aksi lagu">⋯</summary><div class="song-menu-panel"><button type="button" data-add-source="liked" data-add-index="' + i + '">＋ Tambah ke playlist</button><button type="button" data-like-source="liked" data-like-index="' + i + '">♥ Hapus dari Liked Songs</button>' + (song.visibility === 'public' ? '<button type="button" data-share-liked="' + i + '">Salin link lagu</button>' : '') + '</div></details></div></li>';
    }).join('');
  }
  function toggleLike(song) {
    if (!authed()) { showToast('Login untuk menyukai lagu.'); return; }
    var owner = uid();
    var path = '/rest/v1/song_likes?user_id=eq.' + encodeURIComponent(owner) + '&song_id=eq.' + encodeURIComponent(song.id);
    caApiCall(path + '&select=song_id', 'GET').then(function (rows) {
      if (!authed() || uid() !== owner) throw new Error('Akun telah berubah.');
      return rows && rows.length ? caApiCall(path, 'DELETE').then(function () { return false; }) :
        caApiCall('/rest/v1/song_likes', 'POST', { user_id: owner, song_id: song.id }).then(function () { return true; });
    }).then(function (liked) {
      if (uid() === owner && likeStateOwner === owner) { if (liked) likedIds[song.id] = true; else delete likedIds[song.id]; updateLikeLabels(); }
      showToast(liked ? 'Ditambahkan ke Liked Songs ✓' : 'Dihapus dari Liked Songs');
      if (currentRoute() === 'liked' && likesOwner === owner) refreshLikes();
    }).catch(function (err) { showToast('Gagal menyimpan: ' + (err.message || err)); });
  }
  function closeSongMenus(except) {
    if (activeSongPanel && activeSongMenu !== except) {
      activeSongPanel.classList.remove('song-menu-floating');
      activeSongPanel.style.position = '';
      activeSongPanel.style.left = '';
      activeSongPanel.style.top = '';
      activeSongPanel.style.right = '';
      if (activeSongMenu && activeSongMenu.isConnected) {
        activeSongMenu.appendChild(activeSongPanel);
        activeSongMenu.open = false;
        var prevSummary = activeSongMenu.querySelector('summary');
        if (prevSummary) prevSummary.setAttribute('aria-expanded', 'false');
      } else if (activeSongPanel.parentNode) {
        activeSongPanel.parentNode.removeChild(activeSongPanel);
      }
      activeSongPanel = null;
      activeSongMenu = null;
    }
    document.querySelectorAll('details.song-menu[open]').forEach(function (menu) {
      if (menu !== except) {
        menu.open = false;
        var s = menu.querySelector('summary');
        if (s) s.setAttribute('aria-expanded', 'false');
      }
    });
  }
  var activeSongMenu = null;
  var activeSongPanel = null;
  window.__chirootCloseSongMenus = closeSongMenus;
  function positionSongMenu() {
    if (!activeSongMenu || !activeSongPanel) return;
    if (!activeSongMenu.isConnected) { closeSongMenus(); return; }
    var summary = activeSongMenu.querySelector('summary');
    if (!summary) { closeSongMenus(); return; }
    var anchor = summary.getBoundingClientRect();
    if (!anchor.width && !anchor.height) { closeSongMenus(); return; }
    var scroller = activeSongMenu.closest('.playlist-wrap');
    if (scroller) {
      var sb = scroller.getBoundingClientRect();
      if (anchor.bottom < sb.top + 4 || anchor.top > sb.bottom - 4) { closeSongMenus(); return; }
    }
    var vw = (document.documentElement && document.documentElement.clientWidth) || window.innerWidth;
    var vh = window.innerHeight;
    if (anchor.bottom < 0 || anchor.top > vh) { closeSongMenus(); return; }
    activeSongPanel.style.left = '0px';
    activeSongPanel.style.top = '0px';
    var rect = activeSongPanel.getBoundingClientRect();
    var safeBottom = vh - 8;
    ['persistent-player', 'app-bottomnav'].forEach(function (key) {
      var bar = document.getElementById(key) || document.querySelector('.' + key);
      if (!bar || bar.hidden || window.getComputedStyle(bar).display === 'none') return;
      var br = bar.getBoundingClientRect();
      if (br.height > 0 && br.top > vh * 0.5 && br.top - 8 < safeBottom) safeBottom = br.top - 8;
    });
    var cmpMini = document.querySelector('#chiroot-mobile-player .cmp-mini');
    if (cmpMini && window.getComputedStyle(cmpMini).display !== 'none' && window.getComputedStyle(cmpMini).pointerEvents !== 'none') {
      var mr = cmpMini.getBoundingClientRect();
      if (mr.height > 0 && mr.top > vh * 0.45 && mr.top - 8 < safeBottom) safeBottom = mr.top - 8;
    }
    var left = anchor.right - rect.width;
    if (left < 8) left = anchor.left;
    left = Math.max(8, Math.min(vw - rect.width - 8, left));
    var belowTop = anchor.bottom + 6;
    var aboveTop = anchor.top - rect.height - 6;
    var top = belowTop;
    if (belowTop + rect.height > safeBottom && aboveTop >= 8) {
      top = aboveTop;
    } else if (belowTop + rect.height > vh - 8) {
      top = Math.max(8, vh - 8 - rect.height);
    }
    activeSongPanel.style.left = Math.round(left) + 'px';
    activeSongPanel.style.top = Math.round(top) + 'px';
  }
  function openSongMenu(menu, summary) {
    var panel = (activeSongMenu === menu && activeSongPanel) ? activeSongPanel : menu.querySelector('.song-menu-panel');
    if (!panel) return;
    closeSongMenus();
    updateLikeLabels();
    activeSongMenu = menu;
    activeSongPanel = panel;
    menu.open = true;
    summary.setAttribute('aria-expanded', 'true');
    panel.classList.add('song-menu-floating');
    panel.style.position = 'fixed';
    panel.style.right = 'auto';
    document.body.appendChild(panel);
    positionSongMenu();
  }
  document.addEventListener('click', function (e) {
    if (!activeSongPanel) return;
    var panelBtn = e.target.closest('.song-menu-panel button');
    if (panelBtn && activeSongPanel.contains(panelBtn)) {
      var ownerMenu = activeSongMenu;
      closeSongMenus();
      if (ownerMenu && ownerMenu.isConnected) {
        var s = ownerMenu.querySelector('summary');
        if (s) { try { s.focus({ preventScroll: true }); } catch (err) { s.focus(); } }
      }
    }
  }, true);
  document.addEventListener('click', function (e) {
    var summary = e.target.closest('.song-menu summary');
    if (summary) {
      e.preventDefault();
      var menu = summary.parentNode;
      if (activeSongMenu === menu) closeSongMenus();
      else openSongMenu(menu, summary);
      return;
    }
    if (!e.target.closest('.song-menu') && !(activeSongPanel && activeSongPanel.contains(e.target))) {
      closeSongMenus();
    }
    var button = e.target.closest('[data-like-source]');
    if (button) {
      var i = Number(button.dataset.likeIndex), source = button.dataset.likeSource;
      var song = source === 'discover' ? discState.items[i] : source === 'mine' ? songsCache[i] : source === 'playlist' ? detailSongs[i] && detailSongs[i].songs : likedSongs[i] && likedSongs[i].songs;
      closeSongMenus();
      if (song) toggleLike(song);
    }
    var playButton = e.target.closest('[data-liked-play]');
    if (playButton && likedSongs[Number(playButton.dataset.likedPlay)]) playSong(likedSongs[Number(playButton.dataset.likedPlay)].songs);
  });
  window.addEventListener('scroll', function (e) {
    if (!activeSongPanel || e.target === activeSongPanel) return;
    positionSongMenu();
  }, true);
  window.addEventListener('resize', function () {
    if (activeSongPanel) positionSongMenu();
  });
  document.addEventListener('input', function () {
    if (activeSongPanel) window.requestAnimationFrame(positionSongMenu);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      var open = activeSongMenu || document.querySelector('details.song-menu[open]');
      if (open) {
        var summary = open.querySelector('summary');
        closeSongMenus();
        if (summary) { try { summary.focus({ preventScroll: true }); } catch (err) { summary.focus(); } }
      }
    }
  });

  /* Track yang sedang ditampilkan pemutar. Saat mode easter egg aktif, turntable
     menampilkan Secret Track — bukan tracks[currentIndex] — jadi semua aksi pemutar
     (like/playlist/share/label) harus menarget track yang tampil. */
  function displayedPlayerTrack() {
    try {
      if (typeof isEggActive !== 'undefined' && isEggActive && typeof activeEggTrack !== 'undefined' && activeEggTrack) return activeEggTrack;
    } catch (e) {}
    return (tracks && tracks[currentIndex]) || null;
  }

  /* Desktop bar uses the same legacy audio element and queue as the main player. */
  (function () {
    var bar = $('persistent-player'), seek = $('persistent-seek'), volume = $('persistent-volume');
    function sync() {
      var track = displayedPlayerTrack();
      var active = !!(track && audio.getAttribute('src'));
      bar.hidden = !active;
      document.body.classList.toggle('has-persistent-player', active);
      if (!active) return;
      $('persistent-like').hidden = false;
      updateLikeLabels();
      $('persistent-title').textContent = track.title || 'Tanpa judul';
      $('persistent-artist').textContent = track.artist || 'Pengguna Chiroot';
      var cover = $('persistent-cover');
      if (track.cover) { if (cover.getAttribute('src') !== track.cover) cover.src = track.cover; cover.hidden = false; }
      else { cover.removeAttribute('src'); cover.hidden = true; }
      $('persistent-play').textContent = audio.paused ? '▶' : '❚❚';
      $('persistent-play').setAttribute('aria-label', audio.paused ? 'Putar' : 'Jeda');
      var duration = Number.isFinite(audio.duration) ? audio.duration : 0;
      $('persistent-time').textContent = fmtDur(audio.currentTime) || '0:00';
      $('persistent-duration').textContent = fmtDur(duration) || '0:00';
      seek.disabled = !duration;
      if (document.activeElement !== seek) seek.value = duration ? audio.currentTime / duration * 100 : 0;
      if (document.activeElement !== volume) volume.value = audio.volume;
    }
    $('persistent-like').addEventListener('click', function () { doTrackAction(displayedPlayerTrack(), 'like'); });
    $('persistent-play').addEventListener('click', function () { if (audio.paused) play(); else pause(); });
    $('persistent-prev').addEventListener('click', function () { prevTrack(); });
    $('persistent-next').addEventListener('click', function () { nextTrack(); });
    seek.addEventListener('input', function () { if (Number.isFinite(audio.duration)) audio.currentTime = audio.duration * Number(seek.value) / 100; });
    volume.addEventListener('input', function () { audio.volume = Number(volume.value); });
    ['loadstart', 'loadedmetadata', 'timeupdate', 'play', 'pause', 'ended', 'emptied', 'volumechange', 'error'].forEach(function (event) { audio.addEventListener(event, sync); });
    audio.addEventListener('error', function () { if (audio.getAttribute('src')) showToast('Audio tidak tersedia. Coba lagi.'); });
    sync();
  })();

  /* Playlists: song rows remain governed by their own RLS in nested reads. */
  var PLAYLISTS = '/rest/v1/playlists';
  var PL_SELECT = 'id,owner_id,name,visibility,creator_name,creator_image,cover_path,created_at,updated_at,playlist_items(id,position,added_at,song_id,songs(' + SONG_SELECT + '))';
  var myPlaylists = [], publicPlaylists = [], detailPlaylist = null, detailSongs = [];
  var detailMembers = [], detailContributors = {}, detailRole = '', detailIsOwner = false, detailLoadedAccount = '';
  var playlistRequest = 0, publicRequest = 0, detailRequest = 0, pickerRequest = 0;
  var pickerSong = null, editPlaylist = null, createFromPicker = false;
  var playlistDialog = $('playlist-dialog'), pickerDialog = $('playlist-picker'), shareDialog = $('playlist-share-dialog'), coverDialog = $('playlist-cover-dialog');
  var moveTrackChain = Promise.resolve();
  var lastErrorToastMsg = '', lastErrorToastAt = 0;
  var ERROR_TOAST_DEDUPE_MS = 1500;

  var USER_ERROR_MESSAGES = {
    move: 'Gagal mengubah urutan lagu. Silakan coba lagi.',
    network: 'Koneksi bermasalah. Periksa internet dan coba lagi.',
    permission: 'Kamu tidak memiliki izin untuk melakukan tindakan ini.',
    song_not_found: 'Lagu tidak ditemukan atau sudah dihapus.',
    playlist_unavailable: 'Playlist tidak dapat diakses saat ini.',
    unexpected: 'Terjadi kesalahan. Silakan coba lagi nanti.',
    duplicate_song: 'Lagu ini sudah ada di playlist.'
  };

  function logDeveloperError(context, err) {
    if (!err) return;
    try {
      if (typeof console !== 'undefined' && console && typeof console.error === 'function') {
        console.error('[Chiroot' + (context ? ':' + context : '') + ']', err);
      }
    } catch (e) {}
  }

  function isTechnicalErrorText(text) {
    var s = String(text || '').trim();
    if (!s) return true;
    if (/^[a-z0-9]+(_[a-z0-9]+)+$/i.test(s)) return true;
    return /(\bpublic\.|\bauth\.|\bpg_|\bpgrst\d*\b|schema\s+cache|could\s+not\s+find\s+the\s+function|playlist_[a-z_]+|qr_login_[a-z_]+|\bp_(item_id|new_position|playlist_id|song_id|cover_path|token|session_id|scan_code|owner_id|user_id)\b|\bsql\b|\bplpgsql\b|\bpostgres|\bpostgrest\b|\bsupabase\b|\brelation\b|\bcolumn\b|\bconstraint\b|duplicate\s+key|violates\s+|syntax\s+error|\bstack\b|\bat\s+\S+\s*\(|\b(type|reference|range|syntax|uri|eval)error\b|\bhttp\s*[45]\d\d\b|\bstatus\s*code\b|\bjson\b|unexpected\s+token|\bnull\b|\bundefined\b|\bnan\b|\bexception\b|\berrcode\b|\b(23505|23503|42501|42883|42p01|p0001)\b|\/rest\/v1\/|\/storage\/v1\/|\buuid\b|\bbigint\b|\bselect\s+|\binsert\s+into\b|\bupdate\s+\S+\s+set\b|\bdelete\s+from\b)/i.test(s);
  }

  function friendlyErrorMessage(err, context) {
    var rawMsg = '';
    var code = '';
    var status = 0;
    var errName = '';
    if (typeof err === 'string') {
      rawMsg = err;
    } else if (err && typeof err === 'object') {
      rawMsg = String(err.error || err.message || err.details || err.hint || '');
      code = String(err.code || err.error_code || '');
      status = Number(err.status || err.statusCode || 0) || 0;
      errName = String(err.name || '');
    }
    var combined = (code + ' ' + rawMsg + ' ' + errName).trim();

    if (errName === 'AbortError' || errName === 'TimeoutError' ||
        status === 502 || status === 503 || status === 504 ||
        /\b(network|networkerror|failed\s+to\s+fetch|fetch\s+failed|load\s+failed|net::|offline|timed?\s*out|abort|econnrefused|econnreset|enotfound|etimedout|socket|tidak\s+bisa\s+terhubung|koneksi\s+bermasalah|periksa\s+koneksi|periksa\s+internet|masalah\s+jaringan)\b/i.test(combined)) {
      return USER_ERROR_MESSAGES.network;
    }

    if (status === 401 || status === 403 ||
        /^(42501|28000|28P01|PGRST301|PGRST302)$/i.test(code) ||
        /\b(not_member|not_owner|not_authenticated|forbidden|unauthorized|permission\s+denied|insufficient_privilege|row-level\s+security|\brls\b|akses\s+ditolak|tidak\s+memiliki\s+izin|bukan\s+anggota|bukan\s+pemilik|bukan\s+milikmu|http\s*401|http\s*403|42501)\b/i.test(combined)) {
      return USER_ERROR_MESSAGES.permission;
    }

    if (/\b(playlist_not_found|playlist_unavailable|playlist\s+not\s+found|playlist\s+unavailable|playlist\s+tidak\s+ditemukan|playlist\s+tidak\s+tersedia|playlist\s+tidak\s+dapat\s+diakses)\b/i.test(combined) ||
        (context === 'playlist' && (status === 404 || /\b(not_found|pgrst116|http\s*404|unavailable)\b/i.test(combined)))) {
      return USER_ERROR_MESSAGES.playlist_unavailable;
    }

    if (/\b(song_not_found|item_not_found|track_not_found|song\s+not\s+found|item\s+not\s+found|lagu\s+tidak\s+ditemukan|lagu\s+tidak\s+tersedia|lagu\s+sudah\s+dihapus)\b/i.test(combined) ||
        ((status === 404 || /\b(not_found|pgrst116|http\s*404|no\s+rows)\b/i.test(combined)) &&
         !/\b(function|schema\s+cache|playlist)\b/i.test(combined))) {
      return USER_ERROR_MESSAGES.song_not_found;
    }

    if (context === 'add_song' && /\b(duplicate|unique|23505|sudah\s+ada)\b/i.test(combined)) {
      return USER_ERROR_MESSAGES.duplicate_song;
    }

    if (/\b(unexpected_error|unexpected\s+error|internal\s+server\s+error|terjadi\s+kesalahan)\b/i.test(combined)) {
      return USER_ERROR_MESSAGES.unexpected;
    }

    if (context === 'move' ||
        /\b(playlist_update_item|invalid_position|move_failed|failed\s+to\s+move|menggeser\s+lagu|mengubah\s+urutan\s+lagu|urutan\s+lagu|reorder)\b/i.test(combined)) {
      return USER_ERROR_MESSAGES.move;
    }

    if (context === 'playlist') {
      return USER_ERROR_MESSAGES.playlist_unavailable;
    }

    var trimmed = rawMsg.trim();
    if (trimmed && !isTechnicalErrorText(trimmed) &&
        /\b(login|masuk|akun|lagu|playlist|format|ukuran|publikasikan|tersimpan|kosong|berhasil)\b/i.test(trimmed) &&
        !/\b(error|failed|could\s+not|cannot|unable|invalid|exception|warning)\b/i.test(trimmed)) {
      return trimmed;
    }

    return USER_ERROR_MESSAGES.unexpected;
  }

  function resetErrorNotifications() {
    lastErrorToastMsg = '';
    lastErrorToastAt = 0;
  }

  function notifyFriendlyError(err, context) {
    logDeveloperError(context, err);
    var msg = friendlyErrorMessage(err, context);
    var now = Date.now();
    var toastEl = (typeof document !== 'undefined' && document && typeof document.getElementById === 'function')
      ? document.getElementById('doodle-toast')
      : null;
    var toastVisible = !!(toastEl && toastEl.textContent === msg && toastEl.style && toastEl.style.opacity === '1');
    if (toastVisible || (msg === lastErrorToastMsg && (now - lastErrorToastAt) < ERROR_TOAST_DEDUPE_MS)) {
      return msg;
    }
    lastErrorToastMsg = msg;
    lastErrorToastAt = now;
    if (typeof showToast === 'function') showToast(msg);
    return msg;
  }

  function sortItems(items) {
    return (items || []).filter(function (x) { return x.songs; }).sort(function (a, b) { return a.position - b.position || String(a.added_at).localeCompare(String(b.added_at)); });
  }

  /* ---------- Collaborative playlist helpers ---------- */
  /* Cover path stored on the playlist row resolves against the crate bucket
     (same public-URL pattern as profile pictures and crate assets). */
  function playlistCoverUrl(p) {
    var path = String((p && p.cover_path) || '');
    if (!path) return null;
    if (isHttpUrl(path)) return path;
    return storageUrl('chiroot-crate', path);
  }

  function crownSvg() {
    return '<svg class="pl-crown" viewBox="0 0 24 24" fill="currentColor" aria-label="Pemilik" role="img"><path d="M2.5 18.5h19l-1.6-9.2-4.3 3.4-3.4-5.6-3.4 5.6-4.3-3.4z" opacity="0.95"/><rect x="2.5" y="18.8" width="19" height="2.4" rx="1" opacity="0.95"/></svg>';
  }

  function avatarInner(m) {
    var name = String((m && m.display_name) || 'Pengguna Chiroot');
    return m && m.pfp ? '<img src="' + esc(m.pfp) + '" alt="">' : '<span class="pl-avatar-fallback">' + esc(initials(name)) + '</span>';
  }

  function memberAvatarHtml(m) {
    var inner = avatarInner(m);
    if (m && m.role === 'owner') return '<span class="pl-member-avatar is-owner">' + inner + crownSvg() + '</span>';
    return '<span class="pl-member-avatar">' + inner + '</span>';
  }

  /* Limited avatars beside the cover + "+N" indicator for large groups. */
  function membersHtml(members) {
    var list = members || [];
    if (!list.length) return '';
    var shown = list.slice(0, 4);
    var rest = list.length - shown.length;
    return '<div class="pl-members">' + shown.map(memberAvatarHtml).join('') +
      (rest > 0 ? '<span class="pl-member-more" title="' + (list.length - shown.length) + ' anggota lain">+' + rest + '</span>' : '') +
      '</div>';
  }

  function sharePlaylistUrl(token) {
    try { return new URL('join.html?token=' + encodeURIComponent(token), window.location.href).toString(); }
    catch (e) { return window.location.origin + '/join.html?token=' + encodeURIComponent(token); }
  }

  function fmtExpiry(iso) {
    try {
      return new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (e) { return ''; }
  }

  function contributorName(contributors, userId) {
    var c = contributors && contributors[userId];
    if (!c) return '';
    return String(c.display_name || 'Pengguna Chiroot');
  }

  function contributorAvatar(contributors, userId) {
    var c = contributors && contributors[userId];
    if (!c) return '';
    return '<span class="pl-contributor">' + (c.pfp ? '<img src="' + esc(c.pfp) + '" alt="">' : '<span class="pl-avatar-fallback sm">' + esc(initials(c.display_name)) + '</span>') + '<span>' + esc(c.display_name || 'Pengguna Chiroot') + '</span></span>';
  }

  function canEditTracks() { return detailRole === 'owner' || detailRole === 'member'; }

  function playlistId() {
    var rawHash = String(window.location.hash || '').replace(/^#\/?/, '');
    if (!rawHash && detailPlaylist && detailPlaylist.id) {
      var fallbackId = String(detailPlaylist.id);
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fallbackId) ? fallbackId : '';
    }
    var id = rawHash.split('/')[1] || '';
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : '';
  }

  var confirmedOrderByPlaylist = {};
  var lastFetchedSigByPlaylist = {};

  function playlistItemsSignature(items) {
    return sortItems(items).map(function (r) { return String(r.id) + ':' + String(r.position); }).join('|');
  }

  function resolvePlaylistSongs(playlistIdVal, rawItems) {
    var sorted = sortItems(rawItems);
    if (!playlistIdVal) return sorted;
    var rawSig = playlistItemsSignature(rawItems);
    var prevSig = lastFetchedSigByPlaylist[playlistIdVal];
    lastFetchedSigByPlaylist[playlistIdVal] = rawSig;
    var savedOrder = confirmedOrderByPlaylist[playlistIdVal];
    if (!savedOrder) return sorted;
    if (prevSig && rawSig !== prevSig) {
      delete confirmedOrderByPlaylist[playlistIdVal];
      return sorted;
    }
    if (savedOrder.length !== sorted.length) {
      delete confirmedOrderByPlaylist[playlistIdVal];
      return sorted;
    }
    var byId = {};
    sorted.forEach(function (row) { byId[row.id] = row; });
    var reordered = [];
    for (var i = 0; i < savedOrder.length; i++) {
      var item = byId[savedOrder[i]];
      if (!item) {
        delete confirmedOrderByPlaylist[playlistIdVal];
        return sorted;
      }
      item.position = i + 1;
      reordered.push(item);
    }
    return reordered;
  }

  function applyLocalTrackMove(fromIdx, toIdx) {
    if (!Array.isArray(detailSongs)) return;
    if (fromIdx < 0 || fromIdx >= detailSongs.length || toIdx < 0 || toIdx >= detailSongs.length || fromIdx === toIdx) return;
    var pid = detailPlaylist && detailPlaylist.id;
    if (pid && detailPlaylist && Array.isArray(detailPlaylist.playlist_items) && !lastFetchedSigByPlaylist[pid]) {
      lastFetchedSigByPlaylist[pid] = playlistItemsSignature(detailPlaylist.playlist_items);
    }
    var moved = detailSongs.splice(fromIdx, 1)[0];
    detailSongs.splice(toIdx, 0, moved);
    for (var i = 0; i < detailSongs.length; i++) {
      detailSongs[i].position = i + 1;
    }
    if (detailPlaylist && Array.isArray(detailPlaylist.playlist_items)) {
      var posById = {};
      for (var j = 0; j < detailSongs.length; j++) {
        posById[detailSongs[j].id] = j + 1;
      }
      detailPlaylist.playlist_items.forEach(function (item) {
        if (item && Object.prototype.hasOwnProperty.call(posById, item.id)) {
          item.position = posById[item.id];
        }
      });
      if (pid) {
        lastFetchedSigByPlaylist[pid] = playlistItemsSignature(detailPlaylist.playlist_items);
      }
    }
    if (pid) {
      confirmedOrderByPlaylist[pid] = detailSongs.map(function (r) { return r.id; });
    }
  }

  function cards(rows) {
    return rows.map(function (p) {
      var items = sortItems(p.playlist_items), cover = p.cover_path ? playlistCoverUrl(p) : (items.length && songCoverUrl(items[0].songs));
      return '<button type="button" class="collection-card" data-open-playlist="' + esc(p.id) + '">' +
        '<span class="collection-art">' + (cover ? '<img src="' + esc(cover) + '" alt="" loading="lazy">' : '<span aria-hidden="true">♫</span>') + '</span>' +
        '<strong>' + esc(p.name) + '</strong><span>' + esc(p.creator_name || 'Pengguna Chiroot') + ' · ' + items.length + ' lagu</span></button>';
    }).join('');
  }
  /* Kartu "Liked Songs" dipin di atas daftar playlist — ini SYSTEM PLAYLIST:
     tidak membuat record di tabel playlists, isinya turunan langsung dari
     song_likes sehingga tetap privat per pengguna dan otomatis mengikuti like. */
  function likedPlaylistCard() {
    var count = Object.keys(likedIds || {}).length;
    var sub = 'Koleksi pribadi · ' + (count ? count + ' lagu' : 'belum ada lagu');
    return '<button type="button" class="collection-card liked-card" data-open-liked="1">' +
      '<span class="collection-art"><img src="assets/covers/liked-songs-default.png" alt="" loading="lazy"></span>' +
      '<strong>Liked Songs</strong><span>' + esc(sub) + '</span></button>';
  }

  function refreshMyPlaylists() {
    var state = $('my-playlists-state'), list = $('my-playlists-list'), owner = authed() ? uid() : '';
    var request = ++playlistRequest; list.innerHTML = '';
    if (!owner) { state.style.display = ''; state.innerHTML = '<strong>Login untuk membuat playlist</strong>Playlist disimpan di akunmu.'; return Promise.resolve(); }
    state.style.display = ''; state.innerHTML = '<span class="crd-spin"></span><br>Memuat playlist…';
    return caApiCall(PLAYLISTS + '?select=' + PL_SELECT + '&owner_id=eq.' + encodeURIComponent(owner) + '&order=created_at.desc,id.desc', 'GET').then(function (rows) {
      if (request !== playlistRequest || !authed() || uid() !== owner) return;
      myPlaylists = rows || [];
      // Kartu Liked Songs selalu ada; pesan kosong hanya bila tidak ada playlist buatan.
      var empty = myPlaylists.length ? '' : '<div class="collection-empty">Belum ada playlist buatanmu — tekan “+ Buat playlist”.</div>';
      list.innerHTML = likedPlaylistCard() + cards(myPlaylists) + empty;
      state.style.display = 'none'; state.innerHTML = '';
    }).catch(function (err) {
      logDeveloperError('refreshMyPlaylists', err);
      if (request === playlistRequest) {
        state.style.display = '';
        state.textContent = friendlyErrorMessage(err, 'playlist');
      }
    });
  }
  function refreshPublicPlaylists() {
    var state = $('public-playlist-state'), list = $('public-playlist-list');
    var q = cleanSearch($('discover-playlist-search').value), sort = $('discover-playlist-sort').value;
    var request = ++publicRequest, order = sort === 'oldest' ? 'created_at.asc,id.asc' : sort === 'name' ? 'name.asc,id.asc' : 'created_at.desc,id.desc';
    var path = PLAYLISTS + '?select=' + PL_SELECT + '&visibility=eq.public&order=' + order;
    if (q) path += '&or=(name.ilike.*' + encodeURIComponent(q) + '*,creator_name.ilike.*' + encodeURIComponent(q) + '*)';
    state.style.display = ''; state.innerHTML = '<span class="crd-spin"></span><br>Memuat playlist publik…'; list.innerHTML = '';
    return publicApi(path).then(function (rows) {
      if (request !== publicRequest) return;
      publicPlaylists = rows || []; list.innerHTML = cards(publicPlaylists);
      state.style.display = publicPlaylists.length ? 'none' : '';
      state.innerHTML = publicPlaylists.length ? '' : (q ? '<strong>Tidak ada hasil</strong>Coba kata kunci lain.' : '<strong>Belum ada playlist publik</strong>Playlist publik akan muncul di sini.');
    }).catch(function (err) {
      logDeveloperError('refreshPublicPlaylists', err);
      if (request === publicRequest) {
        state.style.display = '';
        state.textContent = friendlyErrorMessage(err, 'playlist');
      }
    });
  }
  function refreshPlaylistDetail() {
    var id = playlistId(), state = $('playlist-detail-state'), detail = $('playlist-detail'), list = $('playlist-tracks'), request = ++detailRequest, account = authed() ? uid() : '';
    var sameContext = !!(detailPlaylist && detailPlaylist.id === id && detailLoadedAccount === account);
    if (!id) {
      detailPlaylist = null; detailSongs = []; detailMembers = []; detailContributors = {}; detailRole = ''; detailIsOwner = false; detailLoadedAccount = '';
      detail.innerHTML = ''; list.innerHTML = ''; state.style.display = '';
      state.textContent = 'Playlist tidak ditemukan.';
      return Promise.resolve();
    }
    if (!sameContext) {
      detailPlaylist = null; detailSongs = []; detailMembers = []; detailContributors = {}; detailRole = ''; detailIsOwner = false; detailLoadedAccount = account;
      detail.innerHTML = ''; list.innerHTML = ''; state.style.display = '';
      state.innerHTML = '<span class="crd-spin"></span><br>Memuat playlist…';
    }
    return publicApi(PLAYLISTS + '?select=' + PL_SELECT + '&id=eq.' + encodeURIComponent(id)).then(function (rows) {
      if (request !== detailRequest || playlistId() !== id || (authed() ? uid() : '') !== account) return;
      var p = rows && rows[0];
      if (!p) {
        detailPlaylist = null; detailSongs = []; detailMembers = []; detailContributors = {}; detailRole = ''; detailIsOwner = false; detailLoadedAccount = '';
        detail.innerHTML = ''; list.innerHTML = ''; state.style.display = '';
        state.textContent = 'Playlist tidak ditemukan atau bersifat privat.';
        return;
      }
      detailLoadedAccount = account;
      detailPlaylist = p;
      detailSongs = resolvePlaylistSongs(p.id, p.playlist_items);
      /* Render the track list immediately from the playlist row so the view is
         never blank; the collaborative header (members, role) is hydrated from
         the server right after and the head is re-rendered in place. */
      detailIsOwner = authed() && p.owner_id === uid();
      detailRole = detailIsOwner ? 'owner' : (sameContext && detailRole === 'member' && authed() ? 'member' : '');
      renderPlaylistDetail(p);
      return hydratePlaylistDetail(p, request);
    }).catch(function (err) {
      logDeveloperError('refreshPlaylistDetail', err);
      if (request === detailRequest) {
        detail.innerHTML = ''; list.innerHTML = ''; state.style.display = '';
        state.textContent = friendlyErrorMessage(err, 'playlist');
      }
    });
  }

  /* Server-side hydration of the collaborative header: current owner display
     name/picture from profiles, the member list, the caller's role, and the
     contributor map for track annotations. Falls back to the (sync-triggered)
     playlist row when an RPC is unavailable. */
  function hydratePlaylistDetail(p, request) {
    if (!authed()) return Promise.resolve();
    return caApiCall('/rest/v1/rpc/playlist_detail_info', 'POST', { p_playlist_id: p.id }).then(function (info) {
      if (request !== detailRequest) return;
      if (info && !Array.isArray(info) && info.ok) {
        detailMembers = info.members || [];
        detailRole = info.my_role || '';
        detailIsOwner = !!info.is_owner;
        if (info.cover_path) p.cover_path = info.cover_path;
      }
      return caApiCall('/rest/v1/rpc/playlist_contributors', 'POST', { p_playlist_id: p.id });
    }).then(function (cres) {
      if (request !== detailRequest) return;
      if (cres && !Array.isArray(cres) && cres.ok) {
        var map = {};
        (cres.contributors || []).forEach(function (c) { map[c.user_id] = c; });
        detailContributors = map;
      }
      renderPlaylistDetail(p);
    }).catch(function () { /* keep the sync-rendered view on RPC failure */ });
  }

  function renderPlaylistDetail(p) {
    var state = $('playlist-detail-state'), detail = $('playlist-detail'), list = $('playlist-tracks');
    state.style.display = 'none';
    var mine = detailIsOwner;
    var cover = p.cover_path ? playlistCoverUrl(p) : (detailSongs.length && songCoverUrl(detailSongs[0].songs));
    var owner = detailMembers.length ? detailMembers[0] : null;
    var ownerName = (owner && owner.display_name) || p.creator_name || 'Pengguna Chiroot';
    var ownerImage = (owner && owner.pfp) || p.creator_image || '';
    var collab = detailMembers.length > 1 || detailRole === 'member';
    var memberCount = detailMembers.length ? detailMembers.length + ' anggota' : detailSongs.length + ' lagu';
    detail.innerHTML = '<div class="collection-detail-head"><div class="collection-detail-art' + (mine ? ' is-editable' : '') + '" data-cover-slot>' + (cover ? '<img src="' + esc(cover) + '" alt="">' : '♫') + (mine ? '<button type="button" class="pl-cover-edit" data-cover-edit title="Ganti cover" aria-label="Ganti cover">✎</button>' : '') + '</div><div><p class="app-view-sub">' + (p.visibility === 'public' ? 'Playlist publik' : 'Playlist privat') + (collab ? ' · Playlist kolaboratif' : '') + '</p><h2 class="app-view-title">' + esc(p.name) + '</h2><p class="pl-owner-line">' + (ownerImage ? '<img class="collection-avatar" src="' + esc(ownerImage) + '" alt=""> ' : '') + '<strong>' + esc(ownerName) + '</strong>' + (detailRole === 'owner' ? ' <span class="pl-owner-tag">Pemilik</span>' : '') + ' · ' + esc(memberCount) + '</p>' + membersHtml(detailMembers) + '<div class="collection-detail-actions"><button class="song-btn primary" data-playlist-playall>▶ Putar semua</button><button class="song-btn" data-playlist-shuffle>⤨ Acak</button><button class="song-btn" data-playlist-add>＋ Tambah lagu</button>' + (mine ? '<button class="song-btn" data-playlist-share>🔗 Bagikan</button>' : '') + (mine ? '<button class="song-btn" data-playlist-edit>Ubah</button><button class="song-btn danger" data-playlist-delete>Hapus</button>' : '') + '</div></div></div>';
    if (typeof closeSongMenus === 'function') closeSongMenus();
    if (!detailSongs.length) { list.innerHTML = '<li class="crd-state"><strong>Playlist masih kosong</strong>Tambahkan lagu dari Songs atau Discover.</li>'; return; }
    var lastIndex = detailSongs.length - 1;
    list.innerHTML = detailSongs.map(function (row, i) {
      var song = row.songs, cover = songCoverUrl(song);
      var sub = esc(song.artist || song.owner_name || 'Pengguna Chiroot') + ' · Ditambahkan ' + esc(fmtDate(row.added_at));
      var contrib = contributorAvatar(detailContributors, row.added_by);
      if (contrib) sub += ' · ' + contrib;
      var dur = fmtDur(song.duration_seconds);
      var isFirst = i === 0, isLast = i === lastIndex;
      return '<li class="song-row"><div class="song-cover"><span class="song-cover-fallback">' + ICONS.note + '</span>' + (cover ? '<img src="' + esc(cover) + '" alt="">' : '') + '</div><div class="song-meta"><p class="song-title">' + esc(song.title) + '</p><p class="song-sub">' + sub + (dur ? ' · ' + esc(dur) : '') + '</p></div><div class="song-actions"><button type="button" class="song-btn primary" data-playlist-track="' + i + '">' + ICONS.play + ' Putar</button><details class="song-menu"><summary class="song-btn" aria-label="Aksi lagu">⋯</summary><div class="song-menu-panel"><button type="button" data-add-source="playlist" data-add-index="' + i + '">＋ Tambah ke playlist</button><button type="button" data-like-source="playlist" data-like-index="' + i + '">♡ Suka / batal suka</button>' + (song.visibility === 'public' ? '<button type="button" data-share-playlist-track="' + i + '">Salin link lagu</button>' : '') + (canEditTracks() ? '<button type="button" data-move-up="' + i + '" title="Geser ke atas"' + (isFirst ? ' disabled aria-disabled="true"' : '') + '>↑</button><button type="button" data-move-down="' + i + '" title="Geser ke bawah"' + (isLast ? ' disabled aria-disabled="true"' : '') + '>↓</button><button type="button" data-remove-playlist-track="' + i + '">Hapus dari playlist</button>' : '') + '</div></details></div></li>';
    }).join('');
    updateLikeLabels();
  }

  function performMoveTrack(idx, step) {
    if (!detailPlaylist || !detailPlaylist.id) {
      notifyFriendlyError({ error: 'playlist_unavailable' }, 'playlist');
      return Promise.resolve(false);
    }
    if (!authed() || !canEditTracks()) {
      notifyFriendlyError({ error: 'not_member' }, 'move');
      return Promise.resolve(false);
    }
    if (!Array.isArray(detailSongs) || !detailSongs.length) {
      return Promise.resolve(false);
    }
    if (idx < 0 || idx >= detailSongs.length) {
      return Promise.resolve(false);
    }
    var nextIdx = idx + step;
    if (nextIdx < 0 || nextIdx >= detailSongs.length) {
      return Promise.resolve(false);
    }
    var from = detailSongs[idx], to = detailSongs[nextIdx];
    if (!from || !from.id || !to) {
      notifyFriendlyError({ error: 'song_not_found' }, 'move');
      return Promise.resolve(false);
    }
    var targetPos = Number(to.position);
    var newPosition = (Number.isFinite(targetPos) && targetPos >= 1) ? Math.trunc(targetPos) : (nextIdx + 1);
    return caApiCall('/rest/v1/rpc/playlist_update_item', 'POST', {
      p_item_id: from.id,
      p_new_position: newPosition
    }).then(function (res) {
      if (res && typeof res === 'object' && !Array.isArray(res) && res.ok === false) {
        var rpcErr = new Error(res.error || 'move_failed');
        rpcErr.code = res.error || 'move_failed';
        throw rpcErr;
      }
      var curIdx = detailSongs.indexOf(from);
      if (curIdx === -1) {
        for (var i = 0; i < detailSongs.length; i++) {
          if (detailSongs[i] && detailSongs[i].id === from.id) { curIdx = i; break; }
        }
      }
      var destIdx = curIdx + step;
      if (curIdx !== -1 && destIdx >= 0 && destIdx < detailSongs.length) {
        applyLocalTrackMove(curIdx, destIdx);
        if (detailPlaylist) renderPlaylistDetail(detailPlaylist);
      }
      return refreshPlaylistDetail().then(function () { return true; });
    }).catch(function (err) {
      notifyFriendlyError(err, 'move');
      return false;
    });
  }

  function handleMoveTrack(idx, dir) {
    var index = Number(idx);
    var delta = Number(dir);
    if (!Number.isInteger(index) || !Number.isFinite(delta) || delta === 0) {
      return Promise.resolve(false);
    }
    var step = delta < 0 ? -1 : 1;
    var run = function () { return performMoveTrack(index, step); };
    var next = moveTrackChain.then(run, run);
    moveTrackChain = next.catch(function () {});
    return next;
  }
  function openPlaylistForm(p, fromPicker) {
    if (!authed()) { showToast('Login untuk membuat playlist.'); return; }
    editPlaylist = p || null; createFromPicker = !!fromPicker;
    if (pickerDialog.open) pickerDialog.close();
    $('playlist-dialog-title').textContent = p ? 'Ubah playlist' : 'Buat playlist';
    $('playlist-name').value = p ? p.name : '';
    $('playlist-visibility').value = p ? p.visibility : 'private';
    $('playlist-form-error').textContent = '';
    if (!playlistDialog.open) playlistDialog.showModal();
    $('playlist-name').focus();
  }
  /* ---- Share / invitation dialog ---- */
  function openShareDialog() {
    if (!detailPlaylist || !detailIsOwner) return;
    var prevToken = '';
    $('pl-share-name').textContent = detailPlaylist.name;
    $('pl-share-error').textContent = '';
    $('pl-share-url').value = 'Memuat…';
    $('pl-share-status').textContent = '';
    loadShareState(prevToken);
    if (!shareDialog.open) shareDialog.showModal();
  }
  function loadShareState(prevToken) {
    caApiCall('/rest/v1/rpc/playlist_generate_invitation', 'POST', { p_playlist_id: detailPlaylist.id }).then(function (res) {
      if (res && typeof res === 'object' && !Array.isArray(res) && res.ok === false) {
        var rpcErr = new Error(res.error || 'unexpected_error');
        rpcErr.code = res.error || 'unexpected_error';
        throw rpcErr;
      }
      prevToken = (res && res.token) || '';
      var url = sharePlaylistUrl(prevToken);
      $('pl-share-url').value = url;
      var info = (res && res.expires_at) ? res.expires_at : null;
      $('pl-share-status').textContent = info ? 'Tautan aktif selama 7 hari · kedaluwarsa ' + esc(fmtExpiry(info)) : '';
      $('pl-share-status').classList.toggle('pl-share-revokable', !res || res.revoked);
    }).catch(function (err) {
      logDeveloperError('loadShareState', err);
      $('pl-share-error').textContent = friendlyErrorMessage(err, 'share');
      $('pl-share-url').value = '';
    });
  }
  function revokeShare() {
    caApiCall('/rest/v1/rpc/playlist_revoke_invitation', 'POST', { p_playlist_id: detailPlaylist.id }).then(function (res) {
      if (res && typeof res === 'object' && !Array.isArray(res) && res.ok === false) {
        var rpcErr = new Error(res.error || 'unexpected_error');
        rpcErr.code = res.error || 'unexpected_error';
        throw rpcErr;
      }
      showToast('Tautan undangan diverifikasi, hanya owner yang dapat membagikan lagi');
      loadShareState();
    }).catch(function (err) { notifyFriendlyError(err, 'share'); });
  }

  /* ---- Cover dialog (owner only, mirrors the profile-picture pattern) ---- */
  function openCoverDialog() {
    if (!detailPlaylist || !detailIsOwner) return;
    $('pl-cover-error').textContent = '';
    $('pl-cover-file').value = '';
    $('pl-cover-remove').style.display = detailPlaylist.cover_path ? '' : 'none';
    if (!coverDialog.open) coverDialog.showModal();
  }
  function newPlaylistCoverRevision() {
    var cryptoApi = window.crypto;
    if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
      throw new Error('Browser tidak mendukung pembuatan cover yang aman.');
    }
    var bytes = new Uint8Array(16);
    cryptoApi.getRandomValues(bytes);
    var token = '';
    for (var i = 0; i < bytes.length; i++) token += bytes[i].toString(16).padStart(2, '0');
    return token;
  }
  function isPlaylistCoverPath(path, playlist) {
    if (typeof path !== 'string' || path.length > 256 || !playlist || !playlist.owner_id || !playlist.id) return false;
    var prefix = String(playlist.owner_id) + '/playlist-cover/' + String(playlist.id);
    if (path.slice(0, prefix.length) !== prefix) return false;
    return /^(_[a-z0-9]+)?\.(jpg|png)$/.test(path.slice(prefix.length));
  }
  function handleCoverFile(file) {
    if (!file || !detailPlaylist || !detailPlaylist.id || !detailPlaylist.owner_id) return;
    var okType = /^image\/(jpe?g|png)$/i.test(file.type);
    if (!okType) { $('pl-cover-error').textContent = 'Format harus JPG, JPEG, atau PNG.'; return; }
    if (file.size > 20 * 1024 * 1024) { $('pl-cover-error').textContent = 'Ukuran maksimal 20 MB.'; return; }
    /* Cover disimpan ke key owner/playlist yang tervalidasi di server.
       UUID acak 128-bit + upsert=false mencegah upload menimpa objek lama.
       Setelah disimpan, hanya RPC ok:true dengan cover_path persis yang
       dianggap commit. Bila hasil RPC gagal/ambigu, jangan hapus objek apa pun:
       server mungkin sudah commit sebelum respons jaringan hilang. */
    var ext = /png/i.test(file.type) ? 'png' : 'jpg';
    var rev;
    try { rev = newPlaylistCoverRevision(); }
    catch (err) { $('pl-cover-error').textContent = err.message || 'Cover tidak dapat dibuat.'; return; }
    var path = detailPlaylist.owner_id + '/playlist-cover/' + detailPlaylist.id + '_' + rev + '.' + ext;
    var previousPath = detailPlaylist.cover_path || '';
    var uploadedByThisAttempt = false;
    $('pl-cover-error').textContent = 'Menyimpan cover…';
    caStorageUpload(path, file, file.type, false, true).then(function () {
      uploadedByThisAttempt = true;
      return caApiCall('/rest/v1/rpc/playlist_set_cover', 'POST', { p_playlist_id: detailPlaylist.id, p_cover_path: path });
    }).then(function (result) {
      // This RPC explicitly returns ok:false before updating the row. Only in
      // that confirmed case is it safe to clean up an upload this attempt
      // completed. A transport error or malformed response may follow a commit.
      if (result && result.ok === false) {
        if (uploadedByThisAttempt) caStorageDelete(path).catch(function () { });
        throw new Error(result.error || 'cover_update_rejected');
      }
      // A mismatched/missing returned key is not a safe commit confirmation.
      if (!result || result.ok !== true) throw new Error('cover_update_result_ambiguous');
      if (result.cover_path !== path) throw new Error('cover_update_result_mismatch');
      detailPlaylist.cover_path = path;
      showToast('Cover playlist diperbarui ✓');
      coverDialog.close();
      refreshPlaylistDetail();
      /* Only remove a previous key that is exactly scoped to this playlist.
         An older malformed/cross-playlist value may still be referenced elsewhere. */
      if (previousPath && previousPath !== path && isPlaylistCoverPath(previousPath, detailPlaylist)) {
        caStorageDelete(previousPath).catch(function () { });
      }
    }).catch(function (err) {
      /* Never delete on an unconfirmed RPC outcome. A timeout can occur after
         the DB commit; leaving an orphan is safer than breaking a referenced cover. */
      $('pl-cover-error').textContent = 'Gagal menyimpan cover: ' + (err.message || err);
    });
  }
  function removePlaylistCover() {
    if (!detailPlaylist) return;
    var path = detailPlaylist.cover_path;
    caApiCall('/rest/v1/rpc/playlist_set_cover', 'POST', { p_playlist_id: detailPlaylist.id, p_cover_path: '' }).then(function (result) {
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || 'cover_remove_rejected');
      }
      if (!Object.prototype.hasOwnProperty.call(result, 'cover_path') || result.cover_path !== null) {
        throw new Error('cover_remove_result_mismatch');
      }
      detailPlaylist.cover_path = null;
      showToast('Cover dihapus');
      coverDialog.close();
      refreshPlaylistDetail();
      /* DB confirmed that it no longer points to this key. Preserve malformed or
         cross-playlist paths because they may still be referenced elsewhere. */
      if (path && isPlaylistCoverPath(path, detailPlaylist)) { caStorageDelete(path).catch(function () { }); }
    }).catch(function (err) { $('pl-cover-error').textContent = 'Gagal menghapus cover: ' + (err.message || err); });
  }

  /* ---- Reorder tracks (owner/member) via the server-side position swap ---- */

  function showPicker(song) {
    if (!authed()) { showToast('Login untuk menambahkan lagu ke playlist.'); return; }
    pickerSong = song; var owner = uid(), request = ++pickerRequest;
    $('playlist-picker-song').textContent = song.title || 'Lagu';
    $('playlist-picker-error').textContent = '';
    $('playlist-picker-list').textContent = 'Memuat playlist…';
    if (!pickerDialog.open) pickerDialog.showModal();
    /* Playlists the user owns OR is a member of — members of collaborative
       playlists can contribute songs through the same picker. */
    caApiCall('/rest/v1/rpc/playlist_my_playlists', 'POST', {}).then(function (res) {
      if (request !== pickerRequest || !authed() || uid() !== owner || !pickerDialog.open) return;
      var rows = (res && res.playlists) || [];
      $('playlist-picker-list').innerHTML = rows.length ? rows.map(function (p) { return '<button type="button" class="picker-row" data-picker-id="' + esc(p.id) + '"><strong>' + esc(p.name) + '</strong><span>' + (p.visibility === 'public' ? 'Publik' : 'Privat') + '</span></button>'; }).join('') : '<p>Belum ada playlist. Buat playlist baru di bawah.</p>';
    }).catch(function (err) {
      logDeveloperError('showPicker', err);
      if (request === pickerRequest) $('playlist-picker-error').textContent = friendlyErrorMessage(err, 'playlist');
    });
  }
  function addSongToPlaylist(playlistId, song) {
    return caApiCall('/rest/v1/rpc/playlist_add_song', 'POST', { p_playlist_id: playlistId, p_song_id: song.id }).then(function () {
      if (pickerDialog.open) pickerDialog.close();
      showToast('Lagu ditambahkan ke playlist ✓');
      if (currentRoute() === 'playlist' && playlistId === window.location.hash.split('/')[2]) refreshPlaylistDetail();
    }).catch(function (err) {
      logDeveloperError('addSongToPlaylist', err);
      $('playlist-picker-error').textContent = friendlyErrorMessage(err, 'add_song');
    });
  }
  function ensureTrackSong(track) {
    if (!authed()) return Promise.reject(new Error('Login untuk menyimpan lagu.'));
    if (!track) return Promise.reject(new Error('Lagu tidak tersedia.'));
    if (track._songId) return Promise.resolve({ id: track._songId, title: track.title });
    /* Track dari baris songs (id "song:<uuid>") tidak boleh pernah membuat baris
       songs baru — pakai id lagunya langsung, kalau tidak lagu yang sudah ada di
       My Songs bisa tercatat ganda saat like/playlist dari pemutar. */
    if (String(track.id).indexOf('song:') === 0) {
      var songId = String(track.id).slice('song:'.length);
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(songId)) {
        return Promise.resolve({ id: songId, title: track.title });
      }
      return Promise.reject(new Error('Lagu tidak tersedia.'));
    }
    if (!track._audioPath && !track._audioUrl) return Promise.reject(new Error('Lagu ini belum tersimpan di cloud dan belum punya URL audio.'));
    var owner = uid();
    return caApiCall(SONGS + '?select=' + SONG_SELECT + '&owner_id=eq.' + encodeURIComponent(owner) + '&source_crate_track_id=eq.' + encodeURIComponent(track.id), 'GET').then(function (rows) {
      if (!authed() || uid() !== owner) throw new Error('Akun telah berubah.');
      if (rows && rows[0]) return rows[0];
      return publishTrack(track, false, null).then(function (row) { if (!row || !row.id) throw new Error('Gagal menyimpan lagu.'); return row; });
    });
  }

  function doTrackAction(track, action) {
    if (track && track.isEasterEgg && action !== 'share') { showToast('Secret Track ✦ tidak bisa ditambahkan ke koleksi.'); return; }
    if (action === 'share') {
      if (!track) { showToast('Lagu tidak tersedia.'); return; }
      var fetchPublic = track._songId ? fetchSongPublic(track._songId).then(function (song) { return song ? [song] : []; }) :
        (authed() ? caApiCall(SONGS + '?select=id,visibility&owner_id=eq.' + encodeURIComponent(uid()) + '&source_crate_track_id=eq.' + encodeURIComponent(track.id) + '&visibility=eq.public', 'GET') : Promise.resolve([]));
      fetchPublic.then(function (rows) { if (!rows || !rows[0]) { showToast('Publikasikan lagu sebelum membagikan link.'); return; } return copyText(canonicalShareUrl(rows[0].id)).then(function (ok) { showToast(ok ? 'Link lagu disalin ✓' : 'Gagal menyalin link'); }); }).catch(function (err) {
        if (typeof notifyFriendlyError === 'function') notifyFriendlyError(err);
        else showToast('Terjadi kesalahan. Silakan coba lagi nanti.');
      });
      return;
    }
    ensureTrackSong(track).then(function (song) { if (!track._songId) track._linkedSongId = song.id; if (action === 'like') toggleLike(song); else showPicker(song); }).catch(function (err) {
      if (typeof notifyFriendlyError === 'function') notifyFriendlyError(err);
      else showToast(err.message || String(err));
    });
  }
  function playPlaylistSongs(shuffle) {
    var songs = detailSongs.map(function (row) { return row.songs; }).filter(Boolean);
    if (!songs.length) { showToast('Playlist kosong.'); return; }
    if (shuffle) {
      for (var i = songs.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1)), tmp = songs[i];
        songs[i] = songs[j];
        songs[j] = tmp;
      }
    }
    var ids = songs.map(function (song) {
      var idx = upsertSongTrack(song);
      return String(tracks[idx].id);
    });
    caPersistDynamicSongTracks();
    var uniqueIds = ids.filter(function (id, i) { return ids.indexOf(id) === i; });
    playQueue = uniqueIds.slice(1);
    playlistLoopIds = uniqueIds.slice();
    renderPlaylist();
    loadTrack(queueTrackIndex(uniqueIds[0]), true, false);
    saveState();
  }
  $('playlist-create').addEventListener('click', function () { openPlaylistForm(null, false); });
  $('playlist-cancel').addEventListener('click', function () { playlistDialog.close(); if (createFromPicker && pickerSong) showPicker(pickerSong); });
  $('playlist-picker-cancel').addEventListener('click', function () { pickerDialog.close(); });
  $('pl-share-cancel').addEventListener('click', function () { shareDialog.close(); });
  $('pl-cover-cancel').addEventListener('click', function () { coverDialog.close(); });
  $('playlist-picker-create').addEventListener('click', function () { openPlaylistForm(null, true); });
  $('playlist-name').addEventListener('input', function () { $('playlist-form-error').textContent = Array.from(this.value.trim()).length > 100 ? 'Nama maksimal 100 karakter.' : ''; });
  $('playlist-form').addEventListener('submit', function (e) {
    e.preventDefault(); var name = $('playlist-name').value.trim(), visibility = $('playlist-visibility').value, owner = uid(), save = $('playlist-save');
    if (!name || Array.from(name).length > 100) { $('playlist-form-error').textContent = 'Nama wajib diisi dan maksimal 100 karakter.'; return; }
    save.disabled = true; $('playlist-form-error').textContent = '';
    var request = editPlaylist ? caApiCall(PLAYLISTS + '?id=eq.' + encodeURIComponent(editPlaylist.id) + '&owner_id=eq.' + encodeURIComponent(owner), 'PATCH', { name: name, visibility: visibility }) : caApiCall(PLAYLISTS, 'POST', { owner_id: owner, name: name, visibility: visibility });
    request.then(function (rows) {
      if (!rows || !rows[0]) throw new Error('unexpected_error');
      var created = rows[0]; playlistDialog.close();
      if (createFromPicker && pickerSong) { showPicker(pickerSong); return addSongToPlaylist(created.id, pickerSong); }
      showToast('Playlist disimpan ✓');
      if (currentRoute() === 'playlist') refreshPlaylistDetail(); else if (currentRoute() === 'playlists') refreshMyPlaylists();
    }).catch(function (err) {
      logDeveloperError('savePlaylist', err);
      $('playlist-form-error').textContent = friendlyErrorMessage(err, 'save_playlist');
    }).then(function () { save.disabled = false; });
  });
  $('playlist-picker-list').addEventListener('click', function (e) { var b = e.target.closest('[data-picker-id]'); if (b && pickerSong) { b.disabled = true; addSongToPlaylist(b.dataset.pickerId, pickerSong).then(function () { b.disabled = false; }); } });

  /* Share / invitation dialog events */
  $('pl-share-copy').addEventListener('click', function () {
    var url = $('pl-share-url').value;
    if (!url) return;
    copyText(url).then(function (ok) { showToast(ok ? 'Tautan undangan disalin ✓' : 'Gagal menyalin tautan'); });
  });
  $('pl-share-regenerate').addEventListener('click', function () { loadShareState(); });
  $('pl-share-revoke').addEventListener('click', revokeShare);
  /* Cover dialog events */
  $('pl-cover-file').addEventListener('change', function () { handleCoverFile(this.files && this.files[0]); this.value = ''; });
  $('pl-cover-save').addEventListener('click', function () {
    var fileInput = $('pl-cover-file');
    if (fileInput.files && fileInput.files[0]) { handleCoverFile(fileInput.files[0]); return; }
    $('pl-cover-error').textContent = 'Pilih gambar (JPG, JPEG, PNG, maksimal 20 MB) untuk menggantikan cover.';
  });
  $('pl-cover-remove').addEventListener('click', removePlaylistCover);
  $('discover-songs-tab').addEventListener('click', function () { $('discover-song-content').hidden = false; $('discover-playlist-content').hidden = true; $('discover-songs-tab').classList.add('primary'); $('discover-playlists-tab').classList.remove('primary'); this.setAttribute('aria-pressed', 'true'); $('discover-playlists-tab').setAttribute('aria-pressed', 'false'); });
  $('discover-playlists-tab').addEventListener('click', function () { $('discover-song-content').hidden = true; $('discover-playlist-content').hidden = false; $('discover-playlists-tab').classList.add('primary'); $('discover-songs-tab').classList.remove('primary'); this.setAttribute('aria-pressed', 'true'); $('discover-songs-tab').setAttribute('aria-pressed', 'false'); refreshPublicPlaylists(); });
  var publicSearchTimer;
  $('discover-playlist-search').addEventListener('input', function () { clearTimeout(publicSearchTimer); publicSearchTimer = setTimeout(refreshPublicPlaylists, 350); });
  $('discover-playlist-sort').addEventListener('change', refreshPublicPlaylists);
  $('persistent-share-song').addEventListener('click', function () { doTrackAction(displayedPlayerTrack(), 'share'); });
  $('cmp-act-link').addEventListener('click', function () { doTrackAction(displayedPlayerTrack(), 'share'); });
  $('persistent-add-playlist').addEventListener('click', function () { doTrackAction(displayedPlayerTrack(), 'playlist'); });
  $('cmp-act-like').addEventListener('click', function () { doTrackAction(displayedPlayerTrack(), 'like'); });
  $('cmp-act-playlist').addEventListener('click', function () { doTrackAction(displayedPlayerTrack(), 'playlist'); });
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-open-playlist]'); if (b) { navigate('playlist/' + b.dataset.openPlaylist); return; }
    b = e.target.closest('[data-open-liked]'); if (b) { navigate('liked'); return; }
    b = e.target.closest('[data-crate-action]'); if (b) { doTrackAction(tracks[Number(b.dataset.crateIndex)], b.dataset.crateAction); return; }
    b = e.target.closest('[data-add-source]');
    if (b) { var i = Number(b.dataset.addIndex), source = b.dataset.addSource; var song = source === 'discover' ? discState.items[i] : source === 'mine' ? songsCache[i] : source === 'liked' ? likedSongs[i] && likedSongs[i].songs : detailSongs[i] && detailSongs[i].songs; if (song) showPicker(song); return; }
    b = e.target.closest('[data-playlist-track]'); if (b && detailSongs[Number(b.dataset.playlistTrack)]) { playSong(detailSongs[Number(b.dataset.playlistTrack)].songs); return; }
    if (e.target.closest('[data-playlist-add]')) { navigate('songs'); return; }
    if (e.target.closest('[data-playlist-playall]')) { playPlaylistSongs(false); return; }
    if (e.target.closest('[data-playlist-shuffle]')) { playPlaylistSongs(true); return; }
    if (e.target.closest('[data-playlist-edit]') && detailPlaylist && detailPlaylist.owner_id === uid()) { openPlaylistForm(detailPlaylist, false); return; }
    if (e.target.closest('[data-playlist-delete]') && detailPlaylist && detailPlaylist.owner_id === uid()) {
      var p = detailPlaylist; if (window.confirm('Hapus playlist "' + p.name + '"?')) caApiCall(PLAYLISTS + '?id=eq.' + encodeURIComponent(p.id) + '&owner_id=eq.' + encodeURIComponent(uid()), 'DELETE').then(function () { showToast('Playlist dihapus'); navigate('playlists'); }).catch(function (err) { notifyFriendlyError(err, 'delete_playlist'); }); return;
    }
    b = e.target.closest('[data-playlist-share]');
    if (b && detailPlaylist && detailIsOwner) { openShareDialog(); return; }
    b = e.target.closest('[data-cover-edit]');
    if (b && detailPlaylist && detailIsOwner) { openCoverDialog(); return; }
    b = e.target.closest('[data-move-up]');
    if (b) { if (!b.disabled) handleMoveTrack(Number(b.dataset.moveUp), -1); return; }
    b = e.target.closest('[data-move-down]');
    if (b) { if (!b.disabled) handleMoveTrack(Number(b.dataset.moveDown), 1); return; }
    b = e.target.closest('[data-remove-playlist-track]');
    if (b && detailPlaylist && canEditTracks()) { var row = detailSongs[Number(b.dataset.removePlaylistTrack)]; if (row && window.confirm('Hapus lagu dari playlist?')) caApiCall('/rest/v1/playlist_items?id=eq.' + encodeURIComponent(row.id) + '&playlist_id=eq.' + encodeURIComponent(detailPlaylist.id), 'DELETE').then(refreshPlaylistDetail).catch(function (err) { notifyFriendlyError(err, 'remove_song'); }); return; }
    b = e.target.closest('[data-share-liked]'); if (b) { var liked = likedSongs[Number(b.dataset.shareLiked)]; if (liked) copyText(canonicalShareUrl(liked.songs.id)).then(function (ok) { showToast(ok ? 'Link lagu disalin ✓' : 'Gagal menyalin link'); }); return; }
    b = e.target.closest('[data-share-playlist-track]'); if (b) { var r = detailSongs[Number(b.dataset.sharePlaylistTrack)]; if (r) copyText(canonicalShareUrl(r.songs.id)).then(function (ok) { showToast(ok ? 'Link lagu disalin ✓' : 'Gagal menyalin link'); }); }
  });

  /* ==================================================================
     INIT
     ================================================================== */
  renderProfileBox();
  refreshLikeStates();

  /* ==================================================================
     SETTINGS SUBPAGE & QR CODE CAMERA SCANNER (Chiroot TV / All-Device)
     ================================================================== */
  (function () {
    var scanOpenBtn = $('btn-qr-scan-open');
    var scanOpenLabel = $('btn-qr-scan-label');
    var switchCamBtn = $('btn-qr-switch-cam');
    var uploadBtn = $('btn-qr-upload');
    var fileInput = $('qr-file-input');
    var scannerPanel = $('qr-scanner-panel');
    var videoEl = $('qr-video');
    var canvasEl = $('qr-canvas');
    var statusEl = $('qr-scan-status');
    var approveCard = $('qr-approve-card');
    var approveDevice = $('qr-approve-device');
    var approvePair = $('qr-approve-pair');
    var approveAccount = $('qr-approve-account');
    var btnApprove = $('btn-qr-approve');
    var btnReject = $('btn-qr-reject');

    var qrState = {
      stream: null,
      rafId: 0,
      lastScanAt: 0,
      facingMode: 'environment',
      detector: null,
      pending: null, // { sessionId, scanCode, pairCode, deviceLabel }
      busy: false,
      lastWarnAt: 0
    };

    try {
      if (typeof window.BarcodeDetector === 'function') {
        qrState.detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      }
    } catch (e) { qrState.detector = null; }

    function setQrStatus(msg, kind) {
      if (!statusEl) return;
      statusEl.textContent = msg || '';
      statusEl.className = 'st-status' + (kind ? ' ' + kind : '');
    }

    function currentAccountText() {
      var p = profile();
      var email = (window.ChirootAuth && ChirootAuth.session && ChirootAuth.session.user && ChirootAuth.session.user.email) || '';
      if (p && p.display_name && email) return p.display_name + ' (' + email + ')';
      return (p && p.display_name) || email || 'Akun Chiroot aktif';
    }

    function refreshSettingsView() {
      var accEl = $('st-account');
      if (accEl) accEl.textContent = currentAccountText();
      renderThemeToggle();
      applyDisplay(currentDisplay());
    }
    refreshSettingsHook = refreshSettingsView;

    bindSeg($('st-theme-seg'), function (val) {
      applyTheme(val);
      lsSet(LS_THEME, val);
      saveSettingsRemote({ theme: val });
    });

    bindSeg($('st-display-seg'), function (val) {
      applyDisplay(val);
      lsSet(LS_DISPLAY, val);
      saveSettingsRemote({ display_mode: val });
    });

    function callQrLoginRpc(rpcName, params) {
      return caFetch(caBase() + '/rest/v1/rpc/' + rpcName, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params || {})
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (json) {
          if (!res.ok || !json || json.ok === false) {
            throw new Error((json && (json.error || json.message || json.hint)) || ('HTTP ' + res.status));
          }
          return json;
        });
      });
    }

    function hideApproveCard() {
      qrState.pending = null;
      if (approveCard) approveCard.hidden = true;
    }

    function stopQrCamera() {
      if (qrState.rafId) {
        cancelAnimationFrame(qrState.rafId);
        qrState.rafId = 0;
      }
      if (qrState.stream) {
        try {
          qrState.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
        } catch (e) {}
        qrState.stream = null;
      }
      if (videoEl) {
        try { videoEl.pause(); } catch (e) {}
        try { videoEl.srcObject = null; } catch (e) {}
      }
      if (scannerPanel) scannerPanel.hidden = true;
      if (switchCamBtn) switchCamBtn.hidden = true;
      if (scanOpenLabel) scanOpenLabel.textContent = 'Buka Kamera untuk Scan';
    }
    stopQrCameraHook = stopQrCamera;

    function inspectQrSession(sessionId, scanCode) {
      if (qrState.busy) return Promise.resolve();
      qrState.busy = true;
      stopQrCamera();
      hideApproveCard();
      setQrStatus('Memeriksa kode keamanan perangkat tujuan…', '');
      return callQrLoginRpc('qr_login_client_inspect', {
        p_session_id: sessionId,
        p_scan_code: scanCode
      }).then(function (data) {
        qrState.pending = {
          sessionId: sessionId,
          scanCode: scanCode,
          pairCode: data.pair_code || '----',
          deviceLabel: data.device_label || 'Perangkat Chiroot'
        };
        if (approveDevice) approveDevice.textContent = qrState.pending.deviceLabel;
        if (approvePair) approvePair.textContent = qrState.pending.pairCode;
        if (approveAccount) approveAccount.textContent = data.account_email || currentAccountText();
        if (approveCard) approveCard.hidden = false;
        setQrStatus('Cocokkan kode keamanan di layar perangkat tujuan, lalu klik Setujui & Masuk.', '');
        if (btnApprove && typeof btnApprove.focus === 'function') {
          try { btnApprove.focus(); } catch (e) {}
        }
      }).catch(function (err) {
        setQrStatus((err && err.message) || 'QR Code tidak valid atau sudah kedaluwarsa.', 'error');
      }).then(function () {
        qrState.busy = false;
      });
    }

    function handleDecodedRaw(rawValue) {
      if (!rawValue || qrState.busy) return false;
      var parsed = window.ChirootQR && ChirootQR.parseQrPayload(rawValue);
      if (!parsed) {
        var now = Date.now();
        if (now - qrState.lastWarnAt > 2500) {
          qrState.lastWarnAt = now;
          setQrStatus('QR terdeteksi bukan kode login Chiroot. Arahkan ke QR di halaman login perangkat tujuan.', 'error');
        }
        return false;
      }
      inspectQrSession(parsed.sessionId, parsed.scanCode);
      return true;
    }

    function decodeFromCanvas(sourceEl, srcW, srcH, maxDim) {
      if (!canvasEl || !srcW || !srcH) return Promise.resolve('');
      var scale = Math.min(1, (maxDim || 640) / Math.max(srcW, srcH));
      var w = Math.max(1, Math.round(srcW * scale));
      var h = Math.max(1, Math.round(srcH * scale));
      canvasEl.width = w;
      canvasEl.height = h;
      var ctx = canvasEl.getContext('2d', { willReadFrequently: true });
      if (!ctx) return Promise.resolve('');
      ctx.drawImage(sourceEl, 0, 0, w, h);

      var tryJsQr = function () {
        if (!window.ChirootQR || typeof ChirootQR.decodeImageData !== 'function') return '';
        try {
          var imgData = ctx.getImageData(0, 0, w, h);
          return ChirootQR.decodeImageData(imgData.data, w, h) || '';
        } catch (e) {
          return '';
        }
      };

      if (qrState.detector) {
        return qrState.detector.detect(canvasEl).then(function (codes) {
          if (Array.isArray(codes) && codes.length && codes[0].rawValue) return codes[0].rawValue;
          return tryJsQr();
        }).catch(function () {
          return tryJsQr();
        });
      }
      return Promise.resolve(tryJsQr());
    }

    function scanFrameLoop(ts) {
      if (!qrState.stream || !videoEl) return;
      qrState.rafId = requestAnimationFrame(scanFrameLoop);
      if (qrState.busy || ts - qrState.lastScanAt < 120) return;
      if (videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) return;
      qrState.lastScanAt = ts;
      decodeFromCanvas(videoEl, videoEl.videoWidth, videoEl.videoHeight, 640).then(function (raw) {
        if (raw && qrState.stream) handleDecodedRaw(raw);
      });
    }

    function startQrCamera() {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setQrStatus(
          window.isSecureContext === false
            ? 'Kamera membutuhkan koneksi HTTPS atau localhost. Kamu juga bisa memakai tombol Pilih Gambar QR.'
            : 'Browser ini tidak mendukung akses kamera langsung. Gunakan tombol Pilih Gambar QR.',
          'error'
        );
        return;
      }
      stopQrCamera();
      hideApproveCard();
      setQrStatus('Membuka kamera… Izinkan akses kamera pada browser.', '');

      var constraints = {
        audio: false,
        video: {
          facingMode: { ideal: qrState.facingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      };

      navigator.mediaDevices.getUserMedia(constraints)
        .catch(function (err) {
          if (err && (err.name === 'OverconstrainedError' || err.name === 'ConstraintNotSatisfiedError')) {
            return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
          }
          throw err;
        })
        .then(function (stream) {
          if (currentRoute() !== 'settings') {
            stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
            return;
          }
          qrState.stream = stream;
          if (scannerPanel) scannerPanel.hidden = false;
          if (switchCamBtn) switchCamBtn.hidden = false;
          if (scanOpenLabel) scanOpenLabel.textContent = 'Tutup Kamera';
          videoEl.srcObject = stream;
          return Promise.resolve(videoEl.play()).catch(function () {});
        })
        .then(function () {
          if (!qrState.stream) return;
          setQrStatus('Kamera aktif — arahkan ke QR Code di Chiroot TV atau perangkat lain.', '');
          qrState.lastScanAt = 0;
          qrState.rafId = requestAnimationFrame(scanFrameLoop);
        })
        .catch(function (err) {
          stopQrCamera();
          var denied = err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
          setQrStatus(
            denied
              ? 'Izin kamera ditolak. Izinkan akses kamera di pengaturan browser, atau gunakan Pilih Gambar QR.'
              : 'Gagal mengakses kamera: ' + ((err && err.message) || 'Kamera tidak ditemukan.'),
            'error'
          );
        });
    }

    if (scanOpenBtn) {
      scanOpenBtn.addEventListener('click', function () {
        if (qrState.stream) {
          stopQrCamera();
          setQrStatus('', '');
        } else {
          startQrCamera();
        }
      });
    }

    if (switchCamBtn) {
      switchCamBtn.addEventListener('click', function () {
        qrState.facingMode = qrState.facingMode === 'environment' ? 'user' : 'environment';
        if (qrState.stream) startQrCamera();
      });
    }

    if (uploadBtn && fileInput) {
      uploadBtn.addEventListener('click', function () {
        fileInput.value = '';
        fileInput.click();
      });
      fileInput.addEventListener('change', function () {
        var file = fileInput.files && fileInput.files[0];
        if (!file) return;
        stopQrCamera();
        hideApproveCard();
        setQrStatus('Membaca gambar QR Code…', '');
        var blobUrl = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () {
          decodeFromCanvas(img, img.naturalWidth || img.width, img.naturalHeight || img.height, 1200)
            .then(function (raw) {
              URL.revokeObjectURL(blobUrl);
              if (!raw) {
                setQrStatus('Tidak ditemukan QR Code pada gambar tersebut. Pastikan QR terlihat jelas dan utuh.', 'error');
                return;
              }
              if (!handleDecodedRaw(raw)) {
                setQrStatus('Gambar tersebut bukan QR Code login Chiroot.', 'error');
              }
            });
        };
        img.onerror = function () {
          URL.revokeObjectURL(blobUrl);
          setQrStatus('Gagal membaca file gambar.', 'error');
        };
        img.src = blobUrl;
      });
    }

    if (btnApprove) {
      btnApprove.addEventListener('click', function () {
        if (!qrState.pending || qrState.busy) return;
        var p = qrState.pending;
        qrState.busy = true;
        btnApprove.disabled = true;
        if (btnReject) btnReject.disabled = true;
        setQrStatus('Mengotorisasi perangkat tujuan secara aman…', '');
        callQrLoginRpc('qr_login_client_approve', {
          p_session_id: p.sessionId,
          p_scan_code: p.scanCode
        }).then(function () {
          hideApproveCard();
          setQrStatus('Berhasil! ' + p.deviceLabel + ' kini sedang masuk ke akunmu.', 'ok');
          showToast('Login QR disetujui ✓');
        }).catch(function (err) {
          setQrStatus((err && err.message) || 'Gagal menyetujui sesi QR.', 'error');
        }).then(function () {
          qrState.busy = false;
          btnApprove.disabled = false;
          if (btnReject) btnReject.disabled = false;
        });
      });
    }

    if (btnReject) {
      btnReject.addEventListener('click', function () {
        var p = qrState.pending;
        hideApproveCard();
        if (!p) return;
        setQrStatus('Permintaan login perangkat dibatalkan.', '');
        callQrLoginRpc('qr_login_client_cancel', {
          p_session_id: p.sessionId,
          p_claim_secret: null,
          p_scan_code: p.scanCode
        }).catch(function () {});
      });
    }

    document.addEventListener('visibilitychange', function () {
      if (document.hidden && qrState.stream) stopQrCamera();
    });
    window.addEventListener('beforeunload', stopQrCamera);

    if (window.ChirootAuth && typeof ChirootAuth.waitReady === 'function') {
      ChirootAuth.waitReady().then(function () {
        if (currentRoute() === 'settings') refreshSettingsView();
      });
    }

    /* Deep-link ?qr=<session_id>.<scan_code> dari kamera bawaan HP */
    if (PENDING_QR) {
      try {
        var cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('qr');
        history.replaceState(null, '', cleanUrl.pathname + cleanUrl.search + (cleanUrl.hash || '#/settings'));
      } catch (e) {}
      var parsedDeep = window.ChirootQR && ChirootQR.parseQrPayload(PENDING_QR);
      PENDING_QR = '';
      if (parsedDeep) {
        var runDeepInspect = function () {
          if (!authed()) return;
          navigate('settings');
          inspectQrSession(parsedDeep.sessionId, parsedDeep.scanCode);
        };
        if (window.ChirootAuth && typeof ChirootAuth.waitReady === 'function') {
          ChirootAuth.waitReady().then(runDeepInspect);
        } else {
          runDeepInspect();
        }
      }
    }
  })();

  renderRoute();

  /* Mode COVER: mirror cover dari label vinyl (tanpa menyentuh kode legacy).
     Synchronize: ganti lagu di crate akan otomatis memperbarui cover besar. */
  (function () {
    var labelInner = document.querySelector('#record-label .label-inner') || document.querySelector('.label-inner');
    var img = $('cover-stage-img');
    var fb = $('cover-stage-fallback');
    if (!labelInner || !img || !fb) return;
    function mirror() {
      var srcImg = labelInner.querySelector('img');
      var src = srcImg ? srcImg.getAttribute('src') : '';
      if (src) {
        img.src = src;
        img.style.display = '';
        fb.style.display = 'none';
      } else {
        img.removeAttribute('src');
        img.style.display = 'none';
        fb.style.display = '';
      }
    }
    img.addEventListener('error', mirror);
    new MutationObserver(mirror).observe(labelInner, { childList: true, subtree: true });
    mirror();
  })();
})();
