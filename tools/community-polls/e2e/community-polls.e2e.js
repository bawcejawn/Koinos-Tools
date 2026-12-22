// Community polls on a real local chain in Docker: made and used through the same code the web page uses (set up,
// questions, thumbs up and down, token-weighted votes and recounts, owner hand-over), every refusal the contract
// promises, the two-key upgrade (with a TEST ONLY short-window build), attacks, and the page.
// Never touches mainnet. Not part of "npm test". Run it with:
//   npm run test:community-polls   (needs Docker; builds the contract first)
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
import { RELAY_ABI } from '../../escrow/e2e/contracts/relay/abi.js';
import { REENTER_WALLET_ABI } from '../../escrow/e2e/contracts/reenter-wallet/abi.js';
import { createReader } from '../../kit/src/chain-read.js';
import { POLLS_ABI } from '../src/abi.js';
import { countAgain } from '../src/recount.js';
import { buildAttackContract, buildShortWindowPoll } from './build-test-contracts.js';
import {
  NEW_POLLS_ON_MAINNET, RESULTS_NOTE, TEMPLATE_SHA256, buildDeployOperations, buildOpenOperations, buildVoteOperations, deployPoll, listItems, readItem, readPoll, readVote,
  sendPollAction,
} from '../src/polls.js';

