const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/report.js', 'utf8');

function cut(start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a);
  assert.notEqual(a, -1, 'missing ' + start);
  assert.notEqual(b, -1, 'missing ' + end);
  return source.slice(a, b);
}

function evaluate(code, extras = {}) {
  const context = Object.assign({
    RECAP_FIRST_RELEASE_YEAR: 2027,
    RECAP_WINDOW_DAYS: 3,
    RECAP_BLACKOUT_MS: 1000,
    RECAP_BLACKOUT_FADE_MS: 220,
    RECAP_BLACKOUT_REDUCED_MS: 160,
    Date,
    Promise,
    setTimeout,
    clearTimeout,
    Math,
    window: {},
    store: { marks: {} },
    STATE: { open: false, busy: false, manualIntent: false, authSettled: true, releaseTimer: null },
    isMarked: () => false
  }, extras);
  vm.createContext(context);
  vm.runInContext(code, context);
  return context;
}

function fixedDateContext(code, year, month, day, hour = 12, extras = {}) {
  const timestamp = new Date(year, month, day, hour, 0, 0).getTime();
  class FixedDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [timestamp]));
    }
  }
  return evaluate(code, Object.assign({ Date: FixedDate }, extras));
}

function makeElement() {
  const classes = new Set();
  const attrs = new Map();
  return {
    id: '',
    innerHTML: '',
    _attrs: attrs,
    classList: {
      add(...names) { names.forEach((name) => classes.add(name)); },
      remove(...names) { names.forEach((name) => classes.delete(name)); },
      contains(name) { return classes.has(name); }
    },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    appendChild(child) { return child; },
    addEventListener() {}
  };
}

function fakeClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  return {
    setTimeout(fn, ms) {
      const id = ++seq;
      timers.set(id, { fn, at: now + (Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      now += ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= now)
          .sort((a, b) => a[1].at - b[1].at);
        if (!due.length) return;
        const [id, timer] = due[0];
        timers.delete(id);
        timer.fn();
      }
    }
  };
}

function makeDomElement(props = {}) {
  const classes = new Set();
  const attrs = new Map();
  return Object.assign({
    id: '',
    className: '',
    innerHTML: '',
    textContent: '',
    style: {},
    children: [],
    hidden: false,
    classList: {
      add(...names) { names.forEach((name) => classes.add(name)); },
      remove(...names) { names.forEach((name) => classes.delete(name)); },
      contains(name) { return classes.has(name); }
    },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    removeAttribute(name) { attrs.delete(name); },
    appendChild(child) { this.children.push(child); return child; },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    remove() {}
  }, props);
}

function loadFullApp(year, month, day) {
  const timestamp = new Date(year, month, day, 12, 0, 0).getTime();
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [timestamp])); }
  }
  const created = [makeDomElement({ id: 'btn-recap-open' })];
  const document = {
    readyState: 'complete',
    hidden: false,
    head: { appendChild() {} },
    body: { appendChild() {} },
    documentElement: { classList: { add() {}, remove() {} } },
    getElementById(id) { return created.find((el) => el.id === id) || null; },
    createElement() { const el = makeDomElement(); created.push(el); return el; },
    addEventListener() {},
    removeEventListener() {}
  };
  const window = {
    scrollY: 0,
    addEventListener() {},
    removeEventListener() {},
    scrollTo() {},
    matchMedia: () => ({ matches: false })
  };
  const timers = [];
  const context = {
    Date: FixedDate,
    Promise,
    Intl,
    Math,
    console,
    document,
    window,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {},
    setInterval() { return 1; },
    clearInterval() {},
    requestAnimationFrame(fn) { fn(); return 1; },
    fetch: () => Promise.resolve({ ok: true, text: () => Promise.resolve('') })
  };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'js/report.js' });
  return { context, window, document, created, timers };
}

test('recap unlocks on 1 January 2027 and stays locked through the end of 2026', () => {
  const code = cut('function recapUnlocked(now)', 'function setRecapButtonVisible(on)');
  const before = fixedDateContext(code, 2026, 11, 14);
  const lastMinute = fixedDateContext(code, 2026, 11, 31, 23);
  const release = fixedDateContext(code, 2027, 0, 1, 0);
  const later = fixedDateContext(code, 2028, 0, 1, 0);

  assert.equal(before.recapUnlocked(new before.Date()), false);
  assert.equal(lastMinute.recapUnlocked(new lastMinute.Date()), false);
  assert.equal(release.recapUnlocked(new release.Date()), true);
  assert.equal(later.recapUnlocked(new later.Date()), true);
});

