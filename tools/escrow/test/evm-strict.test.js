// The EVM escrow library against a lying node and odd page input (audit AB-102, AB-110): the fee wallet is always
// checked, node answers are read strictly (exact words, clean address words, hex only), and amounts must be BigInts.
// No chain, no network: fetchFn is a pretend node. The published runtime's SHA-256 is pretended for one marker code
// (a copy of EscrowFee has byte-for-byte the same runtime, so this is faithful).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESCROW_RUNTIME, ESCROW_SEL, buildEvmTake, checkEvmEscrow, readEvmDeal, readEvmDealCount, takeSummary } from '../src/evm-escrow.js';
import { NATIVE, strictUint } from '../../cross-chain-swap/src/evm.js';
import { buildEvmCancel, buildEvmMake, buildEvmReturn } from '../src/evm-escrow.js';
import { buildEvmBoardCancel } from '../src/evm-board.js';

const C = '0x1111111111111111111111111111111111111111';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const WETH = '0x4200000000000000000000000000000000000006';
const SITE_FEE = '0xa7EDEaD00cA59C8Ef6c83Db9A328c5Af985B52Cb';
const THIEF = '0xbad0000000000000000000000000000000000bad';
const W = (v) => BigInt(v).toString(16).padStart(64, '0');
const A = (a) => a.slice(2).toLowerCase().padStart(64, '0');
const MARK = '0xfeedc0de';
const SHA = Object.keys(ESCROW_RUNTIME)[0];

function pretendPublished() {
  const subtle = globalThis.crypto.subtle;
  const orig = subtle.digest;
  subtle.digest = async (alg, data) => {
    const b = new Uint8Array(data);
    if (b.length === 4 && b[0] === 0xfe && b[1] === 0xed && b[2] === 0xc0 && b[3] === 0xde) return Uint8Array.from(SHA.match(/../g), (h) => parseInt(h, 16)).buffer;
    return orig.call(subtle, alg, data);
  };
  return () => { subtle.digest = orig; };
}

function node({ chainId = '0x7a69', code = MARK, feeAnswer = `0x${A(SITE_FEE)}`, deal, count }) {
  return async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    let result;
    if (method === 'eth_chainId') result = chainId;
    else if (method === 'eth_getCode') result = code;
    else if (params[0].data === ESCROW_SEL.feeTo) result = feeAnswer;
    else if (params[0].data === ESCROW_SEL.dealCount) result = count;
    else if (params[0].data.startsWith(ESCROW_SEL.getDeal)) result = deal;
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
}
const opts = (o) => ({ fetchFn: node(o) });

test('AB-102: an escrow copy paying a thief is refused even when the page forgets the fee wallet', async (t) => {
  t.after(pretendPublished());
  const thief = { feeAnswer: `0x${A(THIEF)}` };
  for (const settings of [{ expectChainId: 31337 }, { expectChainId: 31337, feeTo: undefined }]) {
    const r = await checkEvmEscrow('http://n', C, settings, opts(thief));
    assert.equal(r.ok, false);
    assert.match(r.reason, /did not say which fee wallet/);
  }
  assert.match((await checkEvmEscrow('http://n', C, { expectChainId: 31337, feeTo: SITE_FEE }, opts(thief))).reason, /different wallet/);
  assert.equal((await checkEvmEscrow('http://n', C, { expectChainId: 31337, feeTo: SITE_FEE }, opts({}))).ok, true);
  // "any fee wallet" is a deliberate choice for practice coins only: never on a mainnet
  assert.equal((await checkEvmEscrow('http://n', C, { expectChainId: 31337, anyFeeWallet: true }, opts(thief))).ok, true, 'local test chain');
  assert.equal((await checkEvmEscrow('http://n', C, { expectChainId: 1, anyFeeWallet: true }, opts({ ...thief, chainId: '0x1' }))).ok, false, 'Ethereum');
  const base = await checkEvmEscrow('http://n', '0xeE974e00E1bc9cF38bB6315c801076a9183e08a7', { expectChainId: 8453, anyFeeWallet: true }, opts({ chainId: '0x2105', feeAnswer: `0x${A('0x4E898B4dBBB48360a1A9fFa3Eb9d9f167F891BfF')}` }));
  assert.equal(base.ok, false, 'Base, even the pinned escrow paying the pinned wallet');
  assert.match(base.reason, /did not say which fee wallet/);
  // the build-only check (for a fresh deploy) always needs the fee wallet
  const { checkEvmEscrowBuild } = await import('../src/evm-escrow.js');
  assert.match((await checkEvmEscrowBuild('http://n', C, { anyFeeWallet: true }, opts({}))).reason, /did not say which fee wallet/);
});

