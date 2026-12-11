// Honeypot report. Usage:
//   node security-report.js            → last 50 trap events + who is blocked
//   node security-report.js --all      → every event (last 30 days)
//   node security-report.js --unban 1.2.3.4
const fs = require('fs');
const sec = require('./security');
const args = process.argv.slice(2);

if (args[0] === '--unban') {
  console.log(sec.unban(args[1]) ? `✅ Unblocked ${args[1]}` : `${args[1]} was not blocked.`);
  process.exit(0);
}
let events = [];
try { events = fs.readFileSync(sec.LOG_FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch {}
let bans = {};
try { bans = JSON.parse(fs.readFileSync(sec.BANS_FILE, 'utf8')); } catch {}

const shown = args.includes('--all') ? events : events.slice(-50);
console.log(`\n🍯 Celulap honeypot report — ${events.length} trap events in the last 30 days\n`);
const byTrap = {};
for (const e of events) byTrap[e.trap] = (byTrap[e.trap] || 0) + 1;
for (const [t, n] of Object.entries(byTrap).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${t}`);
console.log('\nRecent events:');
for (const e of shown) console.log(`  ${e.t.replace('T', ' ').slice(0, 19)}  ${e.ip.padEnd(40)} ${e.trap.padEnd(20)} ${e.detail}`);
const active = Object.entries(bans).filter(([, b]) => b.until > Date.now());
console.log(`\n🚫 Blocked right now: ${active.length}`);
for (const [ip, b] of active) console.log(`  ${ip.padEnd(40)} until ${new Date(b.until).toLocaleString()}  (${b.trap})`);
console.log('');
