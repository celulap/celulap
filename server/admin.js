// Celulap admin panel.
// • Lives at a secret address (ADMIN_PATH, or an auto-generated one printed at startup).
//   /admin itself is a honeypot trap — attackers who try it get blocked.
// • Needs ADMIN_PASSWORD. If it isn't set, the panel is switched off.
// • Optional 2-step login (Google Authenticator / any TOTP app).
// • Every failed admin login is a honeypot strike (5 = blocked for 24 h).
// • Every admin action is written to the security log.
// • Admins can never see screens or passwords — the server doesn't have them.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');

const TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // admin sign-in lasts 2 hours

// ---------- TOTP (RFC 6238), no dependencies ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32encode(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32decode(str) {
  let bits = 0, val = 0; const out = [];
  for (const c of str.replace(/[\s=]/g, '').toUpperCase()) {
    const i = B32.indexOf(c); if (i < 0) continue;
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totp(secret, step) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
function totpOk(secret, code) {
  const c = String(code || '').replace(/\D/g, ''); if (c.length !== 6) return false;
  const step = Math.floor(Date.now() / 30000);
  return [-1, 0, 1].some((d) => crypto.timingSafeEqual(Buffer.from(totp(secret, step + d)), Buffer.from(c)));
}

module.exports = function mountAdmin(app, { auth, security, live, settings, dataDir }) {
  const PASSWORD = process.env.ADMIN_PASSWORD || '';
  if (PASSWORD.length < 12) {
    console.log('Admin panel is OFF. Set ADMIN_PASSWORD (12+ characters) to turn it on.');
    return null;
  }

  // ---------- persistent admin settings ----------
  const FILE = path.join(dataDir, 'admin.json');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  if (!cfg.key) cfg.key = crypto.randomBytes(32).toString('hex');
  if (!cfg.path) cfg.path = '/manage-' + crypto.randomBytes(6).toString('hex');
  const save = () => { const t = FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(cfg, null, 2), { mode: 0o600 }); fs.renameSync(t, FILE); };
  save();

  let BASE = (process.env.ADMIN_PATH || cfg.path).replace(/\/+$/, '');
  if (!BASE.startsWith('/')) BASE = '/' + BASE;
  if (/^\/(admin|administrator|console|wp-|phpmyadmin)/i.test(BASE) || BASE === '' || BASE === '/') {
    BASE = cfg.path;
    console.log('ADMIN_PATH looks like a honeypot trap or is empty; using the secret path instead.');
  }

  // Password is hashed in memory right away; the plain text is not kept around.
  const salt = crypto.randomBytes(16);
  const pwHash = crypto.scryptSync(PASSWORD, salt, 64);
  const pwOk = (p) => typeof p === 'string' && crypto.timingSafeEqual(crypto.scryptSync(p, salt, 64), pwHash);

  const sign = (payload) => {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return body + '.' + crypto.createHmac('sha256', cfg.key).update(body).digest('base64url');
  };
  const verify = (tok) => {
    if (typeof tok !== 'string' || !tok.includes('.')) return false;
    const [body, mac] = tok.split('.');
    const exp = crypto.createHmac('sha256', cfg.key).update(body).digest('base64url');
    if (!mac || mac.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(exp))) return false;
    try { const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.exp > Date.now() && p.v === (cfg.tokenVersion || 0); } catch { return false; }
  };

  const r = express.Router();
  r.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex, nofollow'); next(); });

  // Panel files (kept out of the public folder)
  const UI = path.join(__dirname, 'admin-ui');
  r.get('/', (req, res) => { if (!req.originalUrl.endsWith('/')) return res.redirect(BASE + '/'); res.sendFile(path.join(UI, 'index.html')); });
  r.get('/panel.js', (req, res) => res.sendFile(path.join(UI, 'panel.js')));
  r.get('/panel.css', (req, res) => res.sendFile(path.join(UI, 'panel.css')));

  const act = (req, what) => security.record('admin-action', req.ip, what);

  r.post('/api/login', (req, res) => {
    const { password, code } = req.body || {};
    if (!pwOk(password) || (cfg.totpOn && !totpOk(cfg.totpSecret, code))) {
      security.strike(req.ip, 'admin-login-failed', '');
      return security.tarpit(res, 401, { error: cfg.totpOn ? 'Wrong password or 2-step code.' : 'Wrong password.' });
    }
    act(req, 'signed in');
    res.json({ token: sign({ exp: Date.now() + TOKEN_TTL_MS, v: cfg.tokenVersion || 0 }), needs2fa: !!cfg.totpOn });
  });
  r.get('/api/login-info', (req, res) => res.json({ totpOn: !!cfg.totpOn }));

  // Everything below needs an admin token.
  r.use('/api', (req, res, next) => {
    const h = req.headers.authorization || '';
    const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!verify(tok)) { if (tok) security.strike(req.ip, 'admin-bad-token', req.path); return res.status(401).json({ error: 'Please sign in.' }); }
    next();
  });

  r.get('/api/overview', (req, res) => {
    const events = security.readEvents();
    const day = Date.now() - 24 * 3600 * 1000;
    const traps24 = events.filter((e) => new Date(e.t) > day && e.trap !== 'admin-action' && e.trap !== 'BANNED').length;
    res.json({
      users: auth.userCount(), ...live.stats(),
      blockedNow: security.activeBans().length, trapHits24h: traps24,
      uptimeMin: Math.round(process.uptime() / 60), memoryMB: Math.round(process.memoryUsage().rss / 1048576),
      signupsOpen: settings.get().signupsOpen, totpOn: !!cfg.totpOn
    });
  });

  // ---------- users ----------
  r.get('/api/users', (req, res) => {
    const q = String(req.query.q || '').toLowerCase();
    const online = live.onlineUsers();
    res.json(auth.adminList().filter((u) => !q || u.username.toLowerCase().includes(q)).slice(0, 500)
      .map(({ id, ...u }) => ({ ...u, online: online.has(id) })));
  });
  r.post('/api/users/:name/:action', (req, res) => {
    const { name, action } = req.params;
    const u = auth.adminGet(name);
    if (!u) return res.status(404).json({ error: 'No such user.' });
    const id = u.id;
    let out = { ok: true };
    switch (action) {
      case 'disable': auth.adminSetDisabled(name, true); live.disconnectUser(id); break;
      case 'enable': auth.adminSetDisabled(name, false); break;
      case 'signout': auth.adminSignOut(name); live.disconnectUser(id); break;
      case 'reset': { const r2 = auth.adminResetPassword(name); live.disconnectUser(id); out = { ok: true, tempPassword: r2.temp }; break; }
      case 'delete': auth.adminDelete(name); live.disconnectUser(id); break;
      default: return res.status(400).json({ error: 'Unknown action.' });
    }
    act(req, `${action} user ${u.username}`);
    res.json(out);
  });

  // ---------- live sessions (in memory only, never stored) ----------
  r.get('/api/sessions', (req, res) => res.json(live.listSessions()));
  r.post('/api/sessions/:id/end', (req, res) => {
    const ok = live.endSession(req.params.id);
    if (ok) act(req, 'ended a live session');
    res.json({ ok });
  });

  // ---------- security ----------
  r.get('/api/security', (req, res) => {
    const events = security.readEvents().filter((e) => e.trap !== 'admin-action');
    const byTrap = {};
    for (const e of events) if (e.trap !== 'BANNED') byTrap[e.trap] = (byTrap[e.trap] || 0) + 1;
    res.json({ byTrap, recent: events.slice(-200).reverse(), bans: security.activeBans(), adminLog: security.readEvents().filter((e) => e.trap === 'admin-action').slice(-50).reverse() });
  });
  const ipOk = (ip) => typeof ip === 'string' && /^[0-9a-fA-F:.]{3,45}$/.test(ip);
  r.post('/api/security/unban', (req, res) => {
    const { ip } = req.body || {}; if (!ipOk(ip)) return res.status(400).json({ error: 'Invalid address.' });
    security.unban(ip); act(req, `unblocked ${ip}`); res.json({ ok: true });
  });
  r.post('/api/security/block', (req, res) => {
    const { ip } = req.body || {}; if (!ipOk(ip)) return res.status(400).json({ error: 'Invalid address.' });
    if (ip === req.ip) return res.status(400).json({ error: "That's your own address." });
    security.ban(ip, 'manual-block', 'by admin'); act(req, `blocked ${ip}`); res.json({ ok: true });
  });

  // ---------- settings ----------
  r.post('/api/settings', (req, res) => {
    const b = req.body || {};
    if (typeof b.signupsOpen === 'boolean') { settings.set({ signupsOpen: b.signupsOpen }); act(req, `sign-ups ${b.signupsOpen ? 'opened' : 'closed'}`); }
    res.json(settings.get());
  });
  r.post('/api/signout-all-admins', (req, res) => { cfg.tokenVersion = (cfg.tokenVersion || 0) + 1; save(); act(req, 'signed out all admin sessions'); res.json({ ok: true }); });

  // ---------- 2-step login ----------
  r.post('/api/2fa/setup', (req, res) => {
    cfg.pendingSecret = b32encode(crypto.randomBytes(20)); save();
    res.json({ secret: cfg.pendingSecret, uri: `otpauth://totp/Celulap:admin?secret=${cfg.pendingSecret}&issuer=Celulap` });
  });
  r.post('/api/2fa/confirm', (req, res) => {
    if (!cfg.pendingSecret || !totpOk(cfg.pendingSecret, (req.body || {}).code)) return res.status(400).json({ error: "That code didn't match. Try the newest code." });
    cfg.totpSecret = cfg.pendingSecret; cfg.totpOn = true; delete cfg.pendingSecret; save();
    act(req, '2-step login turned ON'); res.json({ ok: true });
  });
  r.post('/api/2fa/off', (req, res) => {
    if (!pwOk((req.body || {}).password)) return res.status(400).json({ error: 'Wrong password.' });
    cfg.totpOn = false; delete cfg.totpSecret; save();
    act(req, '2-step login turned OFF'); res.json({ ok: true });
  });

  app.use(BASE, r);
  console.log(`Admin panel is ON at: ${BASE}/   (keep this address secret)`);
  return { path: BASE, totp, b32decode };
};
module.exports.totp = totp;
