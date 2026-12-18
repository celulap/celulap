// Celulap desktop (Windows / macOS / Linux).
// Safety rules built in:
//  • No unattended access: every session needs a live "Allow" click.
//  • A banner stays on top of all windows during a session, with a Stop button.
//  • Emergency stop hotkey: Ctrl+Alt+Shift+X (⌘⌥⇧X on Mac).
//  • Remote input is applied only while the host has granted "control".
const { app, BrowserWindow, ipcMain, globalShortcut, session, desktopCapturer, screen, systemPreferences, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

// ---------- crash safety ----------
// Problems are written to celulap.log (Celulap menu → Open log file) instead of crashing silently.
function logLine(...a) {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'celulap.log'), `[${new Date().toISOString()}] ${a.join(' ')}\n`); } catch {}
}
process.on('uncaughtException', (e) => logLine('error:', e && e.stack || e));
process.on('unhandledRejection', (e) => logLine('promise error:', e && e.stack || e));

// If the graphics driver crashed last time, start without hardware graphics (much steadier on older PCs).
const gpuFlag = () => path.join(app.getPath('userData'), 'no-gpu');
try { if (fs.existsSync(gpuFlag())) { app.disableHardwareAcceleration(); } } catch {}

let nut = null;
try { nut = require('@nut-tree-fork/nut-js'); } catch (e) { console.warn('Input library unavailable — view-only mode.', e.message); }

// ---------- config ----------
function loadConfig() {
  const file = path.join(app.getPath('userData'), 'config.json');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ serverUrl: '' }, null, 2)); } catch {}
  }
  let bundled = {};
  try { bundled = JSON.parse(fs.readFileSync(path.join(__dirname, 'celulap.config.json'), 'utf8')); } catch {}
  return { serverUrl: process.env.CELULAP_SERVER || cfg.serverUrl || bundled.serverUrl || 'http://localhost:8080', file };
}

let win = null, banner = null;
let control = { active: false, mode: 'view' };
const held = { keys: new Set(), buttons: new Set() };

function canControl() {
  if (!nut) return false;
  if (process.platform === 'darwin') return systemPreferences.isTrustedAccessibilityClient(false);
  return true;
}

// ---------- windows ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 760, minWidth: 420, minHeight: 500,
    title: 'Celulap', backgroundColor: '#f4f7fa',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false }
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  // Never navigate away or open pop-ups inside the app; real links open in the browser.
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.on('closed', () => { win = null; stopSession(); });
  // If the window's page crashes or freezes, reload it instead of leaving a blank window.
  win.webContents.on('render-process-gone', (e, d) => {
    logLine('window crashed:', d.reason);
    stopSession();
    if (win && d.reason !== 'clean-exit') setTimeout(() => win && win.reload(), 500);
  });
  win.on('unresponsive', () => logLine('window not responding'));
}

function showBanner(peer, mode, text, stopLabel, dir) {
  const { workArea } = screen.getPrimaryDisplay();
  const w = 460, h = 40;
  if (!banner) {
    banner = new BrowserWindow({
      width: w, height: h, x: Math.round(workArea.x + (workArea.width - w) / 2), y: workArea.y + 8,
      frame: false, resizable: false, movable: true, minimizable: false, maximizable: false, closable: false,
      alwaysOnTop: true, skipTaskbar: true, focusable: true, transparent: true, hasShadow: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
    });
    banner.setAlwaysOnTop(true, 'screen-saver');
    banner.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    banner.setContentProtection(true); // the banner itself isn't sent to the helper
  }
  const clip = (v, n) => String(v || '').slice(0, n);
  banner.loadFile(path.join(__dirname, 'banner.html'), { query: { peer: clip(peer, 40), mode, text: clip(text, 120), stop: clip(stopLabel, 20), dir: dir === 'rtl' ? 'rtl' : 'ltr' } });
}
function hideBanner() { if (banner) { banner.destroy(); banner = null; } }

function releaseAll() {
  if (!nut) return;
  for (const k of held.keys) nut.keyboard.releaseKey(k).catch(() => {});
  for (const b of held.buttons) nut.mouse.releaseButton(b).catch(() => {});
  held.keys.clear(); held.buttons.clear();
}

