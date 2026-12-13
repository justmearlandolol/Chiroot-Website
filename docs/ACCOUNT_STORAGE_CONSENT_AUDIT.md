# Audit isolasi akun, OAuth, profil, consent, dan penyimpanan perangkat

_Tanggal audit: 9 Desember 2026. Branch: `arena/af9c7164-chiroot-website`._

## Status

**Gate rilis: BLOCKED.** Audit ini menilai source branch dan tes lokal; bukan
validasi database live. Tidak ada SQL/migration, deploy, atau write production
yang dilakukan. Workflow PostgreSQL 17 fresh-install dan upgrade wajib lulus
pada SHA kandidat akhir sebelum gate dapat ditinjau ulang.

## Temuan yang sudah diperbaiki di branch

### Sesi akun dan OAuth

- `js/auth-storage.js` menyimpan sesi player di kunci per-user; daftar akun
  perangkat menyimpan metadata tampilan yang di-allow-list, bukan token.
- OAuth player memakai verifier dan metadata transaksi PKCE per transaction di
  `sessionStorage`. Callback `Main.html` dan `js/join.js` menolak callback yang
  membawa transaction ID tetapi transaksi tersebut hilang/kedaluwarsa sebelum
  membaca verifier atau menukar authorization code. Fallback PKCE lama hanya
  berlaku bila callback memang tidak membawa transaction ID.
- Admin Studio kini menggunakan kunci sesi dan verifier PKCE tersendiri
  (`chiroot_admin_auth_v1` dan `chiroot_admin_pkce_v1`), sehingga tidak menulis
  ke kunci legacy player `chiroot_auth_v1` atau `chiroot_pkce_v1`.
- Ini adalah isolasi client-side, bukan perlindungan terhadap JavaScript/XSS
  pada origin yang sama. Token browser tetap dapat dibaca skrip yang berjalan
  pada origin Chiroot.

### Caller profil dan playlist

- Player (`Main.html`) dan halaman undangan (`js/join.js`) meminta profil hanya
  dengan filter UID akun yang sedang login. Admin Studio memuat profil akun
  sendiri untuk greeting; query daftar profil untuk layar admin berada di
  `loadAllData()` setelah pemeriksaan admin dan AAL2 pada `continueAfterSession()`.
- Preview kolaborasi memakai RPC playlist yang mengembalikan label nama/foto
  terbatas, bukan email. Migrasi profil branch membatasi pembacaan tabel ke
  akun sendiri dan admin terotorisasi; tes SQL memeriksa AAL1/AAL2 dan akses
  langsung. Semua kesimpulan akses RLS masih menunggu eksekusi PostgreSQL 17.
- Migrasi ACL playlist, invitation, cover, allow-list admin, profil, dan tabel
  inti tetap hanya kandidat branch. Jangan replay migrasi yang tercatat live,
  menulis migration history, atau menganggap diff branch sudah menjadi proteksi
  production.

## Inventaris consent dan storage

