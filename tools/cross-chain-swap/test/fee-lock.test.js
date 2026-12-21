// A Few Pools audit, 2026-12-15 (AFP ids AB-114, AB-186): the Koinos lock library also serves A Few Pools' sealed lock
// with a fee (afp-htlc/1), and no new lock goes into Koinos Tools' own fee-less htlc/3 on Koinos mainnet.
//  - AB-186: lock field 15 (fee) is read; the fee settings on chain (fee_to, fee_bps) must be the ones the site
//    publishes; the fee wallet is never a side of a swap (the EVM fee contract refuses that lock too).
//  - AB-114: on Koinos mainnet a new lock goes only into a build in MAINNET_TEMPLATES; claims and refunds of locks
//    already made are never refused, so coins can always be finished.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Serializer, utils } from 'koilib';
import {
  FEE_HTLC_ABI, FEE_TEMPLATES, MAINNET_TEMPLATES, TEMPLATE, TEMPLATE_SHA256, deployKoinosHtlc, normalizeKoinosLock, readKoinosHtlc, sendKoinosAction,
} from '../src/koinos.js';
import { HTLC_ABI } from '../src/abi.js';
import { MAINNET_CHAIN_ID_B64URL } from '../../kit/src/chain-id.js';
import { TEST_ONLY } from '../testing/test-overrides.js';

const ser = new Serializer(FEE_HTLC_ABI.koilib_types, { bytesConversion: true });
const b64 = (u8) => utils.encodeBase64url(u8);
const FEE_SHA = 'cd'.repeat(32); // a pretend afp-htlc/1 build (A Few Pools has not published its fingerprint yet)
const HTLC = '13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb';
const FEE_TO = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir';
const ALICE = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const BOB = '18dpnf6eA7JvDH27is3UXC4vgwakjCbbAE';
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const CAPS = [{ token: KOIN, cap: '100000000000' }]; // a claim pays at most 1,000 KOIN
const FEES = { feeTo: FEE_TO, feeBps: 15, caps: CAPS, tokens: [KOIN] };
const SETTINGS = { fee_to: FEE_TO, fee_bps: 15, caps: CAPS, tokens: [KOIN] };
const RULES = { testOnly: TEST_ONLY, templateCode: { [FEE_SHA]: 'afp-htlc/1' }, deployments: { 'koinos-mainnet': HTLC } };
const TEST_CHAIN = Object.freeze({ network: 'test', key: 'koinos-local', label: 'Koinos test chain', tokens: {} });

test('the fee lock ABI: field 15 on a lock, the settings in info, same entry points as this repo\'s lock', () => {
  const t = FEE_HTLC_ABI.koilib_types.nested.htlc.nested;
  assert.equal(t.lock.fields.fee.id, 15);
  assert.equal(t.info.fields.settings.id, 4);
  // the field numbers and types of A Few Pools' contracts/swaplock/assembly/proto/swaplock.proto, written out: the
  // pretend node below encodes with this same ABI, so a wrong number would not show there
  const shape = (m) => Object.fromEntries(Object.entries(m.fields).map(([k, f]) => [k, [f.id, f.type, f.rule ?? '']]));
  assert.deepEqual(shape(t.fee_settings), { fee_to: [1, 'bytes', ''], fee_bps: [2, 'uint32', ''], caps: [3, 'fee_cap', 'repeated'], tokens: [4, 'bytes', 'repeated'] });
  assert.deepEqual(shape(t.fee_cap), { token: [1, 'bytes', ''], cap: [2, 'uint64', ''] });
  for (const [name, m] of Object.entries(FEE_HTLC_ABI.methods)) {
    assert.equal(m.entry_point, createHash('sha256').update(name).digest().readUInt32BE(0), name);
    assert.equal(m.entry_point, HTLC_ABI.methods[name].entry_point);
  }
  assert.equal(HTLC_ABI.koilib_types.nested.htlc.nested.lock.fields.fee, undefined, 'this repo\'s own ABI is unchanged');
  assert.deepEqual(Object.keys(FEE_TEMPLATES), ['afp-htlc/1']);
  assert.deepEqual([...MAINNET_TEMPLATES], ['afp-htlc/1']);
  assert.ok(!MAINNET_TEMPLATES.includes(TEMPLATE), 'AB-114: koinos-tools-htlc/3 takes no new lock on Koinos mainnet');
});

test('AB-186: a lock\'s fee is read (0 on every lock contract without one)', () => {
  assert.equal(normalizeKoinosLock({ id: '3', state: 2, amount: '100000', fee: '150' }).fee, 150n);
  assert.equal(normalizeKoinosLock({ id: '3', state: 1, amount: '100000' }).fee, 0n);
});

