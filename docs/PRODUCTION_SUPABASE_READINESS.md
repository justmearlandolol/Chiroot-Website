# Chiroot — Supabase Production Readiness Review (`20261212160000_profile_media.sql`)

- **Audit date:** 2026-12-12 (Final Pre-Deployment Sign-Off Revision)
- **Target project:** `Chiroot` (`astuagdezahmuuwjoghf`, region `ap-northeast-2`, PostgreSQL `17.6.1.141`)
- **Target bucket:** `chiroot-crate`
- **Target migration:** `supabase/migrations/20261212160000_profile_media.sql`
- **Branch reviewed:** `arena/5d169da4-chiroot-website`
- **Audit mode:** **STRICTLY READ-ONLY.** Zero production migrations, DDL, DML, RLS/Storage policy edits, bucket updates, file uploads/deletes, or configuration changes were executed. Zero credentials, secrets, or tokens are recorded in this document.

---

## 1. Executive Summary

**Overall Deployment Verdict: `READY WITH WARNINGS` *(0 Blockers; Warnings W-1 through W-4 fully resolved/specified below with exact execution runbooks, verification SQL, rollback SQL, and feature non-regression proof)*.**

The proposed migration (`supabase/migrations/20261212160000_profile_media.sql`) and frontend implementation (`js/profile-media.js`, `js/profile-editor.js`, `js/profile-image-worker.js`, `Main.html`, `js/app.js`) have been audited statement-by-statement against the live `astuagdezahmuuwjoghf` PostgreSQL 17.6 catalog and `chiroot-crate` bucket:

1. **Zero Regressions Across Existing Features (`PASS`):**
   - **Audio & Crate:** `<uid>/<track>.mp3`, `<uid>/<track>_cover.jpg`, `<uid>/<track>_<rev>.mp3`, ZIP backup/restore, `UPDATE`/upsert fallback, `DELETE`, and public playback in `chiroot-crate` and `chiroot-shared` bypass all profile-only restrictions and remain 100% intact.
   - **Playlists:** Collaborative & personal playlists, `playlist_set_cover` (`<uid>/playlist-cover/<pid>_<rev>.jpg|png`), `removePlaylistCover`, and the `playlist_creator_sync` trigger on `public.profiles` remain 100% intact.
   - **Profiles & Onboarding:** All 7 existing `public.profiles` rows remain valid (`banner_path = NULL`), table-level `SELECT, INSERT, UPDATE` grants for `authenticated` automatically cover `banner_path` (`attacl` is empty), legacy `data:image/*` avatars (4 rows) and `https://` avatars (3 rows) continue rendering, and `caFetchProfile()` degrades gracefully if the frontend ever loads before the column exists.
   - **Admin Studio (`#/studio`, `js/studio.js`) & Admin Panel (`panel-gramo-7xk4q.html`):** Admin Studio writes exclusively to `chiroot-shared` (`admin/<songId>.mp3` and cover `.jpg`/`.png`) and `public.songs` via `chiroot_catalog_upsert` + `is_chiroot_admin()` (AAL2 MFA). Neither `chiroot-shared` nor `public.songs` is touched by this migration.
2. **Final Resolution of Warnings `W-1` through `W-4`:**
   - **`W-1` (Admin `patch-notes/*.gif` uploads):** Confirmed safe to deploy `20261212160000_profile_media.sql` as-is (which keeps `patch-notes/*.gif` blocked, preventing legacy non-MFA `patch-notes` permissive policies from uploading 25 MiB GIFs while preserving existing 4 GIFs and admin JPEG/PNG uploads). A complete, AAL2-hardened follow-up SQL proposal is documented in **§4.3** (not implemented yet) should you decide to re-enable admin GIF uploads in `panel-gramo-7xk4q.html` later.
   - **`W-2` (Dashboard SQL Editor privileges on `storage.objects`):** Verified live in `pg_settings` that Supabase's `supautils` session preload library explicitly grants `postgres` policy DDL rights over `storage.objects` and `storage.buckets` (`supautils.policy_grants` includes `"postgres": [..., "storage.buckets", "storage.objects", ...]`), and `postgres` holds `UPDATE` on `storage.buckets`. Exact step-by-step **Supabase Dashboard SQL Editor** execution instructions (plus optional `schema_migrations` ledger registration) are prepared in **§7.2**.
   - **`W-3` (Independent application without `supabase db push`):** Confirmed line-by-line against all 19 repository migrations and all 10 live `schema_migrations` entries (**§2.5 & §3.3**): `20261212160000_profile_media.sql` has **zero** dependencies on any unapplied historical migration (`20261209040000`–`20261209063000`) and **must** be applied independently rather than via a blind `supabase db push`.
   - **`W-4` (Remaining Egress Optimization Opportunities):** Separated cleanly from this deployment in **§6.3** so future caching/egress work (`docs/EGRESS_AUDIT.md` Part 2, `js/studio.js` headers, legacy `no-cache` backfill) is tracked independently without coupling risk into the profile media release.

### Summary Matrix of Findings

| ID | Area | Classification | Summary |
|---|---|---|---|
| **DB-1** | `public.profiles.banner_path` schema & constraints | **PASS** | Nullable `text` + owner-scoped regex `CHECK`; instant metadata DDL on 7-row table; existing rows default to `NULL`. |
| **DB-2** | `profiles` RLS, grants & triggers | **PASS** | Table-level `SELECT, INSERT, UPDATE` on `profiles` automatically covers `banner_path`; `playlist_creator_sync` and all `SECURITY DEFINER` RPCs unaffected. |
| **DB-3** | Staggered deploy compatibility | **PASS** | `caFetchProfile()` catches missing `banner_path` column errors and falls back to the 7 legacy columns; DB-first deploy is 100% transparent to the current live frontend. |
| **ST-1** | `chiroot-crate` MIME & size configuration | **PASS** | Bucket is `public = true`, `file_size_limit = 26214400` (25 MiB), `allowed_mime_types = ['audio/mpeg','image/jpeg','image/png']`. Appending `'image/gif'` is idempotent and scoped only to `chiroot-crate`. |
| **ST-2** | PostgreSQL `PERMISSIVE` + `RESTRICTIVE` composition | **PASS** | Enforces owner prefix, filename regex, MIME match, positive byte length, and 500 KiB / 1 MiB / 1.5 MiB caps for all `authenticated` callers (including AAL2 admins) without granting new access. |
| **ST-3** | Audio, playlist, profile & Admin Studio non-regression | **PASS** | Crate MP3s/covers, playlist covers, profile reads/writes, and Admin Studio (`chiroot-shared` + `public.songs`) are completely unaffected (§3.4). |
| **ST-4** | Profile media immutability & delete safety | **PASS** | `chiroot_profile_media_immutable` blocks `UPDATE` on `/profile/` keys and blocks renaming other objects into `/profile/`. Owner `DELETE` policies remain intact for post-commit cleanup. |
| **W-1** | Admin patch-notes GIF uploads (`patch-notes/*.gif`) | **WARNING** *(Safe default + follow-up design ready in §4.3)* | `20261212160000_profile_media.sql` keeps `image/gif` blocked outside `/profile/`, preventing legacy non-AAL2 `patch-notes` policies from uploading 25 MiB GIFs. Existing 4 GIFs still render; JPEG/PNG patch-note uploads still work. Safe AAL2 proposal prepared in §4.3 (not applied). |
| **W-2** | Dashboard SQL Editor execution & `supautils` role grants | **WARNING** *(Verified & runbook ready in §7.2)* | `storage.objects` is owned by `supabase_storage_admin`, and live `supautils.policy_grants` explicitly delegates `CREATE/DROP POLICY` on `storage.objects` to `postgres`. Exact Dashboard SQL Editor runbook provided in §7.2. |
| **W-3** | Independent execution vs. historical `schema_migrations` drift | **WARNING** *(Verified independent in §2.5 & §3.3)* | Live `schema_migrations` has 10 rows vs. 19 older repo files. Confirmed `20261212160000_profile_media.sql` has zero dependency on unapplied historical files and can be applied standalone safely. |
| **W-4** | Separate backlog for non-profile Egress optimizations | **WARNING** *(Documented separately in §6.3)* | New profile media uses `Cache-Control: public, max-age=31536000, immutable` + client WASM compression. Remaining crate/catalog/playlist egress items are catalogued separately in §6.3 for a dedicated follow-up PR. |

---

## 2. Current Production Configuration (Measured Read-Only)

All figures below were verified via read-only `SELECT` and metadata queries against `astuagdezahmuuwjoghf` on 2026-12-12.

