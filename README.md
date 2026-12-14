# Chiroot Website

Platform berbagi lagu dengan identitas gramofon klasik. Tema dark default (Light/System di Settings), mode tampilan **Gramophone/Cover Art** bisa dipindah kapan pun tanpa menghentikan musik. Static site murni (HTML/CSS/JS vanilla); data, audio, dan autentikasi memakai Supabase (Auth Google + tabel `songs`/`playlists` + Storage).

Lima bagian utama di `Main.html` (sidebar + bottom nav):

| Bagian | Isi |
|---|---|
| **Discover** | Landing default. Hero lagu pilihan, Quick Picks, Mixes, **Made for you**, Artists, New Releases, daftar dengan sort + pagination. |
| **Search** | Riwayat pencarian akun (`search_history`), tab All/Songs/Artists/Albums/Playlists, status "sudah ada di playlist" (centang hijau dari RPC `playlist_my_song_ids`). |
| **Library** | Tab **Liked** dan **Playlists** dalam satu tampilan. |
| **Settings** | Empat halaman: **Akun** (profil, foto/banner, ganti akun, logout, QR login), **Personalization** (tema, pemutar, preloader), **Data & Backup** (export/import ZIP, reset crate), **Tentang** (kredit & Admin Studio khusus admin). |
| **Admin Studio** | Hanya untuk admin: upload/edit/hapus lagu katalog (`panel-gramo-7xk4q.html` + `#/studio`). |

- **Produksi:** https://chiroots.vercel.app — deploy otomatis dari `main` via Vercel
- **Domain:** https://chiroot.my.id (→ `www.chiroot.my.id`)
- **Backend:** Supabase — klien & konfigurasi ada di `Main.html`
- **Entry flow:** belum login → `welcome.html` (Google, PKCE) → `Main.html`; sudah login langsung ke `Main.html`. Mode Guest per-device masih tersedia.

## Struktur

```
.
├── index.html                  # Landing page (entry point utama)
├── Main.html                   # Aplikasi player (gramophone + crate)
├── exe.html                    # Halaman download Chiroot for Windows
├── 404.html                    # Halaman error
├── panel-gramo-7xk4q.html      # Admin Studio standalone (ganti nama URL terpisah)
├── chiroot-widget-bridge.html  # Bridge widget eksternal
├── manifest.webmanifest        # Web app manifest (link dari index.html)
├── favicon.svg / favicon.png   # Icon situs (root, konvensi favicon)
├── robots.txt / sitemap.xml
├── css/
│   ├── style.css               # Stylesheet legacy player
│   └── app.css                 # Layer redesign (dark-first, sidebar, views)
├── js/
│   ├── index.js                # Script landing page (6 MB, inline assets)
│   ├── normal.js               # Modul util player + easter egg (type="module")
│   ├── egg.js                  # Audio easter egg (base64, export default)
│   ├── Decor.js                # Script event "After Dark" (Halloween) — dorman
│   ├── Lang.js                 # Multi-bahasa
│   ├── Search.js               # Pencarian crate
│   ├── report.js               # Laporan statistik (Recap)
│   ├── paper.js                # Dekorasi halaman exe.html
│   ├── app.js                  # Modul utama: router/tema/Discover/Search/Library/Settings
│   ├── profile-media.js        # Validasi, worker optimasi, dan simpan foto/banner profil
│   ├── profile-editor.js       # Pratinjau akun Settings & dialog Edit Profil
│   ├── profile-image-worker.js # Worker optimasi gambar (Gifsicle WASM + Oxipng WASM)
│   ├── vendor/                 # Codec WASM lokal + lisensi/sumber untuk worker profil
│   ├── studio.js               # Admin Studio: katalog, upload MP3+cover, hapus lagu
│   ├── discord-rpc.js          # Discord Rich Presence bridge (→ companion/)
│   └── welcome.js              # Logika welcome.html
├── companion/                 # Companion TypeScript lokal untuk Discord Rich Presence
├── audio/                      # Local audio assets
│   ├── hymn-for-the-weekend.mp3
│   ├── harvey.mp3
│   ├── day-1.mp3
│   └── smile.mp3
├── assets/
│   ├── covers/                 # Cover art lagu demo
│   └── img/                    # Gambar UI (maskot, stiker, donate, error)
├── welcome.html                # Entry sign-in Google-only (PKCE)
├── archive/                    # SNAPSHOT LEGACY — jangan diubah
├── supabase/migrations/        # Migrasi SQL berurutan (schema, RLS, RPC katalog)
└── docs/
    ├── AUDIT.md                # Hasil audit repo sebelum redesign
    └── CI_CD.md                # Batasan CI, required checks, catatan deploy
```

