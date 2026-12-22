import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import {
  MAINNET, afpOrder, checkAddress, comparePosition, decodeAfpLiquidity, decodeKoindxLiquidity, describePosition, readFlows, readPositions,
} from '../src/positions.js';
import { OWNER, REAL, UP } from './fixtures.js';
import { afpLiquidity, fakeFetch, koindxBurn, koindxMint, lpMint, lpTransfer, tx } from './fake-node.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const OTHER = '162GhJwsciDiKsgwzj2t6VoFHt3RMzGKdG';
const PAIR = MAINNET.koindx.pairs[1]; // KOIN/vUSDT on KoinDX
const AFP = MAINNET.afp.contract;
const E8 = 100000000n;
const TOKENS = {
  [KOIN]: { name: 'Koin', symbol: 'KOIN', decimals: 8 },
  [VUSDT]: { name: 'Tether', symbol: 'vUSDT', decimals: 8 },
  [UP]: { name: 'Liquidity', symbol: 'UP', decimals: 8 },
};
const ev = (source, name, data, impacted = [OWNER]) => ({ source, name, data, impacted });

test('real mainnet events and answers decode, and the real A Few Pools position compares with holding', async () => {
  const a = decodeAfpLiquidity(REAL.afpAdd1655);
  const b = decodeAfpLiquidity(REAL.afpAdd1653);
  assert.deepEqual([a.account, a.tokenA, a.tokenB, a.added], [OWNER, UP, KOIN, true]);
  assert.equal(a.amountA, 4920100000000n);
  const shares = decodeFields(base64ToBytes(REAL.afpShares))[1][0];
  assert.equal(a.shares + b.shares, shares, 'the two adds explain every share held');
  const p = decodeFields(base64ToBytes(REAL.afpPool));
  const pos = { venue: 'afp', tokens: [UP, KOIN], reserves: [p[4][0], p[5][0]], totalShares: p[8][0], shares };
  const flow = { in: [a.amountA + b.amountA, a.amountB + b.amountB], out: [0n, 0n], shares, moved: false };
  const c = comparePosition(pos, flow);
  assert.equal(c.compare, 'ok');
  assert.equal(c.valueSide, 1, 'valued in KOIN');
  assert.equal(c.nowValue, 1126731070814n);
  assert.equal(c.heldValue, 1126639307591n);
  const words = describePosition(pos, c, [{ symbol: 'UP', decimals: 8 }, { symbol: 'KOIN', decimals: 8 }]);
  assert.equal(words.title, 'UP / KOIN on A Few Pools');
  assert.match(words.lines.join(' '), /86\.3712% of the pool.*0\.91763223 KOIN \(under 0\.01%\) ahead of holding/);
  assert.equal(words.verdict, 'good');

  assert.deepEqual(decodeKoindxLiquidity('core.mint_event', REAL.koindxMint), { who: OWNER, amount0: 400000000000n, amount1: 217596812675703n, added: true });
  const burn = decodeKoindxLiquidity('core.burn_event', REAL.koindxBurn);
  assert.equal(burn.who, OWNER);
  assert.equal(burn.added, false);
  assert.equal(burn.amount0, 12985355615n);
  assert.equal(decodeKoindxLiquidity('core.swap_event', REAL.koindxBurn), null);
  assert.equal(decodeFields(base64ToBytes(REAL.koindxTotal))[1][0] > 0n, true);
  assert.equal(decodeAfpLiquidity('not base64!'), null);
});

test('A Few Pools pair order is by address bytes, like its contract', async () => {
  assert.deepEqual(await afpOrder(KOIN, UP), [UP, KOIN]);
  assert.deepEqual(await afpOrder(UP, KOIN), [UP, KOIN]);
  await assert.rejects(afpOrder(KOIN, KOIN), /two different tokens/);
});

