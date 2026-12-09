# Laporan Implementasi — Discover, Search, Library, Admin Music Management

Dokumen ini merangkum apa yang dibangun terhadap spesifikasi
`Chiroot_Discover_Admin_Music_Management_Prompt.txt`, bagaimana setiap
persyaratan dipenuhi, dan apa yang masih harus diverifikasi manual.

## 1. Ringkasan perubahan

| Area | Sebelum | Sesudah |
|---|---|---|
| Navigasi | Home / Discover / Songs / Liked / Playlists / Settings (7 rute, dua di antaranya duplikat) | Home / Discover / Search / Library / Settings + Admin Studio; `#/liked` dan `#/playlists` tetap valid sebagai alias ke Library |
| Landing default | `#/home` | `#/discover`, kecuali deep link (`playlist`, `settings`, `studio`, `search`, `library`) yang dibuka langsung |
| Pencarian | Input di dalam Discover | Halaman Search sendiri: riwayat akun, tab All/Songs/Artists/Albums/Playlists, status "sudah ditambahkan", tombol kembali |
| Liked + Playlist | Dua halaman terpisah | Satu halaman Library dengan tab |
| Admin panel | Form upload lama, tanpa penegakan peran | Admin Studio: gate Google + `chiroot_admins`, katalog CRUD, upload MP3+cover tervalidasi, RPC-only writes |

## 2. Persyaratan → implementasi

### Discover
- Hero lagu pilihan (`renderFeatured`), Quick Picks (`renderQuick`), Mixes (`renderDiscMixes`), **Made for you** (`renderDiscMade`), Artists (`renderDiscArtists`), New Releases (`renderDiscNew`), dan daftar panjang dengan sort + pagination 24/halaman.
- "Made for you" hanya membentuk tile dari irisan katalog yang benar-benar ada (Release Radar, Discover Weekly, New Music Mix); tile tanpa isi tidak ditampilkan, dan klik tile memutar daftar lagu aslinya (`playAllFromList`). Tidak ada judul karangan tanpa data.
- Semua bagian membaca tabel `songs` yang sama dengan pemutar dan Admin Studio — tidak ada database kedua.

### Search
- Riwayat disimpan per akun di `search_history` (upsert `on_conflict`), bisa dihapus satu per satu atau semuanya.
- Pencarian mencocokkan judul, **artis**, **album**, dan nama pemilik; hasil dikelompokkan per tipe sesuai tab.
- Status "sudah ada di playlist" memakai RPC `playlist_my_song_ids()`; UI menampilkan centang hijau **di samping** aksi tambah, dan aksi tambah dinonaktifkan — bukan dihilangkan — supaya pengguna tetap tahu apa yang terjadi.
- Tombol kembali ke Discover tersedia di bar pencarian.

### Music playback
Tidak ada mesin pemutar baru. Discover, Search, Library, dan Studio semuanya memakai `playSong`/`upsertSongTrack`/`findTrackForSong` yang sudah ada (`#persistent-player`), termasuk antrean dan mini player.

### Admin Studio — hak akses
1. `#/studio` memanggil `chiroot_is_admin()` lebih dulu; bukan admin → layar *denied*, tanpa render form.
2. `panel-gramo-7xk4q.html` memakai gate Google yang sama; teks gate menyatakan eksplisit bahwa login Google **bukan** syarat cukup.
3. Semua tulis katalog lewat RPC `chiroot_catalog_upsert` yang memeriksa peran di server.
4. Policy `songs_insert_admin` / `songs_update_admin` / `songs_delete_admin` mengulang pemeriksaan yang sama, jadi membobol UI tidak memberi hak tulis.

