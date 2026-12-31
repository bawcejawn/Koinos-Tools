// AB-026: FLOUR is "proven" only when its address gave no BUN allowance to anyone but its own pool.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flourAllowances, otherMarkedPools } from '../src/flour.js';

const FLOUR = '13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb';
const BUN = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const POOL = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
const OTHER = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
const tax = { pair: BUN, pool: POOL };
const lister = (answer) => async (provider, token, owner) => {
  assert.equal(token, BUN, 'the pair token (BUN) is read');
  assert.equal(owner, FLOUR, 'allowances given BY the FLOUR address');
  return answer;
};

test('flourAllowances: the pool\'s own allowance is expected; any other spender is a finding', async () => {
  const none = await flourAllowances({}, FLOUR, tax, { list: lister({ supported: true, complete: true, allowances: [] }) });
  assert.deepEqual(none, { rows: [], complete: true });
  const pool = await flourAllowances({}, FLOUR, tax, { list: lister({ supported: true, complete: true, allowances: [{ spender: POOL, value: 5n }] }) });
  assert.deepEqual(pool, { rows: [], complete: true }, 'set during a run, for the pool only');
  const other = await flourAllowances({}, FLOUR, tax, { list: lister({ supported: true, complete: true, allowances: [{ spender: POOL, value: 5n }, { spender: OTHER, value: 7n }] }) });
  assert.deepEqual(other.rows, [{ token: BUN, spender: OTHER, value: 7n }]);
});

test('flourAllowances: a list that could not be read in full, or a token that can not list, is never "none"', async () => {
  assert.equal((await flourAllowances({}, FLOUR, tax, { list: lister({ supported: true, complete: false, allowances: [] }) })).complete, false);
  assert.equal((await flourAllowances({}, FLOUR, tax, { list: lister({ supported: false, complete: true, allowances: [] }) })).complete, false);
  assert.equal((await flourAllowances({}, FLOUR, tax, { list: lister({ supported: true, complete: true, named: false, allowances: [] }) })).complete, false);
  assert.equal((await flourAllowances({}, FLOUR, { pair: '', pool: POOL }, { list: lister({}) })).complete, false);
});

test('readFlour refuses "proven" when an allowance shows up or could not be checked; the set-up page says so', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/flour.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export async function readFlour('));
  assert.ok(body.indexOf('flourAllowances(') > 0 && body.indexOf('flourAllowances(') < body.indexOf('proven: true'), 'checked before proven');
  assert.match(body, /if \(allowances\.rows\.length\) \{/);
  assert.match(body, /if \(!allowances\.complete\) \{/);
  const page = readFileSync(new URL('../../../site/book-setup/app.js', import.meta.url), 'utf8');
  assert.match(page, /if \(f\.allowanceProblem\) throw new Error\(f\.reason\);/);
});

// AB-126: the owner can mark any contract as a taxed pool. FLOUR stays "checked" only while its own pool is the one.
test('otherMarkedPools: only FLOUR\'s own pool marked is clean; any other marked contract is reported', () => {
  assert.deepEqual(otherMarkedPools({ pool: POOL, marked: [POOL] }), []);
  assert.deepEqual(otherMarkedPools({ pool: POOL, marked: [] }), []);
  assert.deepEqual(otherMarkedPools({ pool: POOL, marked: [POOL, OTHER] }), [OTHER]);
  assert.deepEqual(otherMarkedPools({ pool: POOL, marked: [OTHER, OTHER] }), [OTHER], 'listed once');
  assert.deepEqual(otherMarkedPools({ pool: '', marked: [POOL] }), [POOL], 'no pool set: every marked contract is "other"');
});

test('readFlour refuses "checked" when another contract is marked, before it ever returns proven', async () => {
  const { readFileSync } = await import('node:fs');
  const body = readFileSync(new URL('../src/flour.js', import.meta.url), 'utf8').split('export async function readFlour(')[1];
  const at = body.indexOf('otherMarkedPools(tax)');
  assert.ok(at > 0 && at < body.indexOf('proven: true'), 'checked before proven');
  assert.match(body, /if \(others\.length\) \{\s*return \{ \.\.\.base, info, tax, markedOthers: others, reason:/);
});
