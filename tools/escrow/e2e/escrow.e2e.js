// The escrow on a real local chain in Docker: deployed and used through the same code the web page uses
// (deploy, make, take, cancel), every refusal the contract promises, and proof that the deploy key can't
// touch the escrow's tokens or code. Never touches mainnet. Not part of "npm test". Run it with:
//   npm run test:escrow   (needs Docker; builds the contract first)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { ESCROW_ABI } from '../src/abi.js';
import { buildTestContract } from './build-test-contracts.js';
import { REENTER_WALLET_ABI } from './contracts/reenter-wallet/abi.js';
import { FEE_TOKEN_ABI } from './contracts/fee-token/abi.js';
import { RELAY_ABI } from './contracts/relay/abi.js';
import { GRAB_TOKEN_ABI } from './contracts/grab-token/abi.js';
import { PLANTER_ABI } from './contracts/planter/abi.js';
import { IGNORE_FAIL_ABI } from './contracts/ignore-fail/abi.js';
import {
  TEMPLATE_SHA256, TOKEN_APPROVE_ABI, buildDeployOperations, deployEscrow, describeDeal, listAccountDeals, listDeals, listMyDeals, readDeal, readEscrow,
  STATE, readTokenMeta, sendEscrowAction,
} from '../src/escrow.js';
import { U64_MAX, makeRng, stressSeed } from '../../local-chain/src/fuzz.js';
import { launchToken } from '../../token-launch/src/launch.js';

