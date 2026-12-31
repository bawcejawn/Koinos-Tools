// How many players one game server carries, on a real local chain. Prints the server's processor use, how late the
// world is, and how long rounds take to open. Test chain only, about a minute.
//   npm run dig-game:load -- 1000     (needs Docker)
import { fork } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLocal } from '../src/local.js';
import { Player } from './player.js';

const [, me, arg, url, part] = process.argv;
if (part) { // a crowd in its own process
  const crowd = [];
  for (let i = 0; i < Number(part); i += 1) {
    const p = new Player(url);
    crowd.push(p);
    p.join().then(() => { p.digDown(1000, i % 3 ? 'ddd' : 'dld'); }, () => {});
    if (i % 20 === 19) await new Promise((r) => { setTimeout(r, 120); });
  }
  const seen = [];
  const gaps = [];
  crowd[0].ws.on('message', () => { seen.push(performance.now()); });
  setTimeout(() => {
    for (let i = 1; i < seen.length; i += 1) gaps.push(seen[i] - seen[i - 1]);
    gaps.sort((a, b) => a - b);
    process.send({ on: crowd.filter((p) => p.id && p.closed === null).length, found: crowd.filter((p) => p.found > 0n).length, slowest: Math.round(gaps[Math.floor(gaps.length * 0.99)]) });
  }, 45_000);
  process.on('message', () => process.exit(0));
} else {
  const n = Number(arg ?? 1000);
  const runDir = mkdtempSync(join(tmpdir(), 'dig-load-'));
  const it = await startLocal({ runDir, project: 'koinos-tools-dig-load', rpcPort: 8642, blockMs: 1000, roundMs: 10_000, postMs: 1e9, limits: { perIp: 1e6 }, worldLimits: { walletsPerIp: 0 }, log: (m) => /Trying|refused/.test(m) && console.log(m) });
  const parts = Math.max(1, Math.ceil(n / 1000));
  const kids = Array.from({ length: parts }, () => fork(me, ['-', it.url, String(Math.round(n / parts))]));
  await new Promise((r) => { setTimeout(r, 25_000); });
  const lock = await it.sender.fate([...it.game.locks.values()][0].tx);
  const cpu = process.cpuUsage();
  const t0 = performance.now();
  const reports = await Promise.all(kids.map((k) => new Promise((r) => { k.once('message', r); })));
  const used = process.cpuUsage(cpu);
  const share = ((used.user + used.system) / 1000 / (performance.now() - t0)) * 100;
  const sum = (k) => reports.reduce((s, r) => s + r[k], 0);
  console.log(JSON.stringify({ players: n, stillOn: sum('on'), foundSomething: sum('found'), oneCorePercent: Math.round(share), slowestUpdateMs: Math.max(...reports.map((r) => r.slowest)), memoryMB: Math.round(process.memoryUsage().rss / 1e6), rounds: it.world.roundNo, manaPerRound: Number(lock.rcUsed) / 1e8, roundsFinal: it.world.final.n }));
  for (const k of kids) k.send('done');
  await it.stop();
  rmSync(runDir, { recursive: true, force: true });
  process.exit(0);
}
