// Command line for contract source verification. Run from the repo folder:
//   npm run verify-source -- hash <file.wasm>          fingerprint of a .wasm file
//   npm run verify-source -- check <address> [--node <url>]   is this mainnet contract verified?
//   npm run verify-source -- rebuild <fingerprint | record.json>   rebuild a record (needs Docker)
//   npm run verify-source -- rebuild-all               rebuild every record (by hand)
//   npm run verify-source -- index                     rewrite records/index.json from the records
// Reads only. Never signs or sends anything.

import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TimeoutProvider } from '../../../koilib-fixes/src/index.js';
import { assertNetwork, parseNodeUrl } from '../../../allowances/src/allowances.js';
import {
  assertRecord, buildIndex, checkContract, hasEdits, looksLikeWasm, sha256Hex, sourceLinks,
} from '../verify.js';
import { rebuild } from './rebuild.js';

export const RECORDS_DIR = fileURLToPath(new URL('../../../../site/source-verification/records/', import.meta.url));
export const MAINNET_NODE = 'https://api.koinos.io';

const HEX64 = /^[0-9a-f]{64}$/;

// Every record file in a folder (all *.json except index.json), checked.
export function loadRecords(dir = RECORDS_DIR) {
  const records = [];
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.json') || file === 'index.json') continue;
    const record = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    try {
      assertRecord(record);
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
    if (file !== `${record.codeSha256}.json`) throw new Error(`${file} must be named ${record.codeSha256}.json`);
    records.push(record);
  }
  return records;
}

// The same interface as verify.js registry(), reading this repo's folder instead of the website.
export function localRegistry(dir = RECORDS_DIR) {
  const records = loadRecords(dir);
  return {
    async record(sha) { return records.find((r) => r.codeSha256 === sha) ?? null; },
    async index() { return buildIndex(records); },
  };
}

function loadOne(arg, dir) {
  if (HEX64.test(arg)) {
    const found = loadRecords(dir).find((r) => r.codeSha256 === arg);
    if (!found) throw new Error(`No record for ${arg} in ${dir}`);
    return found;
  }
  return assertRecord(JSON.parse(readFileSync(arg, 'utf8')));
}

async function rebuildOne(record, print) {
  const workDir = mkdtempSync(join(tmpdir(), 'koinos-rebuild-'));
  try {
    const result = await rebuild(record, { workDir, log: (m) => print(`  ${m}`) });
    if (result.match) {
      print(`VERIFIED  ${record.name}: the rebuilt .wasm has fingerprint ${result.actual}, the same as the record.`);
    } else {
      print(`NOT VERIFIED  ${record.name}: the rebuilt .wasm has fingerprint ${result.actual}, but the record says ${result.expected}.`);
    }
    return result.match;
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export async function main(argv, { print = console.log, dir = RECORDS_DIR } = {}) {
  const [command, arg, ...rest] = argv;
  switch (command) {
    case 'hash': {
      if (!arg) throw new Error('Give a .wasm file: hash <file.wasm>');
      const bytes = new Uint8Array(readFileSync(arg));
      if (!looksLikeWasm(bytes)) throw new Error(`${arg} is not a .wasm file.`);
      print(await sha256Hex(bytes));
      return 0;
    }
    case 'check': {
      if (!arg) throw new Error('Give a contract address: check <address>');
      const nodeAt = rest.indexOf('--node');
      const url = nodeAt >= 0 ? parseNodeUrl(rest[nodeAt + 1] ?? '') : MAINNET_NODE;
      const provider = new TimeoutProvider([url]);
      await assertNetwork(provider, 'mainnet');
      const result = await checkContract({ provider, address: arg, records: localRegistry(dir) });
      if (result.status === 'not-a-contract') print(`${arg} has no contract: it is a normal wallet address.`);
      else {
        print(`Code fingerprint: ${result.codeSha256}`);
        if (result.status === 'verified') {
          const links = sourceLinks(result.record);
          print(`VERIFIED: ${result.record.name}, built from ${links.commit}${hasEdits(result.record) ? ', plus the small change written in its record (not published by the project)' : ''}`);
        } else if (result.status === 'changed') {
          print('NOT VERIFIED: this contract was verified before, but its code has changed since.');
        } else {
          print('NOT VERIFIED: no public source on file for this code.');
        }
      }
      return 0;
    }
    case 'rebuild': {
      if (!arg) throw new Error('Give a fingerprint or a record file: rebuild <fingerprint | record.json>');
      return (await rebuildOne(loadOne(arg, dir), print)) ? 0 : 1;
    }
    case 'rebuild-all': {
      const records = loadRecords(dir);
      let bad = 0;
      for (const record of records) if (!(await rebuildOne(record, print))) bad += 1;
      print(`${records.length - bad} of ${records.length} records rebuilt to the same fingerprint.`);
      return bad ? 1 : 0;
    }
    case 'index': {
      writeFileSync(join(dir, 'index.json'), `${JSON.stringify(buildIndex(loadRecords(dir)), null, 2)}\n`);
      print('records/index.json written.');
      return 0;
    }
    default:
      print('Commands: hash <file.wasm> | check <address> [--node <url>] | rebuild <fingerprint | record.json> | rebuild-all | index');
      return command ? 1 : 0;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
