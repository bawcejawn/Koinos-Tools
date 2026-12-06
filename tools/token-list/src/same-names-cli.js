// Writes site/token-list/same-names.json from chain memory and the token list (item 63). No network.
//
//   npm run token-list:same-names                       (from the repo's chain memory copy)
//   npm run token-list:same-names -- --memory site/lib/chain-memory/mainnet --out site/token-list/same-names.json
//
// The Pages build runs it after the chain memory refresh, so a new copy-cat token is flagged within about
// half an hour. The repo keeps a copy built from its own chain memory (a test checks it is up to date).

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR } from '../../chain-memory/src/memory.js';
import { buildSameNames, validateSameNames } from './same-names.js';
import { validateList } from './token-list.js';

export const LIST_FILE = fileURLToPath(new URL('../../../site/token-list/mainnet.json', import.meta.url));
export const OUT_FILE = fileURLToPath(new URL('../../../site/token-list/same-names.json', import.meta.url));

export const format = (file) => `${JSON.stringify(file, null, 1)}\n`;

export function main(argv, { log = console.log } = {}) {
  const args = { memory: DATA_DIR, out: OUT_FILE, list: LIST_FILE };
  for (let i = 0; i < argv.length; i += 2) {
    const key = { '--memory': 'memory', '--out': 'out', '--list': 'list' }[argv[i]];
    if (!key || argv[i + 1] === undefined) throw new Error(`unknown option or missing value: ${argv[i]}`);
    args[key] = argv[i + 1];
  }
  const index = JSON.parse(readFileSync(join(args.memory, 'contract-index.json'), 'utf8'));
  const list = JSON.parse(readFileSync(args.list, 'utf8'));
  const listProblems = validateList(list);
  if (listProblems.length) throw new Error(`the token list is damaged: ${listProblems[0]}`);
  if (index.standard !== 'koinos-contract-index/1' || index.chainId !== list.chainId) throw new Error('the chain memory is not for the token list\'s chain');
  const file = buildSameNames(index, list);
  const problems = validateSameNames(file);
  if (problems.length) throw new Error(`refusing to write a damaged file: ${problems[0]}`);
  writeFileSync(`${args.out}.part`, format(file));
  renameSync(`${args.out}.part`, args.out);
  log(`Wrote ${args.out}: ${file.names.length} shared or famous names, up to block ${file.scannedTo}.`);
  return file;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`token-list:same-names failed: ${e.message}`);
    process.exit(1);
  }
}