test('fresh recap window opens each New Year from 2027 and closes after three days', () => {
  const code = cut('function recapUnlocked(now)', 'function setRecapButtonVisible(on)');
  const dates = [
    [2026, 0, 2, false],
    [2026, 11, 31, false],
    [2027, 0, 1, true],
    [2027, 0, 3, true],
    [2027, 0, 4, false],
    [2027, 5, 1, false],
    [2028, 0, 1, true]
  ];
  for (const [year, month, day, expected] of dates) {
    const ctx = fixedDateContext(code, year, month, day);
    assert.equal(ctx.recapWindowOpen(new ctx.Date()), expected, `${year}-${month + 1}-${day}`);
  }

  const premature = fixedDateContext(code, 2026, 0, 2);
  assert.deepEqual(Array.from(premature.freshRecaps()), []);
  const first = fixedDateContext(code, 2027, 0, 2);
  assert.deepEqual(Array.from(first.freshRecaps(), (item) => item.kind + ':' + item.key), ['year:2026']);
  const next = fixedDateContext(code, 2028, 0, 2);
  assert.deepEqual(Array.from(next.freshRecaps(), (item) => item.kind + ':' + item.key), ['year:2027']);
});

test('all user-facing recap entry points honor the release gate', () => {
  assert.match(source, /var RECAP_FIRST_RELEASE_YEAR = 2027;/);
  const start = cut('function startRecap(kind, key, opts)', 'function showWakeGate()');
  const picker = cut('function openPicker()', 'function closePicker()');
  const button = cut('function updateRecapButton()', 'function bindEntryButton()');
  const due = cut('function maybeShowDue()', 'function scheduleRecapRelease()');
  assert.match(start, /if \(!recapUnlocked\(new Date\(\)\)\) return Promise\.resolve\(false\);/);
  assert.match(picker, /if \(STATE\.open \|\| !recapUnlocked\(new Date\(\)\)\) return false;/);
  assert.match(button, /if \(!recapUnlocked\(new Date\(\)\)\) \{/);
  assert.match(due, /if \(!STATE\.authSettled \|\| !recapWindowOpen\(new Date\(\)\)\) return Promise\.resolve\(false\);/);
  assert.doesNotMatch(source, /endOfYear/);
  assert.match(cut('function boot()', 'window.ChirootRecap ='), /scheduleRecapRelease\(\);/);
});

test('the recap button and picker stay hidden before release', async () => {
  const buttonCode = cut('function updateRecapButton()', 'function bindEntryButton()');
  const calls = [];
  let unlocked = false;
  const buttonCtx = evaluate(buttonCode, {
    document: { getElementById: () => ({}) },
    recapUnlocked: () => unlocked,
    closePicker: () => calls.push('close'),
    setRecapButtonVisible: (on) => calls.push(on),
    availableReportYears: () => ['2026'],
    freshRecaps: () => [],
    loadRecap: () => Promise.resolve({ hasData: true })
  });
  await buttonCtx.updateRecapButton();
  assert.deepEqual(calls, ['close', false]);
  unlocked = true;
  calls.length = 0;
  await buttonCtx.updateRecapButton();
  assert.deepEqual(calls, [true]);

  const pickerCode = cut('function openPicker()', 'function closePicker()');
  const pickerCtx = evaluate(pickerCode, {
    STATE: { open: false },
    recapUnlocked: () => false,
    ensurePicker: () => { throw new Error('picker must not be created before release'); },
    injectStyles: () => {},
    discoverCloudReportYears: () => Promise.resolve([]),
    renderPicker: () => {}
  });
  assert.equal(pickerCtx.openPicker(), false);

  const startCode = cut('function startRecap(kind, key, opts)', 'function showWakeGate()');
  const startCtx = evaluate(startCode, {
    recapUnlocked: () => false,
    STATE: { open: false, busy: false, manualIntent: false },
    yearKeyOf: () => '2026',
    loadRecap: () => { throw new Error('recap must not load before release'); }
  });
  assert.equal(await startCtx.startRecap('year', '2026', { manual: true }), false);
  assert.equal(startCtx.STATE.busy, false);
  assert.equal(startCtx.STATE.manualIntent, false);
});

test('the New Year release rechecks the button and schedules the following year', () => {
  const code = cut('function scheduleRecapRelease()', 'function startTicker()');
  const scheduled = [];
  const clock = {
    setTimeout(fn, ms) { scheduled.push({ fn, ms }); return scheduled.length; },
    clearTimeout() {}
  };
  const ctx = fixedDateContext(code, 2026, 11, 14, 12, {
    STATE: { releaseTimer: null },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    updateRecapButton: () => Promise.resolve(true),
    maybeShowDue: () => Promise.resolve(true)
  });
  ctx.scheduleRecapRelease();
  assert.equal(scheduled.length, 1);
  assert.ok(scheduled[0].ms > 24 * 60 * 60 * 1000, 'next 1 January is scheduled ahead');
  assert.ok(scheduled[0].ms < 20 * 24 * 60 * 60 * 1000, '14 December to 1 January is under 20 days');
  scheduled[0].fn();
  assert.equal(scheduled[1].ms, 900, 'due recap is checked shortly after the clock crosses midnight');
  assert.equal(scheduled.length, 3, 'the following New Year is scheduled again');
  assert.equal(ctx.STATE.releaseTimer, 3);
});

test('new-year reveal uses a one-second full-screen blackout and respects reduced motion', () => {
  assert.match(source, /var RECAP_BLACKOUT_MS = 1000;/);
  assert.match(source, /#rc-blackout\{position:fixed;inset:0;z-index:2147483647;background:#000/);
  assert.match(source, /auto: true, blackout: true/);
  assert.equal((source.match(/manual: true, blackout: true/g) || []).length >= 2, true);
  const start = cut('function startRecap(kind, key, opts)', 'function showWakeGate()');
  assert.match(start, /holdNewYearBlackout\(newYearBlackoutMs\(\)\)/);
  assert.match(start, /reveal\.then\(function \(\) \{/);
  assert.match(start, /showSlide\(0\)/);
  assert.match(cut('function finishRecap()', 'function bindStageGestures()'), /clearNewYearBlackout\(\);/);

  const motionCode = cut('function prefersReducedMotion()', 'function ensureBlackout()');
  const reduced = evaluate(motionCode, { window: { matchMedia: () => ({ matches: true }) } });
  assert.equal(reduced.newYearBlackoutMs(), 160);
  assert.equal(reduced.newYearBlackoutFadeMs(), 0);
  const normal = evaluate(motionCode, { window: { matchMedia: () => ({ matches: false }) } });
  assert.equal(normal.newYearBlackoutMs(), 1000);
  assert.equal(normal.newYearBlackoutFadeMs(), 220);
});

test('blackout veil covers the screen, fades out, and resolves before the first slide', async () => {
  const code = cut('function ensureBlackout()', 'function ensurePicker()');
  const clock = fakeClock();
  let veil = null;
  const document = {
    body: { appendChild() {} },
    getElementById(id) { return id === 'rc-blackout' ? veil : null; },
    createElement() { veil = makeElement(); return veil; }
  };
  const ctx = evaluate(code, {
    document,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    newYearBlackoutFadeMs: () => 220
  });
  const revealed = ctx.holdNewYearBlackout(1000);
  assert.ok(veil, 'blackout element is created');
  assert.equal(veil.id, 'rc-blackout');
  assert.equal(veil.getAttribute('aria-hidden'), 'true');
  assert.equal(veil.classList.contains('rc-blackout-on'), true);
  clock.advance(1000);
  assert.equal(veil.classList.contains('rc-blackout-out'), true, 'veil starts fading after one second');
  clock.advance(220);
  await revealed;
  assert.equal(veil.classList.contains('rc-blackout-on'), false);
  assert.equal(veil.classList.contains('rc-blackout-out'), false);
});

test('the shipped report module boots with Recap hidden on 14 December 2026 and available on 1 January 2027', async () => {
  const before = loadFullApp(2026, 11, 14);
  assert.equal(before.document.getElementById('btn-recap-open').style.display, 'none');
  assert.equal(before.window.ChirootRecap.picker(), false);
  assert.equal(await before.window.ChirootRecap.open(), false);
  assert.equal(await before.window.ChirootRecap.check(), false);

  const release = loadFullApp(2027, 0, 1);
  assert.equal(release.window.ChirootRecap.picker(), true, 'the feature still exists after its release date');
  assert.ok(release.created.some((el) => el.id === 'rc-picker' && el.classList.contains('rc-on')));
});
