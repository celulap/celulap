// Celulap server: accounts + signaling only.
// Screen video, mouse and keyboard travel peer-to-peer over WebRTC (encrypted
// with DTLS-SRTP). This server only introduces the two sides and relays the
// consent decision; it never receives or stores what is on anyone's screen.
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const DATA_DIR = require('./datadir');
const auth = require('./auth');
const security = require('./security');
const settings = require('./settings');
const mountAdmin = require('./admin');

const PORT = Number(process.env.PORT || 8080);
const CODE_TTL_MS = 10 * 60 * 1000;   // a support code lives 10 minutes
const CONSENT_TTL_MS = 60 * 1000;     // host has 60 s to answer a request

const app = express();
app.disable('x-powered-by');
// Behind a reverse proxy / host like Render, Railway, Cloudflare: set TRUST_PROXY=1 so we see real visitor IPs.
const TRUST_PROXY = Number(process.env.TRUST_PROXY || 0);
if (TRUST_PROXY) app.set('trust proxy', TRUST_PROXY);
function wsIp(req) {
  if (TRUST_PROXY) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (xff.length) return xff[Math.max(0, xff.length - TRUST_PROXY)];
  }
  return req.socket.remoteAddress;
}
// Honeypot first: blocked addresses and decoy-page visitors never reach the app.
app.use(security.guard);
app.use(express.json({ limit: '10kb' }));

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'");
  next();
});

// ---------- simple rate limiter (in memory) ----------
const buckets = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const b = buckets.get(key) || { count: 0, reset: now + windowMs };
  if (now > b.reset) { b.count = 0; b.reset = now + windowMs; }
  b.count += 1;
  buckets.set(key, b);
  return b.count > max;
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k); }, 60_000).unref();

// CORS for the desktop app (loads its UI from disk). Safe because the API uses
// bearer tokens, not cookies — another site can't act as a signed-in user.
app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const user = auth.verifyToken(token);
  if (!user) {
    if (auth.isForgedToken(token)) security.strike(req.ip, 'forged-token', req.path);
    return res.status(401).json({ error: 'Please sign in again.' });
  }
  req.user = user;
  next();
}

// ---------- account API ----------
app.post('/api/signup', (req, res) => {
  if (security.checkAuthTraps(req, res, 'signup')) return;
  if (!settings.get().signupsOpen) return res.status(403).json({ error: 'New sign-ups are paused right now. Please try again later.' });
  if (limited('signup:' + req.ip, 10, 60 * 60 * 1000)) return res.status(429).json({ error: 'Too many sign-ups. Try later.' });
  const r = auth.signup(req.body.username, req.body.password);
  res.status(r.error ? 400 : 200).json(r);
});