const PROJECT = 'koinos-tools-escrow-test';
const RPC_PORT = 8480;
const WASM = new URL('../contract/build/escrow.wasm', import.meta.url);
const LAUNCH_WASM = new URL('../../token-launch/contract/build/launch-token.wasm', import.meta.url);
const E8 = 10n ** 8n;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('escrow on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:escrow-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the page offers', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'escrow-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const KOIN = info.koin.address;
  const TKN = info.testToken.address;

  const deployer = await chain.newAccount({ koin: '500', token: '0' });
  const ESC = deployer.getAddress();
  const alice = await chain.newAccount({ koin: '1000', token: '1000' });
  const bob = await chain.newAccount({ koin: '1000', token: '1000' });
  const carol = await chain.newAccount({ koin: '1000', token: '1000' });
  const A = alice.getAddress();
  const B = bob.getAddress();
  const C = carol.getAddress();
  for (const s of [deployer, alice, bob, carol]) s.provider = provider;

  const balance = async (token, who) => BigInt((await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: who })).result?.value ?? '0');
  const esc = (signer) => new Contract({ id: ESC, abi: ESCROW_ABI, provider, signer });
  const op = async (fn, args) => (await esc().functions[fn](args, { onlyOperation: true })).operation;
  // a take names the deal's terms as the chain has them (AB-114); the tests that probe other refusals send them
  const terms = async (id) => {
    const d = await readDeal({ provider, address: ESC, id: BigInt(id) });
    return { maker: d.maker, give_token: d.giveToken, give_amount: String(d.giveAmount), get_token: d.getToken, get_amount: String(d.getAmount) };
  };
  // Sends raw operations (for the refusals the page itself would never build). Resolves with the revert text.
  const raw = async (signer, ops) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '300000000' } });
    for (const o of ops) await tx.pushOperation(o);
    try {
      const r = await tx.send();
      if (r?.reverted) return `reverted: ${(r.logs ?? []).join('; ')}`;
      await tx.wait('byBlock', 60_000);
      return 'ok';
    } catch (e) {
      return String(e.message);
    }
  };
  const now = async () => Number((await provider.getHeadInfo()).head_block_time);
  const action = (signer, args) => sendEscrowAction({ provider, nodeUrl, signer, escrow: ESC, network: 'test', ...args });

  await t.test('deploy: refused for mainnet, for changed code, then done from a new account', async () => {
    await assert.rejects(deployEscrow({ provider, nodeUrl, signer: deployer, bytecode, network: 'mainnet' }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deployEscrow({ provider, nodeUrl, signer: deployer, bytecode: changed, network: 'test' }), /not a build published/);
    const steps = [];
    const d = await deployEscrow({ provider, nodeUrl, signer: deployer, bytecode, network: 'test', onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(d.escrow, ESC);
    t.diagnostic(`deploy used ${d.rcUsed} rc`);
    const e = await readEscrow({ nodeUrl, provider, address: ESC });
    assert.equal(e.ok, true, e.reason);
    assert.equal(e.info.template, 'koinos-tools-escrow/2');
    assert.equal(e.info.dealCount, 0n);
    await assert.rejects(deployEscrow({ provider, nodeUrl, signer: deployer, bytecode, network: 'test' }), /already has a contract/);
  });

  await t.test('an escrow uploaded the unsafe way (key keeps its powers) is refused by the page code', async () => {
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const [upload] = buildDeployOperations(other.getAddress(), bytecode);
    upload.upload_contract.authorizes_call_contract = false;
    assert.equal(await raw(other, [upload]), 'ok');
    const e = await readEscrow({ nodeUrl, provider, address: other.getAddress() });
    assert.equal(e.ok, false);
    assert.match(e.reason, /not deployed the safe way/);
  });

  await t.test('token info: KCS-4 approve is found on the test token, not on test KOIN', async () => {
    assert.equal((await readTokenMeta(nodeUrl, provider, TKN)).approve, true);
    const koin = await readTokenMeta(nodeUrl, provider, KOIN);
    assert.equal(koin.decimals, 8);
    t.diagnostic(`test KOIN approve: ${koin.approve}`);
  });

  let deal1;
  await t.test('make a deal (approve + create): the maker\'s tokens move into the escrow', async () => {
    const before = await balance(TKN, A);
    const r = await action(alice, { action: 'create', form: { giveToken: TKN, giveAmount: '100', getToken: KOIN, getAmount: '25.5', days: '2', taker: B, note: 'OTC #1' } });
    deal1 = r.deal;
    assert.equal(deal1.id, 1n);
    assert.equal(deal1.maker, A);
    assert.equal(deal1.taker, B);
    assert.equal(deal1.giveAmount, 100n * E8);
    assert.equal(deal1.getAmount, 2550000000n);
    assert.equal(deal1.state, 'open');
    assert.equal(deal1.note, 'OTC #1');
    assert.equal(await balance(TKN, A), before - 100n * E8);
    assert.equal(await balance(TKN, ESC), 100n * E8);
    t.diagnostic(`create used ${r.rcUsed} rc`);
  });

  await t.test('only the named taker can take it, and the maker can\'t take their own deal', async () => {
    await assert.rejects(action(carol, { action: 'take', id: 1n }), /for another wallet/);
    assert.match(await raw(carol, [await op('take', { id: '1', taker: C })]), /only for one wallet/);
    assert.match(await raw(alice, [await op('take', { id: '1', taker: A })]), /can't take their own deal/);
    // someone else's name without their signature
    assert.match(await raw(carol, [await op('take', { id: '1', taker: B, ...(await terms(1)) })]), /not signed by the taker|authorized/);
  });

  await t.test('nobody but the maker can cancel before the deadline', async () => {
    await assert.rejects(action(bob, { action: 'cancel', id: 1n }), /Only the maker/);
    assert.match(await raw(bob, [await op('cancel', { id: '1' })]), /only the maker can cancel/);
  });

  await t.test('take: both sides get their tokens in one step', async () => {
    const aKoin = await balance(KOIN, A);
    const bKoin = await balance(KOIN, B);
    const bTkn = await balance(TKN, B);
    const r = await action(bob, { action: 'take', id: 1n });
    assert.equal(r.deal.state, 'done');
    assert.equal(r.deal.takenBy, B);
    assert.equal(await balance(KOIN, A), aKoin + 2550000000n);
    assert.ok(await balance(KOIN, B) <= bKoin - 2550000000n); // KOIN also pays nothing extra here: Mana is not KOIN
    assert.equal(await balance(TKN, B), bTkn + 100n * E8);
    assert.equal(await balance(TKN, ESC), 0n);
    t.diagnostic(`take used ${r.rcUsed} rc`);
  });

  await t.test('a done deal can\'t be taken or cancelled again', async () => {
    assert.match(await raw(bob, [await op('take', { id: '1', taker: B })]), /already closed/);
    assert.match(await raw(alice, [await op('cancel', { id: '1' })]), /already closed/);
  });

  await t.test('an open deal for anyone (KOIN for TKN): the maker cancels and gets it all back', async () => {
    const before = await balance(KOIN, A);
    const held = await balance(KOIN, ESC); // the deploy account's own KOIN, for Mana
    const r = await action(alice, { action: 'create', form: { giveToken: KOIN, giveAmount: '10', getToken: TKN, getAmount: '40', days: '1', taker: '' } });
    assert.equal(r.deal.id, 2n);
    assert.equal(r.deal.taker, '');
    assert.equal(await balance(KOIN, ESC), held + 10n * E8);
    const words = describeDeal(r.deal, {}, await now(), C);
    assert.equal(words.canTake, true);
    const c = await action(alice, { action: 'cancel', id: 2n });
    assert.equal(c.deal.state, 'cancelled');
    assert.equal((await readDeal({ provider, address: ESC, id: 2n })).cancelledTo, A, 'AB-154: a plain cancel records the maker');
    assert.equal(await balance(KOIN, ESC), held);
    assert.equal(await balance(KOIN, A), before);
  });

  await t.test('an open deal for anyone can be taken by anyone, and indexes the taker', async () => {
    await action(alice, { action: 'create', form: { giveToken: KOIN, giveAmount: '3', getToken: TKN, getAmount: '7', days: '1', taker: '' } });
    const r = await action(carol, { action: 'take', id: 3n });
    assert.equal(r.deal.takenBy, C);
    const mine = await listAccountDeals({ provider, address: ESC, account: C });
    assert.deepEqual(mine.map((d) => d.id), [3n]);
  });

  await t.test('after the deadline: it can no longer be taken, and anyone can send the tokens back to the maker', async () => {
    const t0 = await now();
    const args = { maker: A, taker: '', give_token: TKN, give_amount: String(5n * E8), get_token: KOIN, get_amount: String(E8), deadline: String(t0 + 15_000), note: '' };
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: A, spender: ESC, value: args.give_amount }, { onlyOperation: true })).operation;
    assert.equal(await raw(alice, [ap, await op('create', args)]), 'ok');
    const id = 4n;
    while (await now() < t0 + 16_000) await new Promise((r) => setTimeout(r, 1000));
    assert.match(await raw(bob, [await op('take', { id: String(id), taker: B })]), /deadline has passed/);
    await assert.rejects(action(bob, { action: 'take', id }), /can't be taken/);
    const before = await balance(TKN, A);
    const r = await action(carol, { action: 'cancel', id });
    assert.equal(r.deal.state, 'cancelled');
    assert.equal(r.deal.cancelledTo, A, 'AB-154: anyone\'s cancel after the deadline records the maker');
    assert.equal(await balance(TKN, A), before + 5n * E8);
  });

  await t.test('the contract refuses bad deals', async () => {
    const t0 = await now();
    const base = { maker: A, taker: '', give_token: KOIN, give_amount: '100', get_token: TKN, get_amount: '100', deadline: String(t0 + 3_600_000), note: '' };
    const cases = [
      [{ give_amount: '0' }, /more than 0/],
      [{ get_token: KOIN }, /must be different/],
      [{ deadline: String(t0 - 1) }, /in the future/],
      [{ deadline: String(t0 + 367 * 24 * 3_600_000) }, /366 days/],
      [{ taker: A }, /someone else/],
      [{ taker: ESC }, /escrow itself/],
      [{ give_token: ESC }, /not a token/],
      [{ note: 'x'.repeat(101) }, /100 plain/],
    ];
    for (const [change, re] of cases) assert.match(await raw(alice, [await op('create', { ...base, ...change })]), re, JSON.stringify(change));
    // maker's name without the maker's signature
    assert.match(await raw(bob, [await op('create', base)]), /not signed by the maker|authorized/);
    // a "token" that is a plain wallet
    assert.match(await raw(alice, [await op('create', { ...base, give_token: C })]), /reverted|failed|token/);
  });

  await t.test('the deploy key can\'t move the escrow\'s tokens or replace its code', async () => {
    const held = await balance(KOIN, ESC);
    await action(alice, { action: 'create', form: { giveToken: KOIN, giveAmount: '2', getToken: TKN, getAmount: '2', days: '1' } });
    assert.equal(await balance(KOIN, ESC), held + 2n * E8);
    const { operation: steal } = await new Contract({ id: KOIN, abi: utils.tokenAbi }).functions.transfer({ from: ESC, to: deployer.getAddress(), value: String(E8) }, { onlyOperation: true });
    assert.notEqual(await raw(deployer, [steal]), 'ok');
    const [upload] = buildDeployOperations(ESC, bytecode);
    assert.notEqual(await raw(deployer, [upload]), 'ok');
    assert.equal(await balance(KOIN, ESC), held + 2n * E8);
    const e = await readEscrow({ nodeUrl, provider, address: ESC });
    assert.equal(e.codeSha256, TEMPLATE_SHA256);
  });

  await t.test('lists: all deals newest first, paged, and per account', async () => {
    const all = await listDeals({ provider, address: ESC });
    assert.deepEqual(all.map((d) => d.id), [5n, 4n, 3n, 2n, 1n]);
    const page = await listDeals({ provider, address: ESC, start: 3n, limit: 2 });
    assert.deepEqual(page.map((d) => d.id), [3n, 2n]);
    const oldest = await listDeals({ provider, address: ESC, descending: false, limit: 2 });
    assert.deepEqual(oldest.map((d) => d.id), [1n, 2n]);
    assert.deepEqual((await listAccountDeals({ provider, address: ESC, account: A })).map((d) => d.id), [5n, 4n, 3n, 2n, 1n]);
    assert.deepEqual((await listAccountDeals({ provider, address: ESC, account: B })).map((d) => d.id), [1n]);
    assert.deepEqual((await listAccountDeals({ provider, address: ESC, account: A, start: 3n, limit: 2 })).map((d) => d.id), [3n, 2n]);
    assert.deepEqual((await listAccountDeals({ provider, address: ESC, account: A, start: 2n, descending: false, limit: 2 })).map((d) => d.id), [2n, 3n]);
    assert.equal((await readDeal({ provider, address: ESC, id: 5n })).state, 'open');
    await assert.rejects(readDeal({ provider, address: ESC, id: 99n }), /no deal/);
    // paging edges (independent review finding 7)
    assert.deepEqual((await listDeals({ provider, address: ESC, start: 99n, limit: 2 })).map((d) => d.id), [5n, 4n]);
    assert.deepEqual((await listAccountDeals({ provider, address: ESC, account: A, start: 2n ** 64n - 1n, limit: 1 })).map((d) => d.id), [5n]);
  });

  // Attack contracts (TEST ONLY, e2e/contracts/): built with the escrow's pinned compiler, deployed here only.
  const deployTest = async (name, abi, flags = {}) => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const upload = { upload_contract: { contract_id: key.getAddress(), bytecode: utils.encodeBase64url(buildTestContract(name)), abi: JSON.stringify(abi), ...flags } };
    assert.equal(await raw(key, [upload]), 'ok');
    return key.getAddress();
  };
  const escrowHolds = async (token) => balance(token, ESC);

  await t.test('attack: a smart wallet whose authorize() calls back into take or cancel gets paid once only', async () => {
    const T = await deployTest('reenter-wallet', REENTER_WALLET_ABI, { authorizes_call_contract: true });
    await chain.fund(T, { koin: '10', token: '0' });
    const wallet = new Contract({ id: T, abi: REENTER_WALLET_ABI, provider });
    const arm = async (fn, args) => {
      const inner = (await esc().functions[fn](args, { onlyOperation: true })).operation.call_contract;
      return (await wallet.functions.arm({ target: ESC, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
    };
    const lastCode = async () => Number((await wallet.functions.get_last_code({})).result?.value ?? 0);
    // an honest deal in the same token stays in the escrow the whole time
    const honest = await action(alice, { action: 'create', form: { giveToken: TKN, giveAmount: '50', getToken: KOIN, getAmount: '1', days: '1' } });
    const t0 = await now();
    // the attacker's own deal X: gives 20 TKN for 1 base unit of KOIN, anyone can take it
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: C, spender: ESC, value: String(20n * E8) }, { onlyOperation: true })).operation;
    const xArgs = { maker: C, taker: '', give_token: TKN, give_amount: String(20n * E8), get_token: KOIN, get_amount: '1', deadline: String(t0 + 3_600_000), note: '' };
    assert.equal(await raw(carol, [ap, await op('create', xArgs)]), 'ok');
    const X = (await listDeals({ provider, address: ESC, limit: 1 }))[0].id;
    const held = await escrowHolds(TKN);
    const takeArgs = { id: String(X), taker: T, ...(await terms(X)) };
    // The call back hits the lock ("busy"). Koinos then reverts the whole transaction, so nothing moves;
    // if a chain version let the outer call go on instead, it must still pay only once.
    const result = await raw(carol, [await arm('take', takeArgs), await op('take', takeArgs)]);
    if (result === 'ok') {
      assert.notEqual(await lastCode(), 0, 'the call back into take was refused');
      assert.notEqual(await lastCode(), 99, 'the wallet really tried to call back');
      assert.equal(await balance(TKN, T), 20n * E8, 'paid once');
      assert.equal(await escrowHolds(TKN), held - 20n * E8, 'the honest deal is still fully backed');
    } else {
      assert.match(result, /busy/);
      assert.equal(await balance(TKN, T), 0n);
      assert.equal(await escrowHolds(TKN), held, 'nothing left the escrow');
      assert.equal((await readDeal({ provider, address: ESC, id: X })).state, 'open');
    }
    t.diagnostic(`reentering take: ${result === 'ok' ? 'inner call refused, outer went on' : 'whole transaction reverted'}`);
    assert.equal((await readDeal({ provider, address: ESC, id: honest.deal.id })).state, 'open');

    // the same wallet as a MAKER, calling back into cancel while the maker check runs
    const zArgs = { maker: T, taker: '', give_token: KOIN, give_amount: String(3n * E8), get_token: TKN, get_amount: '1', deadline: String(t0 + 3_600_000), note: '' };
    assert.equal(await raw(carol, [await op('create', zArgs)]), 'ok');
    const Z = (await listDeals({ provider, address: ESC, limit: 1 }))[0].id;
    const koinHeld = await escrowHolds(KOIN);
    const tKoin = await balance(KOIN, T);
    const cancelled = await raw(carol, [await arm('cancel', { id: String(Z) }), await op('cancel', { id: String(Z) })]);
    if (cancelled === 'ok') {
      assert.notEqual(await lastCode(), 0);
      assert.equal(await balance(KOIN, T), tKoin + 3n * E8, 'refunded once');
      assert.equal(await escrowHolds(KOIN), koinHeld - 3n * E8);
    } else {
      assert.match(cancelled, /busy/);
      assert.equal(await balance(KOIN, T), tKoin);
      assert.equal(await escrowHolds(KOIN), koinHeld);
    }
  });

  await t.test('attack: a token that keeps a fee on transfers is refused, both as what is given and as the price', async () => {
    const FEE = await deployTest('fee-token', FEE_TOKEN_ABI);
    const fee = new Contract({ id: FEE, abi: FEE_TOKEN_ABI, provider });
    for (const who of [A, B]) assert.equal(await raw(alice, [(await fee.functions.mint({ to: who, value: String(100n * E8) }, { onlyOperation: true })).operation]), 'ok');
    const t0 = await now();
    const base = { maker: A, taker: '', give_token: FEE, give_amount: String(10n * E8), get_token: KOIN, get_amount: '100', deadline: String(t0 + 3_600_000), note: '' };
    assert.match(await raw(alice, [await op('create', base)]), /did not deliver the full amount/);
    // as the price: the maker would get less than asked
    assert.equal(await raw(alice, [await op('create', { ...base, give_token: KOIN, give_amount: '100', get_token: FEE, get_amount: String(10n * E8) })]), 'ok');
    const id = (await listDeals({ provider, address: ESC, limit: 1 }))[0].id;
    assert.match(await raw(bob, [await op('take', { id: String(id), taker: B, ...(await terms(id)) })]), /would not receive the full amount/);
    assert.equal((await readDeal({ provider, address: ESC, id })).state, 'open');
    assert.equal(await raw(alice, [await op('cancel', { id: String(id) })]), 'ok');
  });

  await t.test('attack: a contract the person called for something else can\'t make, take or cancel deals for them', async () => {
    const R = await deployTest('relay', RELAY_ABI);
    const relayed = async (fn, args) => {
      const inner = (await esc().functions[fn](args, { onlyOperation: true })).operation.call_contract;
      return (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: ESC, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
    };
    const t0 = await now();
    // test KOIN needs no allowance, so before the fix a contract could pull it from whoever signed
    const args = { maker: A, taker: '', give_token: KOIN, give_amount: String(2n * E8), get_token: TKN, get_amount: '1', deadline: String(t0 + 3_600_000), note: '' };
    const before = await balance(KOIN, A);
    // the relay works for calls that need nobody's signature (a positive control)
    assert.equal(await raw(alice, [await relayed('get_info', {})]), 'ok');
    assert.match(await raw(alice, [await relayed('create', args)]), /must call this directly/);
    assert.ok(await balance(KOIN, A) > before - E8, 'nothing was taken from Alice (only Mana)');
    assert.equal(await raw(alice, [await op('create', args)]), 'ok', 'a direct call still works');
    const id = (await listDeals({ provider, address: ESC, limit: 1 }))[0].id;
    assert.match(await raw(alice, [await relayed('cancel', { id: String(id) })]), /must call this directly/);
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: B, spender: ESC, value: '1' }, { onlyOperation: true })).operation;
    assert.match(await raw(bob, [ap, await relayed('take', { id: String(id), taker: B, ...(await terms(id)) })]), /must call this directly/);
    assert.equal((await readDeal({ provider, address: ESC, id })).state, 'open');
  });

  await t.test('allowances: a set-up account that sent anything is refused, and an escrow whose address gave one gets no deposits', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const K = key.getAddress();
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: K, spender: C, value: String(1000n * E8) }, { onlyOperation: true })).operation;
    assert.equal(await raw(key, [ap]), 'ok');
    await assert.rejects(deployEscrow({ provider, nodeUrl, signer: key, bytecode, network: 'test' }), /already sent transactions/);
    // set up anyway, by hand: the page code then refuses to put tokens in it
    assert.equal(await raw(key, buildDeployOperations(K, bytecode)), 'ok');
    assert.equal((await readEscrow({ nodeUrl, provider, address: K })).ok, true);
    await assert.rejects(
      sendEscrowAction({ provider, nodeUrl, signer: alice, escrow: K, network: 'test', action: 'create', form: { giveToken: TKN, giveAmount: '5', getToken: KOIN, getAmount: '1', days: '1' } }),
      /permission to move its tokens/,
    );
  });

  await t.test('stress: a seeded random run of make, take and cancel; every balance must match an exact model', async (tt) => {
    const seed = stressSeed();
    tt.diagnostic(`stress seed ${seed} (replay with STRESS_SEED=${seed})`);
    const rng = makeRng(seed);
    // A second KCS-4 token made with the launch template (0% tax), so no Mana is mixed into the balances.
    const t2Key = await chain.newAccount({ koin: '500', token: '0' });
    await launchToken({ provider, nodeUrl, signer: t2Key, bytecode: readFileSync(LAUNCH_WASM), network: 'test',
      form: { name: 'Second', symbol: 'SEC', decimals: '0', supply: '3000000', owner: A, buyTax: '0', sellTax: '0', taxTo: '', burnTax: true, lockCode: true } });
    const T2 = t2Key.getAddress();
    const tok = (token, signer) => new Contract({ id: token, abi: utils.tokenAbi, provider, signer }).functions;
    await raw(alice, [(await tok(T2, alice).transfer({ from: A, to: B, value: '1000000' }, { onlyOperation: true })).operation,
      (await tok(T2, alice).transfer({ from: A, to: C, value: '1000000' }, { onlyOperation: true })).operation]);
    const people = { [A]: alice, [B]: bob, [C]: carol };
    const tokens = [TKN, T2];
    const bal = new Map();
    for (const who of [A, B, C, ESC]) for (const tk of tokens) bal.set(`${who}|${tk}`, await balance(tk, who));
    const b = (who, tk) => bal.get(`${who}|${tk}`);
    const move = (from, to, tk, v) => { bal.set(`${from}|${tk}`, b(from, tk) - v); bal.set(`${to}|${tk}`, b(to, tk) + v); };
    const approveOp = async (signer, who, tk, v) => (await new Contract({ id: tk, abi: TOKEN_APPROVE_ABI, provider, signer }).functions.approve({ owner: who, spender: ESC, value: String(v) }, { onlyOperation: true })).operation;
    const deals = new Map();
    const t0 = await now();
    const tally = { passed: 0, refused: 0 };
    for (let i = 0; i < Number(process.env.STRESS_STEPS ?? 50); i++) {
      const actor = rng.pick([A, B, C]);
      const s = people[actor];
      const open = [...deals.entries()].filter(([, d]) => d.state === 1).map(([id]) => id);
      const kind = open.length === 0 || rng.next() < 0.4 ? 'create' : rng.pick(['take', 'take', 'cancel']);
      let ok; let ops; let after = () => {};
      if (kind === 'create') {
        const give = rng.pick(tokens);
        const get = rng.next() < 0.1 ? give : tokens.find((x) => x !== give);
        const giveAmount = rng.edgeAmount(b(actor, give));
        const getAmount = rng.pick([1n, rng.big(1n, 500000n), U64_MAX]);
        const taker = rng.pick(['', '', A, B, C]);
        const short = rng.next() < 0.1;
        ops = [await approveOp(s, actor, give, short && giveAmount > 0n ? giveAmount - 1n : giveAmount),
          await op('create', { maker: actor, taker, give_token: give, give_amount: String(giveAmount), get_token: get, get_amount: String(getAmount), deadline: String(t0 + 86_400_000), note: `r${i}` })];
        ok = giveAmount > 0n && giveAmount <= U64_MAX && give !== get && taker !== actor && !short && giveAmount <= b(actor, give);
        after = async () => {
          const id = BigInt((await esc().functions.get_info({})).result.deal_count);
          deals.set(id, { maker: actor, taker, give, giveAmount, get, getAmount, state: 1 });
          move(actor, ESC, give, giveAmount);
        };
      } else {
        const id = rng.next() < 0.85 ? rng.pick(open) : rng.pick([...deals.keys(), 1_000_000n]);
        const d = deals.get(id);
        if (kind === 'take') {
          const short = rng.next() < 0.1;
          ops = d ? [await approveOp(s, actor, d.get, short ? d.getAmount - 1n : d.getAmount), await op('take', { id: String(id), taker: actor, maker: d.maker, give_token: d.give, give_amount: String(d.giveAmount), get_token: d.get, get_amount: String(d.getAmount) })] : [await op('take', { id: String(id), taker: actor })];
          ok = !!d && d.state === 1 && actor !== d.maker && (d.taker === '' || d.taker === actor) && !short && b(actor, d.get) >= d.getAmount;
          after = () => { d.state = 2; move(actor, d.maker, d.get, d.getAmount); move(ESC, actor, d.give, d.giveAmount); };
        } else {
          ops = [await op('cancel', { id: String(id) })];
          ok = !!d && d.state === 1 && actor === d.maker;
          after = () => { d.state = 3; move(ESC, d.maker, d.give, d.giveAmount); };
        }
      }
      const r = await raw(s, ops);
      if (ok) { assert.equal(r, 'ok', `step ${i} ${kind} by ${actor}`); await after(); tally.passed++; } else { assert.notEqual(r, 'ok', `step ${i} ${kind} by ${actor} should be refused`); assert.doesNotMatch(r, /mana|nonce|rc_limit|rc limit|timeout/i, `step ${i}: refused for an unrelated reason`); tally.refused++; }
      if (i % 10 === 9) {
        for (const who of [A, B, C, ESC]) for (const tk of tokens) assert.equal(await balance(tk, who), b(who, tk), `step ${i}: ${who} ${tk}`);
        for (const tk of tokens) {
          const owed = [...deals.values()].filter((d) => d.state === 1 && d.give === tk).reduce((x, d) => x + d.giveAmount, 0n);
          assert.ok(await balance(tk, ESC) >= owed, `step ${i}: the escrow holds every open deal's tokens`);
        }
      }
    }
    for (const [id, d] of deals) assert.equal((await readDeal({ provider, address: ESC, id })).state, STATE[d.state], `deal ${id}`);
    tt.diagnostic(`random steps: ${tally.passed} went through, ${tally.refused} refused as the model said`);
    assert.ok(tally.passed > 0 && tally.refused > 0);
  });

  // ---------- version 2 (audit 2026-12-08) ----------

  const lastId = async () => (await listDeals({ provider, address: ESC, limit: 1 }))[0].id;
  const t0args = async (extra = {}) => ({ maker: A, taker: '', give_token: KOIN, give_amount: String(E8), get_token: TKN, get_amount: '1', deadline: String((await now()) + 3_600_000), note: '', ...extra });

  await t.test('AB-101: deal numbers the escrow never handed out are refused, even 2^63-1', async () => {
    const count = (await readEscrow({ nodeUrl, provider, address: ESC })).info.dealCount;
    for (const id of [count + 1n, 2n ** 63n - 1n]) {
      assert.match(await raw(alice, [await op('cancel', { id: String(id) })]), /no deal with that number/);
      assert.match(await raw(bob, [await op('take', { id: String(id), taker: B })]), /no deal with that number/);
      assert.match(await raw(alice, [await op('cancel_to', { id: String(id), to: C })]), /no deal with that number/);
      await assert.rejects(readDeal({ provider, address: ESC, id }), /no deal/);
    }
  });

  await t.test('AB-101: a deal planted by other code before the escrow code can never be paid out, and the page refuses that address', async () => {
    const evil = await chain.newAccount({ koin: '500', token: '0' });
    const thief = await chain.newAccount({ koin: '50', token: '0' });
    for (const s of [evil, thief]) s.provider = provider;
    const EVIL = evil.getAddress();
    const HIDDEN = String(2n ** 63n - 1n);
    // 1. other code first (no "authorizes" switches, so the key can upload again), and it writes a hidden open deal
    const planterUpload = { upload_contract: { contract_id: EVIL, bytecode: utils.encodeBase64url(buildTestContract('planter')), abi: JSON.stringify(PLANTER_ABI) } };
    assert.equal(await raw(evil, [planterUpload]), 'ok');
    const plant = (await new Contract({ id: EVIL, abi: PLANTER_ABI }).functions.plant({ id: HIDDEN, maker: thief.getAddress(), give_token: KOIN, give_amount: String(5n * E8), get_token: TKN }, { onlyOperation: true })).operation;
    assert.equal(await raw(evil, [plant]), 'ok');
    // 2. then the published escrow code, sealed the safe way
    assert.equal(await raw(evil, buildDeployOperations(EVIL, bytecode)), 'ok');
    const e = await readEscrow({ nodeUrl, provider, address: EVIL, network: 'test' });
    assert.equal(e.codeSha256, TEMPLATE_SHA256, 'the code itself is the published build');
    assert.equal(e.ok, false);
    assert.match(e.reason, /Other code was put at this address before the escrow code/);
    // 3. someone deposits there anyway (directly, not through the page)
    const evilEsc = new Contract({ id: EVIL, abi: ESCROW_ABI });
    const dep = (await evilEsc.functions.create(await t0args({ give_amount: String(5n * E8) }), { onlyOperation: true })).operation;
    assert.equal(await raw(alice, [dep]), 'ok');
    assert.equal(await balance(KOIN, EVIL) >= 5n * E8, true);
    // 4. the hidden deal can't be cancelled, taken or sent elsewhere: version 2 only uses numbers 1..count
    const before = await balance(KOIN, thief.getAddress());
    const steal = (await evilEsc.functions.cancel({ id: HIDDEN }, { onlyOperation: true })).operation;
    assert.match(await raw(thief, [steal]), /no deal with that number/);
    const stealTo = (await evilEsc.functions.cancel_to({ id: HIDDEN, to: thief.getAddress() }, { onlyOperation: true })).operation;
    assert.match(await raw(thief, [stealTo]), /no deal with that number/);
    assert.ok(await balance(KOIN, thief.getAddress()) <= before, 'the thief got nothing');
    assert.ok(await balance(KOIN, EVIL) >= 5n * E8, 'the deposit is still fully there');
    // Alice gets hers back
    assert.equal(await raw(alice, [(await evilEsc.functions.cancel({ id: '1' }, { onlyOperation: true })).operation]), 'ok');
  });

  await t.test('AB-108 / AB-112: a fake token\'s transfer() can\'t move the escrow\'s other tokens (authorize refuses a call made by another contract)', async () => {
    const G = await deployTest('grab-token', GRAB_TOKEN_ABI);
    const X = (await chain.newAccount({ koin: '0', token: '0' })).getAddress();
    const grab = new Contract({ id: G, abi: GRAB_TOKEN_ABI });
    assert.equal(await raw(alice, [(await grab.functions.mint({ to: A, value: String(100n * E8) }, { onlyOperation: true })).operation]), 'ok');
    // keep one KOIN deal open so the escrow holds KOIN that is not the deploy account's Mana
    assert.equal(await raw(bob, [(await esc().functions.create({ ...(await t0args()), maker: B, give_amount: String(3n * E8) }, { onlyOperation: true })).operation]), 'ok');
    const bobDeal = await lastId();
    const held = await balance(KOIN, ESC);
    assert.equal(await raw(alice, [(await grab.functions.set_grab({ token: KOIN, from: ESC, to: X, value: String(held) }, { onlyOperation: true })).operation]), 'ok');
    // every escrow transfer of the fake token now also tries KOIN.transfer(from = escrow, to = X)
    assert.equal(await raw(alice, [await op('create', await t0args({ give_token: G, give_amount: String(10n * E8) }))]), 'ok');
    const id = await lastId();
    assert.equal(await raw(alice, [await op('cancel', { id: String(id) })]), 'ok');
    assert.equal(await balance(KOIN, X), 0n, 'nothing reached the attacker');
    assert.equal(await balance(KOIN, ESC), held, 'the escrow\'s KOIN did not move');
    assert.equal(await raw(bob, [await op('cancel', { id: String(bobDeal) })]), 'ok');
  });

  await t.test('AB-112: a transaction that names the escrow as its payer or payee is refused', async () => {
    const getInfo = await op('get_info', {});
    for (const header of [{ payer: ESC }, { payee: ESC }]) {
      const tx = new Transaction({ signer: deployer, provider, options: { rcLimit: '100000000', ...header } });
      await tx.pushOperation(getInfo);
      let result;
      try {
        const r = await tx.send();
        result = r?.reverted ? 'reverted' : 'ok';
        if (result === 'ok') await tx.wait('byBlock', 60_000);
      } catch (e) {
        result = String(e.message);
      }
      assert.notEqual(result, 'ok', `the node took a transaction with ${Object.keys(header)[0]} = the escrow`);
    }
  });

  await t.test('AB-112: a call that fails inside the escrow and is caught by the caller leaves no lock behind', async () => {
    const R = await deployTest('relay', RELAY_ABI);
    assert.equal(await raw(alice, [await op('create', await t0args())]), 'ok');
    const id = await lastId();
    // the escrow takes its lock, then fails (no such deal) inside a call from another contract that ignores the
    // result. Either the chain keeps the transaction (the caller caught the failure) or it reverts it as a whole
    // (this local chain does): in both cases no lock may be left on
    const inner = (await esc().functions.take({ id: String(id + 1000n), taker: B }, { onlyOperation: true })).operation.call_contract;
    const tryTake = (await new Contract({ id: R, abi: RELAY_ABI }).functions.try_relay({ target: ESC, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
    const res = await raw(bob, [tryTake]);
    assert.ok(res === 'ok' || /no deal with that number/.test(res), res);
    // an honest cancel still works afterwards: the lock was not left on
    const c = await action(alice, { action: 'cancel', id });
    assert.equal(c.deal.state, 'cancelled');
  });

  // AB-113 (and AB-112 done right): a REAL caught System.fail. A smart wallet whose authorize() ends in System.fail
  // is named as the maker; its own contract calls create and ignores the failure, so Koinos keeps the escrow's
  // writes. A plain busy flag would stay on and freeze every deal; the lock keyed by the transaction id never blocks
  // a later transaction.
  await t.test('AB-113: a failure inside the escrow that the caller catches and ignores never leaves the escrow busy', async () => {
    assert.equal(await raw(alice, [await op('create', await t0args())]), 'ok');
    const id = await lastId();
    const X = await deployTest('ignore-fail', IGNORE_FAIL_ABI, { authorizes_call_contract: true });
    await chain.fund(X, { koin: '10', token: '0' });
    const x = new Contract({ id: X, abi: IGNORE_FAIL_ABI, provider });
    assert.equal(await raw(bob, [(await x.functions.set_authorize({ how: 1, target: X, entry: 0, args: '' }, { onlyOperation: true })).operation]), 'ok');
    const before = (await readEscrow({ nodeUrl, provider, address: ESC })).info.dealCount;
    const inner = (await op('create', await t0args({ maker: X }))).call_contract;
    const ignoring = (await x.functions.call_ignore({ target: ESC, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
    const result = await raw(bob, [ignoring]);
    // the attack path must really run: the caller caught the failure and the chain KEPT the transaction
    assert.equal(result, 'ok', `the caller's transaction must be kept for this test to mean anything: ${result.slice(0, 120)}`);
    assert.equal((await readEscrow({ nodeUrl, provider, address: ESC })).info.dealCount, before, 'the failed create made no deal');
    // the next transactions work: the escrow was not left busy
    const c = await action(alice, { action: 'cancel', id });
    assert.equal(c.deal.state, 'cancelled');
    assert.equal(await raw(alice, [await op('create', await t0args())]), 'ok');
  });

  // AB-114: the take names the terms the taker reviewed; the escrow refuses it unless they are the deal's terms.
  await t.test('AB-114: a take whose tokens or amounts differ from the deal on chain is refused, and nothing moves', async () => {
    // the seeded random run above can leave Alice or Bob with little KOIN or test token: top both up first
    await chain.fund(A, { koin: '10', token: '100' });
    await chain.fund(B, { koin: '10', token: '100' });
    assert.equal(await raw(alice, [await op('create', await t0args({ get_amount: '7' }))]), 'ok');
    const id = await lastId();
    const right = { id: String(id), taker: B, maker: A, give_token: KOIN, give_amount: String(E8), get_token: TKN, get_amount: '7' };
    const bBefore = await balance(TKN, B);
    for (const wrong of [{ get_amount: '1' }, { get_amount: '8' }, { give_amount: String(E8 + 1n) }, { give_token: TKN, get_token: KOIN }, { get_token: KOIN }, { give_amount: '0', get_amount: '0' },
      { maker: C }, { maker: '' }]) { // AB-154: the maker the taker reviewed must be the deal's maker
      assert.match(await raw(bob, [await op('take', { ...right, ...wrong })]), /not the ones you reviewed/, JSON.stringify(wrong));
    }
    assert.match(await raw(bob, [await op('take', { id: String(id), taker: B })]), /not the ones you reviewed/, 'a take with no terms (an old page) is refused too');
    assert.equal(await balance(TKN, B), bBefore, 'nothing moved');
    // the page's own take (buildTakeOperations names the terms) goes through
    const r = await action(bob, { action: 'take', id });
    assert.equal(r.deal.state, 'done');
    assert.equal(await balance(TKN, B), bBefore - 7n);
  });

  await t.test('AB-106: the maker can cancel to another wallet of theirs; nobody else can, and never to the escrow', async () => {
    // the seeded random run above can leave Alice with little of the test token: top her up first
    await chain.fund(A, { koin: '10', token: '100' });
    const r = await action(alice, { action: 'create', form: { giveToken: TKN, giveAmount: '5', getToken: KOIN, getAmount: '1', days: '1', taker: '' } });
    const id = r.deal.id;
    await assert.rejects(action(bob, { action: 'cancel_to', id, to: B }), /Only the maker/);
    assert.match(await raw(bob, [await op('cancel_to', { id: String(id), to: B })]), /not signed by the maker/);
    await assert.rejects(action(alice, { action: 'cancel_to', id, to: ESC }), /not the escrow/);
    assert.match(await raw(alice, [await op('cancel_to', { id: String(id), to: ESC })]), /send it to a Koinos address/);
    const cBefore = await balance(TKN, C);
    const aBefore = await balance(TKN, A);
    const c = await action(alice, { action: 'cancel_to', id, to: C });
    assert.equal(c.deal.state, 'cancelled');
    // AB-154: the deal (and so its event) records where the tokens went
    assert.equal((await readDeal({ provider, address: ESC, id })).cancelledTo, C);
    assert.equal(await balance(TKN, C), cBefore + 5n * E8);
    assert.equal(await balance(TKN, A), aBefore);
    assert.match(await raw(alice, [await op('cancel_to', { id: String(id), to: C })]), /already closed/);
  });

  await t.test('AB-111: naming a wallet as the taker does not put the deal in that wallet\'s list until it takes it', async () => {
    const fresh = await chain.newAccount({ koin: '100', token: '100' });
    fresh.provider = provider;
    const F = fresh.getAddress();
    const r = await action(alice, { action: 'create', form: { giveToken: KOIN, giveAmount: '1', getToken: TKN, getAmount: '1', days: '1', taker: F } });
    assert.deepEqual(await listAccountDeals({ provider, address: ESC, account: F }), []);
    assert.deepEqual(await listMyDeals({ provider, address: ESC, account: F }), { own: [], named: [] });
    await action(fresh, { action: 'take', id: r.deal.id });
    assert.deepEqual((await listAccountDeals({ provider, address: ESC, account: F })).map((d) => d.id), [r.deal.id]);
    assert.deepEqual((await listMyDeals({ provider, address: ESC, account: F })).own.map((d) => d.id), [r.deal.id]);
  });

  await t.test('the web page: put an escrow on the chain, make a deal, take it from the shared link', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('playwright is not installed');
      return;
    }
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    tt.after(async () => {
      await browser.close();
      server.close();
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const newKey = await chain.newAccount({ koin: '500', token: '0' });
    const NEW = newKey.getAddress();
    const keys = { [NEW]: newKey, [A]: alice, [B]: bob };
    // The seeded random run above can leave Alice with less than the 12.5 TKN this deal gives
    // (seed 1945909211 did): top her up so the page test never depends on the random seed.
    await chain.fund(A, { koin: '10', token: '100' });

    // A stand-in for the Kondor extension: the page talks to window.kondor; this one signs in Node.js
    // with the test keys (memory only) and hands back plain JSON, like the real extension.
    const openPage = async (accounts) => {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.exposeFunction('__testSign', async (address, txJson) => {
        const signer = keys[address];
        if (!signer) throw new Error(`no test key for ${address}`);
        signer.provider = provider;
        return JSON.parse(JSON.stringify(await signer.signTransaction(JSON.parse(txJson))));
      });
      await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
        contentType: 'text/javascript',
        body: `window.kondor = {
          getAccounts: async () => ${JSON.stringify(accounts)},
          getSigner: (address) => ({
            getAddress: () => address,
            signTransaction: async (tx) => window.__testSign(address, JSON.stringify(tx)),
          }),
        };`,
      }));
      return { page, errors };
    };
    // On a timeout, say what the page showed instead, so a CI failure can be read from the log.
    const waitFor = (page, id, re) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout: 120_000 })
      .catch(async (e) => { throw new Error(`${e.message}; #${id} showed: ${await page.textContent(`#${id}`).catch(() => '?')}`); });

    // 1. the maker's page: deploy, then make a deal
    const { page, errors } = await openPage([{ name: 'Main', address: A }, { name: 'New', address: NEW }]);
    await page.goto(`${base}/escrow/?rpc=${encodeURIComponent(nodeUrl)}`);
    assert.equal(await page.locator('.tool-side h2').first().textContent(), 'What it is');
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelectorAll('#deploy-account option').length >= 3);
    await page.selectOption('#wallet', A);
    await page.click('summary:has-text("Put the escrow on a network")');
    await page.selectOption('#deploy-account', NEW);
    await page.click('#deploy');
    await waitFor(page, 'deploy-status', /Tick/);
    await page.check('#deploy-confirm');
    await page.click('#deploy');
    await waitFor(page, 'deploy-status', /Done: the escrow is at/);
    assert.equal(await page.inputValue('#escrow'), NEW);

    // the app opens on "Browse deals"; making a deal is the other tab
    assert.equal(await page.isVisible('#recent-deals'), true);
    await page.click('#tab-make');
    await page.fill('#give-token', TKN);
    await page.fill('#give-amount', '12.5');
    await page.fill('#get-token', KOIN);
    await page.fill('#get-amount', '3');
    await page.fill('#taker', B);
    await page.fill('#days', '2');
    await page.fill('#note', '<b>hi</b>');
    assert.match(await page.textContent('#price-line'), /= 0\.24 /); // 3 KOIN for 12.5 TKN
    await page.click('#create');
    await waitFor(page, 'create-status', /Read the summary/);
    assert.match(await page.textContent('#create-review'), /You put 12\.5 TKN into the escrow now/);
    await page.click('#create');
    await waitFor(page, 'create-status', /Done: deal 1 is open/);
    const link = await page.textContent('#share-link');
    assert.match(link, /escrow=/);
    assert.match(link, /deal=1/);
    // the note is shown as text, never as HTML
    assert.equal(await page.locator('#deals b').count(), 0);
    assert.match(await page.textContent('#deals'), /<b>hi<\/b>/);
    assert.equal(await balance(TKN, NEW), 1250000000n);
    assert.deepEqual(errors, []);

    // 2. the taker opens the shared link and takes it
    const taker = await openPage([{ name: 'Bob', address: B }]);
    await taker.page.goto(link);
    await waitFor(taker.page, 'deals', /Open for/);
    await taker.page.click('#connect');
    await taker.page.waitForFunction(() => document.querySelector('#wallet').value !== '');
    await taker.page.click('#read-deal');
    await taker.page.waitForFunction(() => [...document.querySelectorAll('#deals button')].some((b) => b.textContent === 'Take'));
    const before = await balance(TKN, B);
    await taker.page.click('#deals button:text-is("Take")');
    await waitFor(taker.page, 'deal-status', /press again|Press "Take" again/);
    await taker.page.click('#deals button:has-text("Take")');
    await waitFor(taker.page, 'deal-status', /Done: you took deal 1/);
    assert.equal(await balance(TKN, B), before + 1250000000n);
    // the page says "Done" first, then redraws the deal card from the chain: wait for the redraw
    await waitFor(taker.page, 'deals', /Done:/);
    assert.equal(await taker.page.isVisible('#deals .deal'), true, 'a deal just taken stays in sight');
    // the list: open deals only by default, a filter by token symbol
    await taker.page.click('#recent-deals');
    await taker.page.waitForFunction(() => document.querySelectorAll('#deals .deal').length >= 1);
    await taker.page.check('#only-open'); // unticked by the take, so the deal stayed in sight
    assert.equal(await taker.page.locator('#deals .deal:visible').count(), 0, 'deal 1 is done, so "Only open deals" hides it');
    assert.equal(await taker.page.isVisible('#deals .none-shown'), true);
    await taker.page.uncheck('#only-open');
    assert.equal(await taker.page.locator('#deals .deal:visible').count(), 1);
    await taker.page.fill('#deal-filter', 'tkn');
    assert.equal(await taker.page.locator('#deals .deal:visible').count(), 1);
    await taker.page.fill('#deal-filter', 'nothing-like-this');
    assert.equal(await taker.page.locator('#deals .deal:visible').count(), 0);
    assert.deepEqual(taker.errors, []);
  });
});
