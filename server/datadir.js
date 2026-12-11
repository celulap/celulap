// Where Celulap keeps its saved data (accounts, settings, security log).
// Default: a "celulap-data" folder in the server user's home directory, so it
// survives redeploys (many hosts, like Hostinger, replace the app folder on
// every deploy). Override with CELULAP_DATA_DIR.
const fs = require('fs');
const os = require('os');
const path = require('path');

function pick() {
  if (process.env.CELULAP_DATA_DIR) return process.env.CELULAP_DATA_DIR;
  const candidates = [path.join(os.homedir(), 'celulap-data'), path.join(__dirname, 'data')];
  for (const dir of candidates) {
    try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.accessSync(dir, fs.constants.W_OK); return dir; } catch {}
  }
  return path.join(__dirname, 'data');
}
const DATA_DIR = pick();
process.env.CELULAP_DATA_DIR = DATA_DIR; // so every module agrees
module.exports = DATA_DIR;