### 2.1 Project, Extensions & Privileged Role Plumbing
- **Project:** `Chiroot` (`astuagdezahmuuwjoghf`), Region `ap-northeast-2`, PostgreSQL `17.6.1.141` (`ga`), `pgcrypto 1.3`, `supabase_vault 0.3.1`.
- **Services:** `auth` (`GoTrue v2.199.0`), `db`, `db_postgres_user`, `pooler`, `realtime`, `rest`, `storage`, `pg_bouncer` — all **`ACTIVE_HEALTHY`**.
- **Database Branching:** Disabled / 0 branches (`[]`; Pro plan feature).
- **Event Triggers (6 active):** including `pgrst_ddl_watch` and `pgrst_drop_watch` (owned by `supabase_admin`), which automatically notify PostgREST to reload its schema cache immediately when `ALTER TABLE public.profiles ADD COLUMN banner_path` commits.
- **`supautils` Delegation (`session_preload_libraries = 'supautils'`):**
  - `public.profiles` is owned by `postgres`.
  - `storage.buckets` and `storage.objects` are owned by `supabase_storage_admin`.
  - `supautils.policy_grants` is configured live with `"postgres": [..., "storage.buckets", "storage.objects", ...]`, which allows `postgres` (the role used by the Supabase Dashboard SQL Editor when `Role: postgres` is selected) to execute `CREATE POLICY` and `DROP POLICY` on `storage.objects` without superuser membership.
  - `postgres` also holds direct `a*r*w*d*D*x*t*m*` (`INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN`) table privileges on both `storage.buckets` and `storage.objects`.
- **API Keys Present (values redacted):** Publishable key (`sb_publishable_...`), Legacy `anon` JWT, Secret key (`sb_secret_...`), Legacy `service_role` JWT. Frontend uses only publishable/anon keys; no service-role key exists in client code.
- **Auth Configuration:**
  - `site_url = https://chiroot.my.id`.
  - `uri_allow_list` includes production domains (`https://chiroot.my.id/**`, `https://www.chiroot.my.id/**`, `https://chiroots.vercel.app/**`), app deep links (`chiroot://`, `chiroottv://`, `com.chiroot.app://`), localhost dev URLs, and pre-existing dev sandbox wildcards (`https://*.e2b.app`, `https://*-*.e2b.app`, `https://5500-imwvq3enspeltptnpzye1.e2b.app/**` — flagged in §5 `PRE-3` for separate cleanup when convenient).
  - Google OAuth enabled (`external_google_skip_nonce_check = false`), TOTP MFA enroll/verify enabled (`mfa_totp_enroll_enabled = true`, `mfa_totp_verify_enabled = true`), refresh-token rotation enabled.
- **Active Edge Functions (6):** `qr-login`, `youtube-fetch`, `get-lyrics`, `Youtube-Metadata`, `audio-proxy`, `spotify-track` (all `ACTIVE`; none touch `profiles.banner_path`).

### 2.2 Live `public.profiles` Schema, Constraints, Grants, Triggers & Data Shape

| Ordinal | Column | Type | Nullable | Default | Live Constraints |
|---|---|---|---|---|---|
| 1 | `id` | `uuid` | `NO` | — | `profiles_pkey` (`PRIMARY KEY (id)`), `profiles_id_fkey` (`FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE`) |
| 2 | `display_name` | `text` | `NO` | `''::text` | — |
| 3 | `email` | `text` | `NO` | `''::text` | — |
| 4 | `pfp` | `text` | `NO` | `''::text` | Holds full `https://...` URL, legacy `data:image/...`, or `''` |
| 5 | `description` | `text` | `NO` | `''::text` | — |
| 6 | `banner_color` | `text` | `NO` | `'#d84a3a'::text` | — |
| 7 | `created_at` | `timestamptz` | `NO` | `now()` | — |

*(Verified live: `banner_path` and `profiles_own_banner` do **not** exist yet in production.)*

- **RLS & Privileges:** `relrowsecurity = true`, `relforcerowsecurity = false`, owner = `postgres`, `relacl = {postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres,authenticated=arw/postgres}`, column ACLs `attacl = []` (empty), `anon` has **0** privileges.
- **Live RLS Policies on `public.profiles` (4, all `PERMISSIVE`, role `{authenticated}`):**
  1. `profiles select own` (`SELECT`): `qual = (id = auth.uid())`
  2. `chiroot_admin_read_profiles` (`SELECT`): `qual = is_chiroot_admin()` *(requires confirmed admin membership + `aal2` MFA)*
  3. `profiles insert own` (`INSERT`): `with_check = (id = auth.uid())`
  4. `profiles update own` (`UPDATE`): `qual = (id = auth.uid())`, `with_check = (id = auth.uid())`
- **Live Trigger on `public.profiles`:**
  - `playlist_creator_sync` (`AFTER UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION playlist_sync_creator()`), updating `public.playlists` (`creator_name`, `creator_image`, `updated_at`) where `owner_id = new.id`. Does not reference `banner_path`.
- **Live Row Summary (7 rows total):**
  - `4` rows with legacy `data:image/...` inline base64 avatars (max `20,859` bytes).
  - `3` rows with `https://...` Storage URL avatars.
  - `0` `public.playlists` rows referencing a `chiroot-crate/.../profile/*` URL in `creator_image`.

### 2.3 Live Admin Authorization Functions (Verified `SECURITY DEFINER` + `aal2`)
All three admin helper functions exist live in `public`, owned by `postgres` with `prosecdef = true` and `SET search_path TO 'pg_catalog', 'public', 'auth'`:
- `public.chiroot_admin_membership()` (`EXECUTE` granted to `authenticated`, `service_role`, `postgres`): verifies `auth.uid()` matches a confirmed `auth.users` row whose email matches `public.chiroot_admins` and `auth.jwt() ->> 'email'`.
- `public.is_chiroot_admin()` (`EXECUTE` granted to `anon`, `authenticated`, `service_role`, `postgres`): returns `public.chiroot_admin_membership() AND coalesce(auth.jwt() ->> 'aal', '') = 'aal2'`.
- `public.chiroot_is_admin()` (`EXECUTE` granted to `authenticated`, `postgres`): wrapper calling `public.is_chiroot_admin()`.

### 2.4 Live Storage Buckets & Object Inventory

| Bucket ID | Public | `file_size_limit` | `allowed_mime_types` | Objects | Total Bytes |
|---|---|---|---|---|---|
| `chiroot-crate` | `true` | `26,214,400` (25 MiB) | `['audio/mpeg', 'image/jpeg', 'image/png']` | 101 | 237,649,458 (~226.64 MiB) |
| `chiroot-shared` | `true` | `26,214,400` (25 MiB) | `['audio/mpeg', 'image/jpeg', 'image/png']` | 86 | 218,102,293 (~208.00 MiB) |
| `chiroot-library` | `false` | `26,214,400` (25 MiB) | `['audio/mpeg', 'image/jpeg', 'image/png']` | 0 | 0 |
| **Total** | | | | **187** | **455,751,751 (~434.64 MiB / 455.75 MB)** |

**Complete Path & Metadata Breakdown:**
- `chiroot-crate` → `<uid>/<track_or_cover>`: `46` `audio/mpeg` (`233.54 MB`) + `47` `image/jpeg` (`2.66 MB`).
- `chiroot-crate` → `<uid>/profile/*`: `4` `image/jpeg` (`46.7 KB` total: `avatar-mxj3khhi-rn4564.jpg`, `avatar-mx4l5z86-2pvd3s.jpg`, `avatar-mx16eyr2-pmiyws.jpg`, `avatar-mx16f6e7-wyr99i.jpg`).
- `chiroot-crate` → `patch-notes/*`: `4` `image/gif` (`1.40 MB` total: `pn_1788837149932_r8y8fw.gif` `392,429 B`, `pn_1789992599762_qht7ww.gif` `392,429 B`, `pn_1789992613549_91e080.gif` `307,878 B`, `pn_1789992701465_s6r84s.gif` `307,878 B`, uploaded Sep 2026).
- `chiroot-shared` → `<uid_or_admin>/<track_or_cover>`: `43` `audio/mpeg` (`215.61 MB`) + `43` `image/jpeg` (`2.49 MB`).
- **Size metadata integrity (`PASS`):** `0` objects across all buckets lack `size`/`contentLength`, and `0` objects fail `~ '^[1-9][0-9]{0,8}$'`.

### 2.5 Full Reconciliation of Repository Migrations vs. Live `schema_migrations` (`WARNING W-3` Verification)

