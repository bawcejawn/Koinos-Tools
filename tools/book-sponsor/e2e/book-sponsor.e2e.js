// The picture book's Mana sponsor on a real local chain in Docker: BUN and FLOUR are set up, then the
// sponsor pays the Mana for brand-new wallets (no KOIN at all) to claim them, and refuses everything else:
// claims for someone else, claims that would fail, other operations, extra operations, other tokens, Mana
// limits out of range, no payee, its own key, withdraws by anyone but the owner. Never touches mainnet.
// Not part of "npm test". Run it with:   npm run test:book-sponsor   (needs Docker)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as koilib from 'koilib';
import { Contract, Serializer, Signer, Transaction, utils } from 'koilib';
import { MAINNET as BOOK_MAINNET, realClaim, realStatus } from '../../../site/book/real.js';
import { AIRDROPS } from '../../../site/book/ledger.js';
import { fileURLToPath } from 'node:url';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { U64_MAX, makeRng, stressSeed } from '../../local-chain/src/fuzz.js';
import { encodeNonce, getNonces } from '../../fast-tx-research/src/back-to-back.js';
import { BOOK_TOKENS, REWARD_TOKEN_ABI, buildClaim, hasClaimed, setupRewardToken } from '../../book-rewards/src/rewards.js';
import {
  BOOK_SPONSOR_ABI, CLAIM_ENTRY, MIN_RC_FLOOR, TEMPLATE, TEMPLATE_SHA256, buildSponsoredClaim, buildWithdraw, checkSettings, readSponsor, setupSponsor,
  verifySponsoredClaim, wouldSponsor,
} from '../src/sponsor.js';

const PROJECT = 'koinos-tools-book-sponsor-test';
const RPC_PORT = 8580;
const WASM = new URL('../contract/build/book-sponsor.wasm', import.meta.url);
const REWARD_WASM = new URL('../../book-rewards/contract/build/reward-token.wasm', import.meta.url);
const PROXY = new URL('../../book-rewards/contract/build/test-contracts/proxy.wasm', import.meta.url);
const E8 = 10n ** 8n;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const MIN_RC = 20_000_000n; // 0.2 KOIN of Mana: plenty for one claim (measured below)
const MAX_RC = 60_000_000n;

