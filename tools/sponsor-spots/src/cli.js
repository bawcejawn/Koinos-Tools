// The sponsor spots file (run by .github/workflows/pages.yml, and by anyone):
//   npm run sponsor-spots -- --issues <issues.json> [--out site/sponsor-spots/spots.json]
// <issues.json> is the list of issues labelled sponsor-approved, saved by the Pages build with gh api (read only).
// READ ONLY: reads the donate address's history from the public mainnet nodes to see which bookings are paid, then
// writes the file whole (a .part file renamed). Without --out it only prints.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULT_NODES } from '../../names/src/names.js';
import { nodeReads } from '../../tip-jar/src/supporters.js';
import { buildSpots } from './sponsor-spots.js';

const REGISTRY = fileURLToPath(new URL('../../../site/tools.json', import.meta.url));

export async function main(argv = process.argv.slice(2), { nodes = DEFAULT_NODES, now = Date.now(), log = console.log, read = null } = {}) {
  const { values } = parseArgs({ args: argv, options: { issues: { type: 'string' }, out: { type: 'string' } } });
  if (!values.issues) throw new Error('Give --issues <file.json> (the approved booking issues)');
  const issues = JSON.parse(readFileSync(values.issues, 'utf8'));
  if (!Array.isArray(issues)) throw new Error('The issues file is not a list');
  const payee = JSON.parse(readFileSync(REGISTRY, 'utf8')).donate?.koinos ?? null;
  const file = await buildSpots({ issues: issues.flat(), payee, now, read: read ?? nodeReads(nodes, payee, { timeoutMs: 20_000 }) });
  if (values.out) {
    mkdirSync(dirname(values.out), { recursive: true });
    writeFileSync(`${values.out}.part`, `${JSON.stringify(file)}\n`);
    renameSync(`${values.out}.part`, values.out);
    log(`Wrote ${values.out}`);
  }
  log(`${file.spots.length} booked spot(s), ${file.waiting.length} waiting for payment, ${file.problems.length} with a problem${file.pricePerWeekKoin === null ? ' (bookings closed: no price set)' : ''}.`);
  return file;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`sponsor-spots: ${e.message}`);
    process.exit(1);
  });
}
