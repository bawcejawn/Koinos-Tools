// Checks the shipped list (site/token-list/mainnet.json) and the standard's own example and schema.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAINNET_TOKENS } from '../../allowances/src/allowances.js';
import { MAINNET_CHAIN_ID, STANDARD, look, validateList } from '../src/token-list.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const list = JSON.parse(read('site/token-list/mainnet.json'));
const standard = read('standards/token-list/README.md');
const schema = JSON.parse(read('standards/token-list/schema.json'));

test('the shipped mainnet list follows the standard', () => {
  assert.deepEqual(validateList(list), []);
  assert.equal(list.standard, STANDARD);
  assert.equal(list.chainId, MAINNET_CHAIN_ID);
  assert.ok(list.tokens.length >= 30);
  assert.ok(list.lookalikes.length >= 4);
  // Carl, 2026-12-05: vKOIN on Solana is Vortex's vKOIN carried by Wormhole, not a copy.
  assert.ok(!list.lookalikes.some((l) => l.address === '8AUxdPqYU4FBy5rZDhMJxTniPs7gtEfdHjP3UKM71m6G'));
  assert.ok(list.tokens.find((t) => t.symbol === 'KOIN').otherChains.some((o) => o.chain === 'solana' && o.address === '8AUxdPqYU4FBy5rZDhMJxTniPs7gtEfdHjP3UKM71m6G'));
});

test('KOIN and VHP use the same addresses as the allowance checker and koilib', () => {
  for (const known of MAINNET_TOKENS) {
    const entry = list.tokens.find((t) => t.symbol === known.symbol);
    assert.equal(entry?.address, known.address, known.symbol);
  }
  const koilibDocs = read('node_modules/koilib/src/Multicall.ts');
  for (const symbol of ['KOIN', 'VHP', 'vUSDT']) {
    assert.ok(koilibDocs.includes(list.tokens.find((t) => t.symbol === symbol).address), symbol);
  }
});

test('every entry is dated and has at least one https source', () => {
  for (const entry of [...list.tokens, ...list.lookalikes]) {
    assert.ok(entry.sources.length >= 1, entry.symbol);
    assert.ok(entry.checked <= list.updated, `${entry.symbol} checked after the list's date`);
  }
});

test('no two verified symbols read the same, and every Koinos look-alike reads like what it copies or is a known old name', () => {
  const seen = new Set();
  for (const t of list.tokens) {
    assert.ok(!seen.has(look(t.symbol)), t.symbol);
    seen.add(look(t.symbol));
  }
  for (const l of list.lookalikes) {
    const real = list.tokens.find((t) => t.address === l.looksLike);
    const names = [real.symbol, ...(real.otherChains ?? []).map((o) => o.symbol)].map(look);
    assert.ok(names.some((n) => n.endsWith(look(l.symbol)) || n === look(l.symbol)), `${l.symbol} vs ${real.symbol}`);
  }
});

test('nothing private or Carl-specific came over from A Few Pools', () => {
  const text = JSON.stringify(list);
  // A Few Pools' own pool contract and fee address must not be in a public token list.
  assert.doesNotMatch(text, /17JXKTCKbhAemkUnU7414frEXBj2X6DebR|0xa7EDEaD00cA59C8Ef6c83Db9A328c5Af985B52Cb/i);
  assert.doesNotMatch(text, /ipfs:|http:\/\//);
});

test('the standard\'s example is a valid list, and its tables name every field the code accepts', () => {
  const example = JSON.parse(standard.match(/```json\n([\s\S]*?)```/)[1]);
  assert.deepEqual(validateList(example), []);
  for (const field of ['address', 'symbol', 'name', 'decimals', 'sources', 'checked', 'website', 'apps', 'note', 'otherChains', 'allowances', 'logoURI', 'looksLike', 'reason']) {
    assert.ok(standard.includes(`| \`${field}\``), field);
  }
});

test('the JSON Schema agrees with the code on fields and required fields', () => {
  assert.equal(schema.properties.standard.const, STANDARD);
  const token = schema.$defs.token;
  assert.deepEqual(Object.keys(token.properties).sort(), ['address', 'allowances', 'apps', 'checked', 'decimals', 'logoURI', 'name', 'note', 'otherChains', 'sources', 'symbol', 'website']);
  assert.deepEqual(token.required.sort(), ['address', 'checked', 'decimals', 'name', 'sources', 'symbol']);
  assert.deepEqual(Object.keys(schema.$defs.lookalike.properties).sort(), ['address', 'chain', 'checked', 'looksLike', 'reason', 'sources', 'symbol']);
  const symbol = new RegExp(token.properties.symbol.pattern);
  for (const t of list.tokens) assert.match(t.symbol, symbol);
  const address = new RegExp(schema.$defs.koinosAddress.pattern);
  for (const t of list.tokens) assert.match(t.address, address);
});
