// Files the local chain needs that come from other open-source Koinos projects.
// Nothing here is a key: the genesis data base has its genesis key removed, and genesis.js
// adds a fresh one that is generated every time the chain starts.

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

// @roamin/local-koinos (MIT, https://github.com/roaminro/local-koinos) is the community's
// local devnet tool. We reuse its contract builds and its small genesis data file.
export const LOCAL_KOINOS_DIR = dirname(require.resolve('@roamin/local-koinos/package.json'));

export const KOIN_WASM = join(LOCAL_KOINOS_DIR, 'system-contracts', 'koin.wasm');
export const TOKEN_WASM = join(LOCAL_KOINOS_DIR, 'system-contracts', 'token.wasm');
// Pinned fingerprints: the kit refuses to run if these files ever change.
export const KOIN_WASM_SHA256 = '28b75ae3720f7b2ed2014439e5941dc3c1f7da200eed96c68c4a6cc452867e71';
export const TOKEN_WASM_SHA256 = '805ce07673dc507593bd4fe5da3e4c6499cbd5f14cf736f7f0255d1fe5abee2e';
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

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// Makes sure dir holds a verified copy of the descriptors file, downloading it once.
export async function ensureDescriptors(dir, { fetchImpl = fetch, spec = DESCRIPTORS } = {}) {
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
