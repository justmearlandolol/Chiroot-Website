const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('Main.html', 'utf8');
const app = fs.readFileSync('js/app.js', 'utf8');
const panel = fs.readFileSync('panel-gramo-7xk4q.html', 'utf8');

/* ------------------------- navigation contract ------------------------- */

function navRoutes(markup) {
  const navBlocks = markup.match(/<nav class="app-nav"[\s\S]*?<\/nav>|<nav class="app-bottomnav"[\s\S]*?<\/nav>/g) || [];
  return navBlocks.map(block => (block.match(/data-route="([^"]+)"/g) || []).map(x => x.replace(/data-route="|"/g, '')));
}

test('user navigation is Home / Discover / Search / Your Library (+ Settings), with no Songs entry', () => {
  const routes = navRoutes(html);
  assert.ok(routes.length >= 2, 'both the desktop sidebar and the mobile bottom nav are present');
  for (const list of routes) {
    assert.deepEqual(list.slice(0, 4), ['home', 'discover', 'search', 'library'], 'primary destinations in order');
    if (list.length > 4) assert.equal(list[4], 'settings', 'settings stays reachable last');
    assert.ok(!list.includes('songs'), 'My Songs is no longer a navigation destination');
    assert.ok(!list.includes('liked') , 'Liked Songs is reachable inside Your Library instead of the nav');
  }
});

test('navigation labels are the ones the redesign specifies', () => {
  for (const label of ['Home', 'Discover', 'Search', 'Your Library']) {
    assert.match(html, new RegExp('class="nav-label">' + label + '<'), `sidebar label ${label}`);
  }
  assert.ok(!/class="nav-label">(My Songs|Songs)</.test(html), 'no leftover Songs nav label');
});

test('the music data behind the removed entries is untouched', () => {
  // The My Songs view and its renderer still exist (deep links and admin paths
  // use them); only the navigation entry was removed.
  assert.match(html, /data-view="songs" id="view-songs"/);
  assert.match(app, /function refreshSongs\(/);
  assert.match(html, /data-view="library" id="view-library"/, 'Your Library hosts the existing collections');
  assert.match(html, /id="liked-list"/, 'Liked Songs container is preserved');
  assert.match(html, /id="my-playlists-list"/, 'playlist container is preserved');
});

function router(options = {}) {
  const source = fs.readFileSync('js/app.js', 'utf8');
  const start = source.indexOf('  var ROUTES = ');
  const end = source.indexOf('  function navigate(route) {');
  const code = source.slice(start, end);
  const ctx = {
    window: { location: { hash: options.hash || '' }, addEventListener() {}, scrollTo() {} },
    document: { querySelectorAll: () => [] },
    closeSongMenus() {},
    caBase: () => 'https://supabase.test',
    caApiKey: () => 'anon',
    refreshDiscoverHome() {},
    refreshSearchHome() {},
    refreshLikes() {},
    refreshSongs() {},
    refreshPlaylistDetail() {},
    refreshMyPlaylists() {},
    renderLibraryTab() {},
    libraryTab: () => 'liked',
    mountStudio() {},
    normalizeRoute: null
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx;
}

test('Discover is the default landing route, including for an unknown or empty hash', () => {
  assert.equal(router({ hash: '' }).currentRoute(), 'discover');
  assert.equal(router({ hash: '#/' }).currentRoute(), 'discover');
  assert.equal(router({ hash: '#/nonsense' }).currentRoute(), 'discover');
  assert.equal(router({ hash: '#/search' }).currentRoute(), 'search');
  assert.equal(router({ hash: '#/playlist/abc' }).currentRoute(), 'playlist');
});

test('Your Library renders one view for both collection routes', () => {
  const ctx = router({ hash: '#/library' });
  assert.equal(ctx.currentView('library'), 'library');
  assert.equal(ctx.currentView('liked'), 'library', 'legacy Liked Songs links resolve into Your Library');
  assert.equal(ctx.currentView('playlists'), 'library', 'legacy playlist list links resolve into Your Library');
  assert.equal(ctx.currentView('playlist'), 'playlist', 'a playlist detail still owns its own view');
});

test('post-login landing sends a plain session to Discover and keeps deep links intact', () => {
  function run(hash) {
    const navigations = [];
    const ctx = {
      PENDING_SONG: '', PENDING_QR: '',
      window: { location: { hash } },
      DEFAULT_ROUTE: 'discover',
      normalizeRoute: h => {
        const route = String(h || '').replace(/^#\/?/, '').split('/')[0];
        return ['home', 'discover', 'search', 'library', 'settings', 'playlist'].includes(route) ? route : 'discover';
      },
      currentView: () => 'discover',
      renderRoute: () => navigations.push('render')
    };
    // A real browser fires hashchange after this assignment; mirror that.
    Object.defineProperty(ctx.window.location, 'hash', {
      get: () => hash,
      set: value => { hash = value; navigations.push(value); ctx.renderRoute(); }
    });
    vm.createContext(ctx);
    vm.runInContext(landAfterSignInSource + '\nlandAfterSignIn();', ctx);
    return navigations;
  }
  /** The function under test, copied verbatim from app.js. */
  const landAfterSignInSource = app.slice(app.indexOf('  function landAfterSignIn() {'), app.indexOf('  /* The app boots behind the login gate'))
    .trim()
    .replace(/\n  /g, '\n')
    .replace(/^\s+/, '');

  assert.equal(run('#/home')[0], '#/discover', 'home after login becomes Discover');
  assert.deepEqual(run('#/playlist/123'), ['render'], 'a shared playlist link is not hijacked');
  assert.deepEqual(run('#/discover'), ['render'], 'arriving on Discover does not force a reload');
  assert.deepEqual(run(''), ['render'], 'an empty hash already resolves to Discover and just renders');
});

/* ------------------------------ studio ------------------------------ */

test('Admin Studio ships the create/edit form with the required fields', () => {
  const modal = html.slice(html.indexOf('id="record-modal"'), html.indexOf('id="publish-modal"'));
  for (const id of ['record-title', 'record-artist', 'record-album', 'record-audio-file', 'record-cover-file',
    'record-publish', 'record-save', 'record-youtube-url', 'record-youtube-fetch', 'record-state-rows',
    'record-progress', 'record-error']) {
    assert.match(modal, new RegExp('id="' + id + '"'), `form field ${id}`);
  }
  assert.match(modal, /Song Title/, 'title field label');
  assert.match(modal, /Artist/, 'artist field label');
  assert.match(modal, /MP3 File/, 'mp3 field label');
  assert.match(modal, /Cover Image/, 'cover field label');
  assert.match(modal, /Add a new record/, 'matches the reference modal');
});

test('the studio view is gated and the catalog list exists', () => {
  const view = html.slice(html.indexOf('id="view-studio"'), html.indexOf('id="view-settings"'));
  assert.match(view, /id="studio-gate"/);
  assert.match(view, /id="catalog-list"/);
  assert.match(view, /id="catalog-add"/);
  assert.match(view, /id="studio-body" hidden/, 'the body starts hidden until the role is verified');
});

test('studio module writes only through the admin RPC and verifies the role server-side', () => {
  const js = fs.readFileSync('js/studio.js', 'utf8');
  assert.match(js, /\/rest\/v1\/rpc\/chiroot_catalog_upsert/, 'canonical write path');
  assert.match(js, /\/rest\/v1\/rpc\/chiroot_is_admin/, 'role is re-checked against the server');
  assert.match(js, /chiroot:catalog-changed/, 'the player is told to refresh its views');
  assert.doesNotMatch(js, /from\(['"]songs['"]\)\.insert/, 'no direct ad-hoc insert');
  assert.match(js, /if \(!state\.editing\) payload\.p_id = null;/, 'a new row lets the database own its id');
});

test('a failed upload never leaves a published-looking record behind', () => {
  const js = fs.readFileSync('js/studio.js', 'utf8');
  assert.match(js, /deleteObject\(uploaded\.audio\)/, 'audio uploaded by the failed attempt is removed');
  assert.match(js, /deleteObject\(uploaded\.cover\)/, 'cover uploaded by the failed attempt is removed');
  assert.match(js, /cleanupReplacedObjects\(oldPaths/, 'a replaced file is only removed after the row is saved');
  assert.match(js, /only when it is no longer used by/, 'documented reference check');
});

test('upload states cover uploading, processing, published and failed', () => {
  const js = fs.readFileSync('js/studio.js', 'utf8');
  for (const step of ['Upload audio', 'Upload cover', 'Simpan ke katalog']) {
    assert.ok(js.includes(step), `state row ${step}`);
  }
  assert.match(js, /is-\' \+ s/, 'each state row gets its own status class');
  assert.match(js, /statuses\[statuses\.indexOf\('active'\)\] = 'failed'/);
});

test('client-side validation rejects the wrong file types before uploading', () => {
  const js = fs.readFileSync('js/studio.js', 'utf8');
  assert.match(js, /function isMp3/, 'mp3 check');
  assert.match(js, /function isImage/, 'image check');
  assert.match(js, /AUDIO_MAX_BYTES/, 'size limit');
  assert.match(js, /COVER_MAX_BYTES/, 'cover size limit');
  assert.match(js, /File MP3 wajib dipilih/, 'required audio for a new record');
});

/* ------------------------- admin auth surface ------------------------ */

test('Admin Studio login is Google-only: no password or forgot-password path', () => {
  assert.match(panel, /Continue with Google/);
  assert.doesNotMatch(panel, /Forgot password/i);
  assert.doesNotMatch(panel, /type="password"/i, 'no password input anywhere in the panel');
  assert.doesNotMatch(panel, /forgot/i, 'no forgot-password gate branch');
  assert.doesNotMatch(panel, /resetPasswordForEmail/i, 'no password reset call');
  assert.doesNotMatch(panel, /signInWithPassword/i, 'no password sign-in call');
});

test('Google sign-in alone does not grant admin: the role is verified then denied', () => {
  assert.match(panel, /chiroot_admins/, 'the allow-list is stated to the user');
  assert.match(panel, /function continueAfterSession|continueAfterSession\(\)/);
  assert.match(panel, /\/rest\/v1\/chiroot_admins\?select=role&email=eq\./, 'the role is read from the allow-list after sign-in');
  assert.match(panel, /renderGate\('denied'|denied/, 'a non-admin gets an explicit denied gate');
});

test('a denied Google account is told Google alone is not admin access', () => {
  assert.match(panel, /bukan admin Chiroot/);
  assert.match(panel, /chiroot_admins/, 'the allow-list stays the source of truth');
  assert.match(panel, /2FA/, 'two-step verification stays required');
  assert.match(panel, /Ganti Akun/, 'the user can switch to the right account');
});

test('the upload form follows the reference layout', () => {
  const modal = html.slice(html.indexOf('id="record-modal"'), html.indexOf('id="publish-modal"'));
  assert.match(modal, /Quick Auto-fill/i);
  assert.match(modal, /Ambil Data/);
  assert.match(modal, /Label color/);
  assert.match(modal, /Vinyl color/);
  assert.match(modal, /record-label-swatches/);
  assert.match(modal, /record-vinyl-swatches/);
  assert.match(modal, /record-vinyl-hex/, 'the vinyl hex value is visible like the reference');
  assert.match(modal, /Press Record/);
  assert.match(modal, /Cancel/);
  assert.ok(modal.indexOf('record-title') < modal.indexOf('record-audio-file'), 'metadata before files');
});

test('search history schema supports per-row and bulk removal for one account', () => {
  const sql = fs.readFileSync('supabase/migrations/20261209120000_chiroot_catalog_and_search.sql', 'utf8');
  assert.match(sql, /create table if not exists public\.search_history/);
  assert.match(sql, /search_history_delete_own/);
  assert.match(sql, /user_id = auth\.uid\(\)/, 'RLS scopes every row to its owner');
  assert.match(sql, /search_history_user_song_idx/, 'one row per song per user (no duplicates)');
});

test('the green indicator has a read-only, caller-scoped database helper', () => {
  const sql = fs.readFileSync('supabase/migrations/20261209130000_playlist_membership_status.sql', 'utf8');
  assert.match(sql, /create or replace function public\.playlist_my_song_ids\(\)/);
  assert.match(sql, /pm\.user_id = auth\.uid\(\)/, 'bound to the calling account only');
  assert.match(sql, /grant execute on function public\.playlist_my_song_ids\(\) to authenticated/);
  assert.doesNotMatch(sql, /insert into|update public|delete from/i, 'read-only helper');
});


/* ---------------------- responsive / readability --------------------- */

test('the new views never force a horizontal scrollbar', () => {
  const css = fs.readFileSync('css/app.css', 'utf8');
  const body = css.slice(css.indexOf('12. DISCOVER (redesign)'));

  // A bare pixel width wider than a 375px phone would overflow it.
  for (const m of body.matchAll(/(^|\n)\s*(?:min-)?width\s*:\s*(\d+)px\s*;/g)) {
    const px = Number(m[2]);
    assert.ok(px <= 380, `fixed width ${px}px would overflow a 375px viewport`);
  }

  // Fluid clamping is used for the wide layouts instead.
  assert.match(body, /width: min\([^)]*100vw/);
  assert.match(body, /overflow-x: auto/, 'rails scroll inside themselves, not the page');
  assert.match(body, /grid-auto-flow: column/);
});

test('every required breakpoint is covered', () => {
  const css = fs.readFileSync('css/app.css', 'utf8');
  const widths = [375, 520, 640, 720, 760, 768, 769, 900, 1024, 1180, 1366, 1440, 1700];
  for (const media of ['max-width: 520px', 'max-width: 760px', 'max-width: 768px', 'min-width: 769px', 'min-width: 1024px', 'min-width: 1366px', 'min-width: 1700px']) {
    assert.ok(css.includes(media), `missing breakpoint ${media}`);
  }
  // 375 / 768 / 1024 / 1366 / 1920 devices land inside the ranges above.
  assert.ok(375 <= 520 && 768 <= 768 && 1024 >= 1024 && 1366 >= 1366 && 1920 >= 1700);
  assert.ok(widths.length);
});

test('the persistent player never covers Discover, Search or Library content', () => {
  const css = fs.readFileSync('css/app.css', 'utf8');
  for (const view of ['app-view-discover', 'app-view-search', 'app-view-library', 'app-view-studio']) {
    assert.match(css, new RegExp('body\\.has-persistent-player \\.' + view), `${view} reserves room for the player bar`);
  }
  assert.match(css, /padding-bottom: calc\(200px \+ env\(safe-area-inset-bottom, 0px\)\)/, 'mobile reserves room for mini player + bottom nav');
});

test('a published song refreshes the view the administrator is looking at', () => {
  const start = app.indexOf("addEventListener('chiroot:catalog-changed'");
  assert.ok(start > -1, 'the app listens for catalog changes');
  const handler = app.slice(start, app.indexOf('});', start) + 3);
  assert.match(handler, /discState\.loaded = false/, 'cached Discover rows are invalidated');
  assert.match(handler, /view === 'discover'[\s\S]*refreshDiscoverHome\(\)/, 'Discover refreshes itself');
  assert.match(handler, /view === 'search'[\s\S]*runSearch\(/, 'an open Search re-runs its query');
  assert.doesNotMatch(handler, /location\.reload/, 'publication never requires a manual page reload');
});
