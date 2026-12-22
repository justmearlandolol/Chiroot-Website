/* Chiroot account switcher. Sessions live in per-user auth-storage keys; the
   account registry below contains identity/display metadata only. */
const CHIROOT_ACCOUNTS_KEY = 'chiroot_accounts_v1';
const CHIROOT_ACCOUNTS_MAX = 5;
const CHIROOT_ACCOUNTS_FULL_MSG = 'Account penuh, silahkan hapus salah satu akun';
const CHIROOT_REMEMBER_CHOICE_KEY = 'chiroot_remember_choice_v1';
const CHIROOT_LAST_ACCOUNT_KEY = 'chiroot_last_account_v1';
const CHIROOT_PENDING_BOOT_KEY = 'chiroot_pending_account_boot_v1';
const CHIROOT_FORCE_PICKER_KEY = 'chiroot_force_account_picker_v1';
const caLegacyAuthIdAtLoad = (typeof caLegacyAuthOwnerId === 'function') ? caLegacyAuthOwnerId() : '';
let caSwitchBusy = false;
let caAccountsFullNoticed = false;
let caAccountManageMode = false;
let caAccountPickerBoot = false;
let caSelectedAccountId = '';
let caAccountPreviousFocus = null;

function caStorageGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}

function caStorageSet(key, value) {
  try { localStorage.setItem(key, String(value)); return true; } catch (e) { return false; }
}

function caAccountsLimit(rows) {
  return Array.isArray(rows) ? rows.slice(0, CHIROOT_ACCOUNTS_MAX) : [];
}

