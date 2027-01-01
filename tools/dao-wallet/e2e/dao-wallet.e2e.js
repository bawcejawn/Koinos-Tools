// The DAO wallet on a real local chain in Docker: set up from a new account with its rules (through the same code the
// page uses), a treasury funded by anyone, payment votes with locked tokens and the proposer's bond, the waiting
// time (votes stay locked, holders can still vote no), Pay by anyone, the caps (one payment, any 30 days), late votes
// that flip the result, every refusal the contract promises, attack tokens (a callback into pay, a fee, a sender
// tax), the upload key locked out, and the page itself with a stand-in Kondor.
// Never touches mainnet. Not part of "npm test". Run it with:
//   npm run test:dao-wallet   (needs Docker and Playwright's Chromium; builds the contract first)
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
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import { FEE_TOKEN_ABI } from '../../escrow/e2e/contracts/fee-token/abi.js';
import { SENDER_TAX_TOKEN_ABI } from '../../escrow/e2e/contracts/sender-tax-token/abi.js';
import { HOOK_TOKEN_ABI } from './contracts/hook-token/abi.js';
import { buildFastWallet, buildTestContract } from './build-test-contracts.js';
import { DAO_WALLET_ABI, ENTRY } from '../src/abi.js';
import {
  TEMPLATE_SHA256, buildDeployOperations, deployDaoWallet, readBallot, readDaoWallet, readLocked, readProposal, readSpending,
  readTreasury, sendAction, stage, checkWalletAllowances, paymentTokenProblem,
} from '../src/dao-wallet.js';

