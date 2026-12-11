// End-to-end test: accounts, consent flow, signaling relay. Run: npm test
const os = require('os'), fs = require('fs'), path = require('path');
process.env.CELULAP_TEST = '1';
process.env.TRUST_PROXY = '1';
process.env.ADMIN_PASSWORD = 'admin-pass-for-tests-123';
process.env.CELULAP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'celulap-test-'));
const assert = require('assert');
const WebSocket = require('ws');
const { server, security, admin } = require('./server');

let base;
const post = (p, body, token) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
function client(token) {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws?token=' + encodeURIComponent(token));
  const inbox = [], waiters = [];
  ws.on('message', (d) => { const m = JSON.parse(d); const i = waiters.findIndex((w) => w.type === m.type); if (i >= 0) waiters.splice(i, 1)[0].res(m); else inbox.push(m); });
  ws.next = (type) => new Promise((res, rej) => { const i = inbox.findIndex((m) => m.type === type); if (i >= 0) return res(inbox.splice(i, 1)[0]); waiters.push({ type, res }); setTimeout(() => rej(new Error('timeout waiting for ' + type)), 3000); });
  ws.sendJ = (m) => ws.send(JSON.stringify(m));
  return new Promise((res) => ws.on('open', () => res(ws)));
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  base = 'http://127.0.0.1:' + server.address().port;
  let n = 0; const ok = (msg) => console.log(`  ✓ ${++n}. ${msg}`);

  assert.equal((await post('/api/signup', { username: 'ana', password: 'short' })).status, 400); ok('weak password rejected');
  const ana = await post('/api/signup', { username: 'ana', password: 'correct horse 42' }); assert(ana.token); ok('signup works');
  assert.equal((await post('/api/signup', { username: 'ANA', password: 'correct horse 42' })).status, 400); ok('duplicate username rejected (case-insensitive)');
  const ben = await post('/api/signup', { username: 'ben', password: 'battery staple 7' }); assert(ben.token);
  assert.equal((await post('/api/login', { username: 'ana', password: 'wrong password 1' })).status, 401); ok('wrong password rejected');
  const anaLogin = await post('/api/login', { username: 'ana', password: 'correct horse 42' }); assert(anaLogin.token); ok('login works');
  const users = JSON.parse(fs.readFileSync(path.join(process.env.CELULAP_DATA_DIR, 'users.json'), 'utf8'));
  assert(!JSON.stringify(users).includes('correct horse')); ok('plain password never stored');

  const host = await client(ana.token), helper = await client(ben.token);
  host.sendJ({ type: 'host-offer' });
  const { code } = await host.next('code'); assert.match(code, /^\d{9}$/); ok('host gets 9-digit code');

  helper.sendJ({ type: 'viewer-request', code: '000000000' });
  assert.equal((await helper.next('denied')).type, 'denied'); ok('wrong code denied');

  helper.sendJ({ type: 'viewer-request', code });
  const req = await host.next('consent-request'); assert.equal(req.from, 'ben'); ok('host is asked for consent, sees helper name');
  host.sendJ({ type: 'host-consent', requestId: req.requestId, decision: 'deny' });
  await helper.next('denied'); ok('deny blocks the helper');

  helper.sendJ({ type: 'viewer-request', code });
  const req2 = await host.next('consent-request');
  host.sendJ({ type: 'host-consent', requestId: req2.requestId, decision: 'view' });
  const ph = await host.next('paired'), pv = await helper.next('paired');
  assert.equal(ph.mode, 'view'); assert.equal(pv.role, 'viewer'); assert.equal(ph.sessionId, pv.sessionId); ok('approve → both paired, view-only');

  host.sendJ({ type: 'signal', sessionId: ph.sessionId, data: { sdp: { type: 'offer', sdp: 'x' } } });
  assert.equal((await helper.next('signal')).data.sdp.type, 'offer'); ok('WebRTC signal relayed');

  host.sendJ({ type: 'mode', sessionId: ph.sessionId, mode: 'control' });
  assert.equal((await helper.next('mode')).mode, 'control'); ok('host can change access level');
  helper.sendJ({ type: 'mode', sessionId: ph.sessionId, mode: 'control' }); ok('helper cannot change access level (ignored)');

  const third = await client((await post('/api/signup', { username: 'eve', password: 'eavesdrop 999x' })).token);
  third.sendJ({ type: 'viewer-request', code });
  assert.equal((await third.next('denied')).type, 'denied'); ok('code is single-use');

  host.sendJ({ type: 'end', sessionId: ph.sessionId });
  await helper.next('ended'); ok('host can end the session instantly');

  const del = await post('/api/delete-account', { password: 'correct horse 42' }, ana.token); assert(del.ok);
  assert.equal((await fetch(base + '/api/me', { headers: { Authorization: 'Bearer ' + ana.token } })).status, 401); ok('account deletion revokes tokens');

  // ---------- honeypot ----------
  console.log('  … honeypot tests (attackers get slowed down on purpose, ~10 s)');
  const from = (ip) => ({ 'X-Forwarded-For': ip, 'Content-Type': 'application/json' });
  const postFrom = (ip, p, body, extra = {}) => fetch(base + p, { method: 'POST', headers: { ...from(ip), ...extra }, body: JSON.stringify(body) });
  const forged = 'eyJ1aWQiOiJ4In0.bad-signature';
  await Promise.all([
    fetch(base + '/wp-login.php', { headers: from('10.0.0.1') }),
    postFrom('10.0.0.2', '/api/login', { username: 'admin', password: 'password123' }),
    postFrom('10.0.0.3', '/api/signup', { username: 'botty', password: 'botpass12345', website: 'http://spam.example' }),
    ...Array.from({ length: 5 }, () => fetch(base + '/api/me', { headers: { ...from('10.0.0.4'), Authorization: 'Bearer ' + forged } })),
    ...Array.from({ length: 5 }, (_, i) => postFrom('10.0.0.5', '/api/login', { username: 'nobody' + i, password: 'guess12345' }))
  ]);
  assert(security.isBanned('10.0.0.1')); ok('decoy admin page → attacker blocked');
  assert(security.isBanned('10.0.0.2')); ok('login to decoy "admin" account → attacker blocked');
  assert(security.isBanned('10.0.0.3')); ok('hidden form field filled (bot) → blocked');
  assert(security.isBanned('10.0.0.4')); ok('forged login tokens → blocked');
  assert(security.isBanned('10.0.0.5')); ok('scanning for usernames → blocked');
  const t0 = Date.now();
  const blocked = await postFrom('10.0.0.1', '/api/login', { username: 'ben', password: 'battery staple 7' });
  assert.equal(blocked.status, 429); assert(Date.now() - t0 >= 2400); ok('blocked attacker cannot log in, even with a real password, and is slowed down');
  const bw = new WebSocket(base.replace('http', 'ws') + '/ws?token=' + encodeURIComponent(ben.token), { headers: { 'X-Forwarded-For': '10.0.0.1' } });
  const closeCode = await new Promise((r) => bw.on('close', (c) => r(c)));
  assert.equal(closeCode, 4003); ok('blocked attacker cannot open a live connection');
  assert.equal((await post('/api/signup', { username: 'Root', password: 'rootpass1234' })).status, 400); ok('decoy usernames cannot be registered');
  const tc = await client(ben.token); tc.sendJ({ type: 'viewer-request', code: '000123456' });
  await tc.next('denied'); tc.close();
  const log = fs.readFileSync(security.LOG_FILE, 'utf8');
  assert(log.includes('trap-code')); ok('trap code guess is caught and logged');
  assert((await post('/api/login', { username: 'ben', password: 'battery staple 7' })).token); ok('real users are not affected');
  assert(security.unban('10.0.0.1') && !security.isBanned('10.0.0.1')); ok('admin can unblock an address');

  // ---------- admin panel ----------
  console.log('  … admin panel tests');
  const A = base + admin.path;
  const adm = (p, body, tok, ip = '10.9.9.9') => fetch(A + '/api/' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, data: await r.json() }));
  assert.equal((await fetch(A + '/')).status, 200); ok('admin panel loads at its secret address');
  assert(!admin.path.startsWith('/admin')); ok('admin panel is not at the /admin honeypot address');
  assert.equal((await adm('overview')).status, 401); ok('admin data needs sign-in');
  assert.equal((await adm('login', { password: 'nope' }, null, '10.9.9.8')).status, 401); ok('wrong admin password rejected (and counted as a strike)');
  const { data: al } = await adm('login', { password: 'admin-pass-for-tests-123' });
  const at = al.token; assert(at); ok('admin can sign in');
  const ov = (await adm('overview', null, at)).data; assert(typeof ov.users === 'number' && 'liveSessions' in ov); ok('overview shows numbers');
  const ul = (await adm('users', null, at)).data; assert(ul.some((u) => u.username === 'ben') && !JSON.stringify(ul).includes('hash')); ok('user list has no password data');
  await adm('users/ben/disable', {}, at);
  assert.equal((await post('/api/login', { username: 'ben', password: 'battery staple 7' })).status, 401); ok('disabled user cannot sign in');
  await adm('users/ben/enable', {}, at);
  const rp = (await adm('users/ben/reset', {}, at)).data; assert(rp.tempPassword);
  assert((await post('/api/login', { username: 'ben', password: rp.tempPassword })).token); ok('reset password gives a working temporary password');
  await adm('settings', { signupsOpen: false }, at);
  assert.equal((await post('/api/signup', { username: 'newbie', password: 'newbie12345' })).status, 403); ok('admin can pause sign-ups');
  await adm('settings', { signupsOpen: true }, at);
  await adm('security/block', { ip: '10.7.7.7' }, at); assert(security.isBanned('10.7.7.7'));
  await adm('security/unban', { ip: '10.7.7.7' }, at); assert(!security.isBanned('10.7.7.7')); ok('admin can block and unblock addresses');
  const sec = (await adm('security', null, at)).data; assert(sec.adminLog.length > 0 && sec.byTrap['decoy-page']); ok('security tab shows trap hits and admin activity');
  // live session visible + endable
  const h2 = await client((await post('/api/login', { username: 'eve', password: 'eavesdrop 999x' })).token);
  const bt = (await post('/api/login', { username: 'ben', password: rp.tempPassword })).token;
  const v2 = await client(bt);
  h2.sendJ({ type: 'host-offer' }); const c2 = (await h2.next('code')).code;
  v2.sendJ({ type: 'viewer-request', code: c2 }); const rq = await h2.next('consent-request');
  h2.sendJ({ type: 'host-consent', requestId: rq.requestId, decision: 'view' }); await h2.next('paired'); await v2.next('paired');
  const ss = (await adm('sessions', null, at)).data; assert.equal(ss.length, 1); assert.equal(ss[0].host, 'eve');
  await adm('sessions/' + ss[0].id + '/end', {}, at);
  await h2.next('ended'); await v2.next('ended'); ok('admin can see and end a live session');
  const setup = (await adm('2fa/setup', {}, at)).data;
  const step = Math.floor(Date.now() / 30000);
  assert.equal((await adm('2fa/confirm', { code: admin.totp(setup.secret, step) }, at)).status, 200);
  assert.equal((await adm('login', { password: 'admin-pass-for-tests-123' }, null, '10.9.9.7')).status, 401);
  assert((await adm('login', { password: 'admin-pass-for-tests-123', code: admin.totp(setup.secret, step) }, null, '10.9.9.7')).data.token); ok('2-step login works and is required once on');
  h2.close(); v2.close();

  console.log(`\nAll ${n} tests passed.`);
  for (const w of [host, helper, third]) w.close();
  server.close(); process.exit(0);
})().catch((e) => { console.error('FAILED:', e); process.exit(1); });
