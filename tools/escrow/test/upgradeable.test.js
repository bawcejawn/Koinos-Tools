// A Few Pools audit, 2026-12-15 (AFP ids AB-164, AB-165): the escrow library also serves A Few Pools' upgradeable
// escrow (afp-escrow/1): an owner who may upgrade its code after a notice, a pause, and a fee taken inside the take.
//  - AB-164: a take names the fees (take_args fields 8 and 9), approves get_amount + fee_get, and the deal keeps its
//    fee fields (15-17).
//  - AB-165: its code can change, so it is trusted only at a listed address (on a test network: or by a listed
//    owner), only while that owner still owns it, and no deal is made or taken while an upgrade is announced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Serializer, utils } from 'koilib';
import {
  ESCROW_ABI, MAINNET_CHAIN_ID, UPGRADEABLE_ESCROWS, UPGRADEABLE_TEMPLATES, buildTakeOperations, escrowNotAllowed, maxTakeFee, normalizeDeal,
  readUpgradeableEscrow, sendEscrowAction, takeFeeLines, takeFeeProblem,
} from '../src/escrow.js';
import { UPGRADEABLE_ESCROW_ABI } from '../src/upgradeable-abi.js';
import { TEST_ONLY } from '../../cross-chain-swap/testing/test-overrides.js';
import { createHash } from 'node:crypto';

const ser = new Serializer(UPGRADEABLE_ESCROW_ABI.koilib_types, { bytesConversion: true });
const ESCROW = '13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb';
const OWNER = '17Ufp79MpoKSppwg6aieg119jQdTSnCgPY';
const STRANGER = '1K7BPMXh4syFdHfD7MFfTx2iFKjT7r7Tht';
const FEE_TO = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir';
const MAKER = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const TAKER = '18dpnf6eA7JvDH27is3UXC4vgwakjCbbAE';
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const GIVE = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const FIRST = 'https://api.koinos.io';
const SECOND = 'https://api.koinosblocks.com';
const b64 = (u8) => utils.encodeBase64url(u8);
const M = UPGRADEABLE_ESCROW_ABI.methods;
const DEAL = { id: '7', maker: MAKER, give_token: GIVE, give_amount: '100000000', get_token: KOIN, get_amount: '10000000000', deadline: String(Date.now() + 5 * 86_400_000), note: '', state: 1 };
const FEES = { fee_give: '150000', fee_get: '15000000', fee_to: FEE_TO }; // 0.15% of each side
const LIST = (o = {}, entry = {}) => ({ testOnly: TEST_ONLY, upgradeable: { mainnet: [{ address: ESCROW, owner: OWNER, ...entry }], test: [{ owner: OWNER }], ...o } });

test('the ABI: entry points are SHA-256 of the method names, fee and owner fields where A Few Pools put them', () => {
  for (const [name, m] of Object.entries(M)) assert.equal(m.entry_point, createHash('sha256').update(name).digest().readUInt32BE(0), name);
  const t = UPGRADEABLE_ESCROW_ABI.koilib_types.nested.escrow.nested;
  assert.deepEqual([t.take_args.fields.fee_give.id, t.take_args.fields.fee_get.id], [8, 9]);
  assert.deepEqual([t.deal.fields.fee_give.id, t.deal.fields.fee_get.id, t.deal.fields.fee_to.id], [15, 16, 17]);
  assert.deepEqual([t.info.fields.owner.id, t.info.fields.paused.id], [4, 5]);
  // the escrow's own ABI (uploaded with every Koinos Tools escrow) is not changed by it
  assert.equal(ESCROW_ABI.koilib_types.nested.escrow.nested.take_args.fields.fee_give, undefined);
  assert.ok(Object.isFrozen(UPGRADEABLE_ESCROWS) && Object.isFrozen(UPGRADEABLE_TEMPLATES));
  assert.deepEqual(UPGRADEABLE_ESCROWS, { mainnet: [], test: [] }, 'Koinos Tools lists no upgradeable escrow of its own');
});

