// The picture book's reward token on a real local chain in Docker: set up through the same code the
// mainnet guide uses, then claims (once per wallet, holders-only, capped), every refusal, a claim through
// another contract, pre-loaded and faked addresses, the sealed key, KCS-4 sends, allowances and burns, and the
// edge cases from the independent review. Never touches mainnet.
// Not part of "npm test". Run it with:   npm run test:book-rewards   (needs Docker)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Serializer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { U64_MAX, makeRng, stressSeed } from '../../local-chain/src/fuzz.js';
import {
  BOOK_TOKENS, ENTRY, REWARD_TOKEN_ABI, TEMPLATE, TEMPLATE_SHA256, buildClaim, buildSetupOperations, checkSettings, hasClaimed, readRewardToken, setupRewardToken,
} from '../src/rewards.js';
import {
  TEMPLATE_SHA256 as DAO_SHA256, buildCreateOperations, buildDeployOperations as daoDeployOps, buildProposeOperations, buildVoteOperations,
  buildWithdrawOperations, createDao, deployDaoContract, listDaos, listProposals, readBallot, readDao, readProposal, sendDaoAction,
} from '../../dao-voting/src/dao.js';
import { buildFastDao } from '../../dao-voting/e2e/build-test-contracts.js';

const PROJECT = 'koinos-tools-book-rewards-test';
const RPC_PORT = 8560;
const WASM = new URL('../contract/build/reward-token.wasm', import.meta.url);
const PRELOAD = new URL('../contract/build/test-contracts/preload.wasm', import.meta.url);
const PROXY = new URL('../contract/build/test-contracts/proxy.wasm', import.meta.url);
const E8 = 10n ** 8n;
const DAO_WASM = new URL('../../dao-voting/contract/build/dao-voting.wasm', import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('book reward token on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:book-rewards-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the published template', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'book-rewards-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;

  const bunKey = await chain.newAccount({ koin: '500', token: '0' });
  const BUN = bunKey.getAddress();
  const alice = await chain.newAccount({ koin: '100', token: '0' });
  const bob = await chain.newAccount({ koin: '100', token: '0' });
  const carol = await chain.newAccount({ koin: '100', token: '0' });
  const [ALICE, BOB, CAROL] = [alice, bob, carol].map((s) => s.getAddress());
  for (const s of [bunKey, alice, bob, carol]) s.provider = provider;

  const fns = (address, signer) => new Contract({ id: address, abi: REWARD_TOKEN_ABI, provider, signer }).functions;
  const balance = async (token, who) => BigInt((await fns(token).balance_of({ owner: who })).result?.value ?? '0');
  const supply = async (token) => BigInt((await fns(token).total_supply({})).result?.value ?? '0');
  const op = async (token, signer, name, args) => (await fns(token, signer)[name](args, { onlyOperation: true })).operation;
  const raw = async (signer, ops) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '200000000' } });
    for (const o of ops) await tx.pushOperation(o);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };
  const claim = async (signer, token, drop, account = signer.getAddress()) => raw(signer, [await buildClaim({ token, account, drop })]);
  const ser = new Serializer(REWARD_TOKEN_ABI.koilib_types);
  const entry = (name) => REWARD_TOKEN_ABI.methods[name].entry_point;
  // A call to the test proxy contract, which calls the token's `method` with `args` (and passes its refusals on).
  const viaProxy = async (proxy, token, method, args, type) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(entry(method));
    const body = Buffer.from(await ser.serialize(args, type));
    const all = Buffer.concat([Buffer.from(utils.decodeBase58(token)), head, body]);
    return { call_contract: { contract_id: proxy, entry_point: 1, args: utils.encodeBase64url(all) } };
  };
  // A call to the test preload contract: write `bytes` under `key` in storage space `space` of its address.
  const preloadWrite = (address, space, key, bytes) => {
    const all = Buffer.concat([Buffer.from([space, key.length]), Buffer.from(key), Buffer.from(bytes)]);
    return { call_contract: { contract_id: address, entry_point: 1, args: utils.encodeBase64url(all) } };
  };
  const fresh = async (koin = '200') => {
    const s = await chain.newAccount({ koin, token: '0' });
    s.provider = provider;
    return s;
  };
  const GOOD_INIT = { name: 'Bun Coin', symbol: 'BUN', decimals: 8, drops: [{ id: 'welcome', amount: '100', needs_balance: '0', max_claims: '0', claims: '0' }] };
  let bunSetup;
  const upload = (address, code, flags = true) => ({
    upload_contract: {
      contract_id: address, bytecode: utils.encodeBase64url(code), abi: '',
      authorizes_call_contract: flags, authorizes_transaction_application: flags, authorizes_upload_contract: flags,
    },
  });

  await t.test('settings are checked before anything is sent', () => {
    assert.throws(() => checkSettings({ ...BOOK_TOKENS.BUN, symbol: 'bun' }), /Symbol/);
    assert.throws(() => checkSettings({ ...BOOK_TOKENS.BUN, drops: [] }), /1 to 10 airdrops/);
    assert.throws(() => checkSettings({ ...BOOK_TOKENS.BUN, drops: Array.from({ length: 11 }, (_, i) => ({ id: `d${i}`, amount: 1n })) }), /1 to 10/);
    assert.throws(() => checkSettings({ ...BOOK_TOKENS.BUN, drops: [{ id: 'a', amount: 1n }, { id: 'a', amount: 2n }] }), /used twice/);
    assert.throws(() => checkSettings({ ...BOOK_TOKENS.BUN, drops: [{ id: 'Bad Id', amount: 1n }] }), /a-z, 0-9/);
    assert.throws(() => checkSettings({ ...BOOK_TOKENS.BUN, drops: [{ id: 'a', amount: 0n }] }), /more than 0/);
    assert.equal(checkSettings(BOOK_TOKENS.FLOUR).drops[0].amount, 20n * E8);
  });

  await t.test('set up: refusals, then one transaction uploads, seals and sets the airdrops', async () => {
    await assert.rejects(setupRewardToken({ provider, nodeUrl, signer: bunKey, bytecode, settings: BOOK_TOKENS.BUN, network: 'mainnet' }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(setupRewardToken({ provider, nodeUrl, signer: bunKey, bytecode: changed, settings: BOOK_TOKENS.BUN, network: 'test' }), /not a build published/);
    // The contract itself refuses the same mistakes (not only this code).
    const init = async (args) => op(BUN, bunKey, 'initialize', args);
    const good = { name: 'Bun Coin', symbol: 'BUN', decimals: 8, drops: [{ id: 'welcome', amount: '100', needs_balance: '0', max_claims: '0', claims: '0' }] };
    await assert.rejects(raw(bunKey, [upload(BUN, bytecode, false), await init(good)]), /all three 'authorizes' options/);
    await assert.rejects(raw(bunKey, [upload(BUN, bytecode), await init({ ...good, drops: [] })]), /1 to 10 airdrops/);
    await assert.rejects(raw(bunKey, [upload(BUN, bytecode), await init({ ...good, drops: [good.drops[0], good.drops[0]] })]), /must be different/);
    await assert.rejects(raw(bunKey, [upload(BUN, bytecode), await init({ ...good, drops: [{ ...good.drops[0], amount: '0' }] })]), /more than 0/);
    await assert.rejects(raw(bunKey, [upload(BUN, bytecode), await init({ ...good, drops: [{ ...good.drops[0], claims: '5' }] })]), /starts with 0 claims/);
    await assert.rejects(raw(bunKey, [upload(BUN, bytecode), await init({ ...good, drops: [{ ...good.drops[0], id: 'UPPER' }] })]), /airdrop id/);
    await assert.rejects(raw(bunKey, [upload(BUN, bytecode), await init({ ...good, symbol: 'b-n' })]), /symbol/);

    const steps = [];
    const done = await setupRewardToken({ provider, nodeUrl, signer: bunKey, bytecode, settings: BOOK_TOKENS.BUN, network: 'test', onStep: (s) => steps.push(s) });
    bunSetup = done;
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(done.read.proven, true);
    assert.equal(done.read.sealed, true);
    assert.equal(done.read.knownTemplate, TEMPLATE);
    assert.deepEqual(done.read.info.drops.map((d) => [d.id, d.amount, d.needsBalance, d.claims]), BOOK_TOKENS.BUN.drops.map((d) => [d.id, d.amount, d.needs_balance, 0n]));
    assert.deepEqual(done.read.info.drops.slice(0, 2).map((d) => [d.id, d.amount, d.needsBalance]), [['welcome', 100n * E8, 0n], ['holders', 50n * E8, E8]]);
    assert.equal(await supply(BUN), 0n, 'no coins exist until someone claims');
    const kcs4 = (await fns(BUN).get_info({})).result;
    assert.deepEqual(kcs4, { name: 'Bun Coin', symbol: 'BUN', decimals: 8 });
    t.diagnostic(`set up used ${done.rcUsed} rc`);
    await assert.rejects(setupRewardToken({ provider, nodeUrl, signer: bunKey, bytecode, settings: BOOK_TOKENS.BUN, network: 'test' }), /already has a contract/);
  });

  await t.test('claims: once per wallet, the coins are made right then', async () => {
    await claim(alice, BUN, 'welcome');
    assert.equal(await balance(BUN, ALICE), 100n * E8);
    assert.equal(await supply(BUN), 100n * E8);
    assert.equal(await hasClaimed(provider, BUN, ALICE, 'welcome'), true);
    assert.equal(await hasClaimed(provider, BUN, BOB, 'welcome'), false);
    await assert.rejects(claim(alice, BUN, 'welcome'), /already claimed/);
    await assert.rejects(claim(alice, BUN, 'nope'), /no airdrop with that id/);
    await claim(bob, BUN, 'welcome');
    assert.equal(await supply(BUN), 200n * E8);
    const r = (await readRewardToken({ provider, nodeUrl }, BUN)).info;
    assert.equal(r.drops[0].claims, 2n);
  });

  await t.test('chapter bonus airdrops: each once per wallet, on their own', async () => {
    const reader = await chain.newAccount({ koin: '100', token: '0' });
    let want = 0n;
    for (const d of BOOK_TOKENS.BUN.drops.filter((x) => x.id.startsWith('bonus-'))) {
      await claim(reader, BUN, d.id);
      want += d.amount;
      assert.equal(await balance(BUN, reader.getAddress()), want, d.id);
      await assert.rejects(claim(reader, BUN, d.id), /already claimed/, d.id);
    }
    assert.equal(want, 80n * E8);
  });

  await t.test('the claim event is on the chain', async () => {
    const receipt = await claim(carol, BUN, 'welcome');
    const ev = receipt.events.find((e) => e.name === 'reward_token.claim_event');
    assert.ok(ev, 'claim_event');
    const decoded = await ser.deserialize(ev.data, 'token.claim_event');
    assert.deepEqual(decoded, { account: CAROL, drop: 'welcome', value: String(100n * E8) });
    assert.ok(receipt.events.some((e) => e.name === 'token.mint_event'));
  });

  await t.test('holders-only airdrop: needs the token first', async () => {
    const dave = await chain.newAccount({ koin: '100', token: '0' });
    dave.provider = provider;
    await assert.rejects(claim(dave, BUN, 'holders'), /only for wallets that already hold/);
    await raw(alice, [await op(BUN, alice, 'transfer', { from: ALICE, to: dave.getAddress(), value: String(E8) })]);
    await claim(dave, BUN, 'holders');
    assert.equal(await balance(BUN, dave.getAddress()), 51n * E8);
    await claim(alice, BUN, 'holders');
    await assert.rejects(claim(alice, BUN, 'holders'), /already claimed/);
  });

  let PROXY_ID;
  await t.test('nobody can claim for someone else, or through another contract', async () => {
    const eve = await fresh();
    const EVE = eve.getAddress();
    // Alice signs a claim naming Eve: Eve did not sign.
    await assert.rejects(raw(alice, [await buildClaim({ token: BUN, account: EVE, drop: 'welcome' })]), /authoriz/i);
    // Eve signs a transaction that calls a contract which claims in her name: the token's caller check refuses it.
    const pKey = await fresh();
    PROXY_ID = pKey.getAddress();
    await raw(pKey, [upload(PROXY_ID, readFileSync(PROXY), false)]);
    await assert.rejects(raw(eve, [await viaProxy(PROXY_ID, BUN, 'claim', { account: EVE, drop: 'welcome' }, 'token.claim_args')]), /claim from your own wallet/);
    assert.equal(await hasClaimed(provider, BUN, EVE, 'welcome'), false);
    // Control: a contract may claim once for its OWN address (no worse than a new wallet).
    await raw(eve, [await viaProxy(PROXY_ID, BUN, 'claim', { account: PROXY_ID, drop: 'welcome' }, 'token.claim_args')]);
    assert.equal(await balance(BUN, PROXY_ID), 100n * E8);
    await assert.rejects(raw(eve, [await viaProxy(PROXY_ID, BUN, 'claim', { account: PROXY_ID, drop: 'welcome' }, 'token.claim_args')]), /this wallet already claimed/);
    // The token can not claim for itself.
    await assert.rejects(raw(alice, [await buildClaim({ token: BUN, account: BUN, drop: 'welcome' })]), /its own airdrops|authoriz/i);
    // Eve herself can.
    await claim(eve, BUN, 'welcome');
  });

  await t.test('a claim next to another contract call in the same transaction: only the reader\'s claim happens', async () => {
    const frank = await fresh();
    const FRANK = frank.getAddress();
    const before = await supply(BUN);
    await raw(frank, [
      await viaProxy(PROXY_ID, BUN, 'balance_of', { owner: FRANK }, 'token.balance_of_args'),
      await buildClaim({ token: BUN, account: FRANK, drop: 'welcome' }),
    ]);
    assert.equal(await balance(BUN, FRANK), 100n * E8);
    assert.equal(await supply(BUN), before + 100n * E8, 'exactly one claim was made');
    // The other contract trying to claim for the signer in the same transaction undoes the whole transaction.
    const gina = await fresh();
    await assert.rejects(raw(gina, [
      await buildClaim({ token: BUN, account: gina.getAddress(), drop: 'welcome' }),
      await viaProxy(PROXY_ID, BUN, 'claim', { account: gina.getAddress(), drop: 'holders' }, 'token.claim_args'),
    ]), /own wallet/);
    assert.equal(await hasClaimed(provider, BUN, gina.getAddress(), 'welcome'), false);
  });

  await t.test('holders-only after sending the coins away is refused, and refused claims are not counted', async () => {
    const hal = await fresh();
    const HAL = hal.getAddress();
    await claim(hal, BUN, 'welcome');
    await raw(hal, [await op(BUN, hal, 'transfer', { from: HAL, to: ALICE, value: String(100n * E8) })]);
    const countBefore = (await readRewardToken({ provider, nodeUrl }, BUN)).info.drops[1].claims;
    await assert.rejects(claim(hal, BUN, 'holders'), /only for wallets that already hold/);
    await assert.rejects(claim(hal, BUN, 'welcome'), /already claimed/);
    assert.equal((await readRewardToken({ provider, nodeUrl }, BUN)).info.drops[1].claims, countBefore);
    assert.equal(await hasClaimed(provider, BUN, HAL, 'holders'), false);
    await assert.rejects(hasClaimed(provider, BUN, HAL, 'no-such-drop'), /no airdrop with that id/);
    await assert.rejects(hasClaimed(provider, BUN, HAL, 'Bad Id'), /unknown id/);
  });

  await t.test('nobody can mint, and the token address key is useless after set up', async () => {
    await assert.rejects(raw(alice, [await op(BUN, alice, 'mint', { to: ALICE, value: '1' })]), /nobody can mint/);
    await assert.rejects(raw(bunKey, [await op(BUN, bunKey, 'mint', { to: BUN, value: '1' })]), /authoriz/i); // it can not even pay
    await assert.rejects(raw(bunKey, [await op(BUN, bunKey, 'initialize', { name: 'X', symbol: 'X', decimals: 8, drops: [{ id: 'x', amount: '1', needs_balance: '0', max_claims: '0', claims: '0' }] })]), /authoriz|already set up/i);
    await assert.rejects(raw(bunKey, [upload(BUN, bytecode)]), /authoriz/i);
    // It can not even pay for its own transactions.
    await assert.rejects(raw(bunKey, [await buildClaim({ token: BUN, account: ALICE, drop: 'welcome' })]), /authoriz/i);
  });

  await t.test('KCS-4: send, allowance, burn, and the supply follows', async () => {
    const before = await supply(BUN);
    await assert.rejects(raw(bob, [await op(BUN, bob, 'transfer', { from: BOB, to: ALICE, value: String(1000n * E8) })]), /insufficient balance/);
    await assert.rejects(raw(bob, [await op(BUN, bob, 'transfer', { from: ALICE, to: BOB, value: '1' })]), /not authorized/);
    await raw(bob, [await op(BUN, bob, 'approve', { owner: BOB, spender: ALICE, value: '5' })]);
    assert.equal((await fns(BUN).allowance({ owner: BOB, spender: ALICE })).result.value, '5');
    await raw(bob, [await op(BUN, bob, 'burn', { from: BOB, value: String(10n * E8) })]);
    assert.equal(await supply(BUN), before - 10n * E8);
    assert.equal(await balance(BUN, BOB), 90n * E8);
  });

  await t.test('KCS-4 edges: allowances spent by a contract, zero values, self and token-address sends, burns', async () => {
    const ivy = await fresh();
    const IVY = ivy.getAddress();
    await claim(ivy, BUN, 'welcome');
    // Ivy lets the proxy contract move 5 BUN. Anyone's transaction can then make it move up to that, and no more.
    await raw(ivy, [await op(BUN, ivy, 'approve', { owner: IVY, spender: PROXY_ID, value: String(5n * E8) })]);
    await raw(bob, [await viaProxy(PROXY_ID, BUN, 'transfer', { from: IVY, to: BOB, value: String(3n * E8) }, 'token.transfer_args')]);
    assert.equal((await fns(BUN).allowance({ owner: IVY, spender: PROXY_ID })).result.value, String(2n * E8));
    assert.equal(await balance(BUN, IVY), 97n * E8);
    await assert.rejects(raw(bob, [await viaProxy(PROXY_ID, BUN, 'transfer', { from: IVY, to: BOB, value: String(3n * E8) }, 'token.transfer_args')]), /from has not authorized/);
    await assert.rejects(raw(bob, [await viaProxy(PROXY_ID, BUN, 'burn', { from: IVY, value: String(3n * E8) }, 'token.burn_args')]), /from has not authorized/);
    await raw(bob, [await viaProxy(PROXY_ID, BUN, 'burn', { from: IVY, value: String(2n * E8) }, 'token.burn_args')]);
    assert.equal((await fns(BUN).allowance({ owner: IVY, spender: PROXY_ID })).result?.value ?? '0', '0');
    // AB-025: Ivy's OWN signature does not let another contract move her BUN. She signs a transaction that calls
    // the proxy (any app's contract), and it tries to send, burn or approve in her name: all refused, because the
    // token's check (SDK checkAccountAuthority) refuses a plain wallet's signature when another contract is the caller.
    const ivyBefore = await balance(BUN, IVY);
    await assert.rejects(raw(ivy, [await viaProxy(PROXY_ID, BUN, 'transfer', { from: IVY, to: BOB, value: String(1n * E8) }, 'token.transfer_args')]), /from has not authorized/);
    await assert.rejects(raw(ivy, [await viaProxy(PROXY_ID, BUN, 'burn', { from: IVY, value: String(1n * E8) }, 'token.burn_args')]), /from has not authorized/);
    await assert.rejects(raw(ivy, [await viaProxy(PROXY_ID, BUN, 'approve', { owner: IVY, spender: BOB, value: String(1n * E8) }, 'token.approve_args')]), /not authorized/);
    assert.equal(await balance(BUN, IVY), ivyBefore);
    assert.equal((await fns(BUN).allowance({ owner: IVY, spender: BOB })).result?.value ?? '0', '0');
    // Zero-value sends and burns are refused, so no contract can fake an event in someone's name.
    await assert.rejects(raw(bob, [await viaProxy(PROXY_ID, BUN, 'transfer', { from: ALICE, to: BOB, value: '0' }, 'token.transfer_args')]), /send more than 0/);
    await assert.rejects(raw(bob, [await viaProxy(PROXY_ID, BUN, 'burn', { from: ALICE, value: '0' }, 'token.burn_args')]), /burn more than 0/);
    await assert.rejects(raw(ivy, [await op(BUN, ivy, 'transfer', { from: IVY, to: BOB, value: '0' })]), /send more than 0/);
    // Other refusals.
    await assert.rejects(raw(ivy, [await op(BUN, ivy, 'approve', { owner: IVY, spender: IVY, value: '1' })]), /must differ/);
    await assert.rejects(raw(ivy, [await op(BUN, ivy, 'transfer', { from: IVY, to: IVY, value: '1' })]), /must differ/);
    await assert.rejects(raw(ivy, [await op(BUN, ivy, 'transfer', { from: IVY, to: BUN, value: '1' })]), /token itself/);
    await assert.rejects(raw(ivy, [await op(BUN, ivy, 'burn', { from: IVY, value: String(1000n * E8) })]), /insufficient balance/);
    await assert.rejects(raw(bob, [await op(BUN, bob, 'burn', { from: IVY, value: '1' })]), /not authorized/);
    await assert.rejects(raw(bob, [await op(BUN, bob, 'approve', { owner: IVY, spender: BOB, value: '1' })]), /not authorized/);
  });

  await t.test('ten airdrops work; the contract itself refuses an eleventh', async () => {
    const tenKey = await fresh('500');
    const drops = Array.from({ length: 10 }, (_, i) => ({ id: `d${i}`, amount: BigInt(i + 1) * E8, needs_balance: 0n, max_claims: 0n }));
    const done = await setupRewardToken({ provider, nodeUrl, signer: tenKey, bytecode, settings: { name: 'Ten', symbol: 'TEN', decimals: 8, drops }, network: 'test' });
    await claim(alice, done.wallet, 'd9');
    assert.equal(await balance(done.wallet, ALICE), 10n * E8);
    const elevenKey = await fresh('500');
    const eleven = Array.from({ length: 11 }, (_, i) => ({ id: `d${i}`, amount: '1', needs_balance: '0', max_claims: '0', claims: '0' }));
    await assert.rejects(raw(elevenKey, [upload(elevenKey.getAddress(), bytecode), await op(elevenKey.getAddress(), elevenKey, 'initialize', { ...GOOD_INIT, drops: eleven })]), /1 to 10 airdrops/);
  });

  await t.test('upload and set up in two transactions: nothing works before, strangers can not set it up, never twice, never proven', async () => {
    const key = await fresh('500');
    const X = key.getAddress();
    await raw(key, [upload(X, bytecode)]);
    await assert.rejects(fns(X).has_claimed({ account: ALICE, drop: 'welcome' }), /not set up yet/);
    await assert.rejects(raw(alice, [await buildClaim({ token: X, account: ALICE, drop: 'welcome' })]), /not set up yet/);
    const notSet = await readRewardToken({ provider, nodeUrl }, X);
    assert.equal(notSet.notSetUp, true);
    assert.equal(notSet.proven, false);
    // A stranger can not set it up in its name.
    await assert.rejects(raw(carol, [await op(X, carol, 'initialize', GOOD_INIT)]), /authoriz/i);
    // Its own key can (it has not been sealed yet)...
    await raw(key, [await op(X, key, 'initialize', GOOD_INIT)]);
    // ...but only once, whoever pays.
    await assert.rejects(raw(carol, [await op(X, carol, 'initialize', GOOD_INIT)]), /already set up/);
    // And a token set up like this is never shown as proven: its set-up is not one upload + initialize.
    const read = await readRewardToken({ provider, nodeUrl }, X);
    assert.equal(read.isRewardToken, true);
    assert.equal(read.proven, false);
    assert.match(read.reason, /not an upload followed by initialize/);
  });

  await t.test('fake info that points at the real BUN set-up is not trusted', async () => {
    const key = await fresh('500');
    const F = key.getAddress();
    await raw(key, [upload(F, readFileSync(PRELOAD), false)]);
    const real = (await fns(BUN).get_reward_info({})).result;
    assert.ok(real.setup_transaction && bunSetup.transactionId);
    const fake = await ser.serialize({ ...real, drops: real.drops.map((d) => ({ ...d, claims: '0' })) }, 'token.reward_info');
    await raw(key, [preloadWrite(F, 0, [], fake)]);
    await raw(key, [upload(F, bytecode)]);
    const read = await readRewardToken({ provider, nodeUrl }, F);
    assert.equal(read.isRewardToken, true);
    assert.equal(read.sealed, true);
    assert.equal(read.proven, false);
    assert.match(read.reason, /another address/);
  });

  await t.test('pre-loaded records in any space the token reads make set up fail', async () => {
    const twentySix = [4, ...utils.decodeBase58(ALICE)];
    const fifty = [...utils.decodeBase58(ALICE), ...utils.decodeBase58(BOB)];
    const cases = [
      ['info (name only)', 0, [], await ser.serialize({ name: 'Bun Coin' }, 'token.reward_info')],
      ['supply', 1, [], await ser.serialize({ value: '5' }, 'token.uint64')],
      ['balance under the empty key', 2, [], await ser.serialize({ value: '5' }, 'token.uint64')],
      ['allowance', 3, fifty, await ser.serialize({ value: '5' }, 'token.uint64')],
      ['allowance under the empty key', 3, [], await ser.serialize({ value: '5' }, 'token.uint64')],
      ['claimed', 4, twentySix, await ser.serialize({ value: true }, 'token.boole')],
      ['claimed under the empty key', 4, [], await ser.serialize({ value: true }, 'token.boole')],
    ];
    for (const [what, space, k, bytes] of cases) {
      const key = await fresh('500');
      const P = key.getAddress();
      await raw(key, [upload(P, readFileSync(PRELOAD), false)]);
      await raw(key, [preloadWrite(P, space, k, bytes)]);
      const init = await op(P, key, 'initialize', GOOD_INIT);
      await assert.rejects(raw(key, [upload(P, bytecode), init]), /already holds data from other code|already set up/, what);
    }
  });

  // Like the real Kondor: it signs, then hands back the operations written its own way (keys in another order,
  // base64 with +/ and padding) and the chain id the same way; with rc, it also sets its own Mana limit (a new id).
  const kondorLike = (key, { rc, ops } = {}) => ({
    getAddress: () => key.getAddress(),
    async signTransaction(tx) {
      const pad = (v) => `${v.replace(/-/g, '+').replace(/_/g, '/')}${'='.repeat((4 - (v.length % 4)) % 4)}`;
      let t = JSON.parse(JSON.stringify(tx));
      if (rc || ops) {
        const h = t.header;
        t = await Transaction.prepareTransaction({ header: { chain_id: h.chain_id, rc_limit: rc ?? h.rc_limit, nonce: h.nonce, payer: h.payer }, operations: ops ?? t.operations });
      }
      const signed = await key.signTransaction(t);
      const rewritten = signed.operations.map((o) => (o.upload_contract
        ? { upload_contract: { authorizes_upload_contract: o.upload_contract.authorizes_upload_contract, abi: o.upload_contract.abi, bytecode: pad(o.upload_contract.bytecode), contract_id: o.upload_contract.contract_id, authorizes_transaction_application: o.upload_contract.authorizes_transaction_application, authorizes_call_contract: o.upload_contract.authorizes_call_contract } }
        : { call_contract: { args: pad(o.call_contract.args), entry_point: o.call_contract.entry_point, contract_id: o.call_contract.contract_id } }));
      return { ...signed, header: { ...signed.header, chain_id: pad(signed.header.chain_id) }, operations: rewritten };
    },
  });

  await t.test('Kondor writes the signed set-up its own way, and may set its own Mana limit: still set up; other operations refused', async () => {
    const kKey = await chain.newAccount({ koin: '500', token: '0' });
    const settings = { ...BOOK_TOKENS.FLOUR, name: 'Kondor Flour', symbol: 'KFLOUR' };
    // A wallet that signed something else (a safety switch off) under the same header: refused, nothing sent.
    const ops = JSON.parse(JSON.stringify(await buildSetupOperations({ wallet: kKey.getAddress(), bytecode, settings })));
    ops[0].upload_contract.authorizes_upload_contract = false;
    await assert.rejects(setupRewardToken({ provider, nodeUrl, signer: kondorLike(kKey, { ops }), bytecode, settings, network: 'test' }), /not the one that was built/);
    assert.equal((await readRewardToken({ provider, nodeUrl }, kKey.getAddress())).exists, false, 'nothing was sent');
    // A Mana limit above what the account has: refused.
    await assert.rejects(setupRewardToken({ provider, nodeUrl, signer: kondorLike(kKey, { rc: '99999999999999' }), bytecode, settings, network: 'test' }), /Mana limit above|does not have the rc/);
    assert.equal((await readRewardToken({ provider, nodeUrl }, kKey.getAddress())).exists, false, 'still nothing sent');
    // Its own (lower) Mana limit and its own way of writing: set up, proven, sealed.
    const mana = BigInt((await provider.call('chain.get_account_rc', { account: kKey.getAddress() })).rc);
    const done = await setupRewardToken({ provider, nodeUrl, signer: kondorLike(kKey, { rc: String(mana / 2n) }), bytecode, settings, network: 'test' });
    assert.equal(done.read.proven, true);
    assert.equal(done.read.sealed, true);
  });

  await t.test('a capped airdrop stops at its limit; a second token has its own claims', async () => {
    const fKey = await chain.newAccount({ koin: '500', token: '0' });
    fKey.provider = provider;
    const settings = { ...BOOK_TOKENS.FLOUR, drops: [{ id: 'market', amount: 20n * E8, needs_balance: 0n, max_claims: 2n }] };
    // Plain text Kondor copy (same id) without a new Mana limit: set up too.
    const done = await setupRewardToken({ provider, nodeUrl, signer: kondorLike(fKey), bytecode, settings, network: 'test' });
    const FLOUR = done.wallet;
    await claim(alice, FLOUR, 'market');
    await claim(bob, FLOUR, 'market');
    await assert.rejects(claim(carol, FLOUR, 'market'), /fully claimed/);
    assert.equal(await supply(FLOUR), 40n * E8);
    assert.equal(await balance(FLOUR, ALICE), 20n * E8);
    await assert.rejects(claim(alice, FLOUR, 'welcome'), /no airdrop with that id/);
  });

  await t.test('an address that held other code first is refused, and not trusted', async () => {
    const pKey = await chain.newAccount({ koin: '500', token: '0' });
    pKey.provider = provider;
    const P = pKey.getAddress();
    await raw(pKey, [upload(P, readFileSync(PRELOAD), false)]);
    const fake = await ser.serialize({ value: String(1_000_000n * E8) }, 'token.uint64');
    await raw(pKey, [preloadWrite(P, 2, utils.decodeBase58(ALICE), fake)]);
    const init = await op(P, pKey, 'initialize', { name: 'Bun Coin', symbol: 'BUN', decimals: 8, drops: [{ id: 'welcome', amount: '100', needs_balance: '0', max_claims: '0', claims: '0' }] });
    await assert.rejects(raw(pKey, [upload(P, bytecode), init]), /already holds data from other code/);
    const read = await readRewardToken({ provider, nodeUrl }, P);
    assert.equal(read.isRewardToken, false);
    assert.equal(read.proven, false);
  });

  await t.test('the entry points the book uses match the contract', () => {
    assert.equal(ENTRY.claim, 0xdd1b3c31);
    assert.equal(ENTRY.initialize, 0x470ebe82);
  });

  // Hard edge tests before mainnet (thread "Stress-test every contract before mainnet"). Seeded: a failure
  // replays with STRESS_SEED=<the printed seed>. STRESS_STEPS sets the random run's length.
  await t.test('stress: random claims, sends, allowances and burns at the u64 edges, checked against a model (seeded)', async () => {
    const rng = makeRng(stressSeed());
    t.diagnostic(`stress seed ${rng.seed}`);
    const STEPS = Number(process.env.STRESS_STEPS || 80);
    const HALF = 2n ** 63n;
    const drops = [
      { id: 'one', amount: 1n, needs_balance: 0n, max_claims: 0n },
      { id: 'half', amount: HALF, needs_balance: 0n, max_claims: 2n }, // two claims would take the supply to 2^64: the second overflows unless burns made room
      { id: 'rich', amount: 5n, needs_balance: HALF, max_claims: 0n },
      { id: 'near', amount: HALF - 2n, needs_balance: 0n, max_claims: 0n }, // the second claim overflows
    ];
    const S = (await setupRewardToken({ provider, nodeUrl, signer: await fresh('500'), bytecode, settings: { name: 'Stress', symbol: 'STR', decimals: 0, drops }, network: 'test' })).wallet;
    const pKey = await fresh();
    const PX = pKey.getAddress();
    await raw(pKey, [upload(PX, readFileSync(PROXY), false)]);
    const actors = [await fresh(), await fresh(), await fresh(), await fresh()];
    const ADDR = actors.map((a) => a.getAddress());
    const anyone = [...ADDR, PX, S];

    // The model.
    const bal = new Map(ADDR.map((a) => [a, 0n]));
    const allow = new Map(); // `${owner}|${spender}` -> bigint
    const claimed = new Set();
    const claims = new Map(drops.map((d) => [d.id, 0n]));
    let supplyM = 0n;
    const b = (a) => bal.get(a) ?? 0n;
    const al = (o, s) => allow.get(`${o}|${s}`) ?? 0n;

    // What the token should do: null (works) or the refusal it gives. viaProxy: the proxy contract is the caller.
    // Through a contract, only an allowance counts: the SDK's checkAccountAuthority refuses a plain wallet's
    // signature when another contract is the caller.
    const spendOk = (from, signer, value, viaProxy) => {
      if (viaProxy) return al(from, PX) >= value ? 'allowance' : null;
      return signer === from ? 'signature' : null;
    };
    const predict = (kind, x) => {
      if (kind === 'claim') {
        const d = drops.find((y) => y.id === x.drop);
        if (!d) return /no airdrop with that id/;
        if (claimed.has(`${d.id}|${x.signer}`)) return /already claimed/;
        if (d.max_claims !== 0n && claims.get(d.id) >= d.max_claims) return /fully claimed/;
        if (d.needs_balance > 0n && b(x.signer) < d.needs_balance) return /already hold this token/;
        if (supplyM > U64_MAX - d.amount) return /supply would overflow/;
        return null;
      }
      if (kind === 'transfer') {
        if (x.from === x.to) return /must differ/;
        if (x.to === S) return /token itself/;
        if (x.value === 0n) return /send more than 0/;
        if (!spendOk(x.from, x.signer, x.value, x.viaProxy)) return /not authorized/;
        if (b(x.from) < x.value) return /insufficient balance/;
        return null;
      }
      if (kind === 'burn') {
        if (x.value === 0n) return /burn more than 0/;
        if (!spendOk(x.from, x.signer, x.value, x.viaProxy)) return /not authorized/;
        if (b(x.from) < x.value) return /insufficient balance/;
        return null;
      }
      if (kind === 'approve') {
        if (x.owner === x.spender) return /must differ/;
        if (x.signer !== x.owner) return /not authorized/;
        return null;
      }
      throw new Error(kind);
    };
    const apply = (kind, x) => {
      if (kind === 'claim') {
        const d = drops.find((y) => y.id === x.drop);
        claimed.add(`${d.id}|${x.signer}`);
        claims.set(d.id, claims.get(d.id) + 1n);
        supplyM += d.amount;
        bal.set(x.signer, b(x.signer) + d.amount);
      } else if (kind === 'transfer' || kind === 'burn') {
        if (spendOk(x.from, x.signer, x.value, x.viaProxy) === 'allowance') allow.set(`${x.from}|${PX}`, al(x.from, PX) - x.value);
        bal.set(x.from, b(x.from) - x.value);
        if (kind === 'transfer') bal.set(x.to, b(x.to) + x.value);
        else supplyM -= x.value;
      } else if (kind === 'approve') {
        allow.set(`${x.owner}|${x.spender}`, x.value);
      }
    };

    const tally = { passed: 0, refused: 0 };
    for (let step = 0; step < STEPS; step++) {
      const si = rng.int(0, actors.length - 1);
      const signer = actors[si];
      const SIGNER = ADDR[si];
      const kind = rng.pick(['claim', 'claim', 'transfer', 'transfer', 'transfer', 'burn', 'approve', 'approve']);
      const proxied = kind !== 'claim' && kind !== 'approve' && rng.next() < 0.4;
      let x;
      let operation;
      if (kind === 'claim') {
        x = { signer: SIGNER, drop: rng.pick([...drops.map((d) => d.id), 'nope']) };
        operation = await buildClaim({ token: S, account: SIGNER, drop: x.drop });
      } else if (kind === 'approve') {
        x = { signer: SIGNER, owner: rng.next() < 0.8 ? SIGNER : rng.pick(ADDR), spender: rng.next() < 0.6 ? PX : rng.pick(ADDR), value: rng.edgeAmount(b(SIGNER)) };
        operation = await op(S, signer, 'approve', { owner: x.owner, spender: x.spender, value: String(x.value) });
      } else {
        const from = rng.next() < 0.7 ? SIGNER : rng.pick(ADDR);
        x = { signer: SIGNER, from, to: rng.pick(anyone), value: rng.edgeAmount(b(from)), viaProxy: proxied };
        if (kind === 'burn') delete x.to;
        const args = kind === 'transfer' ? { from: x.from, to: x.to, value: String(x.value) } : { from: x.from, value: String(x.value) };
        operation = proxied
          ? await viaProxy(PX, S, kind, args, kind === 'transfer' ? 'token.transfer_args' : 'token.burn_args')
          : await op(S, signer, kind, args);
      }
      const want = predict(kind, x);
      const what = `step ${step}: ${kind} ${JSON.stringify(x, (k, v) => (typeof v === 'bigint' ? v.toString() : v))}`;
      if (want) {
        await assert.rejects(raw(signer, [operation]), want, what);
        tally.refused++;
      } else {
        await raw(signer, [operation]).catch((e) => assert.fail(`${what}: ${e.message}`));
        apply(kind, x);
        tally.passed++;
      }
    }
    t.diagnostic(`random run: ${tally.passed} worked, ${tally.refused} refused as expected`);
    assert.ok(tally.passed > 0 && tally.refused > 0);

    // The chain matches the model: every balance, the supply (= the sum of balances), every allowance, and the
    // allowance lists in both directions.
    let sum = 0n;
    for (const a of anyone) {
      assert.equal(await balance(S, a), b(a), `balance of ${a}`);
      sum += b(a);
    }
    assert.equal(await supply(S), supplyM);
    assert.equal(supplyM, sum, 'the supply is the sum of the balances');
    for (const o of ADDR) {
      const want = [...ADDR, PX].filter((s) => s !== o && allow.has(`${o}|${s}`)).map((s) => [s, al(o, s)]);
      const sorted = [...want].sort((p, q) => Buffer.compare(Buffer.from(utils.decodeBase58(p[0])), Buffer.from(utils.decodeBase58(q[0]))));
      const up = (await fns(S).get_allowances({ owner: o, limit: 100 })).result?.allowances ?? [];
      assert.deepEqual(up.map((y) => [y.spender, BigInt(y.value ?? '0')]), sorted, `allowances of ${o}`);
      const down = (await fns(S).get_allowances({ owner: o, limit: 100, descending: true })).result?.allowances ?? [];
      assert.deepEqual(down.map((y) => [y.spender, BigInt(y.value ?? '0')]), [...sorted].reverse(), `allowances of ${o}, newest first`);
      // One page of 1 at a time, both ways: nothing skipped or listed twice at page edges.
      for (const descending of [false, true]) {
        const walked = [];
        let start;
        for (;;) {
          const page = (await fns(S).get_allowances({ owner: o, limit: 1, descending, ...(start && { start }) })).result?.allowances ?? [];
          if (page.length === 0) break;
          walked.push(page[0].spender);
          start = page[0].spender;
        }
        assert.deepEqual(walked, (descending ? [...sorted].reverse() : sorted).map((x) => x[0]), `paged allowances of ${o}`);
      }
    }
  });
  // Carl, 2026-12-08: a BUN DAO on mainnet in our shared DAO voting contract. Proven here first, with the real BUN build:
  // votes lock BUN, change, come back before the end, results count at the end, and every locked BUN goes home.
  await t.test('a BUN DAO: our shared DAO voting contract locks, counts and returns BUN', async () => {
    assert.ok(existsSync(DAO_WASM), 'build the DAO contract first: npm run build:dao-contract');
    const daoCode = readFileSync(DAO_WASM);
    assert.equal(createHash('sha256').update(daoCode).digest('hex'), DAO_SHA256);
    const voters = [await fresh(), await fresh(), await fresh()];
    const [V1, V2, V3] = voters.map((s) => s.getAddress());
    for (const v of voters) await claim(v, BUN, 'welcome');
    for (const who of [V1, V2, V3]) assert.equal(await balance(BUN, who), 100n * E8);

    // The real shared DAO contract, uploaded the way the DAO voting page does it, then a BUN DAO made in it.
    const sharedKey = await fresh('500');
    const S = sharedKey.getAddress();
    const up = await deployDaoContract({ provider, nodeUrl, signer: sharedKey, bytecode: daoCode, network: 'test' });
    t.diagnostic(`uploading the shared DAO contract used ${up.rcUsed} rc`);
    const rules = { name: 'BUN DAO', token: BUN, threshold: '10', quorum: '30', minDays: '3', maxDays: '14', passPercent: '50' };
    const made = await createDao({ provider, nodeUrl, signer: voters[0], contract: S, network: 'test', form: rules, allowUnverified: true });
    t.diagnostic(`making the BUN DAO used ${made.rcUsed} rc`);
    const D = made.dao;
    const r = await readDao({ nodeUrl, provider, address: S, dao: D });
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.settings.token, BUN);
    assert.equal(r.settings.proposalThreshold, 10n * E8);
    assert.equal(r.settings.quorum, 30n * E8);

    const act = (signer, args) => sendDaoAction({ provider, nodeUrl, signer, contract: S, dao: D, network: 'test', allowUnverified: true, ...args });
    const nobody = await fresh();
    await assert.rejects(act(nobody, { action: 'propose', form: { title: 'No BUN', days: '3' } }), /proposal threshold/);
    await act(voters[0], { action: 'propose', form: { title: 'Bake a new kind of bun?', days: '3' } });
    const id = (await listProposals({ provider, address: S, dao: D, limit: 1 }))[0].id;
    assert.equal(await balance(BUN, V1), 100n * E8, 'starting a poll locks nothing');

    await act(voters[0], { action: 'vote', id, choice: 'yes', amount: '40' });
    await act(voters[1], { action: 'vote', id, choice: 'no', amount: '25' });
    assert.equal(await balance(BUN, V1), 60n * E8);
    assert.equal(await balance(BUN, S), 65n * E8, 'the DAO contract holds exactly the locked BUN');
    await act(voters[1], { action: 'vote', id, choice: 'yes', amount: '5' });
    assert.deepEqual(await readBallot({ provider, address: S, dao: D, id, voter: V2 }), { choice: 'yes', locked: 30n * E8, weight: 30n * E8 });
    let p = await readProposal({ provider, address: S, dao: D, id });
    assert.equal(p.yes, 70n * E8);
    assert.equal(p.no, 0n);

    // Taking BUN back before the end removes the vote and returns every BUN.
    await act(voters[1], { action: 'withdraw', id });
    assert.equal(await balance(BUN, V2), 100n * E8);
    p = await readProposal({ provider, address: S, dao: D, id });
    assert.equal(p.yes, 40n * E8);
    // Locked BUN can't be spent twice: a voter can't lock more than they hold.
    await assert.rejects(act(voters[2], { action: 'vote', id, choice: 'no', amount: '101' }), /balance|more than|enough|insufficient/i);
    assert.equal(await balance(BUN, V3), 100n * E8);
    await act(voters[0], { action: 'withdraw', id });
    assert.equal(await balance(BUN, S), 0n);
    assert.equal(await balance(BUN, V1), 100n * E8);

    // The end of a vote, with the TEST ONLY fast-clock build (a day = 24 s): passed, and a day after the end anyone returns the BUN.
    const fastKey = await fresh('500');
    const F = fastKey.getAddress();
    await raw(fastKey, daoDeployOps(F, buildFastDao()));
    const init = { creator: V3, name: 'Fast BUN', token: BUN, proposal_threshold: String(10n * E8), quorum: String(30n * E8), min_days: 1, max_days: 2, pass_bps: 5000 };
    await raw(voters[2], await buildCreateOperations(F, init));
    const FD = (await listDaos({ provider, address: F, limit: 1 }))[0].id;
    await raw(voters[2], await buildProposeOperations(F, { dao: String(FD), proposer: V3, title: 'Fast', link: '', start_delay_hours: 0, days: 1 }));
    const fid = (await listProposals({ provider, address: F, dao: FD, limit: 1 }))[0].id;
    await raw(voters[0], await buildVoteOperations(F, { dao: FD, id: fid, voter: V1, choice: 1, add: 20n * E8, token: BUN, approve: true }));
    await raw(voters[1], await buildVoteOperations(F, { dao: FD, id: fid, voter: V2, choice: 2, add: 15n * E8, token: BUN, approve: true }));
    const end = (await readProposal({ provider, address: F, dao: FD, id: fid })).end;
    while (Number((await provider.getHeadInfo()).head_block_time) < end + 1000) await sleep(2000);
    assert.equal((await readProposal({ provider, address: F, dao: FD, id: fid })).result, 'passed');
    // Shared DAO voting /3: votes stay locked for 24 hours after the end (24 s here), then anyone may send them home.
    await assert.rejects(async () => raw(nobody, await buildWithdrawOperations(F, { dao: FD, id: fid, voter: V1 })), /locked for 24 hours after voting ends/);
    assert.equal(await balance(BUN, F), 35n * E8, 'nothing left the DAO before that');
    while (Number((await provider.getHeadInfo()).head_block_time) < end + 24_000 + 1000) await sleep(2000);
    await raw(nobody, await buildWithdrawOperations(F, { dao: FD, id: fid, voter: V1 }));
    await raw(nobody, await buildWithdrawOperations(F, { dao: FD, id: fid, voter: V2 }));
    assert.equal(await balance(BUN, F), 0n, 'every locked BUN went back');
    assert.equal(await balance(BUN, V1), 100n * E8);
    assert.equal(await balance(BUN, V2), 100n * E8);
    assert.equal(await balance(BUN, nobody.getAddress()), 0n);
  });
});
