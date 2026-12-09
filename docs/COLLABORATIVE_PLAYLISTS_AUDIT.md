# Audit Pra-Produksi — Fitur Playlist Kolaboratif Chiroot

_Audit awal dikerjakan di branch `arena/d3b62f7c-chiroot-website`, base `49733c0`
(`main`). Re-audit aktif dilakukan pada branch dan base yang tercantum di bawah.
Cakupan: implementasi backend (migrasi SQL + RPC + RLS), frontend (`Main.html`,
`js/app.js`, `join.html`, `js/join.js`), keamanan, dan kesiapan produksi._

## Status re-audit — 2026-12-09 (menggantikan status rilis lama di bawah)

Re-audit ini dilakukan pada branch aktif `arena/af9c7164-chiroot-website`,
berbasis `e038ea86c0ebf32122825385688b686afbcd6995`.

**Jangan buat PR siap-merge atau merge.** Status database produksi dan riwayat
migrasi belum direkonsiliasi; hardening berikut masih berupa migrasi branch,
belum diterapkan live. Audit rinci isolasi akun, OAuth, profil, consent, dan
storage ada di [`docs/ACCOUNT_STORAGE_CONSENT_AUDIT.md`](ACCOUNT_STORAGE_CONSENT_AUDIT.md).

- `supabase_migrations.schema_migrations` live tidak memuat
  `20261201010000_chiroot_collaborative_playlists`, walaupun objek playlist
  kolaboratif sudah ada. Jangan menulis baris history atau menjalankan ulang
  migrasi itu sebelum perbandingan lengkap struktur, policy, trigger, index,
  function body, dan ACL menyatakan aman. Riwayat live juga mencatat recap
  `20261201020443` vs file branch `20261201000000`, QR login `20261201151032`
  vs `20261201150000`, dan QR RPC `20261201162136` vs `20261201180000`; jadi
  menambah satu baris history secara manual bukan rekonsiliasi yang aman.
- Di live, 17 RPC playlist masih terbuka efektif ke `authenticated` dan
  `service_role`, serta 16 juga ke `anon`. `playlist_member_check` menerima ID
  user arbitrer dan `playlist_invitation_info` masih mengembalikan metadata
  playlist/anggota untuk token tidak aktif. Migrasi `20261209040000`–`053000` di
  branch menutup kedua jalur itu, tetapi belum live. `playlist_member_role` tetap
  menerima ID sebagai argumen; ia adalah invoker dan hasilnya dibatasi RLS pada
  `playlist_members` (untuk playlist privat, test memastikan non-member tidak
  dapat memprobe role; membership playlist publik memang dapat dibaca).
- Path cover live yang tersimpan saat ini tidak menunjukkan traversal, tetapi
  formatnya adalah key lama `<uid>/playlist-cover/<pid>.<ext>`. Migrasi baru
  `20261209060000` mencabut UPDATE langsung kolom `cover_path`, membatasi RPC ke
  key owner/playlist yang persis, dan tetap menerima format lama maupun key
  revisi yang dibuat UI sekarang. UI juga mewajibkan hasil RPC `ok:true` sebelum
  menghapus objek cover lama. Belum diterapkan ke live.
- ACL live `public.chiroot_admins` memberi hak luas ke API roles; RLS membatasi
  SELECT dan tidak ada policy tulis, tetapi TRUNCATE melewati RLS. Migrasi
  targeted `20261209061000` mempertahankan SELECT yang diperlukan UI/RLS,
  menghapus hak tulis/DDL dari `anon`/`authenticated`, dan membatasi EXECUTE
  helper admin ke role API yang dipakai policy (bukan PUBLIC/service_role);
  migrasi ini juga belum live.
- Default ACL schema `public` untuk tabel/fungsi tetap luas pada role pembuat
  `postgres`/`supabase_admin`. Inventaris read-only saat ini tidak menemukan
  tabel public tanpa RLS yang memiliki hak SELECT/DML API, namun menemukan 26
  grant TRUNCATE pada tiap API role. **Default privileges schema-wide tidak
  diubah** karena caller inventory untuk seluruh tabel/RPC belum selesai.