test('AB-164: normalizeDeal keeps the fee fields; other escrows read 0 and empty', () => {
  const d = normalizeDeal({ ...DEAL, state: 2, fee_give: '150000', fee_get: '15000000', fee_to: FEE_TO });
  assert.deepEqual([d.feeGive, d.feeGet, d.feeTo], [150000n, 15000000n, FEE_TO]);
  const plain = normalizeDeal(DEAL);
  assert.deepEqual([plain.feeGive, plain.feeGet, plain.feeTo], [0n, 0n, '']);
});

test('AB-164: a take on an escrow with fees names the fees (fields 8, 9) and approves get_amount + fee_get', async () => {
  const deal = normalizeDeal(DEAL);
  const ops = await buildTakeOperations(ESCROW, deal, TAKER, { approve: true }, { feeGive: 150000n, feeGet: 15000000n });
  assert.equal(ops.length, 2);
  const approve = await new Serializer({ nested: { a: { nested: { args: { fields: { owner: { type: 'bytes', id: 1, options: { '(btype)': 'ADDRESS' } }, spender: { type: 'bytes', id: 2, options: { '(btype)': 'ADDRESS' } }, value: { type: 'uint64', id: 3, options: { jstype: 'JS_STRING' } } } } } } } }, { bytesConversion: true }).deserialize(ops[0].call_contract.args, 'a.args');
  assert.deepEqual([approve.owner, approve.spender, approve.value], [TAKER, ESCROW, '10015000000']);
  const take = await ser.deserialize(ops[1].call_contract.args, 'escrow.take_args');
  assert.deepEqual([take.fee_give, take.fee_get, take.maker, take.get_amount], ['150000', '15000000', MAKER, '10000000000']);
  assert.equal(ops[1].call_contract.entry_point, M.take.entry_point);
  // without fees (every Koinos Tools escrow): exactly what it built before, the approval for get_amount only
  const plain = await buildTakeOperations(ESCROW, deal, TAKER, { approve: true });
  const before = await buildTakeOperations(ESCROW, deal, TAKER, null);
  assert.deepEqual([(await ser.deserialize(plain[1].call_contract.args, 'escrow.take_args')).fee_get, plain[1].call_contract.args], ['0', before[0].call_contract.args]);
  await assert.rejects(buildTakeOperations(ESCROW, deal, TAKER, null, { feeGive: -1n, feeGet: 0n }), /not clear/);
  await assert.rejects(buildTakeOperations(ESCROW, deal, TAKER, null, { feeGive: '1', feeGet: 0n }), /not clear/);
});

test('AB-164: fees above 0.15% of a side, or with no clear fee wallet, are refused; the review lines say what goes where', () => {
  const deal = normalizeDeal(DEAL);
  assert.equal(maxTakeFee(10000000000n), 15000000n);
  assert.equal(takeFeeProblem(deal, { feeGive: 150000n, feeGet: 15000000n, feeTo: FEE_TO }), '');
  assert.equal(takeFeeProblem(deal, { feeGive: 0n, feeGet: 0n, feeTo: '' }), '');
  assert.match(takeFeeProblem(deal, { feeGive: 150001n, feeGet: 0n, feeTo: FEE_TO }), /above 0\.15%/);
  assert.match(takeFeeProblem(deal, { feeGive: 0n, feeGet: 15000001n, feeTo: FEE_TO }), /above 0\.15%/);
  assert.match(takeFeeProblem(deal, { feeGive: 1n, feeGet: 0n, feeTo: '' }), /fee wallet/);
  assert.match(takeFeeProblem(deal, { feeGive: 1n, feeGet: 0n, feeTo: MAKER }), /fee wallet/);
  assert.match(takeFeeProblem(deal, null), /did not say/);
  const metas = { [KOIN]: { symbol: 'KOIN', decimals: 8 }, [GIVE]: { symbol: 'GIVE', decimals: 8 } };
  const lines = takeFeeLines(deal, { feeGive: 150000n, feeGet: 15000000n, feeTo: FEE_TO }, metas).join(' ');
  assert.match(lines, /You pay a fee of 0\.15 KOIN on top/);
  assert.match(lines, /comes out of what you get.*you get 0\.9985 GIVE/);
  assert.deepEqual(takeFeeLines(deal, { feeGive: 0n, feeGet: 0n, feeTo: '' }), ['No fee on this take.']);
});