test('comparison: ahead, behind, and every reason it cannot compare', () => {
  const pos = { venue: 'koindx', tokens: [KOIN, VUSDT], reserves: [1000n * E8, 20n * E8], totalShares: 100n, shares: 10n };
  const flow = (o) => ({ in: [100n * E8, 2n * E8], out: [0n, 0n], shares: 10n, moved: false, ...o });
  const ok = comparePosition(pos, flow());
  assert.deepEqual(ok.mine, [100n * E8, 2n * E8]);
  assert.equal(ok.diff, 0n);
  const behind = comparePosition(pos, flow({ in: [50n * E8, 4n * E8] }));
  assert.ok(behind.diff < 0n);
  assert.match(describePosition(pos, behind, [{ symbol: 'KOIN', decimals: 8 }, { symbol: 'vUSDT', decimals: 8 }]).lines.join(' '), /behind holding/);
  assert.match(comparePosition(pos, null).compare, /shows no adding/);
  assert.match(comparePosition(pos, flow({ moved: true })).compare, /sent to or from/);
  assert.match(comparePosition(pos, flow({ shares: 9n })).compare, /does not explain every share/);
  assert.match(comparePosition(pos, flow({ shares: 9n }), { complete: false }).compare, /Only the newest part/);
  assert.match(comparePosition(pos, flow({ out: [200n * E8, 0n] })).compare, /More came out/);
  assert.match(comparePosition({ ...pos, reserves: [1000n * E8, 0n] }, flow()).compare, /empty on one side/);
});

function chain() {
  return {
    afp: [{ tokens: [UP, KOIN], reserves: [1000n * E8, 100n * E8], total: 1000n, shares: { [OWNER]: 100n } }],
    koindx: {
      ...Object.fromEntries(MAINNET.koindx.pairs.map((p) => [p, { tokens: [KOIN, VUSDT], reserves: [1n, 1n], total: 1n, balances: {} }])),
      [PAIR]: { tokens: [KOIN, VUSDT], reserves: [5000n * E8, 100n * E8], total: 1000n, balances: { [OWNER]: 50n } },
    },
    tokens: TOKENS,
    history: {},
  };
}

test('flows from the history: adds, removals, LP moves, reverted transactions skipped, paging to the end', async () => {
  const state = chain();
  const list = [
    tx(9, [ev(AFP, 'pool.liquidity_event', await afpLiquidity({ account: OWNER, tokenA: UP, tokenB: KOIN, amountA: 20n * E8, amountB: 2n * E8, shares: 20n, added: false }))]),
    tx(8, [ev(AFP, 'pool.liquidity_event', await afpLiquidity({ account: OTHER, tokenA: UP, tokenB: KOIN, amountA: 1, amountB: 1, shares: 1, added: true }), [OTHER])]),
    tx(7, [ev(PAIR, 'token.transfer_event', await lpTransfer(OWNER, PAIR, 10n)), ev(PAIR, 'core.burn_event', await koindxBurn(OWNER, OWNER, 50n * E8, E8))]),
    tx(6, [ev(AFP, 'pool.liquidity_event', await afpLiquidity({ account: OWNER, tokenA: UP, tokenB: KOIN, amountA: 999n * E8, amountB: 1, shares: 999n, added: true }))], { reverted: true }),
    tx(5, [ev(PAIR, 'token.mint_event', await lpMint(OWNER, 60n)), ev(PAIR, 'core.mint_event', await koindxMint(OWNER, 300n * E8, 6n * E8))]),
  ];
  for (let i = 4; i >= 1; i -= 1) list.push(tx(i, []));
  list.push(tx(0, [ev(AFP, 'pool.liquidity_event', await afpLiquidity({ account: OWNER, tokenA: UP, tokenB: KOIN, amountA: 120n * E8, amountB: 12n * E8, shares: 120n, added: true }))]));
  state.history[OWNER] = list;
  const flows = await readFlows('https://node.test', OWNER, { fetchFn: fakeFetch(state), maxEntries: 1000 });
  assert.equal(flows.complete, true);
  assert.equal(flows.scanned, 10);
  assert.deepEqual(flows.afp[`${UP}|${KOIN}`], { in: [120n * E8, 12n * E8], out: [20n * E8, 2n * E8], shares: 100n, moved: false });
  assert.deepEqual(flows.koindx[PAIR], { in: [300n * E8, 6n * E8], out: [50n * E8, E8], shares: 50n, moved: false });

  const partial = await readFlows('https://node.test', OWNER, { fetchFn: fakeFetch(state), maxEntries: 4 });
  assert.equal(partial.complete, false);
  assert.equal(partial.scanned, 4);
});

