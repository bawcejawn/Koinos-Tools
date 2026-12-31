// While vUSDT and vUSDC can't be counted as $1 (tools/koin-usd-price/src/dollars.js), a portfolio is valued in KOIN only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KOIN, MAINNET, MAINNET_CHAIN_ID, readPortfolio, revalue } from '../src/portfolio.js';
import { addr } from '../../wallet-scanner/test/fake-node.js';
import { mainnetNode } from './helpers.js';

const E8 = 100000000n;

const [VUSDT, VUSDC] = MAINNET.dollarTokens;
const W = addr('no-dollars-wallet');
const node = () => mainnetNode({
  history: { [W]: [] },
  tokens: {
    [KOIN]: { symbol: 'KOIN', decimals: 8, balances: { [W]: 1000n * E8 } },
    [VUSDT]: { symbol: 'vUSDT', decimals: 8, balances: { [W]: 10n * E8 } },
    [VUSDC]: { symbol: 'vUSDC', decimals: 8, balances: {} },
  },
});
const readIt = (more = {}) => readPortfolio({ url: 'https://api.koinos.io', chainId: MAINNET_CHAIN_ID, owners: [W], fetchFn: node(), ...more });

test('by default no dollar value anywhere, the KOIN value stays, and one plain reason', async () => {
  const p = await readIt();
  assert.equal(p.koinUsd, null);
  assert.equal(p.totals.usd, null);
  assert.ok(p.rows.every((r) => r.usd === null));
  const usdt = p.rows.find((r) => r.address === VUSDT);
  assert.ok(usdt.counted && usdt.koinValue > 0n, 'vUSDT still counts, at what its pool pays in KOIN');
  assert.ok(p.totals.koin > 1000n * E8);
  assert.match(p.noDollars, /^The value is in KOIN, with no dollar value for now\. .*paused since December 12\.$/);
  assert.ok(!p.notes.some((n) => /in dollars/.test(n)), p.notes.join(' | '));
  const again = revalue(p, new Set());
  assert.equal(again.totals.usd, null, 'still none after "Not junk"');
  assert.equal(again.noDollars, p.noDollars);
});

test('with the switch on, dollars come back as before', async () => {
  const p = await readIt({ dollarsOk: true });
  assert.equal(p.noDollars, null);
  assert.ok(p.koinUsd.price > 0);
  assert.equal(p.rows.find((r) => r.address === VUSDT).usd, 10);
  assert.ok(p.totals.usd > 10);
  assert.equal(p.totals.koin, (await readIt()).totals.koin, 'the KOIN value does not depend on the switch');
});