// ---------- a pretend node ----------
function provider({ owner = OWNER, infoOwner = owner, announced = '0', until = '0', paused = false, fees = FEES, template = 'afp-escrow/1', seen = {} } = {}) {
  return {
    getChainId: async () => MAINNET_CHAIN_ID,
    getHeadInfo: async () => ({ head_block_time: String(Date.now()) }),
    readContract: async (op) => {
      const e = op.entry_point;
      const enc = async (v, type) => ({ result: b64(await ser.serialize(v, type)) });
      if (e === M.get_info.entry_point) return enc({ template, deal_count: '7', max_days: 366, owner: infoOwner, paused }, 'escrow.info');
      if (e === M.get_owner.entry_point) return enc({ value: owner }, 'escrow.address');
      if (e === M.get_upgrade.entry_point) return enc({ announced_at: announced, allowed_until: until }, 'escrow.upgrade_event');
      if (e === M.get_take_fees.entry_point) { seen.fees = (seen.fees ?? 0) + 1; return enc(fees, 'escrow.take_fees'); }
      if (e === M.get_deal.entry_point) return enc(DEAL, 'escrow.deal');
      // token reads (symbol, name, decimals; allowance probe answers "has approve")
      if (op.contract_id === KOIN || op.contract_id === GIVE) {
        const sym = op.contract_id === KOIN ? 'KOIN' : 'GIVE';
        if (e === 0xb76a7ca1) return { result: b64(Uint8Array.from([0x0a, sym.length, ...Buffer.from(sym)])) };
        if (e === 0x82a3537f) return { result: b64(Uint8Array.from([0x0a, 5, ...Buffer.from('Token')])) };
        if (e === 0xee80fd2f) return { result: b64(Uint8Array.from([0x08, 8])) };
        return { result: '' };
      }
      throw new Error('no such entry point');
    },
    getAccountRc: async () => { seen.estimate = true; throw new Error('STOP AT ESTIMATE'); },
    call: async (m) => { if (m === 'chain.get_account_rc') { seen.estimate = true; throw new Error('STOP AT ESTIMATE'); } return {}; },
  };
}