const PROJECT = 'koinos-tools-community-polls-test';
const RPC_PORT = 8540;
const WASM = new URL('../contract/build/community-polls.wasm', import.meta.url);
const E8 = 10n ** 8n;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('community polls on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:polls-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the page offers', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'community-polls-test-'));
  // started 3 days in the past, so the upgrade test can skip the 24-hour notice (AB-034)
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, timeOffsetMs: -3 * 86_400_000, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const TKN = info.testToken.address;

  const pollKey = await chain.newAccount({ koin: '500', token: '0' });
  const P = pollKey.getAddress();
  const owner = await chain.newAccount({ koin: '1000', token: '0' });
  const alice = await chain.newAccount({ koin: '1000', token: '1000' });
  const bob = await chain.newAccount({ koin: '1000', token: '10' });
  const carol = await chain.newAccount({ koin: '1000', token: '0' });
  const O = owner.getAddress();
  const A = alice.getAddress();
  const B = bob.getAddress();
  const C = carol.getAddress();
  for (const s of [pollKey, owner, alice, bob, carol]) s.provider = provider;

  const token = new Contract({ id: TKN, abi: utils.tokenAbi, provider });
  const pollC = (address) => new Contract({ id: address, abi: POLLS_ABI, provider });
  const op = async (address, fn, args = {}) => (await pollC(address).functions[fn](args, { onlyOperation: true })).operation;
  // Sends raw operations (for the refusals the page itself would never build). Resolves with 'ok' or the revert text.
  const raw = async (signer, ops, { cosigners = [], payer } = {}) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '300000000', ...(payer ? { payer } : {}) } });
    for (const o of ops) await tx.pushOperation(o);
    try {
      await tx.prepare();
      await signer.signTransaction(tx.transaction);
      for (const c of cosigners) await c.signTransaction(tx.transaction);
      const r = await provider.sendTransaction(tx.transaction);
      if (r?.receipt?.reverted) return `reverted: ${(r.receipt.logs ?? []).join('; ')}`;
      await provider.wait(tx.transaction.id, 'byBlock', 60_000);
      return 'ok';
    } catch (e) {
      return String(e.message);
    }
  };
  const transfer = async (from, to, value) => assert.equal(await raw(from, [(await token.functions.transfer({ from: from.getAddress(), to, value: String(value) }, { onlyOperation: true })).operation]), 'ok');
  const act = (signer, args, poll = P) => sendPollAction({ provider, nodeUrl, signer, poll, network: 'test', ...args });

  await t.test('set up paid by another wallet: the new account needs no KOIN and none is stranded', async () => {
    const fresh = await chain.newAccount({ koin: '0', token: '0' });
    fresh.provider = provider;
    const koinOf = async (a) => BigInt((await new Contract({ id: info.koin.address, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: a })).result?.value ?? '0');
    const before = await koinOf(alice.getAddress());
    // Without a paying wallet, an account with no KOIN can't set anything up: nothing is sent.
    await assert.rejects(deployPoll({ signer: fresh, provider, nodeUrl, bytecode, network: 'test', form: { name: 'Paid by Alice', owner: alice.getAddress() } }), /Mana/i);
    // A second signature that swaps the payer, or that is missing, is refused.
    const sneaky = { getAddress: () => alice.getAddress(), signTransaction: async (tx) => bob.signTransaction({ ...tx, header: { ...tx.header, payer: bob.getAddress() } }) };
    await assert.rejects(deployPoll({ signer: fresh, payerSigner: sneaky, provider, nodeUrl, bytecode, network: 'test', form: { name: 'Paid by Alice', owner: alice.getAddress() } }), /changed the transaction|pays for it/);
    const silent = { getAddress: () => alice.getAddress(), signTransaction: async (tx) => tx };
    await assert.rejects(deployPoll({ signer: fresh, payerSigner: silent, provider, nodeUrl, bytecode, network: 'test', form: { name: 'Paid by Alice', owner: alice.getAddress() } }), /did not add its own signature/);
    const done = await deployPoll({ signer: fresh, payerSigner: alice, provider, nodeUrl, bytecode, network: 'test', form: { name: 'Paid by Alice', owner: alice.getAddress() } });
    assert.equal(done.poll, fresh.getAddress());
    t.diagnostic(`set-up usage: disk ${done.usage.disk}, network ${done.usage.network}, compute ${done.usage.compute}, code ${bytecode.length} bytes`);
    assert.equal(await koinOf(done.poll), 0n, 'no KOIN on the new contract');
    assert.equal(await koinOf(alice.getAddress()), before, 'Mana is not KOIN: the paying wallet keeps every KOIN');
    const r = await readPoll({ nodeUrl, provider, address: done.poll });
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.settings.owner, alice.getAddress());
  });

  await t.test('make a poll: refused for mainnet, changed code and bad forms, then done from a new account', async () => {
    const form = { name: 'Bakery club', owner: O };
    await assert.rejects(deployPoll({ provider, nodeUrl, signer: pollKey, bytecode, network: 'mainnet', form }), NEW_POLLS_ON_MAINNET ? /not Koinos mainnet/ : /mainnet are paused/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deployPoll({ provider, nodeUrl, signer: pollKey, bytecode: changed, network: 'test', form }), /not a build published/);
    await assert.rejects(deployPoll({ provider, nodeUrl, signer: pollKey, bytecode, network: 'test', form: { ...form, owner: P } }), /not the new poll account/);
    await assert.rejects(deployPoll({ provider, nodeUrl, signer: pollKey, bytecode, network: 'test', form: { ...form, name: '' } }), /Name/);
    const steps = [];
    const d = await deployPoll({ provider, nodeUrl, signer: pollKey, bytecode, network: 'test', form, onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(d.poll, P);
    t.diagnostic(`make a poll used ${d.rcUsed} rc`);
    const r = await readPoll({ nodeUrl, provider, address: P });
    assert.equal(r.ok, true, r.reason);
    assert.deepEqual(r.settings, { name: 'Bakery club', owner: O, pendingOwner: '', template: 'koinos-tools-polls/1', itemCount: 0n });
    assert.deepEqual(r.upgrade, { announcedAt: 0, allowedFrom: 0, allowedUntil: 0 });
    await assert.rejects(deployPoll({ provider, nodeUrl, signer: pollKey, bytecode, network: 'test', form }), /already has a contract/);
  });

  await t.test('set up runs once, only with the poll address\'s own signature, and refuses bad values', async () => {
    assert.match(await raw(alice, [await op(P, 'initialize', { name: 'Mine', owner: A })]), /already set up/);
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const X = other.getAddress();
    const [upload] = await buildDeployOperations(X, bytecode, { name: 'x', owner: O });
    assert.equal(await raw(other, [upload]), 'ok');
    const r = await readPoll({ nodeUrl, provider, address: X });
    assert.equal(r.ok, false);
    assert.match(r.reason, /never set up/);
    assert.match(await raw(alice, [await op(X, 'initialize', { name: 'Hijack', owner: A })]), /own signature/);
    // after the upload the poll address can't send transactions on its own any more
    assert.match(await raw(other, [await op(X, 'initialize', { name: 'Late', owner: O })]), /not authorized/);
    // values the contract refuses even in the deploy transaction, signed by the right key
    for (const [bad, why] of [[{ owner: null }, /not the poll itself/], [{ name: '' }, /name/], [{ name: 'x'.repeat(41) }, /name/]]) {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      key.provider = provider;
      const args = { name: 'Bad', owner: O, ...bad };
      if (args.owner === null) args.owner = key.getAddress();
      assert.match(await raw(key, await buildDeployOperations(key.getAddress(), bytecode, args)), why, JSON.stringify(bad));
    }
  });

  await t.test('a poll uploaded the unsafe way (key keeps its powers) is refused by the page code', async () => {
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const ops = await buildDeployOperations(other.getAddress(), bytecode, { name: 'Unsafe', owner: O });
    ops[0].upload_contract.authorizes_upload_contract = false;
    assert.equal(await raw(other, ops), 'ok');
    const r = await readPoll({ nodeUrl, provider, address: other.getAddress() });
    assert.equal(r.ok, false);
    assert.match(r.reason, /safe way/);
  });

  await t.test('questions: only the owner opens them, with checked text and rules', async () => {
    await assert.rejects(act(alice, { action: 'open', form: { question: 'Mine?' } }), /Only the poll's owner/);
    const r = await act(owner, { action: 'open', form: { question: 'Rye bread on Mondays?', link: 'https://example.org/rye' } });
    assert.equal(r.item.id, 1n);
    assert.equal(r.item.mode, 0);
    assert.equal(r.item.link, 'https://example.org/rye');
    t.diagnostic(`open a question used ${r.rcUsed} rc`);
    const w = await act(owner, { action: 'open', form: { question: 'Weighted: more croissants?', mode: '1', token: TKN } });
    assert.equal(w.item.id, 2n);
    assert.equal(w.item.token, TKN);
    // what the page never builds, the contract refuses too
    const open = (signer, args) => buildOpenOperations(P, { question: 'x', link: '', mode: 0, token: '', ...args }).then((ops) => raw(signer, ops));
    assert.match(await open(alice, {}), /not signed by the owner/);
    assert.match(await open(owner, { link: 'http://example.org' }), /https/);
    assert.match(await open(owner, { question: '' }), /question/);
    assert.match(await open(owner, { mode: 2 }), /mode must be/);
    assert.match(await open(owner, { mode: 0, token: TKN }), /no token/);
    assert.match(await open(owner, { mode: 1, token: C }), /token|balance|does not exist/);
    assert.match(await open(owner, { mode: 1, token: P }), /token must be/);
    assert.equal((await readPoll({ nodeUrl, provider, address: P })).settings.itemCount, 2n);
  });

  await t.test('one wallet, one vote: up, down, change, take back; the totals follow', async () => {
    const r = await act(alice, { action: 'vote', id: 1n, choice: 'up' });
    t.diagnostic(`vote used ${r.rcUsed} rc`);
    await act(bob, { action: 'vote', id: 1n, choice: 'down' });
    await act(carol, { action: 'vote', id: 1n, choice: 'up' });
    let q = await readItem({ provider, address: P, id: 1n });
    assert.deepEqual([q.up, q.down, q.voters, q.locked], [2n, 1n, 3, true]);
    await assert.rejects(act(alice, { action: 'vote', id: 1n, choice: 'up' }), /already voted thumbs up/);
    await act(alice, { action: 'vote', id: 1n, choice: 'down' });
    q = await readItem({ provider, address: P, id: 1n });
    assert.deepEqual([q.up, q.down, q.voters], [1n, 2n, 3]);
    await act(carol, { action: 'vote', id: 1n, choice: 'none' });
    q = await readItem({ provider, address: P, id: 1n });
    assert.deepEqual([q.up, q.down, q.voters], [0n, 2n, 2]);
    assert.deepEqual(await readVote({ provider, address: P, id: 1n, voter: C }), { choice: 'none', weight: 0n });
    assert.deepEqual(await readVote({ provider, address: P, id: 1n, voter: A }), { choice: 'down', weight: 1n });
    await assert.rejects(act(carol, { action: 'vote', id: 1n, choice: 'none' }), /no vote on this question to take back/);
    // the contract refuses what the page never builds
    assert.match(await raw(alice, await buildVoteOperations(P, { id: 1n, voter: B, choice: 1 })), /not signed by the voter/);
    assert.match(await raw(alice, await buildVoteOperations(P, { id: 1n, voter: A, choice: 3 })), /choice must be/);
    assert.match(await raw(alice, await buildVoteOperations(P, { id: 99n, voter: A, choice: 1 })), /no question/);
    assert.match(await raw(carol, await buildVoteOperations(P, { id: 1n, voter: C, choice: 0 })), /no vote on this question to take back/);
    // no tokens moved: the poll holds nothing
    assert.equal(BigInt((await token.functions.balanceOf({ owner: P })).result?.value ?? '0'), 0n);
  });

  await t.test('rules change only before the first vote', async () => {
    const r = await act(owner, { action: 'open', form: { question: 'Change me' } });
    const id = r.item.id;
    const changed = await act(owner, { action: 'rule', id, mode: 1, token: TKN });
    assert.equal(changed.item.mode, 1);
    await act(owner, { action: 'rule', id, mode: 0 });
    await act(alice, { action: 'vote', id, choice: 'up' });
    await assert.rejects(act(owner, { action: 'rule', id, mode: 1, token: TKN }), /already voted/);
    assert.match(await raw(owner, [await op(P, 'set_rule', { item: String(id), mode: 1, token: TKN })]), /can't change/);
    assert.match(await raw(alice, [await op(P, 'set_rule', { item: '2', mode: 0, token: '' })]), /not signed by the owner/);
  });

  await t.test('token-weighted: a vote counts the balance; anyone can recount after tokens move', async () => {
    await act(alice, { action: 'vote', id: 2n, choice: 'up' });
    await act(bob, { action: 'vote', id: 2n, choice: 'down' });
    let q = await readItem({ provider, address: P, id: 2n });
    assert.deepEqual([q.up, q.down, q.voters], [1000n * E8, 10n * E8, 2]);
    await assert.rejects(act(carol, { action: 'vote', id: 2n, choice: 'up' }), /hold some of it/);
    // alice moves 400 TKN to carol: her vote still counts 1000 until someone recounts
    await transfer(alice, C, 400n * E8);
    assert.equal((await readItem({ provider, address: P, id: 2n })).up, 1000n * E8);
    // counting everyone again shows the true count without a transaction, and the poll itself stays as it was
    const again = () => countAgain({ reader: createReader({ network: 'custom', nodes: [nodeUrl] }), poll: P, readItem: () => readItem({ provider, address: P, id: 2n }) });
    let counted = await again();
    assert.deepEqual([counted.up, counted.down, counted.voters], [600n * E8, 10n * E8, 2]);
    assert.deepEqual(counted.changed, [{ voter: A, choice: 'up', was: 1000n * E8, now: 600n * E8 }]);
    assert.equal((await readItem({ provider, address: P, id: 2n })).up, 1000n * E8);
    const rc = await act(carol, { action: 'recount', id: 2n, voter: A });
    t.diagnostic(`recount used ${rc.rcUsed} rc`);
    q = await readItem({ provider, address: P, id: 2n });
    assert.deepEqual([q.up, q.down, q.voters], [600n * E8, 10n * E8, 2]);
    assert.deepEqual(await readVote({ provider, address: P, id: 2n, voter: A }), { choice: 'up', weight: 600n * E8 });
    // bob sends all his TKN away: a recount takes his vote out
    await transfer(bob, C, 10n * E8);
    await act(alice, { action: 'recount', id: 2n, voter: B });
    q = await readItem({ provider, address: P, id: 2n });
    assert.deepEqual([q.up, q.down, q.voters], [600n * E8, 0n, 1]);
    assert.deepEqual(await readVote({ provider, address: P, id: 2n, voter: B }), { choice: 'none', weight: 0n });
    // carol now holds 410 and votes; voting again refreshes her own weight
    await act(carol, { action: 'vote', id: 2n, choice: 'down' });
    await transfer(carol, A, 10n * E8);
    await act(carol, { action: 'vote', id: 2n, choice: 'down' });
    assert.deepEqual(await readVote({ provider, address: P, id: 2n, voter: C }), { choice: 'down', weight: 400n * E8 });
    // bob's vote is gone, carol voted twice: each counts once
    counted = await again();
    assert.deepEqual([counted.up, counted.down, counted.voters], [610n * E8, 400n * E8, 2]);
    await assert.rejects(act(alice, { action: 'recount', id: 1n, voter: A }), /Only token-weighted/);
    await assert.rejects(act(alice, { action: 'recount', id: 2n, voter: B }), /no vote/);
    assert.match(await raw(alice, [await op(P, 'recount', { item: '1', voter: A })]), /only token-weighted/);
  });

  await t.test('attack: a contract the voter called for something else can\'t vote or open questions for them', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const upload = { upload_contract: { contract_id: key.getAddress(), bytecode: utils.encodeBase64url(buildAttackContract('relay')), abi: JSON.stringify(RELAY_ABI) } };
    assert.equal(await raw(key, [upload]), 'ok');
    const R = key.getAddress();
    const relayed = async (inner) => (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: P, entry: inner.call_contract.entry_point, args: inner.call_contract.args }, { onlyOperation: true })).operation;
    assert.equal(await raw(alice, [await relayed(await op(P, 'get_settings'))]), 'ok', 'the relay works for calls that need nobody\'s signature');
    assert.match(await raw(alice, [await relayed((await buildVoteOperations(P, { id: 1n, voter: A, choice: 1 }))[0])]), /must call this directly/);
    assert.match(await raw(owner, [await relayed((await buildOpenOperations(P, { question: 'Relayed', link: '', mode: 0, token: '' }))[0])]), /must call this directly/);
    assert.match(await raw(owner, [await relayed(await op(P, 'announce_upgrade'))]), /must call this directly/);
  });

  await t.test('attack: a smart wallet that calls back into vote while voting gets "busy", and the totals stay right', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const T = key.getAddress();
    const upload = { upload_contract: { contract_id: T, bytecode: utils.encodeBase64url(buildAttackContract('reenter-wallet')), abi: JSON.stringify(REENTER_WALLET_ABI), authorizes_call_contract: true } };
    assert.equal(await raw(key, [upload]), 'ok');
    const wallet = new Contract({ id: T, abi: REENTER_WALLET_ABI, provider });
    const before = await readItem({ provider, address: P, id: 1n });
    const [v] = await buildVoteOperations(P, { id: 1n, voter: T, choice: 1 });
    const arm = (await wallet.functions.arm({ target: P, entry: v.call_contract.entry_point, args: v.call_contract.args }, { onlyOperation: true })).operation;
    const result = await raw(carol, [arm, v]);
    const last = Number((await wallet.functions.get_last_code({})).result?.value ?? 0);
    t.diagnostic(`reentering vote: ${result === 'ok' ? `outer went on (inner code ${last})` : `whole transaction reverted: ${result.slice(0, 100)}`}`);
    const after = await readItem({ provider, address: P, id: 1n });
    if (result === 'ok') {
      assert.notEqual(last, 0, 'the call back into vote was refused');
      assert.deepEqual([after.up, after.voters], [before.up + 1n, before.voters + 1], 'the wallet counts once');
    } else {
      assert.deepEqual([after.up, after.voters], [before.up, before.voters]);
    }
  });

  await t.test('owner hand-over: offered, refused for others, accepted; the old owner loses the role', async () => {
    await assert.rejects(act(alice, { action: 'propose_owner', newOwner: B }), /Only the poll's owner/);
    await act(owner, { action: 'propose_owner', newOwner: B });
    let p = await readPoll({ nodeUrl, provider, address: P });
    assert.equal(p.settings.pendingOwner, B);
    await assert.rejects(act(carol, { action: 'accept_owner' }), /not offered to this wallet/);
    assert.match(await raw(carol, [await op(P, 'accept_owner')]), /not signed by the offered owner/);
    // the owner announces an upgrade; the hand-over cancels it
    await act(owner, { action: 'announce_upgrade' });
    assert.ok((await readPoll({ nodeUrl, provider, address: P })).upgrade.announcedAt > 0);
    await act(bob, { action: 'accept_owner' });
    p = await readPoll({ nodeUrl, provider, address: P });
    assert.equal(p.settings.owner, B);
    assert.equal(p.settings.pendingOwner, '');
    assert.deepEqual(p.upgrade, { announcedAt: 0, allowedFrom: 0, allowedUntil: 0 }, 'a new owner starts with no announced upgrade');
    await assert.rejects(act(owner, { action: 'open', form: { question: 'Still mine?' } }), /Only the poll's owner/);
    assert.match(await raw(owner, (await buildOpenOperations(P, { question: 'x', link: '', mode: 0, token: '' }))), /not signed by the owner/);
    await act(bob, { action: 'open', form: { question: 'New owner asks' } });
    // an offer can be cancelled with an empty address
    await act(bob, { action: 'propose_owner', newOwner: O });
    await act(bob, { action: 'propose_owner', newOwner: '' });
    assert.equal((await readPoll({ nodeUrl, provider, address: P })).settings.pendingOwner, '');
  });

  await t.test('two-key upgrade: needs the owner\'s announcement, the owner paying AND the poll key, once', async () => {
    const [upload] = await buildDeployOperations(P, bytecode, { name: 'x', owner: B });
    const u = { upload_contract: upload.upload_contract };
    // no announcement: refused even with both keys
    assert.notEqual(await raw(bob, [u], { cosigners: [pollKey] }), 'ok');
    const a = await act(bob, { action: 'announce_upgrade' });
    assert.ok(a.poll.upgrade.announcedAt > 0);
    assert.equal(a.poll.upgrade.allowedFrom - a.poll.upgrade.announcedAt, 24 * 3600 * 1000, '24 hours of notice');
    assert.equal(a.poll.upgrade.allowedUntil - a.poll.upgrade.allowedFrom, 24 * 3600 * 1000, 'then a 24-hour window');
    // AB-034: not during the notice, even with both keys (voters get the warning first)
    assert.notEqual(await raw(bob, [u], { cosigners: [pollKey] }), 'ok', 'no upload during the notice');
    await assert.rejects(act(alice, { action: 'announce_upgrade' }), /Only the poll's owner/);
    // calling authorize directly (owner pays, poll key co-signs) is refused and can't use up the announcement
    const direct = { call_contract: { contract_id: P, entry_point: 0x4a2dbd90, args: utils.encodeBase64url(new Uint8Array([0x08, 0x02])) } };
    const directResult = await raw(bob, [direct], { cosigners: [pollKey] });
    t.diagnostic(`direct authorize call: ${directResult.slice(0, 120)}`);
    assert.notEqual(directResult, 'ok');
    assert.ok((await readPoll({ nodeUrl, provider, address: P })).upgrade.announcedAt > 0, 'still announced');
    // the poll key can't act as the poll: not even a vote with the poll as voter
    assert.notEqual(await raw(pollKey, await buildVoteOperations(P, { id: 1n, voter: P, choice: 1 })), 'ok');
    // the poll key alone (paying itself) is refused; the owner alone is refused; a third wallet paying is refused
    assert.notEqual(await raw(pollKey, [u]), 'ok');
    assert.notEqual(await raw(bob, [u]), 'ok');
    assert.notEqual(await raw(carol, [u], { cosigners: [pollKey] }), 'ok');
    // owner pays and signs, poll key co-signs, after the notice: allowed, once
    await chain.skipTime(24 * 3600 * 1000 + 5000);
    assert.equal(await raw(bob, [u], { cosigners: [pollKey] }), 'ok');
    let p = await readPoll({ nodeUrl, provider, address: P });
    assert.equal(p.ok, true, 'the same published build: still accepted');
    assert.deepEqual(p.upgrade, { announcedAt: 0, allowedFrom: 0, allowedUntil: 0 }, 'the window closed after the upload');
    assert.notEqual(await raw(bob, [u], { cosigners: [pollKey] }), 'ok', 'one announcement, one upload');
    // storage survived the upload
    assert.equal((await readItem({ provider, address: P, id: 1n })).question, 'Rye bread on Mondays?');
    // cancel closes the window
    await act(bob, { action: 'announce_upgrade' });
    await act(bob, { action: 'cancel_upgrade' });
    await chain.skipTime(24 * 3600 * 1000 + 5000);
    assert.notEqual(await raw(bob, [u], { cosigners: [pollKey] }), 'ok');
    p = await readPoll({ nodeUrl, provider, address: P });
    assert.equal(p.codeSha256, TEMPLATE_SHA256);
  });

  await t.test('two-key upgrade (TEST ONLY short-window build): an upload after the window is refused; other code is refused by the page', async () => {
    const short = buildShortWindowPoll();
    assert.notEqual(createHash('sha256').update(short).digest('hex'), TEMPLATE_SHA256);
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const S = key.getAddress();
    assert.equal(await raw(key, await buildDeployOperations(S, short, { name: 'Short', owner: O })), 'ok');
    assert.equal((await readPoll({ nodeUrl, provider, address: S })).ok, false, 'the page code never accepts the test build');
    assert.equal(await raw(owner, [await op(S, 'announce_upgrade')]), 'ok');
    const announced = Number((await pollC(S).functions.get_upgrade({})).result.announced_at);
    while (Number((await provider.getHeadInfo()).head_block_time) < announced + 8000) await sleep(1500);
    const [upload] = await buildDeployOperations(S, bytecode, { name: 'x', owner: O });
    assert.notEqual(await raw(owner, [upload], { cosigners: [key] }), 'ok', 'the window closed');
    // inside a fresh window the owner + poll key can upload the published build; the page then accepts the poll
    assert.equal(await raw(owner, [await op(S, 'announce_upgrade')]), 'ok');
    assert.notEqual(await raw(owner, [upload], { cosigners: [key] }), 'ok', 'not during the notice');
    const again = Number((await pollC(S).functions.get_upgrade({})).result.announced_at);
    while (Number((await provider.getHeadInfo()).head_block_time) < again + 2500) await sleep(1000);
    assert.equal(await raw(owner, [upload], { cosigners: [key] }), 'ok');
    const r = await readPoll({ nodeUrl, provider, address: S });
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.settings.name, 'Short');
  });

  await t.test('lists: newest first, paged, oldest first', async () => {
    const all = await listItems({ provider, address: P });
    assert.deepEqual(all.map((i) => i.id), [4n, 3n, 2n, 1n]);
    assert.deepEqual((await listItems({ provider, address: P, start: 2n, limit: 1 })).map((i) => i.id), [2n]);
    assert.deepEqual((await listItems({ provider, address: P, descending: false, limit: 2 })).map((i) => i.id), [1n, 2n]);
    await assert.rejects(readItem({ provider, address: P, id: 99n }), /no question/);
  });

  await t.test('the web page: make a poll, ask, vote up, change to down, take back, vote from the shared link', async (tt) => {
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
    const keys = { [NEW]: newKey, [A]: alice, [C]: carol };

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
            signTransaction: async (tx, abis) => {
              if (!abis || !Object.keys(abis).length) throw new Error('no ABI given to the wallet');
              return window.__testSign(address, JSON.stringify(tx));
            },
          }),
        };`,
      }));
      return { page, errors };
    };
    const waitFor = (page, id, re) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout: 120_000 });
    const press = async (page, label, re) => {
      await page.click(`#items button:text-is("${label}")`);
      await waitFor(page, 'vote-status', /Press it again/);
      await page.click(`#items button:has-text("${label}")`);
      await waitFor(page, 'vote-status', re);
    };

    // 1. make a poll, owned by alice
    const { page, errors } = await openPage([{ name: 'Main', address: A }, { name: 'New', address: NEW }]);
    // On mainnet, making a new poll follows what the newest build can prove; a test chain always offers it.
    await page.goto(`${base}/community-polls/?steps=all`);
    assert.equal(await page.isDisabled('#deploy'), !NEW_POLLS_ON_MAINNET);
    assert.equal(await page.getAttribute('#paused-note', 'hidden') === null, !NEW_POLLS_ON_MAINNET);
    await page.goto(`${base}/community-polls/?steps=all&rpc=${encodeURIComponent(nodeUrl)}`);
    assert.equal(await page.isDisabled('#deploy'), false);
    assert.equal(await page.locator('.tool-side h2').first().textContent(), 'What it is');
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelectorAll('#deploy-account option').length >= 3);
    await page.selectOption('#wallet', A);
    await page.fill('#new-name', '<b>Page club</b>');
    await page.selectOption('#new-owner', A);
    await page.selectOption('#deploy-account', NEW);
    assert.equal(await page.inputValue('#setup-payer'), A, 'the main wallet is picked to pay the Mana');
    await page.waitForFunction(() => /Needs about [\d.]+ Mana\. This wallet has [\d.,]+: enough/.test(document.getElementById('setup-cost').textContent), null, { timeout: 30_000 });
    await page.check('#deploy-confirm');
    await page.click('#deploy');
    await waitFor(page, 'deploy-status', /Kondor asks 4 times/);
    assert.match(await page.textContent('#deploy-review'), new RegExp(`Your wallet ${A} pays the Mana`));
    await page.click('#deploy');
    await waitFor(page, 'deploy-status', /Done: the poll is at/);
    assert.equal(await page.inputValue('#poll'), NEW);
    assert.equal(await chain.balanceOf(chain.koin, NEW), 0n, 'no KOIN was stranded in the new poll');
    await waitFor(page, 'about', /community poll/);
    assert.equal(await page.locator('#about b').count(), 0, 'names are text, never HTML');
    assert.match(await page.textContent('#about'), /<b>Page club<\/b>/);
    assert.equal(await page.locator('#poll-sample').count(), 0, 'the example leaves once a real poll is open');
    if (!NEW_POLLS_ON_MAINNET) assert.ok((await page.textContent('#about')).includes(RESULTS_NOTE));

    // 2. ask a question
    await page.fill('#question', 'Paint the <i>fence</i> blue?');
    await page.click('#open-item');
    await waitFor(page, 'open-status', /Read the summary/);
    await page.click('#open-item');
    await waitFor(page, 'open-status', /Done: question 1 is open/);
    assert.equal(await page.locator('#items i').count(), 0);

    // 3. vote up, change to down, take back
    await page.waitForFunction(() => [...document.querySelectorAll('#items button')].some((b) => b.textContent === '👍 Thumbs up'));
    await press(page, '👍 Thumbs up', /Done: your vote on 1 is in/);
    assert.match(await page.textContent('#items'), /You voted 👍 thumbs up/);
    await press(page, '👎 Thumbs down', /Done: your vote on 1 is in/);
    let q = await readItem({ provider, address: NEW, id: 1n });
    assert.deepEqual([q.up, q.down, q.voters], [0n, 1n, 1]);
    await press(page, 'Take my vote back', /Done: your vote is taken back/);
    q = await readItem({ provider, address: NEW, id: 1n });
    assert.deepEqual([q.up, q.down, q.voters], [0n, 0n, 0]);
    const link = await page.textContent('#share-link');
    assert.match(link, /poll=/);
    assert.match(link, /item=1/);
    assert.deepEqual(errors, []);

    // 4. carol opens the shared link and votes up
    const voter = await openPage([{ name: 'Carol', address: C }]);
    await voter.page.goto(`${link}&steps=all`);
    await waitFor(voter.page, 'items', /Question 1/);
    await voter.page.click('#connect');
    await voter.page.waitForFunction(() => document.querySelector('#wallet').value !== '');
    await voter.page.click('#read-item');
    await voter.page.waitForFunction(() => [...document.querySelectorAll('#items button')].some((b) => b.textContent === '👍 Thumbs up'));
    await press(voter.page, '👍 Thumbs up', /Done: your vote on 1 is in/);
    // carol is not the owner: asking a question is refused before Kondor opens
    await voter.page.fill('#question', 'Mine?');
    await voter.page.click('#open-item');
    await waitFor(voter.page, 'open-status', /Only the poll's owner/);
    q = await readItem({ provider, address: NEW, id: 1n });
    assert.deepEqual([q.up, q.down, q.voters], [1n, 0n, 1]);
    assert.deepEqual(voter.errors, []);

    // 5. a question that counts a token: never called final, and anyone can count everyone again without a wallet
    const looker = await openPage([]);
    await looker.page.goto(`${base}/community-polls/?steps=all&rpc=${encodeURIComponent(nodeUrl)}&poll=${P}&item=2`);
    await waitFor(looker.page, 'items', /Not a final result/);
    await looker.page.click('#items .count-again');
    await waitFor(looker.page, 'items', /Counted again just now: 👍 610 .*👎 400 /);
    assert.match(await looker.page.textContent('#items'), new RegExp(`1 vote is out of date\\. Go by this count.*${A}: counted 600 .*holds 610 `));
    assert.equal(await looker.page.locator('#items .recounted button:text-is("Correct it")').count(), 1);
    assert.deepEqual(looker.errors, []);
  });
});
