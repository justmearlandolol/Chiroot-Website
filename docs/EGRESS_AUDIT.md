# Chiroot — Cached Egress Forensic Audit (Milestones A–F)

**Status: READ-ONLY AUDIT. No application code, schema, RLS, bucket policy, or Edge Function was modified.**
Prepared for review before any implementation (Milestone G gate).

- **Audit date:** 2026-12-07
- **Repository:** `justmearlandolol/Chiroot-Website` @ `ec2b971` (branch `arena/f32244b0-chiroot-website`)
- **Reported dashboard figure:** Cached Egress **8.71 GB** vs 5 GB free quota, cycle **Nov 12 – Dec 12, 2026**, scope **All Projects**
- **Live inventory queried through the Supabase connector** (read-only `SELECT`): project `astuagdezahmuuwjoghf`, org `justmearlandolol's Org`

---

> **⚠ REVISION NOTICE (2026-12-07, second pass).** A verification pass requested by the user found that **part of my original Batch 1 reasoning was wrong**, and it is corrected in **§9**. In short: because the exceeded meter is *Cached* Egress — bytes **successfully served from CDN cache** — improving the cache hit rate **increases** the cached meter rather than reducing it. What actually reduces it is preventing bytes from leaving Supabase at all (browser-side caching) and reducing bytes per play. Sections §0, §5.2, §6 (P0-1/P0-2/P0-3) and §4 below are annotated inline where this matters. **Read §9 before reading the Batch 1 plan.**

## 0. Verdict in one paragraph

The reported 8.71 GB cannot be reconciled with Chiroot's own data volume under normal caching behaviour, which means the number is either (a) dominated by traffic that is **not** being absorbed by any cache — which the evidence strongly supports — or (b) partly attributable to another project/service. The decisive measured fact is that **all 183 objects in Chiroot Storage were uploaded with `cacheControl: no-cache`** (100% of audio and images), and the application **deliberately cache-busts every media URL with a new `?v=<timestamp>` query string on every page load**. Together these guarantee that Supabase's CDN cannot serve Chiroot media from cache — every playback and every artwork view is (in effect) an origin fetch. Chiroot's deployed audio corpus is only **412 MB total**, and its own telemetry records **2,250 plays / 59.9 listening hours** for the whole of Nov–Dec. That volume cannot honestly produce 8.71 GB **unless the same 4.6 MB files are being re-downloaded many times per play/session** — exactly what `no-cache` + `?v=` cache-busting + a hard `reload`-style audio retry path will do. Section 5 lays out the arithmetic. Section 3 lists the confirmed code-level causes.

**Attribution caveat (Milestone A):** the org has **two** projects — `Chiroot` (`astuagdezahmuuwjoghf`) and **`nexair`** (`nodddzqdaaenagiqnrtu`, created 2026-11-04). `nexair` currently holds **0 storage buckets, 0 objects, 4 public tables** — it has no storage traffic today, but its *API/Edge* traffic still counts toward the same org-level "All Projects" figure. **You must switch the dashboard to the per-project view (Chiroot only) before treating 8.71 GB as a Chiroot number.**

> **Correction (second pass, §9.1).** "Cached Egress cannot be produced unless the CDN is *serving* — i.e. answering with cache hits" is correct, and it inverts the strategy in §6. A `no-cache` object that is still answered by the edge counts as cached egress. So the `no-cache` inventory is evidence that the edge *is* in the path — not evidence that caching is failing to reduce the meter.

---

## 1. Milestone A — Project attribution (MEASURED)

### 1.1 Projects in the organization

| Project | Ref | Region | Status | Created | Storage objects | Storage bytes |
|---|---|---|---|---|---|---|
| **Chiroot** | `astuagdezahmuuwjoghf` | ap-northeast-2 | ACTIVE_HEALTHY | 2026-07-10 | 183 | 418.5 MB |
| **nexair** | `nodddzqdaaenagiqnrtu` | ap-northeast-2 | ACTIVE_HEALTHY | 2026-11-04 | **0** | 0 |

`nexair` has no buckets and no objects, so it is **not** a storage egress contributor. It may still contribute API/function bytes. **It is in the same org, so it is inside the "All Projects" scope of your screenshot.** It is *not* referenced anywhere in this repository (`grep` for its ref / hostname returns nothing), so it belongs to a different app.

### 1.2 What the repository actually uses from Supabase

Project ref, config, and buckets (all hard-coded client-side in `Main.html`, `js/app.js`, `js/join.js`, `js/welcome.js`, `panel-gramo-7xk4q.html`):

| Item | Value | Notes |
|---|---|---|
| Project URL | `https://astuagdezahmuuwjoghf.supabase.co` | `Main.html:3625`, CSP `connect-src`/`media-src`/`img-src` in `Main.html:6` |
| Storage buckets | `chiroot-crate` (public), `chiroot-shared` (public), `chiroot-library` (private, **unused — 0 objects**) | `docs/sql/chiroot_song_sharing.sql:102-103` |
| Edge Functions (repo) | `qr-login` only (`supabase/functions/qr-login/index.ts`) | |
| Edge Functions (repo **references**) | `youtube-fetch` (`Main.html:5149`), `get-lyrics` (`Main.html:6673`) | sources **not in repo** — live in dashboard |
| Edge Functions (**deployed but referenced by no commit**) | `audio-proxy`, `spotify-track`, `Youtube-Metadata` | see §4 |
| Realtime channels | `chiroot-player-<uid>` (`Main.html:7237,7596`), `qr-login-<session>` (`js/welcome.js:447`, `js/qr.js`) | |

### 1.3 Storage inventory (MEASURED)