| Repository File (`supabase/migrations/`) | Live `schema_migrations` Version | Live Database Object State | Dependency Impact on `20261212160000_profile_media.sql` |
|---|---|---|---|
| *(in `docs/sql/chiroot_song_sharing.sql`)* | `20261126142521` (`chiroot_public_song_sharing`) | **Applied** (`songs`, `user_settings`, buckets, storage policies) | Baseline (`storage.buckets`, `storage.objects` exist). |
| `20261128040510_chiroot_song_likes.sql` | `20261128040510` (`chiroot_song_likes`) | **Applied** | None. |
| `20261128042752_chiroot_playlists.sql` | `20261128042752` (`chiroot_playlists`) | **Applied** (`playlists`, `playlist_creator_sync`) | `playlist_creator_sync` verified compatible. |
| `20261201000000_recap_ignore_premature_marks.sql` | `20261201020443` *(different timestamp)* | **Applied** | None (`supabase db push` would fail/collide on timestamp mismatch). |
| `20261201010000_chiroot_collaborative_playlists.sql` | *(unrecorded — applied out-of-band)* | **Applied** (`playlist_members`, `playlist_invitations`, RPCs) | None (`supabase db push` would attempt to re-run non-idempotent DDL). |
| `20261201150000_chiroot_qr_login.sql` | `20261201151032` *(different timestamp)* | **Applied** | None. |
| `20261201180000_chiroot_qr_login_client_rpcs.sql` | `20261201162136` *(different timestamp)* | **Applied** | None. |
| `20261209024157_profiles_select_own_only.sql` | `20261209024157` (`profiles_select_own_only`) | **Applied** (`profiles select own`, `chiroot_admin_read_profiles`) | Verified live on `public.profiles`. |
| `20261209040000` – `20261209063000` *(7 playlist/ACL files)* | *(not applied live)* | **Not applied** (`playlist_set_cover` has earlier regex; `user_settings` retains `anon` grant) | **Zero dependency.** `20261212160000` touches neither `playlists`, `playlist_*` RPCs, nor `user_settings`. |
| `20261209120000_chiroot_catalog_and_search.sql` | *(unrecorded — applied out-of-band)* | **Applied** (`search_history`, `chiroot_is_admin`, `chiroot_catalog_upsert`) | None. |
| `20261209130000_playlist_membership_status.sql` | `20261209150738` *(different timestamp)* | **Applied** | None. |
| `20261211130000_admin_authorization_hardening.sql` | `20261211134151` *(different timestamp)* | **Applied** (`chiroot_admin_membership`, `is_chiroot_admin` AAL2) | Verified live. |
| `20261211131000_patch_notes_admin_mfa.sql` | `20261211134239` *(different timestamp)* | **Applied** (`chiroot_patch_notes` AAL2 policy) | Verified live. |
| **`20261212160000_profile_media.sql`** | **Pending** | **Not yet applied** | **100% self-contained & independent.** |

**Conclusion for `W-3` (`CONFIRMED`):**
- Why `supabase db push` must **not** be run blindly: 6 already-applied migrations have different version timestamps in `schema_migrations`, 2 already-applied migrations (`20261201010000`, `20261209120000`) were applied via the SQL Editor without `schema_migrations` entries, and 7 older `20261209040000`–`20261209063000` files have never been applied to production. A blind `supabase db push` would attempt to execute 15 historical files out of order against live tables/policies.
- Why `20261212160000_profile_media.sql` is **completely safe to apply independently**: Every single object referenced by `20261212160000_profile_media.sql` (`public.profiles`, `public.profiles.id`, `storage.objects`, `storage.objects.bucket_id`, `storage.objects.name`, `storage.objects.metadata`, `storage.buckets`, `storage.buckets.id`, `storage.buckets.allowed_mime_types`, and `auth.uid()`) exists in production with the exact types and semantics audited above. None of the 7 unapplied `2026120904*–06*` files touch `public.profiles.banner_path`, `chiroot_profile_media_insert`, `chiroot_profile_media_immutable`, or `storage.buckets.allowed_mime_types`.

---

## 3. Final Migration Verification & Non-Regression Proof

### 3.1 Exact SQL Audited (`supabase/migrations/20261212160000_profile_media.sql`)

```sql
-- Keep profiles' existing owner/write and owner/admin read policies. Store the
-- relative path, never a user-supplied URL. All existing rows default to NULL.
alter table public.profiles add column banner_path text
  constraint profiles_own_banner check (
    banner_path is null or
    banner_path ~ ('^' || id::text || '/profile/banner-[0-9a-f]{32}[.](gif|png)$')
  );

-- The existing public crate bucket also holds music and covers. Keep its size
-- limit, visibility, and permissive policies. RESTRICTIVE policies only narrow
-- those grants; they cannot confer access to a bucket or another user's folder.
-- Supabase supplies contentLength for binary upload checks and size for stored
-- object metadata. Require a known positive length and a matching MIME type.
create policy chiroot_profile_media_insert on storage.objects
  as restrictive for insert with check (
    case
      when bucket_id <> 'chiroot-crate' then true
      when split_part(name, '/', 2) <> 'profile' then
        lower(coalesce(metadata->>'mimetype', '')) <> 'image/gif'
      when split_part(name, '/', 1) = (select auth.uid())::text
        and coalesce(metadata->>'size', metadata->>'contentLength') ~ '^[1-9][0-9]{0,8}$'
      then coalesce(metadata->>'size', metadata->>'contentLength')::integer <=
        case
          -- Accept the prior timestamp-random JPEG names during deployment.
          when metadata->>'mimetype' = 'image/jpeg'
            and name ~ '^[^/]+/profile/avatar-([0-9a-f]{32}|[a-z0-9]+-[a-z0-9]+)[.]jpg$' then 512000
          when metadata->>'mimetype' = 'image/png'
            and name ~ '^[^/]+/profile/avatar-[0-9a-f]{32}[.]png$' then 512000
          when metadata->>'mimetype' = 'image/png'
            and name ~ '^[^/]+/profile/banner-[0-9a-f]{32}[.]png$' then 1048576
          when metadata->>'mimetype' = 'image/gif'
            and name ~ '^[^/]+/profile/banner-[0-9a-f]{32}[.]gif$' then 1572864
          else 0
        end
      else false
    end
  );

-- Profile keys are immutable (long-lived public URLs). Replace via a fresh
-- INSERT, profile PATCH and owner DELETE, never PUT, upsert or move-in-place.
create policy chiroot_profile_media_immutable on storage.objects
  as restrictive for update
  using (bucket_id <> 'chiroot-crate' or split_part(name, '/', 2) <> 'profile')
  with check (
    bucket_id <> 'chiroot-crate' or (
      split_part(name, '/', 2) <> 'profile' and
      lower(coalesce(metadata->>'mimetype', '')) <> 'image/gif'
    )
  );

update storage.buckets
set allowed_mime_types = array_append(allowed_mime_types, 'image/gif')
where id = 'chiroot-crate' and allowed_mime_types is not null
  and not ('image/gif' = any(allowed_mime_types));
```

### 3.2 Schema & Catalog Verification Matrix

| Migration Statement | Audited Live Target | Compatibility & Lock Behavior | Verdict |
|---|---|---|---|
| `ALTER TABLE public.profiles ADD COLUMN banner_path text CONSTRAINT profiles_own_banner CHECK (...)` | `public.profiles` (7 rows, owner `postgres`, no `banner_path`, no `profiles_own_banner`, `attacl = []`) | Brief `ACCESS EXCLUSIVE` lock on a 7-row table (< 5 ms); existing 7 rows have `banner_path = NULL` which satisfies `banner_path IS NULL`; `pgrst_ddl_watch` refreshes PostgREST automatically. | **PASS** |
| `CREATE POLICY chiroot_profile_media_insert ON storage.objects AS RESTRICTIVE FOR INSERT ...` | `storage.objects` (27 `PERMISSIVE` policies, 0 `RESTRICTIVE` policies, no policy named `chiroot_profile_media_insert`) | Instant catalog entry in `pg_policy`; `supautils.policy_grants` permits `postgres` to create policies on `storage.objects`; `(select auth.uid())` uses PostgreSQL initPlan caching per statement. | **PASS** |
| `CREATE POLICY chiroot_profile_media_immutable ON storage.objects AS RESTRICTIVE FOR UPDATE ...` | `storage.objects` (no policy named `chiroot_profile_media_immutable`) | Instant catalog entry; blocks `UPDATE`/upsert/move on `chiroot-crate` `/profile/` objects while allowing all non-`/profile/` updates. | **PASS** |
| `UPDATE storage.buckets SET allowed_mime_types = array_append(...)` | `storage.buckets` row `id = 'chiroot-crate'` (`['audio/mpeg','image/jpeg','image/png']`) | Updates 1 row to `['audio/mpeg','image/jpeg','image/png','image/gif']`; idempotent guard prevents duplicate `'image/gif'`. | **PASS** |

### 3.3 Subsystem Non-Regression Confirmation (Audio, Playlists, Profiles, Admin Studio)

