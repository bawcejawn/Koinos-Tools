// Writes site/health-board/producers.json: names for the producer report cards (no network).
//   npm run producer-names
// Every Fogata pool and other KOIN staking pool comes from the contract audit (site/known-contracts/code-audit.json);
// HAND holds names checked by hand (each with where it was checked). Run it again after the audit file changes.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { namesFromAudit } from './cards.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const OUT = join(ROOT, 'site', 'health-board', 'producers.json');
const AUDIT = join(ROOT, 'site', 'known-contracts', 'code-audit.json');

// Names checked by hand: { address, name, kind: 'pool' | 'producer', project, link }.
// Knode Games' producer goes here once Carl confirms its address.
export const HAND = [];

export function build() {
  return namesFromAudit(JSON.parse(readFileSync(AUDIT, 'utf8')), HAND);
}

export const render = (file) => `${JSON.stringify(file, null, 1)}\n`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = build();
  writeFileSync(OUT, render(file));
  console.log(`Wrote ${file.producers.length} producer names to ${OUT}`);
}
