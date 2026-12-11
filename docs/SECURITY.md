# Celulap security design

## Principles
1. **Consent is enforced on the controlled computer**, not by the server. Even a compromised server can't make a host accept input: the host app ignores input unless its own user clicked **Let them control**.
2. **The server never handles media.** Video and input use a WebRTC peer connection (DTLS-SRTP / SCTP-DTLS). The server relays only SDP/ICE signaling.
3. **No hidden mode.** There's no unattended access, auto-accept, background start or tray-only operation. A banner window stays on top with Stop, plus a global hotkey.
4. **Minimal data.** See `PRIVACY.md`.

## Controls
| Area | Control |
|---|---|
| Passwords | scrypt (N=16384, r=8, p=1), 16-byte random salt, constant-time compare, dummy hash for unknown users (no username timing leak) |
| Password policy | ≥10 chars, letter and number |
| Tokens | HMAC-SHA256 signed, 12 h expiry, revoked on password change or account deletion (token version) |
| Brute force | Login: 8 tries / 15 min per username, 30 / 15 min per IP. Codes: 10 tries / 10 min per account. Sign-up: 10 / hour per IP |
| Session codes | 9 digits from `crypto.randomInt`, single-use, 10 min expiry, 60 s consent timeout |
| Transport | Use HTTPS/WSS in production (see `DEPLOYMENT.md`) |
| Web headers | Strict CSP (`script-src 'self'`, no inline scripts), `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, camera/mic/geolocation disabled |
| Desktop app | `contextIsolation`, `sandbox`, no `nodeIntegration`; bundled UI (no remote code with native access); navigation and pop-ups blocked; narrow preload bridge; input validated and clamped |
| Stuck keys | All held keys and buttons are released when a session ends or drops to view-only |
| Banner | `setContentProtection(true)` so the helper can't see or click the Stop button remotely |

## Honeypot ("honeycomb") traps
Real users never touch these. Anyone who does is treated as an attacker: the event is logged, the address is **blocked for 24 h** (`BAN_HOURS`), and every reply is slowed to 2.5–5 s (a tarpit) so automated tools waste time. Blocked addresses can't log in, even with a real password, and can't open a live connection.

| Trap | What triggers it | Result |
|---|---|---|
| Decoy admin pages | `/admin`, `/wp-login.php`, `/.env`, `/phpmyadmin`, `*.php`, `/api/admin` … | Instant block, fake login page shown |
| Decoy accounts | Login attempt as `admin`, `root`, `test`, `support` … (these can never be registered) | Instant block |
| Hidden form field | Invisible "website" box in sign-in/sign-up that only bots fill | Instant block |
| Trap codes | Session codes starting `000` are never issued | Strike |
| Forged tokens | Token with a tampered signature | Strike |
| Username scanning | Login to usernames that don't exist | Strike |
| Code scanning | Hitting the code-guess rate limit | Strike |

5 strikes in an hour = block. Important: **even a successful attacker login can't hijack a connection.** Every session still needs the person at the computer to click Allow.

**See who got caught:** `node security-report.js` (on Render: Dashboard → Shell). **Unblock someone:** `node security-report.js --unban 1.2.3.4`.
**Get alerts:** set `ALERT_WEBHOOK_URL` to a Discord or Slack webhook to get a message every time someone is blocked.
Behind a proxy or host (Render, Cloudflare, nginx), set `TRUST_PROXY=1` so the real attacker address is blocked, not the proxy's.

## Admin panel
- Address: a secret path (`ADMIN_PATH`, for example `/manage-pancake-7391`), or an auto-generated `/manage-xxxxxxxxxxxx` printed in the server log. `/admin` is a honeypot, never the real panel.
- Off unless `ADMIN_PASSWORD` (12+ characters) is set. The password is hashed in memory at startup.
- Optional TOTP 2-step login (Google/Microsoft Authenticator, Authy). Rescue: `node admin-tool.js reset-2fa`.
- Failed admin logins and forged admin tokens are honeypot strikes (5 = blocked 24 h). Admin sign-in lasts 2 hours. "Sign out all admins" revokes every admin token.
- Every admin action is written to the security log and shown under **Admin activity**.
- Admins **cannot** see passwords (only hashes exist) or screens (never reach the server). Live session pairs are shown from memory only and are never saved.
- Pages are `noindex` and `no-store`.

## Known limits and next steps
- **Multi-monitor:** control maps to the primary display. Add display selection later.
- **TURN:** strict corporate or mobile networks need a TURN server (coturn) for connections to succeed.
- **Abuse:** remote-help tools are used by phone scammers. The app warns users, but consider adding a "report abuse" path and showing the helper's account age in the consent box.
- **2FA:** consider adding TOTP for helper accounts.
- **Storage:** the JSON user store suits small deployments. Move to PostgreSQL/SQLite for scale.
- **Audit:** get an independent security review before a wide public launch.

## Reporting a vulnerability
Email **security@YOUR-DOMAIN** (replace this before publishing).