- Pemeriksaan live hanya-baca menemukan satu cover tersimpan yang mengikuti
  bentuk key lama dan tidak cocok indikator traversal/URL. Ini bukan bukti bahwa
  guard regex live aman; function live masih perlu diganti lewat migrasi setelah
  rekonsiliasi. Tidak ada SQL produksi, deploy frontend, atau perubahan migration
  history yang dilakukan pada re-audit ini.
- Pemeriksaan auth Google read-only sebelumnya menerima konfigurasi dengan secret
  non-null. Nilainya tidak disalin ke dokumen atau diulang; rotasi masih wajib
  melalui kanal aman provider dan belum dilakukan.

### Temuan tambahan — rekonsiliasi hanya-baca (2026-12-09)

- Pencarian seluruh aplikasi/repository dan `.github` tidak menemukan pemanggil
  `playlist_backfill_creator(uuid)` atau `playlist_expire_stale_invitations()`
  (hasil yang tersisa hanya tes grant). Inventaris Supabase tidak menemukan
  ekstensi `pg_cron`/`pg_net`, tabel/job scheduler, atau routine scheduler. Enam
  Edge Function aktif yang terdaftar (`Youtube-Metadata`, `get-lyrics`,
  `youtube-fetch`, `audio-proxy`, `qr-login`, `spotify-track`) juga ditinjau;
  entrypoint-nya tidak memanggil dua maintenance RPC tersebut. Ini belum
  mencakup scheduler eksternal, skrip operasional, atau workflow di luar
  repository/project yang dapat diakses; caller eksternal tetap perlu konfirmasi
  pemilik sistem sebelum EXECUTE dicabut.
- `supabase_migrations.schema_migrations` menyimpan SQL asli (satu statement per
  tujuh baris live). SQL tersimpan untuk `20261126142521_chiroot_public_song_sharing`
  bisa dibaca, tetapi belum ada file versi itu di branch. SQL live recap
  `20261201020443` dibandingkan dengan
  `20261201000000_recap_ignore_premature_marks.sql`; operasi/fungsi cocok dan
  file branch hanya memiliki komentar tambahan, tetapi versi history tetap
  berbeda. Nama QR login juga sama sementara timestamp live (`20261201151032`
  dan `20261201162136`) berbeda dari nama file lokal. Pemeriksaan ulang
  `20261201151032` vs `20261201150000_chiroot_qr_login.sql` kini memastikan
  SQL cocok persis setelah komentar blok/baris dan whitespace dinormalisasi
  (12.736 karakter, MD5 `a5aff19aa524fedbb5413b16cdc5ad1a`); lima body fungsi
  juga cocok case-sensitive. Hash sebelumnya berbeda karena normalisasi belum
  menghapus komentar blok lokal. Perbedaan timestamp/history tetap ada dan
  tidak diubah; tidak ada file yang dipindah/ditulis ulang hanya karena nama
  serupa.
- Pembandingan katalog live dengan migrasi playlist lokal menemukan kolom,
  constraint, index, trigger, serta 17 source body `public.playlist_*` sesuai
  migrasi dasar yang ada di repository. Tiga target hardening (`playlist_invitation_info`,
  `playlist_member_check`, `playlist_set_cover`) masih memakai body dasar live;
  replacement draft belum diterapkan. Snapshot policy mengonfirmasi tidak ada
  policy baca anggota pada `playlists`/`playlist_items`, sesuai gap yang ditangani
  draft `20261209053000`. Pemeriksaan agregat data live juga tidak menemukan
  playlist tanpa membership owner atau membership owner yang tidak cocok.
- Temuan struktur/body tersebut tidak memperbaiki fakta bahwa versi
  `20261201010000_chiroot_collaborative_playlists` tidak tercatat live. Tidak
  ditambahkan baris history, tidak ada migrasi yang dijalankan ke produksi, dan
  `20261209024157_profiles_select_own_only.sql` yang sudah tercatat tetap tidak
  dijalankan ulang. Gate tetap **BLOCKED**; sumber migration history yang
  berbeda dan caller eksternal belum terverifikasi sepenuhnya.

### Perbaikan branch setelah re-audit

- `20261209040000_playlist_invitation_info_hide_inactive.sql` sekarang
  menghitung `member_count` hanya untuk role `member`; owner tetap ada di array
  `members`, sedangkan `join.js` menambahkan owner satu kali untuk total. Tes
  SQL mencakup playlist owner-only (0 member) dan owner + satu member (1 member).
