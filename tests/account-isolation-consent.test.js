const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = path => fs.readFileSync(path, 'utf8');

test('device consent is available on the landing, app, login, join, and legal pages', () => {
  for (const page of ['index.html', 'Main.html', 'welcome.html', 'join.html', 'privacy-policy.html', 'terms-of-service.html']) {
    const html = read(page);
    assert.match(html, /css\/consent\.css/, page + ' includes consent styles');
    assert.match(html, /js\/consent\.js/, page + ' loads consent controls');
    assert.match(html, /data-cookie-settings/, page + ' provides a way to reopen settings');
  }
});

test('optional analytics is not loaded before or after a consent choice', () => {
  const index = read('index.html');
  const consent = read('js/consent.js');
  assert.doesNotMatch(index, /googletagmanager|google-analytics|G-QK5TQ12FXN|\bgtag\s*\(/i);
  assert.doesNotMatch(consent, /googletagmanager|google-analytics|\bgtag\s*\(/i);
  assert.match(consent, /analytics:\s*!!choices\.analytics/);
  assert.match(consent, /categories\[category\]\s*===\s*true/);
});

test('browser preferences are account-scoped and local reads/writes require consent', () => {
  const app = read('js/app.js');
  const accountSwitcher = read('js/account-switcher.js');
  assert.match(app, /ChirootConsent\.allows\('preferences'\)/);
  assert.match(app, /localStorage\.setItem\(accountStorageKey\(key\), val\)/);
  assert.match(app, /chiroot_sidebar_v1/);
  assert.match(app, /user_settings remain available and synced as described in the consent UI/);
  assert.match(accountSwitcher, /'chiroot_sidebar_v1'/, 'removing a device account clears its scoped sidebar preference');
});

test('legacy account migration cannot resurrect poster history after preferences are denied', () => {
  const source = read('js/account-switcher.js');
  const start = source.indexOf('function caMigrateLegacyAccountData(userId) {');
  const end = source.indexOf('\nfunction caSetAccountHint', start);
  assert.ok(start >= 0 && end > start, 'account migration helper exists');
  const values = new Map([
    ['gramophone_state_v2', '{"currentIndex":2}'],
    ['chiroot_recap_store_v2', '{"v":2,"months":{}}'],
    ['chiroot_played_tracks_v1', '[{"title":"old"}]'],
    ['chiroot_played_tracks_v1:user-a', '[{"title":"scoped-old"}]']
  ]);
  const ctx = {
    caLegacyAuthIdAtLoad: 'user-a',
    caUserScopedStorageKey: (key, id) => key + ':' + encodeURIComponent(id),
    caStorageGet: key => values.has(key) ? values.get(key) : null,
    caStorageSet: (key, value) => { values.set(key, String(value)); return true; },
    localStorage: { removeItem: key => values.delete(String(key)) },
    window: { ChirootConsent: { allows: category => category !== 'preferences' } },
    ChirootConsent: { allows: () => false }
  };
  vm.createContext(ctx);
  vm.runInContext(source.slice(start, end) + '\ncaMigrateLegacyAccountData("user-a");', ctx);
  assert.equal(values.get('gramophone_state_v2:user-a'), '{"currentIndex":2}');
  assert.equal(values.get('chiroot_recap_store_v2:user-a'), '{"v":2,"months":{}}', 'first-party Recap data follows its separately disclosed product policy');
  assert.equal(values.has('chiroot_played_tracks_v1'), false);
  assert.equal(values.has('chiroot_played_tracks_v1:user-a'), false);
});

test('recent-track poster metadata follows the active account and requires preference consent', () => {
  const index = read('index.html');
  const main = read('Main.html');
  const consent = read('js/consent.js');
  assert.match(index, /function playedTracksStorageKey\(\)/);
  assert.match(index, /chiroot_active_account_v1/);
  assert.match(index, /localStorage\.getItem\(playedTracksStorageKey\(\)\)/);
  assert.match(index, /if \(!track \|\| !track\.title \|\| !preferencesAllowed\(\)\) return/);
  assert.doesNotMatch(index, /localStorage\.getItem\(["']chiroot_played_tracks_v1["']\)/);
  assert.match(main, /ChirootConsent\.allows\('preferences'\)/);
  assert.match(consent, /chiroot_played_tracks_v1:/);
  assert.match(consent, /function clearOptionalPreferences\(\)/);
});

test('device-local preferences are purged when optional consent is absent and UI documents them', () => {
  const consent = read('js/consent.js');
  const lang = read('js/Lang.js');
  const main = read('Main.html');
  assert.match(consent, /if \(!record \|\| !record\.categories\.preferences\) clearOptionalPreferences\(\)/);
  for (const key of ['chiroot_lang', 'chiroot_pn_seen_v1', 'chiroot_audio_output_v1', 'chiroot_theme_v1']) {
    assert.ok(consent.includes(key), 'consent cleanup covers ' + key);
  }
  assert.match(lang, /if \(preferencesAllowed\(\)\) localStorage\.setItem\(STORE_KEY, val\)/);
  assert.match(lang, /chiroot:consent-updated/);
  assert.match(main, /function pnPreferencesAllowed\(\)/);
  assert.match(main, /if \(categories\.preferences !== true\) \{\s*pnSeenMemory = \{\}/);
  assert.match(main, /function preferencesAllowed\(\)/);
  assert.match(consent, /riwayat poster tiga lagu terakhir/i);
});

test('OAuth popup storage is a short-lived signal without account identifiers', () => {
  const main = read('Main.html');
  const start = main.indexOf('function caFinishPopupOAuth');
  const end = main.indexOf('caGateHide();', start);
  assert.ok(start >= 0 && end > start);
  const relay = main.slice(start, end);
  assert.match(relay, /type: 'chiroot-oauth-complete'/);
  assert.match(relay, /localStorage\.setItem\('chiroot_oauth_done', JSON\.stringify\(payload\)\)/);
  assert.doesNotMatch(relay, /user_id|error: errMsg/);
  assert.match(main, /ev\.key === 'chiroot_oauth_done' && ev\.newValue/);
  assert.match(main, /localStorage\.removeItem\('chiroot_oauth_done'\)/);
});

test('draft legal pages remain explicitly non-indexed until owner/legal review is complete', () => {
  for (const page of ['privacy-policy.html', 'terms-of-service.html']) {
    const html = read(page);
    assert.match(html, /name="robots" content="noindex,follow"/);
    assert.doesNotMatch(html, /class=["'][^"']*\blegal-draft\b/, page + ' does not show the removed draft notice');
    assert.doesNotMatch(html, /Perlu (?:dilengkapi|ditinjau) sebelum publikasi/, page + ' does not show the removed notice text');
    assert.match(html, /ChirootDevTeam/, page + ' shows the verified manager name');
    assert.match(html, /mailto:arlandozigzag@gmail\.com/, page + ' shows the official contact email');
    assert.doesNotMatch(html, /\[Nama pihak pengelola yang terverifikasi\]/, page + ' manager placeholder is filled');
    assert.doesNotMatch(html, /\[alamat email atau kanal dukungan resmi\]/, page + ' contact placeholder is filled');
  }
  const terms = read('terms-of-service.html');
  assert.match(terms, /Seluruh konten dan layanan di platform ini dikelola oleh/);
  assert.match(terms, /dilindungi oleh undang-undang hak cipta yang berlaku/);
  assert.doesNotMatch(terms, /\[isi setelah dikonfirmasi pengelola dan ditinjau secara hukum\]/, 'legal terms placeholder is filled');
});

test('legal drafts provide reporting, account deletion, and privacy request information', () => {
  const terms = read('terms-of-service.html');
  const privacy = read('privacy-policy.html');
  for (const [page, html] of [['terms-of-service.html', terms], ['privacy-policy.html', privacy]]) {
    assert.doesNotMatch(html, /class="[^"]*\blegal-placeholder\b/, page + ' has no unfilled legal placeholders');
  }

  function section(html, id) {
    const match = html.match(new RegExp('<section\\b[^>]*\\bid="' + id + '"[^>]*>([\\s\\S]*?)</section>'));
    assert.ok(match, 'section ' + id + ' exists');
    return match[1];
  }
  const emailLink = '<a href="mailto:arlandozigzag@gmail.com">arlandozigzag@gmail.com</a>';
  const reporting = section(terms, 'use');
  const content = section(terms, 'content');
  const deletion = section(terms, 'data');
  const retention = section(privacy, 'retention');

  for (const [name, html] of [['reporting', reporting], ['content', content], ['deletion', deletion], ['privacy', retention]]) {
    assert.ok(html.includes(emailLink), name + ' includes a working email link');
  }
  assert.match(reporting, /masalah keamanan atau konten yang perlu ditinjau/);
  assert.match(content, /Keluhan hak cipta/);
  assert.match(deletion, /Keluar dari akun pada perangkat ini tidak menghapus data cloud/);
  assert.match(deletion, /Permintaan Penghapusan Akun\/Data/);
  assert.match(deletion, /Setelah verifikasi identitas/);
  assert.match(deletion, /Penghapusan bersifat permanen dan tidak dapat dibatalkan/);
  assert.match(retention, /Data server disimpan selama akun aktif/);
  assert.match(retention, /Salinan cadangan akan dihapus sesuai siklus retensi sistem/);
});