| Kategori/fungsi | Data yang teramati | Perilaku saat consent ditolak/ditarik |
|---|---|---|
| Esensial/player | Sesi per akun, daftar akun dan pilihan akun perangkat, PKCE sementara, pembatasan percobaan, state/antrean player dan ID lagu dinamis per akun | Tetap ada untuk fungsi login/keamanan/player; bukan kategori Preferensi. |
| Guest crate | File audio dan sampul yang dipilih pengguna serta metadata track disimpan sebagai Blob/record di IndexedDB `chiroot_guest_v1` | Tidak dihapus oleh toggle Preferensi; lagu dapat dihapus dari crate atau data situs browser dihapus. Disclosure IndexedDB ditambahkan ke UI consent dan draft kebijakan. Retensi/UX penghapusan tetap perlu disahkan pemilik. |
| Preferensi opsional | Bahasa; tema, mode tampilan, sidebar, putar otomatis, skip preloader; status patch notes; poster riwayat tiga lagu; output audio; dismissal After Dark dan reduced-motion | `js/consent.js` memerlukan persetujuan boolean `true`; tanpa pilihan valid, saat ditolak, atau saat dicabut, daftar key dasar dan key scoped dibersihkan. Pengaturan cloud `user_settings` tetap tersimpan. |
| Recap dan play events | Durasi penggunaan/putar, waktu malam, ID/nama lagu, play/loop; cache dan pending data lokal per akun; sinkronisasi `recap_ingest` dan peristiwa `play_events` | Berjalan tanpa memeriksa kategori `analytics` atau `preferences`. UI/kebijakan menjelaskannya sebagai fitur produk pihak pertama terpisah; klasifikasi ini, dasar pemrosesan, cakupan data, retensi, dan kontrol pengguna memerlukan persetujuan pemilik sebelum publikasi. |
| Admin Studio | Sesi admin terpisah; cache/overlay lokal untuk urutan crate, metadata lagu, role overlay, panel collapse, dan patch notes | Tidak ikut dipurge oleh consent player dan tidak dibersihkan oleh fungsi logout saat ini. Sebagian key masih device-wide, bukan scoped per admin. Kebijakan dan perilaku retensinya harus dikonfirmasi; role overlay lokal tidak boleh diperlakukan sebagai sumber otorisasi server. |

`OPTIONAL_STORAGE_KEYS` dan prefix purge di `js/consent.js` tidak mencakup state
player inti, Recap, guest IndexedDB, atau cache Admin Studio. Itu sesuai perilaku
fitur saat ini, tetapi perlu keputusan pemilik tentang dasar penyimpanan serta
retensi. Menghapus akun dari perangkat menghapus state lokal yang dikenali
`caClearUserLocalData()` dan sesi akun; tindakan tersebut tidak menghapus data
cloud maupun database Guest yang tidak scoped ke akun.

Panel consent saat ini tidak mengaktifkan skrip analitik/pemasaran pihak ketiga.
Toggle tersebut tidak mematikan Recap atau `play_events`; jangan menyebut pilihan
Analitik sebagai kontrol atas pencatatan aktivitas produk.

## Blocker untuk membuka gate

1. **PostgreSQL 17:** workflow CI fresh-install dan upgrade belum berjalan pada
   SHA kandidat final. Tes lokal, checker statis, atau PGlite bukan pengganti.
2. **Production:** riwayat migration live masih mismatch; objek playlist sudah
   ada tanpa baris migration dasar yang sesuai. Caller maintenance eksternal
   belum diverifikasi, hardening ACL/RPC belum live, dan OAuth secret live yang
   sebelumnya teramati non-null belum dirotasi. Rotasi harus dilakukan pemilik
   melalui kanal aman; nilainya tidak disalin di audit ini.
3. **Pemilik/kebijakan:** konfirmasi tertulis dibutuhkan atas Recap dan play
   events tanpa toggle consent, Retensi data guest/Admin Studio, cakupan purge
   Admin Studio, dan wording dasar pemrosesan. Identitas pengelola, kanal
   permintaan privasi, retensi/penghapusan cloud, ketentuan layanan, dan review
   hukum pada halaman legal juga belum lengkap; halaman tetap `noindex`/draft.
4. **Tidak ada izin production:** jangan menjalankan SQL/migration, mengubah
   migration history, mengubah konfigurasi OAuth, atau deploy tanpa instruksi
   terpisah dan rencana rekonsiliasi yang disetujui.

## Pemeriksaan yang dilakukan pada kandidat kerja

Rerun lokal setelah perubahan audit: Node **185/185**, static checker **OK**
(11 HTML, 17 JS), Python **3/3**, companion TypeScript build dan test **36/36**
(dengan audit npm **0 vulnerabilities**), serta `git diff --check` bersih.
Regresi callback OAuth join, disclosure storage, dan isolasi key Admin Studio
termasuk dalam hitungan Node tersebut. Tes SQL belum dijalankan di sandbox lokal
karena tidak tersedia Docker, Podman, `psql`, atau `pg_ctl`; workflow PostgreSQL
17 fresh-install/upgrade masih wajib berjalan pada SHA kandidat akhir.
