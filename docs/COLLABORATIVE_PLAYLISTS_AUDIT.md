# Audit Pra-Produksi — Fitur Playlist Kolaboratif Chiroot

_Dikerjakan di branch `arena/d3b62f7c-chiroot-website`, base `49733c0` (`main`).
Audit ini mencakup implementasi backend (migrasi SQL + RPC + RLS), frontend
(`Main.html`, `js/app.js`, `join.html`, `js/join.js`), keamanan, dan pengujian
sebelum fitur dirilis ke produksi._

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
- **E2E live**: invite, join, duplicate join, member add/edit/delete, cover
  owner-only, revoke, expired rejection, owner-name sync, cleanup — semua
  terverifikasi di DB live.

## 7. Batasan & catatan

- **pg_cron tidak tersedia** di proyek ini. Kedaluwarsa undangan diterapkan
  **lazy** (diperiksa tiap baca/gabung melalui `playlist_expire_stale_invitations`
  dan pemeriksaan `expires_at <= now()` di `playlist_invitation_info`). Tidak ada
  job terjadwal yang menghapus baris kedaluwarsa secara berkala; baris tetap
  tersimpan dengan status `expired` (tidak memengaruhi keamanan). Jika pg_cron
  tersedia di masa depan, dapat dijadwalkan cleanup harian.
- `playlist_detail_info.my_role` adalah `null` untuk owner (owner diinferensi
  lewat `is_owner`/`owner_id` di frontend).
- `member_count` tidak mencakup owner; frontend menampilkan `member_count + 1`
  di halaman gabung.

## 8. Checklist pra-produksi

- [x] Migrasi SQL terdefinisi lengkap dengan tujuan dokumentasi
- [x] RLS diaktifkan dan diuji
- [x] Token acak 32-byte, kedaluwarsa 7 hari server-side, single-use, revocable
- [x] RBAC owner/member diterapkan server-side
- [x] Upload cover owner-only, format/ukuran terbatas, ke Storage
- [x] `join.html` standalone + auth PKCE
- [x] Bug owner-name (root cause: snapshot `creator_name`) diperbaiki via trigger sync
- [x] Security review (3 masalah ditemukan & diperbaiki)
- [x] Tes unit + RLS + E2E
- [x] Belum di-merge ke `main` (tetap di branch fitur)