test('book Mana sponsor on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  for (const f of [WASM, REWARD_WASM, PROXY]) assert.ok(existsSync(f), 'build first: npm run build:book-sponsor-contract (it builds the reward token too)');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the published template', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'book-sponsor-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const KOIN = chain.koin.getId();

  const funded = async (koin = '200') => {
    const s = await chain.newAccount({ koin, token: '0' });
    s.provider = provider;
    return s;
  };
  // A brand-new reader: a random key, no KOIN, never funded.
  const reader = () => new Signer({ privateKey: randomBytes(32), provider });
  const owner = await funded();
  const OWNER = owner.getAddress();

  const raw = async (signer, ops, options = {}) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '200000000', ...options } });
    for (const o of ops) await tx.pushOperation(o);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };
  const upload = (address, code, flags = true) => ({
    upload_contract: {
      contract_id: address, bytecode: utils.encodeBase64url(code), abi: '',
      authorizes_call_contract: flags, authorizes_transaction_application: flags, authorizes_upload_contract: flags,
    },
  });
  const rewardBytes = readFileSync(REWARD_WASM);
  const bal = async (token, who) => BigInt((await new Contract({ id: token, abi: REWARD_TOKEN_ABI, provider }).functions.balance_of({ owner: who })).result?.value ?? '0');
  const koinOf = async (who) => BigInt((await chain.koin.functions.balanceOf({ owner: who })).result?.value ?? '0');
  const rcOf = async (who) => BigInt(await provider.getAccountRc(who));
  // A refusal must happen before the transaction gets into a block (the sponsor pays nothing): the node turns
  // it away, it is never "reverted", and the sponsor's Mana did not go down.
  let SPONSOR;
  const refused = async (promise, pattern = /authoriz/i) => {
    const before = await rcOf(SPONSOR);
    await assert.rejects(promise, (e) => {
      assert.doesNotMatch(e.message, /^reverted/, 'it got into a block: the sponsor paid');
      assert.match(e.message, pattern);
      return true;
    });
    assert.ok(await rcOf(SPONSOR) >= before, 'the sponsor paid nothing');
  };

  // The two book tokens, plus one the sponsor does NOT pay for.
  const BUN = (await setupRewardToken({ provider, nodeUrl, signer: await funded('500'), bytecode: rewardBytes, settings: BOOK_TOKENS.BUN, network: 'test' })).wallet;
  const capped = { ...BOOK_TOKENS.FLOUR, drops: [{ id: 'market', amount: 20n * E8, needs_balance: 0n, max_claims: 2n }] };
  const FLOUR = (await setupRewardToken({ provider, nodeUrl, signer: await funded('500'), bytecode: rewardBytes, settings: capped, network: 'test' })).wallet;
  const OTHER = (await setupRewardToken({ provider, nodeUrl, signer: await funded('500'), bytecode: rewardBytes, settings: { ...BOOK_TOKENS.BUN, symbol: 'OTHER' }, network: 'test' })).wallet;

  const sKey = await funded('500');
  SPONSOR = sKey.getAddress();
  let sponsorKoin;
  const settings = { koin: KOIN, owner: OWNER, tokens: [BUN, FLOUR], min_rc: MIN_RC, max_rc: MAX_RC };

  // Sends a claim the sponsor pays for, signed by `who`. Options change the transaction to try refusals.
  const sponsored = async (who, token, drop, { account = who.getAddress(), rcLimit = MIN_RC, extraOps = [], payee, forceRc } = {}) => {
    const tx = await buildSponsoredClaim({ provider, sponsor: SPONSOR, token, account, drop, rcLimit, signer: who });
    // forceRc: a Mana limit this code would refuse, set by hand to test the contract itself.
    if (forceRc !== undefined) tx.transaction.header = { ...(tx.transaction.header ?? {}), rc_limit: String(forceRc) };
    if (payee !== undefined) tx.transaction.header = { ...(tx.transaction.header ?? {}), payee };
    for (const o of extraOps) await tx.pushOperation(o);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };

  await t.test('settings are checked before anything is sent', () => {
    assert.throws(() => checkSettings({ ...settings, tokens: [] }), /1 to 10/);
    assert.throws(() => checkSettings({ ...settings, tokens: [BUN, BUN] }), /twice/);
    assert.throws(() => checkSettings({ ...settings, tokens: [KOIN] }), /reward tokens only/);
    assert.throws(() => checkSettings({ ...settings, min_rc: 0n }), /Mana limits/);
    assert.throws(() => checkSettings({ ...settings, min_rc: MAX_RC + 1n }), /Mana limits/);
    assert.throws(() => checkSettings({ ...settings, max_rc: 1.5 }), /whole number/);
    assert.throws(() => checkSettings({ ...settings, owner: SPONSOR }, { sponsor: SPONSOR }), /your own wallet/);
    assert.throws(() => checkSettings({ ...settings, min_rc: 1_000_000n }), /at least/);
    assert.throws(() => checkSettings({ ...settings, owner: KOIN }), /not the KOIN contract/);
    assert.throws(() => checkSettings({ ...settings, tokens: [BUN, OWNER] }), /reward tokens only/);
  });

  await t.test('set up: refusals, then one transaction uploads, seals and fixes the rules', async () => {
    await assert.rejects(setupSponsor({ provider, nodeUrl, signer: sKey, bytecode, settings, network: 'mainnet' }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(setupSponsor({ provider, nodeUrl, signer: sKey, bytecode: changed, settings, network: 'test' }), /not a build published/);
    // The contract itself refuses bad rules (not only this code).
    const init = async (args) => (await new Contract({ id: SPONSOR, abi: BOOK_SPONSOR_ABI }).functions.initialize(args, { onlyOperation: true })).operation;
    const good = { koin: KOIN, owner: OWNER, tokens: [BUN], min_rc: '1', max_rc: '2' };
    await assert.rejects(raw(sKey, [upload(SPONSOR, bytecode, false), await init(good)]), /all three 'authorizes' options/);
    await assert.rejects(raw(sKey, [upload(SPONSOR, bytecode), await init({ ...good, tokens: [] })]), /1 to 10 tokens/);
    await assert.rejects(raw(sKey, [upload(SPONSOR, bytecode), await init({ ...good, tokens: [BUN, BUN] })]), /must be different/);
    await assert.rejects(raw(sKey, [upload(SPONSOR, bytecode), await init({ ...good, min_rc: '3' })]), /Mana limits/);
    await assert.rejects(raw(sKey, [upload(SPONSOR, bytecode), await init({ ...good, owner: SPONSOR })]), /owner/);
    // Only sealed contracts (reward tokens) can be listed: not a plain wallet, not an unsealed contract.
    const plain = (await funded()).getAddress();
    await assert.rejects(raw(sKey, [upload(SPONSOR, bytecode), await init({ ...good, tokens: [BUN, plain] })]), /a sealed contract/);
    const unsealed = await funded();
    await raw(unsealed, [upload(unsealed.getAddress(), readFileSync(PROXY), false)]);
    await assert.rejects(raw(sKey, [upload(SPONSOR, bytecode), await init({ ...good, tokens: [unsealed.getAddress()] })]), /a sealed contract/);
    // This code also refuses a sealed contract that is not a proven reward token (another sponsor, say).
    await assert.rejects(setupSponsor({ provider, nodeUrl, signer: sKey, bytecode, settings: { ...settings, tokens: [BUN, plain] }, network: 'test' }), /not a checked Koinos Tools reward token/);

    const done = await setupSponsor({ provider, nodeUrl, signer: sKey, bytecode, settings, network: 'test' });
    assert.equal(done.read.proven, true);
    assert.equal(done.read.sealed, true);
    assert.equal(done.read.knownTemplate, TEMPLATE);
    assert.deepEqual(done.read.info.tokens, [BUN, FLOUR]);
    await assert.rejects(setupSponsor({ provider, nodeUrl, signer: sKey, bytecode, settings, network: 'test' }), /already has a contract/);
    // Carl funds it: its Mana comes from this KOIN.
    await raw(owner, [(await chain.koin.functions.transfer({ from: OWNER, to: SPONSOR, value: String(50n * E8) }, { onlyOperation: true })).operation]);
    sponsorKoin = await koinOf(SPONSOR);
  });

  await t.test('a brand-new wallet with no KOIN claims BUN and FLOUR; the sponsor pays', async () => {
    const r = reader();
    const R = r.getAddress();
    assert.equal(await koinOf(R), 0n);
    assert.equal(await wouldSponsor(provider, SPONSOR, { token: BUN, account: R, drop: 'welcome' }), true);
    const before = await rcOf(SPONSOR);
    const receipt = await sponsored(r, BUN, 'welcome');
    t.diagnostic(`a sponsored claim used ${receipt.rc_used} rc`);
    assert.ok(BigInt(receipt.rc_used) < MIN_RC, 'min_rc leaves room');
    assert.equal(await bal(BUN, R), 100n * E8);
    assert.equal(await koinOf(R), 0n, 'the reader still has no KOIN');
    assert.ok(await rcOf(SPONSOR) < before, 'the sponsor paid the Mana');
    // Holders airdrop: the reader holds BUN now.
    await sponsored(r, BUN, 'holders');
    await sponsored(r, FLOUR, 'market');
    assert.equal(await bal(BUN, R), 150n * E8);
    assert.equal(await bal(FLOUR, R), 20n * E8);
  });

  // Contract audit 2026-12-08: a sponsor whose max_rc is below what a claim really costs (the first mainnet
  // sponsor: 1 KOIN cap, a claim needs about 1.6). Anyone can send a claim whose Mana limit is inside the
  // sponsor's range but too small: what does the chain do with it, and who pays?
  await t.test('a sponsor whose Mana cap is below a claim\'s real cost: an in-range claim runs out of Mana', async () => {
    const tKey = await funded('500');
    const TIGHT = tKey.getAddress();
    const tightMax = 1_500_000n; // a local BUN claim uses about 2.5 million (measured above)
    const init = (await new Contract({ id: TIGHT, abi: BOOK_SPONSOR_ABI }).functions.initialize({ koin: KOIN, owner: OWNER, tokens: [BUN], min_rc: '1000000', max_rc: String(tightMax) }, { onlyOperation: true })).operation;
    await raw(tKey, [upload(TIGHT, bytecode), init]);
    await raw(owner, [(await chain.koin.functions.transfer({ from: OWNER, to: TIGHT, value: String(20n * E8) }, { onlyOperation: true })).operation]);
    const r = reader();
    const R = r.getAddress();
    const before = await rcOf(TIGHT);
    const tx = await buildSponsoredClaim({ provider, sponsor: TIGHT, token: BUN, account: R, drop: 'welcome', rcLimit: tightMax, signer: r });
    let outcome;
    try {
      const receipt = await tx.send();
      outcome = receipt?.reverted ? `reverted, rc_used ${receipt.rc_used}` : `ok, rc_used ${receipt?.rc_used}`;
      await tx.wait('byBlock', 60_000).catch(() => {});
    } catch (e) {
      outcome = `refused: ${e.message}`;
    }
    const after = await rcOf(TIGHT);
    const claimed = await hasClaimed(provider, BUN, R, 'welcome').catch(() => 'unknown');
    t.diagnostic(`out-of-Mana claim: ${outcome}; sponsor rc ${before} -> ${after} (paid ${before - after}); claimed: ${claimed}`);
    // The node turns it away before any block ("insufficient rc"): it never lands as "reverted", so the sponsor
    // pays nothing and the claim is not made. A too-small cap only means the sponsor can't pay for real claims.
    assert.match(outcome, /^refused: .*insufficient rc/i);
    assert.equal(after, before, 'the sponsor paid nothing');
    assert.equal(claimed, false);
  });

  await t.test('never pays for a claim that would fail', async () => {
    const r = reader();
    const R = r.getAddress();
    await sponsored(r, BUN, 'welcome');
    // Already claimed.
    assert.equal(await wouldSponsor(provider, SPONSOR, { token: BUN, account: R, drop: 'welcome' }), false);
    await refused(sponsored(r, BUN, 'welcome'));
    // Unknown airdrop.
    assert.equal(await wouldSponsor(provider, SPONSOR, { token: BUN, account: R, drop: 'nope' }), false);
    await refused(sponsored(r, BUN, 'nope'));
    // A transfer is not a claim: refused.
    await raw(r, [(await new Contract({ id: BUN, abi: REWARD_TOKEN_ABI }).functions.transfer({ from: R, to: OWNER, value: String(100n * E8) }, { onlyOperation: true })).operation], { payer: SPONSOR, payee: R, rcLimit: String(MIN_RC) })
      .then(() => assert.fail('the sponsor paid for a transfer'), (e) => assert.match(e.message, /authoriz/i));
    const fresh = reader();
    await sponsored(fresh, FLOUR, 'market'); // the second and last FLOUR claim (max 2)
    assert.equal(await wouldSponsor(provider, SPONSOR, { token: FLOUR, account: R, drop: 'market' }), false);
    await refused(sponsored(r, FLOUR, 'market'));
    // A wallet with no BUN asking for the holders airdrop.
    const empty = reader();
    assert.equal(await wouldSponsor(provider, SPONSOR, { token: BUN, account: empty.getAddress(), drop: 'holders' }), false);
    await refused(sponsored(empty, BUN, 'holders'));
  });

  await t.test('pays for nothing else', async () => {
    const r = reader();
    const R = r.getAddress();
    const other = reader();
    // A claim naming someone else (the reader is payee and signs).
    await refused(sponsored(r, BUN, 'welcome', { account: other.getAddress() }));
    // Mana limit out of range.
    await refused(sponsored(r, BUN, 'welcome', { forceRc: MIN_RC - 1n }));
    await refused(sponsored(r, BUN, 'welcome', { forceRc: MAX_RC + 1n }));
    // An extra operation next to the claim.
    const extra = (await chain.koin.functions.transfer({ from: SPONSOR, to: R, value: '1' }, { onlyOperation: true })).operation;
    await refused(sponsored(r, BUN, 'welcome', { extraOps: [extra] }));
    // A token not on its list.
    await refused(sponsored(r, OTHER, 'welcome'));
    assert.equal(await wouldSponsor(provider, SPONSOR, { token: OTHER, account: R, drop: 'welcome' }), false);
    // No payee: the sponsor's own nonce, signed by the reader.
    await refused(raw(r, [await buildClaim({ token: BUN, account: R, drop: 'welcome' })], { payer: SPONSOR, rcLimit: String(MIN_RC) }), /authoriz|nonce/i);
    // The sponsor as payee.
    await refused(sponsored(r, BUN, 'welcome', { payee: SPONSOR }), /authoriz|nonce/i);
    // Uploading code with the sponsor paying.
    // (Too big for the sponsor to even read: that is a refusal too.)
    await refused(raw(r, [upload(R, readFileSync(PROXY), false)], { payer: SPONSOR, payee: R, rcLimit: String(MIN_RC) }), /authoriz|buffer is not large enough/i);
    // The payee did not sign: someone else signs a claim for a wallet that has not claimed yet.
    const victim = reader();
    await refused(raw(r, [await buildClaim({ token: BUN, account: victim.getAddress(), drop: 'welcome' })], { payer: SPONSOR, payee: victim.getAddress(), rcLimit: String(MIN_RC) }), /authoriz|signature/i);
    // Two signatures (the reader's plus another): refused.
    const two = await buildSponsoredClaim({ provider, sponsor: SPONSOR, token: BUN, account: victim.getAddress(), drop: 'welcome', rcLimit: MIN_RC, signer: victim });
    await two.prepare();
    await two.sign();
    await r.signTransaction(two.transaction);
    await refused(two.send());
    // A payee with code (it could refuse the token's authority check and make the claim fail).
    const cKey = await funded();
    await raw(cKey, [upload(cKey.getAddress(), readFileSync(PROXY), true)]);
    cKey.provider = provider;
    await refused(sponsored(cKey, BUN, 'welcome'));
    // The token itself as payee.
    await refused(raw(r, [await buildClaim({ token: BUN, account: BUN, drop: 'welcome' })], { payer: SPONSOR, payee: BUN, rcLimit: String(MIN_RC) }), /authoriz|nonce|signature/i);
    // None of this cost the reader anything, and the honest claim still works.
    assert.equal(await bal(BUN, R), 0n);
    await sponsored(r, BUN, 'welcome');
    assert.equal(await bal(BUN, R), 100n * E8);
  });

  await t.test('checks before and after signing catch a changed transaction', async () => {
    const r = reader();
    const R = r.getAddress();
    const tx = await buildSponsoredClaim({ provider, sponsor: SPONSOR, token: BUN, account: R, drop: 'welcome', rcLimit: MIN_RC, signer: r });
    await tx.prepare();
    const want = { sponsor: SPONSOR, token: BUN, account: R, drop: 'welcome', rcLimit: MIN_RC, chainId: info.chainId };
    await verifySponsoredClaim(tx.transaction, want);
    await assert.rejects(verifySponsoredClaim({ ...tx.transaction, header: { ...tx.transaction.header, payer: R } }, want), /another account pays/);
    await assert.rejects(verifySponsoredClaim({ ...tx.transaction, header: { ...tx.transaction.header, rc_limit: String(MAX_RC) } }, want), /Mana limit/);
    await assert.rejects(verifySponsoredClaim({ ...tx.transaction, operations: [...tx.transaction.operations, tx.transaction.operations[0]] }, want), /exactly one claim/);
    await assert.rejects(verifySponsoredClaim(tx.transaction, { ...want, token: FLOUR }), /not a claim on this token/);
    await assert.rejects(verifySponsoredClaim(tx.transaction, { ...want, drop: 'holders' }), /claims something else/);
    await tx.sign();
    await verifySponsoredClaim(tx.transaction, { ...want, signed: true });
    await r.signTransaction(tx.transaction);
    await assert.rejects(verifySponsoredClaim(tx.transaction, { ...want, signed: true }), /exactly one signature/);
    await assert.rejects(buildSponsoredClaim({ provider, sponsor: SPONSOR, token: BUN, account: R, drop: 'welcome', rcLimit: MAX_RC + 1n }), /pays between/);
    await assert.rejects(buildSponsoredClaim({ provider, sponsor: SPONSOR, token: BUN, account: SPONSOR, drop: 'welcome', rcLimit: MIN_RC }), /can not claim/);
    await assert.rejects(buildSponsoredClaim({ provider, sponsor: SPONSOR, token: BUN, account: R, drop: 'welcome', rcLimit: 1.5 }), /whole number/);
  });

  await t.test('its key is useless; only the owner takes KOIN back, from the owner\'s own wallet', async () => {
    // Its own key can not move its KOIN, upload code or pay for anything.
    const koinOut = (await chain.koin.functions.transfer({ from: SPONSOR, to: OWNER, value: '1' }, { onlyOperation: true })).operation;
    await assert.rejects(raw(sKey, [koinOut]), /authoriz/i); // it can not pay
    // Even with the owner paying and both keys signing, KOIN asks the sponsor, and it says no.
    const both = new Transaction({ signer: owner, provider, options: { payer: OWNER, rcLimit: '200000000' } });
    await both.pushOperation(koinOut);
    await both.prepare();
    await both.sign();
    await sKey.signTransaction(both.transaction);
    assert.equal(both.transaction.signatures.length, 2);
    await assert.rejects(both.send().then((r) => { if (r?.reverted) throw new Error(`reverted: ${(r.logs || []).join('; ')}`); }), /authoriz/i);
    assert.equal(await koinOf(SPONSOR), sponsorKoin);
    await assert.rejects(raw(sKey, [upload(SPONSOR, bytecode)]), /authoriz|buffer is not large enough/i); // it can not pay
    // With the owner paying and both keys signing, the upload asks the sponsor, and it says no.
    const up = new Transaction({ signer: owner, provider, options: { payer: OWNER, rcLimit: '500000000' } });
    await up.pushOperation(upload(SPONSOR, readFileSync(PROXY)));
    await up.prepare();
    await up.sign();
    await sKey.signTransaction(up.transaction);
    await assert.rejects(up.send().then((r) => { if (r?.reverted) throw new Error(`reverted: ${(r.logs || []).join('; ')}`); }), /authoriz/i);
    assert.equal((await readSponsor({ provider, nodeUrl }, SPONSOR)).proven, true, 'the code did not change');
    // A stranger can not withdraw, even naming themselves.
    const stranger = await funded();
    await assert.rejects(raw(stranger, [await buildWithdraw({ sponsor: SPONSOR, to: stranger.getAddress(), value: E8 })]), /authoriz/i);
    // The owner's signature does not let another contract in the owner's transaction withdraw.
    const pKey = await funded();
    const PROXY_ID = pKey.getAddress();
    await raw(pKey, [upload(PROXY_ID, readFileSync(PROXY), false)]);
    const ser = new Serializer(BOOK_SPONSOR_ABI.koilib_types);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(BOOK_SPONSOR_ABI.methods.withdraw.entry_point);
    const body = Buffer.from(await ser.serialize({ to: PROXY_ID, value: String(E8) }, 'sponsor.withdraw_args'));
    const viaProxy = { call_contract: { contract_id: PROXY_ID, entry_point: 1, args: utils.encodeBase64url(Buffer.concat([Buffer.from(utils.decodeBase58(SPONSOR)), head, body])) } };
    await assert.rejects(raw(owner, [viaProxy]), /owner's own wallet/);
    // Zero, and to the sponsor itself.
    await assert.rejects(buildWithdraw({ sponsor: SPONSOR, to: OWNER, value: 0n }), /more than 0/);
    await assert.rejects(raw(owner, [(await new Contract({ id: SPONSOR, abi: BOOK_SPONSOR_ABI }).functions.withdraw({ to: SPONSOR, value: '1' }, { onlyOperation: true })).operation]), /another address/);
    // The owner can.
    const before = await koinOf(OWNER);
    const receipt = await raw(owner, [await buildWithdraw({ sponsor: SPONSOR, to: OWNER, value: 10n * E8 })], { rcLimit: '200000000' });
    assert.ok(receipt.events.some((e) => e.name === 'book_sponsor.withdraw_event'));
    assert.ok(await koinOf(OWNER) > before + 9n * E8);
    assert.equal(await koinOf(SPONSOR), sponsorKoin - 10n * E8);
    // More than it holds fails.
    await assert.rejects(raw(owner, [await buildWithdraw({ sponsor: SPONSOR, to: OWNER, value: 1000n * E8 })]), /KOIN transfer failed|insufficient/i);
  });

  await t.test('not set up, pre-loaded, or set up in two transactions: never trusted', async () => {
    const key = await funded('500');
    const X = key.getAddress();
    await raw(key, [upload(X, bytecode)]);
    await assert.rejects(new Contract({ id: X, abi: BOOK_SPONSOR_ABI, provider }).functions.would_sponsor({ token: BUN, account: OWNER, drop: 'welcome' }), /not set up yet/);
    const notSet = await readSponsor({ provider, nodeUrl }, X);
    assert.equal(notSet.notSetUp, true);
    assert.equal(notSet.proven, false);
    // A stranger can not set it up; its own key can (separately), but then it is never proven.
    const init = (await new Contract({ id: X, abi: BOOK_SPONSOR_ABI }).functions.initialize({ koin: KOIN, owner: OWNER, tokens: [BUN], min_rc: String(MIN_RC), max_rc: String(MAX_RC) }, { onlyOperation: true })).operation;
    await assert.rejects(raw(owner, [init]), /authoriz/i);
    await raw(key, [init]);
    await assert.rejects(raw(owner, [init]), /already holds data/);
    const read = await readSponsor({ provider, nodeUrl }, X);
    assert.equal(read.proven, false);
    assert.match(read.reason, /not an upload followed by initialize/);
    // An unknown contract is not a sponsor.
    assert.equal((await readSponsor({ provider, nodeUrl }, BUN)).isSponsor, false);
  });

  await t.test('the book set-up page in a real browser: BUN, FLOUR and a sponsor, signed by a stand-in Kondor', async () => {
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}/`;
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const [bunAcc, flourAcc, sponsorAcc] = [await funded('500'), await funded('500'), await funded('500')];
    const keys = Object.fromEntries([bunAcc, flourAcc, sponsorAcc, owner].map((k) => [k.getAddress(), k]));
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // A stand-in for the Kondor extension: signs in Node.js with the test keys (memory only).
    await page.exposeFunction('__testSign', async (address, txJson) => {
      const signer = keys[address];
      if (!signer) throw new Error(`no test key for ${address}`);
      return JSON.parse(JSON.stringify(await signer.signTransaction(JSON.parse(txJson))));
    });
    const accounts = JSON.stringify([['BUN token', bunAcc], ['FLOUR token', flourAcc], ['Book sponsor', sponsorAcc], ['<b>Main</b>', owner]].map(([name, k]) => ({ name, address: k.getAddress() })));
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = {
        getAccounts: async () => ${accounts},
        getSigner: (address) => ({ getAddress: () => address, signTransaction: async (tx) => { if (window.__tamper) tx.header.payer = window.__tamper; return window.__testSign(address, JSON.stringify(tx)); } }),
      };`,
    }));
    const statusIs = async (id, re, timeout = 120_000) => {
      try {
        await page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout });
      } catch (e) {
        throw new Error(`#${id} never matched ${re}: it says "${await page.textContent(`#${id}`).catch(() => '?')}" (${e.message})`);
      }
    };

    await page.goto(`${base}book-setup/?steps=all&rpc=${encodeURIComponent(nodeUrl)}`);
    assert.equal(await page.locator('h2').first().textContent(), 'What it is');
    assert.match(await page.textContent('#bun-drops'), /welcome 100 BUN, holders 50 BUN \(needs 1 BUN\)/);
    assert.match(await page.textContent('#flour-drops'), /welcome 100 FLOUR, holders 50 FLOUR \(needs 1 FLOUR\)/);
    await page.waitForFunction(() => !document.getElementById('bun-setup').disabled && !document.getElementById('sponsor-setup').disabled);
    await page.click('#connect');
    await statusIs('status', /Connected/);
    // Kondor account names are shown as text, never as HTML.
    assert.equal(await page.locator('#owner b').count(), 0);
    assert.match(await page.locator('#owner').textContent(), /<b>Main<\/b>/);
    await page.selectOption('#owner', OWNER);

    // The main wallet, or an account picked in another step, is refused before Kondor opens.
    await page.selectOption('#bun-account', OWNER);
    await page.click('#bun-setup');
    await statusIs('bun-status', /That is your main wallet/);

    // The sponsor first: refused, because BUN and FLOUR are not set up yet.
    await page.selectOption('#sponsor-account', sponsorAcc.getAddress());
    await page.fill('#koin-address', KOIN);
    await page.fill('#bun-address', OWNER);
    await page.click('#sponsor-setup');
    await statusIs('sponsor-status', /not a checked Koinos Tools reward token|reward tokens only/);

    await page.selectOption('#bun-account', bunAcc.getAddress());
    await page.click('#bun-setup');
    await statusIs('bun-status', /Done: BUN is at/);
    // FLOUR (the taxed coin) needs a pool contract: any contract will do for the set-up here (the FLOUR e2e
    // tests it with A Few Pools' real pool).
    await page.fill('#flour-pool', OTHER);
    await page.selectOption('#flour-account', bunAcc.getAddress());
    await page.click('#flour-setup');
    await statusIs('flour-status', /picked in another step|already set up as a coin/);
    await page.selectOption('#flour-account', flourAcc.getAddress());
    await page.click('#flour-setup');
    await statusIs('flour-status', /Done: FLOUR is at/);
    assert.equal(await page.inputValue('#bun-address'), bunAcc.getAddress());
    assert.equal(await page.inputValue('#flour-address'), flourAcc.getAddress());

    // Mana limits below the floor are refused in plain words.
    await page.selectOption('#sponsor-account', flourAcc.getAddress());
    await page.click('#sponsor-setup');
    await statusIs('sponsor-status', /picked in another step|already set up as a coin/);
    await page.selectOption('#sponsor-account', sponsorAcc.getAddress());
    for (const bad of ['1,5', '-1', 'abc']) {
      await page.fill('#min-rc', bad);
      await page.click('#sponsor-setup');
      await page.waitForFunction(() => document.getElementById('sponsor-status').className.includes('bad'));
      assert.doesNotMatch(await page.textContent('#sponsor-status'), /Done/);
    }
    await page.fill('#min-rc', '0.01');
    await page.click('#sponsor-setup');
    await statusIs('sponsor-status', /at least/);
    await page.fill('#min-rc', '0.2');
    await page.fill('#max-rc', '0.6');
    await page.click('#sponsor-setup');
    await statusIs('sponsor-status', /Done: the sponsor is at/);
    const read = await readSponsor({ provider, nodeUrl }, sponsorAcc.getAddress());
    assert.equal(read.proven, true);
    assert.deepEqual(read.info.tokens, [bunAcc.getAddress(), flourAcc.getAddress()]);
    assert.equal(read.info.minRc, 20_000_000n);
    assert.equal(read.info.owner, OWNER);
    assert.equal(await page.locator('#done-list li').count(), 3);

    // The book's real claims on the REAL FLOUR contract (tools/book-flour) and BUN, paid by this sponsor: every
    // drop the book gives fits well inside the sponsor's min_rc (a claim that ran out would revert at its cost).
    {
      const net = { nodeUrl, chainId: info.chainId, sponsor: sponsorAcc.getAddress(), tokens: { BUN: bunAcc.getAddress(), FLOUR: flourAcc.getAddress() } };
      const r = reader();
      const wallet = { address: r.getAddress(), wif: r.getPrivateKey('wif') };
      let most = 0n;
      let mostMainnet = 0n;
      // Mainnet resource prices read 2026-12-08 (chain.get_resource_limits): what each claim would cost there.
      const MAINNET_PRICE = { disk: 61374n, network: 9287n, compute: 48n };
      for (const id of ['welcome', 'holders', 'flour']) {
        const got = await realClaim({ koilib, net, provider, wallet, airdrop: AIRDROPS[id] });
        assert.equal(got.already, false, id);
        most = BigInt(got.rcUsed) > most ? BigInt(got.rcUsed) : most;
        const u = got.receipt;
        const onMainnet = BigInt(u.disk_storage_used ?? 0) * MAINNET_PRICE.disk + BigInt(u.network_bandwidth_used ?? 0) * MAINNET_PRICE.network +
          BigInt(u.compute_bandwidth_used ?? 0) * MAINNET_PRICE.compute;
        t.diagnostic(`${id}: disk ${u.disk_storage_used ?? 0}, network ${u.network_bandwidth_used ?? 0}, compute ${u.compute_bandwidth_used ?? 0}; mainnet about ${onMainnet} rc`);
        if (onMainnet > mostMainnet) mostMainnet = onMainnet;
      }
      // The book turns real claims on only with a sponsor allowing at least MAINNET.minRc: every claim fits in it
      // with 20% to spare. (The first mainnet sponsor allows at most 1 KOIN: too little, so real claims are off.)
      assert.ok(mostMainnet * 10n <= 8n * BOOK_MAINNET.minRc, `a book claim fits MAINNET.minRc with 20% to spare: ${mostMainnet}`);
      assert.ok(mostMainnet > 100_000_000n, 'and the first sponsor (1 KOIN at most) really could not pay: keep real claims off for it');
      const fl = await realStatus({ koilib, net, provider, account: wallet.address, airdrop: AIRDROPS.welcome });
      assert.equal(fl.balance, 150n * E8, 'FLOUR welcome + holders');
      assert.equal(await bal(bunAcc.getAddress(), wallet.address), 10n * E8, 'BUN market day');
      t.diagnostic(`book claims on FLOUR and BUN: most Mana used here ${most} (local prices), on mainnet about ${mostMainnet}`);
    }

    // Move KOIN out of a sponsor (step 5): only a proven sponsor, signed by its owner, never more than it holds.
    {
      const S = sponsorAcc.getAddress();
      const sponsorBefore = await koinOf(S);
      const ownerBefore = await koinOf(OWNER);
      await page.fill('#wd-sponsor', bunAcc.getAddress());
      await page.fill('#wd-to', OWNER);
      await page.fill('#wd-amount', '1');
      await page.click('#wd-send');
      await statusIs('wd-status', /not a book sponsor|Nothing was sent/);
      await page.fill('#wd-sponsor', S);
      // not the owner: refused before Kondor opens
      await page.selectOption('#owner', bunAcc.getAddress());
      await page.click('#wd-send');
      await statusIs('wd-status', /Only the sponsor's owner/);
      await page.selectOption('#owner', OWNER);
      await page.fill('#wd-to', S);
      await page.click('#wd-send');
      await statusIs('wd-status', /not the sponsor itself/);
      await page.fill('#wd-to', OWNER);
      await page.fill('#wd-amount', String(sponsorBefore / E8 + 1n));
      await page.click('#wd-send');
      await statusIs('wd-status', /holds only/);
      await page.fill('#wd-amount', '100');
      await page.click('#wd-send');
      await statusIs('wd-status', /Done: 100 KOIN went to/);
      assert.equal(await koinOf(S), sponsorBefore - 100n * E8);
      assert.equal(await koinOf(OWNER), ownerBefore + 100n * E8);
    }

    // Claim with your own wallet (step 6): the owner claims BUN and FLOUR itself, paying its own Mana.
    {
      const BUN = bunAcc.getAddress();
      const FLOUR = flourAcc.getAddress();
      const bunBefore = await bal(BUN, OWNER);
      await page.selectOption('#cl-wallet', OWNER);
      await page.selectOption('#cl-token', 'BUN');
      await page.click('#cl-load');
      await statusIs('cl-status', /airdrops? to claim/);
      assert.match(await page.textContent('#cl-list'), /holders: 50 BUN \(for wallets that already hold BUN/);
      // a wallet that changes what it signs is caught: nothing is sent
      await page.evaluate((a) => { window.__tamper = a; }, BUN);
      await page.click('#cl-BUN-welcome');
      await page.waitForFunction(() => document.getElementById('cl-status').className.includes('bad'));
      assert.match(await page.textContent('#cl-status'), /another account pays for it.*Nothing was sent/);
      assert.equal(await bal(BUN, OWNER), bunBefore);
      await page.evaluate(() => { window.__tamper = null; });
      await page.click('#cl-BUN-welcome');
      await statusIs('cl-status', /Done: 100 BUN claimed into/);
      assert.equal(await bal(BUN, OWNER), bunBefore + 100n * E8);
      // shown again: welcome is claimed, and holders is open now that the wallet holds BUN
      await page.click('#cl-load');
      await statusIs('cl-status', /airdrops? to claim/);
      assert.match(await page.textContent('#cl-list'), /welcome: 100 BUN ✓ claimed/);
      assert.equal(await page.locator('#cl-BUN-welcome').count(), 0);
      assert.equal(await page.locator('#cl-BUN-holders').count(), 1);
      // a new network or coin clears the list, so a claim always uses the coin it was read for
      await page.fill('#custom-url', 'http://127.0.0.1:1');
      assert.equal(await page.locator('#cl-list li').count(), 0, 'a new node clears the list');
      await page.fill('#custom-url', nodeUrl);
      await page.click('#cl-load');
      await statusIs('cl-status', /airdrops? to claim/);
      await page.selectOption('#cl-token', 'FLOUR');
      assert.equal(await page.locator('#cl-list li').count(), 0, 'a new pick clears the list');
      await page.click('#cl-load');
      await statusIs('cl-status', /airdrops? to claim/);
      const flourBefore = await bal(FLOUR, OWNER);
      await page.click('#cl-FLOUR-welcome');
      await statusIs('cl-status', /Done: 100 FLOUR claimed into/);
      assert.equal(await bal(FLOUR, OWNER), flourBefore + 100n * E8);
    }

    // Check: each address, and one that is neither.
    await page.fill('#check-address', bunAcc.getAddress());
    await page.click('#check');
    await statusIs('check-status', /Bun Coin \(BUN\): a checked Koinos Tools reward token/);
    await page.fill('#check-address', sponsorAcc.getAddress());
    await page.click('#check');
    await statusIs('check-status', /A checked book sponsor.*KOIN contract: .*read from/);
    await page.fill('#check-address', OWNER);
    await page.click('#check');
    await page.waitForFunction(() => document.getElementById('check-status').className.includes('bad'));
    assert.deepEqual(errors, []);

    // Code with the wrong fingerprint: setting up stays off.
    const bad = await browser.newPage();
    await bad.route('**/lib/book-rewards/reward-token.wasm', (route) => route.fulfill({ contentType: 'application/wasm', body: Buffer.from('not the template') }));
    await bad.route('**/lib/book-flour/flour-token.wasm', (route) => route.fulfill({ contentType: 'application/wasm', body: Buffer.from('not the template') }));
    await bad.goto(`${base}book-setup/?steps=all&rpc=${encodeURIComponent(nodeUrl)}`);
    await bad.waitForFunction(() => /fingerprint does not match/.test(document.getElementById('status').textContent));
    assert.equal(await bad.isDisabled('#bun-setup'), true);
    assert.equal(await bad.isDisabled('#flour-setup'), true);
  });

  // Hard edge tests before mainnet (thread "Stress-test every contract before mainnet"). Seeded: a failure
  // replays with STRESS_SEED=<the printed seed>. STRESS_STEPS sets the random run's length.
  await t.test('the picture book\'s real claims (site/book/real.js): a brand-new guest wallet claims twice, free', async () => {
    // The book's FLOUR airdrops on this chain's BUN-shaped token (same drop ids: welcome, holders).
    const net = { nodeUrl, chainId: info.chainId, sponsor: SPONSOR, tokens: { FLOUR: BUN, BUN } };
    const r = reader();
    const wallet = { address: r.getAddress(), wif: r.getPrivateKey('wif') };
    const before = await rcOf(SPONSOR);
    // holders first: refused before anything is sent (no balance yet)
    await assert.rejects(realClaim({ koilib, net, provider, wallet, airdrop: AIRDROPS.holders }), /need real FLOUR/);
    const steps = [];
    const one = await realClaim({ koilib, net, provider, wallet, airdrop: AIRDROPS.welcome, onStep: (x) => steps.push(x) });
    assert.equal(one.already, false);
    assert.match(one.transactionId, /^0x1220/);
    assert.equal(await bal(BUN, wallet.address), AIRDROPS.welcome.amount * E8);
    // right after: the next claim (needs the balance) works, as the wallet's next nonce
    await realClaim({ koilib, net, provider, wallet, airdrop: AIRDROPS.holders });
    assert.equal(await bal(BUN, wallet.address), (AIRDROPS.welcome.amount + AIRDROPS.holders.amount) * E8);
    assert.deepEqual(await realClaim({ koilib, net, provider, wallet, airdrop: AIRDROPS.welcome }), { already: true, transactionId: null });
    assert.equal(await koinOf(wallet.address), 0n, 'the reader never had KOIN');
    assert.ok(await rcOf(SPONSOR) < before, 'the sponsor paid');
    const status = await realStatus({ koilib, net, provider, account: wallet.address, airdrop: AIRDROPS.welcome });
    assert.deepEqual(status, { claimed: true, wouldPay: false, balance: (AIRDROPS.welcome.amount + AIRDROPS.holders.amount) * E8 });
    // OTHER is not a token the sponsor pays for: refused with nothing sent
    const r2 = reader();
    await assert.rejects(realClaim({ koilib, net: { ...net, tokens: { FLOUR: OTHER } }, provider, wallet: { address: r2.getAddress(), wif: r2.getPrivateKey('wif') }, airdrop: AIRDROPS.welcome }), /can't pay/);
    assert.equal(await bal(OTHER, r2.getAddress()), 0n);
  });

  await t.test('stress: worst-case Mana, padded claims, floods, races for the last claim, random claims (seeded)', async () => {
    const rng = makeRng(stressSeed());
    t.diagnostic(`stress seed ${rng.seed}`);
    const STEPS = Number(process.env.STRESS_STEPS || 30);

    // A second sponsor at the lowest Mana limit the page allows, for the biggest reward token there can be:
    // 10 airdrops with the longest ids, the longest name and symbol, and the biggest amounts.
    const long = (i) => `${String(i).padStart(2, '0')}-${'x'.repeat(21)}`;
    const drops = Array.from({ length: 10 }, (_, i) => ({ id: long(i), amount: 10n ** 12n + BigInt(i), needs_balance: 0n, max_claims: U64_MAX - 1n }));
    drops[1] = { ...drops[1], needs_balance: 1n }; // holders only: the costliest check for the sponsor
    drops[2] = { ...drops[2], max_claims: 1n }; // one claim only: the race below
    drops[9] = { ...drops[9], amount: U64_MAX - 10n ** 13n }; // fills the supply in one claim
    const bigSettings = { name: 'W'.repeat(32), symbol: 'WWWWWWWWWW', decimals: 18, drops };
    // A token whose second claim lands the supply exactly on the u64 maximum, and whose third would pass it.
    const edgeDrops = [{ id: 'a', amount: U64_MAX - 5n, needs_balance: 0n, max_claims: 0n }, { id: 'b', amount: 5n, needs_balance: 0n, max_claims: 0n }, { id: 'c', amount: 6n, needs_balance: 0n, max_claims: 0n }];
    const EDGE = (await setupRewardToken({ provider, nodeUrl, signer: await funded('500'), bytecode: rewardBytes, settings: { name: 'Edge', symbol: 'EDGE', decimals: 0, drops: edgeDrops }, network: 'test' })).wallet;
    const BIG = (await setupRewardToken({ provider, nodeUrl, signer: await funded('500'), bytecode: rewardBytes, settings: bigSettings, network: 'test' })).wallet;
    const bigInfo = (await new Contract({ id: BIG, abi: REWARD_TOKEN_ABI, provider }).functions.get_reward_info({})).result;
    assert.equal(bigInfo.drops.length, 10, 'the biggest token info still reads back');
    const s2Key = await funded('500');
    const S2 = s2Key.getAddress();
    const s2Min = MIN_RC_FLOOR;
    await setupSponsor({ provider, nodeUrl, signer: s2Key, bytecode, settings: { koin: KOIN, owner: OWNER, tokens: [BIG, BUN, FLOUR, EDGE], min_rc: s2Min, max_rc: 3n * s2Min }, network: 'test' });
    await raw(owner, [(await chain.koin.functions.transfer({ from: OWNER, to: S2, value: String(50n * E8) }, { onlyOperation: true })).operation]);

    const claimArgs = async (account, drop) => Buffer.from(await new Serializer(REWARD_TOKEN_ABI.koilib_types).serialize({ account, drop }, 'token.claim_args'));
    // A claim paid by `sponsor`. args: the claim's raw argument bytes (to try padded ones). wait: false leaves it
    // in the mempool (blocks paused).
    const claimTx = async (who, { sponsor = S2, token = BIG, drop, account = who.getAddress(), rc = s2Min, args, nonce, rawNonce, wait = true }) => {
      const tx = new Transaction({ signer: who, provider, options: { payer: sponsor, payee: who.getAddress(), rcLimit: String(rc) } });
      await tx.pushOperation({ call_contract: { contract_id: token, entry_point: CLAIM_ENTRY, args: utils.encodeBase64url(args ?? await claimArgs(account, drop)) } });
      if (nonce !== undefined) await tx.prepare({ rcLimit: String(rc), nonce: encodeNonce(nonce) });
      if (rawNonce !== undefined) await tx.prepare({ rcLimit: String(rc), nonce: utils.encodeBase64url(rawNonce) });
      const receipt = await tx.send();
      if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
      if (wait) await tx.wait('byBlock', 60_000);
      return { receipt, tx };
    };
    const refusedBy = async (sponsor, promise, pattern = /authoriz/i) => {
      const before = await rcOf(sponsor);
      await assert.rejects(promise, (e) => {
        assert.doesNotMatch(e.message, /^reverted/, 'it got into a block: the sponsor paid');
        assert.match(e.message, pattern);
        return true;
      });
      assert.ok(await rcOf(sponsor) >= before, 'the sponsor paid nothing');
    };
    const bigBal = (who) => bal(BIG, who);

    // 1. Worst case at the lowest Mana limit: a holders-only claim on the biggest token fits, with room to spare.
    const w = reader();
    const first = await claimTx(w, { drop: long(0) });
    const worst = await claimTx(w, { drop: long(1) });
    const used = [first, worst].map((x) => BigInt(x.receipt.rc_used));
    t.diagnostic(`biggest token: claim ${used[0]} rc, holders-only claim ${used[1]} rc, limit ${s2Min}`);
    // Mana prices move with the chain's resource market: keep a quarter of min_rc spare at least.
    for (const u of used) assert.ok(u * 4n < s2Min * 3n, `a claim leaves a quarter of min_rc spare (${u})`);

    // 2. Padded or reshaped claim arguments: same meaning, other bytes. The sponsor refuses every one.
    const p = reader();
    const P = p.getAddress();
    const good = await claimArgs(P, long(0));
    const pads = {
      'an unknown field after the claim': Buffer.concat([good, Buffer.from([0x18, 0x01])]),
      'the drop twice': Buffer.concat([good, Buffer.from([0x12, long(0).length]), Buffer.from(long(0))]),
      'a long-form length': Buffer.concat([Buffer.from([0x0a, 0x99, 0x00]), good.subarray(2)]),
      'fields swapped': Buffer.concat([good.subarray(27), good.subarray(0, 27)]),
      'a trailing zero byte': Buffer.concat([good, Buffer.from([0x00])]),
    };
    for (const [what, args] of Object.entries(pads)) {
      await refusedBy(S2, claimTx(p, { args }), /authoriz|trap|parse|decode|invalid/i).catch((e) => assert.fail(`${what}: ${e.message}`));
    }
    // A padded nonce: the right number, plus bytes the chain would keep and charge to the sponsor.
    const nonceOf = async (who) => (await getNonces(provider, who)).chain;
    const n1 = (await nonceOf(P)) + 1n;
    const enc = Buffer.from(utils.decodeBase64url(encodeNonce(n1)));
    const padded = {
      'an unknown field': Buffer.concat([enc, Buffer.from([0xa0, 0x01, 0x01])]),
      'a long blob': Buffer.concat([enc, Buffer.from([0xa2, 0x01, 0x80, 0x05]), Buffer.alloc(640, 7)]),
      'a long-form number': Buffer.from([0x28, Number(n1) | 0x80, 0x00]),
    };
    for (const [what, rawNonce] of Object.entries(padded)) {
      await refusedBy(S2, claimTx(p, { drop: long(0), rawNonce }), /authoriz/i).catch((e) => assert.fail(`nonce with ${what}: ${e.message}`));
    }
    assert.equal(await nonceOf(P), n1 - 1n, 'nothing landed');
    await claimTx(p, { drop: long(0) });
    assert.equal(await bigBal(P), drops[0].amount);

    // 3. One wallet floods the mempool with the same claim (back-to-back nonces) before a block: at most one is
    //    ever paid for, and none gets into a block as a failure.
    await chain.pauseBlocks();
    const f = reader();
    const F = f.getAddress();
    const s2Before = await rcOf(S2);
    const flood = [];
    try {
      for (let i = 0; i < 6; i++) {
        const { next } = await getNonces(provider, F);
        flood.push(await claimTx(f, { drop: long(0), nonce: next, wait: false }).then(() => 'in', (e) => `refused: ${e.message.slice(0, 80)}`));
      }
    } finally {
      await chain.advanceBlocks(3);
      await chain.resumeBlocks();
    }
    const floodDropped = chain.takeDropped();
    t.diagnostic(`flood of 6 identical claims: ${flood.join(' | ')}; left out of the block: ${floodDropped.length}`);
    // Only the wallet's next nonce is paid for: the copies never even get into the mempool.
    assert.ok(flood.slice(1).every((x) => /^refused: .*authoriz/i.test(x)), 'every copy is refused at once');
    assert.deepEqual(floodDropped, []);
    assert.equal(flood[0], 'in');
    assert.equal(await bigBal(F), drops[0].amount, 'claimed once');
    const spent = s2Before - await rcOf(S2);
    assert.ok(spent < 2n * used[0], `the sponsor paid for one claim only (${spent})`);
    await chain.advanceBlocks(61); // releases what the mempool reserved

    // 4. Race for the last claim: three wallets send the one-claim airdrop into the same block.
    await chain.pauseBlocks();
    const racers = [reader(), reader(), reader()];
    const s2BeforeRace = await rcOf(S2);
    const sent = [];
    try {
      for (const r of racers) sent.push(await claimTx(r, { drop: long(2), wait: false }).then(() => 'in', (e) => `refused: ${e.message.slice(0, 80)}`));
    } finally {
      await chain.advanceBlocks(3);
      await chain.resumeBlocks();
    }
    const raceDropped = chain.takeDropped();
    t.diagnostic(`race for the last claim: ${sent.join(' | ')}; left out of the block: ${raceDropped.length}`);
    const winners = [];
    for (const r of racers) if (await bigBal(r.getAddress()) > 0n) winners.push(r);
    assert.equal(winners.length, 1, 'exactly one wallet got the last claim');
    assert.ok(s2BeforeRace - await rcOf(S2) < 2n * used[0], 'the sponsor paid for one claim only');
    assert.equal(raceDropped.length, sent.filter((x) => x === 'in').length - 1, 'the losers were left out, not added as failures');
    for (const r of racers) if (!winners.includes(r)) assert.equal(await nonceOf(r.getAddress()), 0n, 'a loser has no transaction on the chain');
    await chain.advanceBlocks(61);

    // 5. A claim whose coins would overflow the supply: the token refuses it, so the sponsor must not pay.
    const o1 = reader();
    await claimTx(o1, { drop: long(9) });
    const o2 = reader();
    assert.equal(await wouldSponsor(provider, S2, { token: BIG, account: o2.getAddress(), drop: long(9) }), false, 'would_sponsor: no');
    await refusedBy(S2, claimTx(o2, { drop: long(9) }), /authoriz|overflow/i);
    // Exactly at the edge: up to the u64 maximum is paid for, one more is not.
    const e1 = reader();
    const e2 = reader();
    await claimTx(e1, { token: EDGE, drop: 'a' });
    assert.equal(await wouldSponsor(provider, S2, { token: EDGE, account: e2.getAddress(), drop: 'c' }), false);
    await refusedBy(S2, claimTx(e2, { token: EDGE, drop: 'c' }), /authoriz|overflow/i);
    assert.equal(await wouldSponsor(provider, S2, { token: EDGE, account: e2.getAddress(), drop: 'b' }), true);
    await claimTx(e2, { token: EDGE, drop: 'b' });
    assert.equal(await bal(EDGE, e2.getAddress()), 5n);

    // 6. Random claims against a model: who claimed what, caps, holders-only, Mana limits in and out of range.
    const pool = [reader(), reader(), reader(), reader(), reader(), reader(), w, p];
    const model = new Map(); // `${token}|${drop}|${address}` -> true
    const balances = new Map(); // `${token}|${address}` -> bigint
    const counts = new Map(); // `${token}|${drop}` -> claims made in this run
    const TOKENS = { [BUN]: BOOK_TOKENS.BUN.drops, [FLOUR]: [] }; // FLOUR's only airdrop is full already
    for (const [tok, list] of [[BUN, BOOK_TOKENS.BUN.drops]]) {
      for (const r of pool) {
        balances.set(`${tok}|${r.getAddress()}`, await bal(tok, r.getAddress()));
        for (const d of list) if (await hasClaimed(provider, tok, r.getAddress(), d.id)) model.set(`${tok}|${d.id}|${r.getAddress()}`, true);
      }
    }
    let paid = 0;
    let refusedCount = 0;
    for (let step = 0; step < STEPS; step++) {
      const r = rng.pick(pool);
      const R = r.getAddress();
      const token = rng.pick([BUN, BUN, FLOUR]);
      const drop = rng.pick([...TOKENS[token].map((d) => d.id), 'market', 'nope']);
      const rc = rng.next() < 0.6 ? rng.big(s2Min, 3n * s2Min) : rng.pick([s2Min - 1n, s2Min, s2Min + 1n, 3n * s2Min, 3n * s2Min + 1n]);
      const d = TOKENS[token].find((x) => x.id === drop);
      const bKey = `${token}|${R}`;
      const ok = Boolean(d) && rc >= s2Min && rc <= 3n * s2Min && !model.get(`${token}|${drop}|${R}`) &&
        (balances.get(bKey) ?? 0n) >= d.needs_balance;
      if (ok) {
        await claimTx(r, { token, drop, rc });
        model.set(`${token}|${drop}|${R}`, true);
        balances.set(bKey, (balances.get(bKey) ?? 0n) + d.amount);
        counts.set(`${token}|${drop}`, (counts.get(`${token}|${drop}`) ?? 0) + 1);
        paid++;
      } else {
        await refusedBy(S2, claimTx(r, { token, drop, rc }));
        refusedCount++;
      }
    }
    t.diagnostic(`random run: ${paid} claims paid, ${refusedCount} refused before any block`);
    assert.deepEqual(chain.takeDropped(), [], 'nothing was left out of a block');
    for (const [key, want] of balances) {
      const [tok, who] = key.split('|');
      assert.equal(await bal(tok, who), want, `balance of ${who}`);
    }
  });
});
