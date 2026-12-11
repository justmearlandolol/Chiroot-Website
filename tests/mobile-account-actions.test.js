const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('Main.html', 'utf8');
const css = fs.readFileSync('css/app.css', 'utf8');
const app = fs.readFileSync('js/app.js', 'utf8');

test('quick-access artist and title have an explicit gap and can shrink safely', () => {
  assert.match(css, /\.disc-quick-text\s*\{[^}]*display:\s*flex;[^}]*gap:\s*6px;[^}]*min-width:\s*0/s);
  assert.match(css, /\.disc-quick-title\s*\{[^}]*min-width:\s*0;[^}]*text-overflow:\s*ellipsis/s);
  assert.match(css, /\.disc-quick-sub\s*\{[^}]*min-width:\s*0;[^}]*text-overflow:\s*ellipsis/s);
});

test('mobile settings account controls follow the sidebar breakpoint and sit below other settings', () => {
  const settings = html.slice(html.indexOf('id="view-settings"'), html.indexOf('id="playlist-dialog"'));
  assert.ok(settings.indexOf('id="settings-logout"') > settings.indexOf('Credits'));
  assert.match(settings, /id="settings-switch-account"/);
  assert.match(css, /\.st-mobile-account\s*\{\s*display:\s*none;/);
  assert.match(css, /@media \(max-width:\s*900px\)\s*\{\s*\.st-mobile-account\s*\{\s*display:\s*flex;/);
});

test('mobile buttons use the same account picker and confirmed sign-out handlers as desktop', () => {
  const handlers = {};
  const elements = {};
  for (const id of ['app-logout', 'settings-logout', 'settings-switch-account']) {
    elements[id] = { addEventListener: (event, cb) => { handlers[id] = cb; } };
  }
  let switches = 0, logouts = 0;
  const context = {
    $: id => elements[id],
    window: { caAskSignOut: () => logouts++, caOpenAccountSwitcher: () => switches++ },
    showToast() {}
  };
  vm.createContext(context);
  const start = app.indexOf('  function settingsSignOut() {');
  const end = app.indexOf('  /* Profil di sidebar:', start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(app.slice(start, end), context);
  handlers['settings-logout']();
  handlers['app-logout']();
  handlers['settings-switch-account']();
  assert.equal(logouts, 2);
  assert.equal(switches, 1);
});