| Subsystem | Exact Code & DB/Storage Touchpoints Checked | Why Zero Functionality Is Affected | Status |
|---|---|---|---|
| **1. Crate Audio & Cover Upload / Edit / Playback / ZIP Restore** | `Main.html`: `caCrateAdd` (`<uid>/<id>.mp3`, `<uid>/<id>_cover.jpg`), `caCrateUpdate` (`<uid>/<id>_<rev>.mp3`), `caStorageUpload` (including `PUT` `x-upsert: true` retry on non-strict uploads), ZIP restore (`<uid>/<safeId>_<rev>.mp3`), `caCrateDelete`, `<audio>` Range streaming | For `<uid>/<file>.mp3` and `<uid>/<file>_cover.jpg`, `split_part(name, '/', 2)` is `<file>.mp3` / `<file>_cover.jpg` (`<> 'profile'`) and MIME is `audio/mpeg` or `image/jpeg` (`<> 'image/gif'`). Both `chiroot_profile_media_insert` and `chiroot_profile_media_immutable` evaluate to `true`. `SELECT` and `DELETE` have no restrictive policies at all. | **PASS** |
| **2. Public Discover Audio & Playback** | `js/app.js` (`GET /rest/v1/songs`, public URLs in `chiroot-shared`), `Main.html` player | `chiroot-shared` satisfies `bucket_id <> 'chiroot-crate'` (`true` immediately on line 1 of both policies), and `SELECT` has zero restrictive policies. | **PASS** |
| **3. Personal & Collaborative Playlists** | `js/app.js`: `handleCoverFile` (`<uid>/playlist-cover/<pid>_<rev>.jpg|png`), `removePlaylistCover`, `playlist_set_cover` RPC, `playlist_creator_sync` trigger on `profiles` | For `<uid>/playlist-cover/<file>`, `split_part(name, '/', 2)` is `'playlist-cover'` (`<> 'profile'`) and MIME is `image/jpeg` or `image/png` (`<> 'image/gif'`) → `true`. Updating `profiles` triggers `playlist_sync_creator()`, which copies `display_name` and `pfp` (ignoring `banner_path`) safely. | **PASS** |
| **4. Existing Profiles, Onboarding & Multi-Account Switcher** | `Main.html`: `caFetchProfile`, `caCreateProfile`, `caUpdateProfile`, `caProcessPfpFile`, `js/account-switcher.js` | Existing 7 rows keep their `display_name`, `email`, `pfp` (including 4 `data:image/*` and 3 `https://` URLs), `description`, and `banner_color`, with `banner_path = NULL` (renders local `assets/img/settings-panorama.webp`). Legacy `avatar-<ts>-<rand>.jpg` uploads remain accepted during deploy rollout. | **PASS** |
| **5. Admin Studio (`#/studio` in `Main.html`, `js/studio.js`)** | `js/studio.js`: `BUCKET = 'chiroot-shared'`, `uploadObject('admin/<songId>.mp3' / cover)`, `deleteObject`, `chiroot_is_admin()`, `chiroot_catalog_upsert`, `songs` table; entry button `#st-studio-card` in Settings → Tentang | Admin Studio uses bucket `chiroot-shared` (`bucket_id <> 'chiroot-crate'`), JPEG/PNG covers, MP3 audio, and `public.songs`. None of its tables, RPCs, or Storage paths are touched by `20261212160000_profile_media.sql`. In Settings → Tentang, `#st-studio-card` appears automatically for confirmed admin members via `chiroot_admin_membership()` and opens `#/studio` (enforcing AAL2 MFA via `chiroot_is_admin()`). | **PASS** |
| **6. Standalone Admin Panel (`panel-gramo-7xk4q.html`)** | `tryLoadProfile()` (`select=id,display_name,pfp`), `loadAllData()` (`select=id,display_name,email,pfp,created_at`), `chiroot_patch_notes` CRUD, `patch-notes/pn_*` image uploader | Explicit column lists in `panel-gramo-7xk4q.html` ignore `banner_path`; `chiroot_admin_read_profiles` still allows AAL2 admins to list profiles; JPEG/PNG patch-note image uploads and all 4 existing GIF patch notes continue working (see §4.3 for `W-1` new GIF patch-note uploads). | **PASS** |

---

## 4. Storage Policy Audit & Deep-Dive on Warning `W-1`

### 4.1 PostgreSQL RLS Policy Composition on `storage.objects`

In PostgreSQL, when both `PERMISSIVE` and `RESTRICTIVE` policies exist for a command on `storage.objects`, access is granted **if and only if**:

$$\text{Access} = \left(\bigvee_{i} \text{PERMISSIVE}_i\right) \;\land\; \left(\bigwedge_{j} \text{RESTRICTIVE}_j\right)$$

Live `storage.objects` currently has **27 `PERMISSIVE` policies and 0 `RESTRICTIVE` policies** (and `supabase_storage_admin`, `authenticated`, and `anon` all have `rolbypassrls = false`; only `service_role` has `rolbypassrls = true`).

### 4.2 Policy Evaluation Truth Table (`chiroot-crate` & `chiroot-shared`)

| Operation & Target Path | Caller | Permissive Policies | New Restrictive Policies | Final Result |
|---|---|---|---|---|
| `SELECT` any object (MP3, cover, avatar, banner, patch-notes) | `anon` / `authenticated` | `true` | *(none on `SELECT`)* | **ALLOWED (`PASS`)** |
| `INSERT` / `UPDATE` `<uid>/track.mp3` or `<uid>/cover.jpg` (`chiroot-crate`) | Owner (`authenticated`) | `true` | `split_part(name,'/',2) <> 'profile'` AND `mime <> 'image/gif'` → `true` | **ALLOWED (`PASS`)** |
| `INSERT` `<uid>/playlist-cover/<pid>_<rev>.png` (`chiroot-crate`) | Owner (`authenticated`) | `true` | `split_part(name,'/',2) = 'playlist-cover' <> 'profile'` AND `mime <> 'image/gif'` → `true` | **ALLOWED (`PASS`)** |
| `INSERT` `<uid>/profile/avatar-<32hex>.jpg` or `.png` (≤ 512,000 B) | Owner (`authenticated`) | `true` | `true` (exact MIME, regex, owner, size ≤ 500 KiB) | **ALLOWED (`PASS`)** |
| `INSERT` `<uid>/profile/avatar-<ts>-<rand>.jpg` (≤ 512,000 B) | Owner (`authenticated`) | `true` | `true` (transitional legacy filename regex) | **ALLOWED (`PASS`)** |
| `INSERT` `<uid>/profile/banner-<32hex>.png` (≤ 1,048,576 B) | Owner (`authenticated`) | `true` | `true` (exact MIME `image/png`, size ≤ 1 MiB) | **ALLOWED (`PASS`)** |
| `INSERT` `<uid>/profile/banner-<32hex>.gif` (≤ 1,572,864 B) | Owner (`authenticated`) | `true` | `true` (exact MIME `image/gif`, size ≤ 1.5 MiB) | **ALLOWED (`PASS`)** |
| `INSERT` oversized avatar (`> 500 KiB`) or banner (`> 1 MiB` PNG / `> 1.5 MiB` GIF) | Owner or AAL2 Admin | `true` | `size <= limit` → `false` | **REJECTED (`PASS`)** |
| `INSERT` MIME mismatch or nested traversal (`<uid>/profile/sub/...`) | Owner | `true` | `else 0` → `false` | **REJECTED (`PASS`)** |
| `INSERT` into another user's `<other_uid>/profile/...` | Regular user or **AAL2 Admin** | `false` (user) / `true` (AAL2 admin) | `split_part(name,'/',1) = auth.uid()::text` → `false` | **REJECTED (`PASS`)** |
| `INSERT` `<uid>/anything.gif` outside `/profile/` | Any `authenticated` user | `true` | `split_part(name,'/',2) <> 'profile'` with `image/gif` → `false` | **REJECTED (`PASS`)** |
| `UPDATE` (overwrite/PUT/upsert) `<uid>/profile/*` | Owner or Admin | `true` | `USING` is `false` for `split_part(name,'/',2) = 'profile'` | **REJECTED (`PASS`)** |
| `DELETE` `<uid>/profile/*` | Owner (`authenticated`) | `true` (`seg1 = auth.uid()`) | *(no restrictive `DELETE` policy)* | **ALLOWED (`PASS`)** |
| `INSERT` / `UPDATE` / `DELETE` in `chiroot-shared` (Admin Studio) | AAL2 Admin (`is_chiroot_admin()`) | `true` | `bucket_id <> 'chiroot-crate'` → `true` | **ALLOWED (`PASS`)** |

### 4.3 Deep-Dive Investigation & Safe Proposal for Warning `W-1` (`patch-notes/*.gif`)

#### 1. What Exists Live Today (Root Cause Discovery)
Auditing all 27 live policies on `storage.objects` and `panel-gramo-7xk4q.html` (lines 2274–2365) revealed an important security interaction:
- `panel-gramo-7xk4q.html` uploads patch-note images via `POST /storage/v1/object/chiroot-crate/patch-notes/pn_<timestamp>_<rand6>.<ext>` with `x-upsert: false` and a client-side 10 MiB check (`file.size > 10 * 1024 * 1024`).
- In production **right now** (before our migration), `chiroot-crate.allowed_mime_types` is `['audio/mpeg', 'image/jpeg', 'image/png']`. That means **admin GIF and WebP uploads in `panel-gramo-7xk4q.html` are already rejected by Supabase Storage today** (the 4 existing `patch-notes/pn_*.gif` files were uploaded in September 2026 before `allowed_mime_types` was tightened).
- Crucially, `storage.objects` still has **6 legacy permissive policies** on `patch-notes/*` (`Admins can upload patch-notes`, `Admins can upload patch-notes images`, `Admins can update patch-notes`, `Admins can update patch-notes images`, `Admins can delete patch-notes`, `Admins can delete patch-notes images`) granted to `{public}` with:
  ```sql
  EXISTS (SELECT 1 FROM chiroot_admins WHERE chiroot_admins.email = (auth.jwt() ->> 'email'))
  ```
  Notice two weaknesses in those pre-existing permissive policies:
  1. When `20261211134239_patch_notes_admin_mfa` hardened the `public.chiroot_patch_notes` **table** to require `public.is_chiroot_admin()` (**AAL2 TOTP MFA** + confirmed email), those 6 legacy `storage.objects` policies on `patch-notes/*` were **not** updated — so an `aal1` (non-MFA) session of an admin account still satisfies the permissive `INSERT`/`UPDATE`/`DELETE` policies on `patch-notes/*` (whereas `chiroot_crate_admin_all` properly checks `is_chiroot_admin()`).
  2. Those legacy policies impose **no byte cap below 25 MiB** and **no filename regex**.

