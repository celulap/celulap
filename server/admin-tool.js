// Admin rescue tool (run on the server, e.g. Render → Shell):
//   node admin-tool.js where       → print the admin panel address
//   node admin-tool.js reset-2fa   → turn off 2-step login (lost your phone?)
const fs = require('fs');
const path = require('path');
const FILE = path.join(require('./datadir'), 'admin.json');
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { console.log('Admin panel has not started yet. Set ADMIN_PASSWORD and restart.'); process.exit(1); }
const cmd = process.argv[2];
if (cmd === 'where') {
  console.log('Admin panel address: <your app address>' + (process.env.ADMIN_PATH || cfg.path) + '/');
} else if (cmd === 'reset-2fa') {
  cfg.totpOn = false; delete cfg.totpSecret; delete cfg.pendingSecret;
  cfg.tokenVersion = (cfg.tokenVersion || 0) + 1;
  fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  console.log('✅ 2-step login is OFF and all admin sessions are signed out. Restart the service, sign in with your password, and turn 2-step on again.');
} else {
  console.log('Usage: node admin-tool.js where | reset-2fa');
}