function stopSession() {
  releaseAll();
  control = { active: false, mode: 'view' };
  hideBanner();
  globalShortcut.unregisterAll();
  if (win) win.webContents.send('celulap:stop');
}

// ---------- remote input ----------
const KEYMAP = (() => {
  const m = {};
  for (let c = 65; c <= 90; c++) m['Key' + String.fromCharCode(c)] = [String.fromCharCode(c)];
  for (let d = 0; d <= 9; d++) { m['Digit' + d] = ['Num' + d]; m['Numpad' + d] = ['NumPad' + d]; }
  for (let f = 1; f <= 12; f++) m['F' + f] = ['F' + f];
  Object.assign(m, {
    Escape: ['Escape'], Tab: ['Tab'], Enter: ['Enter', 'Return'], NumpadEnter: ['Enter', 'Return'], Space: ['Space'], Backspace: ['Backspace'],
    Delete: ['Delete'], Insert: ['Insert'], Home: ['Home'], End: ['End'], PageUp: ['PageUp'], PageDown: ['PageDown'],
    ArrowUp: ['Up'], ArrowDown: ['Down'], ArrowLeft: ['Left'], ArrowRight: ['Right'], CapsLock: ['CapsLock'],
    ShiftLeft: ['LeftShift'], ShiftRight: ['RightShift'], ControlLeft: ['LeftControl'], ControlRight: ['RightControl'],
    AltLeft: ['LeftAlt'], AltRight: ['RightAlt'], MetaLeft: ['LeftSuper', 'LeftCmd', 'LeftWin'], MetaRight: ['RightSuper', 'RightCmd', 'RightWin'],
    Minus: ['Minus'], Equal: ['Equal'], BracketLeft: ['LeftBracket'], BracketRight: ['RightBracket'], Backslash: ['Backslash'],
    Semicolon: ['Semicolon'], Quote: ['Quote'], Backquote: ['Grave'], Comma: ['Comma'], Period: ['Period'], Slash: ['Slash'],
    NumpadAdd: ['Add'], NumpadSubtract: ['Subtract'], NumpadMultiply: ['Multiply'], NumpadDivide: ['Divide'], NumpadDecimal: ['Decimal']
  });
  return m;
})();
function nutKey(code) {
  const names = KEYMAP[code]; if (!names || !nut) return undefined;
  for (const n of names) if (nut.Key[n] !== undefined) return nut.Key[n];
  return undefined;
}
const BUTTONS = () => [nut.Button.LEFT, nut.Button.MIDDLE, nut.Button.RIGHT];
const clamp01 = (v) => (typeof v === 'number' && isFinite(v) ? Math.min(1, Math.max(0, v)) : null);

let sizeCache = null;
async function toScreen(x, y) {
  if (!sizeCache) sizeCache = { w: await nut.screen.width(), h: await nut.screen.height() };
  return new nut.Point(Math.round(x * (sizeCache.w - 1)), Math.round(y * (sizeCache.h - 1)));
}

let queue = Promise.resolve();
// Mouse moves are combined: if several arrive while the mouse is busy, only the newest is used.
// This stops the pointer from lagging behind on slow connections.
let pendingMove = null, moveBusy = false;
function queueMove(m) {
  pendingMove = m;
  if (moveBusy) return;
  moveBusy = true;
  queue = queue.then(async () => {
    while (pendingMove) { const next = pendingMove; pendingMove = null; await applyInput(next); }
  }).catch(() => {}).finally(() => { moveBusy = false; if (pendingMove) queueMove(pendingMove); });
}
async function applyInput(m) {
  if (!nut || !control.active || control.mode !== 'control' || !m || typeof m.t !== 'string') return;
  const { mouse, keyboard } = nut;
  switch (m.t) {
    case 'mm': case 'md': case 'mu': {
      const x = clamp01(m.x), y = clamp01(m.y); if (x === null || y === null) return;
      await mouse.setPosition(await toScreen(x, y));
      if (m.t === 'mm') return;
      const btn = BUTTONS()[m.b] ?? nut.Button.LEFT;
      if (m.t === 'md') { held.buttons.add(btn); await mouse.pressButton(btn); }
      else { held.buttons.delete(btn); await mouse.releaseButton(btn); }
      return;
    }
    case 'wh': {
      const n = 3;
      if (m.dy > 0) await mouse.scrollDown(n); else if (m.dy < 0) await mouse.scrollUp(n);
      if (m.dx > 0) await mouse.scrollRight(n); else if (m.dx < 0) await mouse.scrollLeft(n);
      return;
    }
    case 'kd': case 'ku': {
      const k = nutKey(String(m.code || ''));
      if (k === undefined) return;
      if (m.t === 'kd') { held.keys.add(k); await keyboard.pressKey(k); }
      else { held.keys.delete(k); await keyboard.releaseKey(k); }
      return;
    }
  }
}

