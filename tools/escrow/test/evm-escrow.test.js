// A Few Pools' EVM escrow library (src/evm-escrow.js): the accepted build, the transactions it builds, its checks,
// and reading a deal. The contract itself runs in e2e/evm-escrow.e2e.js on a local chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ESCROW_DEPLOYMENTS, EVM_FEE_WALLET, ESCROW_RUNTIME, ESCROW_SEL, ESCROW_GAS, MADE_TOPIC, buildEvmCancel, buildEvmMake, buildEvmReturn, buildEvmTake, checkEvmEscrow, checkEvmEscrowBuild,
  dealIdFromReceipt, escrowDeployData, maxEscrowFee, readEvmDeal, takeSummary,
} from '../src/evm-escrow.js';
import { NATIVE, selector, topic, toChecksum } from '../../cross-chain-swap/src/evm.js';
import { TEST_ONLY } from '../../cross-chain-swap/testing/test-overrides.js';

const C = '0x1111111111111111111111111111111111111111';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const WETH = '0x4200000000000000000000000000000000000006';
const FEE = '0xa7EDEaD00cA59C8Ef6c83Db9A328c5Af985B52Cb';
const W = (v) => BigInt(v).toString(16).padStart(64, '0');
const A = (a) => a.slice(2).toLowerCase().padStart(64, '0');
const NOW = Date.UTC(2026, 11, 8);

test('the accepted build is exactly the published one', () => {
  const sha = readFileSync(new URL('../evm/runtime-fee.sha256', import.meta.url), 'utf8').trim();
  assert.deepEqual(ESCROW_RUNTIME, {
    '4c4e8066ddc1760eae672aa0695cecd8fb676e6d8e9e1d85700f6187e1fa592d': 'afp-escrow-fee/1', // the first Base escrow (no longer listed): cancel and return only
    [sha]: 'afp-escrow-fee/3', // version 2 was never on a chain: not accepted
  });
});

test('selectors and event topic match the contract', () => {
  assert.equal(ESCROW_SEL.take, selector('take(uint256,address,address,uint256,address,uint256,uint256,uint256)')); // AB-154: names the maker
  assert.equal(ESCROW_SEL.takeV1, selector('take(uint256,uint256,uint256)'));
  assert.equal(MADE_TOPIC, topic('Made(uint256,address,address,address,uint256,address,uint256,uint64)'));
});

test('make: words in order, the coin goes as the value, the taker is optional, checks in plain words', () => {
  const dl = NOW + 7 * 86_400_000;
  const tx = buildEvmMake(C, { sellToken: NATIVE, sellAmount: 10n ** 18n, wantToken: USDC, wantAmount: 3000n * 10n ** 6n, deadlineMs: dl, nowMs: NOW, template: 'afp-escrow-fee/3' });
  assert.equal(tx.to, C);
  assert.equal(tx.value, '0xde0b6b3a7640000');
  assert.equal(tx.gas, ESCROW_GAS.make);
  assert.equal(tx.data, `${ESCROW_SEL.make}${A(NATIVE)}${W(10n ** 18n)}${A(USDC)}${W(3000n * 10n ** 6n)}${A(NATIVE)}${W(dl / 1000)}`);
  const only = buildEvmMake(C, { sellToken: WETH, sellAmount: 1n, wantToken: USDC, wantAmount: 1n, taker: FEE, deadlineMs: dl, nowMs: NOW, template: 'afp-escrow-fee/3' });
  assert.equal(only.value, '0x0');
  assert.ok(only.data.includes(A(FEE)));
  const bad = (p) => assert.throws(() => buildEvmMake(C, { sellToken: WETH, sellAmount: 1n, wantToken: USDC, wantAmount: 1n, deadlineMs: dl, nowMs: NOW, template: 'afp-escrow-fee/3', ...p }), /Nothing was sent/);
  bad({ sellAmount: 0n });
  bad({ wantAmount: 0n });
  bad({ wantToken: WETH.toLowerCase() });
  bad({ deadlineMs: NOW });
  bad({ deadlineMs: NOW + 367 * 86_400_000 });
  assert.throws(() => buildEvmMake(C, { sellToken: WETH, sellAmount: 1n, wantToken: USDC, wantAmount: 1n, taker: '0x123', deadlineMs: dl, nowMs: NOW, template: 'afp-escrow-fee/3' }), /taker address/);
  assert.throws(() => buildEvmMake(C, { sellToken: '0x4200', sellAmount: 1n, wantToken: USDC, wantAmount: 1n, deadlineMs: dl, nowMs: NOW, template: 'afp-escrow-fee/3' }), /token you put in/, 'a short typo is not zero-padded');
  assert.throws(() => buildEvmMake(C, { sellToken: WETH, sellAmount: 1n, wantToken: `${USDC}00`, wantAmount: 1n, deadlineMs: dl, nowMs: NOW, template: 'afp-escrow-fee/3' }), /token you want/);
  assert.throws(() => buildEvmMake('0xabc', { sellToken: WETH, sellAmount: 1n, wantToken: USDC, wantAmount: 1n, deadlineMs: dl, nowMs: NOW, template: 'afp-escrow-fee/3' }), /escrow address/);
});

