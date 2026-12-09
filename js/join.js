/* Chiroot — halaman gabung playlist kolaboratif melalui tautan undangan.
   Alur: baca token dari query string. Bila belum ada sesi, lakukan login
   Google PKCE dengan redirect_to yang mempertahankan token. Bila sudah ada
   sesi, tampilkan informasi undangan (nama playlist, jumlah anggota, avatar)
   dan tombol "Gabung playlist" yang memanggil RPC server-side. */
(function () {
  'use strict';

  var SUPABASE_URL = (window.CHIROOT_CONFIG && window.CHIROOT_CONFIG.SUPABASE_URL) ||
    'https://astuagdezahmuuwjoghf.supabase.co';
  var SUPABASE_PUBLISHABLE_KEY =
    ((window.CHIROOT_CONFIG && (
      window.CHIROOT_CONFIG.SUPABASE_PUBLISHABLE_KEY ||
      window.CHIROOT_CONFIG.SUPABASE_ANON_KEY)) ||
      'sb_publishable_NXhR-MquEMwYDrCBPAOgAQ_MZ4BXQlT');

  var PKCE_KEY = 'chiroot_pkce_v1';

  function $(id) { return document.getElementById(id); }
  function base() { return String(SUPABASE_URL).trim().replace(/\/+$/, ''); }

  function setStatus(msg, isError, spinner) {
    var el = $('jn-status');
    if (!el) return;
    el.className = 'auth-status' + (isError ? ' error' : '');
    el.innerHTML = (spinner ? '<span class="jn-spinner"></span>' : '') + escapeHtml(msg);
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }

  function readToken() {
    try { return new URLSearchParams(window.location.search).get('token') || ''; }
    catch (e) { return ''; }
  }

  /* redirect_to mempertahankan token agar undangan tidak hilang setelah login. */
  function joinUrlWithParams() {
    var token = readToken();
    var url = 'join.html' + (token ? '?token=' + encodeURIComponent(token) : '');
    return url;
  }

  function readSession() {
    try {
      var storage = window.ChirootAuthStorage;
      if (!storage || typeof storage.readSession !== 'function') return null;
      var raw = storage.readSession();
      if (!raw || typeof raw.access_token !== 'string' || !raw.access_token ||
          !raw.user || typeof raw.user.id !== 'string' || Number(raw.expires_at) <= Date.now()) return null;
      return raw;
    } catch (e) { return null; }
  }

  function b64url(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function pkcePair() {
    var bytes = new Uint8Array(48);
    crypto.getRandomValues(bytes);
    var verifier = b64url(bytes);
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function (digest) {
      return { verifier: verifier, challenge: b64url(new Uint8Array(digest)) };
    });
  }

  function setBusy(busy) {
    ['jn-join', 'jn-google'].forEach(function (id) {
      var el = $(id);
      if (el) el.disabled = !!busy;
    });
  }

  function startLogin() {
    if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || SUPABASE_PUBLISHABLE_KEY.indexOf('YOUR_') === 0) {
      setStatus('Konfigurasi Supabase belum lengkap. Hubungi developer Chiroot.', true, false);
      return;
    }
    if (!window.crypto || !crypto.subtle || typeof crypto.getRandomValues !== 'function') {
      setStatus('Browser kamu tidak mendukung kriptografi aman. Pakai browser terbaru.', true, false);
      return;
    }
    setBusy(true);
    setStatus('Menyiapkan login…', false, true);
    pkcePair()
      .then(function (pair) {
        var storage = window.ChirootAuthStorage;
        if (!storage || typeof storage.createOAuthTransaction !== 'function') {
          throw new Error('Penyimpanan login aman tidak tersedia. Muat ulang halaman dan coba lagi.');
        }
        var transactionId = storage.createOAuthTransaction(pair.verifier, {
          mode: 'join',
          return_user_id: typeof storage.activeUserId === 'function' ? storage.activeUserId() : ''
        });
        var redirect = new URL(joinUrlWithParams(), window.location.href);
        redirect.searchParams.set(storage.OAUTH_TRANSACTION_QUERY || 'chiroot_oauth_tx', transactionId);
        var params = new URLSearchParams();
        params.set('provider', 'google');
        params.set('code_challenge', pair.challenge);
        params.set('code_challenge_method', 'S256');
        params.set('redirect_to', redirect.toString());
        window.location.assign(base() + '/auth/v1/authorize?' + params.toString());
      })
      .catch(function (err) {
        setBusy(false);
        setStatus(err && err.message ? err.message : 'Gagal menyiapkan login. Coba lagi.', true, false);
      });
  }

  /* ---- API call (POST RPC / GET REST dengan bearer) ---- */
  function apiCall(path, body, method) {
    var session = readSession();
    if (!session) return Promise.reject(new Error('tidak ada sesi'));
    var opts = {
      method: method || 'POST',
      headers: {
        'apikey': SUPABASE_PUBLISHABLE_KEY,
        'Authorization': 'Bearer ' + session.access_token,
        'Content-Type': 'application/json',
        'Prefer': 'return=representation'
      },
      credentials: 'omit'
    };
    if (opts.method !== 'GET' && opts.method !== 'HEAD') {
      opts.body = JSON.stringify(body || {});
    }
    return fetch(base() + path, opts).then(function (res) {
      return res.json().catch(function () { return {}; });
    }).then(function (data) {
      if (!res_ok(data)) {
        var msg = (data && (data.error || data.message)) || 'Gagal memuat undangan.';
        throw new Error(msg);
      }
      return data;
    });
  }
  function res_ok(data) {
    return data && typeof data === 'object' && data.ok === true;
  }

  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  function memberAvatar(m, isOwner) {
    var inner = m.pfp
      ? '<img src="' + escapeHtml(m.pfp) + '" alt="">'
      : '<span class="join-avatar-fallback">' + escapeHtml(initials(m.display_name)) + '</span>';
    return '<span class="join-member' + (isOwner ? ' is-owner' : '') + '">' + inner +
      (isOwner ? '<svg class="join-crown" viewBox="0 0 24 24" fill="currentColor" aria-label="Pemilik" role="img"><path d="M2.5 18.5h19l-1.6-9.2-4.3 3.4-3.4-5.6-3.4 5.6-4.3-3.4z" opacity="0.95"/><rect x="2.5" y="18.8" width="19" height="2.4" rx="1" opacity="0.95"/></svg>' : '') +
      '</span>';
  }

  function coverUrl(path) {
    if (!path) return null;
    if (/^https?:\/\//i.test(path)) return path;
    return base().replace(/\/+$/, '') + '/storage/v1/object/public/chiroot-crate/' + encodeURIComponent(path);
  }

  /* Tampilkan identitas akun yang sedang login (pfp + nama + email) agar
     user bisa konfirmasi akun yang akan bergabung sebelum klik tombol Gabung. */
  function loadUserIdentity() {
    var session = readSession();
    if (!session) return;
    var user = session.user || {};
    var email = user.email || '';
    var name = user.name || (email ? email.split('@')[0] : 'Pengguna Chiroot');
    var uid = user.id;
    // Ambil display_name & pfp dari tabel profiles (owner-only RLS).
    apiCall('/rest/v1/profiles?select=display_name,pfp&id=eq.' + encodeURIComponent(uid), 'GET')
      .then(function (rows) {
        var p = rows && rows[0];
        if (p) {
          if (p.display_name) name = p.display_name;
          renderUserIdentity(p.pfp || '', name, email);
        } else {
          renderUserIdentity('', name, email);
        }
      })
      .catch(function () { renderUserIdentity('', name, email); });
  }
  function renderUserIdentity(pfp, name, email) {
    var el = $('jn-user');
    if (!el) return;
    el.hidden = false;
    var avatar = $('jn-user-avatar');
    avatar.innerHTML = pfp
      ? '<img src="' + escapeHtml(pfp) + '" alt="Foto profil">'
      : '<span>' + escapeHtml(initials(name)) + '</span>';
    $('jn-user-name').textContent = name || 'Pengguna Chiroot';
    $('jn-user-email').textContent = email || '';
  }

  function renderInvitation(info) {
    var card = $('jn-card');
    if (!card) return;
    card.hidden = false;
    var cover = coverUrl(info.playlist_cover);
    $('jn-cover').innerHTML = cover
      ? '<img src="' + escapeHtml(cover) + '" alt="">'
      : '♫';
    $('jn-name').textContent = info.playlist_name || 'Playlist Chiroot';
    var ownerName = info.owner_name || 'Pengguna Chiroot';
    var count = (info.member_count || 0) + 1; // owner tidak dihitung di member_count
    $('jn-meta').textContent = ownerName + ' · ' + count + ' anggota';

    var members = info.members || [];
    var html = members.map(function (m) { return memberAvatar(m, m.role === 'owner'); }).join('');
    if (members.length) {
      var shown = members.slice(0, 4);
      html = shown.map(function (m) { return memberAvatar(m, m.role === 'owner'); }).join('');
      if (members.length > shown.length) html += '<span class="join-more">+' + (members.length - shown.length) + '</span>';
    }
    $('jn-members').innerHTML = html;

    var joinBtn = $('jn-join');
    if (info.already_member) {
      joinBtn.hidden = true;
      setStatus('Kamu sudah menjadi anggota playlist ini. Memasuki playlist…', false, false);
      redirectToPlaylist(info.playlist_id);
    } else {
      joinBtn.hidden = false;
      joinBtn.textContent = 'Gabung playlist';
    }
  }

  function redirectToPlaylist(playlistId) {
    try {
      window.location.replace('Main.html#/playlist/' + encodeURIComponent(playlistId));
    } catch (e) {
      window.location.replace('Main.html');
    }
  }

  function join() {
    var token = readToken();
    if (!token) { setStatus('Tautan undangan tidak valid.', true, false); return; }
    setBusy(true);
    setStatus('Bergabung…', false, true);
    apiCall('/rest/v1/rpc/playlist_join_via_invitation', { p_token: token })
      .then(function (res) {
        setStatus('Bergabung berhasil! Memasuki playlist…', false, false);
        redirectToPlaylist(res.playlist_id);
      })
      .catch(function (err) {
        setBusy(false);
        var msg = (err && err.message) || 'Gagal bergabung.';
        if (/already_member/i.test(msg)) {
          setStatus('Kamu sudah menjadi anggota playlist ini.', false, false);
          return;
        }
        setStatus('Gagal bergabung: ' + msg, true, false);
      });
  }

  /* Tukar OAuth code (PKCE) untuk session, seperti alur Main.html. Setelah
     login Google, Supabase redirect balik ke join.html?...&code=...; tanpa
     exchange ini session tidak tersimpan -> akun tidak terdeteksi & join gagal. */
  function exchangeOAuthCode() {
    var params = new URLSearchParams(window.location.search);
    var code = params.get('code');
    if (!code) return Promise.resolve(false);
    var storage = window.ChirootAuthStorage;
    var transactionId = storage && params.get(storage.OAUTH_TRANSACTION_QUERY || 'chiroot_oauth_tx') || '';
    var transaction = transactionId && storage && storage.readOAuthTransaction(transactionId);
    try { sessionStorage.removeItem(PKCE_KEY); } catch (e) {}
    try { localStorage.removeItem(PKCE_KEY + '_backup'); } catch (e) {}
    // A transaction-bound callback must never borrow a verifier from another
    // transaction or the legacy shared tab key. Reject it before reading any
    // verifier, matching the main-player callback's fail-closed behavior.
    if (transactionId && !transaction) {
      if (storage && storage.clearOAuthTransaction) storage.clearOAuthTransaction(transactionId);
      setStatus('Sesi login tidak ditemukan. Silakan login ulang.', true, false);
      cleanUrl();
      return Promise.resolve(false);
    }
    var verifier = transactionId && storage && storage.readOAuthVerifier(transactionId) || '';
    // One-time compatibility for PKCE callbacks started before transaction keys
    // were introduced. Never read a verifier from a shared localStorage key.
    if (!transactionId && !verifier) {
      try { verifier = sessionStorage.getItem(PKCE_KEY) || ''; } catch (e) {}
    }
    if (!verifier) {
      setStatus('Sesi login tidak ditemukan. Silakan login ulang.', true, false);
      cleanUrl();
      return Promise.resolve(false);
    }
    setStatus('Menyelesaikan login…', false, true);
    return fetch(base() + '/auth/v1/token?grant_type=pkce', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify({ auth_code: code, code_verifier: verifier })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data || typeof data.access_token !== 'string' || !data.user || typeof data.user.id !== 'string') {
          throw new Error((data && (data.error_description || data.message || data.error)) || 'Login gagal (HTTP ' + res.status + ').');
        }
        return data;
      });
    }).then(function (data) {
      var userId = String(data.user.id);
      if (transaction && transaction.expected_user_id && transaction.expected_user_id !== userId) {
        throw new Error('Google mengembalikan akun yang berbeda. Pilih akun yang sesuai lalu coba lagi.');
      }
      var session = {
        access_token: data.access_token,
        refresh_token: typeof data.refresh_token === 'string' ? data.refresh_token : '',
        expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
        user: { id: userId, email: typeof data.user.email === 'string' ? data.user.email : '' }
      };
      if (!storage || typeof storage.writeSession !== 'function' ||
          !storage.writeSession(session, { userId: userId, activate: true })) {
        throw new Error('Sesi tidak dapat disimpan dengan aman di perangkat ini.');
      }
      if (transactionId) storage.clearOAuthTransaction(transactionId);
      return true;
    }).catch(function (err) {
      if (transactionId && storage) storage.clearOAuthTransaction(transactionId);
      setStatus('Login gagal: ' + (err.message || err), true, false);
      cleanUrl();
      return false;
    });
  }

  function cleanUrl() {
    try { history.replaceState(null, '', window.location.pathname + (readToken() ? '?token=' + encodeURIComponent(readToken()) : '')); }
    catch (e) { /* ignore */ }
  }

  function boot() {
    try {
      var params = new URLSearchParams(window.location.search);
      if (params.get('error')) {
        var desc = params.get('error_description') || '';
        var msg = /access_denied|cancelled/i.test(params.get('error') + ' ' + desc)
          ? 'Login dibatalkan. Silakan coba lagi.'
          : 'Login gagal: ' + (desc || params.get('error'));
        setStatus(msg, true, false);
        var storage = window.ChirootAuthStorage;
        var transactionId = storage && params.get(storage.OAUTH_TRANSACTION_QUERY || 'chiroot_oauth_tx');
        if (transactionId && storage.clearOAuthTransaction) storage.clearOAuthTransaction(transactionId);
        history.replaceState(null, '', window.location.pathname + (readToken() ? '?token=' + encodeURIComponent(readToken()) : ''));
        return;
    }
    } catch (e) {}

    var token = readToken();
    if (!token) {
      $('jn-title').textContent = 'Tautan undangan tidak valid';
      $('jn-subtitle').textContent = 'Tautan undangan tidak ditemukan atau sudah kedaluwarsa.';
      setStatus('Buat tautan undangan baru dari halaman playlist, lalu buka tautan tersebut.', true, false);
      $('jn-card').hidden = true;
      $('jn-join').hidden = true;
      return;
    }

    // Callback OAuth dengan code -> tukar ke session, lalu lanjutkan.
    if (params.get('code')) {
      exchangeOAuthCode().then(function (ok) {
        if (ok) {
          loadUserIdentity();
          loadInvitation();
        }
      });
      return;
    }

    // Sesi sudah valid -> tampilkan identitas akun, lalu muat undangan
    if (readSession()) {
      loadUserIdentity();
      loadInvitation();
      return;
    }

    // Belum login -> arahkan ke login, dengan redirect_to yang menjaga token.
    $('jn-google').addEventListener('click', function () { startLogin(); });
    setStatus('Login dengan akun Google untuk bergabung ke playlist.', false, false);
  }

  function loadInvitation() {
    var token = readToken();
    if (!token) return;
    $('jn-google').hidden = true;
    setStatus('Memuat undangan…', false, true);
    apiCall('/rest/v1/rpc/playlist_invitation_info', { p_token: token })
      .then(function (info) {
        setStatus('', false, false);
        if (info.status === 'active') {
          renderInvitation(info);
          return;
        }
        if (info.status === 'expired') {
          $('jn-title').textContent = 'Undangan kedaluwarsa';
          $('jn-subtitle').textContent = 'Tautan undangan ini sudah kedaluwarsa (batas 7 hari).';
          $('jn-card').hidden = true;
          $('jn-join').hidden = true;
          setStatus('Buat tautan undangan baru dari halaman playlist.', true, false);
          return;
        }
        if (info.status === 'revoked') {
          $('jn-title').textContent = 'Undangan dihentikan';
          $('jn-subtitle').textContent = 'Pemilik telah menghentikan tautan undangan ini.';
          $('jn-card').hidden = true;
          $('jn-join').hidden = true;
          setStatus('Tautan undangan ini tidak lagi aktif.', true, false);
          return;
        }
        if (info.status === 'used') {
          $('jn-title').textContent = 'Undangan sudah digunakan';
          $('jn-subtitle').textContent = 'Tautan undangan ini sudah dipakai dan hanya dapat digunakan sekali.';
          $('jn-card').hidden = true;
          $('jn-join').hidden = true;
          setStatus('Buat tautan undangan baru untuk mengundang orang lain.', true, false);
          return;
        }
        // status tidak diketahui
        $('jn-card').hidden = true;
        $('jn-join').hidden = true;
        setStatus('Undangan tidak dapat digunakan.', true, false);
      })
      .catch(function (err) {
        $('jn-card').hidden = true;
        $('jn-join').hidden = true;
        setStatus('Gagal memuat undangan: ' + ((err && err.message) || 'error tidak diketahui'), true, false);
      });
  }

  // Tombol gabung
  var joinBtn = $('jn-join');
  if (joinBtn) joinBtn.addEventListener('click', join);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
