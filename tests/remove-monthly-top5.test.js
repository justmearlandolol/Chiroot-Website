const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const main = fs.readFileSync('Main.html', 'utf8');
const style = fs.readFileSync('css/style.css', 'utf8');
const appStyle = fs.readFileSync('css/app.css', 'utf8');

test('monthly Top 5 section, rendering hooks, and add handlers are removed from the active app', () => {
  for (const pattern of [/Top 5 Song of the Month/i, /top10-month/, /TOP10_SONGS/, /renderTop10/, /addTop10ToCrate/, /top10Add/]) {
    assert.doesNotMatch(main, pattern);
  }
  assert.doesNotMatch(style + appStyle, /top10-/i);
});

test('Discover and yearly report entry points remain in the active app', () => {
  assert.match(main, /id="disc-artists"/);
  assert.match(main, /id="btn-recap-open"/);
  assert.match(main, /js\/report\.js/);
});

test('legacy guest audio and Admin Studio cover assets are preserved for existing data', () => {
  for (const path of [
    'audio/hymn-for-the-weekend.mp3', 'audio/harvey.mp3', 'audio/day-1.mp3', 'audio/smile.mp3',
    'assets/covers/hymn-for-the-weekend.jpg', 'assets/covers/harvey.jpg', 'assets/covers/day-1.png',
    'assets/covers/sweet-boy.jpg', 'assets/covers/smile.jpg'
  ]) assert.equal(fs.existsSync(path), true, path + ' must remain available');
  const studio = fs.readFileSync('panel-gramo-7xk4q.html', 'utf8');
  for (const path of ['assets/covers/harvey.jpg', 'assets/covers/day-1.png', 'assets/covers/sweet-boy.jpg', 'assets/covers/smile.jpg']) {
    assert.ok(studio.includes(path), path + ' is still used by Studio demo data');
  }
  const legacyMap = main.match(/const LEGACY_ASSET_MAP = \{([\s\S]*?)\n\};/);
  assert.ok(legacyMap, 'legacy guest media resolver remains available');
  for (const match of legacyMap[1].matchAll(/:\s*'([^']+)'/g)) {
    assert.equal(fs.existsSync(match[1]), true, 'legacy asset destination must exist: ' + match[1]);
  }
  assert.equal(fs.existsSync('audio/sweet-boy.mp3'), false, 'Sweet Boy audio was already absent');
  assert.doesNotMatch(legacyMap[1], /audio\/sweet-boy\.mp3/, 'no legacy map may point at a missing Sweet Boy file');
});
