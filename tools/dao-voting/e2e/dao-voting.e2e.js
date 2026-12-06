// DAO voting on a real local chain in Docker: made and used through the same code the web page uses (set up,
// propose, vote with locked tokens, change a vote, withdraw), every refusal the contract promises, the deploy
// key locked out, results at the end of a vote (with a TEST ONLY fast-clock build), attacks, and the page.
// Never touches mainnet. Not part of "npm test". Run it with:
//   npm run test:dao-voting   (needs Docker; builds the contract first)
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
import { REENTER_WALLET_ABI } from '../../escrow/e2e/contracts/reenter-wallet/abi.js';
import { FEE_TOKEN_ABI } from '../../escrow/e2e/contracts/fee-token/abi.js';
import { RELAY_ABI } from '../../escrow/e2e/contracts/relay/abi.js';
import { DAO_VOTING_ABI } from '../src/abi.js';
import { U64_MAX, makeRng, stressSeed } from '../../local-chain/src/fuzz.js';
import { launchToken } from '../../token-launch/src/launch.js';
import { buildAttackContract, buildFastDao } from './build-test-contracts.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import {
  TEMPLATE_SHA256, buildDeployOperations, buildProposeOperations, buildVoteOperations, buildWithdrawOperations, deployDao,
  listProposals, readBallot, readDao, readProposal, sendDaoAction,
} from '../src/dao.js';

