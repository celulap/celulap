'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  let token = sessionStorage.getItem('celulap.admin');
  let timer = null, tab = 'overview';

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (t) => new Date(t).toLocaleString();
  const dur = (ms) => { const m = Math.floor(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
  const TRAP_NAMES = {
    'decoy-page': 'Fake admin page', 'decoy-account': 'Fake admin account', 'hidden-field': 'Robot form box',
    'trap-code': 'Trap code', 'forged-token': 'Forged sign-in', 'unknown-user-login': 'Username guessing',
    'code-scanning': 'Code guessing', 'too-many-strikes': 'Too many strikes', 'admin-login-failed': 'Wrong admin password',
    'admin-bad-token': 'Forged admin sign-in', 'manual-block': 'Blocked by you', BANNED: 'Blocked'
  };
  const trapName = (t) => TRAP_NAMES[t] || t;

  async function api(path, body) {
    const res = await fetch('api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({ error: 'Network error.' }));
    if (res.status === 401 && path !== 'login') signOut();
    return data;
  }

  // ---------- sign in ----------
  fetch('api/login-info').then((r) => r.json()).then((i) => $('codeWrap').classList.toggle('hidden', !i.totpOn)).catch(() => {});
  $('loginForm').onsubmit = async (e) => {
    e.preventDefault();
    $('loginErr').textContent = 'Checking…';
    const r = await api('login', { password: $('pw').value, code: $('code').value });
    $('pw').value = $('code').value = '';
    if (r.error) { $('loginErr').textContent = r.error; return; }
    token = r.token; sessionStorage.setItem('celulap.admin', token); start();
  };
  function signOut() {
    token = null; sessionStorage.removeItem('celulap.admin'); clearInterval(timer);
    $('app').classList.add('hidden'); $('out').classList.add('hidden'); $('login').classList.remove('hidden');
    $('loginErr').textContent = '';
  }
  $('out').onclick = signOut;

  function start() {
    $('login').classList.add('hidden'); $('app').classList.remove('hidden'); $('out').classList.remove('hidden');
    show('overview');
    clearInterval(timer); timer = setInterval(() => { if (tab === 'overview' || tab === 'sessions') load(tab); }, 10000);
  }

  // ---------- tabs ----------
  document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => show(b.dataset.tab)));
  function show(t) {
    tab = t;
    document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('hidden', s.id !== 't-' + t));
    load(t);
  }
  const loaders = { overview: loadOverview, users: loadUsers, sessions: loadSessions, security: loadSecurity, settings: loadSettings };
  function load(t) { loaders[t] && loaders[t](); }

  // ---------- overview ----------
  async function loadOverview() {
    const o = await api('overview'); if (o.error) return;
    const cards = [
      ['Users', o.users], ['Online now', o.online], ['Live sessions', o.liveSessions], ['Codes waiting', o.codesWaiting],
      ['Trap hits (24 h)', o.trapHits24h, o.trapHits24h > 0], ['Blocked now', o.blockedNow, o.blockedNow > 0],
      ['Sign-ups', o.signupsOpen ? 'Open' : 'Paused'], ['Admin 2-step', o.totpOn ? 'On ✅' : 'Off ⚠️'],
      ['Server running', o.uptimeMin < 120 ? o.uptimeMin + ' min' : Math.round(o.uptimeMin / 60) + ' h'], ['Memory', o.memoryMB + ' MB']
    ];
    $('stats').innerHTML = cards.map(([k, v, alert]) => `<div class="stat${alert ? ' alert' : ''}"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('');
  }

  // ---------- users ----------
  let qTimer;
  $('q').oninput = () => { clearTimeout(qTimer); qTimer = setTimeout(loadUsers, 250); };
  async function loadUsers() {
    const list = await api('users?q=' + encodeURIComponent($('q').value)); if (!Array.isArray(list)) return;
    $('ucount').textContent = `${list.length} shown`;
    $('users').innerHTML = list.length ? list.map((u) => `<tr>
      <td><b>${esc(u.username)}</b></td><td>${esc(u.createdAt)}</td>
      <td>${u.disabled ? '<span class="tag off">Disabled</span>' : u.online ? '<span class="tag live">Online</span>' : '<span class="tag">Offline</span>'}</td>
      <td>${u.disabled ? `<button class="ghost sm" data-u="${esc(u.username)}" data-a="enable">Enable</button>` : `<button class="ghost sm" data-u="${esc(u.username)}" data-a="disable">Disable</button>`}
        <button class="ghost sm" data-u="${esc(u.username)}" data-a="signout">Sign out</button>
        <button class="ghost sm" data-u="${esc(u.username)}" data-a="reset">Reset password</button>
        <button class="danger sm" data-u="${esc(u.username)}" data-a="delete">Delete</button></td></tr>`).join('')
      : '<tr><td colspan="4" class="muted">No users found.</td></tr>';
  }
  const ASK = {
    disable: (u) => `Disable ${u}? They will be signed out and can't sign in until you enable them.`,
    signout: (u) => `Sign ${u} out on all devices?`,
    reset: (u) => `Make a new temporary password for ${u}? Their old password stops working.`,
    delete: (u) => `Delete ${u} forever? This can't be undone.`
  };
  $('users').onclick = async (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const u = b.dataset.u, a = b.dataset.a;
    if (ASK[a] && !confirm(ASK[a](u))) return;
    const r = await api(`users/${encodeURIComponent(u)}/${a}`, {});
    if (r.error) return alert(r.error);
    if (r.tempPassword) {
      const box = $('tempBox'); box.classList.remove('hidden');
      box.innerHTML = `Temporary password for <b>${esc(u)}</b>: <code>${esc(r.tempPassword)}</code><br><span class="small muted">Give it to them privately (in person or by phone). Ask them to change it in Account right away. It won't be shown again.</span>`;
    }
    loadUsers();
  };

  // ---------- sessions ----------
  async function loadSessions() {
    const list = await api('sessions'); if (!Array.isArray(list)) return;
    $('sessions').innerHTML = list.length ? list.map((s) => `<tr><td>${esc(s.host)}</td><td>${esc(s.helper)}</td>
      <td>${s.mode === 'control' ? '<span class="tag ctl">Control</span>' : '<span class="tag">View</span>'}</td>
      <td>${dur(Date.now() - s.startedAt)}</td><td><button class="danger sm" data-end="${esc(s.id)}">End now</button></td></tr>`).join('')
      : '<tr><td colspan="5" class="muted">No live sessions right now.</td></tr>';
  }
  $('sessions').onclick = async (e) => {
    const b = e.target.closest('button[data-end]'); if (!b) return;
    if (!confirm('End this session for both people?')) return;
    await api(`sessions/${encodeURIComponent(b.dataset.end)}/end`, {}); loadSessions();
  };

  // ---------- security ----------
  async function loadSecurity() {
    const d = await api('security'); if (d.error) return;
    const entries = Object.entries(d.byTrap).sort((a, b) => b[1] - a[1]);
    const max = Math.max(1, ...entries.map((x) => x[1]));
    $('byTrap').innerHTML = entries.length ? entries.map(([t, n]) => `<div class="bar"><span>${esc(trapName(t))}</span><i data-w="${(n / max) * 60}"></i><b>${n}</b></div>`).join('')
      : '<p class="muted">No traps triggered yet. 🎉</p>';
    $('byTrap').querySelectorAll('i[data-w]').forEach((i) => { i.style.width = i.dataset.w + '%'; });
    $('bans').innerHTML = d.bans.length ? d.bans.map((b) => `<tr><td><code>${esc(b.ip)}</code></td><td>${esc(trapName(b.trap))}</td><td>${when(b.until)}</td>
      <td><button class="ghost sm" data-unban="${esc(b.ip)}">Unblock</button></td></tr>`).join('') : '<tr><td colspan="4" class="muted">Nobody is blocked.</td></tr>';
    $('events').innerHTML = d.recent.length ? d.recent.map((e) => `<tr><td>${when(e.t)}</td><td><code>${esc(e.ip)}</code></td><td>${esc(trapName(e.trap))}</td><td>${esc(e.detail)}</td></tr>`).join('')
      : '<tr><td colspan="4" class="muted">Nothing yet.</td></tr>';
    $('adminLog').innerHTML = d.adminLog.length ? d.adminLog.map((e) => `<tr><td>${when(e.t)}</td><td><code>${esc(e.ip)}</code></td><td>${esc(e.detail)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="muted">Nothing yet.</td></tr>';
  }
  $('bans').onclick = async (e) => {
    const b = e.target.closest('button[data-unban]'); if (!b) return;
    await api('security/unban', { ip: b.dataset.unban }); loadSecurity();
  };
  $('blockForm').onsubmit = async (e) => {
    e.preventDefault();
    const r = await api('security/block', { ip: $('blockIp').value.trim() });
    if (r.error) return alert(r.error);
    $('blockIp').value = ''; loadSecurity();
  };

  // ---------- settings ----------
  async function loadSettings() {
    const o = await api('overview'); if (o.error) return;
    $('signups').checked = o.signupsOpen;
    $('signupsTxt').textContent = o.signupsOpen ? 'Sign-ups are OPEN' : 'Sign-ups are PAUSED';
    $('tfaOff').classList.toggle('hidden', o.totpOn); $('tfaOn').classList.toggle('hidden', !o.totpOn);
    $('tfaSetup').classList.add('hidden'); $('tfaStart').classList.remove('hidden'); $('tfaMsg').textContent = '';
  }
  $('signups').onchange = async (e) => { await api('settings', { signupsOpen: e.target.checked }); loadSettings(); };
  $('tfaStart').onclick = async () => {
    const r = await api('2fa/setup', {});
    $('tfaSecret').textContent = r.secret.replace(/(.{4})/g, '$1 ').trim();
    $('tfaSetup').classList.remove('hidden'); $('tfaStart').classList.add('hidden');
  };
  $('tfaConfirm').onsubmit = async (e) => {
    e.preventDefault();
    const r = await api('2fa/confirm', { code: $('tfaCode').value });
    $('tfaCode').value = '';
    if (r.error) { $('tfaMsg').textContent = r.error; return; }
    loadSettings();
  };
  $('tfaOffForm').onsubmit = async (e) => {
    e.preventDefault();
    const r = await api('2fa/off', { password: $('tfaOffPw').value });
    $('tfaOffPw').value = '';
    if (r.error) { $('tfaMsg').textContent = r.error; return; }
    loadSettings();
  };
  $('killAdmins').onclick = async () => { if (confirm('Sign out every admin session, including this one?')) { await api('signout-all-admins', {}); signOut(); } };

  if (token) start();
})();
