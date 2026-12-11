// Copies the shared web UI (../server/public) into ./ui so the desktop app
// runs its own bundled copy and never loads remote code with native access.
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', '..', 'server', 'public');
const dst = path.join(__dirname, '..', 'ui');
fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true });
console.log('UI copied to', dst);