function caAccountMetadata(row) {
  if (!row || typeof row !== 'object') return null;
  const id = String(row.user_id || '').trim();
  if (!id || id.length > 180) return null;
  const profileImage = (typeof row.pfp === 'string' && row.pfp.length <= 120000) ? row.pfp : '';
  const banner = (typeof row.banner_color === 'string' && /^#[0-9a-f]{6}$/i.test(row.banner_color)) ? row.banner_color : '#1ed760';
  return {
    user_id: id,
    email: String(row.email || '').slice(0, 320),
    display_name: String(row.display_name || '').slice(0, 120),
    pfp: profileImage,
    banner_color: banner,
    saved_at: Number(row.saved_at) || Date.now()
  };
}

function caAccountsRaw() {
  try {
    const parsed = JSON.parse(caStorageGet(CHIROOT_ACCOUNTS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) { return []; }
}

function caAccountsRead() {
  const raw = caAccountsRaw();
  const rows = [];
  const seen = Object.create(null);
  let changed = false;
  raw.forEach(function (item) {
    const id = String(item && item.user_id || '').trim();
    if (!id || seen[id]) { changed = true; return; }
    // Keep the legacy cap before migrating inline tokens; rows beyond five are
    // discarded rather than copied into new session keys.
    if (rows.length >= CHIROOT_ACCOUNTS_MAX) { changed = true; return; }
    const clean = caAccountMetadata(item);
    if (!clean) { changed = true; return; }
    seen[id] = true;
    // Migrate legacy tokens out of the public account registry, then write only
    // the explicit metadata allow-list back to chiroot_accounts_v1.
    if (item.session) {
      const session = caValidateSessionShape(item.session, id);
      if (session && window.ChirootAuthStorage) {
        ChirootAuthStorage.writeSession(session, { userId: id, activate: false });
      }
      changed = true;
    }
    rows.push(clean);
  });
  if (changed) caAccountsWrite(rows, true);
  return rows;
}

function caAccountsWrite(list, quiet) {
  const source = Array.isArray(list) ? list : [];
  const unique = [];
  const seen = Object.create(null);
  source.forEach(function (item) {
    const clean = caAccountMetadata(item);
    if (!clean || seen[clean.user_id]) return;
    seen[clean.user_id] = true;
    unique.push(clean); // Explicit allow-list: never serialize access/refresh tokens.
  });
  const rows = caAccountsLimit(unique);
  if (unique.length > rows.length && !quiet) caAccountsFullWarn(false);
  if (!caStorageSet(CHIROOT_ACCOUNTS_KEY, JSON.stringify(rows)) && !quiet) {
    caSetAccountHint('Browser tidak dapat menyimpan daftar akun. Periksa ruang penyimpanan perangkat.');
  }
}

function caAccountsFull() {
  return caAccountsRead().length >= CHIROOT_ACCOUNTS_MAX;
}

function caAccountsFullWarn(force) {
  const hint = document.getElementById('acct-hint');
  if (hint && !caSwitchBusy) hint.textContent = CHIROOT_ACCOUNTS_FULL_MSG;
  if (force || !caAccountsFullNoticed) {
    caAccountsFullNoticed = true;
    if (typeof showToast === 'function') showToast(CHIROOT_ACCOUNTS_FULL_MSG);
  }
}

function caAccountRow(userId) {
  const id = String(userId || '');
  return caAccountsRead().find(function (row) { return row.user_id === id; }) || null;
}

function caAccountsForget(userId) {
  const id = String(userId || '');
  if (!id) return;
  caAccountsWrite(caAccountsRead().filter(function (row) { return row.user_id !== id; }));
  if (window.ChirootAuthStorage) ChirootAuthStorage.removeSession(id);
  if (ChirootAuth.session && ChirootAuth.session.user && String(ChirootAuth.session.user.id) === id) {
    ChirootAuth.session = null;
    ChirootAuth.profile = null;
    caAuthContextVersion++;
  }
}

function caAccountPutMetadata(item) {
  const clean = caAccountMetadata(item);
  if (!clean) return false;
  const rows = caAccountsRead();
  const idx = rows.findIndex(function (row) { return row.user_id === clean.user_id; });
  if (idx < 0 && rows.length >= CHIROOT_ACCOUNTS_MAX) {
    caAccountsFullWarn(false);
    return false;
  }
  if (idx >= 0) rows[idx] = Object.assign({}, rows[idx], clean, { saved_at: Date.now() });
  else rows.unshift(Object.assign({}, clean, { saved_at: Date.now() }));
  caAccountsWrite(rows, true);
  return true;
}

function caAccountRemember() {
  const session = caValidateSessionShape(ChirootAuth.session);
  if (!session) return false;
  const profile = ChirootAuth.profile || {};
  caSaveSession(session, { userId: session.user.id, activate: false });
  return caAccountPutMetadata({
    user_id: session.user.id,
    email: String(profile.email || session.user.email || ''),
    display_name: String(profile.display_name || ''),
    pfp: (profile.pfp && String(profile.pfp).length <= 120000) ? String(profile.pfp) : '',
    banner_color: profile.banner_color || '#1ed760',
    saved_at: Date.now()
  });
}

function caActiveUserId() {
  if (window.ChirootAuth && ChirootAuth.session && ChirootAuth.session.user) return String(ChirootAuth.session.user.id || '');
  return (window.ChirootAuthStorage && ChirootAuthStorage.activeUserId()) || '';
}

function caUserScopedStorageKey(baseKey, userId) {
  const id = String(userId || caActiveUserId() || '');
  return String(baseKey || '') + ':' + (id ? encodeURIComponent(id) : 'guest');
}

function caClearUserLocalData(userId) {
  const id = String(userId || '');
  if (!id) return;
  [
    'gramophone_state_v2',
    'chiroot_recap_store_v2',
    'gramophone_monthly_stats_v1',
    'chiroot_dynamic_songs_v1',
    'chiroot_played_tracks_v1',
    'chiroot_theme_v1',
    'chiroot_display_v1',
    'chiroot_sidebar_v1',
    'chiroot_autoplay_next_v1',
    'chiroot_disable_preloader_v1'
  ].forEach(function (key) {
    try { localStorage.removeItem(caUserScopedStorageKey(key, id)); } catch (e) {}
  });
  if (caStorageGet(CHIROOT_LAST_ACCOUNT_KEY) === id) {
    try { localStorage.removeItem(CHIROOT_LAST_ACCOUNT_KEY); } catch (e) {}
  }
}

function caAccountRows() {
  const active = caActiveUserId();
  return caAccountsRead().sort(function (a, b) {
    if (a.user_id === active) return -1;
    if (b.user_id === active) return 1;
    return (Number(b.saved_at) || 0) - (Number(a.saved_at) || 0);
  });
}

function caAccountInitials(row) {
  const src = String((row && (row.display_name || row.email)) || '?');
  return src.split(/[\s@._-]+/).filter(Boolean).slice(0, 2)
    .map(function (word) { return word.charAt(0).toUpperCase(); }).join('') || '?';
}

function caAccountLabel(row) {
  if (!row) return 'account';
  return String(row.display_name || row.email || 'Chiroot account').trim() || 'Chiroot account';
}

function caRememberChoice() {
  const value = caStorageGet(CHIROOT_REMEMBER_CHOICE_KEY);
  return value === null ? true : value !== '0';
}

function caSelectedChoice() {
  const checkbox = document.getElementById('acct-remember-choice');
  return checkbox ? !!checkbox.checked : caRememberChoice();
}

function caStoreRememberChoice(remember, userId) {
  caStorageSet(CHIROOT_REMEMBER_CHOICE_KEY, remember ? '1' : '0');
  const id = String(userId || '');
  if (remember && id) caStorageSet(CHIROOT_LAST_ACCOUNT_KEY, id);
  else if (!remember) {
    try { localStorage.removeItem(CHIROOT_LAST_ACCOUNT_KEY); } catch (e) {}
  }
}

function caRememberSelectedAccount(userId) {
  const id = String(userId || '');
  if (caSelectedChoice() && id) caStorageSet(CHIROOT_LAST_ACCOUNT_KEY, id);
  else {
    try { localStorage.removeItem(CHIROOT_LAST_ACCOUNT_KEY); } catch (e) {}
  }
}

function caMigrateLegacyAccountData(userId) {
  const id = String(userId || '');
  if (!id || !caLegacyAuthIdAtLoad || id !== caLegacyAuthIdAtLoad) return;
  [
    'gramophone_state_v2',
    'chiroot_recap_store_v2',
    'gramophone_monthly_stats_v1',
    'chiroot_played_tracks_v1'
  ].forEach(function (key) {
    const scoped = caUserScopedStorageKey(key, id);
    if (key === 'chiroot_played_tracks_v1' &&
        !(window.ChirootConsent && ChirootConsent.allows('preferences'))) {
      // This poster-history preference is optional. Never resurrect its legacy
      // value during account migration after preference consent was declined.
      try { localStorage.removeItem(key); localStorage.removeItem(scoped); } catch (e) {}
      return;
    }
    if (caStorageGet(scoped) !== null) return;
    const legacy = caStorageGet(key);
    if (legacy === null) return;
    if (caStorageSet(scoped, legacy)) {
      try { localStorage.removeItem(key); } catch (e) {}
    }
  });
}

function caSetAccountHint(message) {
  const hint = document.getElementById('acct-hint');
  if (hint) hint.textContent = String(message || '');
}

function caAccountHasSession(userId) {
  return !!(window.ChirootAuthStorage && ChirootAuthStorage.readSession(String(userId || '')));
}

function caSetSwitcherBusy(busy) {
  caSwitchBusy = !!busy;
  const modal = document.getElementById('acct-modal');
  if (modal) modal.classList.toggle('is-busy', !!busy);
  if (modal) modal.querySelectorAll('button').forEach(function (button) { button.disabled = !!busy; });
  const hint = document.getElementById('acct-hint');
  if (hint && busy) hint.textContent = 'Memvalidasi sesi akun…';
  if (!busy) {
    if (modal) modal.querySelectorAll('button').forEach(function (button) { button.disabled = false; });
    caRenderAccountList();
  }
}

function caStopPlaybackForSwitch() {
  try {
    audio.pause();
    audio.loop = false;
    audio.removeAttribute('src');
    audio.load();
    audio._resumeTime = 0;
  } catch (e) {}
  try { document.body.classList.remove('is-playing'); } catch (e) {}
  try {
    if (loopBtn) loopBtn.classList.remove('active');
    if (shuffleBtn) shuffleBtn.classList.remove('active');
  } catch (e) {}
  try {
    if (typeof isEggActive === 'boolean') isEggActive = false;
    if (typeof activeEggTrack !== 'undefined') activeEggTrack = null;
    if (typeof isPlaying === 'boolean') isPlaying = false;
    if (typeof setRepeatMode === 'function') { try { setRepeatMode(0, { save: false }); } catch (e) {} }
    else if (typeof isLoop === 'boolean') isLoop = false;
    if (typeof isShuffle === 'boolean') isShuffle = false;
    if (Array.isArray(playOrder)) playOrder = [];
    if (Array.isArray(playQueue)) playQueue = [];
  } catch (e) {}
}

function caMakeAccountAvatar(row) {
  const avatar = document.createElement('span');
  avatar.className = 'account-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  if (row.pfp) {
    const image = document.createElement('img');
    image.src = row.pfp;
    image.alt = '';
    image.loading = 'lazy';
    image.onerror = function () {
      image.remove();
      avatar.textContent = caAccountInitials(row);
    };
    avatar.appendChild(image);
  } else {
    avatar.textContent = caAccountInitials(row);
  }
  return avatar;
}

function caRenderAccountList() {
  const grid = document.getElementById('acct-list');
  if (!grid) return;
  const rows = caAccountRows();
  const active = caActiveUserId();
  if (!caSelectedAccountId || !rows.some(function (row) { return row.user_id === caSelectedAccountId; })) {
    const preferred = caStorageGet(CHIROOT_LAST_ACCOUNT_KEY) || active;
    caSelectedAccountId = rows.some(function (row) { return row.user_id === preferred; })
      ? preferred : (rows[0] ? rows[0].user_id : '');
  }
  grid.innerHTML = '';
  grid.classList.toggle('manage-mode', caAccountManageMode);
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'account-empty';
    empty.textContent = 'No remembered accounts on this device yet.';
    grid.appendChild(empty);
  }
  rows.forEach(function (row) {
    const isSelected = row.user_id === caSelectedAccountId;
    const isActive = row.user_id === active;
    const hasSession = caAccountHasSession(row.user_id);
    const tile = document.createElement('div');
    tile.className = 'account-tile-wrap' + (isSelected ? ' is-selected' : '') + (isActive ? ' is-active' : '') + (!hasSession ? ' needs-login' : '');
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'account-tile';
    pick.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    pick.setAttribute('aria-label', caAccountLabel(row) + (isActive ? ', active account' : '') + (hasSession ? '' : ', sign in required'));
    pick.addEventListener('click', function () {
      caSelectedAccountId = row.user_id;
      caSetAccountHint('');
      caRenderAccountList();
    });
    pick.appendChild(caMakeAccountAvatar(row));
    if (isActive) {
      const activeDot = document.createElement('span');
      activeDot.className = 'account-active-dot';
      activeDot.title = 'Active account';
      activeDot.setAttribute('aria-label', 'Active account');
      pick.appendChild(activeDot);
    }
    if (isSelected) {
      const selected = document.createElement('span');
      selected.className = 'account-selected-check';
      selected.setAttribute('aria-label', 'Selected account');
      selected.textContent = '✓';
      pick.appendChild(selected);
    }
    const name = document.createElement('span');
    name.className = 'account-tile-name';
    name.setAttribute('data-lang-skip', '');
    name.textContent = String(row.display_name || (row.email ? row.email.split('@')[0] : 'Chiroot account'));
    pick.appendChild(name);
    const state = document.createElement('span');
    state.className = 'account-tile-state';
    state.textContent = hasSession ? (isActive ? 'Active' : 'Ready to continue') : 'Sign in again';
    pick.appendChild(state);
    tile.appendChild(pick);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'account-remove';
    remove.textContent = '×';
    remove.title = 'Remove ' + caAccountLabel(row) + ' from this device';
    remove.setAttribute('aria-label', 'Remove ' + caAccountLabel(row) + ' from this device');
    remove.hidden = !caAccountManageMode;
    remove.addEventListener('click', function (event) {
      event.stopPropagation();
      caRemoveRememberedAccount(row.user_id);
    });
    tile.appendChild(remove);
    grid.appendChild(tile);
  });

  const add = document.createElement('button');
  add.type = 'button';
  add.id = 'acct-add';
  add.className = 'account-add-card' + (rows.length >= CHIROOT_ACCOUNTS_MAX ? ' is-full' : '');
  add.setAttribute('aria-label', rows.length >= CHIROOT_ACCOUNTS_MAX ? CHIROOT_ACCOUNTS_FULL_MSG : 'Add Account');
  add.title = rows.length >= CHIROOT_ACCOUNTS_MAX ? CHIROOT_ACCOUNTS_FULL_MSG : 'Add another Google account';
  add.innerHTML = '<span class="account-add-icon" aria-hidden="true">+</span><span class="account-add-label">Add Account</span>';
  add.addEventListener('click', caAccountAddNew);
  grid.appendChild(add);

  const continueButton = document.getElementById('acct-continue');
  const continueLabel = document.getElementById('acct-continue-label');
  const selectedRow = rows.find(function (row) { return row.user_id === caSelectedAccountId; });
  if (continueButton) continueButton.disabled = !!caSwitchBusy || !selectedRow;
  if (continueLabel) {
    const text = selectedRow ? caAccountLabel(selectedRow) : '';
    continueLabel.textContent = selectedRow ? ((caAccountHasSession(selectedRow.user_id) ? 'Continue as ' : 'Sign in as ') + text) : 'Continue';
  }
  const manage = document.getElementById('acct-manage');
  if (manage) manage.textContent = caAccountManageMode ? 'Done' : 'Manage Accounts';
  const currentOut = document.getElementById('acct-current-out');
  if (currentOut) {
    const hasActiveSession = !!(ChirootAuth.session && ChirootAuth.session.user);
    currentOut.hidden = !hasActiveSession;
    currentOut.disabled = !!caSwitchBusy || !hasActiveSession;
  }
  const allOut = document.getElementById('acct-all-out');
  if (allOut) {
    allOut.hidden = rows.length === 0;
    allOut.disabled = !!caSwitchBusy || rows.length === 0;
  }
  const checkbox = document.getElementById('acct-remember-choice');
  if (checkbox) checkbox.checked = caRememberChoice();
  if (rows.length >= CHIROOT_ACCOUNTS_MAX) caAccountsFullNoticed = false;
}

function caOpenAccountSwitcher(options) {
  options = options || {};
  const modal = document.getElementById('acct-modal');
  if (!modal) return;
  caAccountPreviousFocus = document.activeElement;
  caAccountPickerBoot = !!options.boot;
  caAccountManageMode = false;
  caRenderAccountList();
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('account-switcher-open');
  const close = document.getElementById('acct-close');
  if (close) close.hidden = caAccountPickerBoot || !(ChirootAuth.session && ChirootAuth.session.user);
  window.setTimeout(function () {
    const focusTarget = document.getElementById('acct-continue');
    const addButton = document.getElementById('acct-add');
    const target = focusTarget && !focusTarget.disabled ? focusTarget : addButton;
    if (target && !target.disabled) { try { target.focus(); } catch (e) {} }
  }, 60);
}

function caCloseAccountSwitcher() {
  const modal = document.getElementById('acct-modal');
  if (!modal || caAccountPickerBoot || !(ChirootAuth.session && ChirootAuth.session.user)) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('account-switcher-open');
  caAccountManageMode = false;
  if (caAccountPreviousFocus && document.contains(caAccountPreviousFocus)) {
    try { caAccountPreviousFocus.focus(); } catch (e) {}
  }
}

function caSetPendingAccountBoot(userId) {
  const id = String(userId || '');
  try {
    if (id) sessionStorage.setItem(CHIROOT_PENDING_BOOT_KEY, id);
    else sessionStorage.removeItem(CHIROOT_PENDING_BOOT_KEY);
    sessionStorage.removeItem(CHIROOT_FORCE_PICKER_KEY);
    return true;
  } catch (e) { return false; }
}

function caForcePickerNextBoot() {
  try {
    sessionStorage.removeItem(CHIROOT_PENDING_BOOT_KEY);
    sessionStorage.setItem(CHIROOT_FORCE_PICKER_KEY, '1');
  } catch (e) {}
  if (window.ChirootAuthStorage) ChirootAuthStorage.setActiveUserId('');
  if (window.location && typeof window.location.reload === 'function') window.location.reload();
  else window.location.replace('Main.html');
}

function caConsumePendingAccountBoot() {
  try {
    const forced = sessionStorage.getItem(CHIROOT_FORCE_PICKER_KEY) === '1';
    const id = sessionStorage.getItem(CHIROOT_PENDING_BOOT_KEY) || '';
    sessionStorage.removeItem(CHIROOT_FORCE_PICKER_KEY);
    sessionStorage.removeItem(CHIROOT_PENDING_BOOT_KEY);
    return { forcePicker: forced, userId: forced ? '' : String(id) };
  } catch (e) { return { forcePicker: false, userId: '' }; }
}

async function caFetchAsAccount(userId, session, url, options, retried) {
  let current = caValidateSessionShape(session, userId);
  if (!current) throw new Error('Sesi akun tidak ditemukan.');
  if (current.expires_at - Date.now() <= 60000) current = await caRefreshAccountSession(userId, current, true);
  const headers = Object.assign({}, options && options.headers || {}, {
    apikey: caApiKey(),
    Authorization: 'Bearer ' + current.access_token
  });
  let response;
  try {
    response = await caFetchWithTimeout(url, Object.assign({ credentials: 'omit' }, options || {}, { headers: headers }));
  } catch (e) {
    throw new Error('Tidak bisa terhubung ke server. Periksa koneksi internetmu.');
  }
  if (response.status === 401 && !retried) {
    const updated = await caRefreshAccountSession(userId, current, true);
    return caFetchAsAccount(userId, updated, url, options, true);
  }
  return { response: response, session: current };
}

async function caValidateRememberedAccount(userId, seed) {
  const id = String(userId || '');
  const initial = caValidateSessionShape(seed, id);
  if (!initial) throw new Error('Sesi tidak tersimpan. Login kembali ke akun ini.');
  const result = await caFetchAsAccount(id, initial,
    caBase() + '/rest/v1/profiles?select=id,display_name,email,pfp,banner_color,description,created_at&id=eq.' + encodeURIComponent(id) + '&limit=1',
    { method: 'GET' }, false);
  const text = await result.response.text();
  let rows = [];
  try { rows = text ? JSON.parse(text) : []; } catch (e) {}
  if (!result.response.ok) {
    throw new Error(caErrorFrom(rows, 'Sesi akun tidak dapat divalidasi (HTTP ' + result.response.status + ').'));
  }
  if (!Array.isArray(rows)) throw new Error('Respons profil tidak valid. Coba lagi.');
  if (!rows.length) {
    // An incomplete signup has no profile yet. Verify the actual Auth identity
    // before activating it; the next boot will resume mandatory onboarding.
    const auth = await caFetchAsAccount(id, result.session, caBase() + '/auth/v1/user', { method: 'GET' }, false);
    let user = null;
    try { user = await auth.response.json(); } catch (e) {}
    if (!auth.response.ok) throw new Error('Sesi akun tidak dapat divalidasi (HTTP ' + auth.response.status + ').');
    if (!user || String(user.id || '') !== id) throw new Error('Identitas akun tidak cocok. Login kembali.');
    return { session: auth.session, profile: null };
  }
  return { session: result.session, profile: caSanitizeProfile(rows[0], id) || rows[0] };
}

function caIsInvalidSessionError(message) {
  return /invalid[_ -]?grant|refresh token|session (?:not found|expired)|token (?:revoked|expired|invalid)|unauthorized|http 401|forbidden|http 403/i.test(String(message || ''));
}

async function caAccountActivate(userId) {
  if (caSwitchBusy) return;
  const id = String(userId || caSelectedAccountId || '');
  const row = caAccountRow(id);
  if (!row) {
    caSetAccountHint('Akun itu sudah tidak ada di daftar.');
    caRenderAccountList();
    return;
  }
  if (id === caActiveUserId() && ChirootAuth.session && ChirootAuth.profile) {
    caRememberSelectedAccount(id);
    caCloseAccountSwitcher();
    return;
  }
  const stored = caLoadSession(id);
  if (!stored) {
    caLoginRedirect({ mode: 'reauth', accountId: id, loginHint: row.email, pickAccount: true });
    return;
  }
  caSetSwitcherBusy(true);
  try {
    const checked = await caValidateRememberedAccount(id, stored);
    caSaveSession(checked.session, { userId: id, activate: false });
    const profile = checked.profile || {};
    caAccountPutMetadata({
      user_id: id,
      email: profile.email || row.email || checked.session.user.email,
      display_name: profile.display_name || row.display_name,
      pfp: checked.profile ? (profile.pfp || '') : row.pfp,
      banner_color: profile.banner_color || row.banner_color,
      saved_at: Date.now()
    });
    if (ChirootAuth.session && ChirootAuth.session.user) {
      try { saveState(true); } catch (e) {}
    }
    caRememberSelectedAccount(id);
    if (window.ChirootAuthStorage) ChirootAuthStorage.setActiveUserId(id);
    caAuthContextVersion++;
    try { caStopPlaybackForSwitch(); } catch (e) {}
    try { if (typeof caFetchCrate !== 'undefined' && caFetchCrate.invalidate) caFetchCrate.invalidate(); } catch (e) {}
    if (!caSetPendingAccountBoot(id)) throw new Error('Tidak dapat menyimpan pilihan akun untuk halaman berikutnya.');
    if (window.location && typeof window.location.reload === 'function') window.location.reload();
    else window.location.replace('Main.html');
  } catch (error) {
    const message = error && error.message ? String(error.message) : String(error);
    if (caIsInvalidSessionError(message)) {
      if (window.ChirootAuthStorage) ChirootAuthStorage.removeSession(id);
      caSetAccountHint('Sesi ' + caAccountLabel(row) + ' sudah kedaluwarsa atau dicabut. Pilih akun ini untuk login kembali.');
    } else {
      caSetAccountHint('Tidak dapat memvalidasi akun: ' + message);
    }
    caRenderAccountList();
  } finally {
    caSetSwitcherBusy(false);
  }
}

async function caRemoveRememberedAccount(userId) {
  const row = caAccountRow(userId);
  if (!row || caSwitchBusy) return;
  const id = row.user_id;
  if (!window.confirm('Remove ' + caAccountLabel(row) + ' from this device? This signs out this device only; cloud data is not deleted.')) return;
  const active = id === caActiveUserId();
  const session = (ChirootAuth.session && ChirootAuth.session.user && String(ChirootAuth.session.user.id) === id)
    ? ChirootAuth.session : caLoadSession(id);
  caSetSwitcherBusy(true);
  try {
    if (active) { try { saveState(true); } catch (e) {} }
    if (session) await caSignOutSession(session);
    caAccountsForget(id);
    caClearUserLocalData(id);
    if (active) {
      try { caStopPlaybackForSwitch(); } catch (e) {}
      caForcePickerNextBoot();
      return;
    }
    if (caSelectedAccountId === id) caSelectedAccountId = '';
    caSetAccountHint('Account removed from this device.');
  } finally {
    caSetSwitcherBusy(false);
  }
}

function caAccountAddNew() {
  if (caSwitchBusy) return;
  caAccountRemember();
  if (caAccountsFull()) {
    caAccountsFullWarn(true);
    return;
  }
  caLoginRedirect({ mode: 'add', pickAccount: true });
}

function caToggleAccountManage() {
  if (caSwitchBusy) return;
  caAccountManageMode = !caAccountManageMode;
  caRenderAccountList();
  caSetAccountHint(caAccountManageMode ? 'Remove an account to free one of the five device slots.' : '');
}

async function caSignOutAllAccounts() {
  if (caSwitchBusy) return;
  const rows = caAccountsRead();
  if (!rows.length) return;
  if (!window.confirm('Sign out of all accounts on this device? Your Chiroot cloud data will not be deleted. The account list can be used to sign in again.')) return;
  caSetSwitcherBusy(true);
  try {
    try { saveState(true); } catch (e) {}
    const sessions = rows.map(function (row) {
      return (ChirootAuth.session && ChirootAuth.session.user && String(ChirootAuth.session.user.id) === row.user_id)
        ? ChirootAuth.session : caLoadSession(row.user_id);
    });
    await Promise.all(sessions.map(function (session) { return session ? caSignOutSession(session) : Promise.resolve(false); }));
    rows.forEach(function (row) { if (window.ChirootAuthStorage) ChirootAuthStorage.removeSession(row.user_id); });
    // Keep non-secret account metadata so people can explicitly sign back in;
    // sign-out is distinct from removing an account from this device.
    if (window.ChirootAuthStorage) ChirootAuthStorage.setActiveUserId('');
    try { localStorage.removeItem(CHIROOT_LAST_ACCOUNT_KEY); } catch (e) {}
    caAuthContextVersion++;
    ChirootAuth.session = null;
    ChirootAuth.profile = null;
    try { caStopPlaybackForSwitch(); } catch (e) {}
    caForcePickerNextBoot();
  } finally {
    caSetSwitcherBusy(false);
  }
}

function caShowAccountPicker(message) {
  ChirootAuth.session = null;
  ChirootAuth.profile = null;
  caGateHide();
  caAccountPickerBoot = true;
  caOpenAccountSwitcher({ boot: true });
  if (message) caSetAccountHint(message);
  caSettled(false);
}

function caLoginFallbackUrl(message) {
  const current = new URLSearchParams((window.location && window.location.search) || '');
  const forward = new URLSearchParams();
  ['song', 'qr', 'mode'].forEach(function (key) {
    const value = current.get(key);
    if (value) forward.set(key, value);
  });
  if (message) {
    forward.set('error', 'login_gagal');
    forward.set('error_description', String(message).slice(0, 180));
  }
  const query = forward.toString();
  return 'welcome.html' + (query ? '?' + query : '');
}

function caShowLoginFallback(message) {
  const url = caLoginFallbackUrl(message);
  /* welcome.html redirects to the full app URL, not the bare page name. The
     full reload that caused was how a half-finished boot ended up showing an
     empty shell with no way back to sign-in, so always navigate this tab. */
  try {
    window.location.assign(url);
  } catch (e) {
    window.location.replace(url);
  }
}

function caInitAccountSwitcher() {
  const close = document.getElementById('acct-close');
  if (close) close.addEventListener('click', caCloseAccountSwitcher);
  const continueButton = document.getElementById('acct-continue');
  if (continueButton) continueButton.addEventListener('click', function () { caAccountActivate(caSelectedAccountId); });
  const manage = document.getElementById('acct-manage');
  if (manage) manage.addEventListener('click', caToggleAccountManage);
  const currentOut = document.getElementById('acct-current-out');
  if (currentOut) currentOut.addEventListener('click', function () { caAskSignOut(); });
  const allOut = document.getElementById('acct-all-out');
  if (allOut) allOut.addEventListener('click', caSignOutAllAccounts);
  const checkbox = document.getElementById('acct-remember-choice');
  if (checkbox) checkbox.addEventListener('change', function () {
    caStoreRememberChoice(checkbox.checked, caSelectedAccountId);
    caSetAccountHint(checkbox.checked
      ? 'Chiroot will remember this account on this device.'
      : 'The account list will stay saved; you will choose an account next time.');
  });
  const help = document.getElementById('acct-help');
  if (help) help.addEventListener('click', function () {
    caSetAccountHint('Accounts and authentication sessions are saved separately on this device. Removing an account here does not delete its Chiroot cloud data.');
  });
  const modal = document.getElementById('acct-modal');
  if (modal) modal.addEventListener('click', function (event) {
    if (event.target === modal) caCloseAccountSwitcher();
  });
  document.addEventListener('keydown', function (event) {
    const modalOpen = modal && modal.classList.contains('open');
    if (!modalOpen) return;
    if (event.key === 'Escape') { caCloseAccountSwitcher(); return; }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(modal.querySelectorAll('button:not(:disabled):not([hidden]), a[href], input:not(:disabled):not([hidden])'))
      .filter(function (el) { return !el.hidden && el.getAttribute('aria-hidden') !== 'true'; });
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  caRenderAccountList();
}

document.addEventListener('DOMContentLoaded', caInitAccountSwitcher);