- `js/Decor.js` kini membaca/menulis dismissal dan reduced-motion After Dark hanya
  bila `ChirootConsent.allows('preferences')` bernilai benar. Saat consent belum
  ada/ditolak/ditarik, kontrol tetap berjalan hanya di memori; event perubahan
  consent mengembalikan UI ke default. `js/consent.js` menjelaskan preferensi itu.
  `Decor.js` saat ini dormant dan tidak direferensikan oleh halaman; tes VM
  mengaktifkan rentang tanggal event untuk menguji perilaku langsung.
- Tidak ada operasi database live, deploy, rotasi OAuth, atau perubahan riwayat
  migration dalam perbaikan branch ini.

Tes lokal yang baru dijalankan: Node **185/185**, static checker **OK**
(11 HTML, 17 JS), Python **3/3**, `git diff --check` bersih, dan companion
`npm ci`, build, serta test lulus **36/36** (audit npm: **0 vulnerabilities**).
Tes SQL `collaborative_playlists_rls.sql` memeriksa hitungan owner/member dan
role di array `members`, tetapi belum dieksekusi di PostgreSQL: sandbox ini
tidak menyediakan Docker/`psql`. GitHub Actions run `48290900861` lulus pada SHA
`1bf3dd04476cccd9ae1f07ca71bcbf2ec8d997af`, termasuk PostgreSQL 17 fresh-install
dan existing-schema upgrade. Setiap SHA yang lebih baru tetap harus memiliki
run sukses tersendiri. Secret OAuth Google belum dirotasi, ACL/default ACL dan
caller eksternal masih perlu ditinjau. Inventaris storage/consent kini ada di
`docs/ACCOUNT_STORAGE_CONSENT_AUDIT.md`; keputusan pemilik tentang Recap,
retensi Guest/Admin Studio, dan legal pages masih belum ada. Halaman legal tetap
placeholder dan `noindex`/draft. Merge gate tetap **BLOCKED**.

## 1. Ringkasan

Fitur playlist kolaboratif memungkinkan pemilik playlist membagikan **tautan
undangan** yang dapat dibuka orang lain untuk bergabung sebagai anggota
(`member`) dan berkontribusi lagu (tambah/geser/hapus). Pemilik tetap
(`owner`) satu-satunya yang dapat mengubah nama, visibilitas, dan cover.

Semua otorisasi diterapkan **server-side** melalui RPC `SECURITY DEFINER` dan
Row Level Security (RLS), bukan di frontend. Token undangan dihasilkan dengan
`extensions.gen_random_bytes(32)` (32 byte = 64 hex karakter), kedaluwarsa
7 hari, single-use, dan dapat dicabut oleh owner.

## 2. Komponen yang diubah/ditambah

| Area | File | Keterangan |
|---|---|---|
| Migrasi backend | `supabase/migrations/20261201010000_chiroot_collaborative_playlists.sql` | Tabel, RPC, trigger, RLS |
| Halaman utama | `Main.html` | Dialog share & cover baru |
| Aplikasi utama | `js/app.js` | Header kolaboratif, picker anggota, cover, share |
| Halaman gabung | `join.html` + `js/join.js` | Standalone, login Google + join via token |
| Styling | `css/app.css` | Avatar, crown, contributor, share/cover dialog |
| Tes RLS | `tests/sql/collaborative_playlists_rls.sql` | Otorisasi server-side |
| Tes unit | `tests/playlists.test.js` | Mock helper `fmtDur` untuk baris lagu |
| Konfigurasi auth | Supabase auth config | `join.html` masuk `uri_allow_list` |

## 3. Desain backend

### 3.1 Tabel baru
- **`playlist_members`** (`playlist_id`, `user_id`, `role` ∈ `owner`/`member`,
  PK `(playlist_id, user_id)`). Ownerseeded otomatis lewat trigger
  `playlist_member_seed` (AFTER INSERT) untuk playlist baru, dan
  `playlist_backfill_creator()` untuk playlist lama.
- **`playlist_invitations`** (`token` unik 64-hex, `playlist_id`, `creator_id`,
  `expires_at`, `status` ∈ `active`/`used`/`revoked`/`expired`).
- Kolom **`playlists.cover_path`** tambah.

