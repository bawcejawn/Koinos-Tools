// A Few Pools' EVM escrow library (src/evm-escrow.js): the accepted build, the transactions it builds, its checks,
// and reading a deal. The contract itself runs in e2e/evm-escrow.e2e.js on a local chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ESCROW_RUNTIME, ESCROW_SEL, ESCROW_GAS, MADE_TOPIC, buildEvmCancel, buildEvmMake, buildEvmReturn, buildEvmTake, checkEvmEscrow,
  dealIdFromReceipt, escrowDeployData, maxEscrowFee, readEvmDeal, takeSummary,
} from '../src/evm-escrow.js';
import { NATIVE, selector, topic } from '../../cross-chain-swap/src/evm.js';

const C = '0x1111111111111111111111111111111111111111';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const WETH = '0x4200000000000000000000000000000000000006';
const FEE = '0xa7EDEaD00cA59C8Ef6c83Db9A328c5Af985B52Cb';
const W = (v) => BigInt(v).toString(16).padStart(64, '0');
const A = (a) => a.slice(2).toLowerCase().padStart(64, '0');
const NOW = Date.UTC(2026, 11, 8);

test('the accepted build is exactly the published one', () => {
  const sha = readFileSync(new URL('../evm/runtime-fee.sha256', import.meta.url), 'utf8').trim();
  assert.deepEqual(ESCROW_RUNTIME, { [sha]: 'afp-escrow-fee/1' });
});

test('selectors and event topic match the contract', () => {
  assert.equal(ESCROW_SEL.take, selector('take(uint256,uint256,uint256)'));
  assert.equal(MADE_TOPIC, topic('Made(uint256,address,address,address,uint256,address,uint256,uint64)'));
});

test('make: words in order, the coin goes as the value, the taker is optional, checks in plain words', () => {
  const dl = NOW + 7 * 86_400_000;
  const tx = buildEvmMake(C, { sellToken: NATIVE, sellAmount: 10n ** 18n, wantToken: USDC, wantAmount: 3000n * 10n ** 6n, deadlineMs: dl, nowMs: NOW });
  assert.equal(tx.to, C);
  assert.equal(tx.value, '0xde0b6b3a7640000');
  assert.equal(tx.gas, ESCROW_GAS.make);
  assert.equal(tx.data, `${ESCROW_SEL.make}${A(NATIVE)}${W(10n ** 18n)}${A(USDC)}${W(3000n * 10n ** 6n)}${A(NATIVE)}${W(dl / 1000)}`);
  const only = buildEvmMake(C, { sellToken: WETH, sellAmount: 1n, wantToken: USDC, wantAmount: 1n, taker: FEE, deadlineMs: dl, nowMs: NOW });
  assert.equal(only.value, '0x0');
  assert.ok(only.data.includes(A(FEE)));
  const bad = (p) => assert.throws(() => buildEvmMake(C, { sellToken: WETH, sellAmount: 1n, wantToken: USDC, wantAmount: 1n, deadlineMs: dl, nowMs: NOW, ...p }), /Nothing was sent/);
  bad({ sellAmount: 0n });
  bad({ wantAmount: 0n });
  bad({ wantToken: WETH.toLowerCase() });
  bad({ deadlineMs: NOW });
  bad({ deadlineMs: NOW + 367 * 86_400_000 });
  assert.throws(() => buildEvmMake(C, { sellToken: WETH, sellAmount: 1n, wantToken: USDC, wantAmount: 1n, taker: '0x123', deadlineMs: dl, nowMs: NOW }), /taker address/);
  assert.throws(() => buildEvmMake(C, { sellToken: '0x4200', sellAmount: 1n, wantToken: USDC, wantAmount: 1n, deadlineMs: dl, nowMs: NOW }), /token you put in/, 'a short typo is not zero-padded');
  assert.throws(() => buildEvmMake(C, { sellToken: WETH, sellAmount: 1n, wantToken: `${USDC}00`, wantAmount: 1n, deadlineMs: dl, nowMs: NOW }), /token you want/);
  assert.throws(() => buildEvmMake('0xabc', { sellToken: WETH, sellAmount: 1n, wantToken: USDC, wantAmount: 1n, deadlineMs: dl, nowMs: NOW }), /escrow address/);
});