const PROJECT = 'koinos-tools-dao-wallet-test';
const RPC_PORT = 8840;
const WASM = new URL('../contract/build/dao-wallet.wasm', import.meta.url);
const E8 = 10n ** 8n;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('DAO wallet on a local chain', { timeout: 60 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:dao-wallet-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the page offers', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'dao-wallet-test-'));
  // the chain starts 60 days in the past, so the test can move time forward (votes, waiting times, 30-day caps)
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, timeOffsetMs: -60 * DAY, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const TKN = info.testToken.address;

  const fresh = async (koin = '500', token = '0') => {
    const k = await chain.newAccount({ koin, token });
    k.provider = provider;
    return k;
  };
  const owner = await fresh('500'); // becomes the DAO wallet
  const W = owner.getAddress();
  const [alice, bob, carol, dave] = await Promise.all([fresh('2000', '3000'), fresh('2000', '3000'), fresh('2000', '3000'), fresh('1000', '0')]);
  const receiver = await fresh('10');
  const [A, B, C, R] = [alice, bob, carol, receiver].map((k) => k.getAddress());

  const balance = async (token, who) => BigInt((await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: who })).result?.value ?? '0');
  const wallet = (address = W) => new Contract({ id: address, abi: DAO_WALLET_ABI, provider });
  const op = async (fn, args, address = W) => (await wallet(address).functions[fn](args, { onlyOperation: true })).operation;
  const approve = async (who, token, value, spender = W) => (await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: who.getAddress(), spender, value: String(value) }, { onlyOperation: true })).operation;
  const transfer = async (token, from, to, value) => (await new Contract({ id: token, abi: utils.tokenAbi }).functions.transfer({ from, to, value: String(value) }, { onlyOperation: true })).operation;
  // Sends raw operations (for the refusals the page itself would never build). Resolves with 'ok' or the revert text.
  const raw = async (signer, ops) => {
    signer.provider = provider;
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
  const ok = async (signer, ops, what) => assert.equal(await raw(signer, ops), 'ok', what);
  const action = (signer, args) => sendAction({ provider, nodeUrl, signer, contract: W, network: 'test', ...args });
  const rules = {
    name: 'Test treasury', token: TKN, threshold: '10', quorum: '100', minDays: '1', maxDays: '14', passPercent: '50',
    delayHours: '24', payWindowDays: '2', capPercent: '25', monthCapPercent: '50',
  };
  const initArgs = (over = {}) => ({
    name: 'Raw', token: TKN, proposal_threshold: String(E8), quorum: String(10n * E8), min_days: 1, max_days: 7, pass_bps: 5000,
    delay_hours: 24, pay_window_days: 2, cap_bps: 2500, month_cap_bps: 5000, ...over,
  });
  const proposeArgs = (who, over = {}) => ({
    proposer: who.getAddress(), title: 'Pay', link: '', start_delay_hours: 0, days: 1, pay_token: TKN, pay_to: R, pay_amount: String(E8), ...over,
  });
  let nextId = 0n;
  // a proposal by hand (the bond approved first); returns its number
  const propose = async (who, over = {}, address = W, bond = 10n * E8) => {
    await ok(who, [await approve(who, TKN, bond, address), await op('propose', proposeArgs(who, over), address)], `propose ${over.title ?? ''}`);
    nextId += address === W ? 1n : 0n;
    return nextId;
  };
  const vote = async (who, id, choice, add, address = W) => raw(who, [...(add > 0n ? [await approve(who, TKN, add, address)] : []), await op('vote', { proposal: String(id), voter: who.getAddress(), choice, add: String(add) }, address)]);
  const withdraw = async (signer, id, voter = signer.getAddress(), address = W) => raw(signer, [await op('withdraw', { proposal: String(id), voter }, address)]);
  const pay = async (signer, id, address = W) => raw(signer, [await op('pay', { id: String(id) }, address)]);
  const now = async () => Number((await provider.getHeadInfo()).head_block_time);

  await t.test('set-up: refused for mainnet, changed code and bad rules; then one upload with its rules from a new account', async () => {
    await assert.rejects(deployDaoWallet({ provider, nodeUrl, signer: owner, bytecode, network: 'mainnet', form: rules }), /not open on Koinos mainnet yet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deployDaoWallet({ provider, nodeUrl, signer: owner, bytecode: changed, network: 'test', form: rules }), /not a build published/);
    await assert.rejects(deployDaoWallet({ provider, nodeUrl, signer: owner, bytecode, network: 'test', form: { ...rules, delayHours: '2' } }), /24 to 336 hours/);
    await assert.rejects(deployDaoWallet({ provider, nodeUrl, signer: owner, bytecode, network: 'test', form: { ...rules, monthCapPercent: '10' } }), /can't be less than one payment/);
    await assert.rejects(deployDaoWallet({ provider, nodeUrl, signer: owner, bytecode, network: 'test', form: rules, expect: { name: 'Something else' } }), /not the rules you read/);
    const steps = [];
    const d = await deployDaoWallet({ provider, nodeUrl, signer: owner, bytecode, network: 'test', form: rules, onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(d.contract, W);
    t.diagnostic(`setting up a DAO wallet used ${d.rcUsed} rc`);
    const c = await readDaoWallet({ nodeUrl, provider, address: W });
    assert.equal(c.ok, true, c.reason);
    assert.equal(c.info.name, 'Test treasury');
    assert.equal(c.info.token, TKN);
    assert.deepEqual([c.info.proposalThreshold, c.info.quorum, c.info.delayHours, c.info.payWindowDays, c.info.capBps, c.info.monthCapBps], [10n * E8, 100n * E8, 24, 2, 2500, 5000]);
    // set up once only
    assert.match(await raw(owner, [await op('initialize', initArgs())]), /already holds data|not authorized|authority|refused/i);
  });

  await t.test('the rules initialize refuses, each on a new account', async () => {
    for (const [over, re] of [
      [{ cap_bps: 0 }, /one payment/], [{ proposal_threshold: '0' }, /bond/], [{ month_cap_bps: 1000 }, /payments in 30 days/], [{ delay_hours: 23 }, /waiting time/],
      [{ pay_window_days: 31 }, /time to pay/], [{ pass_bps: 4999 }, /pass_bps/], [{ quorum: '0' }, /quorum/], [{ token: R }, /contract does not exist|could not read a token balance/],
    ]) {
      const k = await fresh('300');
      const r = await raw(k, await buildDeployOperations(k.getAddress(), bytecode, initArgs(over)));
      assert.match(r, re, JSON.stringify(over));
    }
  });

  await t.test('a plain upload without initialize is never usable', async () => {
    const k = await fresh('300');
    const X = k.getAddress();
    const ops = await buildDeployOperations(X, bytecode, initArgs());
    await ok(k, [ops[0]], 'upload only');
    assert.match(await raw(alice, [await approve(alice, TKN, 10n * E8, X), await op('propose', proposeArgs(alice), X)]), /never set up/);
    const c = await readDaoWallet({ nodeUrl, provider, address: X });
    assert.equal(c.ok, false);
  });

  // The real code and rules, set up by hand (not through our page) from an account that first gave a token
  // permission: the page and the code it uses must refuse it before anyone sends it tokens.
  let permitted = '';
  await t.test('a DAO wallet whose address gave a token permission before its set-up is refused', async () => {
    const k = await fresh('300');
    permitted = k.getAddress();
    await ok(k, [await approve(k, TKN, 5n * E8, dave.getAddress())], 'a permission before the set-up');
    await ok(k, await buildDeployOperations(permitted, bytecode, initArgs({ name: 'Looks fine' })), 'set up by hand');
    const d = await readDaoWallet({ nodeUrl, provider, address: permitted });
    assert.equal(d.ok, true, 'the code and set-up are real: only the permission check can catch it');
    const found = await checkWalletAllowances({ provider, address: permitted, info: d.info, network: 'test' });
    assert.equal(found.rows.length, 1);
    assert.equal(found.rows[0].spender, dave.getAddress());
    assert.match(await paymentTokenProblem({ provider, address: permitted, token: TKN, network: 'test' }), /permission to move its tokens/);
    // the wallet set up the right way has none, and the check is complete
    const clean = await readDaoWallet({ nodeUrl, provider, address: W });
    assert.deepEqual(await checkWalletAllowances({ provider, address: W, info: clean.info, network: 'test' }).then((r) => [r.rows.length, r.complete]), [0, true]);
    assert.equal(await paymentTokenProblem({ provider, address: W, token: TKN, network: 'test' }), '');
    await assert.rejects(sendAction({ provider, nodeUrl, signer: alice, contract: permitted, network: 'test', action: 'propose', form: { title: 'x', payToken: TKN, payTo: R, amount: '1', days: '1' } }), /permission to move its tokens/);
    // by hand anyway: a payment and a vote with locked tokens, which the page must still let alice take back
    await propose(alice, { title: 'By hand', days: 3 }, permitted, E8);
    assert.equal(await vote(alice, 1n, 1, 3n * E8, permitted), 'ok');
  });

  // the treasury: anyone sends the DAO wallet tokens
  await ok(carol, [await transfer(TKN, C, W, 1000n * E8)], 'fund the treasury');

  const ids = {};
  await t.test('asking for payments: the bond is locked, every rule the contract checks', async () => {
    const before = await balance(TKN, A);
    const r = await action(alice, { action: 'propose', form: { title: 'Pay the artist', link: 'https://example.com/art', days: '1', payToken: TKN, payTo: R, amount: '200' } });
    ids.fair = r.proposal.id;
    assert.equal(ids.fair, 1n);
    nextId = 1n;
    assert.equal(r.proposal.bond, 10n * E8);
    assert.equal(await balance(TKN, A), before - 10n * E8, 'the bond left alice');
    assert.equal(await readLocked({ provider, address: W, token: TKN }), 10n * E8, 'and is booked as locked');
    ids.big = await propose(alice, { title: 'Too big for one payment', pay_amount: String(300n * E8) }); // > 25%
    ids.second = await propose(alice, { title: 'Second payment', pay_amount: String(200n * E8) });
    ids.third = await propose(alice, { title: 'Over the 30-day cap', pay_amount: String(150n * E8) });
    ids.blocked = await propose(alice, { title: 'Stopped while waiting', pay_amount: String(50n * E8) });
    ids.greedy = await propose(alice, { title: 'More than the treasury', pay_amount: String(1200n * E8) });
    // refusals
    // an address with a typo (koilib refuses to encode one, so the last check byte is changed in the encoded call)
    const good = await op('propose', proposeArgs(alice));
    const args = utils.decodeBase64url(good.call_contract.args);
    const rBytes = utils.decodeBase58(R);
    const at = Buffer.from(args).indexOf(Buffer.from(rBytes));
    assert.ok(at > 0, 'harness: found the receiver in the call');
    args[at + 24] ^= 1;
    const typo = { call_contract: { ...good.call_contract, args: utils.encodeBase64url(args) } };
    assert.match(await raw(alice, [await approve(alice, TKN, 10n * E8), typo]), /checked/);
    const bad = utils.encodeBase58(Uint8Array.from([...rBytes.slice(0, 24), rBytes[24] ^ 1]));
    assert.match(await raw(alice, [await approve(alice, TKN, 10n * E8), await op('propose', proposeArgs(alice, { pay_token: R }))]), /contract does not exist|could not read a token balance/);
    assert.match(await raw(alice, [await approve(alice, TKN, 10n * E8), await op('propose', proposeArgs(alice, { pay_to: W }))]), /other than this DAO wallet/);
    assert.match(await raw(alice, [await approve(alice, TKN, 10n * E8), await op('propose', proposeArgs(alice, { pay_amount: '0' }))]), /more than 0/);
    assert.match(await raw(alice, [await approve(alice, TKN, 10n * E8), await op('propose', proposeArgs(alice, { days: 15 }))]), /outside this DAO's rules/);
    assert.match(await raw(dave, [await op('propose', proposeArgs(dave))]), /token transfer failed|insufficient|balance|not authorized/i, 'no tokens (and no approval) for the bond: refused');
    assert.match(await raw(bob, [await op('propose', proposeArgs(alice))]), /not signed by the proposer|authority/);
    // the page's own checks
    await assert.rejects(action(alice, { action: 'propose', form: { title: 'x', days: '1', payToken: TKN, payTo: bad, amount: '1' } }), /typo/);
    await assert.rejects(sendAction({ provider, nodeUrl, signer: alice, contract: W, network: 'mainnet', action: 'propose', form: {} }), /not open on Koinos mainnet yet/);
  });

  await t.test('voting locks tokens; a vote before the end can be taken back (and goes)', async () => {
    await action(alice, { action: 'vote', id: ids.fair, choice: 'yes', amount: '100' });
    await action(bob, { action: 'vote', id: ids.fair, choice: 'no', amount: '20' });
    let p = await readProposal({ provider, address: W, id: ids.fair });
    assert.deepEqual([p.yes, p.no, p.voters], [100n * E8, 20n * E8, 2]);
    await action(bob, { action: 'withdraw', id: ids.fair });
    p = await readProposal({ provider, address: W, id: ids.fair });
    assert.deepEqual([p.yes, p.no, p.voters], [100n * E8, 0n, 1]);
    for (const id of [ids.big, ids.second, ids.third, ids.blocked, ids.greedy]) assert.equal(await vote(bob, id, 1, 100n * E8), 'ok');
    // 10 bond x 6 + alice 100 + bob 500 locked, on top of the 1,000 treasury
    assert.equal(await readLocked({ provider, address: W, token: TKN }), 660n * E8);
    assert.equal((await readTreasury({ provider, address: W, token: TKN })).treasury, 1000n * E8);
    assert.match(await pay(carol, ids.fair), /only a passed vote/, 'not while voting');
  });

  await t.test('the waiting time: votes stay locked, only NO counts, a NO can stop a payment', async () => {
    await chain.skipTime(DAY + 60_000);
    const info2 = (await readDaoWallet({ nodeUrl, provider, address: W })).info;
    const p = await readProposal({ provider, address: W, id: ids.fair });
    assert.equal(stage(p, info2, await now()), 'waiting');
    assert.match(await pay(carol, ids.fair), /waiting time/);
    assert.match(await withdraw(alice, ids.fair), /stay locked until the waiting time/);
    assert.match(await withdraw(carol, ids.fair, A), /stay locked until the waiting time/);
    assert.match(await vote(carol, ids.fair, 1, 10n * E8), /only vote no/);
    assert.match(await vote(carol, ids.fair, 3, 10n * E8), /only vote no/);
    // carol's NO on "blocked" flips it, so it never pays
    assert.equal(await vote(carol, ids.blocked, 2, 150n * E8), 'ok');
    const q = await readProposal({ provider, address: W, id: ids.blocked });
    assert.equal(stage(q, info2, await now()), 'rejected');
    assert.match(await vote(carol, ids.blocked, 2, 10n * E8), /only a passed vote can still get NO votes/, 'no more votes once it is rejected');
    // a NO cast in the waiting time stays locked for the waiting time again (borrowed tokens can't veto and leave)
    assert.match(await withdraw(carol, ids.blocked), /stay locked until the waiting time|stays locked for the waiting time again/);
    assert.equal((await readBallot({ provider, address: W, id: ids.blocked, voter: C })).lockedUntil > (await now()) + 23 * HOUR, true);
    // a vote that can no longer pass frees the other tokens at once: here alice's bond
    const a = await balance(TKN, A);
    assert.equal(await withdraw(dave, ids.blocked, A), 'ok');
    assert.equal(await balance(TKN, A), a + 10n * E8);
    await assert.rejects(action(alice, { action: 'pay', id: ids.fair }), /waiting time is not over/);
  });

  await t.test('Pay: anyone, once, exactly the payment, never locked votes, within the caps', async () => {
    await chain.skipTime(DAY);
    const lockedBefore = await readLocked({ provider, address: W, token: TKN });
    assert.match(await pay(carol, ids.greedy), /does not hold that much/, 'locked votes never count as treasury');
    assert.match(await pay(carol, ids.big), /one payment can be at most/);
    assert.match(await pay(carol, ids.blocked), /only a passed vote/);
    const r = await action(dave, { action: 'pay', id: ids.fair, expect: { payTo: R, payAmount: 200n * E8, payToken: TKN } });
    assert.equal(r.proposal.paid, true);
    assert.equal(await balance(TKN, R), 200n * E8);
    assert.match(await pay(carol, ids.fair), /already paid/);
    assert.equal(await readLocked({ provider, address: W, token: TKN }), lockedBefore, 'every locked vote is still there');
    // second 200: 200 of 800 is 25% (fits), and 400 of 1,000 in 30 days is 40% (fits); then 150 more is 55%: refused
    assert.equal(await pay(carol, ids.second), 'ok');
    assert.match(await pay(carol, ids.third), /30 days would go over/);
    await assert.rejects(action(dave, { action: 'pay', id: ids.third }), /in 30 days can be at most 50%/);
    const spent = await readSpending({ provider, address: W, token: TKN });
    assert.deepEqual(spent.map((x) => x.amount), [400n * E8], 'one record per day');
    assert.equal(spent[0].at % DAY, 0, 'dated the end of its day');
    assert.equal((await readTreasury({ provider, address: W, token: TKN })).treasury, 600n * E8);
  });

  await t.test('after the waiting time anyone sends locked tokens back to their owner; the bond goes back to the proposer', async () => {
    const a = await balance(TKN, A);
    assert.equal(await withdraw(dave, ids.fair, A), 'ok', 'anyone may send them back');
    assert.equal(await balance(TKN, A), a + 110n * E8, 'vote + bond');
    assert.match(await withdraw(dave, ids.fair, A), /nothing locked/);
    const p = await readProposal({ provider, address: W, id: ids.fair });
    assert.deepEqual([p.yes, p.bond], [100n * E8, 0n], 'the vote stays counted');
    for (const id of [ids.big, ids.second, ids.third, ids.blocked, ids.greedy]) {
      assert.equal(await withdraw(bob, id), 'ok');
      if (id !== ids.blocked) assert.equal(await withdraw(carol, id, A), 'ok', `bond of ${id}`);
    }
    assert.equal(await withdraw(carol, ids.blocked), 'ok');
    assert.equal(await readLocked({ provider, address: W, token: TKN }), 0n);
    assert.equal(await balance(TKN, W), 600n * E8, 'exactly the treasury is left');
  });

  await t.test('the 30-day cap rolls: a payment counts for exactly 30 days', async () => {
    const id = await propose(alice, { title: 'Next month', pay_amount: String(150n * E8) });
    assert.equal(await vote(bob, id, 1, 100n * E8), 'ok');
    await chain.skipTime(2 * DAY + 60_000);
    // 150 of 600 is 25%; with the 400 still inside 30 days it is 550 of 1,000: refused
    assert.match(await pay(carol, id), /30 days would go over/);
    // the first payments are 30 days old in a moment, but this vote's pay window (2 days) ends first: it expires
    await chain.skipTime(27 * DAY);
    assert.match(await pay(carol, id), /time to pay this vote has ended/);
    const id2 = await propose(alice, { title: 'Next month again', pay_amount: String(150n * E8) });
    assert.equal(await vote(bob, id2, 1, 100n * E8), 'ok');
    await chain.skipTime(2 * DAY + 60_000);
    assert.equal(await pay(carol, id2), 'ok', 'the old payments left the 30 days');
    assert.deepEqual((await readSpending({ provider, address: W, token: TKN })).map((x) => x.amount), [150n * E8]);
    for (const x of [id, id2]) {
      assert.equal(await withdraw(bob, x), 'ok');
      assert.equal(await withdraw(alice, x), 'ok');
    }
    assert.equal(await balance(TKN, W), 450n * E8);
  });

  await t.test('a late vote that flips the result makes voting longer (at most 72 hours)', async () => {
    const id = await propose(alice, { title: 'Late flip' });
    assert.equal(await vote(alice, id, 1, 200n * E8), 'ok');
    const p0 = await readProposal({ provider, address: W, id });
    await chain.skipTime(DAY - 30 * 60_000); // half an hour before the end
    assert.match(await withdraw(alice, id), /last hour of a vote/, 'no free vote-then-withdraw loop near the end');
    assert.equal(await vote(bob, id, 2, 300n * E8), 'ok', 'flips it to rejected');
    const p1 = await readProposal({ provider, address: W, id });
    assert.ok(p1.end > p0.end, 'the end moved');
    assert.equal(p1.firstEnd, p0.end);
    assert.ok(p1.end - (await now()) <= HOUR && p1.end - (await now()) > 50 * 60_000, 'to about an hour from now');
    // right after a flip moved the end, it is still the last hour: no free vote-then-withdraw in one transaction
    const flipBack = await raw(alice, [await approve(alice, TKN, 400n * E8), await op('vote', { proposal: String(id), voter: A, choice: 1, add: String(400n * E8) }), await op('withdraw', { proposal: String(id), voter: A })]);
    assert.match(flipBack, /last hour of a vote/);
    // a vote that does not flip it leaves the end alone
    assert.equal(await vote(carol, id, 2, 10n * E8), 'ok');
    assert.equal((await readProposal({ provider, address: W, id })).end, p1.end);
    await chain.skipTime(2 * HOUR);
    assert.match(await vote(alice, id, 1, 500n * E8), /voting has ended/);
    // it was rejected: yes votes come back at the end, NO votes only after the waiting time (no free veto)
    assert.equal(await withdraw(alice, id), 'ok');
    assert.match(await withdraw(bob, id), /stay locked until the waiting time/);
    await chain.skipTime(DAY);
    for (const k of [bob, carol]) assert.equal(await withdraw(k, id), 'ok');
  });

  // TEST ONLY build with a fast clock (an hour = 1 s: a 1-day vote lasts 24 s, the waiting time 24 s), a late-vote
  // window of 12 s and a limit of 6 s past the first end, so real blocks can reach the 72-hour rule.
  await t.test('late votes at the 72-hour limit (fast-clock test build): a vote INTO passing is refused, a vote that stops it is taken', async () => {
    const fast = buildFastWallet();
    assert.notEqual(createHash('sha256').update(fast).digest('hex'), TEMPLATE_SHA256);
    const fk = await fresh('500');
    const F = fk.getAddress();
    await ok(fk, await buildDeployOperations(F, fast, initArgs({ proposal_threshold: String(E8), quorum: String(10n * E8) })), 'fast DAO wallet');
    assert.equal((await readDaoWallet({ nodeUrl, provider, address: F })).ok, false, 'the page code never accepts the test build');
    const headTime = async () => Number((await provider.getHeadInfo()).head_block_time);
    const waitUntil = async (ms) => { while (await headTime() < ms) await new Promise((r) => setTimeout(r, 1000)); };
    const read = (id) => readProposal({ provider, address: F, id });
    let id = 0n;
    const ask = async (title) => {
      await ok(alice, [await approve(alice, TKN, E8, F), await op('propose', proposeArgs(alice, { title }), F)], title);
      id += 1n;
      return id;
    };
    const WAIT = 24_000;

    // 1. a late NO moves the end; then, past what the limit allows, flipping it back INTO passing is refused
    const one = await ask('Into passing at the limit');
    assert.equal(await vote(alice, one, 1, 60n * E8, F), 'ok');
    const p1 = await read(one);
    assert.equal(p1.firstEnd, p1.end);
    await waitUntil(p1.end - 11_000);
    assert.equal(await vote(bob, one, 2, 100n * E8, F), 'ok', 'flips it to not passing and moves the end');
    const moved = await read(one);
    assert.ok(moved.end > p1.end && moved.end <= p1.firstEnd + 6_000, 'the end moved, inside the limit');
    await waitUntil(p1.firstEnd - 4_000);
    assert.ok(await headTime() < moved.end, 'still voting');
    assert.match(await vote(alice, one, 1, 100n * E8, F), /makes it pass this late is refused/, 'a flip INTO passing past the limit is refused');
    assert.equal(await vote(alice, one, 1, E8, F), 'ok', 'a vote that changes nothing is still taken');
    assert.equal((await read(one)).end, moved.end, 'and leaves the end alone');
    await waitUntil(moved.end + 1000);
    assert.equal((await read(one)).result, 'rejected');
    assert.match(await pay(carol, one, F), /passed|pay/i, 'nothing to pay');

    // 2. a late pass inside the limit, then a NO past it: taken, and the end stops exactly at the limit
    const two = await ask('Answer a late pass');
    assert.equal(await vote(alice, two, 1, 60n * E8, F), 'ok');
    assert.equal(await vote(bob, two, 2, 100n * E8, F), 'ok', 'not passing before the last window');
    const p2 = await read(two);
    await waitUntil(p2.end - 11_000);
    assert.equal(await vote(alice, two, 1, 200n * E8, F), 'ok', 'a late pass, still inside the limit');
    const passing = await read(two);
    assert.ok(passing.end > p2.end, 'the end moved');
    await waitUntil(p2.firstEnd - 4_000);
    assert.ok(await headTime() < passing.end, 'still voting');
    assert.equal(await vote(bob, two, 2, 300n * E8, F), 'ok', 'NO answers even though a full window no longer fits');
    const answered = await read(two);
    assert.equal(answered.end, p2.firstEnd + 6_000, 'the end goes to the limit, never past it');
    await waitUntil(answered.end + 1000);
    assert.equal((await read(two)).result, 'rejected');

    // everyone's tokens come back: yes at the end, NO after the waiting time
    await waitUntil(answered.end + WAIT + 1000);
    for (const n of [one, two]) for (const k of [alice, bob]) assert.equal(await withdraw(k, n, k.getAddress(), F), 'ok', `withdraw ${n}`);
  });

  let hookId = '';
  await t.test('attack tokens: a callback into pay, a fee, a sender tax; the contract key can move nothing', async () => {
    const made = {};
    for (const [name, abi] of [['hook-token', HOOK_TOKEN_ABI], ['fee-token', FEE_TOKEN_ABI], ['sender-tax-token', SENDER_TAX_TOKEN_ABI]]) {
      const key = await fresh('500');
      await ok(key, [{ upload_contract: { contract_id: key.getAddress(), bytecode: utils.encodeBase64url(buildTestContract(name)), abi: JSON.stringify(abi) } }], name);
      made[name] = { id: key.getAddress(), abi };
      await ok(carol, [(await new Contract({ id: key.getAddress(), abi }).functions.mint({ to: W, value: String(100n * E8) }, { onlyOperation: true })).operation], `treasury of ${name}`);
      made[name].proposal = await propose(alice, { title: name, pay_token: key.getAddress(), pay_amount: String(10n * E8) });
      assert.equal(await vote(bob, made[name].proposal, 1, 200n * E8), 'ok');
    }
    await chain.skipTime(2 * DAY + 60_000);
    // every transfer of the hook token calls pay() again and ignores the result
    const H = made['hook-token'];
    hookId = H.id;
    const again = (await op('pay', { id: String(H.proposal) })).call_contract;
    await ok(carol, [(await new Contract({ id: H.id, abi: H.abi }).functions.set_hook({ target: W, entry: again.entry_point, args: again.args }, { onlyOperation: true })).operation], 'arm the hook');
    const r = await pay(dave, H.proposal);
    t.diagnostic(`pay with the hook armed: ${r.slice(0, 160)}`);
    assert.equal(await balance(H.id, R), r === 'ok' ? 10n * E8 : 0n, 'paid at most once');
    assert.equal(await balance(H.id, W), r === 'ok' ? 90n * E8 : 100n * E8);
    const F = made['fee-token'];
    assert.equal(await pay(dave, F.proposal), 'ok', 'a fee taken from what the receiver gets costs the treasury nothing extra');
    assert.equal(await balance(F.id, W), 90n * E8);
    const S = made['sender-tax-token'];
    assert.match(await pay(dave, S.proposal), /took more or less/, 'a token that takes extra from the treasury is refused');
    assert.equal(await balance(S.id, W), 100n * E8);
    assert.equal((await readProposal({ provider, address: W, id: S.proposal })).paid, false);
    // the DAO wallet's own key: no transfer, no new code, no transaction in its name
    assert.match(await raw(owner, [await transfer(TKN, W, owner.getAddress(), E8)]), /authoriz|refused|reverted/i);
    assert.match(await raw(owner, [{ upload_contract: { contract_id: W, bytecode: utils.encodeBase64url(bytecode) } }]), /authoriz|refused|reverted/i);
    for (const x of Object.values(made)) {
      assert.equal(await withdraw(bob, x.proposal), 'ok');
      assert.equal(await withdraw(alice, x.proposal), 'ok');
    }
    assert.equal(await readLocked({ provider, address: W, token: TKN }), 0n);
    assert.equal(await balance(TKN, W), 450n * E8, 'the vote token treasury never moved');
  });

  await t.test('the web page: set up a DAO wallet, ask for a payment, vote, wait, Pay, take tokens back', async (tt) => {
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
    const newKey = await fresh('500');
    const NEW = newKey.getAddress();
    const keys = { [NEW]: newKey, [A]: alice, [B]: bob, [C]: carol };

    // A stand-in for the Kondor extension: the page talks to window.kondor; this one signs in Node.js with the
    // test keys (memory only) and hands back plain JSON, like the real extension.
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
    // DAO_WALLET_SHOTS=<folder> saves pictures of the page for people to look at (not needed for the test)
    const shot = async (page, name) => {
      if (process.env.DAO_WALLET_SHOTS) await page.screenshot({ path: `${process.env.DAO_WALLET_SHOTS}/dao-wallet-${name}.png`, fullPage: true });
    };
    const waitFor = (page, id, re) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout: 120_000 });

    // mainnet: the page says it is not open yet and sends nothing
    {
      const { page, errors } = await openPage([{ name: 'Main', address: A }]);
      await page.goto(`${base}/dao-wallet/?steps=all`);
      assert.equal(await page.locator('.tool-side h2').first().textContent(), 'What it is');
      assert.match(await page.textContent('.where'), /not open on Koinos mainnet yet/);
      // a first-time visitor sees the five steps of a payment and only four set-up questions; the rest is folded
      assert.equal(await page.locator('.dw-flow li').count(), 5);
      assert.equal(await page.isVisible('#new-delay'), false);
      assert.match(await page.textContent('#rules-summary'), /more than 50% yes wins, 48 hours to object/);
      await page.click('#more-rules summary');
      await page.fill('#new-delay', '72');
      assert.match(await page.textContent('#rules-summary'), /72 hours to object/);
      // without ?steps=all a visitor first picks what they want to do, then sees only that job's steps
      await page.goto(`${base}/dao-wallet/`);
      for (const id of ['job-vote', 'job-ask', 'job-make']) assert.equal(await page.isVisible(`#${id}`), true, id);
      assert.equal(await page.isVisible('#dao-wallet'), false, 'no step before a job is picked');
      await shot(page, 'start');
      await page.click('#job-make');
      assert.match(await page.textContent('.wizard-count'), /^Step 1 of 2: /);
      assert.equal(await page.isVisible('#dao-wallet'), false, 'making one needs no DAO wallet address');
      assert.equal(await page.isVisible('#connect'), true);
      await page.click('.wizard-buttons button.next >> visible=true');
      assert.equal(await page.isVisible('#new-name'), true);
      await page.click('#job-vote');
      assert.equal(await page.isVisible('#dao-wallet'), true);
      assert.equal(await page.isVisible('#find-row'), false, 'no payment search before a wallet is open');
      // a shared wallet link opens straight on Vote and pay
      await page.goto(`${base}/dao-wallet/?wallet=${A}`);
      assert.match(await page.textContent('.wizard-count'), /^Step 2 of 2: Vote and pay/);
      assert.deepEqual(errors, []);
      await page.close();
    }

    // a DAO wallet that gave a permission before its set-up: a plain warning, no green box, no "send tokens" line
    {
      const { page, errors } = await openPage([{ name: 'Main', address: A }]);
      await page.goto(`${base}/dao-wallet/?steps=all&rpc=${encodeURIComponent(nodeUrl)}&wallet=${permitted}`);
      await waitFor(page, 'proposals', /Only Take tokens back works here/);
      await waitFor(page, 'rules', /DANGER: don't use this DAO wallet \("Looks fine"\)/);
      assert.match(await page.textContent('#rules'), /What to do: send it nothing/);
      assert.match(await page.textContent('#rules'), new RegExp(dave.getAddress()));
      assert.equal(await page.locator('#rules .answer.good').count(), 0);
      assert.equal(await page.locator('.dw-big').count(), 0);
      assert.doesNotMatch(await page.textContent('#treasury'), /send tokens/i);
      assert.match(await page.textContent('#rules'), /take them back now in step 3/);
      // only Take tokens back: no vote, no Pay, no asking
      await page.click('#connect');
      await page.waitForFunction(() => [...document.querySelectorAll('#proposals button')].some((b) => b.textContent === 'Take tokens back'));
      assert.equal(await page.locator('#proposals select.choice').count(), 0);
      assert.equal(await page.locator('#proposals button:text-is("Pay")').count(), 0);
      await shot(page, 'refused');
      await page.click('#proposals button:text-is("Take tokens back")');
      await waitFor(page, 'vote-status', /Press "Take tokens back" again/);
      await page.click('#proposals button:has-text("Take tokens back")');
      await waitFor(page, 'vote-status', /Done: your tokens are back/);
      assert.equal((await readBallot({ provider, address: permitted, id: 1n, voter: A })).locked, 0n);
      await page.fill('#title', 'x');
      await page.fill('#pay-to', R);
      await page.fill('#pay-amount', '1');
      await page.click('#propose');
      await waitFor(page, 'propose-status', /not safe to use/);
      assert.deepEqual(errors, []);
      await page.close();
    }

    // a shared link lands on "Vote and pay" (audit, PR 344): the block-producing key warning and the opening lines
    // show there too, not only in step 1. Mainnet reads go to the local chain; the key contract answers with a key.
    {
      const POB = '159myq5YUhhoVWu3wsHKHiJYKPKGUrGiyv';
      const { page, errors } = await openPage([{ name: 'Main', address: A }]);
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
      await page.route('https://api.koinos.io/**', async (route) => {
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const body = JSON.parse(route.request().postData() ?? '{}');
        const reply = (x) => route.fulfill({ contentType: 'application/json', headers: cors, body: JSON.stringify({ jsonrpc: '2.0', id: body.id, ...x }) });
        if (body.method === 'chain.read_contract' && body.params?.contract_id === POB) return reply({ result: { result: 'CiECTS8aSU3J-SOugDn-dPTix8HL8iSWho1tdiI4KVyMybc=' } });
        const r = await (await fetch(nodeUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
        // mainnet-only tokens (KOIN, VHP and the verified list) are not on the local chain: they answer "nothing there".
        // An empty allowance list names its owner, as the real ones do: field 1, the first 27 bytes of what was asked.
        if (r.error && body.method === 'chain.read_contract' && body.params?.contract_id !== W) {
          const lists = Number(body.params.entry_point) === 0x8fa16456; // get_allowances
          return reply({ result: lists ? { result: Buffer.from(body.params.args, 'base64url').subarray(0, 27).toString('base64url') } : {} });
        }
        return reply(r.error ? { error: r.error } : { result: r.result });
      });
      for (const link of [`wallet=${W}`, `wallet=${W}&proposal=1`]) {
        await page.goto(`${base}/dao-wallet/?${link}`);
        assert.match(await page.textContent('.wizard-count'), /Vote and pay/, link);
        await waitFor(page, 'key-note', /DANGER: this DAO wallet's address has a block-producing key/);
        assert.equal(await page.isVisible('#key-note'), true, link);
        assert.match(await page.textContent('#key-note'), /don't vote yes on a payment in VHP/);
      }
      // a link to another node: the line saying so shows in step 3 as well
      await page.goto(`${base}/dao-wallet/?wallet=${W}&rpc=${encodeURIComponent('http://node.example:8080/')}`);
      assert.equal(await page.isVisible('#vote-status'), true);
      assert.match(await page.textContent('#vote-status'), /This link uses another node/);
      assert.deepEqual(errors, []);
      await page.close();
    }

    // 1. set up a DAO wallet from a new account
    const { page, errors } = await openPage([{ name: 'Main', address: A }, { name: 'New', address: NEW }]);
    await page.goto(`${base}/dao-wallet/?steps=all&rpc=${encodeURIComponent(nodeUrl)}`);
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelectorAll('#setup-account option').length >= 3);
    await page.selectOption('#wallet', A);
    await page.selectOption('#setup-account', NEW);
    await page.fill('#new-name', '<b>Page treasury</b>');
    await page.fill('#new-token', TKN);
    await page.fill('#new-threshold', '1');
    await page.fill('#new-quorum', '10');
    await page.click('#more-rules summary');
    await page.fill('#new-min', '1');
    await page.fill('#new-max', '7');
    await page.fill('#new-delay', '24');
    await page.fill('#new-window', '3');
    await page.fill('#new-cap', '40');
    await page.fill('#new-month', '60');
    await page.check('#setup-confirm');
    assert.equal(await page.inputValue('#setup-payer'), A, 'your main wallet pays the set-up Mana by default');
    await waitFor(page, 'setup-cost', /Needs about .* Mana/);
    const koinBefore = await balance(info.koin.address, NEW);
    await page.click('#setup');
    await waitFor(page, 'setup-status', /Read the rules/);
    assert.match(await page.textContent('#setup-review'), /at most 40% of the treasury/);
    await page.click('#setup');
    await waitFor(page, 'setup-status', /Done: your DAO wallet is at/);
    assert.equal(await page.inputValue('#dao-wallet'), NEW);
    assert.equal(await balance(info.koin.address, NEW), koinBefore, 'the new account paid nothing: no KOIN stuck on the DAO wallet');
    await waitFor(page, 'rules', /Nobody can change these rules/);
    assert.equal(await page.locator('#rules b').count(), 0, 'names are shown as text, never as HTML');
    assert.match(await page.textContent('#rules'), /<b>Page treasury<\/b>/);

    // 2. fund it (anyone sends tokens to its address)
    await ok(carol, [await transfer(TKN, C, NEW, 100n * E8)], 'fund the page DAO wallet');
    await page.click('#open');
    await waitFor(page, 'treasury', /100 TKN/);
    assert.match(await page.textContent('.dw-big'), /^100 TKN$/);
    assert.equal(await page.inputValue('#pay-token'), TKN, 'the group token is filled in to pay with');

    // 3. ask for a payment
    await page.fill('#title', 'Pay for <i>art</i>');
    await page.fill('#pay-to', R);
    await page.fill('#pay-amount', '30');
    await page.click('#more-ask summary');
    await page.fill('#days', '1');
    assert.match(await page.textContent('#ask-summary'), /lasts 1 days/);
    await page.click('#propose');
    await waitFor(page, 'propose-status', /Read the summary/);
    assert.match(await page.textContent('#propose-review'), new RegExp(`30 TKN to ${R}`));
    await page.click('#propose');
    await waitFor(page, 'propose-status', /Done: proposal 1 is on the chain/);
    assert.equal(await page.locator('#proposals i').count(), 0);

    // 4. vote yes with 12.5 tokens
    await page.waitForFunction(() => [...document.querySelectorAll('#proposals button')].some((b) => b.textContent === 'Vote'));
    await page.selectOption('#proposals select.choice', 'yes');
    await page.fill('#proposals input.amount', '12.5');
    await page.click('#proposals button:text-is("Vote")');
    await waitFor(page, 'vote-status', /Press "Vote" again/);
    await page.click('#proposals button:has-text("Vote")');
    await waitFor(page, 'vote-status', /Done: your vote on 1 is in/);
    assert.match(await page.textContent('#proposals'), /You locked 12\.5 TKN and vote yes/);
    assert.equal(await page.textContent('.dw-stages [aria-current="step"]'), 'Voting');
    assert.equal(await page.locator('.dw-votebar .yes').evaluate((e) => e.style.width), '100%');
    await shot(page, 'voting');
    const link = await page.textContent('#share-link');
    assert.match(link, new RegExp(`wallet=${NEW}`));
    assert.match(link, /proposal=1/);

    // 5. after the vote and the waiting time, carol opens the link and presses Pay
    await chain.skipTime(2 * DAY + 60_000);
    const payer = await openPage([{ name: 'Carol', address: C }]);
    await payer.page.goto(`${link}&steps=all`);
    await waitFor(payer.page, 'proposals', /ready: anyone can press Pay/);
    assert.equal(await payer.page.textContent('.dw-stages [aria-current="step"]'), 'Ready to pay');
    assert.match(await payer.page.textContent('#proposals'), /Connect your wallet in step 1 to vote or press Pay/);
    await payer.page.click('#connect');
    // connecting shows the same payment again, now with its button: no second click needed
    await payer.page.waitForFunction(() => [...document.querySelectorAll('#proposals button')].some((b) => b.textContent === 'Pay'));
    await shot(payer.page, 'ready-to-pay');
    await payer.page.click('#proposals button:text-is("Pay")');
    await waitFor(payer.page, 'vote-status', new RegExp(`Press "Pay" again`));
    await payer.page.click('#proposals button:has-text("Pay")');
    await waitFor(payer.page, 'vote-status', /Done: paid/);
    assert.equal(await balance(TKN, R), 200n * E8 + 200n * E8 + 150n * E8 + 30n * E8);
    assert.deepEqual(payer.errors, []);

    // 6. alice takes her vote and bond back
    await page.click('#read-proposal');
    await page.waitForFunction(() => [...document.querySelectorAll('#proposals button')].some((b) => b.textContent === 'Take tokens back'));
    await page.click('#proposals button:text-is("Take tokens back")');
    await waitFor(page, 'vote-status', /Press "Take tokens back" again/);
    await page.click('#proposals button:has-text("Take tokens back")');
    await waitFor(page, 'vote-status', /Done: your tokens are back/);
    const b = await readBallot({ provider, address: NEW, id: 1n, voter: A });
    assert.equal(b.locked, 0n);
    assert.equal(await balance(TKN, NEW), 70n * E8);

    // 7. a payment in a token that answers allowance() but can't list them: the wallet stays open for everyone,
    // only that payment loses Pay and yes; a no still works (audit: one bond must not switch the page off)
    await propose(bob, { title: 'Odd token', pay_token: hookId, days: 3 }, NEW, E8);
    await page.click('#open');
    await waitFor(page, 'proposals', /Odd token/);
    assert.equal(await page.locator('#rules .answer.good').count(), 1, 'the wallet itself is still fine');
    const odd = page.locator('#proposals article', { hasText: 'Odd token' });
    await odd.locator('text=Don\'t vote yes or pay this').waitFor();
    assert.deepEqual(await odd.locator('select.choice option').evaluateAll((o) => o.map((x) => x.value)), ['no']);
    await shot(page, 'odd-token');
    await assert.rejects(sendAction({ provider, nodeUrl, signer: alice, contract: NEW, network: 'test', action: 'vote', id: 2n, choice: 'yes', amount: '1' }), /Could not read the allowances/);
    const no = await sendAction({ provider, nodeUrl, signer: alice, contract: NEW, network: 'test', action: 'vote', id: 2n, choice: 'no', amount: '1' });
    assert.equal(no.proposal.no, E8);
    assert.deepEqual(errors, []);
  });
  void ENTRY;
});
