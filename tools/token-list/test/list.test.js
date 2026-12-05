// Checks the shipped list (site/token-list/mainnet.json) and the standard's own example and schema.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAINNET_TOKENS } from '../../allowances/src/allowances.js';
import { MAINNET_CHAIN_ID, STANDARD, look, tierOf, validateList } from '../src/token-list.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const list = JSON.parse(read('site/token-list/mainnet.json'));
const standard = read('standards/token-list/README.md');
const schema = JSON.parse(read('standards/token-list/schema.json'));
const verified = list.tokens.filter((t) => tierOf(t) === 'verified');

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
  for (const t of verified) {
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
  assert.deepEqual(Object.keys(token.properties).sort(), ['address', 'allowances', 'apps', 'checked', 'codeSha256', 'decimals', 'logoURI', 'name', 'note', 'otherChains', 'sources', 'symbol', 'tier', 'website']);
  assert.deepEqual(token.properties.tier.enum, ['verified', 'known-code', 'unreviewed']);
  assert.deepEqual(Object.keys(schema.$defs.codeTemplate.properties).sort(), ['checked', 'codeSha256', 'name', 'note', 'sources']);
  assert.deepEqual(token.required.sort(), ['address', 'checked', 'decimals', 'name', 'sources', 'symbol']);
  assert.deepEqual(Object.keys(schema.$defs.lookalike.properties).sort(), ['address', 'chain', 'checked', 'looksLike', 'reason', 'sources', 'symbol']);
  for (const t of list.tokens) assert.ok(t.symbol.length >= 1 && t.symbol.length <= 32, t.symbol);
  const address = new RegExp(schema.$defs.koinosAddress.pattern);
  for (const t of list.tokens) assert.match(t.address, address);
});

test('tiers in the shipped list: known-code tokens run a listed template, and the counts are sane', () => {
  const templates = new Set(list.codeTemplates.map((c) => c.codeSha256));
  for (const t of list.tokens.filter((x) => x.tier === 'known-code')) assert.ok(templates.has(t.codeSha256), t.address);
  assert.ok(verified.length >= 30);
  // The list is not only KoinDX's: it has tokens found on chain beyond it.
  assert.ok(list.tokens.length > verified.length, 'no tokens beyond the verified ones');
});