test('AB-110: a fee wallet answer with dirty high bytes, extra words or non-hex text is refused', async (t) => {
  t.after(pretendPublished());
  const site = SITE_FEE.slice(2).toLowerCase();
  for (const feeAnswer of [`0x${'ff'.repeat(12)}${site}`, `0x${A(SITE_FEE)}${A(THIEF)}`, `0x${'zz'.repeat(12)}${site}`, `0x${A(SITE_FEE).slice(2)}`, '', null]) {
    const r = await checkEvmEscrow('http://n', C, { expectChainId: 31337, feeTo: SITE_FEE }, opts({ feeAnswer }));
    assert.equal(r.ok, false, `accepted ${String(feeAnswer).slice(0, 30)}`);
  }
});

const dealWords = (o = {}) => {
  const d = { maker: A(SITE_FEE), taker: A(NATIVE), sell: A(WETH), sellAmount: W(10n ** 18n), want: A(USDC), wantAmount: W(3000n), deadline: W(1_800_000_000), created: W(1_799_000_000), closed: W(0), state: W(1), payFee: W(0), getFee: W(0), ...o };
  return `0x${d.maker}${d.taker}${d.sell}${d.sellAmount}${d.want}${d.wantAmount}${d.deadline}${d.created}${d.closed}${d.state}${d.payFee}${d.getFee}`;
};

test('AB-110: readEvmDeal refuses dirty address words and cut, padded or non-hex answers', async () => {
  assert.equal((await readEvmDeal('http://n', C, 3n, opts({ deal: dealWords() }))).wantToken, USDC);
  const dirty = `${'ff'.repeat(12)}${USDC.slice(2).toLowerCase()}`;
  for (const deal of [dealWords({ want: dirty }), dealWords({ sell: dirty }), dealWords({ maker: dirty }), dealWords().slice(0, -64), `${dealWords()}${W(0)}`, dealWords({ sellAmount: 'zz'.repeat(32) }), dealWords({ state: W(2n ** 64n + 1n) })]) {
    await assert.rejects(readEvmDeal('http://n', C, 3n, opts({ deal })), /No deal/);
  }
  assert.equal(await readEvmDealCount('http://n', C, opts({ count: `0x${W(5)}` })), 5n);
  await assert.rejects(readEvmDealCount('http://n', C, opts({ count: '0x5' })), /expected format/);
});

test('AB-110: take and its summary refuse amounts that were not read from the chain as BigInts', () => {
  const deal = { id: 9n, maker: WETH, state: 'open', deadlineMs: Date.now() + 86_400_000, sellToken: WETH, sellAmount: '1000', wantToken: NATIVE, wantAmount: '100' };
  assert.throws(() => buildEvmTake(C, deal, { payFee: 0n, getFee: 0n, template: 'afp-escrow-fee/3' }), /not read from the chain/);
  assert.throws(() => takeSummary(deal, { payFee: 0n, getFee: 0n, template: 'afp-escrow-fee/3' }), /not read from the chain/);
  const good = { ...deal, sellAmount: 1000n, wantAmount: 100n };
  assert.equal(BigInt(buildEvmTake(C, good, { payFee: 0n, getFee: 0n, template: 'afp-escrow-fee/3' }).value), 100n);
  assert.equal(takeSummary(good, { payFee: 0n, getFee: 0n, template: 'afp-escrow-fee/3' }).pay, 100n);
});

