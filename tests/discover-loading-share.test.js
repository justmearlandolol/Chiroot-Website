const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const app = fs.readFileSync('js/app.js', 'utf8');
const html = fs.readFileSync('Main.html', 'utf8');
const css = fs.readFileSync('css/app.css', 'utf8');
const style = fs.readFileSync('css/style.css', 'utf8');

test('catalog image requests are lazy and placeholders cover image and text loading', () => {
  assert.match(app, /class="disc-tile-art"[\s\S]*?loading="lazy" decoding="async" onload=/);
  assert.match(app, /disc-loading-art[\s\S]*disc-loading-title[\s\S]*disc-loading-artist/);
  assert.match(app, /listEl\.innerHTML = ''[\s\S]*Gagal memuat katalog/);
  assert.match(css, /:has\(img:not\(\.is-loaded\)\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(style, /\.paper-card\{ animation: none; \}/);
});

test('Discover menu has queue and poster actions that use the selected song', () => {
  assert.match(app, /data-disc-queue="' \+ i/);
  assert.match(app, /data-disc-poster="' \+ i/);
  assert.match(app, /upsertSongTrack\(queueSong\)[\s\S]*?caPersistDynamicSongTracks\(\)[\s\S]*?addToQueue\(queueIndex\)/);
  assert.match(app, /openShareCard\(songToTrack\(posterSong\)\)/);
  assert.match(html, /if \(modal\._selectedTrack\) return modal\._selectedTrack/);
  assert.match(html, /!openSm\._selectedTrack/);
  assert.match(html, /id="btn-share-copy">Copy PNG/);
  assert.match(html, /id="btn-share-download">Download PNG/);
  assert.doesNotMatch(html, /id="btn-share"/);
});

test('poster redraw prevents old asynchronous renders from overwriting a newer selection', async () => {
  const start = html.indexOf('async function renderChirootOgPosterSvgAndCanvas(');
  const end = html.indexOf('\nfunction ogRememberPlayedTrack(', start);
  const modal = { _renderId: 2 };
  const svgWrap = { innerHTML: 'new poster', style: {}, querySelector() { return null; } };
  let resolveCover;
  const sandbox = {
    document: { getElementById(id) { return id === 'share-modal' ? modal : id === 'share-svg-wrap' ? svgWrap : null; } },
    ogResolveCoverDataUri: () => new Promise(resolve => { resolveCover = resolve; }),
    buildChirootOgPosterSvgSync: track => track.title,
    Promise
  };
  vm.createContext(sandbox);
  vm.runInContext(html.slice(start, end), sandbox);
  const old = sandbox.renderChirootOgPosterSvgAndCanvas({ title: 'old', cover: 'https://example.test/cover' }, { renderId: 2 });
  modal._renderId = 3;
  resolveCover('');
  assert.equal(await old, null);
  assert.equal(svgWrap.innerHTML, 'new poster');
});
