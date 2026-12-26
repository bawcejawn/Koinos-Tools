// The sponsor spots file (run by hand; the file comes in by pull request):
//   npm run sponsor-spots -- --issues <issues.json> [--out site/sponsor-spots/spots.json] [--first-run]
// <issues.json> is the list of issues labelled sponsor-approved, open and closed, saved with gh api (read only). The file in the repo is
// read first: bookings already taken keep their words, price and weeks. When it is missing the run stops, so a lost file
// never means "nothing booked yet" (--first-run starts a new one).
// READ ONLY: reads the donate address's history from the public mainnet nodes to see which bookings are paid, then
// writes the file whole (a .part file renamed). Without --out it only prints.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULT_NODES } from '../../names/src/names.js';
import { nodeReads } from '../../tip-jar/src/supporters.js';
import { buildSpots } from './sponsor-spots.js';

const FILE = fileURLToPath(new URL('../../../site/sponsor-spots/spots.json', import.meta.url));
const REGISTRY = fileURLToPath(new URL('../../../site/tools.json', import.meta.url));

export async function main(argv = process.argv.slice(2), { nodes = DEFAULT_NODES, now = Date.now(), log = console.log, read = null, last = FILE } = {}) {
  const { values } = parseArgs({ args: argv, options: { issues: { type: 'string' }, out: { type: 'string' }, 'first-run': { type: 'boolean' } } });
  if (!values.issues) throw new Error('Give --issues <file.json> (the approved booking issues)');
  const issues = JSON.parse(readFileSync(values.issues, 'utf8'));
  if (!Array.isArray(issues)) throw new Error('The issues file is not a list');
  const payee = JSON.parse(readFileSync(REGISTRY, 'utf8')).donate?.koinos ?? null;
  const previous = existsSync(last) ? JSON.parse(readFileSync(last, 'utf8')) : null;
  if (!previous && !values['first-run']) throw new Error(`${last} is missing: it holds every booking taken so far. Get it back from git (or use --first-run to start with none).`);
  const file = await buildSpots({ issues: issues.flat(), payee, previous, now, read: read ?? nodeReads(nodes, payee, { timeoutMs: 20_000 }) });
  if (values.out) {
    mkdirSync(dirname(values.out), { recursive: true });
    writeFileSync(`${values.out}.part`, `${JSON.stringify(file)}\n`);
    renameSync(`${values.out}.part`, values.out);
    log(`Wrote ${values.out}`);
  }
  for (const w of file.waiting) log(`${w.stopped ? 'Stopped' : 'Waiting'}: #${w.issue} "${w.project}": ${w.line} ${w.link}`);
  for (const x of file.problems) log(`Look at #${x.issue}: ${x.problem}`);
  log(`${file.spots.length} booked spot(s), ${file.waiting.length} waiting for payment, ${file.problems.length} with a problem${file.pricePerWeekKoin === null ? ' (bookings closed: no price set)' : ''}.`);
  return file;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`sponsor-spots: ${e.message}`);
    process.exit(1);
  });
}