app.post('/api/login', (req, res) => {
  if (security.checkAuthTraps(req, res, 'login')) return;
  const u = String(req.body.username || '').toLowerCase();
  if (limited('login-ip:' + req.ip, 30, 15 * 60 * 1000) || limited('login-user:' + u, 8, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many attempts. Wait 15 minutes.' });
  }
  const r = auth.login(req.body.username, req.body.password);
  // Guessing usernames that don't exist = account scanning → strike.
  if (r.error && !auth.userExists(req.body.username)) security.strike(req.ip, 'unknown-user-login', u);
  res.status(r.error ? 401 : 200).json(r);
});

app.get('/api/me', requireAuth, (req, res) => res.json({ username: req.user.username }));

app.post('/api/change-password', requireAuth, (req, res) => {
  const r = auth.changePassword(req.user.username, req.body.oldPassword, req.body.newPassword);
  res.status(r.error ? 400 : 200).json(r);
});

app.post('/api/delete-account', requireAuth, (req, res) => {
  const r = auth.deleteAccount(req.user.username, req.body.password);
  if (r.ok) disconnectUser(req.user.id);
  res.status(r.error ? 400 : 200).json(r);
});

// ICE (STUN/TURN) settings for WebRTC. Set TURN_URL/TURN_USER/TURN_PASS for
// networks where direct peer-to-peer connections are blocked.
// Network helpers for WebRTC. STUN finds a direct path; TURN is a relay used only when a direct
// path is blocked (strict routers, mobile carriers, offices). The relay only forwards encrypted
// packets — it can't see the screen. Set CF_TURN_KEY_ID + CF_TURN_API_TOKEN (Cloudflare Realtime
// TURN) or TURN_URL + TURN_USER + TURN_PASS (any TURN server) to turn it on.
const STUN = (process.env.STUN_URLS || 'stun:stun.cloudflare.com:3478,stun:stun.l.google.com:19302').split(',');
async function cloudflareTurn() {
  const id = process.env.CF_TURN_KEY_ID, token = process.env.CF_TURN_API_TOKEN;
  if (!id || !token || typeof fetch !== 'function') return null;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 6 * 60 * 60 })
    });
    clearTimeout(t);
    if (!r.ok) { console.warn('TURN credentials failed:', r.status); return null; }
    const j = await r.json();
    const list = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : [];
    return list.length ? list : null;
  } catch (e) { console.warn('TURN credentials failed:', e.message); return null; }
}
app.get('/api/ice', requireAuth, async (req, res) => {
  if (limited('ice:' + req.user.id, 60, 60 * 60 * 1000)) return res.json({ iceServers: [{ urls: STUN }] });
  const iceServers = [{ urls: STUN }];
  const cf = await cloudflareTurn();
  if (cf) iceServers.push(...cf);
  else if (process.env.TURN_URL) {
    iceServers.push({ urls: process.env.TURN_URL.split(','), username: process.env.TURN_USER, credential: process.env.TURN_PASS });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ iceServers });
});

// Pages are always re-checked; versioned files (?v=…) can be cached for a long time.
app.use(express.static(path.join(__dirname, 'public'), {
  index: 'index.html',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
  }
}));

// ---------- signaling over WebSocket ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });

const clients = new Map();   // ws -> { user, code, sessionId }
const codes = new Map();     // code -> { hostWs, expires }
const pending = new Map();   // requestId -> { hostWs, viewerWs, code, expires }
const sessions = new Map();  // sessionId -> { hostWs, viewerWs, mode, hostId, viewerId, hostName, viewerName }
// If someone's internet blips, their side of a session waits this long for them to come back.
// The video and control link is peer-to-peer, so it usually keeps working the whole time.
const RESUME_GRACE_MS = 90 * 1000;

function send(ws, msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }

function newCode() {
  let c;
  // Codes starting with 000 are never issued — they are trap codes for scanners.
  do { c = String(crypto.randomInt(1e6, 1e9)).padStart(9, '0'); } while (codes.has(c) || security.isTrapCode(c));
  return c;
}

function peerOf(sessionId, ws) {
  const s = sessions.get(sessionId);
  if (!s) return null;
  if (s.hostWs === ws) return s.viewerWs;
  if (s.viewerWs === ws) return s.hostWs;
  return null;
}

function endSession(sessionId, reason, from) {
  const s = sessions.get(sessionId);
  if (!s) return;
  sessions.delete(sessionId);
  if (s.graceTimer) clearTimeout(s.graceTimer);
  for (const ws of [s.hostWs, s.viewerWs]) {
    const c = clients.get(ws);
    if (c && c.sessionId === sessionId) c.sessionId = null;
    if (ws !== from) send(ws, { type: 'ended', sessionId, reason });
  }
}

