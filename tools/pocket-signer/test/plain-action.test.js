// The plain sentence at the top of the "Check before you sign" box: named only from our own checked lists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Signer } from 'koilib';
import { AFP_POOL, checkedTokens, formatUnits, plainAction, plainActions } from '../src/plain-action.js';

const addr = () => new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const UP = addr();
const ME = addr();
const OTHER = addr();
const STRANGE = addr();
const tokens = checkedTokens({ tokens: [{ address: KOIN, symbol: 'KOIN', decimals: 8 }, { address: UP, symbol: 'UP', decimals: 8 }] });
const ctx = { me: ME, tokens, network: 'mainnet' };
const op = (contract, method, args) => ({ kind: 'call', contract, method, args: Object.entries(args).map(([name, value]) => ({ name, value })), text: `Calls ${method}.` });
const swap = (more = {}) => op(AFP_POOL, 'swap', { from: ME, token_in: KOIN, token_out: UP, amount_in: '100000000', min_out: '4242', receiver: ME, ...more });

test('a swap on A Few Pools in one sentence, the coins to you', async () => {
  const r = await plainAction(swap(), ctx);
  assert.equal(r.text, 'Swap 1 KOIN for at least 0.00004242 UP, on A Few Pools. The coins go to you.');
  assert.deepEqual(r.flags, []);
});

test('another receiver is said in the sentence and flagged as a danger', async () => {
  const r = await plainAction(swap({ receiver: OTHER }), ctx);
  assert.match(r.text, new RegExp(`go to ${OTHER}, NOT to your wallet`));
  assert.deepEqual(r.flags.map((f) => f.level), ['danger']);
});

test('coins taken from another wallet are flagged', async () => {
  const r = await plainAction(swap({ from: OTHER }), ctx);
  assert.ok(r.flags.some((f) => f.level === 'danger' && f.text.includes(OTHER)));
});

test('a token not on our list keeps its raw number and is called unknown, whatever it calls itself', async () => {
  const r = await plainAction(swap({ token_out: STRANGE }), ctx);
  assert.match(r.text, new RegExp(`at least 4242 \\(raw units\\) of a token we do not know \\(${STRANGE}\\)`));
  assert.ok(r.flags.some((f) => f.level === 'warning' && /do not know the token/.test(f.text)));
});

test('the place comes only from the contract address: a look-alike pool, or the same call on a test chain, gets no sentence', async () => {
  const fake = { ...swap(), contract: STRANGE, contractName: 'A Few Pools' };
  assert.equal(await plainAction(fake, ctx), null);
  assert.equal(await plainAction(swap(), { ...ctx, network: 'test' }), null);
});

test('no checked reading, no sentence: unread arguments, bad numbers or bad addresses', async () => {
  assert.equal(await plainAction({ ...swap(), args: undefined }, ctx), null);
  assert.equal(await plainAction(swap({ amount_in: '-1' }), ctx), null);
  assert.equal(await plainAction(swap({ amount_in: '1e9' }), ctx), null);
  assert.equal(await plainAction(swap({ receiver: 'not an address' }), ctx), null);
  assert.equal(await plainAction(op(AFP_POOL, 'set_paused', { value: 'true' }), ctx), null);
});

test('token sends and approvals use the list\'s symbol and decimals', async () => {
  assert.equal((await plainAction(op(KOIN, 'transfer', { from: ME, to: OTHER, value: '150000000' }), ctx)).text, `Send 1.5 KOIN to ${OTHER}.`);
  assert.equal((await plainAction(op(UP, 'approve', { owner: ME, spender: OTHER, value: '1000000000' }), ctx)).text, `Allow ${OTHER} to spend up to 10 UP from your wallet, without asking again.`);
  assert.equal((await plainAction(op(UP, 'approve', { owner: ME, spender: OTHER, value: '0' }), ctx)).text, `Take away ${OTHER}'s right to spend your UP.`);
  // a token not on the list is not described as a send of coins
  assert.equal(await plainAction(op(STRANGE, 'transfer', { from: ME, to: OTHER, value: '1' }), ctx), null);
});

