const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const app = fs.readFileSync('js/app.js', 'utf8');
const panel = fs.readFileSync('panel-gramo-7xk4q.html', 'utf8');
function setup(member, options = {}) {
  const card = { hidden: false };
  let prompts = 0, mounts = 0;
  const auth = { session: { user: { id: 'u1' } }, isAuthed: () => true };
  const ctx = { $: id => id === 'st-studio-card' ? card : {}, authed: () => true,
    ChirootAuth: auth, window: { ChirootAuth: auth, __chirootRequest2fa: async () => { prompts++; return false; } },
    caApiCall: async () => { if (options.fail) throw Error('offline'); return member; },
    mountStudio: () => mounts++, studioMounted: false };
  vm.createContext(ctx);
  const code = app.slice(app.indexOf('  function refreshStudioEntry()'), app.indexOf('  /* After a successful sign-in'));
  vm.runInContext(code, ctx);
  return { ctx, card, prompts: () => prompts, mounts: () => mounts };
}
const flush = () => new Promise(resolve => setImmediate(resolve));
test('studio entry fails closed for ordinary users and network errors', async () => {
  for (const opts of [{ member: false }, { member: true, fail: true }]) {
    const t = setup(opts.member, opts); t.ctx.refreshStudioEntry(); await flush();
    assert.equal(t.card.hidden, true);
  }
});
test('listed admin can find entry before MFA; regular user is not prompted for MFA', async () => {
  const admin = setup(true); admin.ctx.refreshStudioEntry(); await flush(); assert.equal(admin.card.hidden, false);
  const user = setup(false); user.ctx.openStudioRoute(); await flush(); assert.equal(user.prompts(), 0); assert.equal(user.mounts(), 1);
  const verifiedMember = setup(true); verifiedMember.ctx.openStudioRoute(); await flush(); assert.equal(verifiedMember.prompts(), 1);
});
test('panel requires both server membership and server AAL2 with no local email fallback', () => {
  const member = panel.slice(panel.indexOf('async function loadAdminMembership()'), panel.indexOf('async function signOutBestEffort()'));
  const open = panel.slice(panel.indexOf('async function openApp()'), panel.indexOf('function enterDemo()'));
  assert.match(member, /rpc\/chiroot_admin_membership/);
  assert.doesNotMatch(member, /CFG_ADMIN_EMAILS/);
  assert.match(open, /rpc\/chiroot_is_admin/);
  assert.match(open, /authorized !== true/);
});

test('membership and authenticator failures are shown in the Studio gate', async () => {
  for (const mode of ['membership', 'mfa']) {
    const t = setup(true);
    let message = '';
    t.ctx.window.ChirootStudio = { showGateError: text => { message = text; } };
    t.ctx.caApiCall = async () => { if (mode === 'membership') throw Error('Koneksi gagal'); return true; };
    t.ctx.window.__chirootRequest2fa = async () => { throw Error('Authenticator belum terdaftar'); };
    await t.ctx.openStudioRoute();
    assert.match(message, mode === 'membership' ? /Koneksi gagal/ : /Authenticator belum terdaftar/);
  }
});

test('Studio retry uses the membership-gated route instead of calling MFA directly', () => {
  const studio = fs.readFileSync('js/studio.js', 'utf8');
  const gate = studio.slice(studio.indexOf('  function setGate('), studio.indexOf('  function hide()'));
  assert.match(gate, /__chirootOpenStudioRoute/);
  assert.doesNotMatch(gate, /__chirootRequest2fa/);
  assert.match(gate, /Panel Admin lengkap/);
});
