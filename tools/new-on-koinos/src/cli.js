// Writes site/new-on-koinos/new.json from chain memory and this site's own files (roadmap item 65). No network.
//
//   npm run new-on-koinos                                  (from the repo's chain memory copy)
//   npm run new-on-koinos -- --memory site/lib/chain-memory/mainnet [--out site/new-on-koinos/new.json] [--site site]
//
// The Pages build runs it every 30 minutes, after the chain memory refresh and the token grades, so a new token
// shows up on the page (and in the email alert) within about half an hour of its upload.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR } from '../../chain-memory/src/memory.js';
import { knownLabels, parseUploads } from '../../chain-memory/src/summary.js';
import { MAINNET_CHAIN_ID } from '../../token-list/src/token-list.js';
import { buildNewList, validateNewList } from './new-on-koinos.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const SITE_DIR = join(ROOT, 'site');
export const OUT_FILE = join(SITE_DIR, 'new-on-koinos', 'new.json');
// This site's files the list uses. Each is optional: a missing or damaged one only leaves its part out.
export const SITE_FILES = Object.freeze({
  known: 'known-contracts/mainnet.json',
  tokenList: 'token-list/mainnet.json',
  audit: 'known-contracts/code-audit.json',
  sameNames: 'token-list/same-names.json',
  grades: 'token-grades/grades.json',
});

export const format = (file) => `${JSON.stringify(file, null, 1)}\n`;

export function parseArgs(argv) {
  const args = { memory: DATA_DIR, out: OUT_FILE, site: SITE_DIR };
  for (let i = 0; i < argv.length; i += 2) {
    const key = { '--memory': 'memory', '--out': 'out', '--site': 'site' }[argv[i]];
    if (!key || argv[i + 1] === undefined) throw new Error(`unknown option or missing value: ${argv[i]}`);
    args[key] = argv[i + 1];
  }
  return args;
}

/** This site's files, read from disk: { name: parsed JSON or null }, plus notes for the ones left out. */
export function readSiteFiles(siteDir) {
  const files = {};
  const notes = [];
  for (const [key, path] of Object.entries(SITE_FILES)) {
    try {
      files[key] = JSON.parse(readFileSync(join(siteDir, path), 'utf8'));
    } catch (e) {
      files[key] = null;
      notes.push(`${path} left out (${String(e.message).slice(0, 80)})`);
    }
  }
  return { files, notes };
}

/** Builds the list from chain memory in `memory` and site files in `site`. Pure apart from reading files. */
export function build({ memory, site }) {
  const index = JSON.parse(readFileSync(join(memory, 'contract-index.json'), 'utf8'));
  if (index.standard !== 'koinos-contract-index/1' || !isMainnetChainId(index.chainId)) throw new Error('the chain memory is not Koinos mainnet\'s');
  const uploads = parseUploads(readFileSync(join(memory, 'uploads.jsonl'), 'utf8'));
  const { files, notes } = readSiteFiles(site);
  const labels = knownLabels({ known: files.known, tokenList: files.tokenList, audit: files.audit });
  const file = buildNewList({ index, uploads, labels, audit: files.audit, sameNames: files.sameNames, grades: files.grades });
  return { file, notes };
}

export function main(argv, { log = console.log } = {}) {
  const args = parseArgs(argv);
  const { file, notes } = build(args);
  for (const n of notes) log(`Note: ${n}`);
  const problems = validateNewList(file);
  if (problems.length) throw new Error(`refusing to write a damaged list: ${problems[0]}`);
  writeFileSync(`${args.out}.part`, format(file));
  renameSync(`${args.out}.part`, args.out);
  log(`Wrote ${args.out}: ${file.items.length} new things in the last ${file.days} days, up to block ${file.scannedTo}.`);
  return file;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`new-on-koinos: ${e.message}`);
    process.exit(1);
  }
}