test('the whole view: A Few Pools first, both compared, and a node with no history', async () => {
  const state = chain();
  state.history[OWNER] = [
    tx(2, [ev(PAIR, 'token.mint_event', await lpMint(OWNER, 50n)), ev(PAIR, 'core.mint_event', await koindxMint(OWNER, 240n * E8, 5n * E8))]),
    tx(1, [ev(AFP, 'pool.liquidity_event', await afpLiquidity({ account: OWNER, tokenA: UP, tokenB: KOIN, amountA: 90n * E8, amountB: 11n * E8, shares: 100n, added: true }))]),
  ];
  const steps = [];
  const v = await readPositions({ url: 'https://node.test', owner: ` ${OWNER}`, fetchFn: fakeFetch(state), onProgress: (s) => steps.push(s.step) });
  assert.deepEqual(steps, ['history', 'pools']);
  assert.deepEqual(v.positions.map((p) => p.venue), ['afp', 'koindx']);
  const [afp, kdx] = v.positions;
  assert.deepEqual(afp.symbols.map((t) => t.symbol), ['UP', 'KOIN']);
  assert.deepEqual(afp.mine, [100n * E8, 10n * E8]);
  assert.equal(afp.compare, 'ok');
  assert.deepEqual([afp.nowValue, afp.heldValue, afp.diff], [20n * E8, 20n * E8, 0n], 'now 10 KOIN + 100 UP (10 KOIN); held 11 KOIN + 90 UP (9 KOIN)');
  assert.equal(kdx.compare, 'ok');
  assert.deepEqual([kdx.nowValue, kdx.heldValue], [500n * E8, 490n * E8]);
  assert.equal(kdx.words.verdict, 'good');
  assert.deepEqual(v.notes, []);
  assert.ok(state.calls.every((c) => ['chain.read_contract', 'account_history.get_account_history'].includes(c.method)));

  const noHistory = { ...chain(), history: null };
  const n = await readPositions({ url: 'https://node.test', owner: OWNER, fetchFn: fakeFetch(noHistory) });
  assert.deepEqual(n.positions.map((p) => p.venue), ['koindx'], 'UP/KOIN is not a main pair, so without history it is not found');
  assert.match(n.notes[0], /keeps no wallet history/);
  assert.ok(n.positions.every((p) => /shows no adding/.test(p.compare)));
  await assert.rejects(checkAddress('nope'), /not a valid Koinos address/);
});

test('an event that names the two tokens the other way round is compared the right way round', async () => {
  const state = chain();
  state.history[OWNER] = [tx(1, [ev(AFP, 'pool.liquidity_event', await afpLiquidity({ account: OWNER, tokenA: KOIN, tokenB: UP, amountA: 11n * E8, amountB: 90n * E8, shares: 100n, added: true }))])];
  const v = await readPositions({ url: 'https://node.test', owner: OWNER, fetchFn: fakeFetch(state) });
  const afp = v.positions.find((p) => p.venue === 'afp');
  assert.deepEqual([afp.nowValue, afp.heldValue], [20n * E8, 20n * E8], 'held 11 KOIN + 90 UP, not 90 KOIN + 11 UP');
});

test('pools only in the history are checked too, and other venues can be given (a test chain)', async () => {
  const state = chain();
  const EXTRA = '1LABBCGEe1LfnQY5o4EVPQATRaw5wxhq2F';
  state.koindx[EXTRA] = { tokens: [VUSDT, KOIN], reserves: [10n * E8, 500n * E8], total: 10n, balances: { [OWNER]: 1n } };
  state.history[OWNER] = [tx(1, [ev(EXTRA, 'core.mint_event', await koindxMint(OWNER, E8, 50n * E8))])];
  const v = await readPositions({ url: 'https://node.test', owner: OWNER, fetchFn: fakeFetch(state), venues: { afp: { contract: AFP, pairs: [] }, koindx: { pairs: [] } } });
  assert.deepEqual(v.positions.map((p) => p.contract), [EXTRA]);
  assert.match(v.positions[0].compare, /does not explain every share/, 'the LP token mint was not in the history');
  assert.equal(v.positions[0].valueSide, 1, 'valued in KOIN even when KOIN is the second token');
});

test('big amounts are shown with commas (walk-through, 2026-12-16)', async () => {
  const { withCommas } = await import('../src/positions.js');
  assert.equal(withCommas('1234567.5'), '1,234,567.5');
  assert.equal(withCommas('999'), '999');
  assert.equal(withCommas('1000'), '1,000');
  assert.equal(withCommas('-1234567'), '-1,234,567');
  assert.equal(withCommas('0.00012345'), '0.00012345');
  assert.equal(withCommas('Unlimited'), 'Unlimited');
  const pos = { venue: 'afp', shares: 1n, totalShares: 2n };
  const cmp = { mine: [123456750000000n, 100000000n], compare: 'no price', valueSide: 1 };
  const words = describePosition(pos, cmp, [{ symbol: 'UP', decimals: 8 }, { symbol: 'KOIN', decimals: 8 }]).lines.join(' ');
  assert.match(words, /1,234,567\.5 UP/);
});