test('take: fees at most 0.15% of each side; the coin side sends price plus fee', () => {
  const deal = { id: 5n, maker: USDC, state: 'open', deadlineMs: Date.now() + 86_400_000, sellToken: WETH, sellAmount: 10n ** 18n, wantToken: NATIVE, wantAmount: 10n ** 16n };
  assert.equal(maxEscrowFee(10n ** 16n), 15n * 10n ** 12n);
  const V3 = 'afp-escrow-fee/3';
  const tx = buildEvmTake(C, deal, { payFee: maxEscrowFee(deal.wantAmount), getFee: maxEscrowFee(deal.sellAmount), template: V3 });
  // AB-124: version 3 names the terms the taker was shown, so a lying node's deal is refused by the contract
  // AB-154: and the maker the taker was shown, so a deal number can't point at another maker's deal
  assert.equal(tx.data, `${ESCROW_SEL.take}${W(5)}${A(USDC)}${A(WETH)}${W(10n ** 18n)}${A(NATIVE)}${W(10n ** 16n)}${W(15n * 10n ** 12n)}${W(15n * 10n ** 14n)}`);
  // AB-124: the version 1 escrow (its take names only the number) is retired: no take is built for it
  assert.throws(() => buildEvmTake(C, deal, { payFee: 1n, getFee: 2n, template: 'afp-escrow-fee/1' }), /old escrow \(version 1\)[\s\S]*Nothing was sent\./);
  for (const template of [undefined, 'afp-escrow-fee/2', 'x']) assert.throws(() => buildEvmTake(C, deal, { payFee: 0n, getFee: 0n, template }), /Check the escrow first/);
  assert.equal(BigInt(tx.value), 10n ** 16n + 15n * 10n ** 12n);
  assert.throws(() => buildEvmTake(C, deal, { payFee: maxEscrowFee(deal.wantAmount) + 1n, getFee: 0n, template: V3 }), /0.15%/);
  assert.throws(() => buildEvmTake(C, deal, { payFee: 0n, getFee: maxEscrowFee(deal.sellAmount) + 1n, template: V3 }), /0.15%/);
  assert.throws(() => buildEvmTake(C, deal, { payFee: -1n, getFee: 0n, template: V3 }), /0.15%/);
  assert.equal(buildEvmTake(C, { ...deal, wantToken: USDC }, { payFee: 0n, getFee: 0n, template: V3 }).value, '0x0');
  assert.deepEqual(takeSummary(deal, { payFee: 3n, getFee: 4n }), { pay: 10n ** 16n + 3n, get: 10n ** 18n - 4n, makerGets: 10n ** 16n, fees: { want: 3n, sell: 4n } });
  assert.throws(() => buildEvmTake(C, { ...deal, state: 'taken' }, { payFee: 0n, getFee: 0n, template: V3 }), /not open/);
  assert.throws(() => buildEvmTake(C, { ...deal, deadlineMs: Date.now() - 1 }, { payFee: 0n, getFee: 0n, template: V3 }), /end date/);
  assert.throws(() => buildEvmTake('0x12', deal, { payFee: 0n, getFee: 0n, template: V3 }), /escrow address/);
  for (const maker of [undefined, '', '0x12']) assert.throws(() => buildEvmTake(C, { ...deal, maker }, { payFee: 0n, getFee: 0n, template: V3 }), /maker/);
  assert.equal(buildEvmCancel(C, 2n).data, `${ESCROW_SEL.cancel}${W(2)}`);
  assert.equal(buildEvmReturn(C, 2n).data, `${ESCROW_SEL.returnExpired}${W(2)}`);
});