### Admin Studio — Add New Record
- Empat field wajib (Song Title, Artist, MP3, Cover) untuk lagu baru; edit boleh mempertahankan file lama.
- MP3 divalidasi dari isi file (bukan hanya ekstensi) dan ukurannya dibatasi konstanta yang sudah ada; cover JPG/JPEG/PNG maksimal 8 MB dengan pratinjau.
- Durasi lagu dibaca dari file sebelum upload sehingga daftar tidak perlu menebak.
- Auto-fill YouTube hanya mengisi judul dan artis (opsional, bisa diedit manual), tidak pernah menjadi file audio.
- Urutan simpan: **audio → cover → satu penulisan katalog**. Kegagalan di langkah mana pun menghapus objek yang sudah terunggah dan menampilkan alasannya; tidak ada baris katalog setengah jadi dan tidak ada file yatim.
- Progress ditampilkan per langkah (`Upload audio`, `Upload cover`, `Simpan ke katalog`) plus toast hasil.

### Admin Studio — Edit dan hapus
- Edit mempertahankan id lagu dan hanya mengganti file yang benar-benar berubah. Cover pengganti ditulis ke nama objek baru, dan cover lama baru dihapus setelah penulisan katalog berhasil — sehingga cover yang sedang tayang tidak pernah rusak.
- Hapus meminta konfirmasi, menghapus baris `songs` lewat REST dengan `Prefer: return=representation`, lalu membersihkan objek storage milik lagu tersebut saja (bukan objek milik lagu lain yang kebetulan berbagi path).

### Publikasi otomatis
Lagu yang berhasil disimpan langsung terlihat di Discover dan Search pada pengambilan data berikutnya (Discover/Search memuat ulang saat view dibuka dan saat `chiroot:catalog-changed` dipancarkan Studio). Tidak ada langkah publish manual, tidak ada transfer antar-database.

## 3. Pengujian

| Lapis | Perintah | Hasil |
|---|---|---|
| Sintaks | `node --check js/app.js`, `node --check js/studio.js` | bersih |
| Struktur statis | `python3 scripts/check_static.py` | `OK: 11 HTML entry points, 18 JS files, referenced assets and manifest` |
| Unit | `node --test tests/*.test.js` | **247 lulus / 0 gagal** |
| SQL | `tests/sql/*` pada PostgreSQL sementara (fresh + upgrade) | `ALL SQL CHECKS PASSED` |

`tests/studio-upload.test.js` menjalankan `js/studio.js` asli di atas stub DOM/XHR/fetch dan menutup 15 skenario termasuk rollback, retry, edit, dan hapus. `tests/discover-search.test.js` menutup perilaku Discover/Search, `tests/nav-studio.test.js` menutup router, gate Studio, dan aturan layout responsif.

Dua bug produksi ditemukan oleh test ini dan sudah diperbaiki:
1. Upload yang gagal di tengah jalan meninggalkan objek storage tanpa pemilik.
2. Mengganti cover menimpa objek cover yang masih dipakai lagu yang tayang.

## 4. Verifikasi manual yang tersisa

Sandbox tidak punya browser maupun akses jaringan ke Supabase, jadi hal berikut harus dicek di LIVE PREVIEW / produksi:

- Tampilan di 390 px, 768 px, dan 1280 px (termasuk hero, rail, tabel katalog, dan modal record).
- Login Google sungguhan dan penolakan akun non-admin.
- Upload MP3 + cover nyata, termasuk file rusak dan file terlalu besar.
- Playback setelah upload, serta kemunculan lagu di Discover dan Search.
- Pencatatan dan penghapusan riwayat pencarian.

## 5. Catatan migrasi

Migrasi yang menyertai pekerjaan ini:

- `20261209120000_chiroot_catalog_and_search.sql` — `search_history`, `chiroot_is_admin()`, `chiroot_catalog_upsert(...)`, `chiroot_song_duration(uuid)`, policy `songs_*_admin`.
- `20261209130000_playlist_membership_status.sql` — `playlist_my_song_ids()`, `grant execute` hanya ke `authenticated`.

Keduanya sudah diterapkan pada project produksi `astuagdezahmuuwjoghf` dan diverifikasi ulang lewat katalog `pg_proc` (bukan hanya lewat asumsi aplikasi).
