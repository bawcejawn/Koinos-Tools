// Builds the chain's genesis data (its starting state) with a genesis address chosen at run time.
// The genesis address is the only account allowed to produce blocks and change system settings.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { utils } from 'koilib';
import { BASE_GENESIS } from './assets.js';
import { isAddress } from './address.js';

// Koinos stores chain settings under keys that are the sha256 multihash of a name.
export function objectKey(name) {
  const digest = createHash('sha256').update(`object_key::${name}`).digest();
  return Buffer.concat([Buffer.from([0x12, 0x20]), digest]).toString('base64');
}

export const GENESIS_KEY = objectKey('genesis_key');

// The settings we keep from the base file. Anything else in it (test balances, old keys) is dropped.
export const KEPT_SETTINGS = [
  'resource_limit_data',
  'max_account_resources',
  'protocol_descriptor',
  'compute_bandwidth_registry',
  'block_hash_code',
];

// Mana every account may use before KOIN is set up (max_account_resources), so the start-up
// transactions can pay: 10,000 Mana. Once start-up is done, Mana comes from KOIN like on mainnet.
export const BOOT_MAX_RC = 1_000_000_000_000n;

function varint(value) {
  const out = [];
  let n = BigInt(value);
  do {
    let byte = Number(n & 0x7fn);
    n >>= 7n;
    if (n) byte |= 0x80;
    out.push(byte);
  } while (n);
  return out;
}

export function buildGenesis(genesisAddress, base = JSON.parse(readFileSync(BASE_GENESIS, 'utf8'))) {
  if (!isAddress(genesisAddress)) throw new Error('genesis address is not a valid Koinos address');
  const kept = new Set(KEPT_SETTINGS.map(objectKey));
  const entries = [];
  for (const entry of base.entries ?? []) {
    const plainSystem = entry.space?.system === true && !entry.space.zone && !entry.space.id;
    if (!plainSystem || !kept.has(entry.key)) continue;
    const value = entry.key === objectKey('max_account_resources')
      ? Buffer.from([0x08, ...varint(BOOT_MAX_RC)]).toString('base64') // protobuf field 1 (value), varint
      : entry.value;
    entries.push({ space: { system: true }, key: entry.key, value });
  }
  const missing = KEPT_SETTINGS.filter((name) => !entries.some((e) => e.key === objectKey(name)));
  if (missing.length > 0) throw new Error(`base genesis data is missing: ${missing.join(', ')}`);
  entries.unshift({
    space: { system: true },
    key: GENESIS_KEY,
    value: Buffer.from(utils.decodeBase58(genesisAddress)).toString('base64'),
  });
  return { entries };
}