function cleanup(ws) {
  const c = clients.get(ws);
  if (!c) return;
  if (c.code) codes.delete(c.code);
  for (const [id, p] of pending) {
    if (p.hostWs === ws) { send(p.viewerWs, { type: 'denied', reason: 'The other person went offline.' }); pending.delete(id); }
    else if (p.viewerWs === ws) { send(p.hostWs, { type: 'request-cancelled', requestId: id }); pending.delete(id); }
  }
  if (c.sessionId) {
    // Don't end the session on a network blip: keep it open so this person can reconnect.
    const s = sessions.get(c.sessionId);
    if (s) {
      if (s.hostWs === ws) s.hostWs = null;
      if (s.viewerWs === ws) s.viewerWs = null;
      if (!s.hostWs && !s.viewerWs) endSession(c.sessionId, 'The other person disconnected.', ws);
      else {
        const id = c.sessionId;
        if (s.graceTimer) clearTimeout(s.graceTimer);
        s.graceTimer = setTimeout(() => {
          const cur = sessions.get(id);
          if (cur && (!cur.hostWs || !cur.viewerWs)) endSession(id, 'The other person disconnected.');
        }, RESUME_GRACE_MS);
        s.graceTimer.unref?.();
      }
    }
  }
  clients.delete(ws);
}

function disconnectUser(userId) {
  for (const [ws, c] of clients) if (c.user.id === userId) {
    if (c.sessionId) endSession(c.sessionId, 'The session was ended.', ws);
    ws.close(4001, 'account deleted');
  }
}

wss.on('connection', (ws, req) => {
  const ip = wsIp(req);
  if (security.isBanned(ip)) { ws.close(4003, 'blocked'); return; }
  const url = new URL(req.url, 'http://x');
  const token = url.searchParams.get('token');
  const user = auth.verifyToken(token);
  if (!user) {
    if (auth.isForgedToken(token)) security.strike(ip, 'forged-token', 'websocket');
    ws.close(4001, 'unauthorized'); return;
  }
  clients.set(ws, { user, code: null, sessionId: null, ip });
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    const me = clients.get(ws);
    if (!me || typeof msg.type !== 'string') return;

    switch (msg.type) {
      // Host: "I want help — give me a code"
      case 'host-offer': {
        if (me.code) codes.delete(me.code);
        me.code = newCode();
        codes.set(me.code, { hostWs: ws, expires: Date.now() + CODE_TTL_MS });
        send(ws, { type: 'code', code: me.code, expiresInSec: CODE_TTL_MS / 1000 });
        break;
      }
      case 'host-cancel': {
        if (me.code) codes.delete(me.code);
        me.code = null;
        break;
      }
      // Helper: "Let me connect to code X"
      case 'viewer-request': {
        if (security.isBanned(me.ip)) { ws.close(4003, 'blocked'); return; }
        if (limited('code-try:' + me.user.id, 10, 10 * 60 * 1000)) {
          security.strike(me.ip, 'code-scanning', me.user.username);
          return send(ws, { type: 'denied', reason: 'Too many attempts. Wait 10 minutes.' });
        }
        const code = String(msg.code || '').replace(/\D/g, '');
        if (security.isTrapCode(code)) {
          security.strike(me.ip, 'trap-code', me.user.username);
          return send(ws, { type: 'denied', reason: 'That code is not valid or has expired.' });
        }
        const entry = codes.get(code);
        if (!entry || Date.now() > entry.expires || entry.hostWs === ws) {
          return send(ws, { type: 'denied', reason: 'That code is not valid or has expired.' });
        }
        const requestId = crypto.randomUUID();
        pending.set(requestId, { hostWs: entry.hostWs, viewerWs: ws, code, expires: Date.now() + CONSENT_TTL_MS });
        send(entry.hostWs, { type: 'consent-request', requestId, from: me.user.username, timeoutSec: CONSENT_TTL_MS / 1000 });
        send(ws, { type: 'waiting', message: 'Waiting for the other person to allow access…' });
        break;
      }
      // Host answers: deny | view | control
      case 'host-consent': {
        const p = pending.get(msg.requestId);
        if (!p || p.hostWs !== ws) return;
        pending.delete(msg.requestId);
        const decision = ['view', 'control'].includes(msg.decision) ? msg.decision : 'deny';
        if (decision === 'deny' || Date.now() > p.expires) {
          return send(p.viewerWs, { type: 'denied', reason: 'The other person declined.' });
        }
        // Code is single-use.
        codes.delete(p.code);
        me.code = null;
        const sessionId = crypto.randomUUID();
        const viewer = clients.get(p.viewerWs);
        sessions.set(sessionId, {
          hostWs: ws, viewerWs: p.viewerWs, mode: decision, startedAt: Date.now(),
          hostId: me.user.id, viewerId: viewer ? viewer.user.id : null,
          hostName: me.user.username, viewerName: viewer ? viewer.user.username : '?'
        });
        me.sessionId = sessionId;
        if (viewer) viewer.sessionId = sessionId;
        send(ws, { type: 'paired', sessionId, role: 'host', mode: decision, peer: viewer ? viewer.user.username : '' });
        send(p.viewerWs, { type: 'paired', sessionId, role: 'viewer', mode: decision, peer: me.user.username });
        break;
      }
      // WebRTC offer/answer/ICE — relayed untouched, never stored.
      case 'signal': {
        const peer = peerOf(msg.sessionId, ws);
        if (peer) send(peer, { type: 'signal', sessionId: msg.sessionId, data: msg.data });
        break;
      }
      // Host changed permission level mid-session (e.g. control -> view)
      case 'mode': {
        const s = sessions.get(msg.sessionId);
        if (s && s.hostWs === ws && ['view', 'control'].includes(msg.mode)) {
          s.mode = msg.mode;
          send(s.viewerWs, { type: 'mode', sessionId: msg.sessionId, mode: msg.mode });
        }
        break;
      }
      // Came back after a network blip: re-attach to the session we were in.
      case 'resume': {
        const s = sessions.get(msg.sessionId);
        if (!s) return send(ws, { type: 'ended', sessionId: msg.sessionId, reason: 'The session was ended.' });
        if (s.hostId === me.user.id && !s.hostWs) s.hostWs = ws;
        else if (s.viewerId === me.user.id && !s.viewerWs) s.viewerWs = ws;
        else if (s.hostWs !== ws && s.viewerWs !== ws) return;
        me.sessionId = msg.sessionId;
        if (s.hostWs && s.viewerWs && s.graceTimer) { clearTimeout(s.graceTimer); s.graceTimer = null; }
        send(ws, { type: 'resumed', sessionId: msg.sessionId, mode: s.mode });
        break;
      }
      case 'end': {
        if (peerOf(msg.sessionId, ws)) endSession(msg.sessionId, 'The session was ended.', ws);
        break;
      }
    }
  });

  ws.on('close', () => cleanup(ws));
});