const PROJECT = 'koinos-tools-dao-voting-test';
const RPC_PORT = 8490;
const WASM = new URL('../contract/build/dao-voting.wasm', import.meta.url);
const LAUNCH_WASM = new URL('../../token-launch/contract/build/launch-token.wasm', import.meta.url);
const E8 = 10n ** 8n;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('DAO voting on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:dao-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the page offers', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'dao-voting-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const TKN = info.testToken.address;

  const deployer = await chain.newAccount({ koin: '500', token: '0' });
  const D = deployer.getAddress();
  const alice = await chain.newAccount({ koin: '1000', token: '1000' });
  const bob = await chain.newAccount({ koin: '1000', token: '1000' });
  const carol = await chain.newAccount({ koin: '1000', token: '0' });
  const A = alice.getAddress();
  const B = bob.getAddress();
  const C = carol.getAddress();
  for (const s of [deployer, alice, bob, carol]) s.provider = provider;

  const balance = async (token, who) => BigInt((await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: who })).result?.value ?? '0');
  const dao = (address) => new Contract({ id: address, abi: DAO_VOTING_ABI, provider });
  const op = async (address, fn, args) => (await dao(address).functions[fn](args, { onlyOperation: true })).operation;
  // Sends raw operations (for the refusals the page itself would never build). Resolves with 'ok' or the revert text.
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
  const action = (signer, args) => sendDaoAction({ provider, nodeUrl, signer, dao: D, network: 'test', ...args });
  const rules = { name: 'Test club', token: TKN, threshold: '10', quorum: '100', minDays: '1', maxDays: '14', passPercent: '50' };
  const initArgs = (over = {}) => ({ name: 'Raw', token: TKN, proposal_threshold: '0', quorum: String(50n * E8), min_days: 1, max_days: 2, pass_bps: 5000, ...over });
  const vote = (address, voter, id, choice, add) => buildVoteOperations(address, { id, voter, choice, add, token: TKN, approve: true });

  await t.test('make a DAO: refused for mainnet, changed code and bad rules, then done from a new account', async () => {
    await assert.rejects(deployDao({ provider, nodeUrl, signer: deployer, bytecode, network: 'mainnet', form: rules }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deployDao({ provider, nodeUrl, signer: deployer, bytecode: changed, network: 'test', form: rules }), /not a build published/);
    await assert.rejects(deployDao({ provider, nodeUrl, signer: deployer, bytecode, network: 'test', form: { ...rules, quorum: '0' } }), /Minimum turnout/);
    await assert.rejects(deployDao({ provider, nodeUrl, signer: deployer, bytecode, network: 'test', form: { ...rules, token: D } }), /could not be read|another contract/);
    const steps = [];
    const d = await deployDao({ provider, nodeUrl, signer: deployer, bytecode, network: 'test', form: rules, onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(d.dao, D);
    t.diagnostic(`make a DAO used ${d.rcUsed} rc`);
    const r = await readDao({ nodeUrl, provider, address: D });
    assert.equal(r.ok, true, r.reason);
    assert.deepEqual(r.settings, {
      name: 'Test club', token: TKN, proposalThreshold: 10n * E8, quorum: 100n * E8, minDays: 1, maxDays: 14, passBps: 5000,
      template: 'koinos-tools-dao-voting/1', proposalCount: 0n,
    });
    await assert.rejects(deployDao({ provider, nodeUrl, signer: deployer, bytecode, network: 'test', form: rules }), /already has a contract/);
  });

  await t.test('set up runs once, and only with the DAO address\'s own signature', async () => {
    assert.match(await raw(alice, [await op(D, 'initialize', initArgs())]), /already set up/);
    // a DAO uploaded the safe way but not set up: a stranger can't set it up first
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const [upload] = await buildDeployOperations(other.getAddress(), bytecode, initArgs());
    assert.equal(await raw(other, [upload]), 'ok');
    const r = await readDao({ nodeUrl, provider, address: other.getAddress() });
    assert.equal(r.ok, false);
    assert.match(r.reason, /never set up/);
    assert.match(await raw(alice, [await op(other.getAddress(), 'initialize', initArgs())]), /own signature/);
    // rules the contract refuses even when signed by the right key
    const third = await chain.newAccount({ koin: '500', token: '0' });
    third.provider = provider;
    for (const [bad, why] of [[{ quorum: '0' }, /quorum/], [{ min_days: 0 }, /voting days/], [{ max_days: 91 }, /voting days/], [{ pass_bps: 4999 }, /pass_bps/], [{ name: '' }, /name/], [{ token: third.getAddress() }, /token/]]) {
      const ops = await buildDeployOperations(third.getAddress(), bytecode, initArgs(bad));
      assert.match(await raw(third, ops), why, JSON.stringify(bad));
    }
  });

  await t.test('a DAO uploaded the unsafe way (key keeps its powers) is refused by the page code', async () => {
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const ops = await buildDeployOperations(other.getAddress(), bytecode, initArgs());
    ops[0].upload_contract.authorizes_upload_contract = false;
    assert.equal(await raw(other, ops), 'ok');
    const r = await readDao({ nodeUrl, provider, address: other.getAddress() });
    assert.equal(r.ok, false);
    assert.match(r.reason, /safe way/);
  });

  await t.test('start a vote: only holders of the threshold, with the DAO\'s rules', async () => {
    await assert.rejects(action(carol, { action: 'propose', form: { title: 'No tokens', days: '3' } }), /proposal threshold/);
    await assert.rejects(action(alice, { action: 'propose', form: { title: 'Too long', days: '30' } }), /1 to 14/);
    const r = await action(alice, { action: 'propose', form: { title: 'Fund the website', link: 'https://example.org/plan', days: '3' } });
    assert.equal(r.proposal.id, 1n);
    assert.equal(r.proposal.proposer, A);
    assert.equal(r.proposal.title, 'Fund the website');
    assert.equal(r.proposal.result, 'voting');
    assert.equal(r.proposal.end - r.proposal.start, 3 * 86_400_000);
    t.diagnostic(`propose used ${r.rcUsed} rc`);
    // what the page never builds, the contract refuses too
    const p = (args) => buildProposeOperations(D, { proposer: A, title: 'x', link: '', start_delay_hours: 0, days: 3, ...args });
    assert.match(await raw(alice, await p({ days: 30 })), /outside this DAO's rules/);
    assert.match(await raw(alice, await p({ link: 'http://example.org' })), /https/);
    assert.match(await raw(alice, await p({ title: '' })), /title/);
    assert.match(await raw(alice, await p({ start_delay_hours: 169 })), /at most 7 days/);
    assert.match(await raw(carol, await p({})), /not signed by the proposer/);
  });

  await t.test('vote: tokens are locked, the vote counts them, and it can change while voting is open', async () => {
    const aBefore = await balance(TKN, A);
    const r = await action(alice, { action: 'vote', id: 1n, choice: 'yes', amount: '60' });
    t.diagnostic(`vote (approve + vote) used ${r.rcUsed} rc`);
    assert.equal(await balance(TKN, A), aBefore - 60n * E8);
    assert.equal(await balance(TKN, D), 60n * E8);
    await action(bob, { action: 'vote', id: 1n, choice: 'no', amount: '30' });
    let p = await readProposal({ provider, address: D, id: 1n });
    assert.deepEqual([p.yes, p.no, p.abstain, p.voters], [60n * E8, 30n * E8, 0n, 2]);
    // bob changes his mind without adding tokens, then adds 10 more
    await action(bob, { action: 'vote', id: 1n, choice: 'yes', amount: '' });
    p = await readProposal({ provider, address: D, id: 1n });
    assert.deepEqual([p.yes, p.no, p.voters], [90n * E8, 0n, 2]);
    await action(bob, { action: 'vote', id: 1n, choice: 'abstain', amount: '10' });
    p = await readProposal({ provider, address: D, id: 1n });
    assert.deepEqual([p.yes, p.no, p.abstain, p.voters], [60n * E8, 0n, 40n * E8, 2]);
    assert.deepEqual(await readBallot({ provider, address: D, id: 1n, voter: B }), { choice: 'abstain', locked: 40n * E8, weight: 40n * E8 });
    assert.equal(await balance(TKN, D), 100n * E8, 'every counted token is held by the DAO');
    await assert.rejects(action(carol, { action: 'vote', id: 1n, choice: 'yes', amount: '' }), /how many tokens to lock/);
    await assert.rejects(action(alice, { action: 'vote', id: 1n, choice: 'maybe', amount: '1' }), /yes, no or abstain/);
  });

  await t.test('refusals: someone else\'s vote, a bad choice, a missing proposal, too few tokens', async () => {
    assert.match(await raw(alice, await vote(D, B, 1n, 1, 1n)), /not signed by the voter|authorized/);
    assert.match(await raw(alice, [await op(D, 'vote', { proposal: '1', voter: A, choice: 4, add: '1' })]), /choice must be/);
    assert.match(await raw(alice, [await op(D, 'vote', { proposal: '99', voter: A, choice: 1, add: '1' })]), /no proposal/);
    assert.match(await raw(carol, [await op(D, 'vote', { proposal: '1', voter: C, choice: 1, add: '0' })]), /lock some tokens/);
    assert.match(await raw(carol, await vote(D, C, 1n, 1, 5n * E8)), /insufficient|balance|transfer failed/i);
    assert.match(await raw(alice, await buildWithdrawOperations(D, { id: 1n, voter: B })), /not signed by the voter/);
    assert.match(await raw(alice, [await op(D, 'withdraw', { proposal: '1', voter: C })]), /nothing locked/);
  });

  await t.test('withdraw before the end: the tokens come back and the vote goes', async () => {
    const before = await balance(TKN, B);
    await action(bob, { action: 'withdraw', id: 1n });
    assert.equal(await balance(TKN, B), before + 40n * E8);
    const p = await readProposal({ provider, address: D, id: 1n });
    assert.deepEqual([p.yes, p.no, p.abstain, p.voters], [60n * E8, 0n, 0n, 1]);
    assert.deepEqual(await readBallot({ provider, address: D, id: 1n, voter: B }), { choice: 'none', locked: 0n, weight: 0n });
    await assert.rejects(action(bob, { action: 'withdraw', id: 1n }), /no tokens locked/);
    // voting again after withdrawing counts as a voter again
    await action(bob, { action: 'vote', id: 1n, choice: 'no', amount: '5' });
    assert.equal((await readProposal({ provider, address: D, id: 1n })).voters, 2);
  });

  await t.test('the deploy key can\'t move the locked tokens, act as the DAO or change its code', async () => {
    const held = await balance(TKN, D);
    const { operation: steal } = await new Contract({ id: TKN, abi: utils.tokenAbi }).functions.transfer({ from: D, to: deployer.getAddress(), value: String(E8) }, { onlyOperation: true });
    assert.notEqual(await raw(deployer, [steal]), 'ok');
    assert.notEqual(await raw(alice, [steal]), 'ok');
    const [upload] = await buildDeployOperations(D, bytecode, initArgs());
    assert.notEqual(await raw(deployer, [upload]), 'ok');
    assert.equal(await balance(TKN, D), held);
    assert.equal((await readDao({ nodeUrl, provider, address: D })).codeSha256, TEMPLATE_SHA256);
  });

  await t.test('lists: newest first, paged, oldest first', async () => {
    await action(alice, { action: 'propose', form: { title: 'Second', days: '1' } });
    await action(bob, { action: 'propose', form: { title: 'Third', days: '1', startDelayHours: '2' } });
    assert.deepEqual((await listProposals({ provider, address: D })).map((p) => p.id), [3n, 2n, 1n]);
    assert.deepEqual((await listProposals({ provider, address: D, start: 2n, limit: 1 })).map((p) => p.id), [2n]);
    assert.deepEqual((await listProposals({ provider, address: D, descending: false, limit: 2 })).map((p) => p.id), [1n, 2n]);
    assert.deepEqual((await listProposals({ provider, address: D, start: 99n, limit: 2 })).map((p) => p.id), [3n, 2n]);
    const third = await readProposal({ provider, address: D, id: 3n });
    assert.equal(third.result, 'not started');
    await assert.rejects(action(alice, { action: 'vote', id: 3n, choice: 'yes', amount: '1' }), /not started/);
    await assert.rejects(readProposal({ provider, address: D, id: 99n }), /no proposal/);
  });

  // TEST ONLY build with a fast clock (an hour = 1 s, a day = 24 s), so votes end during the test.
  // Quorum 50 TKN, votes 1 to 2 days, passes when yes is more than 66.67% of yes + no.
  await t.test('results at the end (fast-clock test build): passed, rejected at the exact edge, turnout too low', async () => {
    const fast = buildFastDao();
    assert.notEqual(createHash('sha256').update(fast).digest('hex'), TEMPLATE_SHA256);
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const F = key.getAddress();
    assert.equal(await raw(key, await buildDeployOperations(F, fast, initArgs({ name: 'Fast', pass_bps: 6667 }))), 'ok');
    assert.equal((await readDao({ nodeUrl, provider, address: F })).ok, false, 'the page code never accepts the test build');
    const propose = async (title, delay = 0) => {
      assert.equal(await raw(alice, await buildProposeOperations(F, { proposer: A, title, link: '', start_delay_hours: delay, days: 1 })), 'ok');
      return (await listProposals({ provider, address: F, limit: 1 }))[0].id;
    };
    const later = await propose('Starts later', 20);
    assert.match(await raw(alice, await vote(F, A, later, 1, E8)), /not started/);
    const edge = await propose('Edge');
    const pass = await propose('Pass');
    const low = await propose('Low');
    // edge: yes 40 of 60 is exactly 66.66%, not more than 66.67%: rejected
    for (const [id, who, signer, choice, n] of [[edge, A, alice, 1, 40n], [edge, B, bob, 2, 20n], [pass, A, alice, 1, 41n], [pass, B, bob, 2, 20n], [low, A, alice, 1, 10n]]) {
      assert.equal(await raw(signer, await vote(F, who, id, choice, n * E8)), 'ok');
    }
    assert.equal((await readProposal({ provider, address: F, id: edge })).result, 'voting');
    const end = (await readProposal({ provider, address: F, id: low })).end;
    while (Number((await provider.getHeadInfo()).head_block_time) < end + 1000) await sleep(2000);
    const result = async (id) => (await readProposal({ provider, address: F, id })).result;
    assert.equal(await result(edge), 'rejected');
    assert.equal(await result(pass), 'passed');
    assert.equal(await result(low), 'turnout too low');
    assert.match(await raw(alice, await vote(F, A, pass, 1, E8)), /voting has ended/);

    // after the end anyone may return a voter's tokens, only to that voter, and the vote stays counted
    const aBefore = await balance(TKN, A);
    const cBefore = await balance(TKN, C);
    assert.equal(await raw(carol, await buildWithdrawOperations(F, { id: pass, voter: A })), 'ok');
    assert.equal(await balance(TKN, A), aBefore + 41n * E8);
    assert.equal(await balance(TKN, C), cBefore);
    assert.deepEqual(await readBallot({ provider, address: F, id: pass, voter: A }), { choice: 'yes', locked: 0n, weight: 41n * E8 });
    assert.equal(await result(pass), 'passed');
    assert.match(await raw(carol, await buildWithdrawOperations(F, { id: pass, voter: A })), /nothing locked/);
    for (const [id, who] of [[edge, A], [edge, B], [pass, B], [low, A]]) assert.equal(await raw(carol, await buildWithdrawOperations(F, { id, voter: who })), 'ok');
    assert.equal(await balance(TKN, F), 0n, 'every locked token went back');
    assert.equal(await result(edge), 'rejected');
  });

  await t.test('a 100% DAO (fast-clock test build): passes when nobody votes no, rejected by a single no', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const U = key.getAddress();
    assert.equal(await raw(key, await buildDeployOperations(U, buildFastDao(), initArgs({ name: 'All', pass_bps: 10000 }))), 'ok');
    const ids = [];
    for (const title of ['All yes', 'One no']) {
      assert.equal(await raw(alice, await buildProposeOperations(U, { proposer: A, title, link: '', start_delay_hours: 0, days: 1 })), 'ok');
      ids.push((await listProposals({ provider, address: U, limit: 1 }))[0].id);
    }
    assert.equal(await raw(alice, await vote(U, A, ids[0], 1, 60n * E8)), 'ok');
    assert.equal(await raw(bob, await vote(U, B, ids[0], 3, E8)), 'ok');
    assert.equal(await raw(alice, await vote(U, A, ids[1], 1, 60n * E8)), 'ok');
    assert.equal(await raw(bob, await vote(U, B, ids[1], 2, 1n)), 'ok');
    const end = (await readProposal({ provider, address: U, id: ids[1] })).end;
    while (Number((await provider.getHeadInfo()).head_block_time) < end + 1000) await sleep(2000);
    assert.equal((await readProposal({ provider, address: U, id: ids[0] })).result, 'passed');
    assert.equal((await readProposal({ provider, address: U, id: ids[1] })).result, 'rejected');
  });

  // Attack contracts (TEST ONLY, from tools/escrow/e2e/contracts): built with the DAO's pinned compiler.
  const deployTest = async (name, abi, flags = {}) => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const upload = { upload_contract: { contract_id: key.getAddress(), bytecode: utils.encodeBase64url(buildAttackContract(name)), abi: JSON.stringify(abi), ...flags } };
    assert.equal(await raw(key, [upload]), 'ok');
    return key.getAddress();
  };

  await t.test('attack: a smart wallet whose authorize() calls back into withdraw gets its tokens once only', async () => {
    const T = await deployTest('reenter-wallet', REENTER_WALLET_ABI, { authorizes_call_contract: true });
    await chain.fund(T, { koin: '10', token: '50' });
    const wallet = new Contract({ id: T, abi: REENTER_WALLET_ABI, provider });
    assert.equal(await raw(carol, await vote(D, T, 1n, 1, 20n * E8)), 'ok');
    const held = await balance(TKN, D);
    const w = await op(D, 'withdraw', { proposal: '1', voter: T });
    const arm = (await wallet.functions.arm({ target: D, entry: w.call_contract.entry_point, args: w.call_contract.args }, { onlyOperation: true })).operation;
    const result = await raw(carol, [arm, w]);
    const last = Number((await wallet.functions.get_last_code({})).result?.value ?? 0);
    if (result === 'ok') {
      assert.notEqual(last, 0, 'the call back into withdraw was refused');
      assert.notEqual(last, 99, 'the wallet really tried to call back');
      assert.equal(await balance(TKN, T), 50n * E8, 'paid back once');
      assert.equal(await balance(TKN, D), held - 20n * E8, 'other voters\' tokens are all still there');
    } else {
      assert.match(result, /busy/);
      assert.equal(await balance(TKN, T), 30n * E8);
      assert.equal(await balance(TKN, D), held, 'nothing left the DAO');
    }
    t.diagnostic(`reentering withdraw: ${result === 'ok' ? 'inner call refused, outer went on' : 'whole transaction reverted'}`);
  });

  await t.test('attack: a contract that catches a failed vote gets no votes and leaves the DAO usable', async () => {
    // The wallet's authorize() calls DAO.vote for itself with more tokens than it has; the token pull fails.
    // This checks the DAO stays correct and usable: Koinos reverts the whole transaction, so it can't tell
    // which order the contract uses. contract.test.js guards the order (tokens arrive before the vote counts).
    const T = await deployTest('reenter-wallet', REENTER_WALLET_ABI, { authorizes_call_contract: true });
    await chain.fund(T, { koin: '10', token: '5' });
    const wallet = new Contract({ id: T, abi: REENTER_WALLET_ABI, provider });
    const before = await readProposal({ provider, address: D, id: 1n });
    const v = await op(D, 'vote', { proposal: '1', voter: T, choice: 1, add: String(1000n * E8) });
    const arm = (await wallet.functions.arm({ target: D, entry: v.call_contract.entry_point, args: v.call_contract.args }, { onlyOperation: true })).operation;
    // any call that asks the wallet's authority triggers it: here an approve from the wallet
    const trigger = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: T, spender: C, value: '1' }, { onlyOperation: true })).operation;
    const result = await raw(carol, [arm, trigger]);
    const last = Number((await wallet.functions.get_last_code({})).result?.value ?? 0);
    t.diagnostic(`caught failed vote: ${result === 'ok' ? `caller went on (inner code ${last})` : `whole transaction reverted: ${result.slice(0, 120)}`}`);
    if (result === 'ok') assert.ok(last !== 0 && last !== 99, 'the inner vote really ran and failed');
    const after = await readProposal({ provider, address: D, id: 1n });
    assert.deepEqual([after.yes, after.no, after.abstain, after.voters], [before.yes, before.no, before.abstain, before.voters]);
    assert.deepEqual(await readBallot({ provider, address: D, id: 1n, voter: T }), { choice: 'none', locked: 0n, weight: 0n });
    // the lock is free: an honest vote still works
    await action(alice, { action: 'vote', id: 1n, choice: 'yes', amount: '1' });
    assert.equal((await readProposal({ provider, address: D, id: 1n })).yes, before.yes + E8);
  });

  await t.test('attack: a token that keeps a fee on transfers can\'t back votes', async () => {
    const FEE = await deployTest('fee-token', FEE_TOKEN_ABI);
    const fee = new Contract({ id: FEE, abi: FEE_TOKEN_ABI, provider });
    assert.equal(await raw(alice, [(await fee.functions.mint({ to: A, value: String(100n * E8) }, { onlyOperation: true })).operation]), 'ok');
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const G = key.getAddress();
    assert.equal(await raw(key, await buildDeployOperations(G, bytecode, initArgs({ token: FEE }))), 'ok');
    assert.equal(await raw(alice, await buildProposeOperations(G, { proposer: A, title: 'Fee', link: '', start_delay_hours: 0, days: 1 })), 'ok');
    const v = await buildVoteOperations(G, { id: 1n, voter: A, choice: 1, add: 10n * E8, token: FEE, approve: false });
    assert.match(await raw(alice, v), /did not deliver the full amount/);
    assert.equal((await readProposal({ provider, address: G, id: 1n })).yes, 0n);
  });

  await t.test('attack: a contract the voter called for something else can\'t vote, withdraw or propose for them', async () => {
    const R = await deployTest('relay', RELAY_ABI);
    const relayed = async (fn, args) => {
      const inner = (await op(D, fn, args)).call_contract;
      return (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: D, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
    };
    assert.equal(await raw(alice, [await relayed('get_settings', {})]), 'ok', 'the relay works for calls that need nobody\'s signature');
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: A, spender: D, value: String(E8) }, { onlyOperation: true })).operation;
    const voteOp = (await vote(D, A, 1n, 1, E8)).at(-1).call_contract;
    const relayedVote = (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: D, entry: voteOp.entry_point, args: voteOp.args }, { onlyOperation: true })).operation;
    assert.match(await raw(alice, [ap, relayedVote]), /must call this directly/);
    await action(alice, { action: 'vote', id: 1n, choice: 'yes', amount: '1' }); // a direct vote still works
    assert.match(await raw(alice, [await relayed('withdraw', { proposal: '1', voter: A })]), /must call this directly/);
    assert.match(await raw(alice, [await relayed('propose', { proposer: A, title: 'x', link: '', start_delay_hours: 0, days: 3 })]), /must call this directly/);
  });

  await t.test('allowances: a set-up account that sent anything is refused, and a DAO whose address gave one gets no votes', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const K = key.getAddress();
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: K, spender: C, value: String(1000n * E8) }, { onlyOperation: true })).operation;
    assert.equal(await raw(key, [ap]), 'ok');
    await assert.rejects(deployDao({ provider, nodeUrl, signer: key, bytecode, network: 'test', form: rules }), /already sent transactions/);
    // set up anyway, by hand: the page code then refuses to lock votes in it
    assert.equal(await raw(key, await buildDeployOperations(K, bytecode, initArgs({ proposal_threshold: '0' }))), 'ok');
    assert.equal((await readDao({ nodeUrl, provider, address: K })).ok, true);
    await sendDaoAction({ provider, nodeUrl, signer: alice, dao: K, network: 'test', action: 'propose', form: { title: 'Trap', days: '1' } });
    await assert.rejects(sendDaoAction({ provider, nodeUrl, signer: bob, dao: K, network: 'test', action: 'vote', id: 1n, choice: 'yes', amount: '5' }), /permission to move its tokens/);
  });

  await t.test('stress: a max-supply token, a seeded random run of votes and withdrawals against a model, then every token ever made locked on one proposal', async (tt) => {
    const seed = stressSeed();
    tt.diagnostic(`stress seed ${seed} (replay with STRESS_SEED=${seed})`);
    const rng = makeRng(seed);
    const tKey = await chain.newAccount({ koin: '500', token: '0' });
    await launchToken({ provider, nodeUrl, signer: tKey, bytecode: readFileSync(LAUNCH_WASM), network: 'test',
      form: { name: 'Max vote', symbol: 'MAXV', decimals: '0', supply: U64_MAX.toString(), owner: A, buyTax: '0', sellTax: '0', taxTo: '', burnTax: true, lockCode: true } });
    const MAXV = tKey.getAddress();
    const tok = (s) => new Contract({ id: MAXV, abi: utils.tokenAbi, provider, signer: s }).functions;
    const third = U64_MAX / 3n;
    assert.equal(await raw(alice, [(await tok(alice).transfer({ from: A, to: B, value: String(third) }, { onlyOperation: true })).operation,
      (await tok(alice).transfer({ from: A, to: C, value: String(third) }, { onlyOperation: true })).operation]), 'ok');
    const d2Key = await chain.newAccount({ koin: '500', token: '0' });
    d2Key.provider = provider;
    const D2 = d2Key.getAddress();
    await deployDao({ provider, nodeUrl, signer: d2Key, bytecode, network: 'test', form: { name: 'Max club', token: MAXV, threshold: '0', quorum: '1', minDays: '1', maxDays: '14', passPercent: '50' } });
    assert.equal(await raw(alice, await buildProposeOperations(D2, { proposer: A, title: 'Everything', link: '', start_delay_hours: 0, days: 3 })), 'ok');
    const people = { [A]: alice, [B]: bob, [C]: carol };
    const bal = new Map([[A, U64_MAX - 2n * third], [B, third], [C, third]]);
    const ballots = new Map([[A, { choice: 0, locked: 0n }], [B, { choice: 0, locked: 0n }], [C, { choice: 0, locked: 0n }]]);
    const totals = () => {
      const t3 = { yes: 0n, no: 0n, abstain: 0n, voters: 0 };
      for (const b of ballots.values()) {
        if (b.locked === 0n) continue;
        t3.voters++;
        t3[['', 'yes', 'no', 'abstain'][b.choice]] += b.locked;
      }
      return t3;
    };
    const tally = { passed: 0, refused: 0 };
    for (let i = 0; i < Number(process.env.STRESS_STEPS ?? 40); i++) {
      const who = rng.pick([A, B, C]);
      const s = people[who];
      const b = ballots.get(who);
      let ok; let r;
      if (rng.next() < 0.7) {
        const choice = rng.pick([1, 2, 3, 1, 2, 3, 0, 4]);
        const add = rng.pick([0n, 1n, bal.get(who), bal.get(who) + 1n, rng.big(0n, bal.get(who))]);
        r = await raw(s, await buildVoteOperations(D2, { id: 1n, voter: who, choice, add, token: MAXV, approve: true }));
        ok = choice >= 1 && choice <= 3 && add <= bal.get(who) && b.locked + add > 0n;
        if (ok) { bal.set(who, bal.get(who) - add); b.locked += add; b.choice = choice; }
      } else {
        r = await raw(s, await buildWithdrawOperations(D2, { id: 1n, voter: who }));
        ok = b.locked > 0n;
        if (ok) { bal.set(who, bal.get(who) + b.locked); b.locked = 0n; b.choice = 0; }
      }
      if (ok) { assert.equal(r, 'ok', `step ${i}`); tally.passed++; } else { assert.notEqual(r, 'ok', `step ${i} should be refused`); assert.doesNotMatch(r, /mana|nonce|rc_limit|rc limit|timeout/i, `step ${i}: refused for an unrelated reason`); tally.refused++; }
      if (i % 8 === 7) {
        const p = await readProposal({ provider, address: D2, id: 1n });
        const want = totals();
        assert.deepEqual([p.yes, p.no, p.abstain, Number(p.voters)], [want.yes, want.no, want.abstain, want.voters], `step ${i}: totals`);
        for (const [w, v] of bal) assert.equal(await balance(MAXV, w), v, `step ${i}: balance of ${w}`);
      }
    }
    tt.diagnostic(`random steps: ${tally.passed} went through, ${tally.refused} refused as the model said`);
    assert.ok(tally.passed > 0 && tally.refused > 0);
    // Every token that will ever exist, locked on one proposal: the totals reach exactly 2^64-1 and still read.
    for (const [w, s] of Object.entries(people)) {
      if (bal.get(w) > 0n || ballots.get(w).locked === 0n) assert.equal(await raw(s, await buildVoteOperations(D2, { id: 1n, voter: w, choice: rng.pick([1, 2, 3]), add: bal.get(w), token: MAXV, approve: true })), 'ok');
    }
    const p = await readProposal({ provider, address: D2, id: 1n });
    assert.equal(p.yes + p.no + p.abstain, U64_MAX);
    assert.equal(await balance(MAXV, D2), U64_MAX);
    // Everyone takes their tokens back before the end: the totals go back to zero, nothing is stuck.
    for (const [w, s] of Object.entries(people)) assert.equal(await raw(s, await buildWithdrawOperations(D2, { id: 1n, voter: w })), 'ok');
    const q = await readProposal({ provider, address: D2, id: 1n });
    assert.deepEqual([q.yes, q.no, q.abstain, Number(q.voters)], [0n, 0n, 0n, 0]);
    assert.equal(await balance(MAXV, D2), 0n);
  });

  await t.test('the web page: make a DAO, start a vote, vote, take tokens back, vote from the shared link', async (tt) => {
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
    const waitFor = (page, id, re) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout: 120_000 });

    // 1. make a DAO
    const { page, errors } = await openPage([{ name: 'Main', address: A }, { name: 'New', address: NEW }]);
    await page.goto(`${base}/dao-voting/?steps=all&rpc=${encodeURIComponent(nodeUrl)}`);
    assert.equal(await page.locator('h2').first().textContent(), 'What it is');
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelectorAll('#deploy-account option').length >= 3);
    await page.selectOption('#wallet', A);
    await page.click('summary:has-text("Make a new DAO")');
    await page.fill('#new-name', '<b>Page club</b>');
    await page.fill('#new-token', TKN);
    await page.fill('#new-threshold', '1');
    await page.fill('#new-quorum', '10');
    await page.fill('#new-min', '1');
    await page.fill('#new-max', '7');
    await page.fill('#new-pass', '60');
    await page.selectOption('#deploy-account', NEW);
    await page.check('#deploy-confirm');
    await page.click('#deploy');
    await waitFor(page, 'deploy-status', /Read the rules/);
    assert.match(await page.textContent('#deploy-review'), /more than 60% of yes \+ no/);
    await page.click('#deploy');
    await waitFor(page, 'deploy-status', /Done: the DAO is at/);
    assert.equal(await page.inputValue('#dao'), NEW);
    await waitFor(page, 'rules', /nobody can change/);
    // names are shown as text, never as HTML
    assert.equal(await page.locator('#rules b').count(), 0);
    assert.match(await page.textContent('#rules'), /<b>Page club<\/b>/);

    // 2. start a vote
    await page.fill('#title', 'Paint the <i>fence</i>?');
    await page.fill('#days', '2');
    await page.click('#propose');
    await waitFor(page, 'propose-status', /Read the summary/);
    await page.click('#propose');
    await waitFor(page, 'propose-status', /Done: vote 1 is on the chain/);
    assert.equal(await page.locator('#proposals i').count(), 0);

    // 3. vote yes with 12.5 tokens
    await page.waitForFunction(() => [...document.querySelectorAll('#proposals button')].some((b) => b.textContent === 'Vote'));
    await page.selectOption('#proposals select.choice', 'yes');
    await page.fill('#proposals input.amount', '12.5');
    await page.click('#proposals button:text-is("Vote")');
    await waitFor(page, 'vote-status', /Press "Vote" again/);
    await page.click('#proposals button:has-text("Vote")');
    await waitFor(page, 'vote-status', /Done: your vote on 1 is in/);
    assert.equal(await balance(TKN, NEW), 1250000000n);
    assert.match(await page.textContent('#proposals'), /You locked 12\.5 TKN and vote yes/);
    const link = await page.textContent('#share-link');
    assert.match(link, /dao=/);
    assert.match(link, /proposal=1/);

    // 4. take tokens back (before the end: the vote goes too)
    await page.click('#proposals button:text-is("Take tokens back")');
    await waitFor(page, 'vote-status', /vote on 1 is removed/);
    await page.click('#proposals button:has-text("Take tokens back")');
    await waitFor(page, 'vote-status', /Done: your tokens are back/);
    assert.equal(await balance(TKN, NEW), 0n);
    assert.deepEqual(errors, []);

    // 5. bob opens the shared link and votes no
    const voter = await openPage([{ name: 'Bob', address: B }]);
    await voter.page.goto(`${link}&steps=all`);
    await waitFor(voter.page, 'proposals', /Voting is open/);
    await voter.page.click('#connect');
    await voter.page.waitForFunction(() => document.querySelector('#wallet').value !== '');
    await voter.page.click('#read-proposal');
    await voter.page.waitForFunction(() => [...document.querySelectorAll('#proposals button')].some((b) => b.textContent === 'Vote'));
    await voter.page.selectOption('#proposals select.choice', 'no');
    await voter.page.fill('#proposals input.amount', '3');
    await voter.page.click('#proposals button:text-is("Vote")');
    await waitFor(voter.page, 'vote-status', /Press "Vote" again/);
    await voter.page.click('#proposals button:has-text("Vote")');
    await waitFor(voter.page, 'vote-status', /Done: your vote on 1 is in/);
    const p = await readProposal({ provider, address: NEW, id: 1n });
    assert.deepEqual([p.yes, p.no, p.voters], [0n, 3n * E8, 1]);
    assert.deepEqual(voter.errors, []);
  });
});