## Entry points

Nama file di root **harus tetap** — URL produksi bergantung padanya:

| File | URL |
|---|---|
| `index.html` | `chiroot.my.id/` |
| `Main.html` | `chiroot.my.id/Main.html` |
| `exe.html` | `chiroot.my.id/exe.html` |
| `404.html` | otomatis oleh Vercel |
| `panel-gramo-7xk4q.html` | `chiroot.my.id/panel-gramo-7xk4q.html` — Admin Studio (admin only) |

## Menjalankan lokal

```bash
python3 -m http.server 8080
# buka http://localhost:8080
```

Jangan buka via `file://` — CSP dan dynamic `import()` butuh HTTP.

## Jadwal rilis Recap

Pencatatan statistik Recap tetap berjalan sebelum rilis, tetapi tombol, pemilih
tahun, dan auto-pop-up disembunyikan sampai **1 Januari 2027** (waktu lokal
perangkat). Mulai tanggal itu, tombol Recap tersedia untuk arsip laporan
tahunan. Setiap tanggal **1–3 Januari** berikutnya, laporan tahun sebelumnya
muncul otomatis sekali per akun setelah sesi selesai; tidak ada preview pada
malam 31 Desember. Saat laporan baru terbuka, layar penuh menjadi hitam sekitar
satu detik sebelum slide pertama, dengan durasi yang dipangkas bila perangkat
meminta reduced motion.

## Kompatibilitas data lama

Crate guest lama (IndexedDB per browser) menyimpan referensi audio/cover berupa **nama file lama** sebelum reorganisasi folder. Pemetaannya ada di `LEGACY_ASSET_MAP` + `caResolveLegacyAsset()` di `Main.html`, sehingga lagu lama tetap bisa diputar tanpa migrasi manual.

## Discord Rich Presence

Chiroot bisa menampilkan lagu yang sedang diputar di profil Discord sebagai
activity **Listening**. Arsitektur: frontend (`js/discord-rpc.js`, terhubung ke
state player yang ada) mengirim snapshot playback ke companion lokal
(`companion/`, TypeScript) melalui saluran HTTP loopback yang aman
(token + Origin allowlist), lalu companion mengelola koneksi Discord RPC
(handshake dengan Application ID Chiroot, reconnect, dan clear saat berhenti).
Detail lengkap: [docs/DISCORD_RPC.md](docs/DISCORD_RPC.md).

Menjalankan companion:

```bash
cd companion
npm install
npm run build
npm start
```

Companion berjalan sendiri; bila Discord tidak dibuka, ia terus mencoba
reconnect tanpa memengaruhi Chiroot. Konfigurasi portal Discord dilakukan
manual — lihat [docs/DISCORD_RPC.md](docs/DISCORD_RPC.md).

## Catatan

- Jangan mengubah isi `archive/` (snapshot versi lama, sengaja dibekukan).
- `docs/AUDIT.md` berisi hasil audit lengkap: hosting, perilaku legacy, masalah yang ditemukan, dan rencana redesign menjadi platform berbagi lagu publik.
- `docs/DISCORD_RPC.md` berisi dokumentasi Discord Rich Presence: arsitektur, field activity, strategi pause, dan troubleshooting.

## Admin Studio

Admin Studio ada di dua tempat, keduanya memakai modul yang sama (`js/studio.js` di dalam `Main.html`, dan skrip di `panel-gramo-7xk4q.html`):

- **Login:** Google. Login Google **tidak** otomatis memberi hak admin — server memeriksa `chiroot_admins` lewat RPC `chiroot_is_admin()` dan sesi tanpa hak admin mendapat layar *denied*.
- **Wewenang ditegakkan di database, bukan di UI.** Setiap tulis katalog lewat RPC `chiroot_catalog_upsert` yang menolak pemanggil non-admin; policy `songs_insert_admin`/`songs_update_admin`/`songs_delete_admin` mengulang pemeriksaan yang sama. Menyembunyikan tombol hanya kosmetik.
- **Form "Add New Record":** Song Title, Artist, MP3, dan Cover semuanya wajib untuk lagu baru. MP3 divalidasi dari isi file (bukan hanya ekstensi), cover JPG/JPEG/PNG maksimal 8 MB dengan pratinjau, durasi dibaca dari file sebelum upload, dan auto-fill YouTube hanya mengisi judul/artis — tidak pernah dianggap sebagai file audio.
- **Urutan simpan:** audio → cover → satu penulisan katalog. Bila salah satu gagal, objek yang sudah terlanjur terunggah dihapus lagi sehingga tidak ada baris katalog setengah jadi atau file yatim.
- **Edit** mempertahankan id lagu dan hanya mengganti file yang benar-benar diganti (cover pengganti memakai nama objek baru agar cover yang sedang tayang tidak rusak); file lama baru dihapus setelah penulisan katalog berhasil.
- **Publikasi otomatis:** lagu yang tersimpan muncul di Discover/Search pada refresh data berikutnya; tidak ada database terpisah dan tidak ada langkah publish manual.

