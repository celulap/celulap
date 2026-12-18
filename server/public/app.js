// Celulap client — runs in any browser (incl. ChromeOS) and inside the desktop app.
// No frameworks, no trackers, no third-party scripts.
'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const native = window.celulapNative || null; // present only in the desktop app
  const BASE = native && native.serverUrl ? native.serverUrl.replace(/\/$/, '') : location.origin;
  const WS_BASE = BASE.replace(/^http/, 'ws');

  // Video presets. Screen content is mostly text, so we keep resolution sharp and drop frames first.
  const QUALITY = {
    low:  { maxBitrate: 250_000,   maxFramerate: 6,  scaleResolutionDownBy: 1.5 },
    auto: { maxBitrate: 1_200_000, maxFramerate: 15, scaleResolutionDownBy: 1 },
    high: { maxBitrate: 4_000_000, maxFramerate: 30, scaleResolutionDownBy: 1 }
  };

  // ---------------- languages ----------------
  // Each language lives in its own small file (i18n/xx.js) and only the one
  // a visitor uses is downloaded. English text is already in the page.
  const LANGS = {
    en: 'English', es: 'Español', pt: 'Português', fr: 'Français', de: 'Deutsch', it: 'Italiano',
    nl: 'Nederlands', pl: 'Polski', ru: 'Русский', uk: 'Українська', tr: 'Türkçe', ar: 'العربية',
    fa: 'فارسی', ur: 'اردو', hi: 'हिन्दी', bn: 'বাংলা', id: 'Bahasa Indonesia', vi: 'Tiếng Việt',
    th: 'ไทย', 'zh-CN': '简体中文', 'zh-TW': '繁體中文', ja: '日本語', ko: '한국어', tl: 'Filipino', sw: 'Kiswahili'
  };
  const RTL = new Set(['ar', 'fa', 'ur']);
  const VERSION = '1.2.0'; // bump on every release so browsers fetch fresh files
  // English for messages created in code (page text keeps its own English).
  const EN = {
    noSessions: 'No sessions yet.', historyOff: 'History is off.', gotHelp: 'Got help', helped: 'Helped',
    mView: 'View', mControl: 'Control', pwMismatch: 'Passwords do not match.', cannotReach: 'Cannot reach the server.',
    signedOut: 'You signed out.', pwChanged: 'Password changed. Other devices were signed out.',
    confirmDelete: 'Delete your Celulap account permanently?', lostServer: 'Lost connection to the server.',
    codeTimer: 'Read this to your helper. Expires in {time}', autoDeny: 'Automatically denied in {s} s',
    youStopped: 'You stopped sharing.', bannerControl: '⚠ {peer} can see and CONTROL this computer',
    bannerView: '👁 {peer} can see your screen (no control)', confirmControl: 'Let {peer} use your mouse and keyboard?',
    youEnded: 'You ended the session.', connFailed: 'Connection failed. Your network may be blocking direct connections.',
    notStarted: 'Screen sharing was not started.', encrypted: '🔒 Encrypted', connecting: 'Connecting…',
    canControl: 'You can control', viewOnly: 'View only', codesNine: 'Codes have 9 digits.',
    platDesk: 'Desktop app: helpers can be allowed to control this computer. Emergency stop: Ctrl+Alt+Shift+X (⌘⌥⇧X on Mac).',
    platDeskPerm: 'Desktop app: control needs permission in your system settings.',
    platBrowser: 'Browser / ChromeOS: you can share your screen (view only) and help others with full control if they use the desktop app.',
    deskBannerCtl: '⚠ {peer} is controlling this computer', deskBannerView: '👁 {peer} is viewing your screen', stop: 'Stop',
    signIn: 'Sign in', createAccount: 'Create account'
  };
  // Server messages (sent in English) → translation keys.
  const SRV = {
    'Please sign in again.': 'sSignIn', 'Too many sign-ups. Try later.': 'sTooManySignups',
    'Too many attempts. Wait 15 minutes.': 'sWait15', 'Invalid username or password.': 'sBadLogin',
    'That username is taken.': 'sTaken', 'Username must be 3-32 characters: letters, numbers, dot, dash or underscore.': 'sUserRules',
    'That username is not available.': 'sNotAvail', 'Password must be at least 10 characters.': 'sPwShort',
    'Password is too long.': 'sPwLong', 'Password needs at least one letter and one number.': 'sPwMix',
    'Current password is wrong.': 'sCurWrong', 'Password is wrong.': 'sPwWrong',
    'This account has been disabled. Contact support.': 'sDisabled',
    'New sign-ups are paused right now. Please try again later.': 'sPaused', 'Too many attempts. Wait 10 minutes.': 'sWait10',
    'That code is not valid or has expired.': 'sBadCode', 'Waiting for the other person to allow access…': 'sWaiting',
    'The other person declined.': 'sDeclined', 'The other person went offline.': 'sOffline',
    'No answer from the other person.': 'sNoAnswer', 'The other person disconnected.': 'sDisconnected',
    'The session was ended.': 'sEnded', 'The session was ended by an administrator.': 'sEndedAdmin',
    'Could not create account.': 'sNoCreate', 'Too many requests. Try again later.': 'sTooMany', 'Network error.': 'sNetwork'
  };
  let DICT = {}, LANG = 'en';
  const t = (key, vars) => {
    let str = DICT[key] || EN[key] || key;
    if (vars) for (const k in vars) str = str.split('{' + k + '}').join(vars[k]);
    return str;
  };
  const tr = (msg) => (msg && SRV[msg] && DICT[SRV[msg]]) || msg || '';
  function pickLang() {
    let saved = null; try { saved = localStorage.getItem('celulap.lang'); } catch {}
    if (saved && LANGS[saved]) return saved;
    for (const l of navigator.languages || [navigator.language || 'en']) {
      const low = String(l).toLowerCase();
      if (low.startsWith('zh')) return /tw|hk|mo|hant/.test(low) ? 'zh-TW' : 'zh-CN';
      if (low.startsWith('fil')) return 'tl';
      const base = low.split('-')[0];
      if (LANGS[base]) return base;
    }
    return 'en';
  }
  function loadDict(code) {
    window.CELULAP_I18N = window.CELULAP_I18N || {};
    if (code === 'en' || window.CELULAP_I18N[code]) return Promise.resolve(window.CELULAP_I18N[code] || {});
    return new Promise((resolve) => {
      const sc = document.createElement('script');
      sc.src = 'i18n/' + code + '.js?v=' + VERSION;
      sc.onload = () => resolve(window.CELULAP_I18N[code] || {});
      sc.onerror = () => resolve({}); // offline or missing → stay in English
      document.head.appendChild(sc);
    });
  }
  const onLangChange = [];
  async function setLang(code) {
    DICT = await loadDict(code); LANG = code;
    document.documentElement.lang = code;
    document.documentElement.dir = RTL.has(code) ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      if (el.dataset.def === undefined) el.dataset.def = el.textContent;
      el.textContent = DICT[el.dataset.i18n] || el.dataset.def;
    });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => {
      if (el.dataset.defPh === undefined) el.dataset.defPh = el.placeholder;
      el.placeholder = DICT[el.dataset.i18nPh] || el.dataset.defPh;
    });
    document.title = 'Celulap — ' + (DICT.tagline || 'private remote help');
    $('langSel').value = code;
    onLangChange.forEach((fn) => fn());
  }
  const sel = $('langSel');
  for (const [code, name] of Object.entries(LANGS)) { const o = document.createElement('option'); o.value = code; o.textContent = name; sel.appendChild(o); }
  sel.onchange = () => { try { localStorage.setItem('celulap.lang', sel.value); } catch {} setLang(sel.value); };

  const S = {
    token: sessionStorage.getItem('celulap.token'), // cleared when the tab/app closes
    username: sessionStorage.getItem('celulap.user'),
    ws: null, wsRetry: 0,
    mode: null, role: null, sessionId: null, peer: '', startedAt: 0,
    pc: null, dc: null, stream: null,
    pendingRequest: null, codeTimer: null, consentTimer: null,
    signupMode: false
  };

  // ---------------- helpers ----------------
  function show(view) {
    for (const v of ['viewAuth', 'viewHome', 'viewAccount', 'viewViewer']) $(v).classList.toggle('hidden', v !== view);
    $('whoami').classList.toggle('hidden', !S.token);
    $('whoName').textContent = S.username || '';
  }
  async function api(path, body, method = 'POST') {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({ error: 'Network error.' }));
    if (data && data.error) data.error = tr(data.error);
    if (res.status === 401 && S.token && path !== '/api/login') signOut();
    return data;
  }
  function fmtCode(c) { return c.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3'); }
  function fmtDur(ms) { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

  // ---------------- local-only history ----------------
  const HKEY = 'celulap.history', HON = 'celulap.historyOn';
  const histOn = () => localStorage.getItem(HON) === '1';
  function addHistory(rec) {
    if (!histOn()) return;
    const h = JSON.parse(localStorage.getItem(HKEY) || '[]');
    h.unshift(rec); localStorage.setItem(HKEY, JSON.stringify(h.slice(0, 25)));
    renderHistory();
  }
  function renderHistory() {
    $('histToggle').checked = histOn();
    const h = histOn() ? JSON.parse(localStorage.getItem(HKEY) || '[]') : [];
    const tb = $('histBody'); tb.textContent = '';
    if (!h.length) { const tr = tb.insertRow(); const td = tr.insertCell(); td.colSpan = 5; td.className = 'muted'; td.textContent = histOn() ? t('noSessions') : t('historyOff'); return; }
    for (const r of h) {
      const row = tb.insertRow();
      for (const v of [new Date(r.when).toLocaleString(LANG), r.role === 'host' ? t('gotHelp') : t('helped'), r.peer, r.mode === 'control' ? t('mControl') : t('mView'), fmtDur(r.dur)]) row.insertCell().textContent = v;
    }
  }
  $('histToggle').onchange = (e) => { localStorage.setItem(HON, e.target.checked ? '1' : '0'); if (!e.target.checked) localStorage.removeItem(HKEY); renderHistory(); };
  $('btnClearHist').onclick = () => { localStorage.removeItem(HKEY); renderHistory(); };

  // ---------------- auth ----------------
  function setSignup(on) {
    S.signupMode = on;
    $('tabLogin').classList.toggle('active', !on); $('tabSignup').classList.toggle('active', on);
    $('confirmWrap').classList.toggle('hidden', !on); $('pwHint').classList.toggle('hidden', !on);
    $('authPass').autocomplete = on ? 'new-password' : 'current-password';
    $('authSubmit').textContent = on ? t('createAccount') : t('signIn');
    $('authError').textContent = '';
  }
  $('tabLogin').onclick = () => setSignup(false);
  $('tabSignup').onclick = () => setSignup(true);
  $('authForm').onsubmit = async (e) => {
    e.preventDefault();
    const username = $('authUser').value.trim(), password = $('authPass').value;
    if (S.signupMode && password !== $('authPass2').value) { $('authError').textContent = t('pwMismatch'); return; }
    $('authSubmit').disabled = true;
    const r = await api(S.signupMode ? '/api/signup' : '/api/login', { username, password, website: $('authWebsite').value }).catch(() => ({ error: t('cannotReach') }));
    $('authSubmit').disabled = false;
    if (r.error) { $('authError').textContent = r.error; return; }
    $('authPass').value = $('authPass2').value = '';
    signedIn(r.token, r.username);
  };
  function signedIn(token, username) {
    S.token = token; S.username = username;
    sessionStorage.setItem('celulap.token', token); sessionStorage.setItem('celulap.user', username);
    connectWs(); show('viewHome'); renderHistory();
  }
  function signOut() {
    endSession(t('signedOut'), true);
    S.token = S.username = null; sessionStorage.clear();
    if (S.ws) { S.ws.onclose = null; S.ws.close(); S.ws = null; }
    show('viewAuth');
  }
  $('btnLogout').onclick = signOut;
  $('btnAccount').onclick = () => { $('accMsg').textContent = ''; show('viewAccount'); };
  $('btnBackHome').onclick = () => show('viewHome');
  $('pwForm').onsubmit = async (e) => {
    e.preventDefault();
    const r = await api('/api/change-password', { oldPassword: $('pwOld').value, newPassword: $('pwNew').value });
    $('pwOld').value = $('pwNew').value = '';
    if (r.error) { $('accMsg').textContent = r.error; return; }
    S.token = r.token; sessionStorage.setItem('celulap.token', r.token);
    $('accMsg').textContent = t('pwChanged');
    if (S.ws) S.ws.close(); // reconnect with new token
  };
  $('delForm').onsubmit = async (e) => {
    e.preventDefault();
    if (!confirm(t('confirmDelete'))) return;
    const r = await api('/api/delete-account', { password: $('delPass').value });
    $('delPass').value = '';
    if (r.error) { $('accMsg').textContent = r.error; return; }
    localStorage.removeItem(HKEY); signOut();
  };

  // ---------------- signaling socket ----------------
  function connectWs() {
    if (!S.token) return;
    const ws = new WebSocket(`${WS_BASE}/ws?token=${encodeURIComponent(S.token)}`);
    S.ws = ws;
    ws.onopen = () => { S.wsRetry = 0; if (S.sessionId) ws.send(JSON.stringify({ type: 'resume', sessionId: S.sessionId })); };
    ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } onSignal(m); };
    ws.onclose = (ev) => {
      if (S.ws !== ws) return;
      if (ev.code === 4001) { signOut(); return; }
      // A session keeps going on a server blip: the video and control link is direct between
      // the two computers. We just reconnect quietly (faster while a session is open).
      if (S.sessionId && !(S.pc && ['connected', 'connecting', 'new'].includes(S.pc.connectionState))) endSession(t('lostServer'));
      const delay = S.sessionId ? Math.min(3000, 500 * 2 ** S.wsRetry++) : Math.min(15000, 1000 * 2 ** S.wsRetry++);
      setTimeout(connectWs, delay); // reconnect with backoff — friendly to flaky networks
    };
  }
  const wsSend = (m) => S.ws && S.ws.readyState === 1 && S.ws.send(JSON.stringify(m));

  function onSignal(m) {
    switch (m.type) {
      case 'code': showCode(m.code, m.expiresInSec); break;
      case 'code-expired': hideCode(); break;
      case 'consent-request': askConsent(m); break;
      case 'request-cancelled': if (S.pendingRequest === m.requestId) closeConsent(); break;
      case 'waiting': $('joinStatus').textContent = tr(m.message); break;
      case 'denied': $('joinStatus').textContent = tr(m.reason); break;
      case 'paired': onPaired(m); break;
      case 'signal': onRtcSignal(m.data, m.sessionId); break;
      case 'mode': S.mode = m.mode; updateViewerUi(); break;
      case 'resumed': if (m.sessionId === S.sessionId && S.role === 'viewer' && m.mode) { S.mode = m.mode; updateViewerUi(); } break;
      case 'ended': endSession(tr(m.reason), true); break;
    }
  }

  // ---------------- host: get help ----------------
  $('btnGetHelp').onclick = () => wsSend({ type: 'host-offer' });
  $('btnCancelCode').onclick = () => { wsSend({ type: 'host-cancel' }); hideCode(); };
  function showCode(code, ttl) {
    $('codeValue').textContent = fmtCode(code);
    $('codeBox').classList.remove('hidden'); $('btnGetHelp').classList.add('hidden');
    let left = ttl; clearInterval(S.codeTimer);
    const tick = () => { $('codeTimer').textContent = t('codeTimer', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` }); if (--left < 0) hideCode(); };
    tick(); S.codeTimer = setInterval(tick, 1000);
  }
  function hideCode() { clearInterval(S.codeTimer); $('codeBox').classList.add('hidden'); $('btnGetHelp').classList.remove('hidden'); }

  function askConsent(m) {
    S.pendingRequest = m.requestId;
    $('consentFrom').textContent = m.from;
    const canControl = !!(native && native.canControl);
    $('btnAllowControl').classList.toggle('hidden', !canControl);
    $('consentNoControl').classList.toggle('hidden', canControl);
    let left = m.timeoutSec; clearInterval(S.consentTimer);
    const tick = () => { $('consentTimer').textContent = t('autoDeny', { s: left }); if (--left < 0) answerConsent('deny'); };
    tick(); S.consentTimer = setInterval(tick, 1000);
    if (native) native.focusWindow();
    $('consentDlg').showModal();
  }
  function closeConsent() { clearInterval(S.consentTimer); S.pendingRequest = null; if ($('consentDlg').open) $('consentDlg').close(); }
  async function answerConsent(decision) {
    const id = S.pendingRequest; if (!id) return;
    closeConsent();
    if (decision !== 'deny') {
      // Ask the OS for the screen *inside* the click, so the browser shows its own picker.
      try {
        S.stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
        const track = S.stream.getVideoTracks()[0];
        if ('contentHint' in track) track.contentHint = 'text';
        track.onended = () => endSession(t('youStopped')); // browser's own "Stop sharing" button
      } catch { decision = 'deny'; }
    }
    wsSend({ type: 'host-consent', requestId: id, decision });
  }
  $('btnDeny').onclick = () => answerConsent('deny');
  $('btnAllowView').onclick = () => answerConsent('view');
  $('btnAllowControl').onclick = () => answerConsent('control');
  $('consentDlg').addEventListener('cancel', (e) => { e.preventDefault(); answerConsent('deny'); });

  function setHostMode(mode) {
    S.mode = mode; wsSend({ type: 'mode', sessionId: S.sessionId, mode });
    sendDirect({ t: 'mode', v: mode });
    updateHostBanner();
  }
  function updateHostBanner() {
    const ctl = S.mode === 'control';
    $('hostBanner').classList.remove('hidden');
    $('hostBanner').classList.toggle('view', !ctl);
    $('hostBannerText').textContent = ctl ? t('bannerControl', { peer: S.peer }) : t('bannerView', { peer: S.peer });
    $('btnToView').classList.toggle('hidden', !ctl);
    $('btnToControl').classList.toggle('hidden', ctl || !(native && native.canControl));
    if (native) native.sessionState({ active: true, peer: S.peer, mode: S.mode, text: t(ctl ? 'deskBannerCtl' : 'deskBannerView', { peer: S.peer }), stopLabel: t('stop'), dir: RTL.has(LANG) ? 'rtl' : 'ltr' });
  }
  $('btnToView').onclick = () => setHostMode('view');
  $('btnToControl').onclick = () => { if (confirm(t('confirmControl', { peer: S.peer }))) setHostMode('control'); };
  $('btnHostStop').onclick = () => endSession(t('youEnded'));
  if (native) native.onStop(() => endSession(t('youEnded')));

  // ---------------- pairing + WebRTC ----------------
  // Signals that arrive before we're ready (common on slow internet) wait here instead of being lost.
  let earlySignals = [], pendingIce = [];
  async function onPaired(m) {
    hideCode();
    Object.assign(S, { sessionId: m.sessionId, role: m.role, mode: m.mode, peer: m.peer, startedAt: Date.now() });
    const { iceServers } = await api('/api/ice', null, 'GET').catch(() => ({ iceServers: [] }));
    if (S.sessionId !== m.sessionId) return; // ended while we waited
    const pc = new RTCPeerConnection({ iceServers: iceServers || [] });
    S.pc = pc; pendingIce = [];
    pc.onicecandidate = (e) => e.candidate && wsSend({ type: 'signal', sessionId: S.sessionId, data: { ice: e.candidate } });
    pc.onconnectionstatechange = () => {
      if (pc !== S.pc) return;
      if (pc.connectionState === 'failed') {
        // One retry before giving up: ask for a fresh network path (helps on flaky mobile data).
        if (S.role === 'host' && !S.iceRestarted) { S.iceRestarted = true; restartIce(pc); }
        else endSession(t('connFailed'));
      }
      if (pc.connectionState === 'connected') S.iceRestarted = false;
      if (S.role === 'viewer') updateViewerUi();
    };

    if (m.role === 'host') {
      updateHostBanner();
      if (!S.stream) { endSession(t('notStarted')); return; }
      const track = S.stream.getVideoTracks()[0];
      const sender = pc.addTrack(track, S.stream);
      S.sender = sender;
      wireDataChannel(pc.createDataChannel('input', { ordered: true }));
      // Mouse moves go on a "don't wait, don't resend" lane so a lost packet never holds up clicks or typing.
      wireDataChannel(pc.createDataChannel('move', { ordered: false, maxRetransmits: 0 }));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      wsSend({ type: 'signal', sessionId: S.sessionId, data: { sdp: pc.localDescription } });
      S.quality = 'auto';
      applyQuality('auto');
      startAutoQuality(pc);
    } else {
      show('viewViewer'); updateViewerUi();
      pc.ontrack = (e) => { $('remoteVideo').srcObject = e.streams[0]; };
      pc.ondatachannel = (e) => wireDataChannel(e.channel);
    }
    const early = earlySignals.filter((d) => d.sid === m.sessionId); earlySignals = [];
    for (const d of early) await onRtcSignal(d.data);
  }

  async function restartIce(pc) {
    try {
      const offer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(offer);
      wsSend({ type: 'signal', sessionId: S.sessionId, data: { sdp: pc.localDescription } });
    } catch { endSession(t('connFailed')); }
  }

  // "Auto" quality watches the connection and drops to the slow-internet setting by itself,
  // then goes back up when things get better.
  function startAutoQuality(pc) {
    let slowCount = 0, goodCount = 0, current = 'auto';
    const timer = setInterval(async () => {
      if (pc !== S.pc || pc.connectionState === 'closed') return clearInterval(timer);
      if (S.quality !== 'auto') { current = S.quality; return; }
      let bw = null, rtt = null, lost = 0, sent = 0;
      try {
        (await pc.getStats()).forEach((r) => {
          if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') {
            if (r.availableOutgoingBitrate) bw = r.availableOutgoingBitrate;
            if (r.currentRoundTripTime) rtt = r.currentRoundTripTime;
          }
          if (r.type === 'remote-inbound-rtp' && r.kind === 'video') { lost = r.fractionLost || 0; }
          if (r.type === 'outbound-rtp' && r.kind === 'video') sent = r.bytesSent;
        });
      } catch { return; }
      if (!sent) return;
      const slow = (bw !== null && bw < 450_000) || (rtt !== null && rtt > 0.7) || lost > 0.08;
      const good = (bw === null || bw > 900_000) && (rtt === null || rtt < 0.35) && lost < 0.02;
      slowCount = slow ? slowCount + 1 : 0; goodCount = good ? goodCount + 1 : 0;
      if (current !== 'low' && slowCount >= 2) { current = 'low'; applyQuality('low'); }
      else if (current === 'low' && goodCount >= 5) { current = 'auto'; applyQuality('auto'); }
    }, 2000);
  }

  async function onRtcSignal(d, sid) {
    const pc = S.pc;
    if (!d) return;
    if (!pc) { if (sid && sid === S.sessionId) earlySignals.push({ sid, data: d }); return; }
    try {
      if (d.sdp) {
        await pc.setRemoteDescription(d.sdp);
        for (const c of pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        if (d.sdp.type === 'offer') {
          await pc.setLocalDescription(await pc.createAnswer());
          wsSend({ type: 'signal', sessionId: S.sessionId, data: { sdp: pc.localDescription } });
        }
      } else if (d.ice) {
        if (!pc.remoteDescription) pendingIce.push(d.ice);
        else await pc.addIceCandidate(d.ice);
      }
    } catch (err) { console.warn('signal error', err); }
  }

  async function applyQuality(level) {
    if (!S.sender || !QUALITY[level]) return;
    const p = S.sender.getParameters();
    if (!p.encodings || !p.encodings.length) p.encodings = [{}];
    Object.assign(p.encodings[0], QUALITY[level]);
    p.degradationPreference = 'maintain-resolution';
    try { await S.sender.setParameters(p); } catch (err) { console.warn('quality', err); }
  }

  function wireDataChannel(dc) {
    if (dc.label === 'move') S.dcMove = dc; else S.dc = dc;
    dc.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'end') return endSession(tr('The session was ended.'), true);
      if (S.role === 'viewer' && m.t === 'mode' && (m.v === 'view' || m.v === 'control')) { S.mode = m.v; return updateViewerUi(); }
      if (S.role === 'host') {
        if (m.t === 'q') { if (QUALITY[m.v]) { S.quality = m.v; applyQuality(m.v); } return; }
        // Input is applied only if the host granted control — enforced on the host's own machine.
        if (S.mode === 'control' && native && native.canControl) native.input(m);
      }
    };
  }

  // ---------------- viewer: send input ----------------
  const video = $('remoteVideo'), stage = $('stage');
  function updateViewerUi() {
    const st = S.pc ? S.pc.connectionState : 'new';
    const stateTxt = st === 'connected' ? t('encrypted') : st === 'connecting' || st === 'new' ? t('connecting') : st;
    $('viewerStatus').textContent = `${S.peer} · ${S.mode === 'control' ? t('canControl') : t('viewOnly')} · ${stateTxt}`;
    stage.classList.toggle('control', S.mode === 'control');
  }
  $('quality').onchange = (e) => sendInput({ t: 'q', v: e.target.value }, true);
  function sendInput(m, always) {
    if (!always && S.mode !== 'control') return;
    const lane = m.t === 'mm' && S.dcMove && S.dcMove.readyState === 'open' ? S.dcMove : S.dc;
    if (!lane || lane.readyState !== 'open') return;
    // On a very slow link, skip mouse moves while older data is still waiting to go out.
    if (m.t === 'mm' && lane.bufferedAmount > 16 * 1024) return;
    lane.send(JSON.stringify(m));
  }
  function sendDirect(m) { if (S.dc && S.dc.readyState === 'open') try { S.dc.send(JSON.stringify(m)); } catch {} }
  function pos(e) {
    // Map to the visible video area (handles letterboxing), normalized 0..1.
    const r = video.getBoundingClientRect(), vw = video.videoWidth || r.width, vh = video.videoHeight || r.height;
    const scale = Math.min(r.width / vw, r.height / vh), w = vw * scale, h = vh * scale;
    const x = (e.clientX - r.left - (r.width - w) / 2) / w, y = (e.clientY - r.top - (r.height - h) / 2) / h;
    return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
  }
  let lastMove = 0;
  video.addEventListener('mousemove', (e) => {
    const now = performance.now(); if (now - lastMove < 33) return; lastMove = now; // ≤30 msgs/s
    sendInput({ t: 'mm', ...pos(e) });
  });
  video.addEventListener('mousedown', (e) => { stage.focus(); sendInput({ t: 'md', b: e.button, ...pos(e) }); e.preventDefault(); });
  video.addEventListener('mouseup', (e) => sendInput({ t: 'mu', b: e.button, ...pos(e) }));
  video.addEventListener('contextmenu', (e) => { if (S.mode === 'control') e.preventDefault(); });
  video.addEventListener('wheel', (e) => { if (S.mode !== 'control') return; e.preventDefault(); sendInput({ t: 'wh', dx: Math.sign(e.deltaX), dy: Math.sign(e.deltaY) }); }, { passive: false });
  const keyMsg = (t, e) => ({ t, key: e.key, code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey });
  stage.addEventListener('keydown', (e) => { if (S.mode !== 'control') return; e.preventDefault(); sendInput(keyMsg('kd', e)); });
  stage.addEventListener('keyup', (e) => { if (S.mode !== 'control') return; e.preventDefault(); sendInput(keyMsg('ku', e)); });
  $('btnFullscreen').onclick = () => stage.requestFullscreen && stage.requestFullscreen();
  $('btnViewerEnd').onclick = () => endSession(t('youEnded'));

  // ---------------- join ----------------
  $('joinForm').onsubmit = (e) => {
    e.preventDefault();
    const code = $('joinCode').value.replace(/\D/g, '');
    if (code.length !== 9) { $('joinStatus').textContent = t('codesNine'); return; }
    $('joinStatus').textContent = t('connecting');
    wsSend({ type: 'viewer-request', code });
  };
  $('joinCode').addEventListener('input', (e) => { const d = e.target.value.replace(/\D/g, '').slice(0, 9); e.target.value = d.replace(/(\d{3})(?=\d)/g, '$1 '); });

  // ---------------- end ----------------
  function endSession(reason, fromServer) {
    if (S.sessionId) {
      if (!fromServer) { wsSend({ type: 'end', sessionId: S.sessionId }); sendDirect({ t: 'end' }); }
      addHistory({ when: S.startedAt, role: S.role, peer: S.peer, mode: S.mode, dur: Date.now() - S.startedAt });
    }
    if (S.stream) S.stream.getTracks().forEach((t) => t.stop());
    if (S.pc) S.pc.close();
    Object.assign(S, { pc: null, dc: null, dcMove: null, stream: null, sender: null, sessionId: null, mode: null, role: null, iceRestarted: false });
    earlySignals = []; pendingIce = [];
    $('remoteVideo').srcObject = null;
    $('hostBanner').classList.add('hidden');
    if (native) native.sessionState({ active: false });
    if (document.fullscreenElement) document.exitFullscreen();
    if (S.token) { show('viewHome'); if (reason) $('joinStatus').textContent = reason; }
  }
  window.addEventListener('beforeunload', () => S.sessionId && wsSend({ type: 'end', sessionId: S.sessionId }));

  // ---------------- start ----------------
  // Re-draw text made in code whenever the language changes.
  onLangChange.push(() => {
    $('platformNote').textContent = native ? (native.canControl ? t('platDesk') : t('platDeskPerm')) : t('platBrowser');
    $('authSubmit').textContent = S.signupMode ? t('createAccount') : t('signIn');
    renderHistory();
    if (S.sessionId && S.role === 'host') updateHostBanner();
    if (S.sessionId && S.role === 'viewer') updateViewerUi();
  });
  if (S.token) { connectWs(); show('viewHome'); } else { setSignup(false); show('viewAuth'); }
  setLang(pickLang());
})();