### 3.2 RPC (semua `SECURITY DEFINER`, `set search_path = pg_catalog, public, auth`)
| RPC | Auth | Tujuan |
|---|---|---|
| `playlist_member_role(pid, uid)` | read | Status keanggotaan |
| `playlist_generate_invitation(pid)` | owner | Buat token 7 hari; mencabut token aktif sebelumnya |
| `playlist_revoke_invitation(pid)` | owner | Mencabut token aktif |
| `playlist_invitation_info(token)` | authenticated | Detail undangan + anggota + `already_member` |
| `playlist_join_via_invitation(token)` | authenticated | Gabung → role `member`; token single-use |
| `playlist_expire_stale_invitations()` | service | Lazy sweep token kedaluwarsa |
| `playlist_detail_info(pid)` | member/public sesuai RLS | Header: owner, anggota, role, contributor |
| `playlist_contributors(pid)` | member | Peta contributor per lagu |
| `playlist_set_cover(pid, path)` | owner | Set/hapus cover (path kosong = hapus) |
| `playlist_update_item(item, pos)` | member | Geser posisi lagu |
| `playlist_my_playlists()` | authenticated | Playlist owned/dikunjungi (untuk picker) |
| `playlist_add_song(pid, song)` | owner/member | Tambah lagu (sebelumnya owner-only) |

### 3.3 Row Level Security
- **`playlist_members`** (select): boleh dibaca bila caller adalah anggota
  (via helper `playlist_member_check` SECURITY DEFINER) **atau** playlist
  publik **atau** caller adalah owner. Insert/update/delete **tidak** diizinkan
  langsung — perubahan keanggotaan hanya lewat RPC undangan.
- **`playlist_invitations`**: semua privilege **dicabut** dari `anon`,
  `authenticated`, `public`. Tabel tidak dapat di-enum dari klien; semua akses
  lewat RPC SECURITY DEFINER.
- **`playlist_items`** (delete): anggota dapat menghapus lagu di playlist
  mereka (policy `playlist_items_delete_member` via `playlist_member_check`).
- **`playlists`** (update): hanya kolom `(name, visibility, cover_path)` yang
  diizinkan, dan hanya pada baris milik caller (policy `playlists_update_own`
  dari migrasi playlists lama tetap berlaku).

## 4. Tinjauan keamanan

| Aspek | Hasil |
|---|---|
| Token undangan | 32 byte acak (`extensions.gen_random_bytes`), 64 hex — cukup entropi, tidak dapat diprediks |
| Kedaluwarsa | Server-side (`expires_at = now() + 7 hari`), diperiksa tiap baca/gabung; **bukan** jam browser |
| Single-use | Token ditandai `used` setelah join; join kedua ditolak |
| Revocation | Owner dapat mencabut; token aktif sebelumnya otomatis terganti saat dibuat baru |
| Akses tabel undangan | Fully revoked dari klien → token tidak ter-enum |
| Otorisasi keanggotaan | Semua perubahan lewat RPC SECURITY DEFINER, bukan REST langsung |
| Hak lagu | Member hanya dapat hapus lagu di playlist mereka; tambah/edit lewat RPC yang verifikasi keanggotaan |
| Cover | Owner-only via RPC (`not_owner` jika bukan owner); path divalidasi (`invalid_path`), path kosong = hapus |
| Upload cover | Disimpan di folder owner (`<uid>/playlist-cover/<pid>.<ext>`) agar sesuai RLS bucket `chiroot-crate`; format JPG/JPEG/PNG, ≤20 MB divalidasi di frontend |
| Credential | Tidak ada service-role key di frontend; hanya publishable key + bearer token pengguna |
| Recursion RLS | Helper `playlist_member_check` SECURITY DEFINER menghindari infinite recursion policy |

### 4.1 Masalah keamanan yang ditemukan & diperbaiki selama audit
1. **Infinite recursion policy** — policy `playlist_members_read` awal merujuk
   `playlist_members` di subquery-nya sendiri. Diperbaiki dengan helper
   SECURITY DEFINER `playlist_member_check`.
2. **Policy menolak member** — subquery ke `playlists` difilter oleh RLS
   `playlists` sendiri sehingga member non-owner dari playlist privat tidak
   dapat membaca daftar anggota. Diperbaiki dengan menjadikan
   `playlist_member_check` sebagai OR terpisah di level atas.
