const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

// Sidebar footer (Ganti Akun / Logout) must never be hidden behind the fixed
// persistent player bar or unreachable on short viewports:
//  - the persistent player compensation applies to the sidebar too,
//  - the sidebar scrolls internally instead of overflowing invisibly,
//  - Ganti Akun + Logout share one compact row (no extra vertical space),
//  - both buttons keep their ids so the existing JS bindings still work.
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

test('Ganti Akun and Logout share one compact footer row with working bindings', () => {
  const doc = html();
  const footer = doc.slice(doc.indexOf('app-sidebar-footer'), doc.indexOf('</aside>'));
  assert.match(footer, /class="app-footer-actions"/);
  assert.match(footer, /id="app-switch-account"/);
  assert.match(footer, /id="app-logout"/);
  assert.match(footer, /Ganti Akun/);
  // compact: the two buttons sit inside one row, not stacked as separate blocks
  const row = footer.slice(footer.indexOf('app-footer-actions'));
  assert.ok(row.indexOf('id="app-logout"') < row.indexOf('</div>'), 'both buttons live in the same row');
  // JS bindings unchanged
  const code = js();
  assert.match(code, /\$\('app-switch-account'\)/);
  assert.match(code, /\$\('app-logout'\)/);
});

test('compact footer styling: single grid row, no stacked margins', () => {
  const sheet = css();
  assert.match(sheet, /\.app-footer-actions \{[^}]*grid-template-columns: 1fr 1fr;/, 'two half-width buttons');
  assert.match(sheet, /\.app-footer-actions \.app-logout \{[^}]*margin-top: 0;/, 'no leftover stacked margin');
  assert.match(sheet, /\.app-footer-actions \.app-logout-label \{[^}]*text-overflow: ellipsis;/, 'labels never overflow the row');
});