// ---------- IPC ----------
const cfg = { serverUrl: 'http://localhost:8080' };
ipcMain.on('celulap:info', (e) => { e.returnValue = { serverUrl: cfg.serverUrl, canControl: canControl(), platform: process.platform }; });
ipcMain.on('celulap:input', (e, m) => {
  if (e.sender !== win?.webContents || !m) return;
  if (m.t === 'mm') return queueMove(m);
  queue = queue.then(() => applyInput(m)).catch(() => {});
});
ipcMain.on('celulap:focus', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
ipcMain.on('celulap:stop', () => stopSession());
ipcMain.on('celulap:session', (e, s) => {
  if (e.sender !== win?.webContents) return;
  if (s && s.active) {
    if (s.mode !== 'control') releaseAll();
    control = { active: true, mode: s.mode === 'control' ? 'control' : 'view' };
    showBanner(s.peer, control.mode, s.text, s.stopLabel, s.dir);
    if (!globalShortcut.isRegistered('CommandOrControl+Alt+Shift+X')) globalShortcut.register('CommandOrControl+Alt+Shift+X', stopSession);
  } else {
    releaseAll(); control = { active: false, mode: 'view' }; hideBanner(); globalShortcut.unregisterAll();
  }
});

// ---------- startup ----------
// Graphics driver crashed: remember it, and restart Celulap without hardware graphics.
app.on('child-process-gone', (e, d) => {
  logLine('helper process stopped:', d.type, d.reason);
  if (d.type === 'GPU' && d.reason !== 'clean-exit') {
    try {
      if (!fs.existsSync(gpuFlag())) { fs.writeFileSync(gpuFlag(), 'Graphics crashed once; running without hardware graphics.'); app.relaunch(); app.exit(0); }
    } catch {}
  }
});

app.whenReady().then(() => {
  logLine('Celulap', app.getVersion(), 'starting on', process.platform, process.arch, nut ? '(control ready)' : '(view-only)');
  Object.assign(cfg, loadConfig());
  if (nut) { nut.mouse.config.autoDelayMs = 0; nut.keyboard.config.autoDelayMs = 0; }

  // Screen capture: share the primary display when the UI asks (after the user clicked Allow).
  session.defaultSession.setDisplayMediaRequestHandler(async (req, cb) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const primaryId = String(screen.getPrimaryDisplay().id);
      cb({ video: sources.find((s) => s.display_id === primaryId) || sources[0] });
    } catch { cb({}); }
  });

  // macOS: ask once for Accessibility permission so control can work.
  if (process.platform === 'darwin' && nut) systemPreferences.isTrustedAccessibilityClient(true);

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'Celulap', submenu: [
      { label: 'Open settings file', click: () => shell.openPath(cfg.file) },
      { label: 'Open log file', click: () => shell.openPath(path.join(app.getPath('userData'), 'celulap.log')) },
      { label: 'Emergency stop (Ctrl/⌘+Alt+Shift+X)', click: stopSession },
      { type: 'separator' }, { role: 'quit' }
    ] },
    { role: 'editMenu' }, { role: 'viewMenu' }
  ]));

  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
});

app.on('will-quit', () => { releaseAll(); globalShortcut.unregisterAll(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
// One instance only.
if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
