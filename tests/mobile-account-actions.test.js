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
  // Account controls are present in the settings profile card (always visible, including mobile).
  assert.match(settings, /id="settings-switch-account"/);
  assert.match(settings, /id="settings-logout"/);
  assert.ok(settings.indexOf('id="settings-switch-account"') < settings.indexOf('id="st-panel-tampilan"'),
    'account controls appear in the profile/account area before settings sections');
  // Settings nav/layout is responsive on mobile.
  assert.match(css, /@media\s*\(max-width:\s*980px\)\s*\{[\s\S]*?\.st-sidenav-nav\s*\{[\s\S]*?flex-direction:\s*row/s);
  assert.match(css, /@media\s*\(max-width:\s*720px\)\s*\{[\s\S]*?\.st-profile-body\s*\{[\s\S]*?flex-direction:\s*column/s);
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