| Bucket | Kind | Objects | Total | Avg | Max | First upload | Last upload |
|---|---|---|---|---|---|---|---|
| `chiroot-crate` | audio/mpeg | 45 | 214.65 MB | 4.77 MB | 10.04 MB | 2026-08-28 | 2026-12-05 |
| `chiroot-crate` | image/* | 54 | 3.88 MB | 73.5 KB | 0.37 MB | 2026-08-29 | 2026-12-05 |
| `chiroot-shared` | audio/mpeg | 42 | 197.55 MB | 4.70 MB | 10.04 MB | 2026-11-26 | 2026-12-05 |
| `chiroot-shared` | image/* | 42 | 2.39 MB | 58.2 KB | 0.23 MB | 2026-11-26 | 2026-12-05 |
| **Total** | | **183** | **418.5 MB** | | | | |

Audio: **87 objects, 412.19 MB total, 4.74 MB mean, 4.62 MB median.**
Images: **96 objects, 6.42 MB total, 67 KB mean, 383 KB max.**

> **Every single object carries `cacheControl: no-cache`** — measured from `storage.objects.metadata`:
> `no-cache` × 183 / 183 (image/jpeg 91, audio/mpeg 87, image/gif 4, image/png 1). This is the single most important measurement in this audit.

### 1.4 Data-side scale (MEASURED, for sizing JSON egress)

| Table | Rows | Row size |
|---|---|---|
| `songs` | 44 | all rows = 15 KB total |
| `crate_tracks` | 45 | all rows = 14 KB total |
| `profiles` | 6 | all rows = 55 KB (**4 of 6 hold base64 data-URL avatars, 9–21 KB each**) |
| `playlists` | 1 | 9.1 KB row (**contains an 8.9 KB base64 avatar in `creator_image`**) |
| `playlist_items` | 12 | — |
| `song_likes` | 10 | — |
| `play_events` | 526 | — |
| `chiroot_patch_notes` | 5 | 2.1 KB for all 5 rows |
| `recap_track_stats` | 107 | — |
| `recap_usage_daily` | 30 | — |

### 1.5 App telemetry — the ground truth for play volume (MEASURED)

From `recap_track_stats` (written by `js/report.js` → `recap_ingest`):

| Month | Listening | Hours | Plays | Distinct users |
|---|---|---|---|---|
| 2026-11 | 124,000 s | 34.44 h | 1,279 | 4 |
| 2026-12 (1–7) | 91,734 s | 25.48 h | 971 | 2 |
| **Total** | **215,734 s** | **59.9 h** | **2,250** | 4 |

**This is the upper bound on legitimate audio demand.** 59.9 listening hours at a 4.62 MB median file ≈ 0.4 GB of *unique* audio if nothing is ever re-fetched.

### 1.6 What cannot be obtained from the repository

These need the dashboard (I could not read them; the connector exposes no usage/analytics endpoint):

1. **Per-project Cached Egress split** — Chiroot vs `nexair` (and any non-project usage counted in the org figure).
2. **Storage egress broken down by bucket / by cache-hit vs origin.**
3. **Edge Function invocation counts + egress**, per slug (`audio-proxy`, `spotify-track`, `Youtube-Metadata`, `youtube-fetch`, `get-lyrics`, `qr-login`).
4. **Auth request counts**, and whether refresh-token rotation is enabled (drives refresh frequency).
5. Request-log samples (path, status, bytes, `cf-cache-status`) for any 24 h window — this alone would settle origin-vs-cache definitively.

> **Action required from you:** open Supabase → *Reports → Usage* with the **project selector set to `Chiroot`** (not "All projects"), and screenshot (a) Cached Egress, (b) Egress by service, (c) Top storage objects by egress if offered. That single screenshot either confirms or removes half the uncertainty in this report.

---

## 2. Milestone B — API egress investigation

### 2.1 Request inventory (per source file, with line numbers)

| File:line | Request | Frequency | Payload |
|---|---|---|---|
| `Main.html:1225-1242` | `GET chiroot_patch_notes?select=*&is_published=eq.true&order=created_at.desc&limit=50` | once per boot (guarded: 30 s dedupe + in-flight guard, but **scheduled twice** — DOMContentLoaded +1500 ms and `waitReady` +800 ms) | 2.1 KB measured (all 5 rows) |
| `Main.html:1630` | `GET profiles?select=*&id=eq.<uid>&limit=1` | every boot | **9–21 KB for the 4 legacy data-URL accounts** |
| `Main.html:2009` | `GET crate_tracks?select=*&user_id=eq.<uid>&order=position.asc` | every boot (`caFetchCrate`) | 14 KB when the user owns all 45 rows; ~300 B/row otherwise |
| `Main.html:1322` | `GET chiroot_admins?select=role&email=eq.<email>` | every boot when a session exists (`caLoadAdminRole`) | tiny |
| `Main.html:2855` | `GET playlists?select=id&creator_image=eq.<url>&limit=1` | on profile-picture change | tiny |
| `js/app.js:233` | `GET user_settings?select=theme,display_mode&user_id=eq.<uid>` | every boot | tiny |
| `js/app.js:219` | `GET user_settings?select=user_id&user_id=eq.<uid>` then `POST user_settings` | each settings change (but `caFireHook('onProfileUpdated')` re-enters this path — see §2.3) | tiny |
| `js/app.js:1281` | `GET song_likes?select=song_id&user_id=eq.<uid>` | every boot; re-fired on `onProfileUpdated` | ~40 B/like |
| `js/app.js:1318` | `GET song_likes?select=added_at,songs(<13 cols>)&...` | Liked route | |
| `js/app.js:1652` | `GET playlists?select=<PL_SELECT + nested playlist_items + songs>&owner_id=eq.<uid>` | Playlists route; **refetched on every `onProfileUpdated`** | **whole playlist subtree** |
| `js/app.js:1665` | `GET playlists?...&visibility=eq.public` (**no `limit`, no pagination**) | Discover→Playlists tab | grows unbounded with the catalogue |
| `js/app.js:1680` | `GET playlists?select=<PL_SELECT>&id=eq.<id>` | Playlist detail route | 10 KB for the current single playlist |
| `js/app.js:1702,1710` | `POST rpc/playlist_detail_info`, `POST rpc/playlist_contributors` | right after the above (2 extra round-trips) | small |
| `js/app.js:379-390` | `GET songs?select=<13 cols>&visibility=eq.public&order=…&limit=24[&offset]` | Discover | **~1.1 KB/page** measured (24 × ~47 B/row) |
| `js/report.js:236` | `POST play_events` | **every single play** | tiny but never batched |
| `js/report.js:315,343` | `POST rpc/recap_ingest` | every 25 s while a session is open + on hide/pagehide/beforeunload | small |
| `js/report.js:356,396` | `POST rpc/recap_summary`, `rpc/recap_mark_shown` | 5/10-minute timers + on open | small |

**No endpoint in the codebase uses `select=*` for `songs`** — good. The two `select=*` on `crate_tracks` (16 columns, 14 KB total) and `profiles`/`chiroot_patch_notes` are the only star-selects, and they are small.

### 2.2 Findings

**B-1 (P2) — `select=*` on `crate_tracks` ships unused columns.**
`Main.html:2009` fetches all 16 columns including `album`, `genre`, `source_type`, `youtube_id`, `audio_url`, `updated_at`, none of which the player renders. Fixed cost today (~3 KB of the 14 KB), grows with collection size. Cheap fix, low risk.

**B-2 (P2) — Public playlist listing is unpaginated.**
`js/app.js:1665` has no `limit`/`offset`, and embeds `playlist_items(... songs(<13 cols>))` for **every** public playlist. The moment the catalogue grows past a handful of playlists this becomes the largest JSON response in the app — and it re-runs on every tab switch and every public-search keystroke (debounced). Today: 10 KB. Structural risk: unbounded.

**B-3 (P1) — `onProfileUpdated` silently re-runs collection fetches.**
`js/app.js:1338` registers `wrapHook('onProfileUpdated', renderProfileBox)` — fine — but `Main.html:3428` (profile picture update), `Main.html:2906/2918/2927` all fire `onProfileUpdated`, and `Main.html:3016-3020` fires `onProfileUpdated` **instead of** `onProfileReady` when music is playing, which then triggers `await loadPlaylist()` + `renderPlaylist()` + `renderTop10()` again. Combined with `js/app.js:216-230` (`saveSettingsRemote` → PATCH → hook) this yields **2–4 redundant `crate_tracks` / `playlists` fetches per profile/settings interaction**.

**B-4 (P1) — Boot sequence duplicates work.**
`caBoot` → `caBootProfileStep` fires `onProfileReady` (`Main.html:3100`) → `ChirootHooks.onProfileReady` (`Main.html:3746`) does `loadPlaylist()` (`crate_tracks?select=*`) → then `ChirootAuth.resolveCrateLoaded()` → `init()` (`Main.html:3904`) resumes and calls `renderPlaylist()`/`renderTop10()` again. Separately `caAdoptLiveSession` (`Main.html:2980`) can fire `onProfileReady` **or** `onProfileUpdated`+`loadPlaylist()` for the same login. Result: **`crate_tracks` is fetched 1–3× per cold boot**; `profiles` 1×; patch-notes 1–2×.

**B-5 (P3) — `play_events` is one POST per play.**
`js/report.js:236` fires an individual insert on every `play` event, *in addition to* the batched `recap_ingest` (every 25 s) that already records the same play. Request-count duplication, not byte duplication. 2,250 plays ⇒ 2,250 inserts + the recap rows.

**B-6 (P3) — No `Cache-Control` anywhere except one Edge Function.**
Nothing in `Main.html`/`js/app.js` sets `Prefer: …`/cache headers, and no build/`vercel.json` config exists in the repo (`vercel.json` absent) — so HTML/CSS/JS caching behaviour comes from Vercel defaults only.

**B-7 (info) — Realtime heartbeat chatter.**
`Main.html:7294` sends a Phoenix heartbeat every 25 s **plus** `pushState()` on a 1.5 s timer (`Main.html:7668` → `watch()`, `bindAudio()`, `pushState(false)`). `pushState` is de-duplicated by signature + 5 s floor, so byte volume is small, but the 1.5 s polling loop and the 900 ms `syncAll` loop (`Main.html:8339`) are wasted CPU/battery, and Realtime messages are egress too — just not the main driver.

### 2.3 Ruled out (measured or code-inspected)

- **No polling of tables.** The only `setInterval`s touching Supabase are `recap_ingest` (25 s) and `recap_summary`/`recap_mark_shown` (5/10 min). No `setInterval` issues a REST query.
- **Discover pagination is correct** (`limit=24`, explicit `offset`, ~1.1 KB/page).
- **No duplicate request on search keystroke** beyond the debounce (`js/app.js:700-707`).

---

## 3. Milestone C — Storage egress investigation (this is where the GB are)

### C-1 (P0) — 100% of stored objects are `cacheControl: no-cache` (MEASURED)

Every upload path uploads without a cache-control value, so Supabase Storage applies its default `no-cache`:

- `Main.html:1536` `caStorageUpload(...)` — used by audio upload (`Main.html:2034` `'audio/mpeg'`), cover upload (`Main.html:2035` `'image/jpeg'`), profile picture (`Main.html:2864`), playlist cover (`js/app.js:1805`).
- Copies during publish (`js/app.js:402-411` `storageCopy`) inherit the source object's metadata — i.e. `no-cache` propagates from `chiroot-crate` into `chiroot-shared`.

Measured distribution: **183/183 objects = `no-cache`**, including all 87 audio files (412 MB) and all 96 images.

**Effect:** Supabase's CDN and the browser are both told not to reuse the response. Every artwork view and (depending on client behaviour) every audio byte is re-fetched from origin. This alone can explain an order-of-magnitude gap between "0.4 GB of unique media" and "8.71 GB billed".

### C-2 (P0) — The app cache-busts every media URL on every page load

`Main.html:1520` `caBustUrl()` strips any existing `?v=` and appends `?v=<Date.now().toString(36)>`. It is applied to **media** URLs at:

- `Main.html:2012-2013` — **every crate track's audio `src` and cover `cover` on every `caFetchCrate()`** (i.e. every boot);
- `Main.html:2144-2145, 2154-2155` — after a track edit;
- `Main.html:4573-4574` — `setAudioSource()` re-busts at playback time.

```js
// Main.html:2012
if (t.src && t._audioPath) t.src = caBustUrl(t.src);
if (t.cover && t._coverPath) t.cover = caBustUrl(t.cover);
```

**Effect:** even if cache-control were perfect, the URL is different on every load, so the browser and CDN see a brand-new object each time. `no-cache` + `?v=<timestamp>` is a belt-and-braces "never cache" configuration. The intent (defeating stale media after an edit) is legitimate but is being applied to immutable audio files and to *read* paths, not just to the write-then-reread moment.

### C-3 (P1) — Player retry path forces a full re-download

`Main.html:4980-4995`: on `error`, it re-assigns `audio.src = src`, calls `audio.load()`, and retries **up to 3 times**, 800 ms apart, resuming from `currentTime`. Each retry is a fresh ranged request. If a stream errors on a flaky connection (common on mobile), that is up to 4× the file bytes for one listen. There is no backoff beyond 800 ms and no cap on total bytes re-fetched.

### C-4 (P1) — `audio.crossOrigin = 'anonymous'`

`Main.html:3649` sets `crossOrigin='anonymous'` on the media element. Consequences:

- Storage responses must carry CORS headers, otherwise playback fails — and preflight/`Origin` variance can defeat CDN cache-key sharing across origins.
- It exists to let the Web Audio API (`createMediaElementSource`) analyse the stream; if the visualiser can tolerate CORS-less audio, dropping it would simplify cross-origin caching. **Risk: medium — changes audio-engine behaviour, must be verified against reverb/visualiser.**

### C-5 (P2) — Audio is uploaded as-is (no transcoding, no bitrate ceiling)

`Main.html:2034` uploads the raw MP3 blob. Measured: **median 4.62 MB, mean 4.74 MB, max 10.04 MB**. For a 3–4 minute song that is 150–220 kbps — fine for "don't compromise quality", but it means **every** full-file transfer is ~4.6 MB. The `docs` tip ("file <5 MB lebih aman di HP") shows awareness but nothing enforces it. A "no quality compromise" option is to keep the existing file and only add cache semantics (§C-1/C-2); a stronger option is a second derivative at ~128 kbps for streaming while keeping the original for download.

### C-6 (P2) — Playlist cover upload stores the raw file

`js/app.js:1793-1805`: a new playlist cover is uploaded **unprocessed** (up to 20 MB accepted at `js/app.js:1799`). Covers render at ~160 px. Song covers *are* downscaled (`imageBlobToJpegBlob(cf, 900)` at `Main.html:5436`), so this is an inconsistency, not a design choice.

### C-7 (P3) — Storage listing operations: none found

No `storage.from(...).list()` calls exist in the repo (the 40-odd `.list(` hits are `.classList`). **No listing egress.** Good.

### C-8 (info) — Range requests & seeking

Streaming uses the plain public object URL with no custom fetch wrapper, so **HTTP Range behaviour is native browser ↔ Supabase Storage** and is currently working. Any optimization must preserve this: do **not** route audio through an Edge Function (§4) and do **not** add `Accept-Encoding`-rewriting middleware. The `audio-proxy` function (§4) does exactly this and is a liability.

### C-9 (P2) — Profile pictures: two storage layouts in the same table

`profiles` has 6 rows: **4 still hold base64 `data:` avatars** (8.9–20.9 KB each) and 2 hold storage URLs. The base64 rows are shipped on **every** `profiles` fetch (`Main.html:1630`, `select=*`) and are **copied into `playlists.creator_image`** by the sync trigger (`supabase/migrations/20261201010000_chiroot_collaborative_playlists.sql:111,138,147`), so an 8.9 KB avatar travels inside every playlist listing/detail payload too.

---

## 4. Milestone D — Edge Functions

Measured inventory (live project): **6 functions**. Only one exists in this repository.

| Slug | In repo? | Called from repo? | `verify_jwt` | Payload character | Egress assessment |
|---|---|---|---|---|---|
| `qr-login` | ✅ `supabase/functions/qr-login/index.ts` | indirectly via `js/welcome.js` | false | small JSON, `Cache-Control: no-store` | Low. Correct to be uncached. |
| `youtube-fetch` | ❌ | ✅ `Main.html:5149` | true | **returns `thumbnailBase64` — a base64 of the `maxres` thumbnail (100–200 KB typical ⇒ ~35 % inflation)** | **P1**: invoked on each "Ambil Data" click; in-memory cache is 10 min **per instance**, worthless across cold starts; base64 is transferred through the function *and* again into Storage on upload. |
| `get-lyrics` | ❌ | ✅ `Main.html:6673` | true | lyrics text | Low–medium. Client caches in `__lyricsCache` (LRU) but **every first open of lyrics for a track is a function invocation** with no server cache. |
| `audio-proxy` | ❌ | ❌ **not referenced by any commit** | true | **streams audio with `service_role` key, forwards `Range`, sets `Access-Control-Allow-Origin: *`** | **P0-adjacent liability.** Doubles every audio byte (client ⇄ function ⇄ storage) and — because it is `verify_jwt:true` with `*` CORS — it is a key-exposing streaming proxy. If anything ever calls it, it is the single most expensive endpoint in the project. **Recommended: confirm it is unused, then delete.** |
| `spotify-track` | ❌ | ❌ | false | unknown | Orphan from an earlier feature. Public + no JWT. Recommend review/deletion. |
| `Youtube-Metadata` | ❌ | ❌ | true | unknown | Orphan/superseded by `youtube-fetch`. Recommend review/deletion. |

**Confirmed repo references only:** `youtube-fetch`, `get-lyrics`, `qr-login`. The other three are deployed but unreachable from any commit in this repository (I grepped the full tree and `archive/`). They cannot be ruled out as egress sources if they are called from an older deployed bundle or an external client — **this is a dashboard question you must answer** (§1.6 item 3).

---

## 5. Milestone E — Network measurement: what is measured vs estimated

### 5.1 MEASURED (live project, this audit)

| Quantity | Value | Source |
|---|---|---|
| Org projects | 2 (`Chiroot`, `nexair`) | `list_projects` |
| `nexair` storage objects | 0 | `execute_query` |
| Chiroot storage objects / bytes | 183 / 418.5 MB | `storage.objects` |
| Audio objects / bytes / median / max | 87 / 412.19 MB / 4.62 MB / 10.04 MB | `storage.objects` |
| Image objects / bytes / mean | 96 / 6.42 MB / 67 KB | `storage.objects` |
| **Objects with `cacheControl: no-cache`** | **183 / 183 (100 %)** | `storage.objects.metadata` |
| `songs` total row bytes | 15 KB | `pg_column_size` |
| `crate_tracks` total row bytes | 14 KB | `pg_column_size` |
| `profiles` total row bytes | 55 KB (4 rows are base64 data URLs) | `pg_column_size` |
| `playlists` row bytes | 9.1 KB (8.9 KB is a base64 avatar) | `pg_column_size` |
| `chiroot_patch_notes` total | 2.1 KB | `pg_column_size` |
| Plays recorded (Nov + Dec) | 2,250 | `recap_track_stats` |
| Listening recorded | 59.9 h | `recap_track_stats` |
| Edge functions deployed | 6 | `list_edge_functions` |

### 5.2 ESTIMATED (arithmetic on the measured values — no historical logs available)

I could **not** read historical bandwidth: the connector exposes no usage/analytics/lognet endpoint, and this sandbox cannot reach `*.supabase.co` or the dashboard. **Every number below is a model, clearly labelled. None is a measurement.**

**Model A — if every play is a full origin transfer of the median file**

| Window | Plays | × 4.62 MB | GB |
|---|---|---|---|
| Dec 1–7 (7 d) | 971 | 4,486 MB | **4.38 GB** |
| Nov (30 d) | 1,279 | 5,909 MB | **5.77 GB** |
| Nov 12 – Dec 7 (billing-to-date) | ~1,700 (interp.) | ~7,850 MB | **~7.7 GB** |

That last row lands within ~12 % of the reported **8.71 GB** — but it assumes *every single play downloads the entire file from origin*, i.e. zero Range serving and zero browser caching. That is precisely what `no-cache` + `?v=<timestamp>` produce. **This is the hypothesis that fits the dashboard, and it requires no mystery traffic and no second project.** It should be treated as the leading explanation, and it should be falsified/confirmed with a 24 h request-log sample before any claim is made.

**Model B — daily budget view**

- 5 GB / 30 days = **171 MB/day** of allowance.
- At 4.62 MB/play, **37 full-file plays per day** exhausts the entire free egress quota.
- Observed: **~139 plays/day** in December (971 / 7). Even at 25 % origin overhead that is ~160 MB/day → ~4.8 GB/month *on the audio path alone*, before images, JSON and functions.

**Model C — cache-policy sensitivity (per 1,000 plays/month)**

| Configuration | Origin transfer | Saving vs today |
|---|---|---|
| `no-cache` + `?v=` busting, full file | 4.51 GB | — |
| `no-cache`, Range-served (~70 % of file) | 3.16 GB | 30 % |
| Immutable 1 y + Range + stable URLs | ~1.35 GB | **~70 %** |

**Model D — non-audio egress is small**

| Component | Estimated egress |
|---|---|
| API/JSON per boot (crate 14 KB + profile 9 KB + settings + patch notes) ≈ 23 KB | 1,000 boots → 22 MB; 20,000 boots → 449 MB |
| All 96 covers, one uncached library sweep | 6.3 MB (67 KB mean) |
| 100 uncached cover sweeps | ~0.6 GB |
| `youtube-fetch` per call (maxres base64) | 0.1–0.2 MB → 1,000 calls ≈ 0.15 GB |
| Edge functions total | unlikely to exceed 0.3 GB |

**Conclusion of M-E:** audio, not API/JSON and almost certainly not Edge Functions, is the driver — *because* audio is the only asset class where a single user action moves 4.6 MB. The API layer's problem is request *count* (§2), not bytes.

### 5.3 How to convert these estimates into measurements (needed before Milestone H claims)

1. Dashboard → project **Chiroot** → Usage → Cached Egress + Egress per service (one screenshot).
2. DevTools → Network, throttle "Fast 4G", play one track start-to-finish and record: request count, `Transfer Size` per request, `206` vs `200`, and `cf-cache-status` if visible. Do it twice — second play **should** be near-zero if caching works.
3. Same, but navigate Discover → Playlists → Liked → back, and record cover requests + total bytes.
4. `storage.objects` before/after a 10-play session is not possible (no per-object egress counter) — so rely on (1) and (2).

---

## 6. Milestone F — Prioritized optimization plan

Each item: root cause → file/function → evidence → fix → expected impact → regression risk.
**Nothing below has been implemented.**

### P0 — Critical (do first; these are the reason the CDN is not helping)

**P0-1 — Set an explicit `Cache-Control` on media uploads**
> **SUPERSEDED — see §10.8 (B1-1/B1-3) and §10.12 (Changes 1–2, 6).** This item as originally written contained three errors, corrected later in this document: (i) it proposed a **metadata backfill** of existing objects, which was withdrawn; (ii) it claimed long-lived `immutable` was safe for `uid/<trackId>.mp3` / `_cover.jpg` ("tracks are replaced, not mutated"), when crate-restore **does** overwrite those paths in place (`Main.html:6507/6512`); (iii) it claimed the change would "move the corpus into CDN cache" and yield ~70% savings, which the curl probes in §10.2 falsified — for the observed objects the CDN was already serving them. Retained here only as an audit trail of the original reasoning.

- **Root cause (confirmed):** uploads never pass a cache-control value → the stored default is `no-cache`. Correct, and still true.
- **File/function:** `Main.html:1536` `caStorageUpload(...)`; call sites `Main.html:2034-2035` (audio/cover), `Main.html:2864` (avatar), `js/app.js:1805` (playlist cover); `js/app.js:402-411` `storageCopy` for publish copies.
- **Evidence:** 183/183 objects are `no-cache` (measured).
- **Corrected fix:** see §10.12. `max-age=3600` on mutable paths; `immutable` only where the path is genuinely unique (avatars, `_<rev>` edit uploads, and playlist covers **only after** versioning). **No backfill.**
- **Corrected expected impact:** affects **new objects only**; it gives the **browser** a reuse window. It does not put anything "into CDN cache" — §10.2(a) shows it was already there.
- **Corrected risk:** **MEDIUM**, not LOW–MEDIUM. The realistic failure is **stale audio after crate-restore**, not "a stale cover after an edit" — see §10.9/R1 and Change 6.

**P0-2 — Stop cache-busting media URLs on read**
- **Root cause:** `caBustUrl()` appends `?v=<Date.now()>` to every audio/cover URL on every `caFetchCrate()` and on `setAudioSource()`.
- **File/function:** `Main.html:1520` (`caBustUrl`), applied at `Main.html:2012-2013`, `2144-2155`, `4573-4574`.
- **Evidence:** code read; combined with P0-1 this is the second half of "never cache".
- **Proposed fix:** drop the bust from `caFetchCrate()` and `setAudioSource()` entirely; keep it **only** in the post-edit path (`caCrateUpdate`, `Main.html:2144-2155`) where a same-URL file genuinely changed — and then use a deterministic version (`?v=<updated_at>`) rather than `Date.now()`, so repeat views of the *same* version still hit cache.
- **Expected impact:** required for P0-1 to have any effect. Without it, P0-1 is cosmetic.
- **Regression risk:** **LOW.** The known hazard (edited audio still playing the old cached file) is covered by the deterministic `updated_at` bust on edit only.

**P0-3 — Decide the fate of the `audio-proxy` Edge Function**
- **Root cause:** a `service_role`-authenticated, `Access-Control-Allow-Origin: *`, Range-forwarding audio proxy exists in production but is referenced by no commit.
- **File:** deployed function `audio-proxy` (source recovered from the dashboard; not in repo).
- **Evidence:** `list_edge_functions`; full-tree grep finds no caller.
- **Proposed fix:** confirm it is dead (dashboard invocation graph / 7-day log check). If dead → **delete it**. If used → replace the client's usage with direct public-URL streaming.
- **Expected impact:** eliminates a potential 2× multiplier on every audio byte, and removes a key-exposure/CORS hole. Zero impact if truly unused.
- **Regression risk:** **NONE if unused.** If used, MEDIUM — must verify playback first.

### P1 — Repeated downloads and requests

**P1-1 — Collapse the boot/`onProfileReady` fan-out**
- **Root cause:** `crate_tracks` is fetched 1–3× per cold boot (`caBootProfileStep` → `onProfileReady` → `loadPlaylist`; `caAdoptLiveSession` also calls `loadPlaylist`; `init()` re-renders).
- **Files:** `Main.html:2980-3020`, `Main.html:3066-3104`, `Main.html:3746-3765`, `Main.html:3904-3935`, `js/app.js:1232-1241`.
- **Evidence:** call-graph read of the hooks.
- **Fix:** single-flight guard around `caFetchCrate()` (in-flight promise reuse, dedupe within N seconds), and make `onProfileUpdated` **never** trigger collection fetches.
- **Impact:** removes 1–2 × 14 KB + 1 × 9 KB per boot; reduces request count ~30 % on the API path. Bytes are modest, but it also removes a class of race bugs.
- **Risk:** **LOW–MEDIUM** (crate must still refresh after a real change — keep an explicit `invalidate()` on add/edit/delete).

**P1-2 — Player retry path: cap retries and total bytes**
- **Root cause:** up to 3 full retries per error, each re-fetching the stream.
- **File:** `Main.html:4980-4995`.
- **Fix:** exponential backoff (800 ms → 3 s → 8 s), max 2 retries, and abort the retry chain if the previous attempt already transferred > X bytes. Prefer `audio.currentSrc` resume over `audio.load()` where possible.
- **Impact:** caps worst-case per-listen egress at ~2× instead of 4×.
- **Risk:** **LOW.** Improves perceived reliability on flaky mobile networks too.

**P1-3 — Stop shipping media through `youtube-fetch`**
- **Root cause:** function downloads the `maxres` thumbnail and returns it base64 (+35 % size); client then re-encodes it and uploads it to Storage — 3 transfers of one image per added track.
- **File:** `Main.html:5149-5210` (client), `youtube-fetch` (deployed).
- **Fix:** return only the thumbnail **URL** (`thumbs.medium.url`, ~30 KB) and let the client fetch it directly from `i.ytimg.com` (already allowed by CSP `img-src`), then downscale locally as it does today.
- **Impact:** ~0.15 MB → ~0.03 MB per added track; removes the base64 inflation entirely.
- **Risk:** **LOW.** CSP already permits `https://i.ytimg.com`.

**P1-4 — Batch `play_events` or drop it**
- **Root cause:** one insert per play, duplicating data already sent by `recap_ingest`.
- **File:** `js/report.js:232-243`.
- **Fix:** fold into the existing 25 s `recap_ingest` flush, or remove (the recap tables already carry play counts — `recap_track_stats.play_count`).
- **Impact:** −2,250 requests/month, negligible bytes.
- **Risk:** **LOW.** Confirm nothing reads `play_events` except `panel-gramo-7xk4q.html:1207` (legendary admin view).

### P2 — Large response payloads

**P2-1 — Paginate public playlists**
- **Root cause:** `js/app.js:1665` has no `limit` and embeds all items + songs.
- **Fix:** `&limit=24&offset=N` + reuse the Discover "load more" pattern; drop `playlist_items` from the *listing* payload (fetch items only in the detail view).
- **Impact:** today ~10 KB; prevents an unbounded growth path. **Risk:** LOW.

**P2-2 — Replace `select=*` with explicit columns**
- **Root cause:** `Main.html:2009` (`crate_tracks`), `Main.html:1630` (`profiles`), `Main.html:1236` (`chiroot_patch_notes`).
- **Fix:** enumerate the columns the player actually uses (`caMapCrateRow` at `Main.html:1692` shows exactly which).
- **Impact:** ~3 KB/boot today; scales with collection size. **Risk:** LOW.

**P2-3 — Move base64 avatars to Storage**
- **Root cause:** 4 `profiles` rows and 1 `playlists.creator_image` still carry 8.9–20.9 KB data URLs; these ride along on every profile/playlist fetch.
- **Files:** `Main.html:1630,2855`; `js/app.js:1553` (`PL_SELECT`); trigger `20261201010000_chiroot_collaborative_playlists.sql:111-153`.
- **Fix:** one-off migration to upload each data URL to `chiroot-crate/<uid>/profile/` and rewrite the row (the app already has `caUploadProfilePictureFromDataUrl`); then stop selecting `pfp` in list queries.
- **Impact:** profiles payload 55 KB → ~2 KB; playlist payload −9 KB.
- **Risk:** MEDIUM — touches user data. Must be idempotent and reversible; **explicitly out of scope without your approval** (and it is a data migration, which your Milestone G rules forbid).

**P2-4 — Downscale playlist covers**
- **Root cause:** `js/app.js:1793-1805` uploads the raw file (up to 20 MB) where a 160 px render is needed.
- **Fix:** reuse `imageBlobToJpegBlob(file, 600)` from `Main.html:5503`.
- **Impact:** a 2 MB cover becomes ~60 KB. **Risk:** LOW.

### P3 — Browser and CDN caching improvements

**P3-1 — Add an explicit browser-side media cache policy.**
Today nothing controls it. With P0-1/P0-2 in place, add `<audio preload="metadata">` (already set, `Main.html:946` — good) and keep covers `loading="lazy"` (already used in lists at `js/app.js:486,858,880`; **missing** on the playlist detail `<img>` at `js/app.js:1732` and liked rows at `1342`).
**Impact:** smaller; complements P0. **Risk:** NONE.

**P3-2 — Service-worker asset caching for app shell (currently a no-op).**
`index.html:3954-3965` registers `sw.js`, but **`sw.js` does not exist in the repo** → the registration always fails. Either ship a minimal SW (cache `css/*`, `js/*`, `favicon`, demo audio under `audio/`) or remove the dead registration.
**Impact:** app shell is served by Vercel anyway; the real win is PWA offline reliability. **Risk:** MEDIUM (a bad SW is hard to evict — needs a kill-switch version).

**P3-3 — Realtime/polling cadence.**
`Main.html:7668` (1.5 s `watch()` loop), `Main.html:8339` (900 ms `syncAll`), `Main.html:7294` (25 s heartbeat), `js/report.js:1491` (25 s `recap_ingest` even when paused). Throttle `recap_ingest` to "only when dirty", and replace the 1.5 s `watch()` loop with a `MutationObserver` + event triggers (the code already has observers wired at `Main.html:7655-7663`).
**Impact:** small bytes, real battery/CPU win; removes needless function invocations. **Risk:** LOW.

**P3-4 — Document and pin `Cache-Control` for static hosting.**
No `vercel.json` exists. Add explicit `Cache-Control: public, max-age=31536000, immutable` for `css/`, `js/`, `assets/`, `audio/` with hashed filenames, and `no-cache` for `*.html`.
**Impact:** removes Vercel-side revalidation of ~1.2 MB of local JS/CSS per cold visit. **Risk:** LOW.

### P4 — Long-term architecture

**P4-1 — Stream a lower-bitrate derivative, keep the original for "download".**
Two renditions per track (e.g. 128 kbps AAC + original MP3). Non-destructive, preserves perceived quality for casual listening, cuts audio bytes ~60–70 % for the streaming path. Requires a transcode step (Edge Function or build-time) and an `audio_stream_path` column. **Risk:** MEDIUM (schema + pipeline).

**P4-2 — Consider a media CDN in front of Storage.**
If the catalogue grows, an image/audio CDN with real cache-key control (Cloudflare R2/Bunny) removes Supabase Storage from the hot path entirely. Biggest structural lever; **out of scope for this repo** but worth costing.

**P4-3 — Private buckets + short-lived signed URLs.**
`README.md` already flags that `chiroot-crate`/`chiroot-shared` are public-read. Signed URLs would help confidentiality but **hurt** egress (unique URL per request defeats caching) and are therefore **not recommended** for the bandwidth problem. Keep public + immutable caching; solve confidentiality separately if needed.

**P4-4 — Clean up stale functions & tables.**
`audio-proxy`, `spotify-track`, `Youtube-Metadata` and tables `Chiroot`, `melissa_admins`, `votes`, `mix_playlists`, `mix_playlist_tracks`, `user_playlists`, `player_states`, `coin_transactions`, `wallets`, `products`, `purchases`, `purchase_items`, `friend_requests`, `reward_claim_attempts` appear to belong to an earlier product. They generate no egress today but are attack surface and confusion. **Requires your explicit approval.**

---

## 7. Milestone G — Approval gate (STOP)

**No code, schema, RLS, bucket, or function change has been made.** This document is the only artefact.

To proceed, please approve by number. My recommended minimal first batch (highest impact per unit of risk):

| Batch | Items | Why |
|---|---|---|
| **Batch 1 (recommended)** | **P0-2 → P0-1 → P0-3** | Removes the two mechanisms that defeat caching, and removes the proxy liability. No UI change, no schema change, no data migration. |
| Batch 2 | P1-2, P1-3, P1-4, P3-1 | Tightens retries and removes wasteful requests. |
| Batch 3 | P1-1, P2-1, P2-2, P2-4, P3-3, P3-4 | Request-count and payload discipline. |
| **Needs separate explicit consent (data change)** | P2-3 (avatar migration), P4-4 (dead table/function removal), P3-2 (service worker) | These touch stored user data or introduce a hard-to-reverse client. |

**Before Batch 1 can be claimed as a saving, I need two things from you:**
1. The **per-project** (Chiroot only) Cached Egress screenshot — to confirm attribution vs `nexair`.
2. A **24 h request-log sample** or two DevTools Network traces (first play vs repeat play, and one Discover→Playlists→Liked sweep) — so Milestone H can compare measured request counts/bytes before and after instead of estimates.

Until those exist, the honest statement is: *the code guarantees media is never cached; the measured corpus and play counts make an unmetered origin fetch of every play the leading explanation for 8.71 GB; that hypothesis is consistent with the dashboard but not yet proven by a log.*

---

## 8. Secrets handling

Per the mission rules, no API key, publishable key, JWT, service-role key, refresh token, or secret value is reproduced in this document. Endpoint paths, bucket names, project refs and function slugs are included because they are required for attribution; they are not credentials. Note for later: the live project carries `SUPABASE_SERVICE_ROLE_KEY` and `SERVICE_ROLE_KEY` (two names for the same privilege class) and the `audio-proxy` function was written to use them for streaming — its removal (P0-3) reduces that blast radius. Nothing in this audit used a service-role key.

---

# 9. SECOND PASS — Verification of Cached vs Uncached Egress

**Requested by:** user, before approving Batch 1. **Still read-only:** no application code, database record, Storage object, or deployed function was modified in this pass. The only write is this document.

## 9.0 What this pass could and could not do (stated up front)

| Capability needed | Available here? | Consequence |
|---|---|---|
| HTTP GET a Storage object and read response headers | **No.** The sandbox can reach `github.com`, `codeload.github.com`, `api.github.com`, `registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org` only. `https://astuagdezahmuuwjoghf.supabase.co` → TLS handshake failure (egress blocked), as do `supabase.com` and the Vercel deployment. | I **cannot** read `cf-cache-status` or the served `Cache-Control` myself. Items 2–7 of your request are **not satisfied by direct measurement** and I will not fabricate them. §9.6 gives you a copy-pasteable script that produces exactly those numbers in ~2 minutes. |
| Logs Explorer / Storage Edge Logs / request history | **No.** The connector exposes no logs, analytics, or Log Drains API. `storage.buckets_analytics` = 0 rows; `auth.audit_log_entries` = 0 rows; no `log.*`/`analytics` schema present. | Item 6 (HIT/MISS/STALE/REVALIDATED/BYPASS breakdown) **cannot be produced from here**. |
| Edge Function invocation history | **No.** `list_edge_functions` returns config only (no invocation counts, no caller identity). | Item 9 **partially** answerable — see §9.7, which gives strong *repo-side* evidence plus the exact dashboard/Loki queries you need. |
| Database-level request counters | **YES — this is new and it is measured.** `pg_stat_statements` is installed and has been accumulating since **2026-08-25** (104 days). | §9.4 gives **measured** API/Storage-request counts for the first time. |

**Bottom line:** I can now prove *what the backend did* over 104 days. I still cannot observe *what the CDN answered*. That gap is exactly the one your question targets, and it must be closed from the dashboard — §9.6/§9.7 make that a 2-minute job.

---

## 9.1 Item 1 — Does the observed traffic contribute to Cached Egress or Uncached Egress?

### The definition that matters (verified)

Supabase docs, *Manage Egress usage*: **"Cached egress is egress that is served from our CDN via cache hits."** The troubleshooting KB: **"Cached egress, which only applies to Supabase Storage, refers to egress that is served via our CDN and hits the cache. Uncached egress … refers to egress that is not served from the cache and requires a fresh request to the origin server."** Cost tiers: Free = **5 GB egress + 5 GB cached egress, separate quotas**; overage $0.09/GB uncached vs $0.03/GB cached. [1](https://supabase.com/docs/guides/platform/manage-your-usage/egress) [2](https://supabase.com/docs/guides/troubleshooting/all-about-supabase-egress-a_Sg_e)

### The consequence I got wrong

The meter that is over is **Cached** Egress (8.71 GB against a 5 GB cached quota). Cached egress is **bytes the CDN successfully delivered from cache**. Therefore:

> **Raising the cache-hit rate does not reduce Cached Egress — it increases it.** Every cache hit is, by definition, one more cached-egress byte. A cache hit at 4.62 MB costs 4.62 MB on the *cached* meter; the same request served from origin costs 4.62 MB on the *uncached* meter.

So my original P0 framing ("the CDN cannot serve from cache, therefore fix caching to cut egress") was backwards for this specific quota. What it would actually achieve:

| Change | Uncached meter | Cached meter | Cash cost on Free | Cash cost on Pro |
|---|---|---|---|---|
| Force everything to origin (`no-cache`) | **↑ rises** | ↓ falls (possibly to 0) | Free: 5 GB uncached cap becomes the binding limit. Pro: **$0.09/GB — 3× more expensive** | severe regression |
| Maximise cache hits | ↓ falls | **↑ rises** | Free: 5 GB cached cap becomes binding | Pro: $0.03/GB — cheaper, but egress still grows |

**Only one lever removes bytes from both meters: do not send the bytes.** Concretely — a warm browser cache, fewer bytes per play, smaller images. That reorders the whole plan (§9.8).

### So which meter is Chiroot's audio on?

Both, in proportion to the hit rate — and the hit rate is not observable from here (§9.6). What *is* established:

- The **cached meter is being fed at 8.71 GB/cycle**, which is itself the proof that **the CDN is serving Chiroot Storage successfully**. Cached egress cannot accrue any other way.
- Every stored object is `cacheControl: no-cache` — **and that does not prove the edge is bypassed.** Storage's CDN cacheability is decided server-side by object metadata (`etag + tenant + bucket + name`) and the edge keeps serving; `cacheControl` controls the header handed to the **browser** and the public URL's cache key. A 31-object field audit found objects whose every response says `no-cache` still answered with `cf-cache-status: HIT` and kept serving stale bytes for ~60 s after an overwrite. [3](https://picklog.cc/blog/supabase-storage-cache-control-rest-api) [4](https://supabase.com/docs/guides/storage-caching)
- The `?v=<timestamp>` cache-buster **does** create a fresh cache key per page load → those requests are near-certainly **MISS → origin → uncached meter**. This is the one place where my original analysis holds, and it is now properly attributed: **`caBustUrl()` pushes audio to the *wrong, more expensive* meter rather than onto no meter at all.**

### Smart CDN is NOT enabled (item 8) — and this is the "Basic CDN trap"

Verified from Supabase's own pricing page: **Free plan = "Basic CDN"; Pro/Team/Enterprise = "Smart CDN".** Image transformations and image resizing are also Pro+ only. [5](https://supabase.com/pricing) [6](https://supabase.com/blog/storage-image-resizing-smart-cdn)

Why this produces exactly the reported symptom:

- **Basic CDN** = "add a 1-hour cache header to every request; after it expires, re-check the origin." Its own docs warn this "introduces the possibility of a stale image". [6](https://supabase.com/blog/storage-image-resizing-smart-cdn)
- **Smart CDN** = purges the edge within 60 s of any object update, globally, via Storage webhooks — so you can safely cache hard.

On Basic CDN, hard caching is *dangerous* (stale covers after an edit), which is precisely why `caBustUrl()` exists. **The cache-buster is a compensating control for not having Smart CDN.** That reframes it from "mistake" to "workaround with a bandwidth bill attached" — and it means P0-2 must not simply delete the bust without addressing the staleness it was defending against.

---

## 9.2 Item 2–4 — GET/Range response headers, `cf-cache-status`, first vs repeat vs re-keyed requests

**Not measured — blocked by sandbox egress.** I will not report header values I did not observe.

What can be stated from documented/verified behaviour, each with the specific test that would confirm it:

| Request | Expected `cf-cache-status` | Expected `Cache-Control` | Why | Confidence |
|---|---|---|---|---|
| **1st** GET of a bare public URL | `MISS` | `no-cache` | object metadata says `no-cache`; edge cold | high |
| **2nd identical** GET (same bare URL, within ~60 s) | **`HIT`** | `no-cache` (served verbatim) | `cacheControl` sets the browser header text, not edge cacheability; edge holds ~60 s | **high — but this is the one you must verify** |
| GET with **`?v=<new>`** | `MISS` | `no-cache` | different cache key → forced origin fetch | high |
| GET with **`?v=<same as before>`** | `HIT` after first | `no-cache` | same key | high |
| **Range** GET (`bytes=0-`) | follows the same key; `206` | `no-cache` | Range is not part of the documented cache key | medium |
| **`HEAD`** on the same URL | *unreliable* | returns `no-cache` where `GET` may return the real value | **verified: HEAD and GET disagree for the same object in the same minute** [3](https://picklog.cc/blog/supabase-storage-cache-control-rest-api) | — |

> **Your item 5 is well-founded.** The `HEAD`/`GET` discrepancy is real and documented, which is exactly why `curl -I` must not be used as the verification method. Use `curl -s -o /dev/null -D -` (a full GET with headers dumped, body discarded) as in §9.6.

---

## 9.3 Item 6–7 — Logs and byte-level comparison

**Not available.** No Logs Explorer access from this environment, and no per-object byte counter exists in the database (I checked: `storage.buckets_analytics` is empty; there is no egress column anywhere).

The distinction you asked for — HIT / MISS / STALE / REVALIDATED / BYPASS — is produced only by the Storage edge logs. Supabase ships a **"Storage Egress Requests"** template in Logs Explorer that counts requests per Storage object and flags cache hits; it is the intended tool for this. [2](https://supabase.com/docs/guides/troubleshooting/all-about-supabase-egress-a_Sg_e)

**Bytes, not counts** — I agree this is the right unit, and it is why §9.8 makes "average bytes per play" the primary KPI rather than request count. The dashboard's Storage breakdown and the Hover-by-day chart in *Usage → Total Egress* are the only byte-accurate sources; `pg_stat_statements` counts statements, not bytes.

---

## 9.4 NEW MEASURED DATA — `pg_stat_statements`, 2026-08-25 → 2026-12-07 (104 days)

This is the first genuinely measured request data in the whole audit. `stats_reset = 2026-08-25 13:11:37Z`, `now = 2026-12-07 14:20:21Z`, 1,734 distinct statements, **388,158 total calls**.

### API layer (per day over 104 days)

| Endpoint | Calls | /day | Maps to |
|---|---|---|---|
| `profiles` select by id | 677 | 6.5 | `Main.html:1630` (boot) |
| `chiroot_patch_notes` select | 1,014 | 9.8 | `Main.html:1236` — **the double-scheduled fetch** |
| `play_events` INSERT | **526** | 5.1 | `js/report.js:236` |
| `songs` select (all variants) | 707 | 6.8 | Discover / My Songs / deep link |
| `crate_tracks` select | **745** | 7.2 | `Main.html:2009` — **the multi-fetch on boot** |
| `playlists` select | 327 | 3.1 | `js/app.js:1652/1665/1680` |
| `song_likes` select | 112 | 1.1 | `js/app.js:1281` |
| `play_events` admin read | 59 | 0.6 | `panel-gramo` |
| `profiles` admin read | 59 | 0.6 | `panel-gramo` |
| **audio PUT** (`storage.objects` INSERT) | **147 → 87 objects** | — | 60 redundant upload attempts |

**Corroboration of §2 (B-3/B-4):** `chiroot_patch_notes` at **9.8 calls/day** against ~6.5 boots/day, and `crate_tracks` at **7.2/day** for the same boots — both above 1 per boot, which is direct measured confirmation that the boot fan-out duplicates requests.

**`play_events` INSERT = 526, matching the table's 526 rows exactly** — confirming one insert per play, never batched (P1-4).

### The number that decides the strategy

| Storage DB operation | Calls (104 d) | Notes |
|---|---|---|
| `SELECT … FROM storage.objects` (object lookup) | **14,593** | 140/day |
| `INSERT INTO storage.objects` | 638 | uploads/copies |
| `DELETE` | 90 | |
| other | 100 | |

**14,593 object-metadata lookups in 104 days.** This is the *upper bound* on how many times Storage went to origin — the edge only queries the origin's object metadata when it cannot answer from cache. It is **not** the number of byte-serving requests (a MISS is one lookup; 100 Range requests against one MISS are one lookup), so real origin byte-serving is bounded between roughly 14.6 k and ~140/day × the Range factor.

**Critically: `pg_stat_statements` does not record the query string.** So `?v=<timestamp>`-keyed misses and same-key hits are *indistinguishable in the database* — which is the precise reason the CDN logs are indispensable and cannot be substituted by SQL.

---

## 9.5 NEW MEASURED DATA — the traffic level is far lower than the dashboard implies

This is the most consequential new finding, and it forces a correction to §5.2 Model A.

| Source | Measurement | Independent? |
|---|---|---|
| `recap_usage_daily` (day-level, 22 days) | 215,730 s = **59.9 listening hours**; avg **2.72 h/day**, median 2.37 h/day, peak 10.4 h (2026-12-02) | written by `recap_ingest` |
| `recap_track_stats` (month-level) | 215,734 s — agrees to within 4 s | separate RPC |
| `playback_sessions` (legacy, Oct 24–Nov 4 only) | 38,612 s = **10.73 h** over 268 sessions, **1 user** | different subsystem |
| `play_events` (row count per month) | Sep 242, Oct 107, **Nov 76, Dec 89** — 1 user | third, independent counter |

**Conclusion: real listening is ~2.7 h/day at steady state.** The `play_events` count (89 in December) and the recap-derived play count (971 in December) disagree by ~11×; `play_events` is per-actual-play and is corroborated by `playback_sessions`, while the recap counters are likely over-counting per play (nearly every track has `loop_count > 0`, and the legacy loop-detection at `js/report.js:243-250` treats a near-end rewind as a fresh play). **I am therefore revising the play-count estimate down**, and with it the modelled audio volume:

| Model | GB / 22-day window | GB / 30 days |
|---|---|---|
| A — `no-cache` + `?v=`, full file per play (my original) | 4.63 | **6.32** |
| B — as A but Range-served (~55 %) | 2.55 | 3.48 |
| C — Basic CDN warm, full file | 1.62 | 2.21 |
| D — Basic CDN warm + Range | 0.89 | **1.22** |

**Interpretation.** At the *measured* listening level, Chiroot's Storage traffic plausibly lands between **~1.2 and ~6.3 GB per 30 days** depending on transport and hit rate — a band that **straddles the 5 GB cached quota**. So:

- The overage is **small and marginal**, not a runaway. 8.71 GB is plausibly **1.4–7× the true monthly volume**, which strongly suggests the figure includes days or services outside Chiroot's Storage-audio path — or the "All Projects" scope.
- **This makes the per-project screenshot the single highest-value action in the entire audit.** At these volumes, knowing whether the number is Chiroot's or org-wide changes the entire recommendation.
- It also means **large architectural work (P4) is not justified yet.** Byte-level hygiene is.

---

## 9.6 How to produce items 2–4 and 6–7 yourself (2 minutes, read-only)

Run these from any machine with normal internet access. **Use full GET, never `HEAD`.**

```bash
# 1. Pick one audio object and one image from your own project (paths are <uid>/<file>)
AUDIO='<user-id>/<track-id>.mp3'
IMG='<user-id>/<track-id>_cover.jpg'
BASE='https://astuagdezahmuuwjoghf.supabase.co/storage/v1/object/public'

# 2. FIRST fetch (expect MISS) — dump headers, discard body
curl -s -o /dev/null -D - "$BASE/chiroot-crate/$AUDIO" \
  | grep -iE 'cf-cache-status|cache-control|content-length|content-range|accept-ranges|etag|age'

# 3. REPEAT the identical URL immediately (this is the HIT test)
curl -s -o /dev/null -D - "$BASE/chiroot-crate/$AUDIO" \
  | grep -iE 'cf-cache-status|cache-control|content-length|content-range|etag|age'

# 4. Re-keyed URL (the ?v= cache-buster the app actually sends) — expect MISS again
curl -s -o /dev/null -D - "$BASE/chiroot-crate/$AUDIO?v=probe1" \
  | grep -iE 'cf-cache-status|cache-control|content-length|content-range'
curl -s -o /dev/null -D - "$BASE/chiroot-crate/$AUDIO?v=probe2" \
  | grep -iE 'cf-cache-status|cache-control|content-length|content-range'

# 5. Range request — must stay 206 with Accept-Ranges: bytes
curl -s -o /dev/null -D - -H 'Range: bytes=0-1048575' "$BASE/chiroot-crate/$AUDIO" \
  | grep -iE 'cf-cache-status|content-range|content-length|accept-ranges'

# 6. Same battery for the image
curl -s -o /dev/null -D - "$BASE/chiroot-crate/$IMG" | grep -iE 'cf-cache-status|cache-control|content-length'
```

**What to look for:**
- Step 3 returning `HIT` **while step 2 said `no-cache`** → confirms §9.1: the edge caches regardless of `cacheControl`, so the `no-cache` inventory is not the cause.
- Step 4 returning `MISS` on every new `?v=` → confirms `caBustUrl()` is pushing audio onto the **uncached** meter.
- Step 5 keeping `206` + `Accept-Ranges: bytes` → confirms Range streaming is intact and must stay that way.

**Logs (item 6):** Dashboard → *Logs Explorer* → template **"Storage Egress Requests"** → group by `cf_cache_status`, then by `request.path`. That yields the HIT / MISS / STALE / REVALIDATED / BYPASS split and the per-object byte totals (item 7). Also record **Usage → Cached Egress** with the project selector set to **Chiroot**.

---

## 9.7 Item 9 — Does `audio-proxy` have any external callers?

**Verdict: no caller exists in any commit on any branch — but that is not proof of zero external traffic.** I will not delete it on this evidence alone.

What I checked (all read-only):

| Check | Result |
|---|---|
| `git grep` across **all** refs (15 remote branches + `main`/`test`/patch branch, full `git rev-list --all`) for `audio-proxy`, `spotify-track`, `Youtube-Metadata` | **0 matches** |
| Every `functions/v1/` reference in every commit | only `youtube-fetch` and `get-lyrics` |
| Any file ever named `*audio*proxy*` | none |
| Live `list_edge_functions` | 6 functions, all `ACTIVE`, `audio-proxy` at version 4, created 2026-09-04 |
| Repo-side caller of `audio-proxy` | none — and it is not in `supabase/functions/` either |

**Why this is not yet conclusive:** the function is `ACTIVE`, `verify_jwt: true`, and `Access-Control-Allow-Origin: *`, which makes it callable by *any* client holding the project's publishable key — including a stale deployed bundle, an older `archive/Main.html`, a third-party embed, or a browser tab. Repository absence only excludes callers that are *in this repository's history*.

**Safe retirement procedure (proposal — not executed):**

1. **Observe (7 days).** Dashboard → *Edge Functions → audio-proxy → Logs*. If invocation count is 0 for 7 consecutive days, proceed. This is the only step that can rule out external callers.
2. **Passive canary instead of deleting.** Repoint nothing — just add a `console.warn("[audio-proxy] still called", req.headers.get("referer"), req.headers.get("origin"))` and redeploy, so any call is attributed with its origin. (Requires your approval; it is a function modification.)
3. **Soft-disable.** Change it to return `410 Gone` with a JSON body pointing at the direct public URL, keeping the route alive for 30 days so any remaining client fails loudly rather than silently falling back.
4. **Delete** only after 30 days of zero invocations post-step 3.
5. If step 1 shows traffic: capture `referer`/`origin` first, then migrate that caller to direct public-URL streaming (§9.8 P0-A), *then* retire.

**Do not delete it in Batch 1.** I am withdrawing that item from the batch.

---

## 9.8 Cache-Control: correct Supabase semantics (item: "confirm SDK semantics")

Your instruction to use an appropriate numeric TTL and reserve immutable for non-overwritten paths is exactly right, and the mechanism is more subtle than "pass `cacheControl`":

| Path | Who supplies the default | Stored result |
|---|---|---|
| `supabase-js` `storage.upload(path, file, { cacheControl })` | SDK's `DEFAULT_FILE_OPTIONS` = **`'3600'`**, converted to `max-age=3600` | 1 hour |
| Raw `fetch()` PUT/POST with **no** cache-control header | nobody | **`no-cache`** ← **this is Chiroot** |
| Raw `fetch()` with `Cache-Control: public, max-age=31536000, immutable` | you | preserved verbatim |
| Raw `fetch()` with bare `max-age=3600` | — | normalised to `public, max-age=3600` |

**Chiroot does not use the Supabase SDK on its upload path.** `caStorageUpload()` (`Main.html:1536`) does a bare `fetch()` PUT/POST with only `Content-Type` and `x-upsert`. So the SDK's 1-hour default never applies — **the `no-cache` in the database is the expected result of bypassing the SDK, not a bug in Supabase.** [7](https://picklog.cc/blog/supabase-storage-cache-control-rest-api) [8](https://github.com/supabase/storage/issues/18)

Also verified: **`cacheControl` is a string of seconds** in every current SDK (`'3600'`, `'31536000'`); the Swift SDK recently had to add a typed `CacheControl` because the seconds-only API made `no-cache` unexpressible. And on **upsert, the stored value is replaced** — create-without-header then overwrite-with-header leaves a mismatch that is symmetric in both directions. [9](https://app.unpkg.com/@supabase/storage-js@2.7.1/files/src/lib/types.ts) [10](https://github.com/supabase/supabase-swift/pull/1510)

### Recommended policy for Chiroot — and its honest limits

| Asset | Path stable? | Recommended stored value | Rationale |
|---|---|---|---|
| Audio (`uid/<trackId>.mp3`) | **Rewritten in place** on edit (`Main.html:2083-2093` uses `upsert:false` on the same path) | `max-age=3600` | 1 h is the SDK default, safe on Basic CDN (60 s edge window + 1 h browser window). **Not immutable.** |
| Covers (`uid/<trackId>_cover.jpg`) | Rewritten in place | `max-age=3600` | same |
| **Avatars** (`uid/profile/avatar-<ts>-<rand>.jpg`) | **Already unique per upload** (`caPfpStoragePath`, `Main.html:2834`) | **`public, max-age=31536000, immutable`** | genuinely non-overwritten — the only class that qualifies today |
| Playlist covers (`uid/playlist-cover/<id>.jpg`) | Rewritten in place | `max-age=3600` | same as audio |

**The durability caveat you should hear from me:** on **Basic CDN** the *edge* copy is only guaranteed stale for ~60 s, but the **browser** copy honours the header for its full lifetime, and purge does not reach browser caches. Therefore long-lived caching is only safe where the path changes on content change. To make audio/covers eligible for `immutable`, the path must become content-versioned first (e.g. `uid/<trackId>-<updatedAtMs>.mp3`) — that is an application change, not a header change, and it belongs in a later batch.

**Access controls and signed URLs:** `chiroot-crate` and `chiroot-shared` are already `public: true`, so no signed URLs are involved and this change cannot weaken access control. If buckets are ever made private, note the documented trap: **Smart CDN treats each signed-URL token as its own cache key**, so minting a new signed URL per request guarantees 0 % hit rate. Since Smart CDN is off on Free anyway, this is advisory only. [11](https://supabase.com/docs/guides/storage-caching)

---

## 9.9 Revised Batch 1

The revised batch is **smaller, cheaper, and ordered by bytes-removed rather than by cache-hit-rate**. Full rationale in §9.1. Every item here is byte reduction or request-count reduction; none of them raises the cached meter.

| # | Item | Change | Files | Meter effect | Risk |
|---|---|---|---|---|---|
| **B1-1** | **Kill the double patch-notes fetch** | The fetch is scheduled twice (DOMContentLoaded +1500 ms *and* `waitReady` +800 ms). The existing 30 s/`pnInFlight` guard is meant to absorb it — measured 9.8 calls/day vs 6.5 boots/day says it does not always. Make the scheduling single-shot. | `Main.html:1225-1272` | −~3 req/day | **none** |
| **B1-2** | **Single-flight `caFetchCrate`** | Dedupe the 1–3 `crate_tracks` fetches per boot with an in-flight promise + short TTL; explicit `invalidate()` on add/edit/delete. Measured 7.2 calls/day vs 6.5 boots/day. | `Main.html:2007`, callers `3904-3935`, `2980-3020`, `3746-3765` | −~1 req/boot; ~3 KB payload each | **low** (must keep refresh-after-edit) |
| **B1-3** | **Stop cache-busting **reads**; keep a version query on the edit path** | Remove `caBustUrl()` from `caFetchCrate()` and `setAudioSource()`; on edit use a deterministic `?v=<updated_at>` instead of `Date.now()`. **Precondition:** B1-4 shipped first. | `Main.html:1520, 2012-2013, 4573-4574, 2144-2155` | moves audio **off the uncached meter** onto the cached one; cuts origin churn | **medium** — stale-media risk on Basic CDN; verify edit-then-play |
| **B1-4** | **Set a real `cacheControl` on uploads** | Pass `max-age=3600` for audio/cover/playlist-cover, `public,max-age=31536000,immutable` for avatars (already path-unique). Bare `fetch()` → send the header explicitly; no SDK default applies. | `Main.html:1536` (`caStorageUpload`), call sites `2034-2035`, `2864`, `js/app.js:1805` | gives the **browser** a cache window — the only change that removes bytes from **both** meters | **low**; do **not** backfill existing objects |
| **B1-5** | **Resize playlist covers before upload** | Reuse `imageBlobToJpegBlob(file, 600)` (`Main.html:5503`); today the raw file up to 20 MB is uploaded for a 160 px render. | `js/app.js:1793-1805` | up to **2 MB → ~60 KB** per cover | **low** |
| **B1-6** | **Trim `select=*` on `crate_tracks`** | Enumerate the 12 columns `caMapCrateRow` actually reads. | `Main.html:2009`, mapper `1692` | ~3 KB/boot now, scales with library | **low** |

**Deliberately removed from the old Batch 1:**

- **`audio-proxy` deletion** → withdrawn (§9.7). Needs 7 days of invocation evidence first.
- **"Immutable 1-year on audio/covers"** → withdrawn from Batch 1. Paths are overwritten; on Basic CDN that is a stale-media trap. Revisit only after content-versioned paths (later batch).
- **Backfilling `cacheControl` on the 183 existing objects** → withdrawn entirely. Rewriting metadata on stored objects is a Storage-object modification, and at the measured volumes it buys little.

**One item I am adding as a read-only deliverable, not a code change:** B1-0, the §9.6 measurement run. It should happen **before** B1-3 and **after** B1-4, so the before/after comparison is in bytes and `cf-cache-status`, not in estimated plays.

### Success criteria for Batch 1 (no savings claim without these)

1. §9.6 header battery re-run: audio now returns a **browser** cache window (`max-age=3600`) instead of `no-cache`.
2. `pg_stat_statements` delta over 7 days: `crate_tracks` select calls/boot ≤ 1.05; `chiroot_patch_notes` ≤ 1.0/boot.
3. Logs Explorer *Storage Egress Requests*: total bytes for the top-5 audio objects, 7 days before vs 7 days after.
4. Zero change to Range behaviour: `206` + `Accept-Ranges: bytes` preserved on step 5 of §9.6.
5. Playback, seeking, playlist, collaborative-playlist, like, and auth smoke tests all pass; `node --test tests/*.test.js` + `python3 scripts/check_static.py` green.

I will not state a GB saving until items 2 and 3 are in hand.

---

## 9.10 Corrected answers to your nine questions

| # | Question | Answer |
|---|---|---|
| 1 | Audio → Cached or Uncached? | **Both, split by hit rate.** Unobservable from here. What is proven: 8.71 GB of *cached* egress means the CDN **is** serving Chiroot Storage. `?v=`-busted requests skew to **uncached**. **Cached egress is increased, not reduced, by raising the hit rate** — so "fix caching" was the wrong goal. |
| 2 | Actual GET/Range headers | **Not measured — network blocked.** Script in §9.6 produces them in 2 min. |
| 3 | `cf-cache-status` + `Cache-Control` | **Not measured.** Expected values tabulated in §9.2 with confidence levels. |
| 4 | First vs repeat vs re-keyed | **Not measured.** Test in §9.6 steps 2–4; expected: MISS → HIT → MISS on each new `?v=`. |
| 5 | Don't rely on HEAD | **Agreed and independently confirmed** — HEAD and GET return different `Cache-Control` for the same object in the same minute. All probes are full GET. |
| 6 | HIT/MISS/STALE/REVALIDATED/BYPASS | **Not available** — no Logs Explorer or log-drain API from this environment. Use the *Storage Egress Requests* template (§9.6). |
| 7 | Bytes, not counts | **Agreed.** Bytes come only from the dashboard/logs; `pg_stat_statements` is statement-count only. Batch 1 KPI is now bytes/play. |
| 8 | Smart CDN on Free? | **No. Free = Basic CDN** (verified on the pricing page). Smart CDN is Pro+. This is *why* `caBustUrl()` exists, and it constrains how hard we may cache. |
| 9 | `audio-proxy` external callers? | **No caller in any commit on any of 17 branches.** Not proof of zero external traffic: it is live, `verify_jwt:true`, CORS `*`. 7-day invocation check + staged retirement in §9.7. **Not deleted.** |

### What I still need from you

1. **Usage → Cached Egress, project selector = Chiroot** (not "All Projects"). At the measured ~1.2–6.3 GB/30 d band, this single number decides whether this is a Chiroot problem at all.
2. The **§9.6 curl battery** output (8 response-header blocks) — settles items 2–5 definitively.
3. **Logs Explorer → Storage Egress Requests**, grouped by `cf_cache_status` and path — settles items 6–7 and gives the byte baseline.
4. **Edge Functions → audio-proxy → Logs**, last 7 days — settles item 9.

With 1 and 3 I can convert every remaining estimate in this report into a measurement. Without them, Batch 1 is still safe to ship — it only removes bytes and duplicate requests — but I still will not claim a GB figure.

---

# 10. THIRD PASS — Real curl observations (Windows, user-supplied, 2026-12-07)

**Status: still read-only.** No application code, database record, Storage object, RLS policy, or Edge Function was modified. This section records the user's measurements, works through what they prove, and replaces §9's assumptions with observed fact.

## 10.1 The observations, restated as data

| # | Request | Status | `CF-Cache-Status` | `Cache-Control` | `Content-Length` | Other |
|---|---|---|---|---|---|---|
| 1 | audio GET (bare URL) | 200 | **HIT** | `no-cache` | 2,645,036 | — |
| 2 | audio GET (repeat, identical) | 200 | **HIT** | `no-cache` | 2,645,036 | — |
| 3 | audio GET `?v=probe1` | 200 | **HIT** | `no-cache` | 2,645,036 | — |
| 4 | audio GET `?v=probe2` | 200 | **HIT** | `no-cache` | 2,645,036 | — |
| 5 | audio GET `Range: bytes=0-1048575` | **206** | **HIT** | `no-cache` | 1,048,576 | `Content-Range: bytes 0-1048575/2645036` |
| 6 | cover GET | 200 | **HIT** | `no-cache` | 68,770 | — |

Derived: audio object = **2.523 MiB**; cover = **67.2 KiB**; the Range probe returned exactly 1 MiB = **39.6 %** of the file, with a correct `Content-Range`, so **Range streaming is intact and must stay intact**.

## 10.2 What this evidence settles

### (a) `cacheControl: no-cache` does **not** stop the edge from caching — CONFIRMED

Every one of the six requests returned `HIT` while simultaneously advertising `Cache-Control: no-cache`. This is the observation §9.1 predicted from field reports and it is now confirmed on Chiroot's own objects. **My original P0-1 claim — "no-cache means the CDN cannot serve from cache, so every play is an origin fetch" — is falsified.** The header is emitted to the browser; the edge caches independently.

### (b) **Query strings are NOT part of the cache key — my §9.2 prediction was WRONG**

I predicted `?v=probe1` and `?v=probe2` would both return `MISS`, on the basis that a query string creates a new cache key. **Both returned `HIT`.** That prediction is falsified, and it is the single most important correction in this pass.

What follows is far more consequential than the correction itself:

> **`caBustUrl()` does not defeat the CDN at all.** It cannot. Adding `?v=<timestamp>` is a no-op as far as *Supabase's* egress is concerned — every busted URL is served from the same edge-cached copy, billed identically. The cache-buster's real and only effect is on the **browser**, where `no-cache` + a fresh URL guarantees a re-download on every load.

So `caBustUrl()` does not defeat the CDN for the object that was tested, as I claimed in §3/C-2. For that object it is a **browser-cache defeat device**, and that is where its cost lands.

### (c) Cached Egress is *a* meter for this traffic — but the split is unmeasured

Six for six `HIT` **on one audio object and one cover**. So for the observed objects, Storage traffic is landing on the **cached** meter, consistent with the dashboard reporting 8.71 GB of *Cached* Egress. What does **not** follow:

- ~~"Moving traffic from origin to cache is impossible — it is already 100 % cache."~~ **Retracted.** That generalises from five requests against a single warm object on a single edge node. The uncached share is **unmeasured**, not proven empty. Cold objects, rarely-requested tracks, other edge nodes, and post-eviction requests may all be `MISS` → uncached.
- ~~"The only lever that reduces Cached Egress is to reduce bytes requested."~~ **Partly retracted.** It holds for traffic that *is* cached. If a material share is `MISS`, cache behaviour (and the originating request pattern) matters again, and both meters are in play.

What survives, and is worth keeping: **for the observed objects, you cannot reduce the cached meter by "caching better" — the bytes are already cached.** The lever there is fewer bytes and fewer requests. Whether that describes the whole catalogue is exactly what §10.2.1 and §10.6 say must be measured.

> **Scope correction (final review).** Findings (a) and (b) are direct observations of the six probes and stand. Finding (c) above is now scoped to the observed objects; the catalogue-wide version was retracted in §10.2.1.

### (d) Range requests bill bytes delivered — proportionally **per request**, with **no aggregate cap**

Response 5 returned `206` with exactly 1,048,576 bytes and a correct `Content-Range`. Supabase bills egress per byte transferred, so:

- A **single** Range request costs **exactly the bytes in that range**, no more, no less. The `/1,048,576` probe is not billed as the full 2,645,036 bytes.
- **Seeking is not free.** Each seek landing outside the buffered window issues another Range request, billed for its own bytes.
- Because each range response was also a `HIT`, range bytes land on the **cached** meter.

**Correction — my earlier "bounded by the file size" claim was wrong.** I wrote that a play seeking 5× at ~1 MiB "costs at most ~2× the file, not unbounded". That is false. Billing is cumulative **per request**, and nothing in HTTP or in media-element behaviour caps the *sum* of ranges issued for one object. Concretely:

| Behaviour | Requests | Bytes billed | vs. one full file (2.52 MiB) |
|---|---|---|---|
| Full-file GET | 1 | 2.52 MiB | 1.0× |
| One 1 MiB Range | 1 | 1.00 MiB | 0.40× |
| 5 seeks spread across the file | 5 | ~5.0 MiB | **~2.0×** |
| 20 seeks (scrubbing a track) | 20 | ~20 MiB | **~8×** |
| Replaying the same 30 s intro 10× | 10 | ~10 MiB | **~4×** |

A user who scrubs a track heavily, or replays a short segment repeatedly, can therefore bill **many multiples** of the file's size. The correct statement is: *per-request cost is proportional and exact; total cost is unbounded and scales with how many ranges the client asks for.* This also means **seek-heavy listening is a plausible contributor to the overage in its own right**, independent of the browser-cache issue.

Practical consequence — unchanged and now more important: **native HTTP Range support must be preserved exactly as it is.** The mitigation for range amplification is *not* to remove Range (that would convert every scrub into a full 2.5 MB download and would break seeking), but to (i) keep the browser cache warm so repeated ranges for the same object are answered locally, and (ii) rely on the browser's own buffer/`preload="metadata"` behaviour rather than issuing extra fetches from app code.

## 10.2.1 Evidence scope — what the six probes can and cannot support

This subsection exists because the findings above were written too broadly and the scope must be explicit.

### The sample, stated plainly

| Property | Value |
|---|---|
| Total requests observed | **6** |
| Distinct audio objects observed | **1** (five requests: bare, repeat, `?v=probe1`, `?v=probe2`, Range) |
| Distinct cover objects observed | **1** |
| Distinct CDN edge nodes | **unknown** — presumably one (single client, one location) |
| Time span of the probe run | minutes, not days |
| Objects in the catalogue | **183** (87 audio, 96 image) |

### Claims the sample **does** support

- For **this** audio object and **this** cover, at **this** edge node, at **this** time: the edge served them (`HIT`) while advertising `no-cache`.
- For **this** object, adding `?v=probe1` / `?v=probe2` did not create a cache miss.
- For **this** object, a 1 MiB Range request returned `206` with correct `Content-Range` and was billed 1,048,576 bytes.
- The measured sizes are real: 2,645,036 B and 68,770 B.

### Claims the sample does **NOT** support — previously overstated, now retracted

| Retracted claim | Where I made it | Why it is unsupported |
|---|---|---|
| "**All** Chiroot Storage traffic is 100 % cache **HIT**" | §10.2(c) ("Six for six") | Six requests, one edge node, one audio object. A warm object on a node that real traffic had already touched will be `HIT` by definition. This cannot generalise to 183 objects across all nodes and all times. |
| "Moving traffic from origin to cache is impossible — there is no uncached pool" | §10.2(c) | Follows only if the 100 %-HIT generalisation holds. A cold object, a rarely-requested track, a different edge node, or a post-expiry request may well be `MISS` → **uncached**. The uncached pool is *unmeasured*, not proven empty. |
| "Cache configuration cannot reduce this meter" | §10.2(c) | True only in the cached-meters direction. If a material share of traffic is `MISS` from cold/evicted objects, the *uncached* meter is carrying it and cache behaviour is relevant again. |
| "`caBustUrl()` cannot defeat the CDN at all" | §10.2(b) | Correct **for the one object tested**. It rests on query-string cache-key behaviour, which should be re-confirmed on a cold object before being treated as a platform invariant. |
| "Every play is already cached, so the CDN is not the problem" | §10.4 implication | Depends entirely on the generalisation above. |

### What remains the single most important unknown

`cf-cache-status` distribution **across the catalogue**. §10.6 gives the 12-object sampling test; until it is run, every statement about "all traffic" is an inference from n=1 audio object and must be labelled as such. I am keeping the mechanism findings (a)–(d) because they are observed, and demoting the scope claims to hypotheses.

## 10.3 What the evidence does **not** settle — and why I am not pretending otherwise

| Question | Status after these six probes |
|---|---|
| Is the `HIT` permanent or a ~60 s edge window? | **Unknown.** All six probes ran within moments of each other on one machine, so they are consistent with a warm edge copy from probe 1. Whether the copy survives hours/days is untested. |
| Does `HIT` generalise to *all* 183 objects? | **Unknown.** Six probes, one object for five of them. §10.6 gives the sampling test. |
| How do `MISS` / `STALE` / `REVALIDATED` / `BYPASS` distribute? | **Unknown.** Zero misses observed in the sample, which is itself a sampling artefact — probe 1 should have been cold. Either the edge was already warm from real traffic (likely — it is a live object) or the CDN node was pre-warmed. |
| Is 8.71 GB all Chiroot? | **Still unknown.** Unchanged from §1.6/§9.5. |

**I am treating "the edge never expires Chiroot objects" as a hypothesis, not a finding.** It is the hypothesis most consistent with six HITs, and it is the one that makes the arithmetic work (§10.4), but a single `MISS` on an old object would change the picture materially.

## 10.4 The arithmetic: what 8.71 GB represents

Using the measured 2.523 MiB object:

| 8.71 GB expressed as… | Count |
|---|---|
| audio-object transfers @ 2.523 MiB | **~3,536** (GiB basis) / ~3,293 (GB basis) |
| audio-object transfers @ 4.62 MiB library median | ~1,931 / ~1,798 |
| **cover** transfers @ 67.2 KiB | **~135,994** / ~126,654 |

Against measured play volume (§9.5: 89 plays/month by `play_events`; 971 by `recap_track_stats`; 2.72 listening hours/day):

| Model | Object transfers needed | Transfers per play | Plausible? |
|---|---|---|---|
| Count plays by `play_events` (89/mo) | 3,536 | **39.7×** | **No.** No code path transfers the same file 40× per play. |
| Count plays by `recap` (971/mo) | 3,536 | **3.6×** | **Yes — if the browser cache is cold** (§10.5). |
| One boot refetches current track only (6.5 boots/day) | 195/mo | — | Explains **0.48 GiB**, not 8.71. |
| Covers: 45 playlist rows rendered per boot | 6.5 × 45 × 30 = 8,775 | — | Explains **0.55 GiB**. |

**Conclusion:** the reported figure is **not** explainable by any single clean path. It requires roughly **3–4 full-file audio transfers per play**. That is precisely what a browser cache that never holds audio produces (§10.5). The candidate explanations, in order of likelihood:

1. **Browser cache is defeated** (`no-cache` + `?v=`), so every `audio.src` reassignment, page load, and re-render costs a full network transfer instead of a disk read. Needs ~3.6 transfers/play. **Plausible and code-supported**, but not yet demonstrated by a HAR.
2. **Seek/scrub amplification** (§10.2(d)). Repeated Range requests have no aggregate cap; heavy scrubbing alone can produce multiples of the file size.
3. **The figure is not all Chiroot.** At 3.6× amplification everything fits; at 1× it does not.

### Attribution — 8.71 GB remains **All Projects**

**This figure is not attributed to Chiroot, and nothing in this section attributes it.** It was read from the dashboard with the selector on **All Projects**, and the organization contains a second project (`nexair`) as well as any non-project usage counted at org level. Until you provide **Usage → Cached Egress with the project selector set to `Chiroot`**, every number in this section is a *hypothetical*: "what 8.71 GB would represent *if* it were Chiroot's Storage traffic."

Consequences for how this document is read:

- **Batch 1 is not claimed to explain 8.71 GB**, in whole or in part (§10.8, §10.14).
- No GB saving will be stated before a Chiroot-only figure exists.
- Any of the three explanations above, or the attribution explanation itself, could account for the number. They are not mutually exclusive.

**Confidence on the arithmetic that *is* Chiroot's:** every input (2.523 MiB object, 89 plays/month, 6.5 boots/day, 2.72 listening-hours/day) is **measured**. The multiplication is sound. What is unmeasured is *whether 8.71 GB is the right thing to multiply against*.

## 10.5 Can browser HTTP caching avoid repeated audio transfers? — YES, and this is now the whole game

### The mechanism, precisely

`Cache-Control: no-cache` does **not** mean "do not cache". It means *"cache it, but revalidate before every reuse."* With a weak/absent validator plus a URL that changes per load, revalidation in practice becomes a full re-download. Two independent factors stack:

1. **`no-cache`** forbids reuse without a round trip;
2. **`caBustUrl()`** hands the browser a **different URL every page load** (`Main.html:2012-2013`, `4573`), so even a `max-age` header would be attached to a URL the browser has never seen.

> **Answer to your question:** browser caching can absolutely avoid these transfers, and right now it is prevented twice over. The CDN cannot help here — it already answers every request, and answering *is the billing event*. Only the browser can make a request not happen.

### How much is at stake

| Scenario | Bytes avoided / day | GiB / 30 d |
|---|---|---|
| 2 reloads/day of an already-heard track | 5.0 MiB | **0.15** |
| 5 reloads/day | 12.6 MiB | **0.37** |
| 10 reloads/day | 25.2 MiB | **0.74** |

And if the 3.6×-per-play amplification is real, removing one full refetch per play removes **~25–30 %** of all audio bytes — on the order of **2–2.6 GiB/month** if 8.71 is Chiroot's.

### Does `caBustUrl()` cause unnecessary browser cache misses? — YES, measurably, and by design

Its documented purpose is defeating stale media after an edit. But it is applied on **read paths**, not just after an edit:

- `Main.html:2012-2013` — `caFetchCrate()` re-busts **every** track's audio and cover on **every** call;
- `Main.html:4573` — `setAudioSource()` re-busts at **playback** time, so even within one session two consecutive plays of the same track use different URLs;
- `Main.html:2144-2155` — after an edit (legitimate).

So a single session that plays the same track twice, or reloads once, produces 2–3 distinct URLs for one file. **Each is a browser miss. Each is a CDN hit. Each is billed.**

## 10.6 Does the observed HIT generalise to other objects?

**Untested.** One audio object accounts for 5 of 6 probes; one cover for 1. To generalise safely, run this against a **sample of at least 6 audio + 6 cover objects spanning the oldest (2026-08-28) and newest (2026-12-05) uploads**, and include an object that has certainly not been requested recently:

```bash
# list 12 candidate objects first (read-only, no bytes transferred)
curl -s "https://astuagdezahmuuwjoghf.supabase.co/rest/v1/rpc/..."   # or use the dashboard
# then, per object:
curl -s -o /dev/null -D - "$BASE/chiroot-crate/<path>" | grep -iE 'cf-cache-status|cache-control|age|content-length'
```

Two specific things to watch, because they would falsify the "edge holds forever" hypothesis:

- **`age:` header.** If present and small, the copy is fresh; if large, it has been sitting. Current probes did not report it — worth capturing.
- **An old, cold object returning `MISS`.** That would restore a meaningful uncached population and change the recommendation in §10.8.

**Assumption I am flagging explicitly:** "HIT generalises" is an *inference from six data points*, not a measurement of the catalogue. It should be re-tested after Batch 1 anyway, since the whole point of Batch 1 is to change what the browser requests.

## 10.7 Is `max-age=3600` safe for Chiroot's mutable objects?

This turns on a fact I checked in the code during this pass, and it **reverses the risk assessment I gave in §9.8**.

### Actual mutability of each path class

| Path pattern | How it is written | Mutable in place? |
|---|---|---|
| `uid/<trackId>.mp3` | `caCrateAdd` → `upsert:false` (`Main.html:2037`) | **Yes** — crate-restore overwrites with `upsert:true` (`Main.html:6507`) |
| `uid/<trackId>_cover.jpg` | same | **Yes** — `upsert:true` (`Main.html:6512`) |
| `uid/<id>_<rev>.mp3`, `..._<rev>_cover.jpg` | on edit (`Main.html:2083-2088`) | **No** — `rev` = `Date.now()+random`, genuinely unique |
| `uid/playlist-cover/<playlistId>.jpg\|png` | `upsert:true` (`js/app.js:1806`) | **Yes** — same path every time |
| `uid/profile/avatar-<ts>-<rand>.jpg` | unique per upload (`Main.html:2834`) | **No** |

### Verdict

**`max-age=3600` is safe for every class, including the mutable ones.** Reasoning:

- A fresh upload **never reuses an old object's URL**, because the new object at that path is *different content under the same key* only in the crate-restore and playlist-cover cases — and in both, 1 hour is short enough that a user is unlikely to sit across the boundary with a stale screen open.
- The editor path already produces a **new unique path**, so it is immune regardless.
- Critically, **`max-age=3600` is exactly what `storage-js` would have set by default**; Chiroot is only missing it because `caStorageUpload()` uses a bare `fetch()` (§9.8). Setting it is a *restoration of default behaviour*, not a novel risk.

**What is NOT safe:** `max-age=31536000, immutable` on `uid/<trackId>.mp3`, `_cover.jpg`, or `playlist-cover/<id>.*` — all three are overwritten in place. Immutable would strand users on old bytes for up to a year with no way to purge the browser. It **is** safe for:
- existing avatar paths (`avatar-<ts>-<rand>.jpg`),
- future edit-path uploads (`..._<rev>`).

That is a much narrower immutable set than §9.8 proposed, and it is now grounded in the code rather than in guesswork.

> **Final-review correction.** This §10.7 row for playlist covers is **superseded by §10.11.2 (Change 4)**. `playlist-cover/<id>.<ext>` *is* overwritten in place today, so `immutable` there is forbidden **until** the path gains a `_<rev>` token and the delete order is fixed. Once Change 4 lands, playlist covers move into the "safe for `immutable`" set and **Change 2 must be updated to match** — the two are one package (§10.12, consistency note).

### Does the `HIT` observation change this?

**No — and this is worth stating plainly.** The CDN ignoring `?v=` says nothing about the browser. The browser honours `Cache-Control` and keys on the full URL. Changing the header changes browser behaviour exactly as intended; the CDN behaviour is unaffected either way.

## 10.8 Revised Batch 1 (v4 — corrected)

Ordering principle, restated with the corrected scope: **for the objects we observed, the CDN already serves them; the browser is what re-asks. Batch 1 therefore targets browser-side reuse and byte reduction, and it makes no claim about objects we did not observe.**

| # | Item | Exact change | Meter effect | Risk |
|---|---|---|---|---|
| **B1-1** | **Give new uploads a real browser cache window** | `caStorageUpload()` (`Main.html:1536`) gains a `cacheControl` argument and sends `Cache-Control` explicitly. `max-age=3600` for audio, covers, playlist covers, crate-restore writes. | Affects **new objects only**. Removes refetches for objects uploaded after the change. | **Low.** Restores `storage-js`'s own default. |
| **B1-2** | **Stop re-busting read paths** | Remove `caBustUrl()` from `caFetchCrate()` (`Main.html:2012-2013`) and `setAudioSource()` (`Main.html:4573`). Keep it on the post-edit path only, keyed deterministically. | Removes the browser's excuse to re-download, for **all** objects (busted or not). | **Medium.** Needs the edit-path verification in §10.12. |
| **B1-3** | **Immutable only on genuinely unique paths** | `public, max-age=31536000, immutable` **only** for `uid/profile/avatar-<ts>-<rand>.jpg` and the `..._<rev>` edit-path uploads. **Never** on `uid/<id>.mp3`, `_cover.jpg`, or `playlist-cover/<id>.*`. | Removes avatar refetch on every boot. | **Low** — paths already unique. |
| **B1-4** | **Resize playlist covers before upload** | `imageBlobToJpegBlob(file, 600)` (`Main.html:5503`) in `js/app.js`, before upload. | Up to 20 MB → ~60 KiB per cover. | **Low.** |
| **B1-5** | **Version the playlist-cover path + fix its cleanup** | See Change 4 in §10.11 — this is now a three-part fix (versioned path, DB-first ordering, failure-safe delete). | Makes 1 h caching safe for playlist covers. | **Medium** — see §10.9. |
| **B1-6** | **Single-flight `caFetchCrate`** | Dedupe 1–3 fetches/boot; explicit `invalidate()`. | −1 req/boot. | **Low.** |
| **B1-7** | **Single-shot patch-notes fetch** | `Main.html:1268-1272` schedules twice. | −3 req/day. | **None.** |
| **B1-8** | **Trim `select=*` on `crate_tracks`** | Explicit column list per `caMapCrateRow` (`Main.html:1692`). | ~3 KiB/boot. | **Low.** |

**Explicitly out of scope for Batch 1 (unchanged):** metadata backfill of the 183 existing objects; any deletion of `audio-proxy`; any change to Range handling; any change to bucket privacy or RLS.

### What Batch 1 does **not** claim

- It does **not** explain the 8.71 GB. That figure remains **All Projects** and unattributed (§10.13).
- It does **not** improve the cache status of the 183 existing objects (see §10.10).
- It does **not** reduce range amplification from scrubbing.

## 10.9 Stale-media risk, per path class (corrected)

### Why `max-age=3600` is not risk-free on mutable paths

`max-age=3600` tells the **browser** it may reuse the response for an hour **without asking**. On a path that is overwritten in place, the browser has no way to learn the content changed: it will show the old bytes for up to an hour, and **purging the CDN cannot reach a browser cache**. That was the real defect behind the `no-cache` default, and setting `max-age=3600` on mutable paths accepts a bounded-but-real stale window.

So "safe" needs to mean something specific. It is **acceptable** where the stale window is bounded, observable, and self-healing; it is **not acceptable** where a user action is expected to show an immediate result and does not.

### Path-by-path assessment (verified against code)

| Path class | Written how | Mutable in place? | `max-age=3600` verdict | Residual risk |
|---|---|---|---|---|
| `uid/profile/avatar-<ts>-<rand>.jpg` | unique per upload (`Main.html:2834`) | **No** | **Safe — use `immutable`** | none |
| `uid/<id>_<rev>.mp3` / `_<rev>_cover.jpg` | unique per edit (`Main.html:2083-2088`) | **No** | **Safe — use `immutable`** | none |
| `uid/<id>.mp3` | `caCrateAdd` `upsert:false` (`Main.html:2037`); **overwritten by crate-restore** `upsert:true` (`Main.html:6507`) | **Yes** | **Conditional** — see crate-restore fix below | stale audio up to 1 h after a restore |
| `uid/<id>_cover.jpg` | same; restore at `Main.html:6512` | **Yes** | **Conditional** — same | stale cover up to 1 h after a restore |
| `uid/playlist-cover/<id>.<ext>` | `upsert:true`, same path every time (`js/app.js:1806`) | **Yes** | **Only after B1-5 versioning** | stale cover up to 1 h, **visible to the owner immediately after their own action** |

### The crate-restore problem, and a safe solution

**Crate-restore (`Main.html:6490-6515`) is the dangerous path.** It re-uploads a backup to `uid/<id>.mp3` with `upsert:true` — the **same path**, different content. With `max-age=3600` the browser may keep serving the pre-restore audio for up to an hour, and the user has just performed a deliberate, destructive, restore action. "Wait an hour" is not an acceptable answer there.

Three options, in order of preference:

1. **Preferred — make restore write new paths (no stale window at all).** Reuse the edit-path convention: generate `rev = Date.now().toString(36)` and write `uid/<id>_<rev>.mp3` instead of `uid/<id>.mp3`. Then update the DB row, then delete the old object. This makes restore identical in shape to a normal edit, which is already proven correct (`Main.html:2140-2155` + the ordered delete at `2119-2136`). **Cost: a few lines. Benefit: crate-restore stops being a mutable-path special case entirely.**
2. **Acceptable fallback — keep the path but bust deliberately.** If option 1 is deferred, restore must explicitly force a cache miss *for the affected track* by re-uploading to a `_<rev>` path *or* by emitting a one-shot version token into that track's in-memory URL. Do **not** simply rely on `refreshPlaylistDetail()` — it re-renders the same URL.
3. **Not acceptable — `immutable` on these paths.** It would strand users on pre-restore audio for up to a year. **Explicitly forbidden.**

**Recommendation: adopt option 1 as part of Batch 1.** It removes the only place where `max-age=3600` could produce a stale-audio bug that a user would reasonably call a correctness failure.

### If option 1 is not adopted

Then `max-age=3600` on `uid/<id>.mp3` / `_cover.jpg` must be **explicitly accepted as a known limitation**: after a crate-restore, the browser may play the previous audio for up to 60 minutes; a hard refresh clears it. That limitation should be documented in the UI or release notes rather than silently absorbed — I am flagging it because "silently accepting stale audio" is exactly what you asked me not to do.

## 10.10 Separate acceptance tests: existing objects vs new uploads

This is the correction I most needed to make. **`cacheControl` is stored per object at upload time.** Changing `caStorageUpload()` changes the header **only for objects uploaded after the change**. The 183 existing objects keep their `no-cache` metadata, and Batch 1 explicitly declines to backfill them. Therefore the two populations will behave **differently**, and testing one tells you nothing about the other.

| Population | Stored metadata | Header the browser will receive | Expected browser behaviour |
|---|---|---|---|
| **183 existing objects** | `no-cache` (unchanged) | `Cache-Control: no-cache` + `ETag` | **Will revalidate**, and without a strong validator may re-download. **Will NOT show `(disk cache)`.** |
| **Objects uploaded after Batch 1** | `max-age=3600` / `immutable` | `Cache-Control: max-age=3600…` | **Should show `(disk cache)` / `304` within the hour.** |

### Test A — existing objects (the 183)

**Do not expect disk caching here.** The only improvements these can show are those from **B1-2** (removing the `?v=` bust) and from the browser's own revalidation behaviour.

```
Setup: pick a track whose audio was uploaded BEFORE Batch 1 (verifiable:
       storage.objects.created_at < deploy time). Do not touch it.
1. Network tab, Disable cache UNCHECKED, filter Media.
2. Play 5 s, pause, reload the page, play again.
3. Record: request count for that URL, status (200 vs 206 vs 304),
   and "Transferred" bytes for the 2nd play.
PASS = the URL is identical across reloads (no ?v= variance) AND the
       2nd play transfers materially less than 2.5 MB, or returns 304.
EXPECTED BEFORE FIX: 2 distinct URLs, ~2.5 MB each => FAIL.
NOTE: a first-load 200 followed by browser revalidation is acceptable
      here; do not treat "no disk cache" on an existing object as a
      Batch 1 failure.
```

### Test B — newly uploaded objects

```
Setup: upload a NEW track after Batch 1. Confirm via SQL that its
       metadata->>'cacheControl' is max-age=3600 (read-only SELECT).
1. Play it once to completion (warms browser cache).
2. Reload. Play again within 1 hour.
PASS = Chrome DevTools shows "(disk cache)" or "(memory cache)"
       with Transferred ≈ 0 bytes for the audio request.
FAIL = a fresh 2.5 MB transfer appears.
```

### Test C — immutability is not accidentally applied to mutable paths

```
Setup: pick a newly uploaded track; edit its COVER only.
1. Note the cover URL before and after the edit.
PASS = the URL CHANGES (new _<rev> path) => old immutable entry is
       harmless because it is a different URL.
FAIL = URL unchanged AND response carries immutable => a user who
       edits again cannot be made to see the new image for up to a year.
```

### Test D — playlist cover replacement (B1-5)

```
1. Owner replaces a playlist cover twice in a row.
PASS = cover visibly changes both times, immediately.
       Old object is gone from storage for the *first* replacement.
FAIL = stale image on screen, OR both old objects still present
       (orphan), OR the new cover 404s (deleted the live object).
```

### Test E — Range integrity (must not regress)

```
curl -s -o /dev/null -D - -H 'Range: bytes=0-1048575' <audio-url>
PASS = HTTP 206, Content-Range: bytes 0-1048575/<total>, Accept-Ranges: bytes
FAIL = 200 with full body, or 416, or missing Content-Range
```

## 10.11 Mutable-object and cleanup fixes — verified findings

### 10.11.1 Playlist cover replacement does **not** delete the previous object (confirmed defect)

Traced the actual call path in `js/app.js:1794-1816`:

1. `handleCoverFile(file)` builds `path = owner_id + '/playlist-cover/' + playlistId + '.' + ext`.
2. `caStorageUpload(path, file, file.type, /* upsert */ true)` — **overwrites the same path**.
3. `playlist_set_cover` RPC writes the same path into `playlists.cover_path`.
4. On success: `refreshPlaylistDetail()`.

Because every replacement writes the **same** path, the old object is destroyed by the upsert — so there is **no orphan when the extension is unchanged**. But there are two real problems:

- **Extension changes orphan a file.** `jpg → png` produces `playlist-cover/<id>.png` while `playlist-cover/<id>.jpg` remains, unreferenced forever. The code has no delete.
- **`removePlaylistCover()` deletes in the wrong order** (`js/app.js:1819-1829`): it calls `caStorageDelete(path)` **first**, then the RPC. If the RPC fails, the database still points at a **deleted object** → the playlist renders a broken cover with no path to recovery. **The DB update must precede the delete.**

Compare with the **crate edit path**, which is already correct: upload new unique path → `PATCH` row (`Main.html:2108-2117`) → *then* delete old objects, gated on a reference check (`Main.html:2119-2136`), and it reverts on failure. That is the pattern the playlist path should follow.

### 10.11.2 Corrected Change 4 (playlist cover: versioned path, DB-first, failure-safe)

```js
// js/app.js — handleCoverFile()
var ext = /png/i.test(file.type) ? 'png' : 'jpg';
- var path = detailPlaylist.owner_id + '/playlist-cover/' + detailPlaylist.id + '.' + ext;
+ var rev  = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
+ var path = detailPlaylist.owner_id + '/playlist-cover/' + detailPlaylist.id + '_' + rev + '.' + ext;
+ var previousPath = detailPlaylist.cover_path || '';

  caStorageUpload(path, file, file.type, true, 'public, max-age=31536000, immutable')
    .then(function () {
      return caApiCall('/rest/v1/rpc/playlist_set_cover', 'POST',
        { p_playlist_id: detailPlaylist.id, p_cover_path: path });
    })
    .then(function () {
      detailPlaylist.cover_path = path;
      showToast('Cover playlist diperbarui ✓');
      coverDialog.close();
      refreshPlaylistDetail();
+     // DB now points at the new object; the old one is safe to remove.
+     if (previousPath && previousPath !== path) {
+       caStorageDelete(previousPath).catch(function () { /* orphan is recoverable; a 404 cover is not */ });
+     }
    })
    .catch(function (err) {
-     caStorageDelete(path).catch(function () { });
+     // Only delete the upload we just made; never touch previousPath.
+     caStorageDelete(path).catch(function () { });
      $('pl-cover-error').textContent = 'Gagal menyimpan cover: ' + (err.message || err);
    });
