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

test('account controls stay in the responsive Settings profile card', () => {
  const account = html.slice(html.indexOf('id="st-panel-account"'), html.indexOf('id="st-panel-personalization"'));
  for (const id of ['settings-edit-profile', 'settings-switch-account', 'settings-logout']) {
    assert.ok(account.includes(`id="${id}"`));
  }
  assert.match(css, /@container settings \(max-width: 850px\)[\s\S]*?\.st-profile-actions \{ grid-column: 1 \/ -1;/);
  assert.match(css, /@container settings \(max-width: 520px\)[\s\S]*?\.st-tabs \{ display: grid;/);
});

test('Settings opens the account picker and confirmed sign-out without sidebar buttons', () => {
  const handlers = {};
  const elements = {};
  for (const id of ['settings-logout', 'settings-switch-account']) {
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
  handlers['settings-switch-account']();
  assert.equal(logouts, 1);
  assert.equal(switches, 1);
});
