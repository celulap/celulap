// Celulap honeypot ("honeycomb") defence.
//
// Real users never touch any of these traps. Anyone who does is almost
// certainly a bot or attacker, so we quietly log them, slow them down and
// block their address — before they ever reach a real account or session.
//
//   Trap 1  Decoy admin pages   (/admin, /wp-login.php, /.env, /phpmyadmin …)
//   Trap 2  Decoy accounts      (admin, root, test …) — can't be registered; any login try = attacker
//   Trap 3  Hidden form field   invisible to people, bots fill it in
//   Trap 4  Trap codes          codes starting 000 are never issued; guessing them = code scanner
//   Trap 5  Forged tokens       a token with a bad signature = someone tampering
//   Trap 6  Strikes             repeated failed logins / code guesses add up to a block
//
// Blocked addresses get a slow, boring answer (a "tarpit") so automated
// tools waste their time, and can't open a WebSocket at all.
const fs = require('fs');
const path = require('path');

const DATA_DIR = require('./datadir');
const LOG_FILE = path.join(DATA_DIR, 'security-log.jsonl');
const BANS_FILE = path.join(DATA_DIR, 'bans.json');
const BAN_MS = Number(process.env.BAN_HOURS || 24) * 3600 * 1000;
const LOG_KEEP_MS = 30 * 24 * 3600 * 1000; // security log kept 30 days
const STRIKES_TO_BAN = 5;
const ALERT_WEBHOOK = process.env.ALERT_WEBHOOK_URL || ''; // optional: Discord/Slack/any URL that accepts JSON

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

// ---------- trap lists ----------
const DECOY_USERNAMES = new Set([
  'admin', 'administrator', 'root', 'test', 'tester', 'guest', 'user', 'support', 'sysadmin',
  'superuser', 'celulap', 'owner', 'webmaster', 'demo', 'operator', 'manager', 'api', 'system'
]);
const DECOY_PATHS = [
  /^\/admin(\/|$)/i, /^\/administrator/i, /^\/wp-(login|admin)/i, /^\/xmlrpc\.php/i, /^\/phpmyadmin/i,
  /^\/pma(\/|$)/i, /^\/\.env/i, /^\/\.git/i, /^\/config(\.php|\.json|\.yml)?$/i, /^\/backup/i,
  /^\/server-status/i, /^\/cgi-bin/i, /^\/shell/i, /^\/api\/admin/i, /^\/api\/users\/?$/i,
  /^\/api\/debug/i, /^\/console/i, /\.php$/i, /^\/actuator/i, /^\/login\.(asp|aspx|jsp)$/i
];
const HONEY_FIELD = 'website'; // hidden input name in the sign-in form
const isTrapCode = (code) => /^000/.test(code);

// ---------- state ----------
let bans = {};
try { bans = JSON.parse(fs.readFileSync(BANS_FILE, 'utf8')); } catch { bans = {}; }
const strikes = new Map(); // ip -> { n, reset }

function saveBans() {
  const tmp = BANS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(bans, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, BANS_FILE);
  try { lastMtime = fs.statSync(BANS_FILE).mtimeMs; } catch {}
}

function pruneLog() {
  try {
    const cutoff = Date.now() - LOG_KEEP_MS;
    const keep = fs.readFileSync(LOG_FILE, 'utf8').split('\n').filter((l) => {
      try { return l && new Date(JSON.parse(l).t).getTime() > cutoff; } catch { return false; }
    });
    fs.writeFileSync(LOG_FILE, keep.join('\n') + (keep.length ? '\n' : ''), { mode: 0o600 });
  } catch { /* no log yet */ }
}
pruneLog();
setInterval(pruneLog, 24 * 3600 * 1000).unref();

function clean(v) { return String(v || '').replace(/[^\x20-\x7e]/g, '?').slice(0, 120); }

function record(trap, ip, detail = '') {
  const ev = { t: new Date().toISOString(), trap, ip: clean(ip), detail: clean(detail) };
  try { fs.appendFileSync(LOG_FILE, JSON.stringify(ev) + '\n', { mode: 0o600 }); } catch {}
  return ev;
}