#### 2. Why `20261212160000_profile_media.sql` Is Safe As-Is for This Deployment
Because `20261212160000_profile_media.sql` adds `'image/gif'` to `chiroot-crate.allowed_mime_types`, a naive policy that allowed `image/gif` on `patch-notes/*` without checking `public.is_chiroot_admin()` would have inadvertently opened `patch-notes/*` to 25 MiB GIF uploads by non-MFA (`aal1`) sessions! By keeping `lower(coalesce(metadata->>'mimetype', '')) <> 'image/gif'` for all `split_part(name, '/', 2) <> 'profile'` in `20261212160000_profile_media.sql`:
- Zero existing functionality regresses (GIF patch-note uploads are already disallowed today; JPEG/PNG patch-note uploads and the 4 existing Sep 2026 GIFs continue working).
- Zero security policies are weakened.

#### 3. Safe Proposal to Support Admin `patch-notes/*.gif` Uploads *(Design Only — Do NOT Implement Yet)*
Can admin `patch-notes/*.gif` uploads be supported **without weakening** Storage security (and in fact **strengthening** it)? **Yes.** Because `RESTRICTIVE` policies are `AND`ed with `PERMISSIVE` policies, we can allow `patch-notes/pn_<id>.gif` **if and only if** the caller passes `public.is_chiroot_admin()` (**verified AAL2 MFA admin**), matches the exact flat filename pattern `^patch-notes/pn_[a-z0-9_]+[.](gif|jpg|png)$` (no nested subfolders or traversal), has a known positive byte length up to a bounded cap (e.g. **5 MiB = `5,242,880` bytes**, or 10 MiB matching `panel-gramo-7xk4q.html`), and remains immutable on `UPDATE` (`x-upsert: false` is already what `panel-gramo-7xk4q.html` sends at line 2345).

If you ever want to enable admin `patch-notes/*.gif` uploads in a future migration, here is the exact hardened follow-up design (combining an AAL2 restrictive clause with cleanup of the legacy non-MFA `patch-notes` permissive policies):

```sql
-- PROPOSAL ONLY (NOT APPLIED): Safe AAL2-enforced admin patch-notes GIF support
-- 1) Replace the 6 legacy non-MFA {public} patch-notes permissive policies
--    (chiroot_crate_admin_all already grants ALL on chiroot-crate to authenticated
--    callers passing public.is_chiroot_admin() with AAL2 MFA!).
drop policy if exists "Admins can upload patch-notes" on storage.objects;
drop policy if exists "Admins can upload patch-notes images" on storage.objects;
drop policy if exists "Admins can update patch-notes" on storage.objects;
drop policy if exists "Admins can update patch-notes images" on storage.objects;
drop policy if exists "Admins can delete patch-notes" on storage.objects;
drop policy if exists "Admins can delete patch-notes images" on storage.objects;

-- 2) Narrow patch-notes/* in chiroot_profile_media_insert so GIF/JPG/PNG in
--    patch-notes/ requires AAL2 MFA (public.is_chiroot_admin()), flat pn_* naming,
--    exact MIME/extension match, and a strict byte cap (e.g. 5 MiB = 5242880 B),
--    while keeping patch-notes/* immutable in chiroot_profile_media_immutable.
--    Inside chiroot_profile_media_insert's CASE, add BEFORE `when split_part(name, '/', 2) <> 'profile'`:
--      when split_part(name, '/', 1) = 'patch-notes' then
--        public.is_chiroot_admin()
--        and coalesce(metadata->>'size', metadata->>'contentLength') ~ '^[1-9][0-9]{0,7}$'
--        and coalesce(metadata->>'size', metadata->>'contentLength')::integer <= 5242880
--        and (
--          (metadata->>'mimetype' = 'image/gif'  and name ~ '^patch-notes/pn_[a-z0-9_]+[.]gif$') or
--          (metadata->>'mimetype' = 'image/png'  and name ~ '^patch-notes/pn_[a-z0-9_]+[.]png$') or
--          (metadata->>'mimetype' = 'image/jpeg' and name ~ '^patch-notes/pn_[a-z0-9_]+[.]jpg$')
--        )
--    And in chiroot_profile_media_immutable USING:
--      bucket_id <> 'chiroot-crate'
--      or (split_part(name, '/', 2) <> 'profile' and split_part(name, '/', 1) <> 'patch-notes')
```

**Why this proposal does not weaken Storage security:**
- `public.is_chiroot_admin()` is `STABLE SECURITY DEFINER` with locked `search_path = pg_catalog, public, auth` and `EXECUTE` already granted to `anon, authenticated`. It strictly requires `aal2` TOTP MFA + confirmed `auth.users` email in `public.chiroot_admins`.
- Non-admin users, unauthenticated users, and `aal1` (non-MFA) admin sessions cannot upload GIFs anywhere outside their own `<uid>/profile/banner-<32hex>.gif`.
- Even an AAL2 admin is capped at 5 MiB (instead of the bucket's 25 MiB limit), locked to `^patch-notes/pn_[a-z0-9_]+\.(gif|png|jpg)$`, and blocked from mutating/overwriting existing `patch-notes/*` URLs in place.
- **Recommendation for current release:** Keep `20261212160000_profile_media.sql` unchanged for this deployment, and optionally apply the `patch-notes` AAL2 hardening + GIF allowance above as a separate, focused admin maintenance migration if you want GIF patch notes later.

---

## 5. Security Findings

| ID | Severity / Status | Finding | Evidence & Mitigation |
|---|---|---|---|
| **SEC-1** | **PASS** | **No client-supplied arbitrary URLs for banners** | `profiles.banner_path` stores only a relative bucket key constrained by `profiles_own_banner` (`^<id>/profile/banner-[0-9a-f]{32}\.(gif\|png)$`), and `caSanitizeProfile()` re-validates ownership via `ChirootProfileMedia.ownPath()` before constructing a URL from `caCratePublicUrl()`. Prevents SSRF/tracking-pixel/external hotlink injection. |
| **SEC-2** | **PASS** | **Client + Worker + DB/Storage defense-in-depth validation** | 1) Main thread validates MIME + extension + 5 MiB / 15 MiB input caps. 2) Isolated Web Worker validates magic bytes (`PNG`, `GIF87a`/`89a`, `JPEG`, `RIFF/WEBP`), rejects APNG (`acTL`), enforces max dimensions (`16384×16384`, `24 MP` still, `600` GIF frames / `96M` total frame pixels) *before* bitmap decoding (mitigating decompression bombs), and terminates on 60s timeout or cancel. 3) Storage RLS enforces exact MIME, path, and 500 KiB / 1 MiB / 1.5 MiB byte caps server-side. |
| **SEC-3** | **PASS** | **Cross-account & race-condition isolation** | `caCaptureAuthContext()` / `caAuthContextIsCurrent()` aborts in-flight uploads and discards responses if the user signs out or switches accounts mid-save. `caUpdateProfile()` includes optimistic concurrency predicates (`id=eq.<uid>&banner_path=...&pfp=eq....`) so a stale tab cannot silently clobber a newer upload. |
| **SEC-4** | **PASS** | **Admin Studio authorization remains server-enforced** | Moving the Admin Studio link into **Tentang** (`#st-studio-card`) uses `POST /rest/v1/rpc/chiroot_admin_membership` (fails closed to `hidden = true`), and `#/studio` + `chiroot_catalog_upsert` + `songs_*_admin` RLS all enforce `public.is_chiroot_admin()` (`aal2` MFA + confirmed email in `chiroot_admins`). No service-role credentials or hardcoded admin emails exist in frontend code. |
| **SEC-5** | **PASS** | **Vendored WASM supply-chain & CSP containment** | Gifsicle WASM (`1.96.4`) and Oxipng WASM (`2.3.0`) run strictly inside a disposable same-origin Web Worker (`worker-src 'self' blob:`), never load remote scripts/CDNs, and did not weaken `Main.html`'s CSP (`unsafe-eval` was **not** added). |
| **SEC-6** | **WARNING** *(Future HTTP-Header CSP Note)* | **Worker CSP inheritance if `vercel.json` CSP headers are ever added** | Today `Main.html` sets CSP via `<meta http-equiv="Content-Security-Policy">`, which Dedicated Workers loaded from `'self'` do not inherit unless the worker script response itself sends a `Content-Security-Policy` HTTP header (verified working in Chromium 131 with zero CSP errors). If a global HTTP `Content-Security-Policy` header is ever added in `vercel.json` later, include `'wasm-unsafe-eval'` so worker WebAssembly instantiation continues to succeed. |

### Pre-Existing Production Observations (Out of Scope of This Deployment — Documented Only)