test('take: fees at most 0.15% of each side; the coin side sends price plus fee', () => {
  const deal = { id: 5n, state: 'open', deadlineMs: Date.now() + 86_400_000, sellToken: WETH, sellAmount: 10n ** 18n, wantToken: NATIVE, wantAmount: 10n ** 16n };
  assert.equal(maxEscrowFee(10n ** 16n), 15n * 10n ** 12n);
  const tx = buildEvmTake(C, deal, { payFee: maxEscrowFee(deal.wantAmount), getFee: maxEscrowFee(deal.sellAmount) });
  assert.equal(tx.data, `${ESCROW_SEL.take}${W(5)}${W(15n * 10n ** 12n)}${W(15n * 10n ** 14n)}`);
  assert.equal(BigInt(tx.value), 10n ** 16n + 15n * 10n ** 12n);
  assert.throws(() => buildEvmTake(C, deal, { payFee: maxEscrowFee(deal.wantAmount) + 1n, getFee: 0n }), /0.15%/);
  assert.throws(() => buildEvmTake(C, deal, { payFee: 0n, getFee: maxEscrowFee(deal.sellAmount) + 1n }), /0.15%/);
  assert.throws(() => buildEvmTake(C, deal, { payFee: -1n, getFee: 0n }), /0.15%/);
  assert.equal(buildEvmTake(C, { ...deal, wantToken: USDC }, { payFee: 0n, getFee: 0n }).value, '0x0');
  assert.deepEqual(takeSummary(deal, { payFee: 3n, getFee: 4n }), { pay: 10n ** 16n + 3n, get: 10n ** 18n - 4n, makerGets: 10n ** 16n, fees: { want: 3n, sell: 4n } });
  assert.throws(() => buildEvmTake(C, { ...deal, state: 'taken' }, { payFee: 0n, getFee: 0n }), /not open/);
  assert.throws(() => buildEvmTake(C, { ...deal, deadlineMs: Date.now() - 1 }, { payFee: 0n, getFee: 0n }), /end date/);
  assert.throws(() => buildEvmTake('0x12', deal, { payFee: 0n, getFee: 0n }), /escrow address/);
  assert.equal(buildEvmCancel(C, 2n).data, `${ESCROW_SEL.cancel}${W(2)}`);
  assert.equal(buildEvmReturn(C, 2n).data, `${ESCROW_SEL.returnExpired}${W(2)}`);
});

test('deploy data: the published build plus the fee wallet; no fee wallet, no deploy', () => {
  assert.equal(escrowDeployData('0x6080', FEE), `0x6080${A(FEE)}`);
  assert.throws(() => escrowDeployData('0x6080', NATIVE), /zero address/);
  assert.throws(() => escrowDeployData('', FEE), /did not load/);
});

// A pretend node answering eth_getCode / eth_call from a table.
function node({ code, feeTo = FEE, deal }) {
  return async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    let result;
    if (method === 'eth_getCode') result = code;
    else if (params[0].data === ESCROW_SEL.feeTo) result = `0x${A(feeTo)}`;
    else if (params[0].data.startsWith(ESCROW_SEL.getDeal)) result = deal;
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
}

test('checkEvmEscrow: unknown code refused; the fee wallet must be the site\'s', async (t) => {
  const opts = (o) => ({ fetchFn: node(o) });
  assert.match((await checkEvmEscrow('http://n', C, {}, opts({ code: '0x' }))).reason, /No contract/);
  assert.match((await checkEvmEscrow('http://n', C, {}, opts({ code: '0x6080' }))).reason, /not the A Few Pools escrow/);
  assert.match((await checkEvmEscrow('http://n', 'nope', {})).reason, /escrow address/);
  // the real build passes; a different fee wallet is refused
  const { existsSync } = await import('node:fs');
  const file = new URL('../../cross-chain-swap/evm/build/EscrowFee.json', import.meta.url);
  if (!existsSync(file)) { t.skip('build the EVM contracts first (npm run build:htlc-evm; the e2e job does)'); return; }
  const built = JSON.parse(readFileSync(file, 'utf8'));
  const ok = await checkEvmEscrow('http://n', C, { feeTo: FEE.toLowerCase() }, opts({ code: built.runtime }));
  assert.deepEqual([ok.ok, ok.template, ok.feeTo], [true, 'afp-escrow-fee/1', FEE]);
  assert.match((await checkEvmEscrow('http://n', C, { feeTo: USDC }, opts({ code: built.runtime }))).reason, /different wallet/);
});

test('readEvmDeal: every field, an open deal has no taker, a wrong answer is no deal', async () => {
  const deal = `0x${A(FEE)}${A(NATIVE)}${A(WETH)}${W(10n ** 18n)}${A(USDC)}${W(3000n)}${W(1_800_000_000)}${W(1_799_000_000)}${W(0)}${W(1)}${W(0)}${W(0)}`;
  const d = await readEvmDeal('http://n', C, 3n, { fetchFn: node({ deal }) });
  assert.deepEqual(d, { id: 3n, maker: FEE, taker: null, sellToken: WETH, sellAmount: 10n ** 18n, wantToken: USDC, wantAmount: 3000n, deadlineMs: 1_800_000_000_000, createdMs: 1_799_000_000_000, closedMs: 0, state: 'open', payFee: 0n, getFee: 0n });
  await assert.rejects(readEvmDeal('http://n', C, 3n, { fetchFn: node({ deal: '0x' }) }), /No deal/);
  await assert.rejects(readEvmDeal('http://n', C, 3n, { fetchFn: node({ deal: deal.replace(`${W(1)}${W(0)}${W(0)}`, `${W(9)}${W(0)}${W(0)}`) }) }), /No deal/);
});

test('dealIdFromReceipt reads the Made event of this escrow only', () => {
  const log = (address) => ({ address, topics: [MADE_TOPIC, `0x${W(7)}`] });
  assert.equal(dealIdFromReceipt({ logs: [log(USDC), log(C)] }, C), 7n);
  assert.throws(() => dealIdFromReceipt({ logs: [log(USDC)] }, C), /did not make a deal/);
});
