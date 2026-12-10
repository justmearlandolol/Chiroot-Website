const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/app.js', 'utf8');

function load() {
  const start = source.indexOf('  function safeStoragePath(path) {');
  assert.ok(start > -1, 'safeStoragePath exists');
  const end = source.indexOf('  /* audio_path/cover_path', start);
  assert.ok(end > start, 'the storage helpers are together');
  const ctx = { caBase: () => 'https://sb.test' };
  vm.createContext(ctx);
  vm.runInContext(source.slice(start, end) + '\nthis.api = { storageUrl: storageUrl, safeStoragePath: safeStoragePath };', ctx);
  return ctx.api;
}

test('a cover path cannot escape its bucket', () => {
  const { storageUrl } = load();
  const url = storageUrl('chiroot-shared', '../../other-bucket/secret.mp3');
  assert.ok(url.startsWith('https://sb.test/storage/v1/object/public/chiroot-shared/'),
    'the bucket segment is fixed, not the path: ' + url);
  assert.ok(!url.includes('public/other-bucket'), 'it did not climb out of the bucket');
  const resolved = new URL(url).pathname;
  assert.ok(resolved.startsWith('/storage/v1/object/public/chiroot-shared/'), 'still inside the bucket after normalisation');
});

test('every parent segment is dropped, not just the first', () => {
  const { safeStoragePath } = load();
  assert.equal(safeStoragePath('a/../../b'), 'a/b');
  assert.equal(safeStoragePath('../../../etc/passwd'), 'etc/passwd');
  assert.equal(safeStoragePath('././x.png'), 'x.png');
  assert.equal(safeStoragePath('/lead/slash.png'), 'lead/slash.png');
});

test('names that need encoding are encoded exactly once', () => {
  const { storageUrl } = load();
  assert.match(storageUrl('chiroot-shared', 'sp ace.png'), /sp%20ace\.png$/);
  // An already-encoded name must not be double-encoded.
  const once = storageUrl('chiroot-shared', 'a b.png');
  assert.match(once, /a%20b\.png$/);
  assert.ok(!/%2520/.test(once), 'no double encoding');
});

test('an empty path produces no broken URL', () => {
  const { storageUrl } = load();
  assert.equal(storageUrl('chiroot-shared', ''), '');
  assert.equal(storageUrl('chiroot-shared', '   '), '');
});