| ID | Severity / Status | Observation |
|---|---|---|
| **PRE-1** | **WARNING** | `public.user_settings` grants table-level privileges to `anon` (mitigated at runtime because RLS is enabled and `user_settings all own` requires `user_id = auth.uid()`, which is `NULL` for `anon`). Repo migration `20261209062000_core_table_client_acl.sql` narrows this if reconciled later. |
| **PRE-2** | **WARNING** | `storage.objects` has 6 legacy `{public}` policies (`Admins can upload/update/delete patch-notes*`) checking `chiroot_admins.email` without `is_chiroot_admin()` AAL2 MFA, plus duplicate `{public}` owner policies alongside `{authenticated}` owner policies. Not weakened by `20261212160000_profile_media.sql` (see §4.3 cleanup proposal). |
| **PRE-3** | **WARNING** | Supabase Auth `uri_allow_list` still contains temporary dev sandbox patterns (`https://*.e2b.app`, `https://*-*.e2b.app`, `https://5500-imwvq3enspeltptnpzye1.e2b.app/**`) alongside `https://chiroot.my.id/**` and `https://chiroots.vercel.app/**`. Consider removing wildcard sandbox entries in Supabase Dashboard → Authentication → URL Configuration when convenient. |

---

## 6. Storage & Egress Readiness Review (Plus Separate `W-4` Backlog)

### 6.1 Profile Media Storage & Egress Readiness (Included in This Deployment — `PASS`)

| Metric | Supabase Free Tier Limit | Current Live Footprint (`astuagdezahmuuwjoghf`) | Impact of This Profile Media Deployment | Status |
|---|---|---|---|---|
| **Database Size** | 500 MB | < 5 MB | Negligible (`banner_path` adds ~65 bytes/user; replacing legacy `data:image/*` avatars with Storage keys **shrinks** `profiles` rows by ~9–21 KB/user). | **PASS** |
| **Storage Volume** | 1 GB (1,000 MB) | **455.75 MB** across 187 objects (`chiroot-crate` 237.65 MB + `chiroot-shared` 218.10 MB) — **~544 MB free headroom** | Max **2.0 MB / user** worst-case (500 KiB PFP + 1.5 MiB GIF banner); typical optimized sizes are **3–160 KB** PFP + **200 KB–1.25 MB** banner, with automatic post-`PATCH` deletion of replaced/removed assets. | **PASS** |
| **Profile Media Egress (Cached & Uncached)** | 5 GB / month Cached + 5 GB / month Uncached | 0 custom banners today; 4 Storage avatars (46.7 KB) | 1) Gifsicle/Oxipng Web Worker compression before upload (preserving GIF frames/delays/loops and PNG alpha). 2) `Cache-Control: public, max-age=31536000, immutable` on every `/profile/` upload. 3) Revisioned 128-bit hex filenames, never passed through `caBustUrl()`. 4) `ChirootProfileView.picture()` reuses live DOM `<img>` nodes (`loading="lazy"`, `decoding="async"`), producing **0** duplicate fetches across tab switches. 5) Default fallback banner (`assets/img/settings-panorama.webp`, 47 KB) is served from static hosting (**0** Supabase egress). | **PASS** |

### 6.2 What Was Already Completed Earlier vs. What Remains Open (`WARNING W-4` Separation)

To keep risk isolated, **none of the non-profile audio/playlist caching changes were bundled into this PR**. Inspecting the current repository code confirms that **Part 1 (Correctness Fixes)** from `docs/EGRESS_AUDIT.md` is **already merged on `main`**, whereas **Part 2 (Non-Profile Caching & Read-Path De-Busting)** remains a separate future workstream:

- **Already Live in Repo (`main`):**
  - Revisioned playlist cover keys (`<owner_id>/playlist-cover/<playlist_id>_<128bit_hex>.<ext>`), DB-first `playlist_set_cover` confirmation, and post-commit old cover cleanup (`js/app.js:3499–3565`).
  - Revisioned ZIP crate-restore paths (`<uid>/<safeRestoreId>_<restoreRev>.mp3` & `_cover.jpg`, `Main.html:6968–6978`).
  - Single-flight 2-second boot dedupe on `caFetchCrate()` with `.invalidate()` (`Main.html:2656–2690`).

### 6.3 Separate Post-Deployment Egress Optimization Backlog (`W-4` — Out of Scope for This Release)

Track the following opportunities as a **separate, dedicated Egress Optimization PR** after this Profile Media deployment is verified stable:

| Backlog ID | Target Area | Current Behavior (Measured) | Separate Future Action (Do Not Bundle Here) | Expected Benefit |
|---|---|---|---|---|
| **EG-0** | **Org vs. Project Usage Attribution** | Previous 8.71 GB Cached Egress figure was measured at org scope (`All Projects`: `Chiroot` + `nexair`). | In Supabase Dashboard → *Reports → Usage*, filter specifically to project `Chiroot` (`astuagdezahmuuwjoghf`) to establish the true post-cycle baseline. | Prevents optimizing blind against another project's traffic. |
| **EG-1** | **Crate Audio & Cover `Cache-Control` + `caBustUrl()` Removal (`docs/EGRESS_AUDIT.md` Part 2)** | `Main.html:2668–2669` (`caFetchCrate`) and `Main.html:4970` (`setAudioSource`) append `?v=<Date.now()>` on every boot/play, and non-profile uploads in `caStorageUpload` omit `Cache-Control` (defaulting to `no-cache`). | Ship `docs/EGRESS_AUDIT.md` §10.12 Changes 1–3 as one atomic unit: set `Cache-Control: max-age=3600` on initial crate uploads, `public, max-age=31536000, immutable` on `_<rev>` crate edits/restores and revisioned playlist covers, and remove read-path `caBustUrl()` calls. | Allows browser HTTP disk cache to satisfy repeat plays and artwork views locally (**0 bytes** leaving Supabase CDN). |
| **EG-2** | **Admin Studio (`js/studio.js`) Upload `Cache-Control`** | `js/studio.js:333–338` (`uploadObject` to `chiroot-shared`) sends `POST` with `x-upsert: false` to unique `admin/<songId>.mp3` / cover paths, but sets no `Cache-Control` header (`86/86` `chiroot-shared` objects are `no-cache`). | Add `xhr.setRequestHeader('Cache-Control', 'public, max-age=31536000, immutable')` (and ensure edited catalog covers/audio mint a fresh revision suffix if replaced) in `js/studio.js`. | Eliminates repeat CDN re-downloads of public Discover catalog tracks & covers. |
| **EG-3** | **Client-Side Resize for Playlist Covers** | `js/app.js:3502` accepts raw playlist cover uploads up to 20 MiB without resizing. | Resize/compress playlist covers client-side (e.g. max 600×600 JPEG/PNG) before calling `caStorageUpload`. | Caps playlist cover storage & egress from up to 20 MB down to ~40–120 KB. |
| **EG-4** | **Paginate Public Playlists & Trim `crate_tracks` `select=*`** | `js/app.js` public playlist listing embeds `playlist_items(...songs(...))` without `limit`/`offset` (currently 1 row / 10 KB, grows with usage); `Main.html:2665` uses `crate_tracks?select=*` (14 KB). | Add `limit`/`offset` pagination to Discover → Playlists and narrow `crate_tracks` `select=` to rendered columns. | Keeps PostgREST JSON egress bounded as the catalog scales. |
| **EG-5** | **Legacy `data:image/*` Avatars (4 accounts) & Existing 187 `no-cache` Storage Objects** | 4 of 7 `profiles` rows hold 9–21 KB base64 avatars; 187 existing Storage objects have `metadata.cacheControl = "no-cache"`. | Legacy base64 avatars automatically convert to compact `immutable` Storage keys whenever those 4 users next edit their avatar. Existing 187 Storage objects can either age out naturally or be re-uploaded/metadata-updated in a dedicated maintenance window if needed. | Reduces `GET /rest/v1/profiles` JSON payload from ~21 KB to < 300 B per migrated account. |

---

## 7. Exact Deployment Instructions (`W-2` & `W-3` Addressed — Do Not Execute Without Approval)

### 7.1 Required Deployment Order

Always execute in this order:
1. **Database & Storage Migration (`20261212160000_profile_media.sql`) FIRST** (Steps 1–3 below).
2. **Frontend Deployment (`arena/5d169da4-chiroot-website` → `main` → Vercel) SECOND** (Steps 4–5 below).

*Why this order is zero-downtime:* Between Step 2 and Step 4, the currently deployed production frontend ignores the new nullable `banner_path` column (`NULL`) and continues uploading `avatar-<ts>-<rand>.jpg` files cleanly because `chiroot_profile_media_insert` explicitly permits `avatar-([0-9a-f]{32}|[a-z0-9]+-[a-z0-9]+)[.]jpg$` up to 500 KiB.

### 7.2 Exact Supabase Dashboard SQL Editor Runbook (`WARNING W-2` Addressed)

Because `storage.objects` and `storage.buckets` are owned by `supabase_storage_admin` while `supautils.policy_grants` delegates policy DDL on `storage.objects` specifically to role `postgres`, follow these exact steps in the Supabase Dashboard:

1. Open **Supabase Dashboard** → select project **`Chiroot`** (`astuagdezahmuuwjoghf`) → click **SQL Editor** in the left sidebar → click **+ New query**.
2. **Verify the execution role selector** in the bottom-right / top toolbar of the SQL Editor is set to **`postgres`** (the default Primary Database / `postgres` role — **do not** switch the role dropdown to `anon` or `authenticated` user impersonation).
3. **Run Pre-Deployment Verification (§9.1):** Paste the Pre-Deployment Check query from **§9.1**, click **Run**, and confirm every assertion column returns `true` (`ready_to_apply = true`).
4. **Execute the Transactional Migration + Migration Ledger Registration:**
   Open a fresh query tab (still as role **`postgres`**), paste the exact transactional block below (which wraps `supabase/migrations/20261212160000_profile_media.sql` in `BEGIN; ... COMMIT;` and records version `20261212160000` in `supabase_migrations.schema_migrations` so live migration history stays accurate), and click **Run**:

```sql
BEGIN;

-- 1. Add nullable banner_path with owner-scoped relative key constraint
alter table public.profiles add column banner_path text
  constraint profiles_own_banner check (
    banner_path is null or
    banner_path ~ ('^' || id::text || '/profile/banner-[0-9a-f]{32}[.](gif|png)$')
  );

-- 2. Restrictive INSERT policy for chiroot-crate profile media + non-profile GIF block
create policy chiroot_profile_media_insert on storage.objects
  as restrictive for insert with check (
    case
      when bucket_id <> 'chiroot-crate' then true
      when split_part(name, '/', 2) <> 'profile' then
        lower(coalesce(metadata->>'mimetype', '')) <> 'image/gif'
      when split_part(name, '/', 1) = (select auth.uid())::text
        and coalesce(metadata->>'size', metadata->>'contentLength') ~ '^[1-9][0-9]{0,8}$'
      then coalesce(metadata->>'size', metadata->>'contentLength')::integer <=
        case
          -- Accept the prior timestamp-random JPEG names during deployment.
          when metadata->>'mimetype' = 'image/jpeg'
            and name ~ '^[^/]+/profile/avatar-([0-9a-f]{32}|[a-z0-9]+-[a-z0-9]+)[.]jpg$' then 512000
          when metadata->>'mimetype' = 'image/png'
            and name ~ '^[^/]+/profile/avatar-[0-9a-f]{32}[.]png$' then 512000
          when metadata->>'mimetype' = 'image/png'
            and name ~ '^[^/]+/profile/banner-[0-9a-f]{32}[.]png$' then 1048576
          when metadata->>'mimetype' = 'image/gif'
            and name ~ '^[^/]+/profile/banner-[0-9a-f]{32}[.]gif$' then 1572864
          else 0
        end
      else false
    end
  );

-- 3. Restrictive UPDATE policy enforcing immutability on chiroot-crate /profile/ keys
create policy chiroot_profile_media_immutable on storage.objects
  as restrictive for update
  using (bucket_id <> 'chiroot-crate' or split_part(name, '/', 2) <> 'profile')
  with check (
    bucket_id <> 'chiroot-crate' or (
      split_part(name, '/', 2) <> 'profile' and
      lower(coalesce(metadata->>'mimetype', '')) <> 'image/gif'
    )
  );

-- 4. Allow image/gif on chiroot-crate (scoped by the restrictive policies above)
update storage.buckets
set allowed_mime_types = array_append(allowed_mime_types, 'image/gif')
where id = 'chiroot-crate' and allowed_mime_types is not null
  and not ('image/gif' = any(allowed_mime_types));

-- 5. Record in supabase_migrations.schema_migrations for audit parity
insert into supabase_migrations.schema_migrations (version, name)
values ('20261212160000', 'profile_media')
on conflict (version) do nothing;

COMMIT;
```

   *(Note: Because the entire script is inside `BEGIN; ... COMMIT;`, if any statement fails for any reason, PostgreSQL rolls back the entire transaction automatically with zero partial state. Alternatively, if you authorize agent execution on the next turn, the Supabase connector's `create_migration` tool executes `supabase/migrations/20261212160000_profile_media.sql` atomically with automatic rollback and `schema_migrations` tracking.)*
5. **Run Post-Deployment Verification Queries (§9.2):** Confirm all post-checks return expected rows and `all_checks_passed = true`.
6. **Deploy Frontend (`arena/5d169da4-chiroot-website` → `main`):**
   - Commit and push branch `arena/5d169da4-chiroot-website`.
   - Open PR to `main`, confirm all 3 CI jobs (`static-checks`, `companion`, `migration-check`) pass green, and merge to `main`.
   - Run the functional smoke checklist in **§9.3**.

---

## 8. Rollback Procedure

### 8.1 Level 1 — Frontend-Only Rollback (Fastest, Zero DB Changes Required)
If a UI bug is discovered after merging to `main` while the database migration is healthy:
- Revert the PR on `main` (or promote the previous deployment in Vercel).
- **Do not roll back the database migration unless necessary:** `banner_path` is nullable (`NULL` for untouched users), and `chiroot_profile_media_insert` retains support for the previous frontend's `avatar-<ts>-<rand>.jpg` format.

### 8.2 Level 2 — Full Database & Storage Policy Rollback (Dashboard SQL Editor)
If the Supabase migration itself must be reverted to the exact pre-deployment state:

1. **Step 1 (Pre-Rollback Inspection — Read-Only):** Check whether any user saved a banner since deployment so you have an audit log of affected rows:
   ```sql
   SELECT id, display_name, banner_path
   FROM public.profiles
   WHERE banner_path IS NOT NULL;
   ```
2. **Step 2 (Ensure Previous Frontend Is Active or Aware):** Redeploy the previous frontend first (or note that the new frontend's `caFetchProfile()` will gracefully fall back to the 7 legacy columns without locking anyone out, while disabling banner saves).
3. **Step 3 (Execute Atomic Rollback in Supabase Dashboard SQL Editor as role `postgres`):**
   ```sql
   BEGIN;

   -- 1. Drop restrictive Storage policies added by 20261212160000_profile_media
   DROP POLICY IF EXISTS chiroot_profile_media_immutable ON storage.objects;
   DROP POLICY IF EXISTS chiroot_profile_media_insert ON storage.objects;

   -- 2. Remove 'image/gif' from chiroot-crate allowed_mime_types
   UPDATE storage.buckets
   SET allowed_mime_types = array_remove(allowed_mime_types, 'image/gif')
   WHERE id = 'chiroot-crate'
     AND allowed_mime_types IS NOT NULL;

   -- 3. Drop banner_path column (automatically drops constraint profiles_own_banner)
   ALTER TABLE public.profiles
     DROP COLUMN IF EXISTS banner_path;

   -- 4. Remove migration ledger entry if recorded
   DELETE FROM supabase_migrations.schema_migrations
   WHERE version = '20261212160000';

   COMMIT;
   ```
4. **Step 4 (Post-Rollback Verification — Read-Only):** Re-run the Pre-Deployment Check query in **§9.1** — every boolean column must once again return `true` (`ready_to_apply = true`), confirming exact restoration of the pre-migration schema, policies, and bucket configuration.

*Rollback guarantees:*
- Zero user accounts, passwords, MFA factors, playlists, songs, crate tracks, or `pfp`/`display_name`/`description`/`banner_color` values are modified or deleted.
- Zero files in `chiroot-crate` or `chiroot-shared` are deleted. Any PNG/JPEG avatars uploaded before rollback remain valid `https://` URLs in `profiles.pfp` and continue rendering in the previous frontend.

---

## 9. Pre-Deployment & Post-Deployment Verification Queries and Checklist

### 9.1 Pre-Deployment Verification Query (Run Before Applying Migration)

Paste into the Supabase SQL Editor (read-only `SELECT`). **Proceed only if `ready_to_apply` is `true`:**

```sql
WITH checks AS (
  SELECT
    current_user = 'postgres' AS is_postgres_role,
    EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'profiles'
    ) AS profiles_exists,
    NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'banner_path'
    ) AS banner_path_absent,
    NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_own_banner'
    ) AS banner_constraint_absent,
    NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'storage' AND tablename = 'objects'
        AND policyname IN ('chiroot_profile_media_insert', 'chiroot_profile_media_immutable')
    ) AS target_policies_absent,
    EXISTS (
      SELECT 1 FROM storage.buckets
      WHERE id = 'chiroot-crate'
        AND public = true
        AND file_size_limit = 26214400
        AND allowed_mime_types = ARRAY['audio/mpeg', 'image/jpeg', 'image/png']::text[]
    ) AS crate_bucket_expected_baseline,
    (
      SELECT count(*) FROM storage.objects
      WHERE bucket_id = 'chiroot-crate'
        AND coalesce(metadata->>'size', metadata->>'contentLength') !~ '^[1-9][0-9]{0,8}$'
    ) = 0 AS all_crate_objects_have_valid_size
)
SELECT
  *,
  (
    is_postgres_role
    AND profiles_exists
    AND banner_path_absent
    AND banner_constraint_absent
    AND target_policies_absent
    AND crate_bucket_expected_baseline
    AND all_crate_objects_have_valid_size
  ) AS ready_to_apply
FROM checks;
```

### 9.2 Post-Deployment Verification Queries (Run Immediately After Applying Migration)

**Query A — Single-Shot All-In-One Assertion (`all_checks_passed` must be `true`):**
```sql
WITH post_checks AS (
  SELECT
    EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'profiles'
        AND column_name = 'banner_path'
        AND data_type = 'text'
        AND is_nullable = 'YES'
    ) AS banner_column_ok,
    EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = 'public.profiles'::regclass
        AND conname = 'profiles_own_banner'
        AND contype = 'c'
    ) AS banner_constraint_ok,
    (
      SELECT count(*) FROM public.profiles WHERE banner_path IS NOT NULL
    ) = 0 AS existing_profiles_untouched,
    (
      SELECT count(*) FROM pg_policies
      WHERE schemaname = 'storage'
        AND tablename = 'objects'
        AND policyname IN ('chiroot_profile_media_insert', 'chiroot_profile_media_immutable')
        AND permissive = 'RESTRICTIVE'
    ) = 2 AS restrictive_policies_ok,
    (
      SELECT count(*) FROM pg_policies
      WHERE schemaname = 'storage'
        AND tablename = 'objects'
        AND permissive = 'PERMISSIVE'
    ) = 27 AS existing_permissive_policies_intact,
    EXISTS (
      SELECT 1 FROM storage.buckets
      WHERE id = 'chiroot-crate'
        AND public = true
        AND file_size_limit = 26214400
        AND allowed_mime_types = ARRAY['audio/mpeg', 'image/jpeg', 'image/png', 'image/gif']::text[]
    ) AS crate_mime_types_ok,
    EXISTS (
      SELECT 1 FROM storage.buckets
      WHERE id = 'chiroot-shared'
        AND allowed_mime_types = ARRAY['audio/mpeg', 'image/jpeg', 'image/png']::text[]
    ) AS shared_bucket_unchanged
)
SELECT
  *,
  (
    banner_column_ok
    AND banner_constraint_ok
    AND existing_profiles_untouched
    AND restrictive_policies_ok
    AND existing_permissive_policies_intact
    AND crate_mime_types_ok
    AND shared_bucket_unchanged
  ) AS all_checks_passed
FROM post_checks;
```

**Query B — Detailed Policy & Constraint Definition Inspection (Read-Only):**
```sql
SELECT
  'constraint' AS kind,
  conname AS name,
  pg_get_constraintdef(oid, true) AS definition
FROM pg_constraint
WHERE conrelid = 'public.profiles'::regclass
  AND conname = 'profiles_own_banner'
UNION ALL
SELECT
  'policy (' || permissive || ' ' || cmd || ')' AS kind,
  policyname AS name,
  coalesce('USING: ' || qual || ' ', '') || coalesce('WITH CHECK: ' || with_check, '') AS definition
FROM pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
  AND policyname IN ('chiroot_profile_media_insert', 'chiroot_profile_media_immutable')
ORDER BY kind, name;
```

**Query C — Optional Periodic Orphaned Profile Media Audit (Read-Only):**
```sql
SELECT
  o.name,
  o.created_at,
  coalesce(o.metadata->>'size', o.metadata->>'contentLength')::bigint AS bytes,
  o.metadata->>'cacheControl' AS cache_control
FROM storage.objects o
LEFT JOIN public.profiles p
  ON p.id::text = split_part(o.name, '/', 1)
 AND (
   p.banner_path = o.name
   OR p.pfp LIKE '%/storage/v1/object/public/chiroot-crate/' || o.name
 )
LEFT JOIN public.playlists pl
  ON pl.creator_image LIKE '%/storage/v1/object/public/chiroot-crate/' || o.name
WHERE o.bucket_id = 'chiroot-crate'
  AND split_part(o.name, '/', 2) = 'profile'
  AND p.id IS NULL
  AND pl.id IS NULL
ORDER BY o.created_at DESC;
```

### 9.3 Post-Deployment Functional & Security Verification Checklist

*(All 12 items passed locally in automated Node `312/312`, Python `3/3`, headless Chromium Playwright, and PostgreSQL 17.6 SQL tests; run the right-hand smoke actions after deployment.)*

| # | Test Case | Local Verification | Production Smoke Action & Expected Result |
|---|---|---|---|
| 1 | **Profile picture upload (JPEG/WebP & transparent PNG)** | **[PASS]** (`media.cjs`, `onboard.cjs`, `worker.cjs`) | Select < 5 MB JPEG/WebP and transparent PNG in **Settings → Akun → Edit Profil**. Confirm instant preview before saving, output ≤ 500 KiB, **Simpan Profil** writes `<uid>/profile/avatar-<32hex>.jpg|png`, and avatar updates across Settings, sidebar, topbar, and Discover. |
| 2 | **PNG banner upload (with transparency)** | **[PASS]** (`worker.cjs`, `media.cjs`) | Select < 15 MB transparent PNG banner. Confirm worker strips metadata, preserves alpha over `banner_color`, outputs ≤ 1 MiB, and saves relative key to `profiles.banner_path`. |
| 3 | **Animated GIF banner upload** | **[PASS]** (`worker.cjs`, `media.cjs`, Pillow frame/delay check) | Select < 15 MB animated GIF. Confirm preview and saved banner stay animated (frames, delays, loop preserved), output ≤ 1.5 MiB, stored as `<uid>/profile/banner-<32hex>.gif`. |
| 4 | **Banner & avatar replacement** | **[PASS]** (`media.cjs`, `polish.test.js`) | Replace existing banner/avatar and save. Confirm a fresh 32-hex key is uploaded, `profiles` `PATCH` commits first, and old `<uid>/profile/*` object is deleted afterward. |
| 5 | **Banner & avatar deletion** | **[PASS]** (`media.cjs`, `polish.test.js`) | Remove banner and avatar via trash buttons, confirm preview reverts to `settings-panorama.webp` / initials, click **Simpan Profil**, and confirm `banner_path IS NULL`, `pfp = ''`, and old unreferenced Storage objects are deleted. |
| 6 | **Profile persistence after refresh** | **[PASS]** (`media.cjs`, `preferences.cjs`) | Hard-reload `Main.html#/settings` and navigate across views. Confirm display name, bio, color, avatar, and animated banner persist without error. |
| 7 | **Storage ownership & immutability enforcement** | **[PASS]** (`tests/sql/profile_media.sql`, `polish.test.js`) | Confirm `POST` to `<other_uid>/profile/banner-<32hex>.png` and `PUT` (`x-upsert: true`) to an existing `<own_uid>/profile/avatar-<32hex>.jpg` both fail with RLS rejection (`403` / `400`). |
| 8 | **Oversized / mismatched / non-profile GIF rejection** | **[PASS]** (`tests/sql/profile_media.sql`, `polish.test.js`) | Confirm direct `POST` with > 512,000 B avatar, > 1,048,576 B PNG banner, > 1,572,864 B GIF banner, `image/gif` at `<uid>/test.gif`, or `.png` key with `image/gif` MIME are all rejected by Storage RLS. |
| 9 | **Existing audio & playlist cover non-regression** | **[PASS]** (`tests/sql/profile_media.sql`, `crate.cjs`) | Upload/play a crate MP3 + cover in `Main.html`, play a public Discover track (`chiroot-shared`), and update a playlist cover. Confirm zero regressions. |
| 10 | **Admin Studio (`#/studio`) non-regression** | **[PASS]** (`tests/admin-authorization.test.js`) | Sign in as admin, open **Settings → Tentang → Buka Admin Studio** (`#/studio`), verify AAL2 gate and catalog listing/playback from `chiroot-shared`. |
| 11 | **Cache-Control & zero duplicate fetches** | **[PASS]** (`media.cjs`, `part1-correctness.test.js`) | Inspect DevTools Network tab: confirm avatar/banner GET carries `cache-control: public, max-age=31536000, immutable` and `.wasm` carries `content-type: application/wasm`; switch Settings tabs repeatedly and confirm `0` network re-fetches. |
| 12 | **Failed upload recovery** | **[PASS]** (`media.cjs`, `polish.test.js`) | Simulate offline / block `PATCH /rest/v1/profiles` during save. Confirm error toast/banner appears, live profile remains unchanged on reload, and uncommitted Storage upload is cleaned up. |

---

## 10. Outstanding Risks, Blockers & Final Sign-Off Summary

- **Blockers (`BLOCKER`):** **0 (None).**
- **Final Dispositions of Warnings `W-1` through `W-4`:**
  1. **`W-1` (Admin `patch-notes/*.gif` uploads) — RESOLVED / SAFE DEFAULT:** Deploying `20261212160000_profile_media.sql` as-is preserves all 4 existing GIF patch notes and admin JPEG/PNG uploads while preventing legacy non-MFA `patch-notes` policies from uploading 25 MiB GIFs. A complete AAL2-hardened SQL proposal is documented in **§4.3** if you wish to enable admin GIF patch-note uploads in a separate future migration.
  2. **`W-2` (Dashboard SQL Editor execution privileges) — VERIFIED READY:** Live `supautils.policy_grants` confirms role `postgres` holds policy DDL rights on `storage.objects` and `UPDATE` rights on `storage.buckets`. Exact Dashboard SQL Editor steps are documented in **§7.2**.
  3. **`W-3` (Independent application without `supabase db push`) — CONFIRMED SAFE:** Every dependency of `20261212160000_profile_media.sql` is live today, with zero coupling to unapplied historical files (`§2.5`). Execute standalone via **§7.2**.
  4. **`W-4` (Remaining non-profile Egress optimizations) — SEPARATED:** Profile media uploads are compressed and `immutable`-cached out of the gate; remaining crate/catalog/playlist caching opportunities are cleanly separated into **§6.3** (`EG-0` through `EG-5`).

**Status:** **`READY WITH WARNINGS` — Awaiting your explicit approval before executing any production database or deployment actions.**