// ---------- a pretend node ----------
function metaFetch(sha, flags = [1, 1, 1]) {
  const hash = Uint8Array.from([0x12, 0x20, ...Buffer.from(sha, 'hex')]);
  const inner = [0x0a, hash.length, ...hash, ...[0x18, 0x20, 0x28].flatMap((t, i) => (flags[i] ? [t, 1] : []))];
  const value = b64(Uint8Array.from([0x0a, inner.length, ...inner]));
  return async (url, init) => {
    const { method } = JSON.parse(init.body);
    if (method === 'chain.invoke_system_call') return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: `unexpected ${method}` } }));
  };
}
function node({ chainId = 'test-chain-id', settings = SETTINGS, lock = {} } = {}) {
  return {
    getChainId: async () => chainId,
    getHeadInfo: async () => ({ head_block_time: String(Date.now()) }),
    readContract: async (op) => {
      if (op.entry_point === FEE_HTLC_ABI.methods.get_info.entry_point) return { result: b64(await ser.serialize({ template: 'afp-htlc/1', lock_count: '1', max_days: 7, settings }, 'htlc.info')) };
      if (op.entry_point === FEE_HTLC_ABI.methods.get_lock.entry_point) {
        return { result: b64(await ser.serialize({ id: '1', sender: ALICE, receiver: BOB, token: KOIN, amount: '100000', hashlock: `0x${'11'.repeat(32)}`, deadline: String(Date.now() + 86_400_000), state: 1, ...lock }, 'htlc.lock')) };
      }
      throw new Error('no such entry point');
    },
  };
}
async function withNode(sha, fn, flags) {
  const real = globalThis.fetch;
  globalThis.fetch = metaFetch(sha, flags);
  try { return await fn(); } finally { globalThis.fetch = real; }
}
const read = (o = {}, extra = {}) => withNode(o.sha ?? FEE_SHA, () => readKoinosHtlc({ nodeUrl: 'http://n', provider: node(o), address: HTLC, fees: FEES, lockRules: RULES, ...extra }));

const STRANGER_FEE = '1K7BPMXh4syFdHfD7MFfTx2iFKjT7r7Tht';

test('AB-186: the fee lock\'s settings must be exactly the published fee wallet and fee', async () => {
  const ok = await read();
  assert.deepEqual([ok.ok, ok.template, ok.fee, ok.feeTo, ok.feeBps], [true, 'afp-htlc/1', true, FEE_TO, 15]);
  assert.match((await read({}, { fees: undefined })).reason, /did not say which fee wallet/);
  assert.match((await read({}, { fees: { feeTo: 'nope', feeBps: 15 } })).reason, /did not say which fee wallet/);
  assert.match((await read({ settings: { fee_to: BOB, fee_bps: 15 } })).reason, /different wallet/);
  assert.match((await read({ settings: { fee_to: FEE_TO, fee_bps: 10 } })).reason, /different fee/);
  assert.match((await read({ settings: { fee_to: FEE_TO, fee_bps: 16 } }, { fees: { feeTo: FEE_TO, feeBps: 16 } })).reason, /above 0\.15%/);
  // the fee build is known only with the test-only key until A Few Pools publishes it
  assert.match((await read({}, { lockRules: {} })).reason, /not a swap lock contract published/);
  assert.match((await read({}, { lockRules: { ...RULES, testOnly: Object.freeze({}) } })).reason, /not a swap lock contract published/);
  // review H1: coins already locked are never trapped by the settings check: a claim needs only the 0.15% limit, a
  // refund nothing, whatever the page publishes (or if it publishes nothing)
  for (const fees of [undefined, { feeTo: BOB, feeBps: 5 }]) {
    const claim = await read({ settings: { fee_to: STRANGER_FEE, fee_bps: 10 } }, { requireListed: false, fees });
    assert.deepEqual([claim.ok, claim.fee, claim.feeTo, claim.feeBps], [true, true, STRANGER_FEE, 10], 'claim');
    assert.equal((await read({ settings: { fee_to: STRANGER_FEE, fee_bps: 16 } }, { requireListed: false, fees })).ok, false, 'a claim still refuses above 0.15%');
    const refund = await read({ settings: { fee_to: STRANGER_FEE, fee_bps: 16 } }, { requireListed: false, purpose: 'refund', fees });
    assert.deepEqual([refund.ok, refund.fee], [true, true], 'refund');
  }
  // Koinos Tools' own lock has no fee: no fee settings asked for
  const own = await read({ sha: TEMPLATE_SHA256 }, { fees: undefined });
  assert.deepEqual([own.ok, own.fee], [true, false]);
});