test('liquidity in and out', async () => {
  const add = await plainAction(op(AFP_POOL, 'add_liquidity', { from: ME, token_a: KOIN, token_b: UP, amount_a: '200000000', amount_b: '5', min_shares: '1', shares_to: ME }), ctx);
  assert.equal(add.text, 'Add up to 2 KOIN and 0.00000005 UP to a pool on A Few Pools, for at least 1 pool shares. The pool shares go to you.');
  const out = await plainAction(op(AFP_POOL, 'remove_liquidity', { from: ME, token_a: KOIN, token_b: UP, shares: '77', min_a: '0', min_b: '0' }), ctx);
  assert.equal(out.text, 'Take coins out of a pool on A Few Pools (KOIN and UP): 77 pool shares. The coins go to you.');
  const odd = await plainAction(op(AFP_POOL, 'remove_liquidity', { from: ME, token_a: STRANGE, token_b: KOIN, shares: '5', min_a: '0', min_b: '0' }), ctx);
  assert.equal(odd.text, `Take coins out of a pool on A Few Pools (a token we do not know (${STRANGE}) and KOIN): 5 pool shares. The coins go to you.`);
  assert.deepEqual(odd.flags, [{ level: 'warning', text: `We do not know the token ${STRANGE}.` }]);
});

test('several actions: one sentence each, and `all` only when every one could be said', async () => {
  const both = await plainActions([swap(), op(KOIN, 'transfer', { from: ME, to: OTHER, value: '1' })], ctx);
  assert.equal(both.all, true);
  assert.equal(both.lines.length, 2);
  const one = await plainActions([swap(), op(STRANGE, 'whatever', {})], ctx);
  assert.equal(one.all, false);
  assert.equal(one.lines[1], null);
  assert.equal((await plainActions([], ctx)).all, false);
});

test('the checked list: bad entries are skipped, the first entry for an address wins', async () => {
  const m = checkedTokens({ tokens: [
    { address: UP, symbol: 'UP', decimals: 8 },
    { address: UP, symbol: 'KOIN', decimals: 0 },
    { address: OTHER, symbol: 'K\u200bOIN', decimals: 8 },
    { address: STRANGE, symbol: 'OK', decimals: 40 },
  ] });
  assert.deepEqual([...m.entries()], [[UP, { symbol: 'UP', decimals: 8 }]]);
  assert.equal(checkedTokens(null).size, 0);
  assert.equal(formatUnits('123456789', 8), '1.23456789');
  assert.equal(formatUnits('100000000000000', 8), '1,000,000');
  assert.equal(formatUnits('5', 0), '5');
});

test('only VERIFIED list entries name a token: known-code and unreviewed names are their creators\' words', async () => {
  const m = checkedTokens({ tokens: [{ address: UP, symbol: 'UP', decimals: 8, tier: 'verified' }, { address: STRANGE, symbol: 'BTC', decimals: 8, tier: 'unreviewed' }, { address: OTHER, symbol: 'USDS', decimals: 8, tier: 'known-code' }] });
  assert.deepEqual([...m.keys()], [UP]);
  const r = await plainAction(op(STRANGE, 'transfer', { from: ME, to: OTHER, value: '100000000' }), { ...ctx, tokens: m });
  assert.equal(r, null, 'an unreviewed "BTC" gets no calm sentence');
});

test('an address with a bad checksum gives no sentence (the decoder does not check it)', async () => {
  const bad = `${OTHER.slice(0, -1)}${OTHER.endsWith('1') ? '2' : '1'}`;
  assert.equal(await plainAction(op(KOIN, 'transfer', { from: ME, to: bad, value: '1' }), ctx), null);
  assert.equal(await plainAction(swap({ receiver: bad }), ctx), null);
});

test('an approval of someone else\'s coins never says "your wallet"; an unlimited one says ALL', async () => {
  const r = await plainAction(op(UP, 'approve', { owner: OTHER, spender: STRANGE, value: '5' }), ctx);
  assert.doesNotMatch(r.text, /your/);
  assert.ok(r.text.includes(`from ${OTHER}`));
  assert.ok(r.flags.some((f) => f.level === 'danger'));
  const zero = await plainAction(op(UP, 'approve', { owner: OTHER, spender: STRANGE, value: '0' }), ctx);
  assert.equal(zero.text, `Take away ${STRANGE}'s right to spend ${OTHER}'s UP.`);
  const all = await plainAction(op(UP, 'approve', { owner: ME, spender: STRANGE, value: '18446744073709551615' }), ctx);
  assert.equal(all.text, `Allow ${STRANGE} to spend ALL of your UP, now and later, without asking again.`);
  assert.equal(await plainAction(op(UP, 'approve', { owner: ME, spender: STRANGE, value: 'x' }), ctx), null);
});
