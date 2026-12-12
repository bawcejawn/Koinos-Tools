// The scheduled weekly challenge update (run by .github/workflows/pages.yml every 30 minutes, after This week on Koinos):
//   npm run weekly-challenge -- [--week site/this-week/data/week.json] [--previous <challenge.json file>] [--out site/weekly-challenge/data]
// Keeps this week's goal and target as they are; on the first run of a new week it saves last week's result and sets
// the new target from last week's counts. NO network: it reads only the two files named. Without --out it only prints.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { progress, readChallenge, said, setChallenge } from './weekly-challenge.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function readJson(path, what, log) {
  if (!path || !existsSync(path)) { log(`No ${what} file: going on without it.`); return null; }
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (e) { log(`The ${what} file is damaged (${e.message}): going on without it.`); return null; }
}

export function run(argv = process.argv.slice(2), { now = Date.now(), log = console.log } = {}) {
  const { values } = parseArgs({ args: argv, options: {
    week: { type: 'string', default: join(ROOT, 'site/this-week/data/week.json') },
    previous: { type: 'string' },
    out: { type: 'string' },
  } });
  const weekFile = readJson(values.week, 'This week on Koinos', log);
  const prevRaw = readJson(values.previous, 'earlier challenge', log);
  if (prevRaw && !readChallenge(prevRaw)) log('The earlier challenge file did not pass its checks: starting a new one.');
  const challenge = setChallenge({ previous: prevRaw, weekFile, now });
  const p = progress({ challenge, weekFile, now });
  log(`Week ${challenge.week}: ${p.goal.title}, target ${challenge.target} (from ${challenge.basis.days} days of last week). ${said(p)}`);
  if (values.out) {
    mkdirSync(values.out, { recursive: true });
    const file = join(values.out, 'challenge.json');
    writeFileSync(`${file}.part`, `${JSON.stringify(challenge, null, 1)}\n`);
    renameSync(`${file}.part`, file);
    log(`Wrote ${file}`);
  }
  return challenge;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) run();