test('deploy data: the published build plus the fee wallet; no fee wallet, no deploy', () => {
  assert.equal(escrowDeployData('0x6080', FEE), `0x6080${A(FEE)}`);
  assert.throws(() => escrowDeployData('0x6080', NATIVE), /zero address/);
  assert.throws(() => escrowDeployData('', FEE), /did not load/);
});

// A pretend node answering eth_getCode / eth_call from a table.
function node({ code, feeTo = FEE, deal, chainId = '0x14a34' }) {
  return async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    let result;
    if (method === 'eth_chainId') result = chainId;
    else if (method === 'eth_getCode') result = code;
    else if (params[0].data === ESCROW_SEL.feeTo) result = `0x${A(feeTo)}`;
    else if (params[0].data.startsWith(ESCROW_SEL.getDeal)) result = deal;
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
}

test('checkEvmEscrow: unknown code refused; the fee wallet must be the site\'s', async (t) => {
  const opts = (o) => ({ fetchFn: node(o) });
  assert.match((await checkEvmEscrow('http://n', C, { expectChainId: 84532, anyFeeWallet: true }, opts({ code: '0x' }))).reason, /No contract/);
  assert.match((await checkEvmEscrow('http://n', C, { expectChainId: 84532, anyFeeWallet: true }, opts({ code: '0x6080' }))).reason, /not the A Few Pools escrow/);
  assert.match((await checkEvmEscrow('http://n', 'nope', {})).reason, /escrow address/);
  // the real build passes; a different fee wallet is refused
  const { existsSync } = await import('node:fs');
  const file = new URL('../../cross-chain-swap/evm/build/EscrowFee.json', import.meta.url);
  if (!existsSync(file)) { t.skip('build the EVM contracts first (npm run build:htlc-evm; the e2e job does)'); return; }
  const built = JSON.parse(readFileSync(file, 'utf8'));
  const ok = await checkEvmEscrow('http://n', C, { expectChainId: 84532, feeTo: FEE.toLowerCase() }, opts({ code: built.runtime }));
  assert.deepEqual([ok.ok, ok.template, ok.feeTo], [true, 'afp-escrow-fee/3', FEE]);
  assert.match((await checkEvmEscrow('http://n', C, { expectChainId: 84532, feeTo: USDC }, opts({ code: built.runtime }))).reason, /different wallet/);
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

// Carl, 2026-12-16 (A Few Pools audit): the first Base escrow (0xeE97...) paid its fees to a wallet he can't find, fixed
// in its constructor. It is no longer listed; every listed escrow must pay EVM_FEE_WALLET.
const BASE = Object.freeze({ escrow: '0x2222222222222222222222222222222222222222', feeTo: EVM_FEE_WALLET });
const PINS = Object.freeze({ 8453: BASE });

test('no EVM escrow is listed now, and the fee wallet is the one Carl named (2026-12-16)', async () => {
  assert.deepEqual(ESCROW_DEPLOYMENTS, {});
  assert.equal(EVM_FEE_WALLET, '0xa7EDEaD00cA59C8Ef6c83Db9A328c5Af985B52Cb');
  assert.equal(toChecksum(EVM_FEE_WALLET), EVM_FEE_WALLET);
  for (const pin of Object.values(ESCROW_DEPLOYMENTS)) assert.equal(pin.feeTo, EVM_FEE_WALLET);
  // the old Base escrow is refused on Base before its code is read
  let codeAsked = 0;
  const fetchFn = async (u, init) => { if (JSON.parse(init.body).method === 'eth_getCode') codeAsked++; return node({ chainId: '0x2105', code: '0x6080' })(u, init); };
  const old = `0x${'eE974e00E1bc9cF3'}${'8bB6315c801076a9183e08a7'}`;
  assert.match((await checkEvmEscrow('http://n', old, { expectChainId: 8453, feeTo: EVM_FEE_WALLET }, { fetchFn })).reason, /not on this chain yet/);
  assert.equal(codeAsked, 0);
  // a page can't list its own escrow: the deployments option needs the test-only key
  assert.match((await checkEvmEscrow('http://n', BASE.escrow, { expectChainId: 8453, feeTo: EVM_FEE_WALLET, deployments: PINS }, { fetchFn })).reason, /not on this chain yet/);
  assert.match((await checkEvmEscrow('http://n', BASE.escrow, { expectChainId: 8453, feeTo: EVM_FEE_WALLET, deployments: PINS, testOnly: Object.freeze({}) }, { fetchFn })).reason, /not on this chain yet/);
});

test('checkEvmEscrow on a mainnet: only the pinned escrow, paying the pinned fee wallet', async (t) => {
  const pins = { testOnly: TEST_ONLY, deployments: PINS };
  let codeAsked = 0;
  const nodeOn = (chainId, o = {}) => {
    const inner = node({ chainId, code: '0x6080', ...o });
    return { fetchFn: async (u, init) => { if (JSON.parse(init.body).method === 'eth_getCode') codeAsked++; return inner(u, init); } };
  };
  // a look-alike at another address on Base is refused before its code is even read
  assert.match((await checkEvmEscrow('http://n', C, { expectChainId: 8453, ...pins }, nodeOn('0x2105'))).reason, /only the escrow 0x2222/);
  assert.equal(codeAsked, 0);
  // another mainnet with no pinned escrow: refused
  assert.match((await checkEvmEscrow('http://n', C, { expectChainId: 1, ...pins }, nodeOn('0x1'))).reason, /not on this chain yet/);
  // the site asking for a different fee wallet than the pinned one: refused
  assert.match((await checkEvmEscrow('http://n', BASE.escrow, { expectChainId: 8453, feeTo: USDC, ...pins }, nodeOn('0x2105'))).reason, /fee wallet is not the one/);
  // a listed escrow that pays any other wallet than EVM_FEE_WALLET is never used (the old Base escrow's case)
  const oldWallet = `0x${'4E898B4dBBB48360'}${'a1A9fFa3Eb9d9f167F891BfF'}`;
  const badPins = { testOnly: TEST_ONLY, deployments: { 8453: { escrow: BASE.escrow, feeTo: oldWallet } } };
  assert.match((await checkEvmEscrow('http://n', BASE.escrow, { expectChainId: 8453, feeTo: oldWallet, ...badPins }, nodeOn('0x2105'))).reason, /does not pay this site's fee wallet/);
  // a node that will not say its chain: refused
  assert.match((await checkEvmEscrow('http://n', BASE.escrow, { expectChainId: 8453, ...pins }, nodeOn(null))).reason, /did not say which chain/);
  // a test network still takes any address (practice coins)
  assert.match((await checkEvmEscrow('http://n', C, { expectChainId: 84532, anyFeeWallet: true }, nodeOn('0x14a34'))).reason, /not the A Few Pools escrow/);
  const { existsSync } = await import('node:fs');
  const file = new URL('../../cross-chain-swap/evm/build/EscrowFee.json', import.meta.url);
  if (!existsSync(file)) { t.skip('build the EVM contracts first (npm run build:htlc-evm; the e2e job does)'); return; }
  const built = JSON.parse(readFileSync(file, 'utf8'));
  const ok = await checkEvmEscrow('http://n', BASE.escrow, { expectChainId: 8453, feeTo: BASE.feeTo, ...pins }, nodeOn('0x2105', { code: built.runtime, feeTo: BASE.feeTo }));
  assert.equal(ok.ok, true);
  // the pinned address answering with another fee wallet (it never would: feeTo is fixed) is refused too
  assert.match((await checkEvmEscrow('http://n', BASE.escrow, { expectChainId: 8453, feeTo: BASE.feeTo, ...pins }, nodeOn('0x2105', { code: built.runtime, feeTo: USDC }))).reason, /different wallet/);
});

test('checkEvmEscrow: the node must be on the picked chain and give a clear chain id; a fresh deploy is checked by build only', async (t) => {
  const pins = { testOnly: TEST_ONLY, deployments: PINS };
  const nodeOn = (chainId, o = {}) => ({ fetchFn: node({ chainId, code: '0x6080', ...o }) });
  assert.match((await checkEvmEscrow('http://n', BASE.escrow, { expectChainId: 84532, ...pins }, nodeOn('0x2105'))).reason, /different chain than the one picked/);
  assert.match((await checkEvmEscrow('http://n', C, { expectChainId: 8453, ...pins }, nodeOn(''))).reason, /did not say which chain/);
  assert.match((await checkEvmEscrow('http://n', C, { expectChainId: 8453, ...pins }, nodeOn('8453'))).reason, /did not say which chain/, 'only a 0x number counts');
  const { existsSync } = await import('node:fs');
  const file = new URL('../../cross-chain-swap/evm/build/EscrowFee.json', import.meta.url);
  if (!existsSync(file)) { t.skip('build the EVM contracts first'); return; }
  const built = JSON.parse(readFileSync(file, 'utf8'));
  // a brand-new escrow on Base (not pinned yet): the build check passes, the deal check does not
  const fresh = await checkEvmEscrowBuild('http://n', C, { feeTo: BASE.feeTo }, nodeOn('0x2105', { code: built.runtime, feeTo: BASE.feeTo }));
  assert.equal(fresh.ok, true);
  assert.equal((await checkEvmEscrow('http://n', C, { expectChainId: 8453, feeTo: BASE.feeTo, ...pins }, nodeOn('0x2105', { code: built.runtime, feeTo: BASE.feeTo }))).ok, false);
  assert.match((await checkEvmEscrowBuild('http://n', C, { feeTo: USDC }, nodeOn('0x2105', { code: built.runtime, feeTo: BASE.feeTo }))).reason, /different wall/);
});

// ---------- version 2 (audit 2026-12-08) ----------
import { buildEvmCancelTo, checkEvmEscrowCreation } from '../src/evm-escrow.js';

test('cancelTo: the selector, the id and the wallet; never the zero address or the escrow', () => {
  const tx = buildEvmCancelTo(C, 7n, USDC);
  assert.equal(tx.data, `${selector('cancelTo(uint256,address)')}${W(7)}${A(USDC)}`);
  assert.throws(() => buildEvmCancelTo(C, 7n, C), /not the escrow/);
  assert.throws(() => buildEvmCancelTo(C, 7n, '0x0000000000000000000000000000000000000000'), /zero address/);
});

test('AB-101: the creation check wants exactly the published creation code + fee wallet, in a transaction that made this address', async () => {
  const BYTECODE = '0x6080aabb';
  const HASH = `0x${'ab'.repeat(32)}`;
  const want = `${BYTECODE}${A(FEE)}`;
  const nodeOf = ({ tx, receipt }) => async (_url, init) => {
    const { method } = JSON.parse(init.body);
    const result = method === 'eth_getTransactionByHash' ? tx : receipt;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { headers: { 'content-type': 'application/json' } });
  };
  const ok = { tx: { to: null, input: want }, receipt: { status: '0x1', contractAddress: C } };
  const check = (o, extra = {}) => checkEvmEscrowCreation('http://n', C, HASH, { bytecode: BYTECODE, feeTo: FEE, ...extra }, { fetchFn: nodeOf(o) });
  assert.deepEqual(await check(ok), { ok: true });
  assert.match((await check({ ...ok, tx: { to: null, input: `${want}00` } })).reason, /not made with the published code/);
  assert.match((await check(ok, { feeTo: USDC })).reason, /not made with the published code/);
  assert.match((await check({ ...ok, tx: { to: USDC, input: want } })).reason, /did not create a contract by itself/);
  assert.match((await check({ ...ok, receipt: { status: '0x1', contractAddress: USDC } })).reason, /did not create this address/);
  assert.match((await check({ ...ok, receipt: { status: '0x0', contractAddress: C } })).reason, /did not create this address/);
  assert.match((await check({ tx: null, receipt: null })).reason, /does not know that transaction/);
  assert.match((await checkEvmEscrowCreation('http://n', C, 'nope', { bytecode: BYTECODE, feeTo: FEE })).reason, /not a transaction hash/);
});

test('AB-124: no new deal on the retired version 1 escrow, nor on an escrow whose version was not checked', () => {
  const dl = NOW + 7 * 86_400_000;
  const make = (template) => buildEvmMake(C, { sellToken: WETH, sellAmount: 1n, wantToken: USDC, wantAmount: 1n, deadlineMs: dl, nowMs: NOW, template });
  assert.throws(() => make('afp-escrow-fee/1'), /old escrow \(version 1\)/);
  for (const t of [undefined, 'afp-escrow-fee/2', '']) assert.throws(() => make(t), /Check the escrow first/);
  assert.ok(make('afp-escrow-fee/3').data.startsWith(ESCROW_SEL.make));
  // cancelling and returning a version 1 deal still work (the maker's own coins)
  assert.equal(buildEvmCancel(C, 3n).data, `${ESCROW_SEL.cancel}${W(3)}`);
  assert.equal(buildEvmReturn(C, 3n).data, `${ESCROW_SEL.returnExpired}${W(3)}`);
});