## Playlist dan Liked Songs

Migrasi `supabase/migrations/20261128040510_chiroot_song_likes.sql` telah diterapkan pada project Chiroot. Likes disimpan per akun; RLS membatasi baca/tulis kepada pemilik dan hanya menerima lagu yang terlihat oleh pengguna. Lagu yang kemudian menjadi privat milik orang lain tidak ditampilkan karena tetap tunduk pada RLS `songs`. Tidak ada lagu bawaan untuk akun baru.

Playlist publik dan privat disimpan di `playlists` dan `playlist_items` (migrasi `20261128042752_chiroot_playlists`). Pemilik dapat membuat, mengubah nama/visibilitas, menghapus playlist, serta menambah dan menghapus lagu. Penambahan menggunakan RPC yang mengunci baris playlist untuk urutan stabil dan menolak duplikat. RLS hanya memperlihatkan lagu publik di playlist publik kepada pengguna lain; lagu privat pemilik tetap hanya terlihat pada sesi pemilik. Foto/nama pembuat berasal dari snapshot profil ketika playlist dibuat. Playlist tidak mempublikasikan lagu otomatis.

Lagu Crate cloud yang belum terhubung ke `songs` disimpan sebagai entri **privat** saat pertama kali ditambahkan ke playlist atau disukai; lagu URL-only (tanpa file, hanya tautan audio) ikut didukung dan dibagikan apa adanya sebagai link. Mode Guest tidak memiliki koleksi akun.

**Publikasi dan penghapusan:** mempublikasikan lagu Crate menyalin audio & cover ke `chiroot-shared` lebih dulu, lalu mengubah visibilitas menjadi publik — kalau penyalinan gagal, lagu tetap privat dan bisa dicoba lagi (tidak ada lagu publik dengan file yang belum siap). Menghapus lagu hanya menghapus objek storage yang tidak lagi direferensikan baris `songs` atau `crate_tracks` lain, dan selalu dari bucket sumber yang benar (`chiroot-shared` atau `chiroot-crate`).

**Batasan storage lama:** bucket `chiroot-crate` dan `chiroot-shared` sudah public-read sejak sebelumnya. RLS melindungi baris data dan tidak mengekspos lagu privat di query playlist publik, tetapi URL objek yang diketahui masih dapat diakses langsung; ini bukan jaminan kerahasiaan media. Memindahkan storage lama ke bucket privat/signed URL memerlukan migrasi kompatibilitas terpisah.

**Status "sudah ditambahkan":** RPC `playlist_my_song_ids()` (security definer, hanya untuk `authenticated`) mengembalikan id lagu yang sudah ada di salah satu playlist pengguna; UI menampilkannya sebagai centang hijau di samping aksi tambah, bukan menghapus aksinya.

Uji unit tanpa dependensi: `node --test tests/*.test.js`. Tidak ada protokol desktop pembuka lagu yang terverifikasi di repo, jadi aksi "open in desktop app" sengaja tidak ditampilkan.

## CI dan deployment

GitHub Actions (`.github/workflows/ci.yml`) berjalan pada push, PR ke `main`, atau secara manual. CI memeriksa sintaks JavaScript (termasuk script inline di HTML), duplikasi ID, aset lokal yang direferensikan oleh script/link, format manifest, dan menjalankan unit test. Jalankan pemeriksaan yang sama secara lokal:

```bash
python3 scripts/check_static.py
python3 -m unittest discover -s tests -p 'test_*.py'
node --test tests/*.test.js
```

CI juga memvalidasi migrasi dan beberapa kebijakan RLS terhadap PostgreSQL sementara menggunakan fixture terbatas. CI tidak membutuhkan GitHub secret dan tidak melakukan deploy atau migrasi database produksi. Vercel tetap menangani preview PR dan deploy produksi dari `main` seperti sebelumnya; workflow GitHub Actions ini **tidak otomatis memblokir deploy**. Lihat [docs/CI_CD.md](docs/CI_CD.md) untuk batasan, required checks, rerun, dan persiapan deployment. Hasil CI bukan pengganti uji browser, OAuth, audio, atau Supabase end-to-end.
