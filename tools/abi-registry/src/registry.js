// Loads and checks the registry files in site/abi-registry/, and compares them with mainnet.
// READ ONLY: nothing is signed or sent, no key is used.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAINNET_CHAIN_ID, compareAbis, normalizeAbi, validateRegistry } from './abi.js';
import { mapLimit, probe, readChainAbi, readOnlyRpc } from './chain.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export const SITE_DIR = fileURLToPath(new URL('../../../site/abi-registry/', import.meta.url));
export const DEFAULT_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

export function loadRegistry(dir = SITE_DIR) {
  const registry = JSON.parse(readFileSync(join(dir, 'registry.json'), 'utf8'));
  const abiFiles = {};
  for (const name of readdirSync(join(dir, 'abis'))) {
    abiFiles[`abis/${name}`] = JSON.parse(readFileSync(join(dir, 'abis', name), 'utf8'));
  }
  return { registry, abiFiles };
}

// Every problem with the files: the registry itself, plus ABI files nobody lists.
export function checkFiles({ registry, abiFiles }) {
  const problems = validateRegistry(registry, { abiFiles });
  const listed = new Set((registry.abis ?? []).map((a) => a.file));
  for (const file of Object.keys(abiFiles)) if (!listed.has(file)) problems.push(`${file} is not listed in registry.json`);
  return problems;
}

// For each registry contract on mainnet: does it answer the probe methods, and does an ABI the
// uploader put on chain agree with ours? Returns { ok, problems, notes }.
export async function recheck({ registry, abiFiles, nodes = DEFAULT_NODES, rpc = readOnlyRpc, log = console.log }) {
  const problems = checkFiles({ registry, abiFiles });
  if (problems.length) return { ok: false, problems, notes: [] };
  let call;
  for (const url of nodes) {
    try {
      const c = rpc(url);
      const id = (await c('chain.get_chain_id', {})).chain_id;
      if (!isMainnetChainId(id)) { log(`  ${url}: another chain (${id}), skipped`); continue; }
      call = c;
      log(`Reading from ${url}`);
      break;
    } catch (e) {
      log(`  ${url}: ${e.message}`);
    }
  }
  if (!call) return { ok: false, problems: ['no mainnet node answered'], notes: [] };
  const notes = [];
  const byId = new Map(registry.abis.map((a) => [a.id, abiFiles[a.file]]));
  await mapLimit(registry.contracts, 2, async (c) => {
    const abi = byId.get(c.abi);
    const rows = await probe(call, c.address, abi, c.probe);
    const failed = rows.filter((r) => !r.ok);
    if (failed.length) problems.push(`${c.name} (${c.address}): ${failed.map((r) => `${r.name}: ${r.error}`).join('; ')}`);
    else log(`  ${c.name}: answers ${rows.map((r) => r.name).join(', ')}`);
    const onChain = await readChainAbi(call, c.address);
    if (!onChain.published) notes.push(`${c.name}: no ABI on chain (the registry's is the only one)`);
    else if (onChain.error) notes.push(`${c.name}: the ABI on chain is not usable (${onChain.error})`);
    else {
      const diff = compareAbis(abi, onChain.abi);
      if (diff.same) notes.push(`${c.name}: the ABI on chain has the same methods`);
      else {
        notes.push(`${c.name}: the ABI on chain differs. Only in the registry: ${diff.onlyA.join(', ') || 'none'}. Only on chain: ${diff.onlyB.join(', ') || 'none'}`);
        // The chain's ABI, cleaned, between two marker lines: a person checks it and copies it into the registry.
        notes.push(`${c.name}: the ABI on chain, to review:\n----- BEGIN ABI ${c.abi} -----\n${JSON.stringify(onChain.abi, null, 2)}\n----- END ABI ${c.abi} -----`);
      }
    }
  });
  return { ok: problems.length === 0, problems, notes };
}

// Reads an ABI file (as published anywhere) and returns its clean form, for adding to the registry.
export function normalizeFile(path) {
  return normalizeAbi(readFileSync(path, 'utf8'));
}
