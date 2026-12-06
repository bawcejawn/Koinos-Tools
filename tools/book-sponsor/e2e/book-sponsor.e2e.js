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
import { Contract, Serializer, Signer, Transaction, utils } from 'koilib';
import { fileURLToPath } from 'node:url';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { BOOK_TOKENS, REWARD_TOKEN_ABI, buildClaim, setupRewardToken } from '../../book-rewards/src/rewards.js';
import {
  BOOK_SPONSOR_ABI, TEMPLATE, TEMPLATE_SHA256, buildSponsoredClaim, buildWithdraw, checkSettings, readSponsor, setupSponsor,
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
    await assert.rejects(setupSponsor({ provider, nodeUrl, signer: sKey, bytecode, settings: { ...settings, tokens: [BUN, plain] }, network: 'test' }), /not a proven Koinos Tools reward token/);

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
        getSigner: (address) => ({ getAddress: () => address, signTransaction: async (tx) => window.__testSign(address, JSON.stringify(tx)) }),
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
    await statusIs('sponsor-status', /not a proven Koinos Tools reward token|reward tokens only/);

    await page.selectOption('#bun-account', bunAcc.getAddress());
    await page.click('#bun-setup');
    await statusIs('bun-status', /Done: BUN is at/);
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

    // Check: each address, and one that is neither.
    await page.fill('#check-address', bunAcc.getAddress());
    await page.click('#check');
    await statusIs('check-status', /Bun Coin \(BUN\): a proven Koinos Tools reward token/);
    await page.fill('#check-address', sponsorAcc.getAddress());
    await page.click('#check');
    await statusIs('check-status', /A proven book sponsor.*KOIN contract: .*read from/);
    await page.fill('#check-address', OWNER);
    await page.click('#check');
    await page.waitForFunction(() => document.getElementById('check-status').className.includes('bad'));
    assert.deepEqual(errors, []);

    // Code with the wrong fingerprint: setting up stays off.
    const bad = await browser.newPage();
    await bad.route('**/lib/book-rewards/reward-token.wasm', (route) => route.fulfill({ contentType: 'application/wasm', body: Buffer.from('not the template') }));
    await bad.goto(`${base}book-setup/?steps=all&rpc=${encodeURIComponent(nodeUrl)}`);
    await bad.waitForFunction(() => /fingerprint does not match/.test(document.getElementById('status').textContent));
    assert.equal(await bad.isDisabled('#bun-setup'), true);
    assert.equal(await bad.isDisabled('#flour-setup'), true);
  });
});
