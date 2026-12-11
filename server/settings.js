// Small persistent settings the admin can change.
const fs = require('fs');
const path = require('path');
const FILE = path.join(require('./datadir'), 'settings.json');
let s = { signupsOpen: true };
try { s = { ...s, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch {}
module.exports = {
  get: () => ({ ...s }),
  set(patch) { s = { ...s, ...patch }; const t = FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(s, null, 2), { mode: 0o600 }); fs.renameSync(t, FILE); return { ...s }; }
};