function alert(ev) {
  if (!ALERT_WEBHOOK || typeof fetch !== 'function') return;
  const text = `🍯 Celulap honeypot: blocked ${ev.ip} — ${ev.trap}${ev.detail ? ' (' + ev.detail + ')' : ''}`;
  fetch(ALERT_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text }) }).catch(() => {});
}

// Pick up changes made by security-report.js (e.g. --unban) while the server runs.
let lastMtime = 0, lastCheck = 0;
function syncBans() {
  const now = Date.now(); if (now - lastCheck < 1000) return; lastCheck = now;
  try { const m = fs.statSync(BANS_FILE).mtimeMs; if (m !== lastMtime) { lastMtime = m; bans = JSON.parse(fs.readFileSync(BANS_FILE, 'utf8')); } } catch {}
}
function isBanned(ip) {
  syncBans();
  const b = bans[ip];
  if (!b) return false;
  if (Date.now() > b.until) { delete bans[ip]; saveBans(); return false; }
  return true;
}

function ban(ip, trap, detail) {
  const ev = record(trap, ip, detail);
  if (isBanned(ip)) return;
  bans[ip] = { until: Date.now() + BAN_MS, trap, at: ev.t };
  saveBans();
  record('BANNED', ip, `${trap} for ${BAN_MS / 3600000}h`);
  alert(ev);
}

function strike(ip, trap, detail) {
  record(trap, ip, detail);
  const now = Date.now();
  const s = strikes.get(ip) || { n: 0, reset: now + 3600 * 1000 };
  if (now > s.reset) { s.n = 0; s.reset = now + 3600 * 1000; }
  s.n += 1;
  strikes.set(ip, s);
  if (s.n >= STRIKES_TO_BAN) ban(ip, 'too-many-strikes', trap);
}

function unban(ip) { lastCheck = 0; syncBans(); const had = !!bans[ip]; delete bans[ip]; strikes.delete(ip); saveBans(); return had; }

// Slow, boring reply for attackers. Looks like a normal failure.
function tarpit(res, status = 401, body = { error: 'Invalid username or password.' }) {
  const delay = 2500 + Math.floor(Math.random() * 2500);
  setTimeout(() => { if (!res.headersSent) res.status(status).json(body); }, delay);
}

// ---------- Express middleware ----------
function guard(req, res, next) {
  const ip = req.ip;
  if (isBanned(ip)) return tarpit(res, 429, { error: 'Too many requests. Try again later.' });
  if (DECOY_PATHS.some((re) => re.test(req.path))) {
    ban(ip, 'decoy-page', `${req.method} ${req.path}`);
    // Pretend there's a login page so scanners keep wasting time.
    return setTimeout(() => res.status(200).type('html').send('<!doctype html><title>Admin login</title><form method="post"><input name="user"><input name="pass" type="password"><button>Login</button></form>'), 3000);
  }
  next();
}

// Called from /api/login and /api/signup before anything else.
// Returns true if the request was a trap hit (and has been answered).
function checkAuthTraps(req, res, kind) {
  const ip = req.ip;
  const body = req.body || {};
  if (body[HONEY_FIELD]) { ban(ip, 'hidden-field', kind); tarpit(res, kind === 'signup' ? 400 : 401, { error: kind === 'signup' ? 'Could not create account.' : 'Invalid username or password.' }); return true; }
  const u = String(body.username || '').toLowerCase();
  if (kind === 'login' && DECOY_USERNAMES.has(u)) { ban(ip, 'decoy-account', u); tarpit(res); return true; }
  return false;
}

function readEvents() {
  try { return fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
}
function activeBans() {
  const now = Date.now();
  return Object.entries(bans).filter(([, b]) => b.until > now).map(([ip, b]) => ({ ip, ...b }));
}

module.exports = {
  readEvents, activeBans,
  guard, checkAuthTraps, strike, ban, unban, isBanned, record, tarpit,
  isTrapCode, DECOY_USERNAMES, LOG_FILE, BANS_FILE, STRIKES_TO_BAN
};
