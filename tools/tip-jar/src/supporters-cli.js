// The supporters wall file (run by .github/workflows/pages.yml, and by anyone):
//   npm run supporters-wall -- [--out site/tip-jar/supporters.json]
// READ ONLY: reads the donate address's account history and @names from the public mainnet nodes, then writes the
// file (only whole: a .part file renamed). Without --out it only prints. The donate address is site/tools.json's.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULT_NODES } from '../../names/src/names.js';
import { buildWall, nodeReads } from './supporters.js';

const REGISTRY = fileURLToPath(new URL('../../../site/tools.json', import.meta.url));

export async function main(argv = process.argv.slice(2), { nodes = DEFAULT_NODES, now = Date.now(), log = console.log } = {}) {
  const { values } = parseArgs({ args: argv, options: { out: { type: 'string' } } });
  const jar = JSON.parse(readFileSync(REGISTRY, 'utf8')).donate?.koinos ?? null;
  const wall = await buildWall({ jar, now, read: nodeReads(nodes, jar, { timeoutMs: 20_000 }) });
  const text = `${JSON.stringify(wall)}\n`;
  if (values.out) {
    mkdirSync(dirname(values.out), { recursive: true });
    writeFileSync(`${values.out}.part`, text);
    renameSync(`${values.out}.part`, values.out);
    log(`Wrote ${values.out}`);
  }
  log(`${wall.supporters.length} supporter${wall.supporters.length === 1 ? '' : 's'} in the last ${wall.days} days${wall.complete ? '' : ' (history only partly read)'}.`);
  return wall;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`supporters-wall: ${e.message}`);
    process.exit(1);
  });
}