// Expire stale codes/requests and drop dead sockets.
setInterval(() => {
  const now = Date.now();
  for (const [code, e] of codes) if (now > e.expires) {
    codes.delete(code);
    const c = clients.get(e.hostWs);
    if (c && c.code === code) { c.code = null; send(e.hostWs, { type: 'code-expired' }); }
  }
  for (const [id, p] of pending) if (now > p.expires) {
    pending.delete(id);
    send(p.viewerWs, { type: 'denied', reason: 'No answer from the other person.' });
    send(p.hostWs, { type: 'request-cancelled', requestId: id });
  }
}, 5000).unref();
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
}, 30000).unref();

// ---------- admin panel ----------
const live = {
  stats: () => ({ online: clients.size, liveSessions: sessions.size, codesWaiting: codes.size }),
  onlineUsers: () => new Set([...clients.values()].map((c) => c.user.id)),
  listSessions: () => [...sessions].map(([id, s]) => ({
    id, mode: s.mode, startedAt: s.startedAt,
    host: s.hostName || '?', helper: s.viewerName || '?'
  })),
  endSession: (id) => { if (!sessions.has(id)) return false; endSession(id, 'The session was ended by an administrator.'); return true; },
  disconnectUser
};
const admin = mountAdmin(app, { auth, security, live, settings, dataDir: DATA_DIR });

// Start listening. (Hosts like Hostinger load this file through their own
// starter, so we can't rely on require.main — only the test suite skips this.)
if (!process.env.CELULAP_TEST) {
  server.listen(PORT, () => console.log(`Celulap server listening on port ${PORT} · data in ${DATA_DIR}`));
}
module.exports = { server, security, admin, settings };
