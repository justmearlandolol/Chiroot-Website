const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/report.js', 'utf8');
function cut(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.notEqual(a, -1, 'missing ' + start);
  assert.notEqual(b, -1, 'missing ' + end);
  return source.slice(a, b);
}
function evaluate(code, extras = {}) {
  const context = Object.assign({
    MONTH_SHORT: ['JAN', 'FEB', 'MAR', 'APR', 'MEI', 'JUN', 'JUL', 'AGU', 'SEP', 'OKT', 'NOV', 'DES'],
    store: { months: {}, pending: { days: {}, tracks: {} }, marks: {} },
    STATE: { srcMap: {} }, pad2: (n) => String(n).padStart(2, '0')
  }, extras);
  vm.createContext(context);
  vm.runInContext(code, context);
  return context;
}

test('yearly aggregation includes Jan 1 and Dec 31, and excludes adjacent years', () => {
  const ctx = evaluate([
    cut('function periodMatches(kind, key, mk)', 'function mergeTrackInto('),
    cut('function mergeDayInto(', 'function pendingPeriod('),
    cut('function localPeriod(', 'function pendingPeriod(')
  ].join('\n'));
  ctx.store.months = {
    '2024-12': { usage: 100, listen: 100, night: 0, days: { '2024-12-31': { usage: 100, listen: 100 } }, tracks: {} },
    '2025-01': { usage: 10, listen: 10, night: 0, days: { '2025-01-01': { usage: 10, listen: 10 } }, tracks: {} },
    '2025-12': { usage: 20, listen: 20, night: 0, days: { '2025-12-31': { usage: 20, listen: 20 } }, tracks: {} },
    '2026-01': { usage: 1000, listen: 1000, night: 0, days: { '2026-01-01': { usage: 1000, listen: 1000 } }, tracks: {} }
  };
  const report = ctx.localPeriod('year', '2025');
  assert.equal(report.usage, 30);
  assert.equal(report.listen, 30);
  assert.deepEqual(Object.keys(report.days).sort(), ['2025-01-01', '2025-12-31']);
});

test('year timeline always contains all 12 calendar-month buckets including empty ones', () => {
  const ctx = evaluate(cut('function buildTimeline(', 'function buildRecapData('));
  const timeline = ctx.buildTimeline('year', '2024', {
    '2024-01-01': { listen: 60 }, '2024-12-31': { listen: 120 }
  });
  assert.equal(timeline.length, 12);
  assert.equal(timeline[0].value, 60);
  assert.equal(timeline[11].value, 120);
  assert.equal(timeline.slice(1, 11).every((month) => month.value === 0), true);
});

test('year selector exposes only years with local activity or yearly marks', () => {
  const ctx = evaluate(cut('function availableReportYears()', 'function renderPicker()'));
  assert.deepEqual(Array.from(ctx.availableReportYears()), []);
  ctx.store.months = { '2023-02': {}, '2025-12': {} };
  ctx.store.pending.tracks = { pending: { month: '2024-06' } };
  ctx.store.marks = { 'year:2022': 2, 'month:2021-01': 2 };
  assert.deepEqual(Array.from(ctx.availableReportYears()), ['2025', '2024', '2023', '2022']);
  assert.match(source, /startRecap\('year', year/);
  assert.doesNotMatch(source, /Recap bulan lalu|MONTHLY RECAP|Pilih periode recap|endOfMonth/);
  assert.match(source, /Object\.keys\(store\.months\)\.forEach/);
  assert.doesNotMatch(source, /pruneStore|keys\.length - 18/);
});

function discoveryHarness(responses, failingYears = []) {
  const cache = {};
  const calls = [];
  const ctx = evaluate(cut('function availableReportYears()', 'function renderPicker()'), {
    STATE: { cloudYearDiscovery: null },
    STORE_OWNER_ID: 'user',
    yearKeyOf: () => '2026',
    cloudReady: () => true,
    persist() {},
    cloudSummary(kind, year) {
      if (cache[year]) return cache[year];
      calls.push(year);
      if (failingYears.includes(year)) return Promise.resolve(null);
      cache[year] = Promise.resolve(responses[year] || { usage_seconds: 0, listen_seconds: 0, night_seconds: 0, tracks: [] });
      return cache[year];
    }
  });
  ctx.store.cloudYearScanned = {};
  ctx.store.cloudYears = {};
  for (let year = 2000; year < 2026; year++) ctx.store.cloudYearScanned[year] = true;
  return { ctx, calls };
}

test('discovers a year with cloud-only activity and orders it with local years', async () => {
  const { ctx, calls } = discoveryHarness({
    2026: { usage_seconds: 0, listen_seconds: 0, night_seconds: 0, tracks: [] },
    2023: { usage_seconds: 90, listen_seconds: 45, night_seconds: 0, tracks: [] }
  });
  ctx.store.months = { '2025-02': {} };
  ctx.store.cloudYearScanned['2023'] = false;
  await ctx.discoverCloudReportYears();
  assert.deepEqual(Array.from(ctx.availableReportYears()), ['2025', '2023']);
  assert.deepEqual(calls.sort(), ['2023', '2026']);
});

test('combines local and cloud activity without duplicate years', async () => {
  const { ctx } = discoveryHarness({
    2026: { usage_seconds: 30, listen_seconds: 30, night_seconds: 0, tracks: [] }
  });
  ctx.store.months = { '2026-01': {}, '2024-04': {} };
  await ctx.discoverCloudReportYears();
  assert.deepEqual(Array.from(ctx.availableReportYears()), ['2026', '2024']);
});

test('empty cloud summaries add no years', async () => {
  const { ctx } = discoveryHarness({ 2026: { usage_seconds: 0, listen_seconds: 0, night_seconds: 0, tracks: [] } });
  ctx.store.cloudYearScanned['2024'] = false;
  await ctx.discoverCloudReportYears();
  assert.deepEqual(Array.from(ctx.availableReportYears()), []);
  assert.ok(Number(ctx.store.cloudYearScanned['2024']) > 0);
});

test('cloud failures preserve local reports and do not start a wide scan', async () => {
  const { ctx, calls } = discoveryHarness({}, ['2026']);
  ctx.store.months = { '2022-09': {} };
  await ctx.discoverCloudReportYears();
  assert.deepEqual(Array.from(ctx.availableReportYears()), ['2022']);
  assert.deepEqual(calls, ['2026']);
});

test('discovery requests are shared while in flight and successful years are cached', async () => {
  const { ctx, calls } = discoveryHarness({
    2026: { usage_seconds: 0, listen_seconds: 0, night_seconds: 0, tracks: [] },
    2021: { usage_seconds: 1, listen_seconds: 1, night_seconds: 0, tracks: [] }
  });
  ctx.store.cloudYearScanned['2021'] = false;
  const first = ctx.discoverCloudReportYears();
  const second = ctx.discoverCloudReportYears();
  await Promise.all([first, second]);
  await ctx.discoverCloudReportYears();
  assert.deepEqual(calls.sort(), ['2021', '2026']);
  assert.deepEqual(Array.from(ctx.availableReportYears()), ['2021']);
});

test('January only offers previous-year recap; monthly recap is not surfaced', () => {
  const fixedContext = evaluate([
    "var RECAP_WINDOW_DAYS = 3;",
    cut('function recapWindowOpen(now)', 'function setRecapButtonVisible(on)')
  ].join('\n'), {
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [new Date(2027, 0, 2, 9).getTime()])); } },
    isMarked: (key) => false
  });
  assert.deepEqual(Array.from(fixedContext.freshRecaps(), (item) => item.kind + ':' + item.key), ['year:2026']);
});