test('AB-165: only a listed address (mainnet), or a listed owner (test networks), with that owner still in charge', async () => {
  const read = (o, network = 'mainnet', address = ESCROW, rules = LIST()) => readUpgradeableEscrow({ provider: provider(o), address, network, rules });
  const ok = await read();
  assert.deepEqual([ok.ok, ok.template, ok.fees, ok.owner, ok.upgradeAnnounced, ok.paused], [true, 'afp-escrow/1', true, OWNER, false, false]);
  // no list (what a page gets): not ours; a page's own list without the test-only key changes nothing
  assert.match((await read({}, 'mainnet', ESCROW, {})).reason, /not an escrow build published/);
  assert.match((await read({}, 'mainnet', ESCROW, { upgradeable: LIST().upgradeable })).reason, /not an escrow build published/);
  assert.match((await read({}, 'mainnet', ESCROW, { upgradeable: LIST().upgradeable, testOnly: Object.freeze({}) })).reason, /not an escrow build published/);
  // mainnet: another address is never trusted by its owner alone
  assert.match((await read({}, 'mainnet', GIVE)).reason, /not an escrow build published/);
  // a test network: any escrow of a listed owner
  assert.equal((await read({}, 'test', GIVE)).ok, true);
  // an unknown owner (the ownership was handed over, or a copy): refused
  assert.match((await read({ owner: STRANGER })).reason, /owner is not one this site knows/);
  assert.match((await read({ owner: STRANGER }, 'test', GIVE)).reason, /owner is not one this site knows/);
  assert.match((await read({ infoOwner: STRANGER })).reason, /owner is not one this site knows/, 'two answers about the owner disagree');
  assert.match((await read({ owner: '' })).reason, /owner is not one this site knows/);
  // another template name: not ours
  assert.match((await read({ template: 'koinos-tools-escrow/2' })).reason, /not an escrow build published/);
  // an announced upgrade and a pause are reported
  assert.equal((await read({ announced: '1800000000000' })).upgradeAnnounced, true);
  // the contract's own rule (review L1): an announcement whose window has run out no longer counts; one still open does
  assert.equal((await read({ announced: String(Date.now() - 9 * 86_400_000), until: String(Date.now() - 86_400_000) })).upgradeAnnounced, false);
  assert.equal((await read({ announced: String(Date.now() - 86_400_000), until: String(Date.now() + 86_400_000) })).upgradeAnnounced, true);
  // review M2: at an address listed by name, an unknown owner leaves only the makers' cancels; by owner alone, nothing
  const handed = await read({ owner: STRANGER, infoOwner: STRANGER });
  assert.deepEqual([handed.ok, handed.cancelOnly], [true, true]);
  assert.equal((await read({ owner: STRANGER }, 'test', GIVE)).cancelOnly, undefined);
  assert.equal((await read({ paused: true })).paused, true);
  // the mainnet pin lets a listed upgradeable escrow through, and nothing else new
  assert.equal(escrowNotAllowed('mainnet', ESCROW, LIST()), '');
  assert.match(escrowNotAllowed('mainnet', ESCROW), /only the shared escrow/);
  assert.match(escrowNotAllowed('mainnet', GIVE, LIST()), /only the shared escrow/);
});

// readContractState goes to the node over fetch: code with an unknown fingerprint, all three "authorizes" switches on
function fakeFetch({ flags = [1, 1, 1] } = {}) {
  const hash = Uint8Array.from([0x12, 0x20, ...Buffer.alloc(32, 0xab)]);
  const inner = [0x0a, hash.length, ...hash, ...[0x18, 0x20, 0x28].flatMap((t, i) => (flags[i] ? [t, 1] : []))];
  const meta = b64(Uint8Array.from([0x0a, inner.length, ...inner]));
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    let result = method === 'chain.invoke_system_call' ? { value: meta } : method === 'chain.get_chain_id' ? { chain_id: MAINNET_CHAIN_ID } : null;
    if (method === 'chain.read_contract') result = await provider().readContract({ contract_id: params.contract_id, entry_point: Number(params.entry_point) }).catch(() => null);
    if (!result) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: `unexpected ${method}` } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}

async function take({ first = {}, second = {}, expect = { feeGive: 150000n, feeGet: 15000000n }, action = 'take', rules = LIST(), fetchOpts } = {}) {
  const seen1 = {};
  const seen2 = {};
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch(fetchOpts);
  let wallet = false;
  const signer = { getAddress: () => (action === 'take' ? TAKER : MAKER), signTransaction: async () => { wallet = true; throw new Error('WALLET OPENED'); } };
  let error;
  const shown = { [KOIN]: { decimals: 8, symbol: 'KOIN' }, [GIVE]: { decimals: 8, symbol: 'GIVE' } };
  try {
    await sendEscrowAction({
      provider: provider({ ...first, seen: seen1 }), nodeUrl: FIRST, signer, escrow: ESCROW, network: 'mainnet', action, id: 7n,
      expect: expect && { ...normalizeDeal(DEAL), ...expect }, verified: [KOIN, GIVE], secondProvider: provider({ ...second, seen: seen2 }), secondNodeUrl: SECOND, shown, ...rules,
    });
  } catch (e) { error = e; } finally { globalThis.fetch = realFetch; }
  return { error, wallet, seen1, seen2 };
}

