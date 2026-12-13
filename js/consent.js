/* Device-specific consent. This module adds no analytics, advertising, or
   optional tracking script. Consent is separate from authentication storage. */
(function () {
  'use strict';

  const CONSENT_KEY = 'chiroot_device_consent_v1';
  const POLICY_VERSION = '2026-12-09';
  const OPTIONAL_STORAGE_KEYS = [
    'chiroot_lang',
    'chiroot_pn_seen_v1',
    'chiroot_audio_output_v1',
    'chiroot_played_tracks_v1',
    'chiroot_theme_v1',
    'chiroot_display_v1',
    'chiroot_sidebar_v1',
    'chiroot_autoplay_next_v1',
    'chiroot_disable_preloader_v1'
  ];
  const OPTIONAL_STORAGE_PREFIXES = [
    'chiroot_played_tracks_v1:',
    'chiroot_theme_v1:',
    'chiroot_display_v1:',
    'chiroot_sidebar_v1:',
    'chiroot_autoplay_next_v1:',
    'chiroot_disable_preloader_v1:',
    'chiroot_after_dark_v1_'
  ];
  let banner, overlay, dialog, lastFocus;

  function clearOptionalPreferences() {
    try {
      OPTIONAL_STORAGE_KEYS.forEach(function (key) { localStorage.removeItem(key); });
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && OPTIONAL_STORAGE_PREFIXES.some(function (prefix) { return key.indexOf(prefix) === 0; })) {
          localStorage.removeItem(key);
        }
      }
    } catch (e) {}
  }

  function readRecord() {
    try {
      const value = JSON.parse(localStorage.getItem(CONSENT_KEY) || 'null');
      if (!value || typeof value !== 'object' || value.version !== POLICY_VERSION ||
          !value.categories || typeof value.categories !== 'object' ||
          ['accepted', 'rejected', 'custom'].indexOf(value.status) === -1 ||
          value.categories.essential !== true ||
          typeof value.categories.preferences !== 'boolean' ||
          typeof value.categories.analytics !== 'boolean' ||
          typeof value.categories.marketing !== 'boolean' ||
          typeof value.updated_at !== 'string' || !Number.isFinite(Date.parse(value.updated_at))) return null;
      if (value.status === 'accepted' &&
          (!value.categories.preferences || !value.categories.analytics || !value.categories.marketing)) return null;
      if (value.status === 'rejected' &&
          (value.categories.preferences || value.categories.analytics || value.categories.marketing)) return null;
      return {
        status: value.status,
        categories: {
          essential: true,
          preferences: value.categories.preferences,
          analytics: value.categories.analytics,
          marketing: value.categories.marketing
        },
        updated_at: value.updated_at,
        version: POLICY_VERSION
      };
    } catch (e) { return null; }
  }

  function saveRecord(status, choices) {
    const record = {
      status: status,
      categories: {
        essential: true,
        preferences: !!choices.preferences,
        analytics: !!choices.analytics,
        marketing: !!choices.marketing
      },
      updated_at: new Date().toISOString(),
      version: POLICY_VERSION
    };
    if (!record.categories.preferences) clearOptionalPreferences();
    try {
      localStorage.setItem(CONSENT_KEY, JSON.stringify(record));
      document.documentElement.dataset.consent = status;
      document.dispatchEvent(new CustomEvent('chiroot:consent-updated', { detail: record }));
      banner.classList.remove('is-visible');
      closeSettings();
      return true;
    } catch (e) {
      setBanner(true);
      const text = banner && banner.querySelector('.cookie-banner-text');
      if (text) text.textContent = 'Pilihan belum tersimpan di browser ini. Coba lagi; fungsi akun dan pemutar tetap tersedia.';
      return false;
    }
  }

  function setBanner(show) {
    if (banner) banner.classList.toggle('is-visible', !!show);
  }

  function checkbox(id) { return dialog && dialog.querySelector('#' + id); }

  function openSettings() {
    if (!overlay || !dialog) return;
    const saved = readRecord();
    const defaults = saved ? saved.categories : { preferences: false, analytics: false, marketing: false };
    ['preferences', 'analytics', 'marketing'].forEach(function (name) {
      const input = checkbox('consent-' + name);
      if (input) input.checked = !!defaults[name];
    });
    lastFocus = document.activeElement;
    overlay.classList.add('is-open');
    overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('cookie-settings-open');
    const close = dialog.querySelector('[data-consent-close]');
    if (close) close.focus();
  }

  function closeSettings() {
    if (!overlay) return;
    overlay.classList.remove('is-open');
    overlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('cookie-settings-open');
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  }

  function acceptAll() { saveRecord('accepted', { preferences: true, analytics: true, marketing: true }); }
  function rejectOptional() { saveRecord('rejected', { preferences: false, analytics: false, marketing: false }); }
  function saveSettings() {
    saveRecord('custom', {
      preferences: !!checkbox('consent-preferences').checked,
      analytics: !!checkbox('consent-analytics').checked,
      marketing: !!checkbox('consent-marketing').checked
    });
  }

  function installMarkup() {
    if (!document.body) return;
    const bannerMarkup = document.createElement('section');
    bannerMarkup.className = 'cookie-banner';
    bannerMarkup.setAttribute('aria-labelledby', 'cookie-banner-title');
    bannerMarkup.setAttribute('aria-describedby', 'cookie-banner-copy');
    bannerMarkup.innerHTML = '<div class="cookie-banner-inner"><div class="cookie-banner-copy"><h2 class="cookie-banner-title" id="cookie-banner-title">Privasi Anda, pilihan Anda</h2><p class="cookie-banner-text" id="cookie-banner-copy">Chiroot memakai penyimpanan browser untuk login, keamanan, dan fungsi dasar. Pilihan preferensi, analitik, dan pemasaran bersifat opsional; fitur persetujuan ini tidak memuat pelacak opsional. Baca <a class="cookie-banner-link" href="privacy-policy.html">Kebijakan Privasi</a>.</p></div><div class="cookie-banner-actions"><button type="button" class="cookie-button" data-consent-settings>Pengaturan</button><button type="button" class="cookie-button" data-consent-reject>Tolak opsional</button><button type="button" class="cookie-button cookie-button-primary" data-consent-accept>Izinkan semua</button></div></div>';
    document.body.appendChild(bannerMarkup);
    banner = bannerMarkup;

    const sheet = document.createElement('div');
    sheet.className = 'cookie-settings-overlay';
    sheet.id = 'cookie-settings-overlay';
    sheet.setAttribute('aria-hidden', 'true');
    sheet.innerHTML = '<section class="cookie-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="cookie-settings-title" aria-describedby="cookie-settings-description"><header class="cookie-settings-header"><div><h2 id="cookie-settings-title">Pengaturan Cookie &amp; Penyimpanan Browser</h2><p class="cookie-settings-description" id="cookie-settings-description">Pilih kategori penyimpanan opsional pada perangkat ini. Penyimpanan esensial diperlukan untuk login, keamanan, fungsi inti, dan menyimpan pilihan privasi; kategori ini tidak dapat dimatikan. Anda dapat mengubah atau menarik pilihan opsional kapan saja.</p></div><button type="button" class="cookie-settings-close" data-consent-close aria-label="Tutup pengaturan privasi">×</button></header><div class="cookie-category"><div class="cookie-category-copy"><h3 class="cookie-category-name">Esensial <span class="cookie-always-on">Selalu aktif</span></h3><p>Diperlukan untuk autentikasi, keamanan, fungsi inti, dan menyimpan pilihan privasi Anda. File audio/sampul yang Anda tambahkan ke crate mode Guest disimpan lokal di IndexedDB perangkat; hapus track dari crate atau data situs browser untuk menghapusnya. Kategori ini tidak dapat dinonaktifkan di panel ini.</p></div><label class="cookie-switch"><input type="checkbox" checked disabled aria-label="Penyimpanan esensial selalu aktif"><span class="cookie-switch-track" aria-hidden="true"></span></label></div><div class="cookie-category"><div class="cookie-category-copy"><h3 class="cookie-category-name">Preferensi</h3><p>Mengizinkan penyimpanan bahasa, tema, mode tampilan, sidebar, putar otomatis, animasi pembuka, status patch notes, riwayat poster tiga lagu terakhir, perangkat output audio pilihan, serta status kartu After Dark dan pilihan gerakan dikurangi pada browser ini. Saat pilihan ini dimatikan, salinan lokal tersebut dihapus. Pengaturan yang Anda simpan ke akun Chiroot dapat tetap disinkronkan sebagai data akun; pilihan ini tidak mengubah login atau data akun tersebut.</p></div><label class="cookie-switch"><input type="checkbox" id="consent-preferences"><span class="cookie-switch-track" aria-hidden="true"></span></label></div><div class="cookie-category"><div class="cookie-category-copy"><h3 class="cookie-category-name">Analitik</h3><p>Kategori opsional untuk pengukuran penggunaan. Saat ini fitur persetujuan tidak mengaktifkan skrip analitik pihak ketiga. Recap adalah fitur produk Chiroot yang terpisah; lihat Kebijakan Privasi untuk penjelasan pencatatan Recap.</p></div><label class="cookie-switch"><input type="checkbox" id="consent-analytics"><span class="cookie-switch-track" aria-hidden="true"></span></label></div><div class="cookie-category"><div class="cookie-category-copy"><h3 class="cookie-category-name">Pemasaran</h3><p>Kategori opsional untuk penyimpanan iklan atau pemasaran. Fitur persetujuan ini tidak memuat pelacak pemasaran.</p></div><label class="cookie-switch"><input type="checkbox" id="consent-marketing"><span class="cookie-switch-track" aria-hidden="true"></span></label></div><div class="cookie-settings-actions"><button type="button" class="cookie-button" data-consent-reject>Tolak opsional</button><button type="button" class="cookie-button cookie-button-primary" data-consent-save>Simpan pilihan</button></div><p class="cookie-settings-note">Pilihan disimpan di browser perangkat ini, terpisah dari sesi masuk Chiroot. Status, kategori, waktu perubahan, dan versi kebijakan dicatat agar pilihan dapat ditinjau kembali.</p></section>';
    document.body.appendChild(sheet);
    overlay = sheet;
    dialog = sheet.querySelector('.cookie-settings-dialog');
  }

  function bind() {
    document.addEventListener('click', function (event) {
      const target = event.target.closest('[data-cookie-settings], [data-consent-settings], [data-consent-accept], [data-consent-reject], [data-consent-save], [data-consent-close]');
      if (!target) return;
      if (target.matches('[data-cookie-settings], [data-consent-settings]')) { event.preventDefault(); openSettings(); }
      else if (target.matches('[data-consent-accept]')) acceptAll();
      else if (target.matches('[data-consent-reject]')) rejectOptional();
      else if (target.matches('[data-consent-save]')) saveSettings();
      else if (target.matches('[data-consent-close]')) closeSettings();
    });
    window.addEventListener('storage', function (event) {
      if (!event || event.key !== CONSENT_KEY) return;
      const record = readRecord();
      if (!record || !record.categories.preferences) clearOptionalPreferences();
      document.documentElement.dataset.consent = record ? record.status : 'unknown';
      setBanner(!record);
      document.dispatchEvent(new CustomEvent('chiroot:consent-updated', {
        detail: record || { status: 'unknown', categories: { essential: true, preferences: false, analytics: false, marketing: false }, version: POLICY_VERSION }
      }));
    });
    overlay.addEventListener('click', function (event) { if (event.target === overlay) closeSettings(); });
    document.addEventListener('keydown', function (event) {
      if (!overlay.classList.contains('is-open')) return;
      if (event.key === 'Escape') { closeSettings(); return; }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialog.querySelectorAll('button:not(:disabled):not([hidden]), input:not(:disabled):not([hidden])'));
      if (!focusable.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
  }

  function allows(category) {
    if (category === 'essential') return true;
    const record = readRecord();
    return !!(record && record.categories && record.categories[category] === true);
  }

  function init() {
    installMarkup();
    bind();
    const record = readRecord();
    if (!record || !record.categories.preferences) clearOptionalPreferences();
    if (record) {
      document.documentElement.dataset.consent = record.status;
      setBanner(false);
    } else {
      document.documentElement.dataset.consent = 'unknown';
      setBanner(true);
    }
  }

  // The optional preloader needs the same consent check before first paint.
  window.ChirootConsent = Object.freeze({
    key: CONSENT_KEY,
    version: POLICY_VERSION,
    get: readRecord,
    allows: allows,
    openSettings: openSettings,
    acceptAll: acceptAll,
    rejectOptional: rejectOptional
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
