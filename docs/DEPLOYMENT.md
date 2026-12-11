# Deploying Celulap

## 1. Server (accounts, signaling and the web app)
Any small VPS works (1 vCPU / 512 MB RAM handles thousands of users, because video doesn't pass through it).

```bash
git clone <your repo> && cd celulap/server
npm install --omit=dev
export PORT=8080
export CELULAP_SECRET="$(openssl rand -hex 48)"   # keep this stable and secret
node server.js
```

Run it under a process manager (systemd or pm2), and put it behind **HTTPS**. Screen sharing only works on secure origins.

**Caddy (simplest, automatic HTTPS):**
```
app.celulap.com {
  encode gzip zstd
  reverse_proxy localhost:8080
}
```

**nginx:** proxy `/` and `/ws` to `localhost:8080`, and include `proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";` for `/ws`.

Data is saved in `server/data/` (`users.json`, `secret.key`). Back up this folder.

### Environment variables
| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 8080 | HTTP port |
| `CELULAP_SECRET` | auto-generated in `data/secret.key` | Token signing key |
| `CELULAP_DATA_DIR` | `server/data` | Where user data lives |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | Comma-separated STUN URLs |
| `TURN_URL`, `TURN_USER`, `TURN_PASS` | – | TURN relay for strict networks |
| `TRUST_PROXY` | 0 | Set to `1` behind Render, Cloudflare or nginx so real visitor addresses are seen |
| `ADMIN_PASSWORD` | – | Turns on the admin panel (12+ characters) |
| `ADMIN_PATH` | auto `/manage-…` | Secret admin panel address |
| `BAN_HOURS` | 24 | How long honeypot blocks last |
| `ALERT_WEBHOOK_URL` | – | Discord or Slack webhook for "attacker blocked" alerts |

## 2. TURN relay (recommended)
About 10–20% of connections (corporate Wi-Fi, some mobile carriers) need a relay. Install **coturn** on the same or another VPS, open UDP 3478 and the relay port range, then set `TURN_URL=turn:turn.celulap.com:3478`, `TURN_USER` and `TURN_PASS`. Relayed traffic stays end-to-end encrypted.

## 3. Desktop installers
1. In `desktop/main.js`, change the default `http://localhost:8080` to your server URL.
2. Build on each OS (or with GitHub Actions `windows-latest` / `macos-latest`):
   `npm ci && npm run dist:win` / `npm run dist:mac`
3. **Code signing (strongly recommended):**
   - **Windows:** buy an OV/EV code-signing certificate, then set `CSC_LINK` and `CSC_KEY_PASSWORD` before building.
   - **macOS:** join the Apple Developer Program ($99/yr), set `CSC_LINK`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` so electron-builder signs and **notarizes** the app.
4. Upload the files from `desktop/dist/` to your website's `downloads/` folder or GitHub Releases.

## 4. Website
`website/index.html` is one self-contained file (~15 KB, no external requests).
1. Edit the `LINKS` block at the bottom: download URLs, web-app URL and PayPal link.
2. Host it free on GitHub Pages, Netlify or Cloudflare Pages, or from the same server.

### PayPal donate button
The site supports PayPal's **hosted button** (card, PayPal and Venmo) and keeps a plain link as a backup.
1. In PayPal, create a button under **Pay & Get Paid → PayPal buttons** and copy the snippet it gives you.
2. In `website/index.html`, fill in the `PAYPAL` block:
   - `clientId`: from the snippet's script URL (`client-id=...`). This is already set.
   - `hostedButtonId`: from `paypal.HostedButtons({ hostedButtonId: "..." })` in the snippet.
3. Optional: set `LINKS.paypal` to a plain donate link (`https://www.paypal.com/donate/?hosted_button_id=...`). It shows if PayPal's script is blocked.

PayPal's script (~100 KB) loads **only when the visitor scrolls near the donate section**, so the first screen still loads instantly on slow connections.

## 5. Performance on slow connections
- The web app is ~35 KB with no fonts, frameworks or images beyond a 1 KB SVG logo. Enable gzip/zstd in your proxy, which shrinks it to about 12 KB.
- Video defaults to 15 fps / 1.2 Mbps with text-sharp settings. **Slow internet** mode uses 6 fps / 250 kbps. WebRTC also adapts automatically to the available bandwidth.
- The WebSocket reconnects with backoff after network blips.
