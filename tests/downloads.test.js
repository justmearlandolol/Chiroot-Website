const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const EXPECTED_APK_URL =
  'https://github.com/justmearlandolol/Chiroot-Website/releases/download/Chiroot-Android/chiroot.apk';

test('index.html points Android APK download to GitHub Releases instead of Google Drive', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.ok(html.includes(EXPECTED_APK_URL), 'index.html contains the GitHub Releases APK URL');
  assert.ok(!/drive\.google\.com/i.test(html), 'index.html no longer contains a Google Drive link');
  assert.ok(!/Google Drive/i.test(html), 'index.html modal steps no longer mention Google Drive');

  const start = html.indexOf('var APK_URL =');
  assert.ok(start !== -1, 'found APK download script block');
  const scriptStart = html.lastIndexOf('<script>', start) + '<script>'.length;
  const scriptEnd = html.indexOf('</script>', start);
  const scriptCode = html.slice(scriptStart, scriptEnd);

  const clickedAnchors = [];
  const listeners = {};
  function makeEl(id) {
    return {
      id,
      textContent: '',
      innerHTML: '',
      style: {},
      classList: { add() {}, remove() {} },
      setAttribute() {},
      addEventListener(type, fn) {
        listeners[id + ':' + type] = fn;
      }
    };
  }
  const elements = {};
  for (const id of [
    'install-toast', 'install-overlay', 'install-title', 'install-sub',
    'install-steps', 'install-android', 'install-close', 'install-download',
    'install-overlay-windows', 'install-close-windows', 'install-windows'
  ]) {
    elements[id] = makeEl(id);
  }

  const ctx = {
    document: {
      getElementById: id => elements[id] || null,
      createElement(tag) {
        const node = {
          tagName: tag.toUpperCase(),
          href: '',
          download: '',
          rel: '',
          click() { clickedAnchors.push({ href: this.href, download: this.download, rel: this.rel }); },
          remove() {}
        };
        return node;
      },
      body: { appendChild() {} },
      addEventListener() {}
    },
    window: { location: { href: '' } },
    setTimeout: fn => { fn(); return 1; },
    clearTimeout() {}
  };

  vm.createContext(ctx);
  vm.runInContext(scriptCode, ctx);

  assert.equal(typeof listeners['install-download:click'], 'function');
  listeners['install-download:click']();
  assert.equal(clickedAnchors.length, 1);
  assert.equal(clickedAnchors[0].href, EXPECTED_APK_URL);
  assert.equal(clickedAnchors[0].download, 'chiroot.apk');
});

