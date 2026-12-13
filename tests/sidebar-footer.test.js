const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const css = () => fs.readFileSync('css/app.css', 'utf8');
const html = () => fs.readFileSync('Main.html', 'utf8');
const js = () => fs.readFileSync('js/app.js', 'utf8');

test('sidebar gets the same player-bar bottom compensation as app-main', () => {
  const sheet = css();
  assert.match(sheet, /body\.has-persistent-player \.app-main \{ padding-bottom: 105px; \}/);
  assert.match(sheet, /body\.has-persistent-player \.app-sidebar \{ padding-bottom: 105px; \}/,
    'the sidebar footer is lifted above the fixed player bar');
  // the sidebar rule must come after the collapsed-sidebar padding shorthand to win the cascade
  const sidebarCompensate = sheet.indexOf('body.has-persistent-player .app-sidebar { padding-bottom: 105px; }');
  const collapsed = sheet.indexOf("html[data-sidebar='collapsed'] .app-sidebar {");
  assert.ok(sidebarCompensate > collapsed, 'compensation rule is later in the cascade');
});

test('sidebar scrolls internally on short viewports instead of clipping the footer', () => {
  const sheet = css();
  const blockStart = sheet.indexOf('.app-sidebar {');
  const block = sheet.slice(blockStart, sheet.indexOf('}', blockStart));
  assert.match(block, /overflow-y:\s*auto/, 'internal scroll so the footer stays reachable');
  assert.match(sheet, /\.app-sidebar::-webkit-scrollbar \{\s*display:\s*none;\s*\}/, 'scrollbar stays invisible');
  assert.match(sheet, /\.app-sidebar > \* \{\s*flex-shrink: 0;/, 'content keeps its natural height and scrolls');
});

test('sidebar footer keeps the editable profile without account or appearance controls', () => {
  const doc = html();
  const sidebar = doc.slice(doc.indexOf('<aside class="app-sidebar"'), doc.indexOf('</aside>'));
  const footer = sidebar.slice(sidebar.indexOf('class="app-sidebar-footer"'));
  assert.match(footer, /class="app-sidebar-footer">\s*<div class="app-profile">/);
  for (const field of ['avatar', 'name', 'mail']) {
    assert.ok(footer.includes(`id="app-profile-${field}"`));
  }
  assert.match(js(), /querySelector\('\.app-sidebar-footer \.app-profile'\)/);
  assert.doesNotMatch(footer, /<button\b|<svg\b/);
  assert.doesNotMatch(sidebar, /app-switch-account|app-logout|app-footer-actions|app-theme-toggle|data-theme-value/);
  assert.doesNotMatch(css(), /\.app-(?:footer-actions|logout|theme-toggle)/);
});

test('Settings still offers light, dark and system themes', () => {
  const doc = html();
  const start = doc.indexOf('id="st-theme-seg"');
  const themes = doc.slice(start, doc.indexOf('</div>', start));
  for (const theme of ['light', 'dark', 'system']) {
    assert.ok(themes.includes(`data-value="${theme}"`));
  }
  assert.match(js(), /bindSeg\(\$\('st-theme-seg'\)/);
});

test('a collapsed desktop sidebar leaves no column when mobile navigation takes over', () => {
  const sheet = css();
  const mobile = sheet.slice(sheet.indexOf('@media (max-width: 900px)'));
  assert.match(mobile, /html\[data-sidebar='collapsed'\] \.app-shell \{\s*grid-template-columns: 1fr;/);
  assert.match(mobile, /\.app-sidebar \{\s*display: none;/);
});
