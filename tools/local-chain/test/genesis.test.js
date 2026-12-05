import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Signer, utils } from 'koilib';
import { BASE_GENESIS } from '../src/assets.js';
import { BOOT_MAX_RC, GENESIS_KEY, KEPT_SETTINGS, buildGenesis, objectKey } from '../src/genesis.js';

const base = JSON.parse(readFileSync(BASE_GENESIS, 'utf8'));
const address = () => new Signer({ privateKey: randomBytes(32) }).getAddress();

test('object keys match the ones Koinos uses', () => {
  // Values as stored by koinos-chain (and in the official genesis_data.json).
  assert.equal(GENESIS_KEY, 'EiC3nO+XbeKg4C8ugW7M7XdfmJKY4i3l91KoJWxosQPImA==');
  assert.equal(objectKey('max_account_resources'), 'EiB7eqyh1n1vpsS7Ggp7ZnqGSKNr+dHFvusyM/gV6rZhXg==');
  assert.equal(objectKey('resource_limit_data'), 'EiAcNQJ8B7BQ+R1Wxk07JBFi/6X6oMQR8avARhKkydjkMg==');
});

test('genesis has our address, the boot Mana and nothing else from the base file', () => {
  const addr = address();
  const { entries } = buildGenesis(addr, base);
  assert.equal(entries.length, KEPT_SETTINGS.length + 1);
  assert.equal(entries[0].key, GENESIS_KEY);
  assert.equal(utils.encodeBase58(Buffer.from(entries[0].value, 'base64')), addr);
  const mar = entries.find((e) => e.key === objectKey('max_account_resources'));
  const bytes = Buffer.from(mar.value, 'base64');
  assert.equal(bytes[0], 0x08);
  let value = 0n;
  for (const [i, b] of [...bytes.subarray(1)].entries()) value |= BigInt(b & 0x7f) << BigInt(7 * i);
  assert.equal(value, BOOT_MAX_RC);
  for (const e of entries) assert.deepEqual(e.space, { system: true });
  // The base file's own genesis address (whose key is published) must not survive.
  const baseGenesis = base.entries.find((e) => e.key === GENESIS_KEY).value;
  assert.ok(!entries.some((e) => e.value === baseGenesis));
});

test('two starts get two different genesis addresses', () => {
  const a = buildGenesis(address(), base).entries[0].value;
  const b = buildGenesis(address(), base).entries[0].value;
  assert.notEqual(a, b);
});

test('bad input is refused', () => {
  assert.throws(() => buildGenesis('not-an-address', base), /valid Koinos address/);
  assert.throws(() => buildGenesis(address(), { entries: [] }), /missing/);
  assert.throws(() => buildGenesis(address(), {}), /missing/);
});