function setupExePage(apiReleases) {
  const html = fs.readFileSync('exe.html', 'utf8');
  const scriptStart = html.lastIndexOf('<script>') + '<script>'.length;
  const scriptEnd = html.lastIndexOf('</script>');
  const scriptCode = html.slice(scriptStart, scriptEnd);

  function createNode(tag) {
    return {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      href: '',
      download: '',
      target: '',
      rel: '',
      hidden: false,
      disabled: false,
      style: {},
      children: [],
      listeners: {},
      appendChild(child) { this.children.push(child); return child; },
      replaceChildren(...nodes) { this.children = nodes; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      click() { ctx.__downloads.push({ href: this.href, download: this.download }); },
      remove() {}
    };
  }

  const els = {
    downloadBtn: createNode('button'),
    status: createNode('div'),
    bar: createNode('div'),
    progressWrap: createNode('div'),
    doneWrap: createNode('div'),
    releaseList: createNode('div'),
    releaseStatus: createNode('div')
  };

  const ctx = {
    __downloads: [],
    Intl,
    Date,
    Number,
    Math,
    Array,
    Boolean,
    Error,
    performance: { now: () => 0 },
    requestAnimationFrame: () => {},
    setTimeout: () => {},
    document: {
      getElementById: id => els[id] || null,
      createElement: tag => createNode(tag),
      body: createNode('body')
    },
    fetch: async () => ({
      ok: true,
      json: async () => apiReleases
    })
  };

  vm.createContext(ctx);
  vm.runInContext(scriptCode, ctx);
  return { ctx, els };
}

test('exe.html excludes Android, Linux, and other non-Windows releases from Rilis terbaru', async () => {
  const sampleReleases = [
    {
      name: 'chiroot for android',
      tag_name: 'Chiroot-Android',
      draft: false,
      prerelease: false,
      published_at: '2026-12-01T13:35:44Z',
      html_url: 'https://github.com/justmearlandolol/Chiroot-Website/releases/tag/Chiroot-Android',
      assets: [
        {
          name: 'chiroot.apk',
          browser_download_url: EXPECTED_APK_URL
        }
      ]
    },
    {
      name: 'Chiroot v1.2.4 Windows ',
      tag_name: 'Chiroot-1-2-4-Windows-Rust',
      draft: false,
      prerelease: false,
      published_at: '2026-11-08T07:43:03Z',
      html_url: 'https://github.com/justmearlandolol/Chiroot-Website/releases/tag/Chiroot-1-2-4-Windows-Rust',
      assets: [
        {
          name: 'Chiroot.exe',
          browser_download_url: 'https://github.com/justmearlandolol/Chiroot-Website/releases/download/Chiroot-1-2-4-Windows-Rust/Chiroot.exe'
        }
      ]
    },
    {
      name: 'Chiroot v1.0.0 LINUX',
      tag_name: 'Chirooot_Linux',
      draft: false,
      prerelease: false,
      published_at: '2026-10-21T22:45:15Z',
      html_url: 'https://github.com/justmearlandolol/Chiroot-Website/releases/tag/Chirooot_Linux',
      assets: [
        { name: 'chiroot-amd64.deb', browser_download_url: 'https://example.com/chiroot-amd64.deb' },
        { name: 'Chiroot-x86_64.AppImage', browser_download_url: 'https://example.com/Chiroot-x86_64.AppImage' }
      ]
    },
    {
      name: 'Chiroot macOS Universal',
      tag_name: 'chiroot-darwin-1.0',
      draft: false,
      prerelease: false,
      published_at: '2026-10-15T00:00:00Z',
      html_url: 'https://github.com/justmearlandolol/Chiroot-Website/releases/tag/chiroot-darwin-1.0',
      assets: [
        { name: 'Chiroot.dmg', browser_download_url: 'https://example.com/Chiroot.dmg' }
      ]
    },
    {
      name: 'Chiroot v1.2.3 Windows',
      tag_name: 'ChirootBETA',
      draft: false,
      prerelease: false,
      published_at: '2026-10-05T12:47:54Z',
      html_url: 'https://github.com/justmearlandolol/Chiroot-Website/releases/tag/ChirootBETA',
      assets: [
        { name: 'ChirootPC.zip', browser_download_url: 'https://example.com/ChirootPC.zip' }
      ]
    },
    {
      name: 'Chiroot v1.2.2 Windows',
      tag_name: 'v1_2_2Windows',
      draft: false,
      prerelease: false,
      published_at: '2026-09-24T11:33:40Z',
      html_url: 'https://github.com/justmearlandolol/Chiroot-Website/releases/tag/v1_2_2Windows',
      assets: [
        {
          name: 'Chiroot.exe',
          browser_download_url: 'https://github.com/justmearlandolol/Chiroot-Website/releases/download/v1_2_2Windows/Chiroot.exe'
        }
      ]
    },
    {
      name: 'Draft Windows build',
      tag_name: 'v9.9.9-windows',
      draft: true,
      prerelease: false,
      published_at: '2026-12-02T00:00:00Z',
      assets: [{ name: 'Chiroot.exe', browser_download_url: 'https://example.com/draft.exe' }]
    }
  ];

  const { ctx, els } = setupExePage(sampleReleases);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(els.releaseStatus.hidden, true);
  const renderedTitles = els.releaseList.children.map(item => item.children[0].children[0].textContent);
  assert.deepEqual(renderedTitles, [
    'Chiroot v1.2.4 Windows ',
    'Chiroot v1.2.3 Windows',
    'Chiroot v1.2.2 Windows'
  ]);

  const firstMetaLabels = els.releaseList.children[0].children[0].children[1].children.map(n => n.textContent);
  assert.ok(firstMetaLabels.includes('Terbaru'), 'newest Windows release receives Terbaru badge');

  const firstAction = els.releaseList.children[0].children[1];
  assert.equal(firstAction.textContent, 'Unduh EXE');
  assert.equal(
    firstAction.href,
    'https://github.com/justmearlandolol/Chiroot-Website/releases/download/Chiroot-1-2-4-Windows-Rust/Chiroot.exe'
  );

  els.downloadBtn.listeners.click();
  assert.equal(ctx.__downloads.length, 1);
  assert.equal(
    ctx.__downloads[0].href,
    'https://github.com/justmearlandolol/Chiroot-Website/releases/download/Chiroot-1-2-4-Windows-Rust/Chiroot.exe'
  );
});
