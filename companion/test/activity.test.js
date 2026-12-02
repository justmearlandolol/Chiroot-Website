'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildActivity,
  cleanText,
  isPublicHttpsImageUrl,
  resolveLargeImage,
  DISCORD_ACTIVITY_TYPE_LISTENING,
} = require('../dist/activity');

const FALLBACK = 'https://chiroot.my.id/assets/img/chiroot-cover.png';

test('cleanText trims, collapses whitespace and clamps length', () => {
  assert.equal(cleanText('  Hello   World  '), 'Hello World');
  assert.equal(cleanText('x'.repeat(300), 10), 'x'.repeat(10));
  assert.equal(cleanText(null), '');
  assert.equal(cleanText(undefined), '');
});

test('isPublicHttpsImageUrl accepts public https URLs only', () => {
  assert.equal(isPublicHttpsImageUrl('https://cdn.example.com/a.jpg'), true);
  assert.equal(isPublicHttpsImageUrl('http://cdn.example.com/a.jpg'), false);
  assert.equal(isPublicHttpsImageUrl('https://localhost:8080/a.jpg'), false);
  assert.equal(isPublicHttpsImageUrl('https://127.0.0.1/a.jpg'), false);
  assert.equal(isPublicHttpsImageUrl('https://192.168.1.5/a.jpg'), false);
  assert.equal(isPublicHttpsImageUrl('https://10.0.0.5/a.jpg'), false);
  assert.equal(isPublicHttpsImageUrl('https://172.16.0.1/a.jpg'), false);
  assert.equal(isPublicHttpsImageUrl('data:image/png;base64,AAAA'), false);
  assert.equal(isPublicHttpsImageUrl('assets/img/x.png'), false);
  assert.equal(isPublicHttpsImageUrl(''), false);
  assert.equal(isPublicHttpsImageUrl(null), false);
});

test('resolveLargeImage prefers a usable cover and falls back otherwise', () => {
  assert.equal(
    resolveLargeImage('https://cdn.example.com/cover.jpg', FALLBACK),
    'https://cdn.example.com/cover.jpg',
  );
  assert.equal(resolveLargeImage('blob:https://x/abc', FALLBACK), FALLBACK);
  assert.equal(resolveLargeImage('data:image/png;base64,AA', FALLBACK), FALLBACK);
  assert.equal(resolveLargeImage('', FALLBACK), FALLBACK);
  assert.equal(resolveLargeImage(null, FALLBACK), FALLBACK);
});

test('buildActivity maps snapshot metadata to a LISTENING activity', () => {
  const now = Date.UTC(2026, 0, 2, 12, 0, 0);
  const activity = buildActivity(
    {
      title: 'Hymn for the Weekend',
      artist: 'Coldplay',
      cover: 'https://cdn.example.com/hymn.jpg',
      duration: 240,
      currentTime: 60,
      isPlaying: true,
    },
    FALLBACK,
    now,
  );

  assert.ok(activity);
  assert.equal(activity.type, DISCORD_ACTIVITY_TYPE_LISTENING);
  assert.equal(activity.type, 2);
  assert.equal(activity.details, 'Hymn for the Weekend');
  assert.equal(activity.state, 'Coldplay');
  assert.equal(activity.assets.large_image, 'https://cdn.example.com/hymn.jpg');
  assert.equal(activity.assets.large_text, 'Hymn for the Weekend — Coldplay');
  // 60s into a 240s song: elapsed timer starts 60s ago and ends 180s later.
  assert.equal(activity.timestamps.start, now - 60_000);
  assert.equal(activity.timestamps.end, now - 60_000 + 240_000);
});

test('buildActivity uses the fallback image when the cover is not public', () => {
  const activity = buildActivity(
    { title: 'Song', artist: 'Artist', cover: 'blob:local', duration: 100, currentTime: 5, isPlaying: true },
    FALLBACK,
  );
  assert.equal(activity.assets.large_image, FALLBACK);
});

test('buildActivity omits timestamps while paused and when duration is unknown', () => {
  const paused = buildActivity(
    { title: 'Song', artist: 'Artist', cover: 'https://cdn.example.com/a.jpg', duration: 240, currentTime: 60, isPlaying: false },
    FALLBACK,
  );
  assert.ok(paused);
  assert.equal(paused.timestamps, undefined, 'paused activity has no elapsed timer');

  const noDuration = buildActivity(
    { title: 'Song', artist: 'Artist', duration: null, currentTime: 0, isPlaying: true },
    FALLBACK,
  );
  assert.ok(noDuration);
  assert.equal(noDuration.timestamps, undefined, 'unknown duration means no timestamps');
});

test('buildActivity returns null when there is no title', () => {
  assert.equal(buildActivity({ title: '', artist: 'A' }, FALLBACK), null);
  assert.equal(buildActivity({ artist: 'A' }, FALLBACK), null);
  assert.equal(buildActivity(null, FALLBACK), null);
});

test('buildActivity omits state when the artist is missing', () => {
  const activity = buildActivity({ title: 'Song', isPlaying: false }, FALLBACK);
  assert.ok(activity);
  assert.equal(activity.state, undefined);
  assert.equal(activity.assets.large_text, 'Song');
});