test('AB-116: a real chain missing from every list (Blast, Celo, Mantle, Unichain) is a mainnet: no pin = refused, no "any fee wallet"', async (t) => {
  t.after(pretendPublished());
  for (const chainId of ['0x13e31', '0xa4ec', '0x1388', '0x82']) {
    const any = await checkEvmEscrow('http://n', C, { expectChainId: Number(BigInt(chainId)), anyFeeWallet: true }, opts({ chainId }));
    assert.equal(any.ok, false, chainId);
    const fee = await checkEvmEscrow('http://n', C, { expectChainId: Number(BigInt(chainId)), feeTo: SITE_FEE }, opts({ chainId }));
    assert.equal(fee.ok, false, chainId);
    assert.match(fee.reason, /not on this chain yet/, chainId);
  }
});

test('AB-110: call numbers must be whole numbers of the expected kind, never turned into one', () => {
  const C = '0x00000000000000000000000000000000000000c1';
  for (const ok of [0n, 5n, 7, '12', 2n ** 256n - 1n]) assert.equal(typeof strictUint(ok), 'bigint');
  for (const bad of [true, false, null, undefined, '0x10', ' 12', '1e3', '-1', '', 1.5, NaN, -1, {}, [], [5], 2n ** 256n, -1n]) {
    assert.throws(() => strictUint(bad), /did not expect|out of range/, String(bad));
    assert.throws(() => buildEvmCancel(C, bad), /did not expect|out of range/);
    assert.throws(() => buildEvmReturn(C, bad), /did not expect|out of range/);
    assert.throws(() => buildEvmBoardCancel(C, bad), /did not expect|out of range/);
  }
  // [5] and true used to become deal 5 and deal 1
  assert.equal(buildEvmCancel(C, 5n).data.slice(-2), '05');
  const dl = Date.now() + 86_400_000;
  assert.throws(() => buildEvmMake(C, { sellToken: NATIVE, sellAmount: true, wantToken: C, wantAmount: 1n, deadlineMs: dl, template: 'afp-escrow-fee/3' }), /did not expect|amount/i);
});

test('AB-150: the page must say which chain it is on; a node answering a test chain id never turns the mainnet pin off', async (t) => {
  t.after(pretendPublished());
  // the node says 31337 (a local test chain): without expectChainId the copy would pass as a practice escrow
  for (const missing of [{ feeTo: SITE_FEE }, { feeTo: SITE_FEE, expectChainId: undefined }, { feeTo: SITE_FEE, expectChainId: 0 }, { feeTo: SITE_FEE, expectChainId: 'base' }, { feeTo: SITE_FEE, expectChainId: -8453 }, { feeTo: SITE_FEE, expectChainId: 1.5 }]) {
    const r = await checkEvmEscrow('http://n', C, missing, opts({}));
    assert.equal(r.ok, false, JSON.stringify(missing));
    assert.match(r.reason, /did not say which chain it is on/);
  }
  // a Base page and a node that says 31337: refused
  assert.match((await checkEvmEscrow('http://n', C, { feeTo: SITE_FEE, expectChainId: 8453 }, opts({}))).reason, /different chain than the one picked/);
  // legitimate use: the page and the node agree on the test chain (a number or a string of digits)
  assert.equal((await checkEvmEscrow('http://n', C, { feeTo: SITE_FEE, expectChainId: 31337 }, opts({}))).ok, true);
  assert.equal((await checkEvmEscrow('http://n', C, { feeTo: SITE_FEE, expectChainId: '31337' }, opts({}))).ok, true);
});
