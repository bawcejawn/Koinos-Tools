// The reference contract's source, the written standard and the JavaScript ABI must say the same thing.
// (The contract itself is built and run on a real local chain in e2e/twap-price.e2e.js.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PRICE_FEED_ABI, REFERENCE_FEED_ABI } from '../src/abi.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const entry = (name) => parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16);
const proto = read('../../../standards/twap-price/price-feed.proto');
const asIndex = read('../contract/assembly/index.ts');
const asProto = read('../contract/assembly/proto.ts');

// message name -> { field: number } from a .proto file
function protoFields(text) {
  const out = {};
  for (const [, name, body] of text.matchAll(/message (\w+) \{([^}]*)\}/g)) {
    out[name] = Object.fromEntries([...body.matchAll(/^\s*\w+ (\w+) = (\d+)/gm)].map(([, f, n]) => [f, Number(n)]));
  }
  return out;
}

test('entry points are the first 4 bytes of sha256 of the method name', () => {
  for (const [name, m] of Object.entries(REFERENCE_FEED_ABI.methods)) {
    assert.equal(m.entry_point, entry(name), name);
    assert.match(asIndex, new RegExp(`case 0x${entry(name).toString(16).padStart(8, '0')}: \\{ // ${name}\\b`), name);
  }
  assert.match(proto, /entry point 0xe7f0c49f/);
  assert.equal(entry('get_price_observation'), 0xe7f0c49f);
});

test('standard .proto, ABI and contract use the same field numbers', () => {
  const spec = protoFields(proto);
  const types = REFERENCE_FEED_ABI.koilib_types.nested.feed.nested;
  for (const msg of ['pair_arguments', 'price_observation']) {
    const abiFields = Object.fromEntries(Object.entries(types[msg].fields).map(([f, d]) => [f, d.id]));
    assert.deepEqual(abiFields, spec[msg], msg);
  }
  // decode() in the contract: "case N: message.field ="
  const block = asProto.slice(asProto.indexOf('class price_observation'), asProto.indexOf('copy():'));
  const decoded = Object.fromEntries([...block.matchAll(/case (\d+): message\.(\w+) =/g)].map(([, n, f]) => [f, Number(n)]));
  assert.deepEqual(decoded, spec.price_observation);
  // encode(): wire tag = field * 8 + type (0 = number, 2 = bytes)
  for (const [, tag, field] of block.matchAll(/writer\.uint32\((\d+)\); writer\.\w+\(message\.(\w+)\)/g)) {
    const wire = ['token_a', 'token_b'].includes(field) ? 2 : 0;
    assert.equal(Number(tag), spec.price_observation[field] * 8 + wire, field);
  }
});

test('the standard ABI file is the standard part of the library ABI', () => {
  const file = JSON.parse(read('../../../standards/twap-price/abi.json'));
  assert.deepEqual(file, JSON.parse(JSON.stringify(PRICE_FEED_ABI)));
  assert.deepEqual(Object.keys(PRICE_FEED_ABI.methods), ['get_price_observation']);
  assert.equal(PRICE_FEED_ABI.methods.get_price_observation.read_only, true);
});

test('the contract build is pinned and runs no install scripts', () => {
  const pkg = JSON.parse(read('../contract/package.json'));
  for (const [name, version] of Object.entries(pkg.devDependencies)) assert.match(version, /^\d+\.\d+\.\d+$/, name);
  assert.equal(pkg.license, 'MIT');
  assert.match(read('../contract/.npmrc'), /^ignore-scripts=true$/m);
  const lock = JSON.parse(read('../contract/package-lock.json'));
  assert.equal(lock.packages['node_modules/assemblyscript'].version, pkg.devDependencies.assemblyscript);
  assert.match(read('../contract/wasm.sha256').trim(), /^[0-9a-f]{64}$/);
});

test('only the contract key may change the reference feed', () => {
  const feed = read('../contract/assembly/PriceFeed.ts');
  for (const method of ['configure', 'set_reserves']) {
    const body = feed.slice(feed.indexOf(`  ${method}(`), feed.indexOf('}\n\n', feed.indexOf(`  ${method}(`)));
    assert.match(body, /System\.requireAuthority\(authority\.authorization_type\.contract_call, this\.contractId\)/, method);
  }
});
