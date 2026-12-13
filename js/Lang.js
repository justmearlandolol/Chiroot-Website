(function () {
  var STORE_KEY = 'chiroot_lang';
  var storedPreferenceAtBoot = false;

  function preferencesAllowed() {
    try { return !!(window.ChirootConsent && window.ChirootConsent.allows('preferences')); } catch (e) { return false; }
  }

  var DICT = {
    'Ambil Data': 'Fetch Data',
    'pakai cover': 'use cover',
    'Tutup Laporan': 'Close Report',
    'Tutup': 'Close',
    'Output default': 'Default output',
    'Pilih headset': 'Pick headset',
    'Halo! Buat profil kamu': 'Hi! Set up your profile',
    'Pilih Foto Profil': 'Choose Profile Photo',
    'Nama': 'Name',
    'Simpan & Mulai': 'Save & Start',
    'Edit Profil': 'Edit Profile',
    'Ganti Foto': 'Change Photo',
    'Batal': 'Cancel',
    'Simpan Profil': 'Save Profile',
    'Ganti Akun': 'Switch Account',
    'Login akun Google lain': 'Sign in with another Google account',
    'Lagu tersimpan di device ini': 'Songs saved on this device',
    'Lanjut sebagai Guest': 'Continue as Guest',
    'Semua Patch Notes': 'All Patch Notes',
    'Terbaru': 'Latest',
    'Riwayat': 'History',
    'Masuk ke Chiroot': 'Sign in to Chiroot',
    'Coba Lagi': 'Retry',
    'aktif': 'active',
    'langsung': 'ready',
    'perlu refresh': 'needs refresh',
    'Akun Chiroot': 'Chiroot Account',
    'Lepas akun ini dari device': 'Remove this account from the device',
    'PEMELIHARAAN': 'MAINTENANCE',
    'UPDATE FITUR': 'FEATURE UPDATE',
    'Tidak ada rincian.': 'No details.',
    'Januari': 'January',
    'Februari': 'February',
    'Maret': 'March',
    'Mei': 'May',
    'Juni': 'June',
    'Juli': 'July',
    'Agustus': 'August',
    'Oktober': 'October',
    'Desember': 'December',
    'Kamu masih mode Guest record ini cuma kesimpen di browser sekarang,Kalau cache dibersihin atau ganti device, lagunya ikut hilang.': 'You are still in Guest mode — these records only live in this browser. If the cache is cleared or you switch devices, the songs are gone.',
    'Login Google biar semua record kamu diinget & bisa dibuka lagi dari device manapun.': 'Sign in with Google so all your records are remembered & can be opened again from any device.',
    'putar & tambahkan ke Crate': 'play & add to Crate',
    'Statistik pemakaian & track favorit': 'Play stats & favorite tracks',
    'Belum ada track': 'No tracks yet',
    'Putar musik untuk merekam stats': 'Play music to record stats',
    'Tekan \u201CPilih headset\u201D untuk memberi izin dan menampilkan perangkat audio.': 'Press \u201CPick headset\u201D to grant permission and list audio devices.',
    'Kelola crate dan data kamu. Lagu tersinkron di akun Google.': 'Manage your crate and data. Songs are synced to your Google account.',
    'Simpan semua lagu crate ke satu file ZIP, atau pulihkan lagu dari file ZIP backup.': 'Save all crate songs into one ZIP file, or restore songs from a ZIP backup file.',
    'Hapus seluruh data dan kembalikan ke piringan hitam demo.': 'Delete all data and restore the demo vinyl.',
    'Akun Google baru terdeteksi. Lengkapi profil dulu untuk membuka Chiroot.': 'A new Google account was detected. Complete your profile first to unlock Chiroot.',
    'Tulisan kecil yang muncul di profil kamu\u2026': 'Short text shown on your profile\u2026',
    'nama@gmail.com': 'name@gmail.com',
    'Ganti warna banner': 'Change banner color',
    'Keluarkan dari antrean': 'Remove from queue',
    'Kosongkan antrean': 'Clear queue',
    'Pilih headset Bluetooth': 'Choose Bluetooth headset',
    'Warna custom': 'Custom color',
    'Antrean lagu': 'Song queue',
    'Pengaturan profil': 'Profile settings',
    'Sapaan dan akun': 'Greeting and account',
    'Preview profil': 'Profile preview',
    'Belum ada akun yang tersimpan di device ini. Login Google satu kali, setelah itu pindah akun tinggal klik.': 'No accounts saved on this device yet. Sign in with Google once, then switching is just one click.',
    'Crate kosong \u2013 Add Music dulu ya!': 'Your crate is empty \u2014 Add Music first!',
    'Antrean dikosongkan': 'Queue cleared',
    'Auto-fill YouTube berhasil!': 'YouTube auto-fill worked!',
    'Backup ZIP dibuat': 'Backup ZIP created',
    'Belum ada patch notes tersedia.': 'No patch notes available yet.',
    'Cover ditolak \u2013 harus JPG/PNG': 'Cover rejected \u2014 must be JPG/PNG',
    'Crate dikosongkan': 'Crate emptied',
    'Email tidak valid.': 'Invalid email.',
    'Nama tidak boleh kosong.': 'Name cannot be empty.',
    'Nama wajib diisi ya.': 'Name is required.',
    'Paste link YouTube dulu bro!': 'Paste a YouTube link first!',
    'Pilih foto profil dulu (PNG / JPEG / WEBP).': 'Pick a profile photo first (PNG / JPEG / WEBP).',
    'Profil tersimpan': 'Profile saved',
    'Statistik bulanan telah direset': 'Monthly stats have been reset',
    'Upload ditolak \u2013 hanya MP3': 'Upload rejected \u2014 MP3 only',
    'Lagu gagal diputar \u2013 cek koneksi lalu tap Play lagi': 'Playback failed \u2014 check your connection then tap Play again',
    'Menghapus crate\u2026': 'Deleting crate\u2026',
    'Metadata ditemukan, mengambil thumbnail...': 'Metadata found, fetching thumbnail\u2026',
    'Akun itu sudah tidak ada di daftar.': 'That account is no longer in the list.',
    'Reverb aktif': 'Reverb on',
    'Reverb nonaktif': 'Reverb off',
    'Akun aktif dilepas dari daftar (kamu tetap login di akun itu).': 'Active account removed from the list (you stay signed in to it).',
    'Akun dilepas dari daftar.': 'Account removed from the list.',
    'Pengaturan': 'Settings',
    'Login Perangkat': 'Device Sign-In',
    'Pindai kode QR dari halaman login Chiroot di perangkat lain.': 'Scan the QR code shown on another device’s Chiroot login screen.',
    'Buka Kamera': 'Open Camera',
    'Tutup Kamera': 'Close Camera',
    'Ganti Kamera': 'Switch Camera',
    'Pilih Gambar QR': 'Choose QR Image',
    'Arahkan kamera ke QR Code pada layar Chiroot TV atau perangkat tujuan.': 'Point your camera at the QR code on Chiroot TV or the target device.',
    'Konfirmasi Keamanan Login Perangkat': 'Device Sign-In Security Check',
    'Perangkat tujuan': 'Target device',
    'Kode keamanan layar': 'Screen security code',
    'Akun yang masuk': 'Account signing in',
    'Pastikan Kode Keamanan 4 karakter di atas sama persis dengan yang tampil di layar perangkat tujuan. Jangan setujui jika kamu tidak sedang meminta login sendiri.': 'Make sure the 4-character security code above matches the screen on the target device. Do not approve unless you requested this sign-in yourself.',
    'Tolak / Batal': 'Decline / Cancel',
    'Setujui & Masuk': 'Approve & Sign In',
    'Latar & Tampilan': 'Background & Appearance',
    'Pilih tema Chiroot atau ikuti tema perangkatmu.': 'Choose Chiroot’s theme or follow your device setting.',
    'Gelap': 'Dark',
    'Terang': 'Light',
    'Sistem': 'System',
    'Tema gelap': 'Dark theme',
    'Tema terang': 'Light theme',
    'Tema sistem': 'System theme',
    'Pemutaran': 'Playback',
    'Mode Pemutar': 'Player Mode',
    'Mode tampilan pemutar': 'Player display mode',
    'Cover Art di Pemutar': 'Cover Art in Player',
    'Tampilkan sampul lagu di tampilan pemutar.': 'Show album artwork in the player view.',
    'Tampilkan cover art di pemutar': 'Show cover art in player',
    'Putar Otomatis': 'Auto Play',
    'Putar lagu berikutnya secara otomatis.': 'Play the next song automatically.',
    'Putar lagu berikutnya secara otomatis': 'Play the next song automatically',
    'Lewati animasi pembuka agar Chiroot terasa lebih cepat saat dibuka.': 'Skip the optional intro animation so Chiroot opens faster.',
    'penyimpanan preferensi': 'preference storage',
    'Backup Koleksi': 'Collection Backup',
    'Export koleksi': 'Export collection',
    'Simpan semua lagu crate ke satu file ZIP.': 'Save all crate songs into a single ZIP file.',
    'Import koleksi': 'Import collection',
    'Pulihkan lagu dari file ZIP backup Chiroot.': 'Restore songs from a Chiroot ZIP backup.',
    'Hapus semua lagu dari crate akun ini secara permanen. Ekspor backup terlebih dahulu.': 'Permanently delete every song from this account’s crate. Export a backup first.',
    'Reset Seluruh Crate': 'Reset Entire Crate',
    'Hapus seluruh crate?': 'Delete entire crate?',
    'Semua lagu di crate akun ini akan dihapus, termasuk audio dan sampul yang tidak dipakai lagi. Tindakan ini tidak bisa dibatalkan.': 'Every song in this account’s crate will be deleted, along with unused audio and cover files. This action cannot be undone.',
    'Hapus seluruh crate': 'Delete entire crate',
    'Tentang Chiroot': 'About Chiroot',
    'Buka Studio Katalog': 'Open Catalog Studio',
    'Panel Admin lengkap': 'Full Admin Panel',
    'Nama tampilan': 'Display name',
    'Foto profil': 'Profile photo',
    'PNG, JPG, WebP · maks. 5 MB': 'PNG, JPG, WebP · max 5 MB',
    'GIF animasi atau PNG · maks. 15 MB': 'Animated GIF or PNG · max 15 MB',
    'Pilih': 'Choose',
    'Pilih foto profil': 'Choose profile photo',
    'Hapus foto profil': 'Remove profile photo',
    'Pilih banner': 'Choose banner',
    'Hapus banner': 'Remove banner',
    'Progres foto profil': 'Profile photo progress',
    'Progres banner': 'Banner progress',
    'Batalkan': 'Cancel',
    'Urungkan': 'Undo',
    'Batalkan unggahan': 'Cancel upload',
    'Mengunggah…': 'Uploading…',
    'Menyimpan…': 'Saving…',
    'Menyimpan perubahan…': 'Saving changes…',
    'Gambar dioptimalkan otomatis. Foto dan banner tersimpan di penyimpanan publik dan bisa dilihat oleh siapa pun yang punya tautannya.': 'Images are optimized automatically. Profile photos and banners are stored in public storage and viewable by anyone with the link.',
    'Bio, email profil & warna banner': 'Bio, profile email & banner color',
    'Ceritakan sedikit tentang dirimu…': 'Tell a little about yourself…',
    'Email profil': 'Profile email',
    'Tidak mengubah email login Google.': 'Does not change your Google sign-in email.',
    'Warna latar banner': 'Banner background color',
    'Memeriksa gambar…': 'Checking image…',
    'Menyiapkan foto…': 'Preparing photo…',
    'Mengoptimalkan foto…': 'Optimizing photo…',
    'Menyiapkan animasi…': 'Preparing animation…',
    'Mengoptimalkan frame GIF…': 'Optimizing GIF frames…',
    'Menyesuaikan palet warna…': 'Optimizing color palette…',
    'Menyesuaikan resolusi GIF…': 'Adjusting GIF resolution…',
    'Mengoptimalkan PNG…': 'Optimizing PNG…',
    'Mengompresi ulang tanpa mengurangi resolusi…': 'Recompressing without reducing resolution…',
    'Menyesuaikan resolusi PNG…': 'Adjusting PNG resolution…',
    'Siap diunggah saat disimpan.': 'Ready to upload when saved.',
    'Akan dihapus saat disimpan.': 'Will be removed when saved.',
    'Terunggah. Menunggu konfirmasi profil…': 'Uploaded. Waiting for profile confirmation…',
    'Belum disimpan. Siap dicoba lagi.': 'Not saved yet. Ready to retry.',
    'Profil berhasil disimpan.': 'Profile saved.',
    'Profil belum tersimpan. Periksa koneksi dan coba lagi.': 'Profile could not be saved. Check your connection and try again.',
    'Unggahan dibatalkan. Foto dan banner belum diubah.': 'Upload canceled. Photo and banner were not changed.',
    'Isi nama tampilan dengan 1–60 karakter.': 'Enter a display name between 1 and 60 characters.',
    'Email profil tidak valid.': 'Invalid profile email.',
    'Perubahan belum tersinkron ke akun. Periksa koneksi dan coba lagi.': 'Changes have not synced to your account yet. Check your connection and try again.',
    'Crate berhasil dikosongkan.': 'Crate emptied.',
    'Crate belum sepenuhnya dihapus. Periksa koneksi dan coba lagi.': 'Crate was not completely cleared. Check your connection and try again.',
    'Tunggu hingga proses koleksi selesai.': 'Wait until the current collection task finishes.'
  };

  var PREFIXES = [
    ['Pindah ke ', 'Switched to '],
    ['Selamat datang, ', 'Welcome, '],
    ['Dirilis ', 'Released '],
    ['Gagal keluar: ', 'Sign out failed: '],
    ['Gagal memuat crate: ', 'Failed to load crate: '],
    ['Gagal menambah track: ', 'Failed to add track: '],
    ['Gagal menghapus: ', 'Delete failed: '],
    ['Gagal menyimpan profil: ', 'Failed to save profile: '],
    ['Gagal reset crate: ', 'Crate reset failed: '],
    ['Ganti akun gagal (', 'Account switch failed ('],
    ['Memindahkan ', 'Moving '],
    ['Tap Play lagi \u2013 browser blok autoplay ', 'Tap Play again \u2014 browser blocked autoplay '],
    ['Lepas ', 'Remove '],
    ['Bergabung sejak ', 'Joined '],
    ['Asli: ', 'Original: ']
  ];

  var SUFFIXES = [
    [' dari daftar akun di device ini?\nLagu & profilnya tetap aman di cloud.', ' from the account list on this device?\nSongs & profile stay safe in the cloud.']
  ];

  var REGEXES = [
    [/(\d[\d.,]*)\s*kali diputar\s*\u2022\s*(\d[\d.,]*)\s*menit/g, '$1 plays \u2022 $2 min'],
    [/\u2192\s*Hasil:\s*/g, '\u2192 Optimized: ']
  ];

  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, CODE: 1, PRE: 1, TEMPLATE: 1 };

  function detect() {
    try {
      if (preferencesAllowed()) {
        var saved = localStorage.getItem(STORE_KEY);
        if (saved === 'id' || saved === 'en') {
          storedPreferenceAtBoot = true;
          return saved;
        }
      }
    } catch (e) {}
    var langs = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language || navigator.userLanguage || ''];
    var first = String(langs[0] || '').toLowerCase();
    return first.indexOf('id') === 0 ? 'id' : 'en';
  }

  var lang = detect();

  function norm(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }

  function t(raw) {
    var s = norm(raw);
    if (!s) return raw;
    if (DICT[s]) return DICT[s];
    var m = s.match(/^([^A-Za-z0-9]*)([\s\S]*?)([^A-Za-z0-9]*)$/);
    var lead = m[1] || '';
    var core = m[2] || '';
    var tail = m[3] || '';
    if (core && DICT[core]) return lead + DICT[core] + tail;
    var i;
    var out = s;
    for (i = 0; i < PREFIXES.length; i++) {
      if (out.indexOf(PREFIXES[i][0]) === 0) {
        out = PREFIXES[i][1] + out.slice(PREFIXES[i][0].length);
        break;
      }
    }
    for (i = 0; i < SUFFIXES.length; i++) {
      var sf = SUFFIXES[i][0];
      if (out.length > sf.length && out.lastIndexOf(sf) === out.length - sf.length) {
        out = out.slice(0, out.length - sf.length) + SUFFIXES[i][1];
        break;
      }
    }
    for (i = 0; i < REGEXES.length; i++) {
      REGEXES[i][0].lastIndex = 0;
      if (REGEXES[i][0].test(out)) {
        REGEXES[i][0].lastIndex = 0;
        out = out.replace(REGEXES[i][0], REGEXES[i][1]);
      }
    }
    return out === s ? raw : out;
  }

  function translateAttr(el, name) {
    var val = el.getAttribute(name);
    if (!val) return;
    var out = t(val);
    if (out !== val) el.setAttribute(name, out);
  }

  function translateTextNode(n) {
    var out = t(n.nodeValue);
    if (out !== n.nodeValue) n.nodeValue = out;
  }

  function skipped(el) {
    if (el.id === 'lyrics-content' || el.hasAttribute('data-lang-skip')) return true;
    return false;
  }

  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { translateTextNode(root); return; }
    if (root.nodeType !== 1) return;
    if (SKIP_TAGS[root.tagName] || root.isContentEditable) return;
    if (skipped(root)) return;
    translateAttr(root, 'placeholder');
    translateAttr(root, 'title');
    translateAttr(root, 'aria-label');
    if (root.tagName === 'INPUT') return;
    var c = root.firstChild;
    while (c) {
      var next = c.nextSibling;
      if (c.nodeType === 3) translateTextNode(c);
      else if (c.nodeType === 1) walk(c);
      c = next;
    }
  }

  function onMutations(muts) {
    for (var i = 0; i < muts.length; i++) {
      var mu = muts[i];
      // A profile name or bio may itself match a dictionary entry. textContent
      // replacements add a text node directly, bypassing walk's element guard.
      var owner = mu.target.nodeType === 1 ? mu.target : mu.target.parentElement;
      if (owner && owner.closest('[data-lang-skip]')) continue;
      if (mu.type === 'childList') {
        for (var j = 0; j < mu.addedNodes.length; j++) walk(mu.addedNodes[j]);
      } else if (mu.type === 'characterData') {
        if (mu.target && mu.target.parentNode && !SKIP_TAGS[mu.target.parentNode.tagName]) translateTextNode(mu.target);
      } else if (mu.type === 'attributes' && mu.target && mu.target.nodeType === 1) {
        translateAttr(mu.target, mu.attributeName);
      }
    }
  }

  function apply() {
    document.documentElement.lang = 'en';
    walk(document.body);
    var newTitle = t(document.title);
    if (newTitle !== document.title) document.title = newTitle;
    if (window.MutationObserver) {
      var observer = new MutationObserver(onMutations);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['placeholder', 'title', 'aria-label']
      });
    }
  }

  function init() {
    if (lang === 'en') apply();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.Lang = {
    get: function () { return lang; },
    t: t,
    set: function (next) {
      var val = String(next || '').toLowerCase().indexOf('id') === 0 ? 'id' : 'en';
      try {
        if (preferencesAllowed()) localStorage.setItem(STORE_KEY, val);
        else localStorage.removeItem(STORE_KEY);
      } catch (e) {}
      window.location.reload();
    }
  };

  document.addEventListener('chiroot:consent-updated', function (event) {
    var categories = event && event.detail && event.detail.categories || {};
    if (categories.preferences === true) return;
    try { localStorage.removeItem(STORE_KEY); } catch (e) {}
    if (storedPreferenceAtBoot && window.location && typeof window.location.reload === 'function') {
      window.location.reload();
    }
  });
})();