```

```js
// js/app.js — removePlaylistCover()  (order inverted)
  function removePlaylistCover() {
    if (!detailPlaylist) return;
    var path = detailPlaylist.cover_path;
-   if (path) { caStorageDelete(path).catch(function () { }); }
    caApiCall('/rest/v1/rpc/playlist_set_cover', 'POST', { p_playlist_id: detailPlaylist.id, p_cover_path: '' }).then(function () {
      detailPlaylist.cover_path = null;
      showToast('Cover dihapus');
      coverDialog.close();
      refreshPlaylistDetail();
+     if (path) { caStorageDelete(path).catch(function () { }); }
    }).catch(function (err) { $('pl-cover-error').textContent = 'Gagal menghapus cover: ' + (err.message || err); });
  }
```

**Ordering rationale (applies to both):** an orphaned object costs bytes (and a cleanup chore); a database row pointing at a deleted object costs a **broken UI that the user cannot fix from the app**. Always prefer the orphan. This is also why the delete is fire-and-forget and the failure is swallowed.

### 10.11.3 Revision-token uniqueness and persistence (verified)

| Question | Answer | Evidence |
|---|---|---|
| Are `_<rev>` tokens unique? | **Yes.** `rev = Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,6)` → millisecond timestamp + 4 random base-36 chars (~1.7 M combinations per ms). Collision risk negligible. | `Main.html:2080` |
| Is the token **persisted**? | **Yes** — it is part of the stored object name, written into `crate_tracks.audio_path` / `cover_path` by the `PATCH` at `Main.html:2108-2117`. The URL is therefore stable per version and derived from the row, not from a clock at render time. | code |
| Does the old object get removed? | **Yes**, but only after the `PATCH` succeeds and only if no `songs` row still references it (`caSongsReferencedObjectPaths`, `Main.html:2119-2136`). | code |
| Is `updated_at` reliable as a version token? | **Yes, with a caveat — and only for `crate_tracks`.** A `BEFORE UPDATE … FOR EACH ROW` trigger `crate_tracks_touch_updated_at` exists (verified live in `pg_trigger`), but it is **not present in any repo migration**. `songs_touch_updated_at`/`touch_updated_at()` *is* in `docs/sql/chiroot_song_sharing.sql:60-62`. | live `pg_trigger`, repo grep |
| Does `playlist_set_cover` bump `updated_at`? | **Yes** — both branches of the RPC `set … updated_at = now()`. | `…collaborative_playlists.sql:552, 561` |
| Is `songs.updated_at` bumped on publish/unpublish? | **Yes**, via `songs_touch_updated_at`. | `docs/sql:60-62` |

**Consequence for Change 3:** replacing `Date.now()` with `?v=<updated_at>` is **safe only on `crate_tracks`**, and only because the trigger exists there. On any table without the trigger it would silently produce a URL that never changes after an edit. **A safer formulation that avoids the whole question:** drop the `?v=` token from the edit path entirely, because the edit path already writes a **new unique filename** (`_<rev>`) — the URL changes by construction. The bust is redundant there and can simply be removed. That is what §10.12 Change 3 now specifies.

**Also worth recording:** `crate_tracks_touch_updated_at` existing in production but in no migration means the repo cannot be used to rebuild the schema faithfully. Not an egress issue, but it is a deployment hazard worth a separate ticket.

## 10.12 Corrected exact diffs (NOT implemented)

Nothing below has been applied. No file has been modified except this document.

### Change 1 — `caStorageUpload` accepts and sends a cache policy
**File:** `Main.html`, line **1536**. Three header insertions (POST, PUT retry, final POST retry), one new optional parameter.

```diff
-async function caStorageUpload(path, blob, contentType, upsert) {
+async function caStorageUpload(path, blob, contentType, upsert, cacheControl) {
   const url = caBase() + '/storage/v1/object/' + CHIROOT_CRATE_BUCKET + '/' + path;
   const wantUpsert = upsert === true;
+  const cacheHeader = cacheControl || 'max-age=3600';
   let res = await caFetch(url, {
     method: 'POST',
-    headers: { 'Content-Type': contentType, 'x-upsert': wantUpsert ? 'true' : 'false' },
+    headers: { 'Content-Type': contentType, 'x-upsert': wantUpsert ? 'true' : 'false', 'Cache-Control': cacheHeader },
     body: blob
   });
```
…the same `'Cache-Control': cacheHeader` addition in the `PUT` branch and the final `POST` branch inside the function. **Default `max-age=3600` means an omitted argument is safe, not unbounded.**

### Change 2 — call sites pass an explicit policy (reconciled with Change 4)

| File:line | Call | Argument | Why |
|---|---|---|---|
| `Main.html:2034` | audio upload (`uid/<id>.mp3`) | `'max-age=3600'` | mutable via crate-restore |
| `Main.html:2035` | cover upload (`uid/<id>_cover.jpg`) | `'max-age=3600'` | mutable via crate-restore |
| `Main.html:2093/2094` | edit-path (`_<rev>`) | `'public, max-age=31536000, immutable'` | unique path |
| `Main.html:2864` | avatar (`avatar-<ts>-<rand>`) | `'public, max-age=31536000, immutable'` | unique path |
| `Main.html:6507/6512` | crate-restore | see Change 6 — **after** that change these become `_<rev>` paths and take `immutable` | |
| `js/app.js:1806` | playlist cover | `'public, max-age=31536000, immutable'` — **only together with Change 4** | unique once versioned |

**Consistency note (your item 6):** playlist covers appear in three places and must agree. In §10.8/B1-5, Change 2 and Change 4 the policy is now identical: *versioned path + `immutable`*. If Change 4 is **not** adopted, `js/app.js:1806` must stay at `'max-age=3600'` instead — shipping `immutable` on an unversioned playlist-cover path is a **year-long stale-cover bug**. The two changes are a package and must not be split.

### Change 3 — stop busting read paths; drop the redundant edit-path bust

```diff
- // Main.html:2012-2013, inside caFetchCrate()
- if (t.src && t._audioPath) t.src = caBustUrl(t.src);
- if (t.cover && t._coverPath) t.cover = caBustUrl(t.cover);
```
```diff
- // Main.html:4573, inside setAudioSource()
- const busted = typeof caBustUrl === 'function' ? caBustUrl(src) : src;
+ const busted = src;
```
```diff
  // Main.html:2144-2145 and 2154-2155, post-edit
- if (audioBlob && mapped.src) mapped.src = caBustUrl(mapped.src);
- if (coverBlob && mapped.cover) mapped.cover = caBustUrl(mapped.cover);
+ // no bust needed: the edit path already wrote a new, unique _<rev> filename
+ if (audioBlob && mapped.src) mapped.src = mapped.src;
```
**Rationale:** the edit path's URL already changes because the filename changes (`Main.html:2083-2088`). The `?v=` token was redundant *and* it depended on `updated_at` being trustworthy. Removing both the read-path busts and the redundant edit-path bust eliminates the dependency on `caBustUrl()` almost entirely. `caBustUrl()` itself can remain in the file, unused by these paths, for any future need.

**If you prefer to keep a token on the edit path**, then it must be `?v=<crate_tracks.updated_at>`, **not** `Date.now()` — and note §10.11.3: that trigger exists in production but in no migration, so this is the less-reproducible option.

### Change 4 — playlist cover: versioned path, DB-first, failure-safe
See the full diff in **§10.11.2**. Must ship **with** Change 2's `immutable` argument, or not at all.

### Change 5 — resize playlist covers
```diff
  // js/app.js, inside handleCoverFile()
- caStorageUpload(path, file, file.type, true)
+ imageBlobToJpegBlob(file, 600).then(function (small) {
+   return caStorageUpload(path, small, 'image/jpeg', true, 'public, max-age=31536000, immutable');
+ })
```
Note: after resizing, the stored type is always `image/jpeg`, so the `ext`-based path should become fixed `.jpg` — which also removes the `jpg → png` orphan case from §10.11.1 entirely. Requires `imageBlobToJpegBlob` to be reachable from `js/app.js` (it currently lives in `Main.html:5503`; expose it on `window` or duplicate the helper).

### Change 6 — crate-restore writes new paths (removes the stale-audio risk)
**File:** `Main.html:6505-6515`. Replace the in-place upsert with the edit-path convention.

```diff
- const audioPath = uid + '/' + id + '.mp3';
- await caStorageUpload(audioPath, new Blob([audioBytes], { type: 'audio/mpeg' }), 'audio/mpeg', true);
+ const rev = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
+ const audioPath = uid + '/' + id + '_' + rev + '.mp3';
+ await caStorageUpload(audioPath, new Blob([audioBytes], { type: 'audio/mpeg' }), 'audio/mpeg', false, 'public, max-age=31536000, immutable');
```
…and the same for `coverPath`. Then, after the `crate_tracks` row is inserted/updated, delete the previously referenced objects subject to the existing reference check. **This is the change that lets crate-restore carry `immutable` safely and removes the only user-visible stale-audio path.** If Change 6 is not adopted, crate-restore keeps `max-age=3600` and the 60-minute limitation in §10.9 must be documented.

### Change 7 — single-flight `caFetchCrate`
`Main.html:2007` — memoise the in-flight promise with a short TTL; add `caFetchCrate.invalidate()`, called from `caCrateAdd`/`caCrateUpdate`/`caCrateDelete`. **Must be invalidated on crate-restore too** (`Main.html:6490`).

### Change 8 — single-shot patch-notes scheduling
`Main.html:1268-1272` — keep exactly one of the two scheduling branches.

### Change 9 — explicit `crate_tracks` columns
`Main.html:2009` — replace `select=*` with: `id,title,artist,label_color,vinyl_color,audio_path,audio_url,cover_path,position,created_at,updated_at`.

## 10.13 Risk table (consolidated)

| # | Risk | Trigger | Likelihood | Impact | Mitigation | Residual |
|---|---|---|---|---|---|---|
| R1 | **Stale audio after crate-restore** | restore overwrites `uid/<id>.mp3` in place; browser holds 1 h cache | **High if Change 6 not adopted** | User hears pre-restore audio, believes restore failed | **Change 6** (new `_<rev>` paths) | **None after Change 6**; 1 h window if deferred |
| R2 | **Stale cover after crate-restore** | same path, `upsert:true` | High if Change 6 not adopted | Old artwork shown | Change 6 | None after Change 6 |
| R3 | **Stale playlist cover (owner's own action)** | replace cover, same path | **Certain without Change 4** | Owner replaces cover and still sees the old one for up to 1 h — looks broken | **Change 4** versioning + `immutable` | None |
| R4 | **`immutable` shipped without versioning** | Change 2 applied, Change 4 **not** applied | Medium (easy to split) | Stale cover for **up to 1 year**, unpurgeable | Treat Changes 2+4 as one unit; add a code comment | None if paired |
| R5 | **Orphaned playlist-cover object** | extension change `jpg → png` | Low | Small permanent storage/egress leak | Change 4 deletes `previousPath`; Change 5 fixes ext to `.jpg` | Low |
| R6 | **Broken playlist cover (404)** | `removePlaylistCover` deletes before RPC, RPC fails | **Certain on RPC failure today** | Cover 404s permanently; unrecoverable from UI | Invert order (§10.11.2) | None |
| R7 | **Existing 183 objects still `no-cache`** | no backfill | **Certain** | Test A will not show disk cache; someone may read this as "the fix failed" | §10.10 separates the two test populations | Accepted, documented |
| R8 | **Batch 1 credited with fixing 8.71 GB** | over-claiming | Medium | Misleading report | §10.8 "What Batch 1 does not claim"; §10.14 | None |
| R9 | **Range behaviour regressed by a future change** | someone "optimises" streaming | Low | Seeking breaks or full-file redownloads | Test E; treat as a hard constraint | None |
| R10 | **Seek-amplified egress not addressed** | user scrubs/loops short segments | Ongoing | Unbounded *per-request* multiples of file size | Not solved by Batch 1; browser cache helps | **Open** |
| R11 | **Schema drift** (`crate_tracks_touch_updated_at` in prod, absent from migrations) | repo used to rebuild schema | Medium | A rebuilt environment lacks the trigger | Separate ticket; Change 3 avoids depending on it | **Open** |
| R12 | **Attribution wrong** (8.71 GB not Chiroot's) | All-Projects scope | Unknown | Whole exercise mis-prioritised | §10.14 dashboard screenshot | **Open** |

## 10.14 Final implementation recommendation

### My recommendation

**Approve Batch 1, but as a re-cut two-part release — and do not expect it to explain 8.71 GB.**

**Part 1 — the correctness fixes (merge first, no caching change).**
- **Change 4** (playlist cover: DB-first ordering, versioned path, failure-safe delete)
- **Change 6** (crate-restore writes new `_<rev>` paths)
- **Change 8** (single-shot patch-notes), **Change 7** (single-flight crate), **Change 9** (explicit columns)

These are defects found during the audit — a broken-cover path, an orphan path, and a stale-audio path. They should not wait for the egress question, and **they carry no caching risk at all** because nothing in Part 1 changes a `Cache-Control` header.

**Part 2 — the caching changes (merge only after Part 1 is verified).**
- **Change 1 + 2 + 3**, as one atomic unit: send an explicit `Cache-Control` (new objects only), stop busting read paths, drop the now-redundant edit-path bust.
- **Change 5** (resize covers) rides along.

Only after both parts: run **Test A and Test B separately** (§10.10) and the §10.6 catalogue sampling, then compare a HAR capture before/after.

### Why this order matters

Change 3 removes the `?v=` bust for **all** objects immediately. That is a behaviour change affecting user media with no header change to fall back on — so it must land with Change 1 so new objects have a reason to be reused. And it must land **after** Change 6, otherwise crate-restore becomes a stale-audio path the moment `max-age=3600` starts being respected.

### What I will not claim

- I will **not** claim Batch 1 reduces 8.71 GB, in whole or in part. That figure is **All Projects** until you provide the Chiroot-only measurement.
- I will **not** claim a GB saving from Part 2 until Test B shows a disk-cache hit and a HAR provides before/after byte totals.
- I will **not** claim the HIT observation generalises to the catalogue (n=1 audio object — §10.2.1).

### The one thing that would most change this plan

**Usage → Cached Egress with the project selector set to `Chiroot`.** If Chiroot's own cached egress is a small fraction of 8.71 GB, Part 2 is **hygiene, not a fix**, and Part 1 is the only urgent work. At the measured listening level (2.7 h/day, 89 plays/month by `play_events`) that is a genuinely plausible outcome, and it should be checked before anyone describes this work as an egress fix.

### Standing constraints I will preserve in any implementation

- Native HTTP Range support untouched (`206`, `Content-Range`, `Accept-Ranges`).
- No `immutable` on any path that can be overwritten.
- No metadata backfill of existing objects.
- No change to bucket privacy, RLS, or signed-URL behaviour.
- No deletion of `audio-proxy` (still gated on 7 days of invocation evidence, §9.7).
- No merge or deploy without explicit approval.

---

# 11. PART 1 — IMPLEMENTATION STATUS (2026-12-07)

> **Status label: IMPLEMENTED, NOT COMMITTED, NOT DEPLOYED.**
> This section is an append-only status record. **No earlier finding in §0–§10 has been rewritten, softened, or withdrawn here.** Where an earlier section reads as a proposal, it remains the audit's historical reasoning; this section states what was actually built and where it diverges.

## 11.1 Scope that was approved

Part 1 only — the correctness fixes. Part 2 (all caching/header work) was explicitly **not** approved and **not** implemented.

| Change | Title | Status |
|---|---|---|
| **Change 4** | Playlist cover: DB-first ordering, revisioned path, failure-safe delete | **Implemented** |
| **Change 6** | Crate restore writes revisioned media paths | **Implemented** |
| **Change 7** | Single-flight `caFetchCrate` + `invalidate()` | **Implemented** |
| **Change 8** | Single-shot patch-notes fetch | **No production change** — the guard already existed in `ec2b971`; a regression test was added instead |
| **Change 9** | `select=*` → explicit columns | **DEFERRED** (user decision; not started) |
| **Change 1, 2, 3, 5** | `cacheControl` / `Cache-Control` / `caBustUrl` removal / cover resize | **NOT IMPLEMENTED — Part 2** |

## 11.2 What was implemented, precisely

### Change 4 — `js/app.js`
- `handleCoverFile()` now writes `…/playlist-cover/<id>_<rev>.<ext>`, where `rev = Date.now().toString(36) + Math.random().toString(36).slice(2,6)` — the same convention `caCrateUpdate` already used (`Main.html:2080`).
- `previousPath` is captured **before** the upload.
- On success (after the RPC resolves) the **previous** object is deleted, fire-and-forget.
- On failure only the just-uploaded object is deleted, gated by a `dbUpdated` flag so a post-RPC render error cannot delete the newly-referenced cover.
- `removePlaylistCover()` order inverted: **RPC first, delete second.** Previously a failed RPC left the row pointing at a deleted object (permanent broken cover).

### Change 6 — `Main.html`, `cbImportCrateZip()`
- Audio and cover paths are revisioned: `uid/<safeId>_<rev>.mp3` and `uid/<safeId>_<rev>_cover.jpg`.
- Uploads pass `upsert:false`.

### Change 7 — `Main.html`, `caFetchCrate()`
- Shares one in-flight promise with a **2 s** freshness window (boot dedupe, not a data cache).
- `caFetchCrate.invalidate()` clears it.
- Failed fetches are never cached.
- Settlement is token-guarded (`if (current === mine)`), so an older request that settles late cannot clobber a newer one's state.

## 11.3 The five invalidation points

| # | Function | Placement |
|---|---|---|
| 1 | `caCrateAdd` | after a resolved `POST`, before `return` |
| 2 | `caCrateUpdate` | inside `try`, after a resolved `PATCH` |
| 3 | `caCrateDelete` | after `DELETE`, before storage cleanup |
| 4 | `caCrateReset` | after the loop |
| 5 | `cbImportCrateZip` | after the loop, before `loadPlaylist()` |

All five sit **after** the mutation resolves; none is inside a `catch`, so a failed mutation correctly does not invalidate.

## 11.4 Restore orphan cleanup — behaviour added beyond the written plan

This is **new behaviour not described in §10.12 Change 6**, added during implementation because the plan's "avoid orphaned files if an operation fails" requirement was not met by the revisioned path alone.

| Situation | Behaviour |
|---|---|
| Audio upload succeeds, cover upload fails | Inner `catch` sets the row's `cover_path` to `null`; the row is still inserted. `coverPathForCleanup` was assigned **before** the attempt so a partially-written cover is still reclaimable if the insert then fails. |
| Both uploads succeed, `crate_tracks` insert fails | Both objects from that iteration are deleted. `rowInserted` stays false. |
| Any failure | Cleanup only ever touches objects created by **that** iteration. No variable used for deletion is ever read from the database or the backup manifest. |
| Insert succeeds | `rowInserted` gates cleanup off entirely. |

Also fixed: `pos++` moved to **after** a confirmed insert, so a failed attempt no longer burns a position slot (previously produced gaps).

## 11.5 Known limitations, stated plainly

- **`upsert:false` is not a collision guard.** `caStorageUpload()` retries with PUT-on-upsert on `400/403/409` or "already exists", so a genuine path collision would still overwrite. What makes the revisioned paths safe is the uniqueness of the revision token, not the `upsert` argument. The in-code comment says this explicitly; the upload helper itself was **not** modified.
- **Deferred:** Change 9 (`select=*`). The live `crate_tracks` table has 16 columns; `caMapCrateRow` reads 7. The unread four (`album`, `genre`, `source_type`, `youtube_id`) are not read anywhere in `Main.html` or `js/*.js`, but an explicit `select=` list depends on column-level RLS grants that were not verified. Left alone deliberately.
- **Pre-existing inconsistency, not introduced here:** `caCrateUpdate` `PATCH`es `crate_tracks` but never re-`PATCH`es `songs`, so a published song's `songs.updated_at` does not track an edit to its crate audio. Recorded in §10.11.3.
- **Orphan risk that remains:** if the browser is closed between a successful upload and the insert, the objects stay orphaned. Cleanup is in-process only; there is no server-side sweep.

## 11.6 What this section does NOT claim

- It does **not** claim any reduction in the 8.71 GB figure. That figure is still **All Projects** and still unattributed (§10.4, §10.14).
- It does **not** claim any caching improvement. No `Cache-Control`, `cacheControl`, `immutable`, `max-age`, or `caBustUrl` change was made. The 183 existing objects keep `no-cache`; **no backfill was performed.**
- It does **not** supersede the §10.10 acceptance-test split between existing and newly uploaded objects — that test protocol is unchanged and still not run.

## 11.7 Verification performed

| Check | Result |
|---|---|
| `python3 scripts/check_static.py` | OK — 9 HTML, 14 JS, assets, manifest |
| Inline `<script>` syntax (`node --check`, 10 blocks) | 0 failed |
| `node --test tests/*.test.js` | 144 pass / 0 fail (117 pre-existing + 27 new) |
| `python3 -m unittest discover -s tests` | 3 pass |
| `git diff --check` | clean |

The 27 new tests were also run against the pre-change tree (`HEAD`): **18 fail there**, confirming they pin real behaviour rather than restating it.

## 11.8 Changed files

- `Main.html` — modified (Change 6, Change 7 + invalidation points, restore cleanup)
- `js/app.js` — modified (Change 4)
- `tests/part1-correctness.test.js` — new
- `docs/EGRESS_AUDIT.md` — this document (kept in a **separate** commit from the code)

No change to: bucket settings, Storage metadata of existing objects, RLS policies, database schema, migrations, Edge Functions, or any `Cache-Control`/CDN behaviour.
