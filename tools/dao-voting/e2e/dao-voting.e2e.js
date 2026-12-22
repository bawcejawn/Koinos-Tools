// The shared DAO voting contract on a real local chain in Docker: uploaded once and used through the same code
// the web page uses (make DAOs, propose, vote with locked tokens, change a vote, withdraw), two DAOs on one token
// kept apart, every refusal the contract promises, the upload key locked out, results at the end of a vote (with a
// TEST ONLY fast-clock build), attacks, a stress run, and the page.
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
import { IGNORE_FAIL_ABI } from '../../escrow/e2e/contracts/ignore-fail/abi.js';
import { EVIL_TOKEN_ABI } from './contracts/evil-token/abi.js';
import { DAO_VOTING_ABI } from '../src/abi.js';
import { U64_MAX, makeRng, stressSeed } from '../../local-chain/src/fuzz.js';
import { launchToken } from '../../token-launch/src/launch.js';
import { buildAttackContract, buildFastDao } from './build-test-contracts.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import {
  TEMPLATE_SHA256, buildCreateOperations, buildDeployOperations, buildProposeOperations, buildVoteOperations, buildWithdrawOperations,
  createDao, deployDaoContract, describeProposal, listDaos, listProposals, readBallot, readDao, readDaoContract, readProposal, readTokenMeta, sendDaoAction,
} from '../src/dao.js';

