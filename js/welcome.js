/* Chiroot login page — Google sign-in (PKCE) & Cross-Device QR Code Login
   (Chiroot TV & semua perangkat). Chiroot tidak memiliki mode guest.
   Field email bersifat opsional: bila diisi, diteruskan sebagai login_hint ke
   Google (param diteruskan Supabase /auth/v1/authorize ke provider) sehingga
   pemilih akun Google terisi otomatis. Tombol "Daftar" memakai prompt
   select_account untuk mendaftar dengan akun Google lain.
   Metode QR Code menggunakan sesi sementara terenkripsi (Supabase Database +
   Realtime + Edge Function qr-login + one-time Magic Link OTP verification)
   agar perangkat baru mendapat sesi independen tanpa memutus perangkat lama. */
(function () {
  'use strict';

  var SUPABASE_URL = (window.CHIROOT_CONFIG && window.CHIROOT_CONFIG.SUPABASE_URL) ||
    'https://astuagdezahmuuwjoghf.supabase.co';
  var SUPABASE_PUBLISHABLE_KEY =
    ((window.CHIROOT_CONFIG && (
      window.CHIROOT_CONFIG.SUPABASE_PUBLISHABLE_KEY ||
      window.CHIROOT_CONFIG.SUPABASE_ANON_KEY)) ||
      'sb_publishable_NXhR-MquEMwYDrCBPAOgAQ_MZ4BXQlT');

  var APP_URL = 'Main.html';

  function $(id) { return document.getElementById(id); }
  function base() { return String(SUPABASE_URL).trim().replace(/\/+$/, ''); }
  function apiKey() { return String(SUPABASE_PUBLISHABLE_KEY).trim(); }
  function qrLib() { return (typeof window !== 'undefined' && window.ChirootQR) || globalThis.ChirootQR || null; }

  function setStatus(msg, isError, spinner) {
    var el = $('wl-status');
    if (!el) return;
    el.className = 'auth-status' + (isError ? ' error' : '');
    el.innerHTML = (spinner ? '<span class="wl-spinner"></span>' : '') + escapeHtml(msg);
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }

  function appUrlWithParams() {
    try {
      var params = new URLSearchParams(window.location.search);
      var out = new URLSearchParams();
      var song = params.get('song');
      var qr = params.get('qr');
      if (song) out.set('song', song);
      if (qr) out.set('qr', qr);
      var qs = out.toString();
      var target = qs ? (APP_URL + '?' + qs) : APP_URL;
      if (qr) target += '#/settings';
      return target;
    } catch (e) { return APP_URL; }
  }

  function expireMs(value, fallbackMs) {
    var n = Number(value);
    if (isFinite(n) && n > 0) { if (n < 1e12) n *= 1000; return n; }
    return fallbackMs;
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

  function saveSession(data, fallbackEmail) {
    if (!data || typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') {
      throw new Error('Respons sesi login tidak lengkap.');
    }
    var u = data.user;
    if (!u || typeof u.id !== 'string' || !u.id) {
      throw new Error('Identitas pengguna tidak ditemukan.');
    }
    var session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: expireMs(data.expires_at, Date.now() + (Number(data.expires_in) || 3600) * 1000),
      user: {
        id: u.id,
        email: typeof u.email === 'string' && u.email ? u.email : String(fallbackEmail || '')
      }
    };
    var storage = window.ChirootAuthStorage;
    if (!storage || typeof storage.writeSession !== 'function' ||
        !storage.writeSession(session, { userId: session.user.id, activate: true })) {
      throw new Error('Sesi tidak dapat disimpan dengan aman di perangkat ini.');
    }
    return session;
  }

  function b64url(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function sha256HexLocal(str) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(str))).then(function (digest) {
      var arr = new Uint8Array(digest);
      var hex = '';
      for (var i = 0; i < arr.length; i++) hex += arr[i].toString(16).padStart(2, '0');
      return hex;
    });
  }

  function pkcePair() {
    var bytes = new Uint8Array(48);
    crypto.getRandomValues(bytes);
    var verifier = b64url(bytes);
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function (digest) {
      return { verifier: verifier, challenge: b64url(new Uint8Array(digest)) };
    });
  }

  /* Email opsional: kosong boleh (Google memilih akun sendiri), tapi kalau
     diisi harus berformat email supaya login_hint berguna. */
  function cleanEmailHint() {
    var input = $('wl-email');
    var errEl = $('wl-email-error');
    var value = input ? String(input.value || '').trim() : '';
    if (!value) {
      if (errEl) errEl.style.display = 'none';
      return { ok: true, hint: '' };
    }
    if (value.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
      if (errEl) { errEl.textContent = 'Format email tidak valid.'; errEl.style.display = 'block'; }
      return { ok: false, hint: '' };
    }
    if (errEl) errEl.style.display = 'none';
    return { ok: true, hint: value };
  }

  function setBusy(busy) {
    ['wl-continue', 'wl-google', 'wl-qr', 'wl-signup'].forEach(function (id) {
      var el = $(id);
      if (el) el.disabled = !!busy;
    });
    var label = $('wl-continue');
    if (label) label.textContent = busy ? 'Menyiapkan login…' : 'Lanjutkan';
  }

  /* opts.loginHint: email untuk login_hint Google.
     opts.pickAccount: minta Google menampilkan pemilih akun (alur Daftar). */
  function startLogin(opts) {
    opts = opts || {};
    if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || SUPABASE_PUBLISHABLE_KEY.indexOf('YOUR_') === 0) {
      setStatus('Konfigurasi Supabase belum lengkap. Hubungi developer Chiroot.', true, false);
      return;
    }
    if (!window.crypto || !crypto.subtle || typeof crypto.getRandomValues !== 'function') {
      setStatus('Browser kamu tidak mendukung kriptografi aman. Pakai browser terbaru.', true, false);
      return;
    }
    if (opts.loginHint && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(opts.loginHint))) {
      setStatus('Format email tidak valid.', true, false);
      return;
    }
    setBusy(true);
    setStatus(opts.signup ? 'Menyiapkan pendaftaran…' : 'Menyiapkan login…', false, true);
    pkcePair()
      .then(function (pair) {
        var storage = window.ChirootAuthStorage;
        if (!storage || typeof storage.createOAuthTransaction !== 'function') {
          throw new Error('Penyimpanan login aman tidak tersedia. Muat ulang halaman dan coba lagi.');
        }
        var transactionId = storage.createOAuthTransaction(pair.verifier, {
          mode: 'login',
          return_user_id: typeof storage.activeUserId === 'function' ? storage.activeUserId() : ''
        });
        var redirect = new URL(appUrlWithParams(), window.location.href);
        redirect.searchParams.set(storage.OAUTH_TRANSACTION_QUERY || 'chiroot_oauth_tx', transactionId);
        var params = new URLSearchParams();
        params.set('provider', 'google');
        params.set('code_challenge', pair.challenge);
        params.set('code_challenge_method', 'S256');
        params.set('redirect_to', redirect.toString());
        if (opts.loginHint) params.set('login_hint', opts.loginHint);
        if (opts.pickAccount) params.set('prompt', 'select_account');
        window.location.assign(base() + '/auth/v1/authorize?' + params.toString());
      })
      .catch(function (err) {
        setBusy(false);
        setStatus(err && err.message ? err.message : 'Gagal menyiapkan login. Coba lagi.', true, false);
      });
  }

  /* ==================================================================
     QR CODE LOGIN (Chiroot TV & Semua Perangkat)
     ================================================================== */
  var qrState = {
    open: false,
    runId: 0,
    sessionId: '',
    claimSecret: '',
    expiresAtMs: 0,
    status: 'idle',
    claiming: false,
    rtSub: null,
    pollTimer: null,
    tickTimer: null
  };

  function qrOverlay(show, message, spinner) {
    var ov = $('wl-qr-overlay');
    if (!ov) return;
    if (show) ov.classList.add('show');
    else ov.classList.remove('show');
    ov.innerHTML = (spinner ? '<span class="wl-spinner"></span>' : '') +
      '<span>' + escapeHtml(message || '') + '</span>';
  }

  function qrSetStageScanned(on) {
    var st = $('wl-qr-stage');
    if (!st) return;
    if (on) st.classList.add('scanned');
    else st.classList.remove('scanned');
  }

  function fmtRemaining(ms) {
    var totalSec = Math.max(0, Math.ceil(ms / 1000));
    var m = Math.floor(totalSec / 60);
    var s = totalSec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function qrCallRpc(rpcName, params) {
    var key = apiKey();
    return fetch(base() + '/rest/v1/rpc/' + rpcName, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': key,
        'Authorization': 'Bearer ' + key
      },
      body: JSON.stringify(params || {})
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data || data.ok === false) {
          var err = new Error((data && (data.error || data.message || data.hint)) || ('HTTP ' + res.status));
          err.code = (data && data.code) || '';
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  function qrStopWatchers(cancelRemote) {
    if (qrState.rtSub) {
      try { qrState.rtSub.close(); } catch (e) {}
      qrState.rtSub = null;
    }
    if (qrState.pollTimer) {
      clearInterval(qrState.pollTimer);
      qrState.pollTimer = null;
    }
    if (qrState.tickTimer) {
      clearInterval(qrState.tickTimer);
      qrState.tickTimer = null;
    }
    if (cancelRemote && qrState.sessionId && qrState.claimSecret &&
        (qrState.status === 'pending' || qrState.status === 'scanned')) {
      var sid = qrState.sessionId;
      var sec = qrState.claimSecret;
      qrCallRpc('qr_login_client_cancel', {
        p_session_id: sid,
        p_claim_secret: sec,
        p_scan_code: null
      }).catch(function () {});
    }
    qrState.sessionId = '';
    qrState.claimSecret = '';
    qrState.claiming = false;
  }

  function qrHandleExpired() {
    if (!qrState.open || qrState.status === 'claimed') return;
    qrState.status = 'expired';
    qrStopWatchers(false);
    qrSetStageScanned(false);
    var timerEl = $('wl-qr-timer');
    if (timerEl) timerEl.textContent = '00:00';
    qrOverlay(true, 'QR Code kedaluwarsa demi keamanan. Ketuk Muat Ulang QR.', false);
    var refreshBtn = $('wl-qr-refresh');
    if (refreshBtn && typeof refreshBtn.focus === 'function') {
      try { refreshBtn.focus(); } catch (e) {}
    }
  }

  function qrHandleCancelled() {
    if (!qrState.open || qrState.status === 'claimed') return;
    qrState.status = 'cancelled';
    qrStopWatchers(false);
    qrSetStageScanned(false);
    qrOverlay(true, 'Permintaan login ditolak atau dibatalkan. Ketuk Muat Ulang QR untuk mencoba lagi.', false);
  }

  function qrVerifyAndFinish(tokenHash, email, runId) {
    qrOverlay(true, 'Login disetujui! Memverifikasi sesi aman…', true);
    return fetch(base() + '/auth/v1/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': apiKey()
      },
      body: JSON.stringify({
        type: 'magiclink',
        token_hash: tokenHash
      })
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok || !data || typeof data.access_token !== 'string') {
            var msg = (data && (data.error_description || data.msg || data.message || data.error)) || ('Verifikasi gagal (HTTP ' + res.status + ')');
            throw new Error(msg);
          }
          return data;
        });
      })
      .then(function (sessionData) {
        if (runId !== qrState.runId) return;
        saveSession(sessionData, email);
        qrState.status = 'claimed';
        qrStopWatchers(false);
        qrOverlay(true, 'Berhasil masuk! Membuka Chiroot…', true);
        setStatus('Login QR berhasil, meneruskan ke Chiroot…', false, true);
        window.location.replace(appUrlWithParams());
      });
  }

  function qrCheckOrClaim(runId) {
    if (!qrState.open || runId !== qrState.runId || qrState.claiming) return Promise.resolve();
    if (!qrState.sessionId || !qrState.claimSecret) return Promise.resolve();
    if (qrState.expiresAtMs && Date.now() >= qrState.expiresAtMs) {
      qrHandleExpired();
      return Promise.resolve();
    }
    qrState.claiming = true;
    return qrCallRpc('qr_login_client_claim', {
      p_session_id: qrState.sessionId,
      p_claim_secret: qrState.claimSecret
    })
      .then(function (res) {
        if (!qrState.open || runId !== qrState.runId) return;
        var st = String(res.status || '');
        if (st === 'scanned' && qrState.status !== 'scanned') {
          qrState.status = 'scanned';
          qrSetStageScanned(true);
          qrOverlay(true, 'QR terpindai! Cocokkan kode keamanan & ketuk Setujui di perangkatmu…', true);
          return;
        }
        if (st === 'expired') {
          qrHandleExpired();
          return;
        }
        if (st === 'cancelled') {
          qrHandleCancelled();
          return;
        }
        if (st === 'claimed' && typeof res.token_hash === 'string' && res.token_hash) {
          return qrVerifyAndFinish(res.token_hash, res.email || '', runId);
        }
      })
      .catch(function (err) {
        if (!qrState.open || runId !== qrState.runId) return;
        if (err && (err.code === 'expired' || err.status === 410)) {
          qrHandleExpired();
        }
      })
      .then(function () {
        if (runId === qrState.runId) qrState.claiming = false;
      });
  }

  function qrOnRealtimeStatus(status, runId) {
    if (!qrState.open || runId !== qrState.runId) return;
    if (status === 'scanned') {
      qrState.status = 'scanned';
      qrSetStageScanned(true);
      qrOverlay(true, 'QR terpindai! Cocokkan kode keamanan & ketuk Setujui di perangkatmu…', true);
    } else if (status === 'approved') {
      qrCheckOrClaim(runId);
    } else if (status === 'cancelled') {
      qrHandleCancelled();
    } else if (status === 'expired') {
      qrHandleExpired();
    }
  }

  function startQrSession() {
    var QR = qrLib();
    if (!QR || !window.crypto || !crypto.subtle || typeof crypto.getRandomValues !== 'function') {
      qrOverlay(true, 'Browser ini tidak mendukung komponen QR kriptografi aman.', false);
      return Promise.resolve();
    }
    qrStopWatchers(true);
    var runId = ++qrState.runId;
    qrState.status = 'creating';
    qrSetStageScanned(false);

    var box = $('wl-qr-box');
    var pairEl = $('wl-qr-pair');
    var timerEl = $('wl-qr-timer');
    var refreshBtn = $('wl-qr-refresh');
    if (box) box.innerHTML = '';
    if (pairEl) pairEl.textContent = '----';
    if (timerEl) timerEl.textContent = '--:--';
    if (refreshBtn) refreshBtn.disabled = true;
    qrOverlay(true, 'Menyiapkan QR Code aman…', true);

    var secretBytes = new Uint8Array(32);
    crypto.getRandomValues(secretBytes);
    var claimSecret = b64url(secretBytes);

    return sha256HexLocal(claimSecret)
      .then(function (claimSecretHash) {
        return qrCallRpc('qr_login_client_create', {
          p_claim_secret_hash: claimSecretHash,
          p_device_label: QR.detectDeviceLabel()
        });
      })
      .then(function (res) {
        if (!qrState.open || runId !== qrState.runId) return;
        var qrUrl = QR.buildQrUrl(res.session_id, res.scan_code, window.location.href);
        var svg = QR.encodeSvg(qrUrl, { size: 216, margin: 4 });
        if (box) box.innerHTML = svg;
        if (pairEl) pairEl.textContent = String(res.pair_code || '----');

        var expMs = Date.parse(res.expires_at);
        if (!isFinite(expMs) || expMs <= Date.now()) {
          expMs = Date.now() + (Number(res.ttl_seconds) || 180) * 1000;
        }
        qrState.sessionId = String(res.session_id);
        qrState.claimSecret = claimSecret;
        qrState.expiresAtMs = expMs;
        qrState.status = 'pending';
        qrOverlay(false, '', false);

        var updateClock = function () {
          if (!qrState.open || runId !== qrState.runId) return;
          var rem = qrState.expiresAtMs - Date.now();
          if (timerEl) timerEl.textContent = fmtRemaining(rem);
          if (rem <= 0) qrHandleExpired();
        };
        updateClock();
        qrState.tickTimer = setInterval(updateClock, 1000);

        // 1. Supabase Realtime listener (instan saat perangkat mobile scan / setujui)
        qrState.rtSub = QR.subscribeSession(base(), apiKey(), qrState.sessionId, function (st) {
          qrOnRealtimeStatus(st, runId);
        });

        // 2. Fallback polling ringan jika jaringan TV memblokir WebSocket
        qrState.pollTimer = setInterval(function () {
          qrCheckOrClaim(runId);
        }, 3200);
      })
      .catch(function (err) {
        if (!qrState.open || runId !== qrState.runId) return;
        qrState.status = 'error';
        qrOverlay(true, 'Gagal membuat QR Code: ' + (err && err.message ? err.message : 'Cek koneksi internet.'), false);
      })
      .then(function () {
        if (refreshBtn && runId === qrState.runId) refreshBtn.disabled = false;
      });
  }

  function openQrModal() {
    var modal = $('wl-qr-modal');
    if (!modal) return;
    qrState.open = true;
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    startQrSession();
  }

  function closeQrModal() {
    var modal = $('wl-qr-modal');
    if (!modal || !qrState.open) return;
    qrState.open = false;
    qrState.runId += 1;
    qrStopWatchers(true);
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    var qrBtn = $('wl-qr');
    if (qrBtn && typeof qrBtn.focus === 'function') {
      try { qrBtn.focus(); } catch (e) {}
    }
  }

  function boot() {
    // Login dibatalkan/gagal: tampilkan pesannya, pertahankan deep link, dan
    // tetap pasang kontrol agar pengguna dapat mencoba lagi tanpa reload.
    var hasAuthError = false;
    try {
      var params = new URLSearchParams(window.location.search);
      if (params.get('error')) {
        var desc = params.get('error_description') || '';
        var msg = /access_denied|cancelled/i.test(params.get('error') + ' ' + desc)
          ? 'Login dibatalkan. Silakan coba lagi.'
          : 'Login gagal: ' + (desc || params.get('error'));
        setStatus(msg, true, false);
        var forward = new URLSearchParams();
        ['song', 'qr', 'mode'].forEach(function (key) {
          var value = params.get(key);
          if (value) forward.set(key, value);
        });
        var query = forward.toString();
        history.replaceState(null, '', window.location.pathname + (query ? '?' + query : '') + (window.location.hash || ''));
        hasAuthError = true;
      }
    } catch (e) {}

    // sudah punya sesi valid -> langsung ke aplikasi, kecuali sedang
    // menampilkan error login agar retry tetap berada di halaman ini.
    if (!hasAuthError && readSession()) {
      setStatus('Sesi ditemukan, meneruskan ke Chiroot…', false, true);
      window.location.replace(appUrlWithParams());
      return;
    }

    var form = $('auth-form');
    if (form) form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = cleanEmailHint();
      if (!email.ok) return;
      startLogin({ loginHint: email.hint });
    });
    var google = $('wl-google');
    if (google) google.addEventListener('click', function () { startLogin(); });
    var signup = $('wl-signup');
    if (signup) signup.addEventListener('click', function () { startLogin({ signup: true, pickAccount: true }); });

    var qrBtn = $('wl-qr');
    if (qrBtn) qrBtn.addEventListener('click', openQrModal);
    var qrClose = $('wl-qr-close');
    if (qrClose) qrClose.addEventListener('click', closeQrModal);
    var qrBack = $('wl-qr-back');
    if (qrBack) qrBack.addEventListener('click', closeQrModal);
    var qrRefresh = $('wl-qr-refresh');
    if (qrRefresh) qrRefresh.addEventListener('click', function () { startQrSession(); });
    var qrModal = $('wl-qr-modal');
    if (qrModal) qrModal.addEventListener('click', function (e) {
      if (e.target === qrModal) closeQrModal();
    });
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('keydown', function (e) {
        if (e && e.key === 'Escape' && qrState.open) closeQrModal();
      });
    }

    // Auto-buka QR modal jika dipanggil dari Chiroot TV (?mode=qr atau #qr)
    try {
      var sp = new URLSearchParams(window.location.search);
      if (sp.get('mode') === 'qr' || window.location.hash === '#qr') {
        openQrModal();
      }
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  window.__chirootWelcomeTest = {
    openQrModal: openQrModal,
    closeQrModal: closeQrModal,
    qrState: qrState
  };
})();