test('AB-164 legitimate use: a take with the reviewed fees, quoted the same by both nodes, reaches the Mana estimate', async () => {
  const r = await take();
  assert.equal(r.seen1.estimate, true, `did not reach the estimate: ${r.error?.message}`);
  assert.equal(r.seen2.fees, 1, 'the second node quoted the fees');
  // a cancel by the maker goes through even with an upgrade announced and the escrow paused
  const c = await take({ action: 'cancel', expect: null, first: { announced: '1800000000000', paused: true } });
  assert.equal(c.seen1.estimate, true, c.error?.message);
});

test('AB-164: a take is refused before the wallet when the fees were not shown, changed, are too high, or the nodes disagree', async () => {
  const cases = [
    [{ expect: { feeGive: undefined, feeGet: undefined } }, /did not show this take's fees/],
    [{ expect: { feeGive: 150000n, feeGet: 1n } }, /fees changed since you reviewed/],
    [{ first: { fees: { ...FEES, fee_get: '15000001' } }, expect: { feeGive: 150000n, feeGet: 15000001n } }, /above 0\.15%/],
    [{ second: { fees: { ...FEES, fee_to: STRANGER } } }, /Two nodes disagree about this take's fees/],
    [{ second: { fees: { ...FEES, fee_give: '0' } } }, /Two nodes disagree about this take's fees/],
  ];
  for (const [o, why] of cases) {
    const r = await take(o);
    assert.equal(r.seen1.estimate, undefined, `reached the estimate: ${why}`);
    assert.equal(r.wallet, false);
    assert.match(r.error.message, why);
    assert.match(r.error.message, /Nothing was sent\.$/);
  }
});

test('AB-165: no take while an upgrade is announced or the escrow is paused; an unknown owner leaves only cancels', async () => {
  for (const [o, why] of [
    [{ first: { announced: '1800000000000' } }, /An upgrade of this escrow is announced/],
    [{ first: { paused: true } }, /paused by its owner/],
    [{ first: { owner: STRANGER, infoOwner: STRANGER } }, /owner is not one this site knows.*Makers can still cancel/],
    // review M3: the second node must agree about the owner, the upgrade and the pause
    [{ second: { announced: '1800000000000' } }, /Two nodes disagree about who owns this escrow or whether it is being upgraded/],
    [{ second: { paused: true } }, /Two nodes disagree about who owns/],
    [{ second: { owner: STRANGER, infoOwner: STRANGER } }, /Two nodes disagree about who owns/],
    // review L2: a fee wallet published with the escrow: a quote to any other is refused
    [{ rules: LIST({}, { feeTo: STRANGER }) }, /different wallet than the one published/],
    [{ fetchOpts: { flags: [1, 0, 1] } }, /not deployed the safe way/],
    [{ rules: {} }, /only the shared escrow/],
  ]) {
    const r = await take(o);
    assert.equal(r.seen1.estimate, undefined, String(why));
    assert.match(r.error?.message ?? '', why);
  }
  // the published fee wallet itself passes
  assert.equal((await take({ rules: LIST({}, { feeTo: FEE_TO }) })).seen1.estimate, true);
  // review M2: the maker still cancels when the owner changed, or when the escrow's answers can't be read
  const c = await take({ action: 'cancel', expect: null, first: { owner: STRANGER, infoOwner: STRANGER } });
  assert.equal(c.seen1.estimate, true, c.error?.message);
  const c2 = await take({ action: 'cancel', expect: null, first: { template: 'something-else' } });
  assert.equal(c2.seen1.estimate, true, c2.error?.message);
});
