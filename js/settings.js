/* ==========================================================================
   Chiroot — Redirect Shim untuk settings.html
   Settings kini menjadi subpage langsung di dalam Main.html (#/settings).
   Halaman lama ini mengalihkan pengguna langsung ke Main.html#/settings
   (atau welcome.html jika belum masuk).
   ========================================================================== */
(function () {
  'use strict';

  var hasSession = false;
  try {
    var storage = window.ChirootAuthStorage;
    var session = storage && typeof storage.readSession === 'function' ? storage.readSession() : null;
    hasSession = !!(session && session.access_token && session.user && session.user.id && Number(session.expires_at) > Date.now());
  } catch (e) {}

  var search = '';
  try {
    var sp = new URLSearchParams(window.location.search || '');
    var fwd = new URLSearchParams();
    if (sp.get('song')) fwd.set('song', sp.get('song'));
    if (sp.get('qr')) fwd.set('qr', sp.get('qr'));
    var qs = fwd.toString();
    if (qs) search = '?' + qs;
  } catch (e) {}

  if (!hasSession) {
    window.location.replace('welcome.html' + search);
  } else {
    window.location.replace('Main.html' + search + '#/settings');
  }
})();
