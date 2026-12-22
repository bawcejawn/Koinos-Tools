// The 2-of-3 multisig wallet on a real local chain in Docker: set up through the same code the web page
// uses, then real sends of a token and KOIN that need 2 of the 3 owners, revoke, cancel, running out of
// time, a failing call, swapping an owner, every refusal, a call-back attack, a fake pre-loaded wallet,
// and the page in a real browser. Never touches mainnet.
// Not part of "npm test". Run it with:   npm run test:multisig   (needs Docker)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Serializer, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { MULTISIG_ABI } from '../src/abi.js';
import {
  ENTRY, RUN_RC_LIMIT, TEMPLATE, TEMPLATE_SHA256, buildAction, callsHash, checkAllowances, describeCall, listProposals, proposalState, readMultisig, readProposal, readToken, runProposal, sendAction, setupMultisig,
} from '../src/multisig.js';
import { buildSite } from '../../../scripts/build-site.js';
import { makeRng, stressSeed } from '../../local-chain/src/fuzz.js';
import { createSiteServer } from '../../../scripts/serve.js';

const PROJECT = 'koinos-tools-multisig-test';
const RPC_PORT = 8520;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const WASM = new URL('../contract/build/multisig.wasm', import.meta.url);
const PRELOAD = new URL('../contract/build/test-contracts/preload.wasm', import.meta.url);
const REENTER = new URL('../contract/build/test-contracts/reenter.wasm', import.meta.url);
const FALSE_TOKEN = new URL('../contract/build/test-contracts/false-token.wasm', import.meta.url);
const E8 = 10n ** 8n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('2-of-3 multisig on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:multisig-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the template the page offers', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'multisig-test-'));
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
  const KOIN = info.koin.address;

  const msKey = await chain.newAccount({ koin: '500', token: '0' });
  const MS = msKey.getAddress();
  const alice = await chain.newAccount({ koin: '1000', token: '10000' });
  const bob = await chain.newAccount({ koin: '1000', token: '0' });
  const carol = await chain.newAccount({ koin: '1000', token: '0' });
  const dave = await chain.newAccount({ koin: '1000', token: '0' });
  const eve = await chain.newAccount({ koin: '1000', token: '0' });
  const [ALICE, BOB, CAROL, DAVE, EVE] = [alice, bob, carol, dave, eve].map((s) => s.getAddress());
  for (const s of [msKey, alice, bob, carol, dave, eve]) s.provider = provider;

  const tokenFns = (token, signer) => new Contract({ id: token, abi: utils.tokenAbi, provider, signer }).functions;
  const balance = async (who, token = TKN) => BigInt((await tokenFns(token).balanceOf({ owner: who })).result?.value ?? '0');
  const headMs = async () => BigInt((await provider.getHeadInfo()).head_block_time);
  const tknInfo = await readToken(provider, TKN);
  const koinInfo = await readToken(provider, KOIN);
  const current = async () => (await readMultisig({ provider, nodeUrl }, MS)).info;
  const act = async (signer, kind, params, ctx = {}) => {
    const built = await buildAction(kind, params, { wallet: MS, me: signer.getAddress(), info: await current(), nowMs: Number(await headMs()), ...ctx });
    return sendAction({ provider, nodeUrl, signer, wallet: MS, built, network: 'test' });
  };
  const newest = async () => (await listProposals(provider, MS))[0];
  // A raw transaction, to try what the page would never build.
  const raw = async (signer, ops) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '200000000' } });
    for (const o of ops) await tx.pushOperation(o);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };
  const msFns = (signer) => new Contract({ id: MS, abi: MULTISIG_ABI, provider, signer }).functions;
  const op = async (signer, name, args) => (await msFns(signer)[name](args, { onlyOperation: true })).operation;
  // A run of a ready proposal: paid by the multisig, signed by a throwaway key (never an owner).
  const runIt = (id, wallet = MS) => runProposal({ provider, nodeUrl, wallet, id, network: 'test' });
  // approve carries the hash of the calls the owner saw: by default the stored ones (what an honest node shows).
  const hashFor = async (id, wallet = MS) => utils.encodeBase64url(utils.toUint8Array(await callsHash((await readProposal(provider, wallet, BigInt(id))).calls)));
  const approveArgs = async (id, owner, hash) => ({ id: String(id), owner, calls_hash: hash ?? await hashFor(id).catch(() => '') });
  const approveOp = async (signer, id, owner, hash) => op(signer, 'approve', await approveArgs(id, owner, hash));
  const transferCall = async (token, from, to, value) => (await tokenFns(token).transfer({ from, to, value: String(value) }, { onlyOperation: true })).operation.call_contract;

  let reenter;
  const reenterAddress = async () => {
    if (!reenter) {
      const reKey = await chain.newAccount({ koin: '500', token: '0' });
      reKey.provider = provider;
      reenter = reKey.getAddress();
      await raw(reKey, [{ upload_contract: { contract_id: reenter, bytecode: utils.encodeBase64url(readFileSync(REENTER)), abi: '' } }]);
    }
    return reenter;
  };

  await t.test('set up paid by another wallet: the new account needs no KOIN and none is stranded', async () => {
    const fresh = await chain.newAccount({ koin: '0', token: '0' });
    fresh.provider = provider;
    const koinOf = async (a) => BigInt((await new Contract({ id: KOIN, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: a })).result?.value ?? '0');
    const before = await koinOf(alice.getAddress());
    // Without a paying wallet, an account with no KOIN can't set anything up: nothing is sent.
    await assert.rejects(setupMultisig({ signer: fresh, provider, nodeUrl, bytecode, network: 'test', name: 'Paid by Alice', owners: [ALICE, BOB, CAROL] }), /Mana/i);
    // A second signature that swaps the payer, or that is missing, is refused.
    const sneaky = { getAddress: () => alice.getAddress(), signTransaction: async (tx) => bob.signTransaction({ ...tx, header: { ...tx.header, payer: bob.getAddress() } }) };
    await assert.rejects(setupMultisig({ signer: fresh, payerSigner: sneaky, provider, nodeUrl, bytecode, network: 'test', name: 'Paid by Alice', owners: [ALICE, BOB, CAROL] }), /changed the transaction|pays for it/);
    const silent = { getAddress: () => alice.getAddress(), signTransaction: async (tx) => tx };
    await assert.rejects(setupMultisig({ signer: fresh, payerSigner: silent, provider, nodeUrl, bytecode, network: 'test', name: 'Paid by Alice', owners: [ALICE, BOB, CAROL] }), /did not add its own signature/);
    const done = await setupMultisig({ signer: fresh, payerSigner: alice, provider, nodeUrl, bytecode, network: 'test', name: 'Paid by Alice', owners: [ALICE, BOB, CAROL] });
    assert.equal(done.wallet, fresh.getAddress());
    t.diagnostic(`set-up usage: disk ${done.usage.disk}, network ${done.usage.network}, compute ${done.usage.compute}, code ${bytecode.length} bytes`);
    assert.equal(await koinOf(done.wallet), 0n, 'no KOIN on the new contract');
    assert.equal(await koinOf(alice.getAddress()), before, 'Mana is not KOIN: the paying wallet keeps every KOIN');
    assert.equal(done.read.proven, true);
    assert.equal(done.read.sealed, true);
    assert.deepEqual(done.read.info.owners, [ALICE, BOB, CAROL]);
  });

  let setupDone;
  await t.test('set up: one transaction uploads the code, seals the address and names the 3 owners', async () => {
    const steps = [];
    const owners = [ALICE, BOB, CAROL];
    await assert.rejects(setupMultisig({ provider, nodeUrl, signer: msKey, bytecode, name: 'Team', owners, network: 'mainnet' }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(setupMultisig({ provider, nodeUrl, signer: msKey, bytecode: changed, name: 'Team', owners, network: 'test' }), /not a build published/);
    await assert.rejects(setupMultisig({ provider, nodeUrl, signer: msKey, bytecode, name: 'Team', owners: [ALICE, BOB, BOB], network: 'test' }), /3 different wallets/);
    await assert.rejects(setupMultisig({ provider, nodeUrl, signer: msKey, bytecode, name: 'Team', owners: [ALICE, BOB, MS], network: 'test' }), /can not own itself/);
    // The contract itself refuses the same mistakes (not only the page code).
    await assert.rejects(raw(msKey, [
      { upload_contract: { contract_id: MS, bytecode: utils.encodeBase64url(bytecode), abi: '', authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } },
      await op(msKey, 'initialize', { name: 'Team', owners: [ALICE, BOB] }),
    ]), /exactly 3 owners/);
    await assert.rejects(raw(msKey, [
      { upload_contract: { contract_id: MS, bytecode: utils.encodeBase64url(bytecode), abi: '', authorizes_call_contract: true, authorizes_transaction_application: true } },
      await op(msKey, 'initialize', { name: 'Team', owners }),
    ]), /all three 'authorizes' options/);
    const done = await setupMultisig({ provider, nodeUrl, signer: msKey, bytecode, name: 'Team', owners, network: 'test', onStep: (s) => steps.push(s) });
    setupDone = done;
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(done.read.proven, true);
    assert.equal(done.read.knownTemplate, TEMPLATE);
    assert.equal(done.read.sealed, true);
    assert.deepEqual(done.read.info.owners, owners);
    assert.equal(done.read.info.threshold, 2);
    t.diagnostic(`set up used ${done.rcUsed} rc, usage ${JSON.stringify(done.usage, (k, v) => (typeof v === 'bigint' ? v.toString() : v))}`);
    await assert.rejects(setupMultisig({ provider, nodeUrl, signer: msKey, bytecode, name: 'Again', owners, network: 'test' }), /already has a contract/);
    await assert.rejects(raw(msKey, [await op(msKey, 'initialize', { name: 'Again', owners: [DAVE, EVE, ALICE] })]), /authoriz|already set up/i);
  });

  await t.test('fund it like any wallet; its own key can not move anything', async () => {
    await raw(alice, [{ call_contract: await transferCall(TKN, ALICE, MS, 1000n * E8) }]);
    await raw(alice, [{ call_contract: await transferCall(KOIN, ALICE, MS, 50n * E8) }]);
    assert.equal(await balance(MS), 1000n * E8);
    assert.equal(await balance(MS, KOIN), 550n * E8);
    await assert.rejects(raw(msKey, [{ call_contract: await transferCall(TKN, MS, EVE, 1n) }]), /authoriz/i);
    await assert.rejects(raw(msKey, [{ upload_contract: { contract_id: MS, bytecode: utils.encodeBase64url(bytecode), abi: '' } }]), /authoriz/i);
    // An owner alone can not move it directly either.
    await assert.rejects(raw(alice, [{ call_contract: await transferCall(TKN, MS, ALICE, 1n) }]), /authoriz/i);
    assert.equal(await balance(EVE), 0n);
  });

  await t.test('send a token: one owner proposes, a second approves, and it is sent', async () => {
    await act(alice, 'propose_send', { token: TKN, to: DAVE, amount: '100', title: 'Pay Dave', days: '7' }, { token: tknInfo, balance: await balance(MS) });
    let p = await newest();
    assert.equal(p.id, 1n);
    assert.equal(p.title, 'Pay Dave');
    assert.deepEqual(p.approvals, [ALICE]);
    assert.equal(proposalState(p, await current(), Number(await headMs())).state, 'waiting');
    const said = await describeCall(p.calls[0], { wallet: MS, tokens: { [TKN]: tknInfo } });
    assert.equal(said.kind, 'transfer');
    assert.equal(said.text, `Send 100 TKN (token ${TKN}) to ${DAVE}.`);
    assert.equal(await balance(DAVE), 0n, 'one approval sends nothing');
    // Not twice, and not by someone who is not an owner.
    await assert.rejects(buildAction('approve', {}, { wallet: MS, me: ALICE, info: await current(), proposal: p }), /already approved/);
    await assert.rejects(raw(alice, [await approveOp(alice, '1', ALICE)]), /already approved/);
    await assert.rejects(raw(eve, [await approveOp(eve, '1', EVE)]), /only one of the wallet's 3 owners/);
    await assert.rejects(raw(eve, [await approveOp(eve, '1', BOB)]), /authoriz/i);
    await assert.rejects(buildAction('approve', {}, { wallet: MS, me: EVE, info: await current(), proposal: p }), /not one of this multisig's 3 owners/);
    const built = await buildAction('approve', {}, { wallet: MS, me: BOB, info: await current(), proposal: p, tokens: { [TKN]: tknInfo }, nowMs: Number(await headMs()) });
    assert.match(built.lines[0], /second approval: it is then ready, and anyone can press Run/);
    assert.ok(built.lines.includes(`What it does: Send 100 TKN (token ${TKN}) to ${DAVE}.`));
    assert.match(built.lines.at(-1), /proposer's own words \(not checked\): "Pay Dave"/);
    await assert.rejects(runIt(1n), /Nothing was sent/, 'one approval: Run is refused before anything is sent');
    await sendAction({ provider, nodeUrl, signer: bob, wallet: MS, built, network: 'test' });
    assert.equal(await balance(DAVE), 0n, 'approving never runs anything (AB-032): the run is its own transaction');
    p = await readProposal(provider, MS, 1n);
    assert.equal(proposalState(p, await current(), Number(await headMs())).state, 'ready');
    const ran = await runIt(1n);
    t.diagnostic(`a run used ${ran.rcUsed} rc, paid by the multisig`);
    assert.equal(await balance(DAVE), 100n * E8);
    assert.equal(await balance(MS), 900n * E8);
    p = await readProposal(provider, MS, 1n);
    assert.equal(p.status, 1);
    assert.ok(p.doneBy && ![ALICE, BOB, CAROL, MS].includes(p.doneBy), 'the run was signed by a one-time key, never an owner');
    await assert.rejects(runIt(1n), /Nothing was sent/, 'it can not run twice');
    assert.equal(proposalState(p, await current(), Number(await headMs())).state, 'done');
    await assert.rejects(raw(carol, [await approveOp(carol, '1', CAROL)]), /no longer waiting/);
  });

  await t.test('send KOIN: a taken-back approval does not count', async () => {
    await act(bob, 'propose_send', { token: KOIN, to: DAVE, amount: '20', title: '', days: '1' }, { token: koinInfo });
    let p = await newest();
    assert.equal(p.title, `Send 20 ${koinInfo.symbol}`);
    await act(bob, 'revoke', {}, { proposal: p });
    p = await readProposal(provider, MS, p.id);
    assert.deepEqual(p.approvals, []);
    await assert.rejects(raw(bob, [await op(bob, 'revoke', { id: String(p.id), owner: BOB })]), /not approved/);
    const before = await balance(DAVE, KOIN);
    await act(alice, 'approve', {}, { proposal: p });
    await assert.rejects(runIt(p.id), /Nothing was sent/, 'only 1 approval counts now');
    assert.equal(await balance(DAVE, KOIN), before);
    await act(carol, 'approve', {}, { proposal: await readProposal(provider, MS, p.id) });
    assert.equal(await balance(DAVE, KOIN), before);
    await runIt(p.id);
    assert.equal(await balance(DAVE, KOIN), before + 20n * E8);
    assert.equal((await readProposal(provider, MS, p.id)).status, 1);
  });

  await t.test('cancel: only the owner who proposed it', async () => {
    await act(carol, 'propose_send', { token: TKN, to: EVE, amount: '5', title: 'Maybe', days: '1' }, { token: tknInfo });
    const p = await newest();
    await assert.rejects(raw(alice, [await op(alice, 'cancel', { id: String(p.id), owner: ALICE })]), /only the owner who proposed it/);
    await act(carol, 'cancel', {}, { proposal: p });
    assert.equal((await readProposal(provider, MS, p.id)).status, 2);
    await assert.rejects(raw(alice, [await approveOp(alice, String(p.id), ALICE)]), /no longer waiting/);
    assert.equal(await balance(EVE), 0n);
  });

  await t.test('a failing call changes nothing; the proposal keeps waiting, and a failing run can not be retried at once', async () => {
    // More than the multisig holds (the page would refuse this before Kondor; here it is built without the balance).
    await act(alice, 'propose_send', { token: TKN, to: EVE, amount: '5000', title: 'Too much', days: '1' }, { token: tknInfo });
    const p = await newest();
    await act(bob, 'approve', {}, { proposal: p });
    await assert.rejects(runIt(p.id), /call 1 of the proposal failed|insufficient|balance/i);
    const after = await readProposal(provider, MS, p.id);
    assert.equal(after.status, 0);
    assert.deepEqual(after.approvals, [ALICE, BOB]);
    // A node drops a run that reverts when it is sent, so it lands in no block and costs nothing. (If a producer put
    // one in a block anyway, the wallet notes the paid try and pays for no other try of it for 2 minutes: see
    // test/contract.test.js.)
    assert.equal(after.lastTryMs, 0n);
    await assert.rejects(runIt(p.id), /call 1 of the proposal failed|insufficient|balance/i, 'pressing Run again fails the same way');
    assert.equal(await balance(MS), 900n * E8);
    await assert.rejects(
      buildAction('propose_send', { token: TKN, to: EVE, amount: '5000' }, { wallet: MS, me: ALICE, info: await current(), token: tknInfo, balance: await balance(MS) }),
      /holds only 900 TKN/,
    );
  });

  await t.test('rules the page never breaks are enforced by the contract too', async () => {
    const life = '600000';
    const send1 = await transferCall(TKN, MS, EVE, 1n);
    // Proposing for another owner, proposing as a non-owner, bad sizes and times.
    await assert.rejects(raw(eve, [await op(eve, 'propose', { proposer: ALICE, title: 'x', calls: [send1], life_ms: life })]), /authoriz/i);
    await assert.rejects(raw(eve, [await op(eve, 'propose', { proposer: EVE, title: 'x', calls: [send1], life_ms: life })]), /only one of the wallet's 3 owners/);
    await assert.rejects(raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: 'x', calls: [], life_ms: life })]), /1 to 5 calls/);
    await assert.rejects(raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: 'x', calls: Array(6).fill(send1), life_ms: life })]), /1 to 5 calls/);
    await assert.rejects(raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: 'x', calls: [send1], life_ms: '1000' })]), /1 minute to 30 days/);
    await assert.rejects(raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: '', calls: [send1], life_ms: life })]), /title/);
    // The wallet may call itself only to swap an owner (never propose/approve/initialize on itself).
    const selfApprove = (await approveOp(alice, '1', ALICE)).call_contract;
    await assert.rejects(raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: 'x', calls: [selfApprove], life_ms: life })]), /only call itself to swap an owner/);
    // Nobody swaps owners directly, not even an owner.
    await assert.rejects(raw(alice, [await op(alice, 'replace_owner', { old_owner: CAROL, new_owner: EVE })]), /only by an approved proposal/);
    await assert.rejects(raw(alice, [await approveOp(alice, '999', ALICE)]), /no proposal with that number/);
  });

  await t.test('a called contract can not call back in while a proposal runs', async () => {
    const RE = await reenterAddress();
    // A waiting proposal with Alice's approval, then a proposal whose call asks RE to approve it on the way.
    await act(alice, 'propose_send', { token: TKN, to: EVE, amount: '1', title: 'Target', days: '1' }, { token: tknInfo });
    const target = await newest();
    const approveArgs = utils.decodeBase64url((await approveOp(alice, String(target.id), CAROL)).call_contract.args);
    const entry = Buffer.alloc(4);
    entry.writeUInt32BE(ENTRY.approve);
    const reArgs = utils.encodeBase64url(Buffer.concat([Buffer.from(utils.decodeBase58(MS)), entry, Buffer.from(approveArgs)]));
    // The proposal can be made and approved, but when it runs, the call back in is refused (busy lock and
    // "owners must call directly"), so the whole run reverts.
    await raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: 'Call back', calls: [{ contract_id: RE, entry_point: 1, args: reArgs }], life_ms: '600000' })]);
    const cb = await newest();
    await raw(bob, [await approveOp(bob, String(cb.id), BOB)]);
    await assert.rejects(runIt(cb.id), /busy|owners must call/);
    assert.equal((await readProposal(provider, MS, cb.id)).status, 0);
    // And replace_owner, called by a contract other than the wallet, is refused.
    const swapArgs = utils.decodeBase64url((await op(alice, 'replace_owner', { old_owner: CAROL, new_owner: EVE })).call_contract.args);
    entry.writeUInt32BE(ENTRY.replace_owner);
    const reSwap = utils.encodeBase64url(Buffer.concat([Buffer.from(utils.decodeBase58(MS)), entry, Buffer.from(swapArgs)]));
    await assert.rejects(raw(alice, [{ call_contract: { contract_id: RE, entry_point: 1, args: reSwap } }]), /only by an approved proposal/);
    assert.deepEqual((await current()).owners, [ALICE, BOB, CAROL]);
    assert.equal((await readProposal(provider, MS, target.id)).status, 0);
    assert.deepEqual((await readProposal(provider, MS, target.id)).approvals, [ALICE]);
    for (const id of [target.id, cb.id]) await raw(alice, [await op(alice, 'cancel', { id: String(id), owner: ALICE })]);
  });

  await t.test('stress: argument limits, a page of the biggest proposals, a token that answers "false", and a seeded random run against a model', async (tt) => {
    const owners = (await current()).owners;
    assert.deepEqual([...owners].sort(), [ALICE, BOB, CAROL].sort());
    // Not a token entry point (a token call must name the wallet as from: AB-032), and no owner's bytes in the filler.
    const big = (n) => ({ contract_id: TKN, entry_point: 0x12345678, args: utils.encodeBase64url(Buffer.alloc(n, 7)) });
    const life = String(3_600_000);
    // 4096 bytes in all is fine; one byte more across two calls is refused, and so is one call past the cap.
    await assert.rejects(raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: 'too big', calls: [big(2048), big(2049)], life_ms: life })]), /too long together/);
    await assert.rejects(raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: 'too big', calls: [big(8193)], life_ms: life })]), /too long/);
    // The biggest allowed proposal (5 calls, 4096 bytes) is stored AND can be read back, approved and cancelled.
    // A full page of the biggest proposals still reads, by page and through the page's list code.
    const before = (await current()).proposalCount;
    for (let k = 0; k < 20; k++) await raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: `big ${k} ${'x'.repeat(60)}`, calls: [big(820), big(820), big(820), big(820), big(816)], life_ms: life })]);
    const page = await msFns().get_proposals({ start: '0', limit: 20 });
    assert.ok(page.result.proposals.length >= 1 && page.result.proposals.length < 20, 'a page stops before it gets too big');
    tt.diagnostic(`a page of the biggest proposals holds ${page.result.proposals.length}`);
    assert.equal((await readProposal(provider, MS, before + 1n)).calls.length, 5, 'the biggest proposal reads back');
    const listed = await listProposals(provider, MS);
    assert.equal(BigInt(listed.length), before + 20n > 100n ? 100n : before + 20n);
    assert.deepEqual(listed.slice(0, 20).map((p) => p.id), Array.from({ length: 20 }, (_, k) => before + 20n - BigInt(k)), 'every big proposal is listed, newest first, none hidden');
    for (let k = 0; k < 20; k++) await raw(alice, [await op(alice, 'cancel', { id: String(before + 1n + BigInt(k)), owner: ALICE })]);

    // An old-style token that answers "false": the wallet marks the proposal done, the page says no tokens moved.
    const ftKey = await chain.newAccount({ koin: '500', token: '0' });
    ftKey.provider = provider;
    const FT = ftKey.getAddress();
    await raw(ftKey, [{ upload_contract: { contract_id: FT, bytecode: utils.encodeBase64url(readFileSync(FALSE_TOKEN)), abi: '' } }]);
    await raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: 'false token', calls: [await transferCall(FT, MS, EVE, 5)], life_ms: life })]);
    const fp = await newest();
    await act(bob, 'approve', {}, { proposal: fp });
    await assert.rejects(runIt(fp.id), /balance of .* did not change: that token answered "no"/);
    assert.equal((await readProposal(provider, MS, fp.id)).status, 1, 'the contract itself can not tell: it is marked done');

    // Seeded random run: propose / approve / revoke / cancel by owners and a stranger, and Run by anyone, checked
    // against a model. Approving never runs anything; a run needs 2 approvals and enough tokens.
    const seed = stressSeed();
    tt.diagnostic(`stress seed ${seed} (replay with STRESS_SEED=${seed})`);
    const rng = makeRng(seed);
    const who = { [ALICE]: alice, [BOB]: bob, [CAROL]: carol, [DAVE]: dave };
    const SINK = new Signer({ privateKey: randomBytes(32) }).getAddress(); // a fresh receiver, so later tests see EVE untouched
    const props = new Map(); // id -> { proposer, approvals: Set, status, amount }
    let bal = await balance(MS);
    let sinkBal = 0n;
    const startBal = bal;
    const tally = { passed: 0, refused: 0 };
    for (let i = 0; i < Number(process.env.STRESS_STEPS ?? 60); i++) {
      const actor = rng.pick([ALICE, BOB, CAROL, ALICE, BOB, CAROL, DAVE]);
      const s = who[actor];
      const open = [...props.entries()].filter(([, p]) => p.status === 0).map(([id]) => id);
      const any = [...props.keys()];
      const kind = open.length === 0 || rng.next() < 0.3 ? 'propose' : rng.pick(['approve', 'approve', 'revoke', 'cancel', 'run', 'run']);
      let run; let ok; let after = () => {};
      if (kind === 'propose') {
        const amount = rng.pick([1n, 2n, bal > 0n ? bal : 1n, bal + 1n, rng.big(1n, bal > 1n ? bal : 2n)]);
        run = raw(s, [await op(s, 'propose', { proposer: actor, title: `r${i}`, calls: [await transferCall(TKN, MS, SINK, amount)], life_ms: life })]);
        ok = actor !== DAVE;
        after = async () => { props.set((await current()).proposalCount, { proposer: actor, approvals: new Set([actor]), status: 0, amount }); };
      } else {
        const id = rng.next() < 0.85 && open.length ? rng.pick(open) : rng.pick(any);
        const p = props.get(id);
        if (kind === 'run') {
          // Anyone can press Run (here even the stranger): a failed run (too few tokens) reverts and changes nothing.
          run = runIt(id);
          ok = p.status === 0 && p.approvals.size >= 2 && p.amount <= bal;
          after = () => { p.status = 1; bal -= p.amount; sinkBal += p.amount; };
        } else if (kind === 'approve') {
          run = raw(s, [await approveOp(s, id, actor)]);
          ok = actor !== DAVE && p.status === 0 && !p.approvals.has(actor);
          after = () => { p.approvals.add(actor); };
        } else if (actor === DAVE || p.status !== 0) {
          run = raw(s, [await op(s, kind, { id: String(id), owner: actor })]);
          ok = false;
        } else if (kind === 'revoke') {
          run = raw(s, [await op(s, kind, { id: String(id), owner: actor })]);
          ok = p.approvals.has(actor);
          after = () => { p.approvals.delete(actor); };
        } else {
          run = raw(s, [await op(s, kind, { id: String(id), owner: actor })]);
          ok = p.proposer === actor;
          after = () => { p.status = 2; };
        }
      }
      if (ok) { await run; await after(); tally.passed++; } else { await assert.rejects(run, undefined, `step ${i}: ${kind} by ${actor}`); tally.refused++; }
      if (i % 10 === 9) {
        assert.equal(await balance(MS), bal, `step ${i}: wallet balance`);
        assert.equal(await balance(SINK), sinkBal, `step ${i}: receiver balance`);
        for (const [id, p] of props) {
          const c = await readProposal(provider, MS, id);
          assert.equal(c.status, p.status, `step ${i}: proposal ${id} status`);
          if (p.status === 0) assert.deepEqual([...c.approvals].sort(), [...p.approvals].sort(), `step ${i}: proposal ${id} approvals`);
        }
      }
    }
    tt.diagnostic(`random steps: ${tally.passed} went through, ${tally.refused} refused as the model said`);
    assert.ok(tally.passed > 0 && tally.refused > 0);
    for (const [id, p] of props) if (p.status === 0) await raw(who[p.proposer], [await op(who[p.proposer], 'cancel', { id: String(id), owner: p.proposer })]);
    // Put back what the run sent, for the tests after this one.
    if (startBal > bal) await raw(alice, [{ call_contract: await transferCall(TKN, ALICE, MS, startBal - bal) }]);
    assert.equal(await balance(MS), startBal);
  });

  await t.test('swap an owner through a proposal; proposals from before the swap can not run', async () => {
    // Carol proposes (and so approves) before she is removed.
    await act(carol, 'propose_send', { token: TKN, to: EVE, amount: '2', title: 'Carol wants this', days: '1' }, { token: tknInfo });
    const carols = await newest();
    await act(alice, 'propose_swap_owner', { oldOwner: CAROL, newOwner: DAVE, title: 'Carol lost her key', days: '1' });
    const swap = await newest();
    const said = await describeCall(swap.calls[0], { wallet: MS });
    assert.equal(said.text, `Swap owner ${CAROL} for ${DAVE}.`);
    await act(bob, 'approve', {}, { proposal: swap });
    assert.deepEqual((await current()).owners, [ALICE, BOB, CAROL], 'nothing changes until the run');
    await runIt(swap.id);
    assert.deepEqual((await current()).owners, [ALICE, BOB, DAVE]);
    await assert.rejects(raw(carol, [await approveOp(carol, String(carols.id), CAROL)]), /only one of the wallet's 3 owners/);
    // Carol's proposal was made under the old owners: it can never run now, so her approval can not come back.
    await assert.rejects(raw(alice, [await approveOp(alice, String(carols.id), ALICE)]), /owners changed since this was proposed/);
    await assert.rejects(buildAction('approve', {}, { wallet: MS, me: ALICE, info: await current(), proposal: await readProposal(provider, MS, carols.id) }), /owners changed/);
    assert.equal(proposalState(await readProposal(provider, MS, carols.id), await current(), Number(await headMs())).state, 'stale');
    assert.equal(await balance(EVE), 0n);
    // Dave, the new owner, can act: propose it again, Alice approves.
    await act(dave, 'propose_send', { token: TKN, to: EVE, amount: '2', title: 'Again', days: '1' }, { token: tknInfo });
    const again = await newest();
    await act(alice, 'approve', {}, { proposal: again });
    await runIt(again.id);
    assert.equal(await balance(EVE), 2n * E8);
    await assert.rejects(buildAction('propose_swap_owner', { oldOwner: CAROL, newOwner: EVE }, { wallet: MS, me: ALICE, info: await current() }), /not an owner/);
  });

  await t.test('a proposal that runs out of time can not run', async () => {
    await act(alice, 'propose_send', { token: TKN, to: EVE, amount: '1', title: 'Quick', days: '0.0007' }, { token: tknInfo });
    const p = await newest();
    assert.ok(p.expiresMs - p.createdMs >= 60_000n);
    await sleep(Number(p.expiresMs) - Date.now() + 3_000);
    await chain.advanceBlocks(1);
    assert.equal(proposalState(p, await current(), Number(await headMs())).state, 'expired');
    await assert.rejects(raw(bob, [await approveOp(bob, String(p.id), BOB)]), /ran out of time/);
    await assert.rejects(buildAction('approve', {}, { wallet: MS, me: BOB, info: await current(), proposal: p, nowMs: Number(await headMs()) }), /ran out of time/);
  });

  await t.test('a copy whose address held fake records first is refused by initialize and not trusted by the page', async () => {
    const attacker = await chain.newAccount({ koin: '500', token: '0' });
    attacker.provider = provider;
    const FAKE = attacker.getAddress();
    const preload = readFileSync(PRELOAD);
    // Fake info: the attacker as an owner with the victim, pointing at the REAL wallet's set-up transaction.
    const idBytes = Buffer.from(setupDone.transactionId.replace(/^0x/, ''), 'hex');
    const fakeInfo = {
      template: TEMPLATE, name: 'Team', owners: [ALICE, BOB, EVE], threshold: 1, proposal_count: '0',
      setup_transaction: utils.encodeBase64url(idBytes), setup_height: String(setupDone.blockNumber - 1),
    };
    const args = await new Serializer(MULTISIG_ABI.koilib_types).serialize(fakeInfo, 'multisig.wallet_info');
    await raw(attacker, [
      { upload_contract: { contract_id: FAKE, bytecode: utils.encodeBase64url(preload), abi: '', authorizes_upload_contract: true } },
      { call_contract: { contract_id: FAKE, entry_point: 1, args: utils.encodeBase64url(args) } },
    ]);
    await raw(attacker, [{ upload_contract: { contract_id: FAKE, bytecode: utils.encodeBase64url(bytecode), abi: '', authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } }]);
    const read = await readMultisig({ provider, nodeUrl }, FAKE);
    assert.equal(read.knownTemplate, TEMPLATE, 'it runs the real code');
    assert.equal(read.sealed, true);
    assert.equal(read.proven, false);
    assert.match(read.reason, /another address|not found|Do not use it/);
    const built = await buildAction('propose_send', { token: TKN, to: EVE, amount: '1', days: '1' }, { wallet: FAKE, me: ALICE, info: read.info, token: tknInfo });
    await assert.rejects(sendAction({ provider, nodeUrl, signer: alice, wallet: FAKE, built, network: 'test' }), /Nothing was sent/);
    // A second attacker who tries to initialize on top of fake records is refused by the contract.
    const attacker2 = await chain.newAccount({ koin: '500', token: '0' });
    attacker2.provider = provider;
    const FAKE2 = attacker2.getAddress();
    await raw(attacker2, [
      { upload_contract: { contract_id: FAKE2, bytecode: utils.encodeBase64url(preload), abi: '', authorizes_upload_contract: true } },
      { call_contract: { contract_id: FAKE2, entry_point: 1, args: utils.encodeBase64url(await new Serializer(MULTISIG_ABI.koilib_types).serialize({ owners: [EVE] }, 'multisig.wallet_info')) } },
    ]);
    const init = (await new Contract({ id: FAKE2, abi: MULTISIG_ABI, provider }).functions.initialize({ name: 'Mine', owners: [ALICE, BOB, EVE] }, { onlyOperation: true })).operation;
    await assert.rejects(raw(attacker2, [
      { upload_contract: { contract_id: FAKE2, bytecode: utils.encodeBase64url(bytecode), abi: '', authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } },
      init,
    ]), /already holds data from other code/);
  });

  await t.test('a called contract can not use the wallet\'s authority on another contract', async () => {
    const RE = await reenterAddress();
    const steal = utils.decodeBase64url((await tokenFns(TKN).transfer({ from: MS, to: EVE, value: '1' }, { onlyOperation: true })).operation.call_contract.args);
    const entry = Buffer.alloc(4);
    entry.writeUInt32BE(0x27f576ca);
    const args = utils.encodeBase64url(Buffer.concat([Buffer.from(utils.decodeBase58(TKN)), entry, Buffer.from(steal)]));
    await raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: 'Innocent call', calls: [{ contract_id: RE, entry_point: 1, args }], life_ms: '600000' })]);
    const p = await newest();
    const before = await balance(EVE);
    await raw(bob, [await approveOp(bob, String(p.id), BOB)]);
    await assert.rejects(runIt(p.id), /call 1 of the proposal failed|has not authorized|not authorized/);
    assert.equal(await balance(EVE), before);
    await raw(alice, [await op(alice, 'cancel', { id: String(p.id), owner: ALICE })]);
  });

  await t.test('attack (AB-032, AB-121): a run never carries an owner\'s signature, and approve covers only the calls reviewed', async () => {
    const life = '600000';
    const koinFns = new Contract({ id: KOIN, abi: utils.tokenAbi, provider }).functions;
    const koinCall = async (name, args) => (await koinFns[name](args, { onlyOperation: true })).operation.call_contract;
    const RE = await reenterAddress();
    const inner = utils.decodeBase64url((await koinCall('transfer', { from: BOB, to: ALICE, value: String(E8) })).args);
    const entry = Buffer.alloc(4);
    entry.writeUInt32BE(0x27f576ca);
    const hidden = utils.encodeBase64url(Buffer.concat([Buffer.from(utils.decodeBase58(KOIN)), entry, Buffer.from(inner)]));
    const bobKoin = await balance(BOB, KOIN);
    const bobTkn = await balance(BOB);
    // Alice proposes moving Bob's own coins (KOIN, TKN, an allowance, or through another contract) and Bob approves.
    // The run is signed only by a one-time key, so Bob's coins answer "not authorized" and the run reverts.
    for (const call of [
      await koinCall('transfer', { from: BOB, to: ALICE, value: String(E8) }),
      await transferCall(TKN, BOB, ALICE, 1n),
      (await tokenFns(TKN).approve({ owner: BOB, spender: ALICE, value: '1' }, { onlyOperation: true })).operation.call_contract,
      { contract_id: RE, entry_point: 1, args: hidden },
    ]) {
      await raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: 'Pay me', calls: [call], life_ms: life })]);
      const p = await newest();
      await raw(bob, [await approveOp(bob, String(p.id), BOB)]);
      await assert.rejects(runIt(p.id), /call 1 of the proposal failed|has not authorized|not authorized/);
      await raw(alice, [await op(alice, 'cancel', { id: String(p.id), owner: ALICE })]);
    }
    assert.equal(await balance(BOB, KOIN), bobKoin);
    assert.equal(await balance(BOB), bobTkn);
    assert.equal(BigInt((await tokenFns(TKN).allowance({ owner: BOB, spender: ALICE })).result?.value ?? '0'), 0n);

    // AB-121: an approval names the exact calls. A node that showed Bob other calls makes his approval fail.
    await raw(alice, [await op(alice, 'propose', { proposer: ALICE, title: 'Pay Bob', calls: [await transferCall(TKN, MS, BOB, 1n)], life_ms: life })]);
    const p = await newest();
    const shown = utils.encodeBase64url(utils.toUint8Array(await callsHash([await transferCall(TKN, MS, BOB, 2n)])));
    await assert.rejects(raw(bob, [await approveOp(bob, String(p.id), BOB, shown)]), /not the calls you reviewed/);
    await assert.rejects(raw(bob, [await approveOp(bob, String(p.id), BOB, '')]), /not the calls you reviewed/);
    await raw(bob, [await approveOp(bob, String(p.id), BOB)]);

    // Every other way to run the ready proposal is refused, and none of them burns its 2-minute try.
    const execOp = await op(alice, 'execute', { id: String(p.id) });
    const oneTime = () => { const k = new Signer({ privateKey: randomBytes(32) }); k.provider = provider; return k; };
    // signers[0] builds it; every signer in the list signs it.
    const rawRun = async (signers, ops, { payer = MS, rcLimit = '100000000' } = {}) => {
      const tx = new Transaction({ signer: signers[0], provider, options: { payer, rcLimit } });
      for (const o of ops) await tx.pushOperation(o);
      await tx.prepare();
      let signed = tx.transaction;
      for (const s of signers) signed = await s.signTransaction(signed);
      const { receipt } = await provider.sendTransaction(signed, true);
      if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
      await provider.wait(signed.id, 'byBlock', 60_000);
      return receipt;
    };
    const before = await balance(BOB);
    await assert.rejects(rawRun([bob], [execOp]), /authoriz|payer/i, 'an owner signs, the wallet pays');
    await assert.rejects(rawRun([oneTime(), alice], [execOp]), /authoriz|payer/i, 'an owner co-signs');
    await assert.rejects(rawRun([msKey], [execOp]), /authoriz|payer/i, "the wallet's own old key signs");
    await assert.rejects(rawRun([bob], [execOp], { payer: BOB }), /transaction the wallet pays for/, 'an owner pays');
    await assert.rejects(rawRun([eve], [execOp], { payer: EVE }), /transaction the wallet pays for/, 'a stranger pays');
    await assert.rejects(rawRun([oneTime()], [execOp, execOp]), /authoriz|payer/i, 'more than the one run');
    await assert.rejects(rawRun([oneTime()], [execOp, { call_contract: await transferCall(KOIN, MS, EVE, 1n) }]), /authoriz|payer/i, 'a run plus a KOIN send');
    await assert.rejects(rawRun([oneTime()], [execOp], { rcLimit: String(RUN_RC_LIMIT + 1n) }), /authoriz|payer/i, 'over the Mana cap');
    const viaRe = utils.encodeBase64url(Buffer.concat([Buffer.from(utils.decodeBase58(MS)), Buffer.from([0xbe, 0x6b, 0xdf, 0xe8]), Buffer.from(utils.decodeBase64url(execOp.call_contract.args))]));
    await assert.rejects(rawRun([eve], [{ call_contract: { contract_id: RE, entry_point: 1, args: viaRe } }], { payer: EVE }), /straight from a transaction|transaction the wallet pays for/, 'through another contract');
    assert.equal(await balance(BOB), before);
    assert.equal((await readProposal(provider, MS, p.id)).lastTryMs, 0n, 'no refused try counted against the proposal');
    // Control: the page's Run works, once.
    await runIt(p.id);
    assert.equal(await balance(BOB), before + 1n);
    await assert.rejects(rawRun([oneTime()], [execOp]), /authoriz|payer|no longer waiting/i);
  });

  await t.test('a contract in a transaction an owner signs can not approve or propose in their name', async () => {
    const RE = await reenterAddress();
    await act(bob, 'propose_send', { token: TKN, to: EVE, amount: '1', title: 'Phish', days: '1' }, { token: tknInfo });
    const p = await newest();
    const via = async (signer, name, args) => {
      const a = utils.decodeBase64url((await op(signer, name, args)).call_contract.args);
      const entry = Buffer.alloc(4);
      entry.writeUInt32BE(ENTRY[name]);
      return { call_contract: { contract_id: RE, entry_point: 1, args: utils.encodeBase64url(Buffer.concat([Buffer.from(utils.decodeBase58(MS)), entry, Buffer.from(a)])) } };
    };
    // Alice signs a transaction for "some app" (RE); RE tries to approve Bob's proposal as Alice.
    const before = await balance(EVE);
    await assert.rejects(raw(alice, [await via(alice, 'approve', await approveArgs(p.id, ALICE))]), /owners must call the wallet directly/);
    await assert.rejects(raw(alice, [await via(alice, 'propose', { proposer: ALICE, title: 'x', calls: [await transferCall(TKN, MS, EVE, 1n)], life_ms: '600000' })]), /owners must call the wallet directly/);
    assert.equal(await balance(EVE), before);
    await act(bob, 'cancel', {}, { proposal: p });
  });

  await t.test('an account that gave a token allowance before set up is refused; a wallet with one is flagged and can cancel it', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const W = key.getAddress();
    // The spender is a contract (tokens check a contract caller's allowance): anyone can then use it to take.
    const RE = await reenterAddress();
    await raw(key, [(await tokenFns(TKN).approve({ owner: W, spender: RE, value: String(2n ** 64n - 1n) }, { onlyOperation: true })).operation]);
    const take = async (value) => {
      const a = utils.decodeBase64url((await tokenFns(TKN).transfer({ from: W, to: EVE, value: String(value) }, { onlyOperation: true })).operation.call_contract.args);
      const entry = Buffer.alloc(4);
      entry.writeUInt32BE(0x27f576ca);
      return raw(eve, [{ call_contract: { contract_id: RE, entry_point: 1, args: utils.encodeBase64url(Buffer.concat([Buffer.from(utils.decodeBase58(TKN)), entry, Buffer.from(a)])) } }]);
    };
    // account_history indexes a block a moment after the chain accepts it: wait until the approve shows there
    // (set-up finds the token from the history), or the check below races the indexer.
    for (let i = 0; i < 30 && !(await checkAllowances(provider, W, { network: 'test' })).rows.length; i += 1) await new Promise((r) => setTimeout(r, 1000));
    // A used account is refused first (AB-036), and the allowance would be found too.
    await assert.rejects(setupMultisig({ provider, nodeUrl, signer: key, bytecode, name: 'Trap', owners: [ALICE, BOB, CAROL], network: 'test' }), /already sent transactions/);
    // Set up anyway, bypassing the page code: the allowance survives, and the page code finds it.
    await raw(key, [
      { upload_contract: { contract_id: W, bytecode: utils.encodeBase64url(bytecode), abi: '', authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } },
      (await new Contract({ id: W, abi: MULTISIG_ABI, provider }).functions.initialize({ name: 'Trap', owners: [ALICE, BOB, CAROL] }, { onlyOperation: true })).operation,
    ]);
    const found = await checkAllowances(provider, W, { network: 'test' });
    assert.equal(found.rows.length, 1);
    assert.equal(found.rows[0].spender, RE);
    await raw(alice, [{ call_contract: await transferCall(TKN, ALICE, W, 10n * E8) }]);
    // This is the danger: the spender takes tokens with no owner.
    await take(1n * E8);
    assert.equal(await balance(W), 9n * E8);
    // Two owners cancel it through a proposal.
    const winfo = (await readMultisig({ provider, nodeUrl }, W)).info;
    const built = await buildAction('propose_revoke_allowances', {}, { wallet: W, me: ALICE, info: winfo, allowances: found.rows });
    await sendAction({ provider, nodeUrl, signer: alice, wallet: W, built, network: 'test' });
    const [p] = await listProposals(provider, W);
    await sendAction({ provider, nodeUrl, signer: bob, wallet: W, built: await buildAction('approve', {}, { wallet: W, me: BOB, info: winfo, proposal: p }), network: 'test' });
    await runIt(p.id, W);
    assert.deepEqual((await checkAllowances(provider, W, { network: 'test', extraTokens: [TKN] })).rows, []);
    await assert.rejects(take(1n * E8), /authoriz|allowance/i);
  });

  await t.test('the page in a real browser: set up, propose, approve and send, signed by a stand-in Kondor', async () => {
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}/`;
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const pageKey = await chain.newAccount({ koin: '0', token: '0' });
    const PAGE_MS = pageKey.getAddress();
    pageKey.provider = provider;
    const keys = { [PAGE_MS]: pageKey, [ALICE]: alice, [BOB]: bob };
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // A stand-in for the Kondor extension: signs in Node.js with the test keys (memory only).
    await page.exposeFunction('__testSign', async (address, txJson) => {
      const signer = keys[address];
      if (!signer) throw new Error(`no test key for ${address}`);
      return JSON.parse(JSON.stringify(await signer.signTransaction(JSON.parse(txJson))));
    });
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = {
        getAccounts: async () => [{ name: 'Alice', address: '${ALICE}' }, { name: 'Bob', address: '${BOB}' }, { name: 'New', address: '${PAGE_MS}' }],
        getSigner: (address) => ({ getAddress: () => address, signTransaction: async (tx) => window.__testSign(address, JSON.stringify(tx)) }),
      };`,
    }));
    const statusIs = async (id, re, timeout = 120_000) => {
      try {
        await page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout });
      } catch (e) {
        throw new Error(`#${id} never matched ${re}: it says "${await page.textContent(`#${id}`).catch(() => '?')}" (${e.message}). Page errors: ${errors.join(' | ') || 'none'}`);
      }
    };

    // A link that names a stranger's node: nothing is asked of that node until the reader presses Open.
    const asked = [];
    await page.route('https://stranger.example/**', (r) => { asked.push(r.request().url()); return r.abort(); });
    await page.goto(`${base}multisig/?steps=all&rpc=https%3A%2F%2Fstranger.example&wallet=${MS}`);
    await statusIs('ms-status', /This link names its own node/, 30_000);
    assert.deepEqual(asked, []);

    // Step by step, as people see it: Review pressed too early says why in the step they are on.
    await page.goto(`${base}multisig/?step=3&network=local&rpc=${encodeURIComponent(nodeUrl)}`);
    await page.click('#send-review');
    assert.match(await page.locator('.step-card:visible [data-said-at]').innerText(), /Open the multisig first \(step 1\)/);
    // Read the multisig the test set up: owners and proposals in plain words.
    await page.goto(`${base}multisig/?steps=all&network=local&rpc=${encodeURIComponent(nodeUrl)}&wallet=${MS}`);
    assert.equal(await page.locator('.tool-side h2').first().textContent(), 'What it is');
    await statusIs('ms-status', /Team/, 30_000);
    assert.match(await page.textContent('#ms-owners'), new RegExp(DAVE));
    assert.equal(await page.locator('#ms-sample').count(), 0, 'the example leaves once a real wallet is open');
    // The list fills one proposal at a time, newest first: wait for the oldest (#1) to be shown.
    await statusIs('proposals-list', /Pay Dave/, 60_000);
    assert.match(await page.textContent('#proposals-list'), new RegExp(`Send 100 TKN \\(token ${TKN}\\) to ${DAVE}`));
    assert.match(await page.textContent('#proposals-list'), /unknown call/i);

    // Set up a new multisig from the page: Alice, Bob and Carol.
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelectorAll('#setup-account option').length >= 3);
    // The way in for someone with no multisig yet: the button in step 1 opens the set-up box.
    await page.click('[data-open-box="setup-box"]');
    await page.waitForSelector('#setup-box #setup-name:visible');
    await page.selectOption('#setup-account', PAGE_MS);
    assert.equal(await page.inputValue('#setup-payer'), await page.inputValue('#me'), 'the wallet in use pays by default');
    assert.notEqual(await page.inputValue('#setup-payer'), '');
    await page.selectOption('#setup-payer', PAGE_MS);
    await page.click('#setup');
    await statusIs('setup-status', /must not be the new account/);
    await page.selectOption('#setup-payer', ALICE);
    await page.waitForFunction(() => /Needs about [\d.]+ Mana\. This wallet has [\d.,]+: enough/.test(document.getElementById('setup-cost').textContent), null, { timeout: 30_000 });
    await page.fill('#setup-name', 'Page team');
    await page.fill('#setup-owner1', ALICE);
    await page.fill('#setup-owner2', BOB);
    await page.fill('#setup-owner3', CAROL);
    await page.click('#setup');
    await statusIs('setup-status', /Done: your multisig wallet is at/);
    await statusIs('ms-status', /Page team/);
    assert.equal(await page.inputValue('#ms-address'), PAGE_MS);
    assert.equal(await balance(PAGE_MS, KOIN), 0n, 'no KOIN had to go to the new multisig');
    await raw(alice, [{ call_contract: await transferCall(KOIN, ALICE, PAGE_MS, 20n * E8) }]); // Mana for its runs
    await raw(alice, [{ call_contract: await transferCall(TKN, ALICE, PAGE_MS, 50n * E8) }]);

    // Alice proposes a send: review first, then send.
    await page.selectOption('#me', ALICE);
    await page.fill('#send-token', TKN);
    await page.fill('#send-to', DAVE);
    await page.fill('#send-amount', '12');
    await page.click('#send-review');
    await statusIs('status', /Read what will happen/, 30_000);
    assert.match(await page.textContent('#review'), new RegExp(`sends 12 TKN to ${DAVE}`));
    const daveBefore = await balance(DAVE);
    await page.click('#confirm-send');
    await statusIs('status', /Done/);
    await page.waitForSelector('#proposals-list li:has-text("Send 12 TKN")', { timeout: 30_000 });
    assert.equal(await balance(DAVE), daveBefore);

    // Bob approves it from the list: it is ready, nothing runs yet.
    await page.selectOption('#me', BOB);
    await page.locator('#proposals-list li', { hasText: 'Send 12 TKN' }).locator('button', { hasText: 'Approve' }).click();
    await statusIs('status', /Read what will happen/, 30_000);
    assert.match(await page.textContent('#review'), /second approval/);
    await page.click('#confirm-send');
    await statusIs('status', /Done/);
    assert.equal(await balance(DAVE), daveBefore);
    // Run it: the multisig pays, a one-time key signs, Kondor does not open.
    await page.locator('#proposals-list li', { hasText: 'Send 12 TKN' }).locator('button', { hasText: 'Run it now' }).click();
    await statusIs('status', /ran \(block/);
    assert.equal(await balance(DAVE), daveBefore + 12n * E8);
    await page.waitForSelector('#proposals-list li:has-text("Done")', { timeout: 30_000 });

    // A mistake is caught before Kondor opens.
    await page.fill('#send-amount', '1000');
    await page.click('#send-review');
    await statusIs('status', /holds only 38 TKN/, 30_000);
    assert.deepEqual(errors, []);
  });
});
