const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Regression: recap November 2026 tidak muncul pada 1 Desember karena recap itu
// sudah "ditandai dilihat" saat di-preview tanggal 16 November. Mark yang dibuat
// sebelum periodenya selesai tidak boleh menyembunyikan recap resmi.
function cut(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, 'missing start marker: ' + startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(end !== -1, 'missing end marker: ' + endMarker);
  return source.slice(start, end);
}

function load(nowIso, marks) {
  const source = fs.readFileSync('js/report.js', 'utf8');
  const code = [
    "var MONTH_NAMES = ['JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI', 'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER'];",
    cut(source, 'function pad2(n)', 'function num(n)'),
    cut(source, 'var MARK_SERVER = 2;', 'function cloudMarkShown('),
    cut(source, 'function recapWindowOpen(now)', 'function setRecapButtonVisible(on)'),
    'function periodKeyOf(kind, key) { return (kind === \'month\' ? \'month:\' : \'year:\') + key; }'
  ].join('\n');
  const RealDate = Date;
  const fixed = new RealDate(nowIso).getTime();
  class FakeDate extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(fixed); }
    static now() { return fixed; }
  }
  const ctx = { Date: FakeDate, store: { marks: marks || {} }, RECAP_WINDOW_DAYS: 3 };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx;
}

const NOV16 = new Date(2026, 10, 16, 18, 0).getTime();
const DEC1 = new Date(2026, 11, 1, 0, 10).getTime();

test('mid-month preview mark does not hide the recap on the 1st', () => {
  const ctx = load(new Date(2026, 11, 1, 9, 0).toISOString(), { 'month:2026-11': NOV16 });
  const fresh = ctx.freshRecaps();
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].key, '2026-11');
});

test('legacy unverified mark (value 1) does not hide the recap', () => {
  const ctx = load(new Date(2026, 11, 1, 9, 0).toISOString(), { 'month:2026-11': 1 });
  assert.equal(ctx.freshRecaps().length, 1);
});

test('mark made after the month ended hides the recap', () => {
  const ctx = load(new Date(2026, 11, 1, 9, 0).toISOString(), { 'month:2026-11': DEC1 });
  assert.equal(ctx.freshRecaps().length, 0);
});

test('server-confirmed mark hides the recap', () => {
  const ctx = load(new Date(2026, 11, 2, 9, 0).toISOString(), { 'month:2026-11': 2 });
  assert.equal(ctx.freshRecaps().length, 0);
});

test('recap window closes after day 3 and year recap appears in January', () => {
  assert.equal(load(new Date(2026, 11, 4, 9, 0).toISOString()).freshRecaps().length, 0);
  const jan = load(new Date(2027, 0, 1, 9, 0).toISOString()).freshRecaps();
  assert.deepEqual(Array.from(jan, (c) => c.kind + ':' + c.key), ['month:2026-12', 'year:2026']);
});

test('periodFinished only true once the period is over', () => {
  const ctx = load(new Date(2026, 10, 16, 18, 0).toISOString());
  assert.equal(ctx.periodFinished('month', '2026-11'), false);
  assert.equal(ctx.periodFinished('month', '2026-10'), true);
  assert.equal(ctx.periodFinished('year', '2026'), false);
  assert.equal(ctx.periodFinished('year', '2025'), true);
});
