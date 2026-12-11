// Celulap — accounts and tokens.
// Passwords are hashed with scrypt (built into Node) and a per-user salt.
// The plain password is never stored or logged.
const crypto = require('crypto');
const { DECOY_USERNAMES } = require('./security');
const fs = require('fs');
const path = require('path');

const DATA_DIR = require('./datadir');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SECRET_FILE = path.join(DATA_DIR, 'secret.key');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

function loadSecret() {
  if (process.env.CELULAP_SECRET) return Buffer.from(process.env.CELULAP_SECRET, 'utf8');
  if (fs.existsSync(SECRET_FILE)) return fs.readFileSync(SECRET_FILE);
  const s = crypto.randomBytes(64);
  fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 });
  return s;
}
const SECRET = loadSecret();

// ---------- tiny JSON user store (atomic writes) ----------
let users = {};
if (fs.existsSync(USERS_FILE)) {
  try { users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')); } catch { users = {}; }
}
function save() {
  const tmp = USERS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(users, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, USERS_FILE);
}

// ---------- validation ----------
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
function validateUsername(u) {
  if (typeof u !== 'string' || !USERNAME_RE.test(u)) {
    return 'Username must be 3-32 characters: letters, numbers, dot, dash or underscore.';
  }
  if (DECOY_USERNAMES.has(u.toLowerCase())) return 'That username is not available.';
  return null;
}
function validatePassword(p) {
  if (typeof p !== 'string' || p.length < 10) return 'Password must be at least 10 characters.';
  if (p.length > 200) return 'Password is too long.';
  if (!/[a-zA-Z]/.test(p) || !/[0-9]/.test(p)) return 'Password needs at least one letter and one number.';
  return null;
}

// ---------- hashing ----------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
function hashPassword(password, salt = crypto.randomBytes(16)) {
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}
function verifyPassword(password, record) {
  const { hash } = hashPassword(password, Buffer.from(record.salt, 'hex'));
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(record.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// Used so that "unknown user" takes the same time as "wrong password".
const DUMMY = hashPassword('celulap-dummy-password-1');

// ---------- tokens (HMAC-signed, stateless) ----------
function b64url(buf) { return Buffer.from(buf).toString('base64url'); }
function sign(payload) {
  const body = b64url(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function verifyToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  const a = Buffer.from(mac || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (!payload.exp || Date.now() > payload.exp) return null;
  const user = users[payload.username.toLowerCase()];
  // Token is invalid if the account was deleted or the password changed since it was issued.
  if (!user || user.disabled || user.id !== payload.uid || user.tokenVersion !== payload.v) return null;
  return { id: user.id, username: user.username };
}
// True when a token is well-formed but its signature is wrong (tampering),
// as opposed to simply expired or missing.
function isForgedToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return false;
  const [body, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(body || '').digest('base64url');
  const a = Buffer.from(mac || ''), b = Buffer.from(expected);
  return !(a.length === b.length && crypto.timingSafeEqual(a, b));
}
function userExists(username) { return typeof username === 'string' && !!users[username.toLowerCase()]; }
function issueToken(user) {
  return sign({ uid: user.id, username: user.username, v: user.tokenVersion, exp: Date.now() + TOKEN_TTL_MS });
}

// ---------- account operations ----------
function signup(username, password) {
  const err = validateUsername(username) || validatePassword(password);
  if (err) return { error: err };
  const key = username.toLowerCase();
  if (users[key]) return { error: 'That username is taken.' };
  const { salt, hash } = hashPassword(password);
  users[key] = {
    id: crypto.randomUUID(),
    username,
    salt,
    hash,
    tokenVersion: 1,
    createdAt: new Date().toISOString().slice(0, 10) // date only — no more than we need
  };
  save();
  return { token: issueToken(users[key]), username };
}

function login(username, password) {
  if (typeof username !== 'string' || typeof password !== 'string') return { error: 'Invalid username or password.' };
  const user = users[username.toLowerCase()];
  if (!user) { verifyPassword(password, DUMMY); return { error: 'Invalid username or password.' }; }
  if (!verifyPassword(password, user)) return { error: 'Invalid username or password.' };
  if (user.disabled) return { error: 'This account has been disabled. Contact support.' };
  return { token: issueToken(user), username: user.username };
}

function changePassword(username, oldPassword, newPassword) {
  const user = users[username.toLowerCase()];
  if (!user || !verifyPassword(oldPassword, user)) return { error: 'Current password is wrong.' };
  const err = validatePassword(newPassword);
  if (err) return { error: err };
  Object.assign(user, hashPassword(newPassword));
  user.tokenVersion += 1; // signs out every other device
  save();
  return { token: issueToken(user), username: user.username };
}

function deleteAccount(username, password) {
  const key = username.toLowerCase();
  const user = users[key];
  if (!user || !verifyPassword(password, user)) return { error: 'Password is wrong.' };
  delete users[key];
  save();
  return { ok: true };
}

// ---------- admin operations (no access to passwords — only hashes exist) ----------
function adminList() {
  return Object.values(users).map((u) => ({ id: u.id, username: u.username, createdAt: u.createdAt, disabled: !!u.disabled }))
    .sort((a, b) => a.username.localeCompare(b.username));
}
function adminGet(username) { return typeof username === 'string' ? users[username.toLowerCase()] || null : null; }
function adminSetDisabled(username, disabled) {
  const u = adminGet(username); if (!u) return null;
  u.disabled = !!disabled; if (disabled) u.tokenVersion += 1; save(); return u;
}
function adminSignOut(username) { const u = adminGet(username); if (!u) return null; u.tokenVersion += 1; save(); return u; }
function adminResetPassword(username) {
  const u = adminGet(username); if (!u) return null;
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
  let temp = ''; for (let i = 0; i < 10; i++) temp += abc[crypto.randomInt(abc.length)];
  temp += crypto.randomInt(10, 99); // letters + digits, meets the password rules
  Object.assign(u, hashPassword(temp)); u.tokenVersion += 1; save();
  return { user: u, temp };
}
function adminDelete(username) {
  const u = adminGet(username); if (!u) return null;
  delete users[username.toLowerCase()]; save(); return u;
}
function userCount() { return Object.keys(users).length; }

module.exports = { adminList, adminGet, adminSetDisabled, adminSignOut, adminResetPassword, adminDelete, userCount, isForgedToken, userExists, signup, login, changePassword, deleteAccount, verifyToken, validatePassword, validateUsername };