const PROJECT = 'koinos-tools-dao-voting-test';
const RPC_PORT = 8490;
const WASM = new URL('../contract/build/dao-voting.wasm', import.meta.url);
const LAUNCH_WASM = new URL('../../token-launch/contract/build/launch-token.wasm', import.meta.url);
const E8 = 10n ** 8n;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('shared DAO voting on a local chain', { timeout: 40 * 60_000 }, async (t) => {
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
  const S = deployer.getAddress(); // the shared DAO contract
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
  const fresh = async (koin = '500') => {
    const k = await chain.newAccount({ koin, token: '0' });
    k.provider = provider;
    return k;
  };
  let D = 0n; // DAO number of the main test DAO in S
  const action = (signer, args) => sendDaoAction({ provider, nodeUrl, signer, contract: S, dao: D, network: 'test', ...args });
  const rules = { name: 'Test club', token: TKN, threshold: '10', quorum: '100', minDays: '1', maxDays: '14', passPercent: '50' };
  const createArgs = (creator, over = {}) => ({ creator, name: 'Raw', token: TKN, proposal_threshold: '0', quorum: String(50n * E8), min_days: 1, max_days: 2, pass_bps: 5000, ...over });
  const vote = (address, daoId, voter, id, choice, add) => buildVoteOperations(address, { dao: daoId, id, voter, choice, add, token: TKN, approve: true });
  // makes a DAO in a contract by hand and returns its number
  const rawCreate = async (address, signer, over = {}) => {
    assert.equal(await raw(signer, await buildCreateOperations(address, createArgs(signer.getAddress(), over))), 'ok');
    return (await listDaos({ provider, address, limit: 1 }))[0].id;
  };

  await t.test('set up paid by another wallet: the new account needs no KOIN and none is stranded', async () => {
    const fresh = await chain.newAccount({ koin: '0', token: '0' });
    fresh.provider = provider;
    const koinOf = async (a) => BigInt((await new Contract({ id: info.koin.address, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: a })).result?.value ?? '0');
    const before = await koinOf(alice.getAddress());
    // Without a paying wallet, an account with no KOIN can't set anything up: nothing is sent.
    await assert.rejects(deployDaoContract({ signer: fresh, provider, nodeUrl, bytecode, network: 'test' }), /Mana/i);
    // A second signature that swaps the payer, or that is missing, is refused.
    const sneaky = { getAddress: () => alice.getAddress(), signTransaction: async (tx) => bob.signTransaction({ ...tx, header: { ...tx.header, payer: bob.getAddress() } }) };
    await assert.rejects(deployDaoContract({ signer: fresh, payerSigner: sneaky, provider, nodeUrl, bytecode, network: 'test' }), /changed the transaction|pays for it/);
    const silent = { getAddress: () => alice.getAddress(), signTransaction: async (tx) => tx };
    await assert.rejects(deployDaoContract({ signer: fresh, payerSigner: silent, provider, nodeUrl, bytecode, network: 'test' }), /did not add its own signature/);
    const done = await deployDaoContract({ signer: fresh, payerSigner: alice, provider, nodeUrl, bytecode, network: 'test' });
    assert.equal(done.contract, fresh.getAddress());
    t.diagnostic(`set-up usage: disk ${done.usage.disk}, network ${done.usage.network}, compute ${done.usage.compute}, code ${bytecode.length} bytes`);
    assert.equal(await koinOf(done.contract), 0n, 'no KOIN on the new contract');
    assert.equal(await koinOf(alice.getAddress()), before, 'Mana is not KOIN: the paying wallet keeps every KOIN');
    assert.equal((await readDaoContract({ nodeUrl, provider, address: done.contract })).ok, true);
  });

  await t.test('upload the shared contract: refused for mainnet and changed code, then one upload from a new account', async () => {
    await assert.rejects(deployDaoContract({ provider, nodeUrl, signer: deployer, bytecode, network: 'mainnet' }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deployDaoContract({ provider, nodeUrl, signer: deployer, bytecode: changed, network: 'test' }), /not a build published/);
    const steps = [];
    const d = await deployDaoContract({ provider, nodeUrl, signer: deployer, bytecode, network: 'test', onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(d.contract, S);
    t.diagnostic(`uploading the shared DAO contract used ${d.rcUsed} rc`);
    const c = await readDaoContract({ nodeUrl, provider, address: S });
    assert.equal(c.ok, true, c.reason);
    assert.equal(c.daoCount, 0n);
    const info = (await dao(S).functions.get_info({})).result;
    assert.deepEqual([info.template, info.dao_count ?? '0'], ['koinos-tools-dao-voting/3', '0']);
    assert.ok(info.setup_transaction && Number(info.setup_height) > 0, 'the set-up proof is recorded (AB-125)');
    await assert.rejects(deployDaoContract({ provider, nodeUrl, signer: deployer, bytecode, network: 'test' }), /already has a contract/);
  });

  await t.test('make a DAO: one cheap call by its creator, rules checked and fixed, numbered in order', async () => {
    await assert.rejects(createDao({ provider, nodeUrl, signer: alice, contract: S, network: 'test', form: { ...rules, quorum: '0' } }), /Minimum turnout/);
    await assert.rejects(createDao({ provider, nodeUrl, signer: alice, contract: S, network: 'test', form: { ...rules, token: S } }), /could not be read|another contract/);
    await assert.rejects(createDao({ provider, nodeUrl, signer: alice, contract: A, network: 'test', form: rules }), /No contract/);
    const steps = [];
    const r = await createDao({ provider, nodeUrl, signer: alice, contract: S, network: 'test', form: rules, onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(r.dao, 1n);
    D = r.dao;
    t.diagnostic(`making a DAO used ${r.rcUsed} rc`);
    const d = await readDao({ nodeUrl, provider, address: S, dao: D });
    assert.equal(d.ok, true, d.reason);
    const { createdAt, ...settings } = d.settings;
    assert.ok(createdAt > 0);
    assert.deepEqual(settings, {
      id: 1n, name: 'Test club', token: TKN, proposalThreshold: 10n * E8, quorum: 100n * E8, minDays: 1, maxDays: 14, passBps: 5000,
      proposalCount: 0n, creator: A,
    });
    assert.equal((await readDao({ nodeUrl, provider, address: S, dao: 2n })).ok, false);
    assert.match((await readDao({ nodeUrl, provider, address: S, dao: 0n })).reason, /no DAO number 0/i);
    // what the page never builds, the contract refuses too
    const bad = async (over, why, signer = alice) => assert.match(await raw(signer, await buildCreateOperations(S, createArgs(A, over))), why, JSON.stringify(over));
    await bad({ quorum: '0' }, /quorum/);
    await bad({ min_days: 0 }, /voting days/);
    await bad({ max_days: 91 }, /voting days/);
    await bad({ min_days: 3, max_days: 2 }, /voting days/);
    await bad({ pass_bps: 4999 }, /pass_bps/);
    await bad({ pass_bps: 10001 }, /pass_bps/);
    await bad({ name: '' }, /name/);
    await bad({ name: 'x'.repeat(41) }, /name/);
    await bad({ token: S }, /token/);
    await bad({ token: A }, /token balance|could not read|contract does not exist/);
    await bad({}, /not signed by the creator/, bob);
    assert.equal((await readDaoContract({ nodeUrl, provider, address: S })).daoCount, 1n, 'refused DAOs take no number');
  });

  await t.test('AB-125: an address that held planted records is refused at set-up, and a copy without the set-up proof is not trusted', async () => {
    const planterAbi = (await import('../../escrow/e2e/contracts/raw-planter/abi.js')).RAW_PLANTER_ABI;
    const plantAt = async (key, space) => {
      const P = key.getAddress();
      assert.equal(await raw(key, [{ upload_contract: { contract_id: P, bytecode: utils.encodeBase64url(buildAttackContract('raw-planter')), abi: '', authorizes_upload_contract: true } }]), 'ok');
      const { operation } = await new Contract({ id: P, abi: planterAbi }).functions.plant({ space, key: utils.encodeBase64url(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1])), value: utils.encodeBase64url(new Uint8Array([8, 1])) }, { onlyOperation: true });
      assert.equal(await raw(key, [operation]), 'ok');
      return P;
    };
    // a fake DAO (space 1), a fake proposal (space 2) or a fake ballot (space 3) planted first: initialize refuses
    for (const space of [1, 2, 3]) {
      const key = await fresh();
      const P = await plantAt(key, space);
      assert.match(await raw(key, buildDeployOperations(P, bytecode)), /already holds data from other code/, `space ${space}`);
    }
    // the code uploaded over planted records WITHOUT initialize: nothing runs, and the page code refuses it
    const key = await fresh();
    const P = await plantAt(key, 1);
    assert.equal(await raw(key, [buildDeployOperations(P, bytecode)[0]]), 'ok');
    assert.match(await raw(alice, await buildCreateOperations(P, createArgs(A))), /never set up/);
    const r = await readDaoContract({ nodeUrl, provider, address: P });
    assert.equal(r.ok, false);
    assert.match(r.reason, /can't prove it started empty/);
    // anyone calling initialize in a later transaction (not the upload's) is still refused (it would not be the set-up proof either)
    assert.match(await raw(alice, [buildDeployOperations(P, bytecode)[1]]), /already holds data from other code/);
  });

  await t.test('a contract uploaded the unsafe way (key keeps its powers) is refused by the page code', async () => {
    const other = await fresh();
    const ops = buildDeployOperations(other.getAddress(), bytecode);
    ops[0].upload_contract.authorizes_upload_contract = false;
    assert.match(await raw(other, ops), /all three 'authorizes' options/, 'initialize refuses it');
    assert.equal(await raw(other, [ops[0]]), 'ok');
    const r = await readDaoContract({ nodeUrl, provider, address: other.getAddress() });
    assert.equal(r.ok, false);
    assert.match(r.reason, /safe way/);
    await assert.rejects(createDao({ provider, nodeUrl, signer: alice, contract: other.getAddress(), network: 'test', form: rules }), /safe way/);
  });

  await t.test('start a vote: only holders of the threshold, with the DAO\'s rules', async () => {
    await assert.rejects(action(carol, { action: 'propose', form: { title: 'No tokens', days: '3' } }), /proposal threshold/);
    await assert.rejects(action(alice, { action: 'propose', form: { title: 'Too long', days: '30' } }), /1 to 14/);
    const r = await action(alice, { action: 'propose', form: { title: 'Fund the website', link: 'https://example.org/plan', days: '3' } });
    assert.equal(r.proposal.id, 1n);
    assert.equal(r.proposal.dao, D);
    assert.equal(r.proposal.proposer, A);
    assert.equal(r.proposal.title, 'Fund the website');
    assert.equal(r.proposal.result, 'voting');
    assert.equal(r.proposal.end - r.proposal.start, 3 * 86_400_000);
    t.diagnostic(`propose used ${r.rcUsed} rc`);
    const p = (args) => buildProposeOperations(S, { dao: String(D), proposer: A, title: 'x', link: '', start_delay_hours: 0, days: 3, ...args });
    assert.match(await raw(alice, await p({ days: 30 })), /outside this DAO's rules/);
    assert.match(await raw(alice, await p({ link: 'http://example.org' })), /https/);
    assert.match(await raw(alice, await p({ title: '' })), /title/);
    assert.match(await raw(alice, await p({ start_delay_hours: 169 })), /at most 7 days/);
    assert.match(await raw(alice, await p({ dao: '99' })), /no DAO with that number/);
    assert.match(await raw(carol, await p({})), /not signed by the proposer/);
  });

  await t.test('vote: tokens are locked, the vote counts them, and it can change while voting is open', async () => {
    const aBefore = await balance(TKN, A);
    const r = await action(alice, { action: 'vote', id: 1n, choice: 'yes', amount: '60' });
    t.diagnostic(`vote (approve + vote) used ${r.rcUsed} rc`);
    assert.equal(await balance(TKN, A), aBefore - 60n * E8);
    assert.equal(await balance(TKN, S), 60n * E8);
    await action(bob, { action: 'vote', id: 1n, choice: 'no', amount: '30' });
    let p = await readProposal({ provider, address: S, dao: D, id: 1n });
    assert.deepEqual([p.yes, p.no, p.abstain, p.voters], [60n * E8, 30n * E8, 0n, 2]);
    await action(bob, { action: 'vote', id: 1n, choice: 'yes', amount: '' });
    p = await readProposal({ provider, address: S, dao: D, id: 1n });
    assert.deepEqual([p.yes, p.no, p.voters], [90n * E8, 0n, 2]);
    await action(bob, { action: 'vote', id: 1n, choice: 'abstain', amount: '10' });
    p = await readProposal({ provider, address: S, dao: D, id: 1n });
    assert.deepEqual([p.yes, p.no, p.abstain, p.voters], [60n * E8, 0n, 40n * E8, 2]);
    assert.deepEqual(await readBallot({ provider, address: S, dao: D, id: 1n, voter: B }), { choice: 'abstain', locked: 40n * E8, weight: 40n * E8 });
    assert.equal(await balance(TKN, S), 100n * E8, 'every counted token is held by the contract');
    await assert.rejects(action(carol, { action: 'vote', id: 1n, choice: 'yes', amount: '' }), /how many tokens to lock/);
    await assert.rejects(action(alice, { action: 'vote', id: 1n, choice: 'maybe', amount: '1' }), /yes, no or abstain/);
  });

  await t.test('refusals: someone else\'s vote, a bad choice, a missing proposal or DAO, too few tokens', async () => {
    const d = String(D);
    assert.match(await raw(alice, await vote(S, D, B, 1n, 1, 1n)), /not signed by the voter|authorized/);
    assert.match(await raw(alice, [await op(S, 'vote', { dao: d, proposal: '1', voter: A, choice: 4, add: '1' })]), /choice must be/);
    assert.match(await raw(alice, [await op(S, 'vote', { dao: d, proposal: '99', voter: A, choice: 1, add: '1' })]), /no proposal/);
    assert.match(await raw(alice, [await op(S, 'vote', { dao: '99', proposal: '1', voter: A, choice: 1, add: '1' })]), /no DAO with that number/);
    assert.match(await raw(carol, [await op(S, 'vote', { dao: d, proposal: '1', voter: C, choice: 1, add: '0' })]), /lock some tokens/);
    assert.match(await raw(carol, await vote(S, D, C, 1n, 1, 5n * E8)), /insufficient|balance|transfer failed/i);
    assert.match(await raw(alice, await buildWithdrawOperations(S, { dao: D, id: 1n, voter: B })), /not signed by the voter/);
    assert.match(await raw(alice, [await op(S, 'withdraw', { dao: d, proposal: '1', voter: C })]), /nothing locked/);
  });

  await t.test('withdraw before the end: the tokens come back and the vote goes', async () => {
    const before = await balance(TKN, B);
    await action(bob, { action: 'withdraw', id: 1n });
    assert.equal(await balance(TKN, B), before + 40n * E8);
    const p = await readProposal({ provider, address: S, dao: D, id: 1n });
    assert.deepEqual([p.yes, p.no, p.abstain, p.voters], [60n * E8, 0n, 0n, 1]);
    assert.deepEqual(await readBallot({ provider, address: S, dao: D, id: 1n, voter: B }), { choice: 'none', locked: 0n, weight: 0n });
    await assert.rejects(action(bob, { action: 'withdraw', id: 1n }), /no tokens locked/);
    await action(bob, { action: 'vote', id: 1n, choice: 'no', amount: '5' });
    assert.equal((await readProposal({ provider, address: S, dao: D, id: 1n })).voters, 2);
  });

  await t.test('two DAOs on the same token stay apart: own numbers, own votes, tokens only go back to their voter', async () => {
    const r2 = await createDao({ provider, nodeUrl, signer: bob, contract: S, network: 'test', form: { ...rules, name: 'Other club', threshold: '0', quorum: '1' } });
    const D2 = r2.dao;
    assert.equal(D2, 2n);
    const act2 = (signer, args) => sendDaoAction({ provider, nodeUrl, signer, contract: S, dao: D2, network: 'test', ...args });
    await act2(carol, { action: 'propose', form: { title: 'Other one', days: '2' } });
    assert.equal((await readProposal({ provider, address: S, dao: D2, id: 1n })).title, 'Other one');
    assert.equal((await readProposal({ provider, address: S, dao: D, id: 1n })).title, 'Fund the website');
    const held = await balance(TKN, S);
    await act2(alice, { action: 'vote', id: 1n, choice: 'no', amount: '7' });
    assert.equal(await balance(TKN, S), held + 7n * E8);
    // the same wallet and proposal number in the other DAO is another ballot
    assert.deepEqual(await readBallot({ provider, address: S, dao: D2, id: 1n, voter: A }), { choice: 'no', locked: 7n * E8, weight: 7n * E8 });
    assert.deepEqual(await readBallot({ provider, address: S, dao: D, id: 1n, voter: A }), { choice: 'yes', locked: 60n * E8, weight: 60n * E8 });
    const p1 = await readProposal({ provider, address: S, dao: D, id: 1n });
    assert.deepEqual([p1.yes, p1.no], [60n * E8, 5n * E8], 'DAO 1 totals did not move');
    // DAO 2 has no proposal 2, and taking DAO 2 tokens back returns only those
    assert.match(await raw(alice, [await op(S, 'vote', { dao: String(D2), proposal: '2', voter: A, choice: 1, add: '1' })]), /no proposal/);
    const aBefore = await balance(TKN, A);
    await act2(alice, { action: 'withdraw', id: 1n });
    assert.equal(await balance(TKN, A), aBefore + 7n * E8);
    assert.equal(await balance(TKN, S), held);
    assert.deepEqual(await readBallot({ provider, address: S, dao: D, id: 1n, voter: A }), { choice: 'yes', locked: 60n * E8, weight: 60n * E8 });
    // a wallet can't withdraw in DAO 2 what it locked in DAO 1
    assert.match(await raw(bob, [await op(S, 'withdraw', { dao: String(D2), proposal: '1', voter: B })]), /nothing locked/);
    assert.deepEqual((await listDaos({ provider, address: S })).map((d) => d.id), [2n, 1n]);
    assert.deepEqual((await listDaos({ provider, address: S, descending: false, limit: 1 })).map((d) => d.name), ['Test club']);
  });

  await t.test('the upload key can\'t move the locked tokens, act as the contract or change its code', async () => {
    const held = await balance(TKN, S);
    const { operation: steal } = await new Contract({ id: TKN, abi: utils.tokenAbi }).functions.transfer({ from: S, to: A, value: String(E8) }, { onlyOperation: true });
    assert.notEqual(await raw(deployer, [steal]), 'ok');
    assert.notEqual(await raw(alice, [steal]), 'ok');
    assert.notEqual(await raw(deployer, buildDeployOperations(S, bytecode)), 'ok');
    assert.equal(await balance(TKN, S), held);
    assert.equal((await readDaoContract({ nodeUrl, provider, address: S })).codeSha256, TEMPLATE_SHA256);
  });

  await t.test('lists: newest first, paged, oldest first, per DAO', async () => {
    await action(alice, { action: 'propose', form: { title: 'Second', days: '1' } });
    await action(bob, { action: 'propose', form: { title: 'Third', days: '1', startDelayHours: '2' } });
    const list = (args) => listProposals({ provider, address: S, dao: D, ...args });
    assert.deepEqual((await list({})).map((p) => p.id), [3n, 2n, 1n]);
    assert.deepEqual((await list({ start: 2n, limit: 1 })).map((p) => p.id), [2n]);
    assert.deepEqual((await list({ descending: false, limit: 2 })).map((p) => p.id), [1n, 2n]);
    assert.deepEqual((await list({ start: 99n, limit: 2 })).map((p) => p.id), [3n, 2n]);
    assert.deepEqual((await listProposals({ provider, address: S, dao: 2n })).map((p) => p.title), ['Other one']);
    const third = await readProposal({ provider, address: S, dao: D, id: 3n });
    assert.equal(third.result, 'not started');
    await assert.rejects(action(alice, { action: 'vote', id: 3n, choice: 'yes', amount: '1' }), /not started/);
    await assert.rejects(readProposal({ provider, address: S, dao: D, id: 99n }), /no proposal/);
  });

  // TEST ONLY build with a fast clock (an hour = 1 s, a day = 24 s, so votes stay locked 24 s after the end), so
  // votes end during the test; its late-vote window is 12 s and the end moves at most 6 s past the first end.
  const headTime = async () => Number((await provider.getHeadInfo()).head_block_time);
  const waitUntil = async (ms) => { while (await headTime() < ms) await sleep(1000); };
  const HOLD = 24_000;
  const fastKey = await fresh();
  const F = fastKey.getAddress();
  let fastUploaded = false;
  const fastContract = async () => {
    if (!fastUploaded) {
      const fast = buildFastDao();
      assert.notEqual(createHash('sha256').update(fast).digest('hex'), TEMPLATE_SHA256);
      assert.equal(await raw(fastKey, buildDeployOperations(F, fast)), 'ok');
      assert.equal((await readDaoContract({ nodeUrl, provider, address: F })).ok, false, 'the page code never accepts the test build');
      fastUploaded = true;
    }
    return F;
  };

  await t.test('results at the end (fast-clock test build): passed, rejected at the exact edge, turnout too low', async () => {
    await fastContract();
    const FD = await rawCreate(F, alice, { name: 'Fast', pass_bps: 6667 });
    const propose = async (title, delay = 0) => {
      assert.equal(await raw(alice, await buildProposeOperations(F, { dao: String(FD), proposer: A, title, link: '', start_delay_hours: delay, days: 2 })), 'ok');
      return (await listProposals({ provider, address: F, dao: FD, limit: 1 }))[0].id;
    };
    const later = await propose('Starts later', 20);
    assert.match(await raw(alice, await vote(F, FD, A, later, 1, E8)), /not started/);
    const edge = await propose('Edge');
    const pass = await propose('Pass');
    const low = await propose('Low');
    for (const [id, who, signer, choice, n] of [[edge, A, alice, 1, 40n], [edge, B, bob, 2, 20n], [pass, A, alice, 1, 41n], [pass, B, bob, 2, 20n], [low, A, alice, 1, 10n]]) {
      assert.equal(await raw(signer, await vote(F, FD, who, id, choice, n * E8)), 'ok');
    }
    const read = (id) => readProposal({ provider, address: F, dao: FD, id });
    assert.equal((await read(edge)).result, 'voting');
    const end = (await read(low)).end;
    while (Number((await provider.getHeadInfo()).head_block_time) < end + 1000) await sleep(2000);
    const result = async (id) => (await read(id)).result;
    assert.equal(await result(edge), 'rejected');
    assert.equal(await result(pass), 'passed');
    assert.equal(await result(low), 'turnout too low');
    assert.match(await raw(alice, await vote(F, FD, A, pass, 1, E8)), /voting has ended/);
    assert.match(await raw(carol, await buildWithdrawOperations(F, { dao: FD, id: pass, voter: A })), /locked for 24 hours after voting ends/);
    await waitUntil(end + HOLD + 1000);
    const aBefore = await balance(TKN, A);
    const cBefore = await balance(TKN, C);
    assert.equal(await raw(carol, await buildWithdrawOperations(F, { dao: FD, id: pass, voter: A })), 'ok');
    assert.equal(await balance(TKN, A), aBefore + 41n * E8);
    assert.equal(await balance(TKN, C), cBefore);
    assert.deepEqual(await readBallot({ provider, address: F, dao: FD, id: pass, voter: A }), { choice: 'yes', locked: 0n, weight: 41n * E8 });
    assert.equal(await result(pass), 'passed');
    assert.match(await raw(carol, await buildWithdrawOperations(F, { dao: FD, id: pass, voter: A })), /nothing locked/);
    for (const [id, who] of [[edge, A], [edge, B], [pass, B], [low, A]]) assert.equal(await raw(carol, await buildWithdrawOperations(F, { dao: FD, id, voter: who })), 'ok');
    assert.equal(await balance(TKN, F), 0n, 'every locked token went back');
    assert.equal(await result(edge), 'rejected');
  });

  await t.test('late votes (fast-clock test build): a last-minute change adds time, the big yes can\'t leave, bought votes stay locked, and the limit holds', async () => {
    await fastContract();
    const LD = await rawCreate(F, alice, { name: 'Late' });
    const propose = async (title) => {
      assert.equal(await raw(alice, await buildProposeOperations(F, { dao: String(LD), proposer: A, title, link: '', start_delay_hours: 0, days: 1 })), 'ok');
      return (await listProposals({ provider, address: F, dao: LD, limit: 1 }))[0].id;
    };
    const read = (id) => readProposal({ provider, address: F, dao: LD, id });

    // 1. a big yes, then a NO bought in the last window turns it to rejected: the end moves, the other side gets time
    const one = await propose('Late flip');
    assert.equal(await raw(alice, await vote(F, LD, A, one, 1, 60n * E8)), 'ok');
    const first = await read(one);
    assert.equal(first.firstEnd, first.end);
    await waitUntil(first.end - 11_000);
    assert.match(await raw(alice, await buildWithdrawOperations(F, { dao: LD, id: one, voter: A })), /last hour of a vote/, 'the big yes can\'t leave in the last window');
    assert.equal(await raw(bob, await vote(F, LD, B, one, 2, 100n * E8)), 'ok');
    const flipped = await read(one);
    assert.ok(flipped.end > first.end, 'the end moved');
    assert.equal(flipped.firstEnd, first.end, 'the first end is kept');
    assert.match(describeProposal(flipped, { quorum: 50n * E8 }, null, await headTime()).status, /Voting got longer/);
    assert.match(await raw(bob, await buildWithdrawOperations(F, { dao: LD, id: one, voter: B })), /last hour of a vote/, 'the bought NO can\'t leave either');
    // a vote that does not change the result leaves the end alone
    assert.equal(await raw(bob, await vote(F, LD, B, one, 2, E8)), 'ok');
    assert.equal((await read(one)).end, flipped.end);
    await waitUntil(flipped.end + 1000);
    assert.equal((await read(one)).result, 'rejected');
    assert.match(await raw(bob, await buildWithdrawOperations(F, { dao: LD, id: one, voter: B })), /locked for 24 hours after voting ends/, 'bought votes can\'t be sold right after');
    await waitUntil(flipped.end + HOLD + 1000);
    for (const [who, s] of [[B, bob], [A, alice]]) assert.equal(await raw(s, await buildWithdrawOperations(F, { dao: LD, id: one, voter: who })), 'ok');

    // 2. near the limit: a change INTO passing that could not leave NO a full window is refused; one that changes nothing is taken
    const two = await propose('At the limit');
    assert.equal(await raw(alice, await vote(F, LD, A, two, 1, 60n * E8)), 'ok');
    const p2 = await read(two);
    await waitUntil(p2.end - 11_000);
    assert.equal(await raw(bob, await vote(F, LD, B, two, 2, 100n * E8)), 'ok', 'flips to rejected and moves the end');
    const now2 = await read(two);
    assert.ok(now2.end > p2.end, 'the end moved');
    // from here a change would need the end past the limit (first end + 6 s), so flipping it back is refused
    await waitUntil(p2.firstEnd - 4_000);
    assert.ok(await headTime() < now2.end, 'still voting');
    assert.match(await raw(alice, await vote(F, LD, A, two, 1, 100n * E8)), /makes it pass this late is refused/, 'a change INTO passing past the limit is refused');
    assert.equal(await raw(alice, await vote(F, LD, A, two, 1, E8)), 'ok', 'a vote that changes nothing is still taken');
    await waitUntil(now2.end + 1000);
    assert.equal((await read(two)).result, 'rejected');
    assert.ok(now2.end <= p2.firstEnd + 6_000, 'never past the limit');
    await waitUntil(now2.end + HOLD + 1000);
    for (const [who, s] of [[B, bob], [A, alice]]) assert.equal(await raw(s, await buildWithdrawOperations(F, { dao: LD, id: two, voter: who })), 'ok');

    // 3. from the passing side: a late pass, then a NO past the limit is taken (NO always gets to answer), the end stops at the limit
    const three = await propose('Answer a late pass');
    assert.equal(await raw(alice, await vote(F, LD, A, three, 1, 60n * E8)), 'ok');
    assert.equal(await raw(bob, await vote(F, LD, B, three, 2, 100n * E8)), 'ok', 'rejected before the last window');
    const p3 = await read(three);
    await waitUntil(p3.end - 11_000);
    assert.equal(await raw(alice, await vote(F, LD, A, three, 1, 200n * E8)), 'ok', 'a late pass, still inside the limit');
    const passed = await read(three);
    assert.ok(passed.end > p3.end, 'the end moved');
    await waitUntil(p3.firstEnd - 4_000);
    assert.ok(await headTime() < passed.end, 'still voting');
    assert.equal(await raw(bob, await vote(F, LD, B, three, 2, 300n * E8)), 'ok', 'NO answers even though the end can\'t give a full window any more');
    const answered = await read(three);
    assert.equal(answered.end, p3.firstEnd + 6_000, 'the end goes to the limit, never past it');
    await waitUntil(answered.end + 1000);
    assert.equal((await read(three)).result, 'rejected');
    await waitUntil(answered.end + HOLD + 1000);
    for (const [who, s] of [[B, bob], [A, alice]]) assert.equal(await raw(s, await buildWithdrawOperations(F, { dao: LD, id: three, voter: who })), 'ok');
  });

  await t.test('a 100% DAO (fast-clock test build): passes when nobody votes no, rejected by a single no', async () => {
    await fastContract();
    const U = await rawCreate(F, bob, { name: 'All', pass_bps: 10000 });
    const ids = [];
    for (const title of ['All yes', 'One no']) {
      assert.equal(await raw(alice, await buildProposeOperations(F, { dao: String(U), proposer: A, title, link: '', start_delay_hours: 0, days: 2 })), 'ok');
      ids.push((await listProposals({ provider, address: F, dao: U, limit: 1 }))[0].id);
    }
    assert.equal(await raw(alice, await vote(F, U, A, ids[0], 1, 60n * E8)), 'ok');
    assert.equal(await raw(bob, await vote(F, U, B, ids[0], 3, E8)), 'ok');
    assert.equal(await raw(alice, await vote(F, U, A, ids[1], 1, 60n * E8)), 'ok');
    assert.equal(await raw(bob, await vote(F, U, B, ids[1], 2, 1n)), 'ok');
    const end = (await readProposal({ provider, address: F, dao: U, id: ids[1] })).end;
    while (Number((await provider.getHeadInfo()).head_block_time) < end + 1000) await sleep(2000);
    assert.equal((await readProposal({ provider, address: F, dao: U, id: ids[0] })).result, 'passed');
    assert.equal((await readProposal({ provider, address: F, dao: U, id: ids[1] })).result, 'rejected');
    await waitUntil(end + HOLD + 1000);
    for (const id of ids) for (const [who, s] of [[A, alice], [B, bob]]) assert.equal(await raw(s, await buildWithdrawOperations(F, { dao: U, id, voter: who })), 'ok');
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
    assert.equal(await raw(carol, await vote(S, D, T, 1n, 1, 20n * E8)), 'ok');
    const held = await balance(TKN, S);
    const w = await op(S, 'withdraw', { dao: String(D), proposal: '1', voter: T });
    const arm = (await wallet.functions.arm({ target: S, entry: w.call_contract.entry_point, args: w.call_contract.args }, { onlyOperation: true })).operation;
    const result = await raw(carol, [arm, w]);
    const last = Number((await wallet.functions.get_last_code({})).result?.value ?? 0);
    if (result === 'ok') {
      assert.notEqual(last, 0, 'the call back into withdraw was refused');
      assert.notEqual(last, 99, 'the wallet really tried to call back');
      assert.equal(await balance(TKN, T), 50n * E8, 'paid back once');
      assert.equal(await balance(TKN, S), held - 20n * E8, 'other voters\' tokens are all still there');
    } else {
      assert.match(result, /busy/);
      assert.equal(await balance(TKN, T), 30n * E8);
      assert.equal(await balance(TKN, S), held, 'nothing left the contract');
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
    const before = await readProposal({ provider, address: S, dao: D, id: 1n });
    const v = await op(S, 'vote', { dao: String(D), proposal: '1', voter: T, choice: 1, add: String(1000n * E8) });
    const arm = (await wallet.functions.arm({ target: S, entry: v.call_contract.entry_point, args: v.call_contract.args }, { onlyOperation: true })).operation;
    // any call that asks the wallet's authority triggers it: here an approve from the wallet
    const trigger = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: T, spender: C, value: '1' }, { onlyOperation: true })).operation;
    const result = await raw(carol, [arm, trigger]);
    const last = Number((await wallet.functions.get_last_code({})).result?.value ?? 0);
    t.diagnostic(`caught failed vote: ${result === 'ok' ? `caller went on (inner code ${last})` : `whole transaction reverted: ${result.slice(0, 120)}`}`);
    if (result === 'ok') assert.ok(last !== 0 && last !== 99, 'the inner vote really ran and failed');
    const after = await readProposal({ provider, address: S, dao: D, id: 1n });
    assert.deepEqual([after.yes, after.no, after.abstain, after.voters], [before.yes, before.no, before.abstain, before.voters]);
    assert.deepEqual(await readBallot({ provider, address: S, dao: D, id: 1n, voter: T }), { choice: 'none', locked: 0n, weight: 0n });
    // the lock is free: an honest vote still works
    await action(alice, { action: 'vote', id: 1n, choice: 'yes', amount: '1' });
    assert.equal((await readProposal({ provider, address: S, dao: D, id: 1n })).yes, before.yes + E8);
  });

  // Audit AB-001: Koinos keeps a called contract's writes when it ends in a failure its caller ignores
  // (tools/local-chain/e2e/ignored-failure.e2e.js). Both routes the audit named must leave every DAO usable.
  for (const [how, name] of [[1, 'a voter contract whose authorize() fails'], [2, 'a voter contract whose authorize() calls vote itself']]) {
    await t.test(`attack (AB-001): ${name}, called by a contract that ignores the failure, can't leave the DAOs busy`, async () => {
      const X = await deployTest('ignore-fail', IGNORE_FAIL_ABI, { authorizes_call_contract: true });
      await chain.fund(X, { koin: '10', token: '5' });
      const x = new Contract({ id: X, abi: IGNORE_FAIL_ABI, provider });
      const v = await op(S, 'vote', { dao: String(D), proposal: '1', voter: X, choice: 1, add: String(E8) });
      const inner = how === 2 ? v.call_contract : { contract_id: S, entry_point: 0, args: '' };
      assert.equal(await raw(carol, [(await x.functions.set_authorize({ how, target: S, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation]), 'ok');
      const before = await readProposal({ provider, address: S, dao: D, id: 1n });
      const ignoring = (await x.functions.call_ignore({ target: S, entry: v.call_contract.entry_point, args: v.call_contract.args }, { onlyOperation: true })).operation;
      const result = await raw(carol, [ignoring]);
      t.diagnostic(`AB-001 route ${how}: ${result === 'ok' ? 'the caller went on' : `whole transaction reverted: ${result.slice(0, 120)}`}`);
      const after = await readProposal({ provider, address: S, dao: D, id: 1n });
      // counted only what X really locked (its authorize said yes in route 2, so its own vote may stand)
      const b = await readBallot({ provider, address: S, dao: D, id: 1n, voter: X });
      assert.equal(after.yes - before.yes, b.weight);
      assert.deepEqual([after.no, after.abstain, after.voters], [before.no, before.abstain, before.voters + (b.locked > 0n ? 1 : 0)]);
      assert.ok(b.locked === 0n || b.locked === E8, `locked ${b.locked}`);
      // the next transaction works: the lock was never stuck
      await action(alice, { action: 'vote', id: 1n, choice: 'yes', amount: '1' });
      assert.equal((await readProposal({ provider, address: S, dao: D, id: 1n })).yes, after.yes + E8);
    });
  }

  await t.test('attack: a token that keeps a fee on transfers can\'t back votes, and its DAO can\'t touch other DAOs\' tokens', async () => {
    const FEE = await deployTest('fee-token', FEE_TOKEN_ABI);
    const fee = new Contract({ id: FEE, abi: FEE_TOKEN_ABI, provider });
    assert.equal(await raw(alice, [(await fee.functions.mint({ to: A, value: String(100n * E8) }, { onlyOperation: true })).operation]), 'ok');
    const held = await balance(TKN, S);
    const G = await rawCreate(S, alice, { token: FEE });
    assert.equal(await raw(alice, await buildProposeOperations(S, { dao: String(G), proposer: A, title: 'Fee', link: '', start_delay_hours: 0, days: 1 })), 'ok');
    const v = await buildVoteOperations(S, { dao: G, id: 1n, voter: A, choice: 1, add: 10n * E8, token: FEE, approve: false });
    assert.match(await raw(alice, v), /did not deliver the full amount/);
    assert.equal((await readProposal({ provider, address: S, dao: G, id: 1n })).yes, 0n);
    assert.equal(await balance(TKN, S), held, 'the other DAOs\' tokens are untouched');
  });

  await t.test('attack: a DAO on an evil token can\'t move another DAO\'s tokens or call back in, even from inside its own transfer', async () => {
    const EV = await deployTest('evil-token', EVIL_TOKEN_ABI);
    const evil = new Contract({ id: EV, abi: EVIL_TOKEN_ABI, provider });
    const mallory = await fresh('100');
    const M = mallory.getAddress();
    assert.equal(await raw(mallory, [(await evil.functions.mint({ to: M, value: String(100n * E8) }, { onlyOperation: true })).operation]), 'ok');
    const G = await rawCreate(S, mallory, { token: EV });
    assert.equal(await raw(mallory, await buildProposeOperations(S, { dao: String(G), proposer: M, title: 'Evil', link: '', start_delay_hours: 0, days: 1 })), 'ok');
    const held = await balance(TKN, S);
    assert.ok(held > 0n, 'other DAOs have TKN locked in the contract');
    const before1 = await readProposal({ provider, address: S, dao: D, id: 1n });
    // 1: move TKN out of the shared contract to mallory; 2: call back into the DAO contract (withdraw alice's DAO 1 vote)
    const steal = (await new Contract({ id: TKN, abi: utils.tokenAbi }).functions.transfer({ from: S, to: M, value: String(held) }, { onlyOperation: true })).operation.call_contract;
    const back = (await op(S, 'withdraw', { dao: String(D), proposal: '1', voter: A })).call_contract;
    const arm = (await evil.functions.arm({
      target1: utils.encodeBase64url(utils.decodeBase58(TKN)), entry1: steal.entry_point, args1: steal.args,
      target2: utils.encodeBase64url(utils.decodeBase58(S)), entry2: back.entry_point, args2: back.args,
    }, { onlyOperation: true })).operation;
    assert.equal(await raw(mallory, [arm]), 'ok');
    // mallory votes in the evil DAO: the DAO contract calls EV.transfer, which then tries both calls
    const v = await buildVoteOperations(S, { dao: G, id: 1n, voter: M, choice: 1, add: 10n * E8, token: EV, approve: false });
    const result = await raw(mallory, v);
    const codes = (await evil.functions.get_results({})).result ?? {};
    t.diagnostic(`evil token vote: ${result === 'ok' ? `went on; inner calls ${codes.first}, ${codes.second}` : `whole transaction reverted: ${result.slice(0, 120)}`}`);
    if (result === 'ok') {
      assert.equal(codes.first, 2, 'moving TKN out of the shared contract was refused');
      assert.equal(codes.second, 2, 'calling back into the DAO contract was refused');
    } else {
      assert.match(result, /not authorized|authorize/, 'TKN refused to move the shared contract\'s tokens');
    }
    // the call back into the DAO contract on its own: refused too (the lock is taken)
    const armBack = async (target, c) => (await evil.functions.arm({
      target1: target ? utils.encodeBase64url(utils.decodeBase58(target)) : '', entry1: c?.entry_point ?? 0, args1: c?.args ?? '', target2: '', entry2: 0, args2: '',
    }, { onlyOperation: true })).operation;
    assert.equal(await raw(mallory, [await armBack(S, back)]), 'ok');
    const result2 = await raw(mallory, v);
    const codes2 = (await evil.functions.get_results({})).result ?? {};
    t.diagnostic(`evil token calling back in: ${result2 === 'ok' ? `went on; inner call ${codes2.first}` : `whole transaction reverted: ${result2.slice(0, 120)}`}`);
    if (result2 === 'ok') assert.equal(codes2.first, 2);
    else assert.match(result2, /busy|not signed|directly/);
    assert.equal(await balance(TKN, S), held, 'every TKN of the other DAOs is still there');
    assert.equal(await balance(TKN, M), 0n);
    const after1 = await readProposal({ provider, address: S, dao: D, id: 1n });
    assert.deepEqual([after1.yes, after1.no, after1.abstain, after1.voters], [before1.yes, before1.no, before1.abstain, before1.voters]);
    assert.equal((await readBallot({ provider, address: S, dao: D, id: 1n, voter: A })).locked > 0n, true, 'alice\'s DAO 1 tokens are still locked for her');
    // unarmed, the evil token votes in its own DAO, and that DAO's count is all it ever changes
    assert.equal(await raw(mallory, [await armBack('', null)]), 'ok');
    const was = (await readProposal({ provider, address: S, dao: G, id: 1n })).yes;
    assert.equal(await raw(mallory, v), 'ok');
    assert.equal((await readProposal({ provider, address: S, dao: G, id: 1n })).yes, was + 10n * E8);
    assert.equal(await balance(TKN, S), held);
  });

  await t.test('attack: a contract the voter called for something else can\'t vote, withdraw, propose or make a DAO for them', async () => {
    const R = await deployTest('relay', RELAY_ABI);
    const relay = async (inner) => (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: S, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
    const relayed = async (fn, args) => relay((await op(S, fn, args)).call_contract);
    assert.equal(await raw(alice, [await relayed('get_info', {})]), 'ok', 'the relay works for calls that need nobody\'s signature');
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: A, spender: S, value: String(E8) }, { onlyOperation: true })).operation;
    const voteOp = (await vote(S, D, A, 1n, 1, E8)).at(-1).call_contract;
    assert.match(await raw(alice, [ap, await relay(voteOp)]), /must call this directly/);
    await action(alice, { action: 'vote', id: 1n, choice: 'yes', amount: '1' }); // a direct vote still works
    assert.match(await raw(alice, [await relayed('withdraw', { dao: String(D), proposal: '1', voter: A })]), /must call this directly/);
    assert.match(await raw(alice, [await relayed('propose', { dao: String(D), proposer: A, title: 'x', link: '', start_delay_hours: 0, days: 3 })]), /must call this directly/);
    assert.match(await raw(alice, [await relay((await buildCreateOperations(S, createArgs(A)))[0].call_contract)]), /must call this directly/);
  });

  await t.test('allowances: an upload account that sent anything is refused, and a contract whose address gave one gets no votes', async () => {
    const key = await fresh();
    const K = key.getAddress();
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: K, spender: C, value: String(1000n * E8) }, { onlyOperation: true })).operation;
    assert.equal(await raw(key, [ap]), 'ok');
    await assert.rejects(deployDaoContract({ provider, nodeUrl, signer: key, bytecode, network: 'test' }), /already sent transactions/);
    // uploaded anyway, by hand: the page code then refuses to lock votes in it
    assert.equal(await raw(key, buildDeployOperations(K, bytecode)), 'ok');
    assert.equal((await readDaoContract({ nodeUrl, provider, address: K })).ok, true);
    const made = await createDao({ provider, nodeUrl, signer: alice, contract: K, network: 'test', form: { ...rules, threshold: '0' } });
    await sendDaoAction({ provider, nodeUrl, signer: alice, contract: K, dao: made.dao, network: 'test', action: 'propose', form: { title: 'Trap', days: '1' } });
    await assert.rejects(sendDaoAction({ provider, nodeUrl, signer: bob, contract: K, dao: made.dao, network: 'test', action: 'vote', id: 1n, choice: 'yes', amount: '5' }), /permission to move its tokens/);
  });

  // Audit 2026-12-08: a DAO on real KOIN. KOIN can only move as far as its sender's Mana allows, so check the
  // contract can always send locked KOIN back (it never pays for anything, so its Mana stays whole), before and
  // after the end, and that a voter who locks almost everything can still pay to take it back.
  await t.test('a DAO on KOIN: lock almost a whole balance, take it back before the end; after the end anyone returns it', async () => {
    const KOIN = info.koin.address;
    const kBal = (who) => balance(KOIN, who);
    const dave = await fresh('50');
    const DV = dave.getAddress();
    const made = await createDao({ provider, nodeUrl, signer: dave, contract: S, network: 'test', form: { name: 'KOIN club', token: KOIN, threshold: '0', quorum: '1', minDays: '1', maxDays: '14', passPercent: '50' } });
    const K = made.dao;
    const actK = (signer, args) => sendDaoAction({ provider, nodeUrl, signer, contract: S, dao: K, network: 'test', ...args });
    await actK(dave, { action: 'propose', form: { title: 'KOIN vote', days: '1' } });
    const sBefore = await kBal(S);
    const have = await kBal(DV);
    const lock = have - E8; // keep 1 KOIN free to pay for taking it back
    await actK(dave, { action: 'vote', id: 1n, choice: 'yes', amount: (Number(lock) / 1e8).toFixed(8) });
    assert.equal(await kBal(S), sBefore + lock, 'the contract holds exactly the locked KOIN');
    assert.equal((await readProposal({ provider, address: S, dao: K, id: 1n })).yes, lock);
    await actK(dave, { action: 'withdraw', id: 1n });
    assert.equal(await kBal(S), sBefore, 'every locked KOIN went back');
    assert.ok(await kBal(DV) > have - E8, 'only the Mana of the two transactions was used, nothing was lost');
    // after the end (fast-clock test build): the voter takes theirs back, and a stranger returns another voter's
    await fastContract();
    const FK = await rawCreate(F, dave, { token: KOIN, quorum: String(E8) });
    assert.equal(await raw(dave, await buildProposeOperations(F, { dao: String(FK), proposer: DV, title: 'Ends', link: '', start_delay_hours: 0, days: 2 })), 'ok');
    const erin = await fresh('20');
    const ER = erin.getAddress();
    const { approve } = await readTokenMeta(nodeUrl, provider, KOIN);
    const kVote = async (signer, who, add) => raw(signer, await buildVoteOperations(F, { dao: FK, id: 1n, voter: who, choice: 1, add, token: KOIN, approve }));
    const fBefore = await kBal(F);
    assert.equal(await kVote(dave, DV, 10n * E8), 'ok');
    assert.equal(await kVote(erin, ER, 15n * E8), 'ok');
    assert.equal(await kBal(F), fBefore + 25n * E8);
    const end = (await readProposal({ provider, address: F, dao: FK, id: 1n })).end;
    while (Number((await provider.getHeadInfo()).head_block_time) < end + 1000) await sleep(2000);
    assert.equal((await readProposal({ provider, address: F, dao: FK, id: 1n })).result, 'passed');
    await waitUntil(end + HOLD + 1000);
    const eBefore = await kBal(ER);
    assert.equal(await raw(dave, await buildWithdrawOperations(F, { dao: FK, id: 1n, voter: DV })), 'ok');
    assert.equal(await raw(carol, await buildWithdrawOperations(F, { dao: FK, id: 1n, voter: ER })), 'ok', 'a stranger returns erin\'s KOIN');
    assert.equal(await kBal(ER), eBefore + 15n * E8, 'erin got all of it back and paid nothing');
    assert.equal(await kBal(F), fBefore, 'every locked KOIN went back');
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
    // its own DAO in the same shared contract, next to the others
    const otherHeld = await balance(TKN, S);
    const D2 = (await createDao({ provider, nodeUrl, signer: carol, contract: S, network: 'test', form: { name: 'Max club', token: MAXV, threshold: '0', quorum: '1', minDays: '1', maxDays: '14', passPercent: '50' } })).dao;
    assert.equal(await raw(alice, await buildProposeOperations(S, { dao: String(D2), proposer: A, title: 'Everything', link: '', start_delay_hours: 0, days: 3 })), 'ok');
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
        r = await raw(s, await buildVoteOperations(S, { dao: D2, id: 1n, voter: who, choice, add, token: MAXV, approve: true }));
        ok = choice >= 1 && choice <= 3 && add <= bal.get(who) && b.locked + add > 0n;
        if (ok) { bal.set(who, bal.get(who) - add); b.locked += add; b.choice = choice; }
      } else {
        r = await raw(s, await buildWithdrawOperations(S, { dao: D2, id: 1n, voter: who }));
        ok = b.locked > 0n;
        if (ok) { bal.set(who, bal.get(who) + b.locked); b.locked = 0n; b.choice = 0; }
      }
      if (ok) { assert.equal(r, 'ok', `step ${i}`); tally.passed++; } else { assert.notEqual(r, 'ok', `step ${i} should be refused`); assert.doesNotMatch(r, /mana|nonce|rc_limit|rc limit|timeout/i, `step ${i}: refused for an unrelated reason`); tally.refused++; }
      if (i % 8 === 7) {
        const p = await readProposal({ provider, address: S, dao: D2, id: 1n });
        const want = totals();
        assert.deepEqual([p.yes, p.no, p.abstain, Number(p.voters)], [want.yes, want.no, want.abstain, want.voters], `step ${i}: totals`);
        for (const [w, v] of bal) assert.equal(await balance(MAXV, w), v, `step ${i}: balance of ${w}`);
      }
    }
    tt.diagnostic(`random steps: ${tally.passed} went through, ${tally.refused} refused as the model said`);
    assert.ok(tally.passed > 0 && tally.refused > 0);
    // Every token that will ever exist, locked on one proposal: the totals reach exactly 2^64-1 and still read.
    for (const [w, s] of Object.entries(people)) {
      if (bal.get(w) > 0n || ballots.get(w).locked === 0n) assert.equal(await raw(s, await buildVoteOperations(S, { dao: D2, id: 1n, voter: w, choice: rng.pick([1, 2, 3]), add: bal.get(w), token: MAXV, approve: true })), 'ok');
    }
    const p = await readProposal({ provider, address: S, dao: D2, id: 1n });
    assert.equal(p.yes + p.no + p.abstain, U64_MAX);
    assert.equal(await balance(MAXV, S), U64_MAX);
    // Everyone takes their tokens back before the end: the totals go back to zero, nothing is stuck.
    for (const [w, s] of Object.entries(people)) assert.equal(await raw(s, await buildWithdrawOperations(S, { dao: D2, id: 1n, voter: w })), 'ok');
    const q = await readProposal({ provider, address: S, dao: D2, id: 1n });
    assert.deepEqual([q.yes, q.no, q.abstain, Number(q.voters)], [0n, 0n, 0n, 0]);
    assert.equal(await balance(MAXV, S), 0n);
    assert.equal(await balance(TKN, S), otherHeld, 'the other DAOs\' tokens never moved');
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
    const newKey = await chain.newAccount({ koin: '0', token: '0' }); // the main wallet pays its set-up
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

    // 1. upload the shared contract from a new account, then make a DAO in it
    const { page, errors } = await openPage([{ name: 'Main', address: A }, { name: 'New', address: NEW }]);
    await page.goto(`${base}/dao-voting/?steps=all&rpc=${encodeURIComponent(nodeUrl)}`);
    assert.equal(await page.locator('.tool-side h2').first().textContent(), 'What it is');
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelectorAll('#deploy-account option').length >= 3);
    await page.selectOption('#wallet', A);
    await page.click('summary:has-text("Put the shared DAO contract")');
    await page.selectOption('#deploy-account', NEW);
    assert.equal(await page.inputValue('#setup-payer'), A, 'the main wallet is picked to pay the Mana');
    await page.waitForFunction(() => /Needs about [\d.]+ Mana\. This wallet has [\d.,]+: enough/.test(document.getElementById('setup-cost').textContent), null, { timeout: 30_000 });
    await page.check('#deploy-confirm');
    await page.click('#deploy');
    await waitFor(page, 'deploy-status', /Done: the shared DAO contract is at/);
    assert.equal(await page.inputValue('#dao-contract'), NEW);
    assert.equal(await chain.balanceOf(chain.koin, NEW), 0n, 'no KOIN was stranded in the new contract');
    assert.equal(await page.locator('h3', { hasText: '2. Make a new DAO' }).count(), 1, 'making a DAO is its own step, near the top');
    await page.fill('#new-name', '<b>Page club</b>');
    await page.fill('#new-token', TKN);
    await page.click('#more-rules > summary');
    await page.fill('#new-threshold', '1');
    await page.fill('#new-quorum', '10');
    await page.fill('#new-min', '1');
    await page.fill('#new-max', '7');
    await page.fill('#new-pass', '60');
    await page.click('#create');
    await waitFor(page, 'create-status', /Read the rules/);
    assert.match(await page.textContent('#create-review'), /more than 60% of yes \+ no/);
    await page.click('#create');
    await waitFor(page, 'create-status', /Done: your DAO is number 1/);
    assert.equal(await page.inputValue('#dao'), '1');
    await waitFor(page, 'rules', /nobody can change/);
    // names are shown as text, never as HTML
    assert.equal(await page.locator('#rules b').count(), 0);
    assert.match(await page.textContent('#rules'), /<b>Page club<\/b>/);
    // All DAOs lists it
    await page.click('#list-daos');
    await page.waitForFunction(() => document.querySelectorAll('#dao-list button').length === 1);
    assert.match(await page.textContent('#dao-list'), new RegExp(`Token: ${TKN}[\\s\\S]*Made by: ${A}`));
    await page.click('#dao-list button');
    await waitFor(page, 'rules', /DAO 1/);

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
    assert.match(link, new RegExp(`contract=${NEW}`));
    assert.match(link, /dao=1/);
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
    const p = await readProposal({ provider, address: NEW, dao: 1n, id: 1n });
    assert.deepEqual([p.yes, p.no, p.voters], [0n, 3n * E8, 1]);
    assert.deepEqual(voter.errors, []);
  });
});