test('AB-281: a new lock needs exactly the published fee caps and tokens; coins already locked are never trapped by them', async () => {
  const OTHER = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
  const main = { chainId: MAINNET_CHAIN_ID_B64URL };
  const ok = await read(main);
  assert.deepEqual([ok.ok, ok.caps, ok.tokens], [true, CAPS, [KOIN]]);
  // the settings the audit planted, and a slip each way
  const wrong = [
    [{ ...SETTINGS, caps: [{ token: KOIN, cap: '1' }] }, /different fee limit/],
    [{ ...SETTINGS, caps: [] }, /different fee limit/],
    [{ ...SETTINGS, caps: [{ token: OTHER, cap: CAPS[0].cap }] }, /different fee limit/],
    [{ ...SETTINGS, caps: [...CAPS, { token: OTHER, cap: '5' }] }, /different fee limit/],
    [{ ...SETTINGS, tokens: [KOIN, OTHER] }, /other tokens/],
    [{ ...SETTINGS, tokens: [OTHER] }, /other tokens/],
    [{ ...SETTINGS, tokens: [] }, /other tokens/],
  ];
  for (const chain of [main, {}]) {
    for (const [settings, why] of wrong) {
      const r = await read({ ...chain, settings });
      assert.equal(r.ok, false, JSON.stringify(settings));
      assert.match(r.reason, why);
      for (const purpose of ['claim', 'refund']) assert.equal((await read({ ...chain, settings }, { requireListed: false, purpose })).ok, true, `${purpose} goes on`);
    }
  }
  await assert.rejects(read(main, { purpose: 'Lock' }), /unknown purpose/);
  // the lists may come in any order
  const two = { caps: [...CAPS, { token: OTHER, cap: '5' }], tokens: [KOIN, OTHER] };
  assert.equal((await read({ ...main, settings: { ...SETTINGS, caps: [...two.caps].reverse(), tokens: [...two.tokens].reverse() } }, { fees: { ...FEES, ...two } })).ok, true);
  // mainnet: a page that publishes no caps or no tokens is told so, never passed; a test chain has other token ids
  for (const missing of [{ caps: undefined }, { tokens: undefined }]) {
    assert.match((await read(main, { fees: { ...FEES, ...missing } })).reason, /did not say which fee limits and tokens/);
    assert.equal((await read({}, { fees: { ...FEES, ...missing } })).ok, true);
  }
});

test('AB-283: deployKoinosHtlc never uploads a lock contract that takes a fee (its settings would be missing for good)', async () => {
  const bytecode = Uint8Array.from([0, 97, 115, 109, 1]);
  const sha = createHash('sha256').update(bytecode).digest('hex');
  const run = (lockRules) => deployKoinosHtlc({
    provider: node(), nodeUrl: 'http://n', bytecode, lockRules,
    signer: { getAddress: () => assert.fail('nothing may go on to the upload'), signTransaction: async () => assert.fail('the wallet may not open') },
  });
  await assert.rejects(run({ testOnly: TEST_ONLY, templateCode: { [sha]: 'afp-htlc/1' } }), /needs its fee settings in the same transaction.*Nothing was sent\./);
  await assert.rejects(run({}), /not a lock contract build published by Koinos Tools\. Nothing was sent\./);
});

test('AB-114: on Koinos mainnet a new lock never goes into koinos-tools-htlc/3; claims and refunds still read it', async () => {
  const main = { chainId: MAINNET_CHAIN_ID_B64URL };
  const own = await read({ ...main, sha: TEMPLATE_SHA256 });
  assert.equal(own.ok, false);
  assert.match(own.reason, /koinos-tools-htlc\/3\) is not used for new swaps on Koinos mainnet/);
  // the fee lock, listed, is allowed there
  assert.equal((await read(main)).ok, true);
  // a claim or a refund (requireListed: false) of coins already locked in htlc/3 goes on
  assert.equal((await read({ ...main, sha: TEMPLATE_SHA256 }, { requireListed: false })).ok, true);
  // a test chain takes every published build
  assert.equal((await read({ sha: TEMPLATE_SHA256 })).ok, true);
});

test('AB-186: the fee wallet is never a side of a swap: no lock to it, no claim into it', async () => {
  const signer = (address) => ({ getAddress: () => address, signTransaction: async () => assert.fail('the wallet may not open') });
  const run = (o) => withNode(FEE_SHA, () => sendKoinosAction({ provider: node(), nodeUrl: 'http://n', htlc: HTLC, chain: TEST_CHAIN, fees: FEES, lockRules: RULES, ...o }));
  const args = { sender: ALICE, receiver: FEE_TO, token: KOIN, amount: 100000n, hashlock: '11'.repeat(32), deadline: Date.now() + 86_400_000 };
  await assert.rejects(run({ signer: signer(ALICE), action: 'lock', args }), /fee wallet can't be the receiver of a swap\. Nothing was sent\./);
  await assert.rejects(run({ signer: signer(BOB), action: 'claim_to', id: 1n, secret: '22'.repeat(32), to: FEE_TO }), /can't be claimed into the fee wallet\. Nothing was sent\./);
  // without the page's fee settings, a claim still keeps the contract's own fee wallet out (review H1)
  await assert.rejects(run({ signer: signer(BOB), action: 'claim_to', id: 1n, secret: '22'.repeat(32), to: FEE_TO, fees: undefined }), /can't be claimed into the fee wallet/);
  // a fee lock contract without the published settings is refused before anything is built
  await assert.rejects(run({ signer: signer(ALICE), action: 'lock', args: { ...args, receiver: BOB }, fees: undefined }), /did not say which fee wallet/);
});
