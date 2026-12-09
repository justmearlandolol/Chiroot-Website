/* Chiroot browser auth storage.
   Supabase Auth is currently integrated through the Auth/REST HTTP endpoints (not
   supabase-js). Keep every user's rotating session in its own localStorage key;
   the public account registry stores profile metadata only. */
(function (root) {
  'use strict';

  var LEGACY_SESSION_KEY = 'chiroot_auth_v1';
  var ACTIVE_ACCOUNT_KEY = 'chiroot_active_account_v1';
  var ACCOUNT_SESSION_PREFIX = 'chiroot_auth_account_v1:';
  var OAUTH_VERIFIER_PREFIX = 'chiroot_pkce_v2:';
  var OAUTH_TRANSACTION_PREFIX = 'chiroot_oauth_tx_v1:';
  var REFRESH_LOCK_PREFIX = 'chiroot_auth_refresh_lock_v1:';
  var MAX_TRANSACTION_AGE_MS = 15 * 60 * 1000;
  var REFRESH_LOCK_TTL_MS = 20 * 1000;

  function localStore() {
    try { return root.localStorage || null; } catch (e) { return null; }
  }

  function sessionStore() {
    try { return root.sessionStorage || null; } catch (e) { return null; }
  }

  function cleanId(value) {
    var id = String(value == null ? '' : value).trim();
    return id && id.length <= 180 ? id : '';
  }

  function expireMs(value) {
    var n = Number(value);
    if (!isFinite(n) || n <= 0) return 0;
    return n < 1e12 ? n * 1000 : n;
  }

  function normalizeSession(raw, expectedUserId) {
    if (!raw || typeof raw !== 'object') return null;
    var user = raw.user;
    var userId = cleanId(user && user.id);
    if (!userId || (expectedUserId && userId !== cleanId(expectedUserId))) return null;
    if (typeof raw.access_token !== 'string' || !raw.access_token ||
        typeof raw.refresh_token !== 'string' || !raw.refresh_token) return null;
    var expiresAt = expireMs(raw.expires_at);
    if (!expiresAt && Number(raw.expires_in) > 0) expiresAt = Date.now() + Number(raw.expires_in) * 1000;
    if (!expiresAt) return null;
    return {
      access_token: raw.access_token,
      refresh_token: raw.refresh_token,
      expires_at: expiresAt,
      user: {
        id: userId,
        email: typeof user.email === 'string' ? user.email : ''
      }
    };
  }

  function readJson(store, key) {
    if (!store) return null;
    try {
      var raw = store.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function writeJson(store, key, value) {
    if (!store) return false;
    try {
      store.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) { return false; }
  }

  function removeKey(store, key) {
    if (!store) return;
    try { store.removeItem(key); } catch (e) {}
  }

  function sessionKey(userId) {
    var id = cleanId(userId);
    return id ? ACCOUNT_SESSION_PREFIX + encodeURIComponent(id) : '';
  }

  function readScopedSession(userId) {
    var id = cleanId(userId);
    if (!id) return null;
    var s = localStore();
    return normalizeSession(readJson(s, sessionKey(id)), id);
  }

  function readLegacySession() {
    var s = localStore();
    return normalizeSession(readJson(s, LEGACY_SESSION_KEY));
  }

  function writeAccountSession(session, options) {
    options = options || {};
    var valid = normalizeSession(session, options.userId || '');
    if (!valid) return false;
    var store = localStore();
    if (!store) return false;

    // Preserve a different legacy account before an OAuth login overwrites the
    // old shared key. Never leave a stale global session to be picked up later.
    var legacy = normalizeSession(readJson(store, LEGACY_SESSION_KEY));
    if (legacy && legacy.user.id !== valid.user.id && !readScopedSession(legacy.user.id)) {
      if (!writeJson(store, sessionKey(legacy.user.id), legacy)) return false;
    }
    if (!writeJson(store, sessionKey(valid.user.id), valid)) return false;
    if (legacy) removeKey(store, LEGACY_SESSION_KEY);
    if (options.activate === true && !setActiveUserId(valid.user.id)) return false;
    return true;
  }

  function readSession(userId) {
    var requestedId = cleanId(userId);
    var store = localStore();
    if (requestedId) {
      var scoped = readScopedSession(requestedId);
      if (scoped) return scoped;
      var legacyForRequested = normalizeSession(readJson(store, LEGACY_SESSION_KEY), requestedId);
      if (legacyForRequested) {
        writeAccountSession(legacyForRequested, { userId: requestedId, activate: false });
        return legacyForRequested;
      }
      return null;
    }

    var activeId = activeUserId();
    if (activeId) {
      var activeSession = readScopedSession(activeId);
      if (activeSession) return activeSession;
      var legacyForActive = normalizeSession(readJson(store, LEGACY_SESSION_KEY), activeId);
      if (legacyForActive) {
        writeAccountSession(legacyForActive, { userId: activeId, activate: false });
        return legacyForActive;
      }
      // A stale active-account pointer must not silently adopt a different
      // account's legacy session. Let the account picker or explicit login
      // resolve the mismatch instead.
      return null;
    }

    // One-time migration for installs that predate per-account session keys.
    var legacy = readLegacySession();
    if (legacy) {
      writeAccountSession(legacy, { userId: legacy.user.id, activate: true });
      return legacy;
    }
    return null;
  }

  function activeUserId() {
    var store = localStore();
    try { return cleanId(store && store.getItem(ACTIVE_ACCOUNT_KEY)); } catch (e) { return ''; }
  }

  function setActiveUserId(userId) {
    var id = cleanId(userId);
    var store = localStore();
    if (!store) return false;
    if (!id) {
      removeKey(store, ACTIVE_ACCOUNT_KEY);
      return true;
    }
    try { store.setItem(ACTIVE_ACCOUNT_KEY, id); return true; } catch (e) { return false; }
  }

  function removeSession(userId) {
    var id = cleanId(userId);
    if (!id) return;
    var store = localStore();
    removeKey(store, sessionKey(id));
    var legacy = normalizeSession(readJson(store, LEGACY_SESSION_KEY));
    if (legacy && legacy.user.id === id) removeKey(store, LEGACY_SESSION_KEY);
    if (activeUserId() === id) removeKey(store, ACTIVE_ACCOUNT_KEY);
  }

  function createId() {
    try {
      if (root.crypto && typeof root.crypto.randomUUID === 'function') return root.crypto.randomUUID();
      if (root.crypto && typeof root.crypto.getRandomValues === 'function') {
        var bytes = new Uint8Array(16);
        root.crypto.getRandomValues(bytes);
        return Array.prototype.map.call(bytes, function (b) { return (b + 256).toString(16).slice(1); }).join('');
      }
    } catch (e) {}
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 18);
  }

  function createOAuthTransaction(verifier, details) {
    if (typeof verifier !== 'string' || !verifier) throw new Error('PKCE verifier tidak tersedia.');
    var store = sessionStore();
    if (!store) throw new Error('Penyimpanan sesi browser tidak tersedia. Coba buka Chiroot di tab baru.');
    var id = createId();
    var record = Object.assign({}, details || {}, { id: id, created_at: Date.now() });
    try {
      store.setItem(OAUTH_VERIFIER_PREFIX + id, verifier);
      store.setItem(OAUTH_TRANSACTION_PREFIX + id, JSON.stringify(record));
    } catch (e) {
      removeKey(store, OAUTH_VERIFIER_PREFIX + id);
      removeKey(store, OAUTH_TRANSACTION_PREFIX + id);
      throw new Error('Tidak dapat menyimpan konteks login aman di browser.');
    }
    return id;
  }

  function readOAuthTransaction(id) {
    var txId = cleanId(id);
    if (!txId) return null;
    var store = sessionStore();
    var record = readJson(store, OAUTH_TRANSACTION_PREFIX + txId);
    if (!record || record.id !== txId || !Number(record.created_at) ||
        Date.now() - Number(record.created_at) > MAX_TRANSACTION_AGE_MS) {
      clearOAuthTransaction(txId);
      return null;
    }
    return record;
  }

  function readOAuthVerifier(id) {
    var txId = cleanId(id);
    if (!txId) return '';
    var store = sessionStore();
    if (!store) return '';
    try { return String(store.getItem(OAUTH_VERIFIER_PREFIX + txId) || ''); } catch (e) { return ''; }
  }

  function clearOAuthTransaction(id) {
    var txId = cleanId(id);
    if (!txId) return;
    var store = sessionStore();
    removeKey(store, OAUTH_VERIFIER_PREFIX + txId);
    removeKey(store, OAUTH_TRANSACTION_PREFIX + txId);
  }

  function delay(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function withAccountRefreshLock(userId, work) {
    var id = cleanId(userId);
    if (!id || typeof work !== 'function') throw new Error('Konteks refresh akun tidak valid.');
    var lockName = 'chiroot-auth-refresh-' + id;
    var locks = null;
    try { locks = root.navigator && root.navigator.locks; } catch (e) { locks = null; }
    if (locks && typeof locks.request === 'function') {
      // Do not catch/retry callback errors here: a refresh may already have
      // rotated the token before a later failure, so running work twice can
      // invalidate the newly-issued refresh token.
      return await locks.request(lockName, { mode: 'exclusive' }, work);
    }

    var store = localStore();
    if (!store) return work();
    var key = REFRESH_LOCK_PREFIX + encodeURIComponent(id);
    var owner = createId();
    for (var attempt = 0; attempt < 100; attempt++) {
      var now = Date.now();
      var current = readJson(store, key);
      if (!current || Number(current.expires_at) <= now) {
        if (writeJson(store, key, { owner: owner, expires_at: now + REFRESH_LOCK_TTL_MS })) {
          // Verify our lease after yielding to the event loop. If another tab won
          // the write race, wait for it to refresh and then use its stored token.
          await delay(15);
          var claimed = readJson(store, key);
          if (claimed && claimed.owner === owner) {
            try { return await work(); }
            finally {
              var latest = readJson(store, key);
              if (latest && latest.owner === owner) removeKey(store, key);
            }
          }
        }
      }
      await delay(100);
    }
    throw new Error('Akun sedang memperbarui sesi di tab lain. Coba lagi sebentar.');
  }

  root.ChirootAuthStorage = {
    LEGACY_SESSION_KEY: LEGACY_SESSION_KEY,
    ACTIVE_ACCOUNT_KEY: ACTIVE_ACCOUNT_KEY,
    ACCOUNT_SESSION_PREFIX: ACCOUNT_SESSION_PREFIX,
    OAUTH_TRANSACTION_QUERY: 'chiroot_oauth_tx',
    sessionKey: sessionKey,
    normalizeSession: normalizeSession,
    readSession: readSession,
    readScopedSession: readScopedSession,
    writeSession: function (session, options) {
      options = Object.assign({ activate: true }, options || {});
      return writeAccountSession(session, options);
    },
    removeSession: removeSession,
    activeUserId: activeUserId,
    setActiveUserId: setActiveUserId,
    createOAuthTransaction: createOAuthTransaction,
    readOAuthTransaction: readOAuthTransaction,
    readOAuthVerifier: readOAuthVerifier,
    clearOAuthTransaction: clearOAuthTransaction,
    withAccountRefreshLock: withAccountRefreshLock
  };
})(typeof window !== 'undefined' ? window : globalThis);
