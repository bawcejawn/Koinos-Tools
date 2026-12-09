// npm run official-links: rebuilds site/official-links/links.json (koinos-official-links/1) from the repo's
// checked lists. No network. A test fails when the committed file differs from what this makes.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildDirectory } from './official-links.js';

export const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const OUT = `${ROOT}site/official-links/links.json`;
const read = (p) => JSON.parse(readFileSync(`${ROOT}${p}`, 'utf8'));

export function buildFromRepo() {
  const tokenList = read('site/token-list/mainnet.json');
  return buildDirectory({
    projects: read('tools/official-links/data/projects.json'),
    known: read('site/known-contracts/mainnet.json'),
    watchlist: read('site/upgrade-transparency/watchlist.json'),
    tokenList,
    updated: tokenList.updated ?? null,
  });
}

export const fileText = (dir) => `${JSON.stringify(dir, null, 2)}\n`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = buildFromRepo();
  writeFileSync(OUT, fileText(dir));
  console.log(`site/official-links/links.json: ${dir.projects.length} projects, ${dir.projects.reduce((n, p) => n + p.contracts.length, 0)} contracts.`);
}
