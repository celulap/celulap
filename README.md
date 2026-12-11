<p align="center"><img src="docs/avatar.png" width="120" alt="Celulap"></p>

<h1 align="center">Celulap</h1>
<p align="center"><b>Free, private remote help from someone you trust.</b><br>
You approve every connection 🛡️ · Encrypted end to end 🔒 · No ads 💛 · 25 languages 🌍</p>

<p align="center">
<a href="https://celulap.com"><b>🌐 celulap.com</b></a> ·
<a href="https://app.celulap.com"><b>💻 Open the web app</b></a> ·
<a href="https://github.com/celulap/celulap/releases/latest"><b>⬇ Download for Windows / Mac / Linux</b></a>
</p>

| 🪟 Windows | 🍎 Mac | 🐧 Linux | 💻 Chromebook |
|---|---|---|---|
| [Celulap-Setup.exe](https://github.com/celulap/celulap/releases/latest/download/Celulap-Setup.exe) | [Celulap.dmg](https://github.com/celulap/celulap/releases/latest/download/Celulap.dmg) | [Celulap.AppImage](https://github.com/celulap/celulap/releases/latest/download/Celulap.AppImage) | [app.celulap.com](https://app.celulap.com) |

> **First launch:** Windows may say "Windows protected your PC". Click **More info → Run anyway**. On a Mac, right-click the app → **Open** → **Open**. (The apps aren't code-signed yet.)

---

## About the code

Celulap lets a trusted helper **see**, and with permission **control**, another person's computer to fix problems. Privacy is built into the design:

- **The person at the computer approves every session.** There's no unattended access and no "always allow".
- **Screen and keyboard data go peer-to-peer, encrypted** (WebRTC, DTLS-SRTP). The server only introduces the two sides.
- **A banner stays visible** during a session, with **Stop** and an emergency hotkey (`Ctrl+Alt+Shift+X`, `⌘⌥⇧X` on Mac).
- **Accounts are created by each user.** Passwords are stored only as scrypt hashes, and users can delete their account at any time.

## What's in this folder

| Folder | What it is | Size |
|---|---|---|
| `server/` | Node.js account and signaling server. Also hosts the web app (Chromebook and any browser). | ~25 KB code, 2 dependencies |
| `server/public/` | The app interface: plain HTML/CSS/JS, no frameworks | ~35 KB total |
| `desktop/` | Electron app for **Windows, macOS** (and Linux): adds mouse and keyboard control | — |
| `website/` | One-file promo and download site with PayPal donate | ~15 KB |
| `docs/` | User guide, privacy policy, security, deployment, brand | — |

## Admin panel
Set `ADMIN_PASSWORD` (12+ characters) and optionally `ADMIN_PATH` (for example `/manage-pancake-7391`), then open `https://<your app>/<ADMIN_PATH>/`. It covers users (disable, sign out, reset password, delete), live sessions (end), security (trap hits, block or unblock addresses, admin activity) and settings (pause sign-ups, 2-step login). Lost your authenticator? Run `node admin-tool.js reset-2fa` on the server.

## Platform support

| | Get help (share screen) | Allow control | Help others (view and control) |
|---|---|---|---|
| Windows (desktop app) | ✅ | ✅ | ✅ |
| macOS (desktop app) | ✅ | ✅ (needs Accessibility permission) | ✅ |
| ChromeOS (web app) | ✅ view only | ❌ ChromeOS blocks apps from moving the mouse or typing | ✅ |
| Any modern browser | ✅ view only | ❌ | ✅ |

## Quick start (local)

```bash
# 1. Server + web app
cd server
npm install
npm test          # 42 end-to-end tests (app, honeypot, admin)
npm start         # http://localhost:8080

# 2. Desktop app (on a Windows or Mac machine)
cd ../desktop
npm install
npm start         # opens Celulap, connects to http://localhost:8080
```

To try it, open `http://localhost:8080` in two browser windows, create two accounts, click **Get a code** in one window and enter that code in the other.

## Build installers

On the target OS (or in CI with GitHub Actions runners for each OS):

```bash
cd desktop
npm run dist:win    # → dist/Celulap Setup 1.0.0.exe
npm run dist:mac    # → dist/Celulap-1.0.0.dmg
npm run dist:linux  # → dist/Celulap-1.0.0.AppImage
```

Before releasing publicly, **code-sign** your installers (see `docs/DEPLOYMENT.md`). Unsigned apps trigger scary warnings on Windows and won't open easily on macOS.

## Point the desktop app at your server

Use the menu item **Celulap → Open settings file** and set:

```json
{ "serverUrl": "https://app.celulap.com" }
```

You can also set the `CELULAP_SERVER` environment variable. To ship the right URL by default, change `http://localhost:8080` in `desktop/main.js`.

## Docs

- [User guide](docs/USER_GUIDE.md): for end users
- [Privacy policy](docs/PRIVACY.md): a starting draft, so have a lawyer review it
- [Security](docs/SECURITY.md): threat model and design choices
- [Deployment](docs/DEPLOYMENT.md): hosting, HTTPS, TURN, code signing, website
- [Brand](docs/BRAND.md): logo, colors, tone