3. **Parameter mismatch cover** — RPC mengharapkan `p_cover_path` (path storage),
   frontend awal mengirim data URL. Diperbaiki: frontend upload ke Storage
   dulu, lalu set path.

## 5. Frontend

- **`Main.html` / `js/app.js`**: Header playlist menampilkan cover, nama,
  owner (nama + foto profil), jumlah anggota, avatar anggota (maks 4 + `+N`,
  crown untuk owner), label "Playlist kolaboratif". Tombol **Bagikan** membuka
  dialog share (tautan, salin, buat ulang, batalkan, status kedaluwarsa 7 hari).
  Cover dapat diganti/dihapus (owner). Anggota melihat kontributor per lagu
  dan dapat tambah/geser/hapus lagu. Picker "Tambah ke playlist" menampilkan
  playlist yang dimiliki **atau** diikuti.
- **`join.html` / `js/join.js`**: Membaca `?token=`, mengalihkan ke login Google
  bila belum login (dengan `redirect_to` menjaga token), menampilkan nama
  playlist, jumlah anggota, avatar, dan tombol **Gabung playlist**. Menangani
  status `expired`/`revoked`/`used`/`already_member`.
- Desain mengikuti tema dark Spotify-inspired Chiroot (token warna `theme.css`).

## 6. Pengujian

- **Unit**: `node --test tests/*.test.js` → **89 pass / 0 fail**.
- **Static**: `python3 scripts/check_static.py` → OK (9 HTML, 12 JS).
- **Python**: `python3 -m unittest discover -s tests -p "test_*.py"` → OK.
- **RLS (CI)**: `tests/sql/collaborative_playlists_rls.sql` memverifikasi:
  seed owner, expiry 7 hari, token panjang, owner set cover, non-member tidak
  dapat baca anggota / tambah lagu / ubah nama / set cover, join → member,
  token single-use, member dapat baca anggota + tambah lagu, revoke → status
  `revoked`, anon tidak dapat baca undangan/anggota.
- **E2E live (riwayat sebelum re-audit)**: invite, join, duplicate join,
  member add/edit/delete, cover owner-only, revoke, expired rejection,
  owner-name sync, cleanup pernah diverifikasi di DB live. Pemeriksaan tersebut
  tidak mencakup migration-history reconciliation atau hardening ACL/RPC di atas;
  lihat status re-audit 2026-12-09 sebelum mengambil keputusan rilis.

## 7. Batasan & catatan

- **pg_cron tidak tersedia** di proyek ini. Kedaluwarsa undangan diterapkan
  **lazy** (diperiksa tiap baca/gabung melalui `playlist_expire_stale_invitations`
  dan pemeriksaan `expires_at <= now()` di `playlist_invitation_info`). Tidak ada
  job terjadwal yang menghapus baris kedaluwarsa secara berkala; baris tetap
  tersimpan dengan status `expired` (tidak memengaruhi keamanan). Jika pg_cron
  tersedia di masa depan, dapat dijadwalkan cleanup harian.
- `playlist_detail_info.my_role` adalah `null` untuk owner (owner diinferensi
  lewat `is_owner`/`owner_id` di frontend).
- `playlist_invitation_info.member_count` tidak mencakup owner; halaman gabung
  menampilkan `member_count + 1`. Header detail memakai panjang array `members`,
  yang mencakup owner.

## 8. Checklist pra-produksi

- [x] Migrasi SQL terdefinisi lengkap dengan tujuan dokumentasi
- [x] RLS diaktifkan dan diuji
- [x] Token acak 32-byte, kedaluwarsa 7 hari server-side, single-use, revocable
- [x] RBAC owner/member diterapkan server-side
- [x] Upload cover owner-only, format/ukuran terbatas, ke Storage
- [x] `join.html` standalone + auth PKCE
- [x] Bug owner-name (root cause: snapshot `creator_name`) diperbaiki via trigger sync
- [x] Historical security review (3 masalah awal ditemukan & diperbaiki)
- [x] Tes unit + RLS/E2E historis; source hardening dan unit tests lokal lulus
- [ ] PostgreSQL 17 migration/RLS checks pada SHA final (termasuk regresi `member_count`)
- [ ] Security gate rilis saat ini — **BLOCKED** oleh rekonsiliasi migration history
      dan hardening live yang belum diterapkan/terverifikasi
- [x] Belum di-merge ke `main` (tetap di branch fitur)
