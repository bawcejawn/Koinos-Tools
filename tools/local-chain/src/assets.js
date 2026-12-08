// Files the local chain needs that come from other open-source Koinos projects.
// Nothing here is a key: the genesis data base has its genesis key removed, and genesis.js
// adds a fresh one that is generated every time the chain starts.

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

// @roamin/local-koinos (MIT, https://www.npmjs.com/package/@roamin/local-koinos) is the community's
// local devnet tool. We reuse its contract builds and its small genesis data file.
export const LOCAL_KOINOS_DIR = dirname(require.resolve('@roamin/local-koinos/package.json'));

export const KOIN_WASM = join(LOCAL_KOINOS_DIR, 'system-contracts', 'koin.wasm');
// The test token (TKN) is the Koinos Box KCS-4 token, v1.1.1 (@koinosbox/contracts 3.0.0, MIT,
// by Julián González, https://www.npmjs.com/package/@koinosbox/contracts). Unlike local-koinos's
// token, it has approve, allowance and get_allowances, so allowances can be tested.
// Its mint must be signed by the contract's own key, which the kit makes fresh every start.
export const KOINOS_BOX_DIR = dirname(require.resolve('@koinosbox/contracts/package.json'));
export const TOKEN_WASM = join(KOINOS_BOX_DIR, 'assembly', 'token', 'release', 'token.wasm');
// Pinned fingerprints: the kit refuses to run if these files ever change.
export const KOIN_WASM_SHA256 = '28b75ae3720f7b2ed2014439e5941dc3c1f7da200eed96c68c4a6cc452867e71';
export const TOKEN_WASM_SHA256 = '9d4881d21fc7331d1d549f567cac3f6f4a0a7aa69ec3e149a34896bf1bba00ff';
export const BASE_GENESIS = join(LOCAL_KOINOS_DIR, 'config', 'genesis_data.json');

export const DOCKER_DIR = fileURLToPath(new URL('../docker/', import.meta.url));
export const COMPOSE_FILE = join(DOCKER_DIR, 'compose.yml');

// The protobuf descriptors the JSON-RPC service needs, from the official koinos/koinos repo
// (MIT), pinned to one commit and checked against its SHA-256 so it cannot change under us.
export const DESCRIPTORS = {
  url: 'https://raw.githubusercontent.com/koinos/koinos/b05b8337d0a8d09748f9c2d1faef810ee2f5de28/config-example/koinos_descriptors.pb',
  sha256: 'a30b35a0c781e13b0003722ea3ffa7e915d961aafc2ed37d51802a05cb07538a',
  fileName: 'koinos_descriptors.pb',
};

// The get_contract_metadata system contract (MIT, by Julián González, Koinos Box): mainnet runs this
// exact code (sha256 7e4192b4..., governance proposal of December 2023) for system call 112, which
// tells anyone a contract's code fingerprint. The kit runs it too, so tools see the same answers.
// Pinned to one commit and checked against its SHA-256.
export const METADATA_CONTRACT = {
  url: 'https://raw.githubusercontent.com/joticajulian/koinos-contracts-as/5dbf5ec819d82b9583d14e5dbd97832d42de34f5/contracts/testgetcontractmetadata/getcontractmetadata.wasm',
  sha256: '7e4192b4a84103dbc4de674a730a49b9028b56f54a99424311de7457ab74467f',
  fileName: 'getcontractmetadata.wasm',
};
// Its entry point for get_contract_metadata (0x784faa08, the same number mainnet uses).
export const METADATA_ENTRY_POINT = 0x784faa08;

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// Makes sure dir holds a verified copy of the descriptors file, downloading it once.
export function ensureDescriptors(dir, { fetchImpl = fetch, spec = DESCRIPTORS } = {}) {
  return ensurePinnedFile(dir, { fetchImpl, spec });
}

// Same for the get_contract_metadata contract.
export function ensureMetadataContract(dir, { fetchImpl = fetch, spec = METADATA_CONTRACT } = {}) {
  return ensurePinnedFile(dir, { fetchImpl, spec });
}

// Downloads spec.url into dir once and refuses it unless its SHA-256 is spec.sha256.
export async function ensurePinnedFile(dir, { fetchImpl = fetch, spec }) {
  const target = join(dir, spec.fileName);
  if (existsSync(target) && sha256Hex(readFileSync(target)) === spec.sha256) return target;
  let response;
  try {
    response = await fetchImpl(spec.url);
  } catch (error) {
    throw new Error(`Could not download ${spec.fileName} (${error.message}). Check your internet connection and try again.`);
  }
  if (!response.ok) throw new Error(`Could not download ${spec.fileName} (HTTP ${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = sha256Hex(bytes);
  if (actual !== spec.sha256) {
    throw new Error(`Downloaded ${spec.fileName} has the wrong fingerprint (${actual}); refusing to use it.`);
  }
  writeFileSync(target, bytes);
  return target;
}
