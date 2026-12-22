// The launch token on a real local chain in Docker: launched through the same code the web page uses,
// then real buys and sells on a real A Few Pools pool, every owner action, the code lock, and the page
// in a real browser. Never touches mainnet. Not part of "npm test". Run it with:
//   npm run test:token-launch   (needs Docker)
//
// Keys: every account (token address, owner, buyers) is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { LAUNCH_TOKEN_ABI } from '../src/abi.js';
import { buildLaunchOperations, buildOwnerAction, launchToken, readLaunchForm, sendOwnerAction } from '../src/launch.js';
import { ALL_OPTIONS_ON_MAINNET, LAUNCH_USAGE, TEMPLATE_SHA256, describeLaunchToken, estimateLaunchMana, readLaunchToken, taxOf, teamVested } from '../src/settings.js';
import { buildSite } from '../../../scripts/build-site.js';
import { U64_MAX, makeRng, stressSeed } from '../../local-chain/src/fuzz.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { kondorLike } from '../../kit/testing/kondor-like.js';
import { buildTestContract } from '../../escrow/e2e/build-test-contracts.js';
import { IGNORE_FAIL_ABI } from '../../escrow/e2e/contracts/ignore-fail/abi.js';

const PROJECT = 'koinos-tools-token-launch-test';
const RPC_PORT = 8460;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const WASM = new URL('../contract/build/launch-token.wasm', import.meta.url);
const RELAY = new URL('../contract/build/test-contracts/relay.wasm', import.meta.url);
const E8 = 10n ** 8n;

// A Few Pools' pool contract, used with its owner's permission (2026-12-05) as a test fixture only, the same way
// tools/twap-price/e2e does: DOWNLOADED while the test runs, at a pinned commit, checked against a SHA-256
// fingerprint, kept in a git-ignored cache, never copied into this repo (it stays all rights reserved).
const AFP_COMMIT = '2b9d1c6e88803aaf8133d4fa6c0a4e91c883412e';
const AFP_FILES = {
  wasm: { path: 'contracts/pool/build/release/pool.wasm', sha256: '5ed4148ee5969bc1c0ecf4b1d7c2a99c09329a248e8798182e94ee815f7a0460' },
  abi: { path: 'contracts/pool/build/pool-abi.json', sha256: '2c0a24c1ad6c26ba278900611ede842c675e614c38c4952e04cebbd113e726f7' },
};
const CACHE = fileURLToPath(new URL('../e2e-cache/', import.meta.url));
async function pinnedDownload({ path, sha256 }) {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, `${sha256}-${path.split('/').pop()}`);
  if (!existsSync(file)) {
    const res = await fetch(`https://raw.githubusercontent.com/bawcejawn/A-Few-Pools/${AFP_COMMIT}/${path}`);
    if (!res.ok) throw new Error(`could not download ${path}: HTTP ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const bytes = readFileSync(file);
  const got = createHash('sha256').update(bytes).digest('hex');
  if (got !== sha256) {
    rmSync(file, { force: true });
    throw new Error(`${path} does not match its pinned fingerprint (got ${got})`);
  }
  return bytes;
}

test('launch token on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:token-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the template the page offers', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'token-launch-test-'));
  // Started 45 days in the past, so the /2 options' dates (limits, trading start, minting, team share)
  // can be passed with skipTime instead of waiting.
  const DAY = 86_400_000;
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, timeOffsetMs: -45 * DAY, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const url = chain.rpcUrl;
  const TKN = info.testToken.address;

  // The token account pays for its own launch, like a fresh Kondor account with some KOIN in it.
  const tokenKey = await chain.newAccount({ koin: '500', token: '0' });
  const TOKEN = tokenKey.getAddress();
  const owner = await chain.newAccount({ koin: '1000', token: '1000' });
  const OWNER = owner.getAddress();
  const taxWallet = new Signer({ privateKey: randomBytes(32) }).getAddress();
  const steps = [];

  const tokenFns = (signer) => new Contract({ id: TOKEN, abi: LAUNCH_TOKEN_ABI, provider, signer }).functions;
  const balance = async (who, token = TOKEN) => BigInt((await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: who })).result?.value ?? '0');
  const send = async (who, ops) => {
    who.provider = provider;
    const tx = new Transaction({ signer: who, provider, options: { rcLimit: '200000000' } });
    for (const [fn, args] of ops) await tx.pushOperation(fn, args);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };

  const form = {
    name: 'Launch Test', symbol: 'LTEST', decimals: '8', supply: '1000000', owner: OWNER,
    buyTax: '3', sellTax: '5', taxTo: taxWallet, burnTax: false, lockCode: true,
  };

  await t.test('the page\'s launch code refuses bad input before the wallet opens', async () => {
    await assert.rejects(launchToken({ provider, nodeUrl: url, signer: tokenKey, bytecode, form: { ...form, sellTax: '11' }, network: 'test' }), /at most 10%/);
    await assert.rejects(launchToken({ provider, nodeUrl: url, signer: tokenKey, bytecode, form: { ...form, owner: TOKEN }, network: 'test' }), /another wallet/);
    await assert.rejects(launchToken({ provider, nodeUrl: url, signer: tokenKey, bytecode, form, network: 'mainnet' }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(launchToken({ provider, nodeUrl: url, signer: tokenKey, bytecode: changed, form, network: 'test' }), /not the current build published/);
  });

  let launched;
  await t.test('launch: one transaction uploads and sets up the token', async () => {
    launched = await launchToken({ provider, nodeUrl: url, signer: tokenKey, bytecode, form, network: 'test', onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(launched.token, TOKEN);
    const s = launched.info.settings;
    assert.equal(s.name, 'Launch Test');
    assert.equal(s.symbol, 'LTEST');
    assert.equal(s.decimals, 8);
    assert.equal(s.owner, OWNER);
    assert.equal(s.buy_tax_bps, 300);
    assert.equal(s.sell_tax_bps, 500);
    assert.equal(s.tax_to, taxWallet);
    assert.equal(s.code_locked, true);
    assert.equal(s.initial_supply, 1_000_000n * E8);
    assert.equal(s.max_tax_bps, 1000);
    assert.equal(launched.info.codeSha256, TEMPLATE_SHA256);
    // The contract's mainnet pool rule (AB-031) reads the same metadata hash: it must be 0x12 0x20 + sha256(code),
    // which sha256Of() in LaunchToken.ts strips (independent review: proven on a real chain, not only by regex).
    const up = await import('../../upgrade-transparency/src/upgrades.js');
    const res = await provider.call('chain.invoke_system_call', { id: up.GET_CONTRACT_METADATA, args: up.argsBase64(up.encodeField1(utils.decodeBase58(TOKEN))) });
    const hash = up.decodeFields(up.decodeFields(up.base64ToBytes(res.value))[1][0])[1][0];
    assert.equal(Buffer.from(hash).toString('hex'), `1220${createHash('sha256').update(bytecode).digest('hex')}`, 'metadata hash = 0x1220 + sha256(code)');
    assert.equal(launched.info.knownTemplate, 'koinos-tools-launch-token/3');
    assert.equal(launched.info.proven, form.lockCode === true, launched.info.proofReason);
    assert.equal(launched.info.uploadNeedsContract, true);
    assert.deepEqual(launched.info.exempt, [OWNER]);
    assert.deepEqual(launched.info.pools, []);
    assert.equal(await balance(OWNER), 1_000_000n * E8);
    t.diagnostic(`launch used ${launched.rcUsed} rc (${Number(launched.rcUsed) / 1e8} Mana), code ${bytecode.length} bytes, usage ${JSON.stringify(launched.usage, (k, v) => (typeof v === 'bigint' ? v.toString() : v))}`);
    // The page's Mana estimate uses LAUNCH_USAGE: it must stay within 10% of a real launch.
    for (const k of ['disk', 'network', 'compute']) {
      const want = Number(LAUNCH_USAGE[k]);
      const got = Number(launched.usage[k]);
      assert.ok(got > 0 && Math.abs(got - want) <= want * 0.1, `${k}: LAUNCH_USAGE says ${want}, a real launch used ${got}`);
    }
    const est = await estimateLaunchMana(url);
    assert.ok(est.mana >= launched.rcUsed, `estimate ${est.mana} covers the real ${launched.rcUsed}`);
    const d = describeLaunchToken(launched.info);
    assert.equal(d.level, 'info', 'taxes, and a supply anyone can confirm');
    assert.match(d.lines.join(' '), /Fixed supply: 1,000,000 LTEST/);
    assert.match(d.lines.join(' '), /Buy tax 3%.*Sell tax 5%/);
    assert.match(d.lines.join(' '), /The code is locked forever: nobody/);
  });

  // The new account holds no KOIN at all; the owner's wallet pays. Both sign like the real Kondor: the signed copy comes
  // back written its own way (keys in another order, base64 with +/ and padding).
  await t.test('launch paid by the owner\'s wallet, with wallets that write the copy like Kondor; then an owner action', async () => {
    const key = await chain.newAccount({ koin: '0', token: '0' });
    const T = key.getAddress();
    const koinOf = async (a) => BigInt((await new Contract({ id: chain.info.koin.address, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: a })).result?.value ?? 0);
    const cheap = { ...form, name: 'Paid', symbol: 'PAID' };
    // A paying wallet that signs something else, or not at all: refused, nothing sent.
    const sneaky = { getAddress: () => OWNER, signTransaction: async (tx) => { const x = JSON.parse(JSON.stringify(tx)); x.header.rc_limit = '1'; return owner.signTransaction(await Transaction.prepareTransaction(x)); } };
    await assert.rejects(launchToken({ provider, nodeUrl: url, signer: key, payerSigner: sneaky, bytecode, form: cheap, network: 'test' }), /Nothing was sent/);
    const silent = { getAddress: () => OWNER, signTransaction: async (tx) => tx };
    await assert.rejects(launchToken({ provider, nodeUrl: url, signer: key, payerSigner: silent, bytecode, form: cheap, network: 'test' }), /did not add its own signature/);
    assert.equal((await readLaunchToken(url, T)).isLaunchToken, false, 'nothing was sent');
    const before = await koinOf(OWNER);
    const done = await launchToken({ provider, nodeUrl: url, signer: kondorLike(key), payerSigner: kondorLike(owner), bytecode, form: cheap, network: 'test' });
    assert.equal(done.token, T);
    assert.equal(done.info.settings.symbol, 'PAID');
    assert.equal(done.info.settings.code_locked, true);
    assert.equal(await koinOf(T), 0n);
    assert.equal(await koinOf(OWNER), before, 'Mana only: no KOIN is spent');
    await sendOwnerAction({ provider, nodeUrl: url, signer: kondorLike(owner), token: T, action: 'set_taxes', params: { buyTax: '1', sellTax: '1' }, network: 'test' });
    assert.equal((await readLaunchToken(url, T)).settings.sell_tax_bps, 100);
  });

  await t.test('KOIN on a launched token\'s address is not stuck: its key can still send it out', async () => {
    const koin = new Contract({ id: chain.info.koin.address, abi: utils.tokenAbi, provider, signer: tokenKey });
    const { operation } = await koin.functions.transfer({ from: TOKEN, to: OWNER, value: String(5n * E8) }, { onlyOperation: true });
    const at = async () => BigInt((await koin.functions.balanceOf({ owner: TOKEN })).result.value);
    const had = await at();
    await chain.send([operation], [tokenKey]);
    assert.equal(await at(), had - 5n * E8);
  });

  await t.test('KCS-4 reads work like any token', async () => {
    const fns = tokenFns();
    assert.equal((await fns.name()).result.value, 'Launch Test');
    assert.equal((await fns.symbol()).result.value, 'LTEST');
    assert.equal((await fns.decimals()).result.value, 8);
    assert.equal((await fns.total_supply()).result.value, (1_000_000n * E8).toString());
    const generic = new Contract({ id: TOKEN, abi: utils.tokenAbi, provider }).functions;
    assert.equal((await generic.balanceOf({ owner: OWNER })).result.value, (1_000_000n * E8).toString());
  });

  await t.test('launching again on the same address is refused', async () => {
    await assert.rejects(launchToken({ provider, nodeUrl: url, signer: tokenKey, bytecode, form, network: 'test' }), /already has a contract/);
    const again = { name: 'Again', symbol: 'AGAIN', decimals: 8, supply: '1', owner: OWNER, buy_tax_bps: 0, sell_tax_bps: 0, tax_to: '', lock_code: true };
    await assert.rejects(send(tokenKey, [[tokenFns(tokenKey).initialize, again]]), /already set up/);
  });

  await t.test('nobody can mint, and the locked code can\'t be replaced, even by the token key', async () => {
    await assert.rejects(send(owner, [[tokenFns(owner).mint, { to: OWNER, value: '1' }]]), /fixed supply/);
    await assert.rejects(send(tokenKey, [[tokenFns(tokenKey).mint, { to: TOKEN, value: '1' }]]), /fixed supply/);
    const again = new Contract({ id: TOKEN, abi: LAUNCH_TOKEN_ABI, provider, signer: tokenKey, bytecode });
    const { operation } = await again.deploy({ onlyOperation: true, authorizesUploadContract: true });
    await assert.rejects(chain.send([operation], [tokenKey, chain.genesis]), /authoriz/i);
  });

  await t.test('only the owner can change settings, and taxes only go down', async () => {
    const stranger = await chain.newAccount({ koin: '100', token: '0' });
    await assert.rejects(send(stranger, [[tokenFns(stranger).set_pool, { address: TKN, enabled: true }]]), /authoriz/i);
    await assert.rejects(send(tokenKey, [[tokenFns(tokenKey).set_taxes, { buy_tax_bps: 0, sell_tax_bps: 0 }]]), /authoriz/i);
    await assert.rejects(send(owner, [[tokenFns(owner).set_taxes, { buy_tax_bps: 301, sell_tax_bps: 500 }]]), /only go down/);
    await assert.rejects(buildOwnerAction(TOKEN, 'set_taxes', { buyTax: '4', sellTax: '5' }, launched.info.settings), /only go down/);
    await assert.rejects(sendOwnerAction({ provider, nodeUrl: url, signer: stranger, token: TOKEN, action: 'set_pool', params: { address: TKN }, network: 'test' }), /Only the owner/);
    // A wallet can't be marked as a pool (that would let the owner tax ordinary people's transfers).
    await assert.rejects(send(owner, [[tokenFns(owner).set_pool, { address: stranger.getAddress(), enabled: true }]]), /only a contract/);
    await assert.rejects(send(owner, [[tokenFns(owner).set_tax_to, { address: TOKEN }]]), /not the token address/);
  });

  await t.test('a dApp contract the owner signs a transaction for can not use the owner actions', async () => {
    // A test "dApp": a call to it with [address][entry][args] makes that call, inside the owner's transaction.
    const relayKey = await chain.newAccount({ koin: '100', token: '0' });
    const RELAY_ID = relayKey.getAddress();
    await chain.send([{ upload_contract: { contract_id: RELAY_ID, bytecode: utils.encodeBase64url(readFileSync(RELAY)), abi: '' } }], [relayKey]);
    const via = async (name, args) => {
      const { operation } = await tokenFns(owner)[name](args, { onlyOperation: true });
      const entry = Buffer.alloc(4);
      entry.writeUInt32BE(operation.call_contract.entry_point);
      const a = Buffer.concat([Buffer.from(utils.decodeBase58(TOKEN)), entry, Buffer.from(utils.decodeBase64url(operation.call_contract.args))]);
      return { call_contract: { contract_id: RELAY_ID, entry_point: 1, args: utils.encodeBase64url(a) } };
    };
    const thief = relayKey.getAddress();
    for (const [name, args] of [['transfer_ownership', { address: thief }], ['set_tax_to', { address: thief }], ['set_tax_exempt', { address: thief, enabled: true }]]) {
      await assert.rejects(chain.send([await via(name, args)], [owner]), /directly from their own wallet/, name);
    }
    const s = (await readLaunchToken(url, TOKEN)).settings;
    assert.equal(s.owner, OWNER);
    assert.equal(s.tax_to, taxWallet);
  });

  // A real A Few Pools pool contract: the launch token against TKN.
  const afpWasm = await pinnedDownload(AFP_FILES.wasm);
  const afpAbi = JSON.parse((await pinnedDownload(AFP_FILES.abi)).toString('utf8'));
  const poolKey = new Signer({ privateKey: randomBytes(32), provider });
  const POOL = poolKey.getAddress();
  const afp = new Contract({ id: POOL, abi: afpAbi, provider, signer: poolKey, bytecode: afpWasm });
  const { operation: upload } = await afp.deploy({ abi: JSON.stringify(afpAbi), onlyOperation: true });
  await chain.send([upload], [poolKey, chain.genesis]);
  const { operation: init } = await afp.functions.initialize({ owner: OWNER }, { onlyOperation: true });
  await chain.send([init], [poolKey, chain.genesis]);
  const poolFns = (signer) => new Contract({ id: POOL, abi: afpAbi, provider, signer }).functions;
  const tknFns = (signer) => new Contract({ id: TKN, abi: utils.tokenAbi, provider, signer }).functions;
  const poolState = async () => (await poolFns().get_pool({ token_a: TOKEN, token_b: TKN })).result;
  const reserveOfToken = (p) => BigInt(p.token_a === TOKEN ? p.reserve_a : p.reserve_b) + BigInt((p.token_a === TOKEN ? p.owner_fees_a : p.owner_fees_b) ?? '0');

  await t.test('the owner adds the first liquidity tax-free, then marks the pool', async () => {
    await send(owner, [[poolFns(owner).create_pool, { token_a: TOKEN, token_b: TKN, fee_bps: 30 }]]);
    await send(owner, [
      [tokenFns(owner).approve, { owner: OWNER, spender: POOL, value: (100_000n * E8).toString() }],
      [tknFns(owner).approve, { owner: OWNER, spender: POOL, value: (100n * E8).toString() }],
      [poolFns(owner).add_liquidity, { from: OWNER, token_a: TOKEN, token_b: TKN, amount_a: (100_000n * E8).toString(), amount_b: (100n * E8).toString(), min_shares: '1' }],
    ]);
    assert.equal(await balance(POOL), 100_000n * E8);
    const r = await sendOwnerAction({ provider, nodeUrl: url, signer: owner, token: TOKEN, action: 'set_pool', params: { address: POOL, enabled: true }, network: 'test' });
    assert.deepEqual(r.info.pools, [POOL]);
    assert.equal(r.info.settings.pool_count, 1);
  });

  const buyer = await chain.newAccount({ koin: '100', token: '100' });
  const BUYER = buyer.getAddress();

  await t.test('a buy: the pool sends what it priced, the buyer gets 3% less, the tax wallet gets 3%', async () => {
    const poolBefore = await balance(POOL);
    await send(buyer, [
      [tknFns(buyer).approve, { owner: BUYER, spender: POOL, value: (10n * E8).toString() }],
      [poolFns(buyer).swap, { from: BUYER, token_in: TKN, token_out: TOKEN, amount_in: (10n * E8).toString(), min_out: '1', receiver: BUYER }],
    ]);
    const out = poolBefore - await balance(POOL);
    assert.ok(out > 0n);
    const tax = taxOf(out, 300);
    assert.equal(await balance(BUYER), out - tax);
    assert.equal(await balance(taxWallet), tax);
    assert.equal(reserveOfToken(await poolState()), await balance(POOL), 'the pool\'s books match its balance');
  });

  // Pinned on purpose: a pool approved for X spends X of the allowance; the tax comes from the wallet on top
  // (pools approve the exact amount they sell). The page and the token's description say so.
  await t.test('a sell: the pool gets exactly the amount sold, the seller pays 5% on top', async () => {
    const had = await balance(BUYER);
    const taxBefore = await balance(taxWallet);
    const poolBefore = await balance(POOL);
    const amount = had / 2n;
    await send(buyer, [
      [tokenFns(buyer).approve, { owner: BUYER, spender: POOL, value: amount.toString() }],
      [poolFns(buyer).swap, { from: BUYER, token_in: TOKEN, token_out: TKN, amount_in: amount.toString(), min_out: '1', receiver: BUYER }],
    ]);
    const tax = taxOf(amount, 500);
    assert.equal(await balance(POOL) - poolBefore, amount);
    assert.equal(await balance(BUYER), had - amount - tax);
    assert.equal(await balance(taxWallet) - taxBefore, tax);
    assert.equal(reserveOfToken(await poolState()), await balance(POOL), 'the pool\'s books match its balance');
    assert.equal((await tokenFns().allowance({ owner: BUYER, spender: POOL })).result?.value ?? '0', '0', 'the approval covered the amount sold, all spent');
  });

  await t.test('selling everything fails in plain words: the tax must be kept', async () => {
    const all = await balance(BUYER);
    await assert.rejects(send(buyer, [
      [tokenFns(buyer).approve, { owner: BUYER, spender: POOL, value: all.toString() }],
      [poolFns(buyer).swap, { from: BUYER, token_in: TOKEN, token_out: TKN, amount_in: all.toString(), min_out: '1', receiver: BUYER }],
    ]), /keep \d+ more/);
  });

  await t.test('attack (AB-033): a contract that ignores a failed transfer can\'t use up an allowance', async () => {
    // A contract that calls the token and ignores a failure (tools/escrow/e2e/contracts/ignore-fail).
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const upload = { upload_contract: { contract_id: key.getAddress(), bytecode: utils.encodeBase64url(buildTestContract('ignore-fail')), abi: JSON.stringify(IGNORE_FAIL_ABI) } };
    const tx = new Transaction({ signer: key, provider, options: { rcLimit: '200000000' } });
    await tx.pushOperation(upload);
    await tx.send();
    await tx.wait('byBlock', 60_000);
    const X = key.getAddress();
    const had = await balance(OWNER);
    await send(owner, [[tokenFns(owner).approve, { owner: OWNER, spender: X, value: String(had + 1000n) }]]);
    const allowance = async () => BigInt((await tokenFns().allowance({ owner: OWNER, spender: X })).result?.value ?? '0');
    const before = await allowance();
    // X asks the token to move more than the owner has, through the allowance, and ignores the answer.
    const args = utils.decodeBase64url((await tokenFns().transfer({ from: OWNER, to: X, value: String(had + 1n) }, { onlyOperation: true })).operation.call_contract.args);
    const xFns = new Contract({ id: X, abi: IGNORE_FAIL_ABI, provider }).functions;
    const stranger = await chain.newAccount({ koin: '100', token: '0' });
    await assert.rejects(send(stranger, [[xFns.call_ignore, { target: TOKEN, entry: 0x27f576ca, args: utils.encodeBase64url(args) }]]), /insufficient balance|reverted/);
    assert.equal(await allowance(), before, 'the allowance is untouched');
    assert.equal(await balance(OWNER), had);
    await send(owner, [[tokenFns(owner).approve, { owner: OWNER, spender: X, value: '0' }]]);
  });

  await t.test('sending between wallets is never taxed', async () => {
    const friend = new Signer({ privateKey: randomBytes(32) }).getAddress();
    const had = await balance(BUYER);
    await send(buyer, [[tokenFns(buyer).transfer, { from: BUYER, to: friend, value: '1000' }]]);
    assert.equal(await balance(friend), 1000n);
    assert.equal(await balance(BUYER), had - 1000n);
  });

  await t.test('owner actions: lower taxes, tax-free list, burn the tax', async () => {
    let r = await sendOwnerAction({ provider, nodeUrl: url, signer: owner, token: TOKEN, action: 'set_taxes', params: { buyTax: '1', sellTax: '2' }, network: 'test' });
    assert.equal(r.info.settings.buy_tax_bps, 100);
    assert.equal(r.info.settings.sell_tax_bps, 200);
    r = await sendOwnerAction({ provider, nodeUrl: url, signer: owner, token: TOKEN, action: 'set_tax_exempt', params: { address: BUYER, enabled: true }, network: 'test' });
    assert.deepEqual([...r.info.exempt].sort(), [OWNER, BUYER].sort());
    r = await sendOwnerAction({ provider, nodeUrl: url, signer: owner, token: TOKEN, action: 'set_tax_exempt', params: { address: BUYER, enabled: false }, network: 'test' });
    assert.deepEqual(r.info.exempt, [OWNER]);
    r = await sendOwnerAction({ provider, nodeUrl: url, signer: owner, token: TOKEN, action: 'set_tax_to', params: { address: '' }, network: 'test' });
    assert.equal(r.info.settings.tax_to, '');

    const supplyBefore = BigInt((await tokenFns().total_supply()).result.value);
    const had = await balance(BUYER);
    const amount = had / 2n;
    await send(buyer, [
      [tokenFns(buyer).approve, { owner: BUYER, spender: POOL, value: amount.toString() }],
      [poolFns(buyer).swap, { from: BUYER, token_in: TOKEN, token_out: TKN, amount_in: amount.toString(), min_out: '1', receiver: BUYER }],
    ]);
    const burned = taxOf(amount, 200);
    assert.ok(burned > 0n);
    assert.equal(BigInt((await tokenFns().total_supply()).result.value), supplyBefore - burned);
    assert.equal(await balance(BUYER), had - amount - burned);
  });

  await t.test('an unlocked token: the token key can upload new code until the owner locks it', async () => {
    const key2 = await chain.newAccount({ koin: '500', token: '0' });
    const T2 = key2.getAddress();
    await launchToken({ provider, nodeUrl: url, signer: key2, bytecode, form: { ...form, buyTax: '0', sellTax: '0', lockCode: false }, network: 'test' });
    const info2 = await readLaunchToken(url, T2);
    assert.equal(info2.settings.code_locked, false);
    assert.equal(describeLaunchToken(info2).level, 'warning');
    // Ownership can't be given up while the code is unlocked: nobody could lock it afterwards.
    await assert.rejects(send(owner, [[new Contract({ id: T2, abi: LAUNCH_TOKEN_ABI, provider, signer: owner }).functions.transfer_ownership, { address: '' }]]), /lock the code before/);
    await assert.rejects(buildOwnerAction(T2, 'transfer_ownership', { address: '' }, info2.settings), /Lock the code first/);
    const again = new Contract({ id: T2, abi: LAUNCH_TOKEN_ABI, provider, signer: key2, bytecode });
    const { operation } = await again.deploy({ onlyOperation: true, authorizesUploadContract: true });
    await chain.send([operation], [key2, chain.genesis]); // allowed: signed by the token key, code not locked
    await sendOwnerAction({ provider, nodeUrl: url, signer: owner, token: T2, action: 'lock_code', params: {}, network: 'test' });
    await assert.rejects(chain.send([operation], [key2, chain.genesis]), /authoriz/i);
    assert.equal(describeLaunchToken(await readLaunchToken(url, T2)).lines.at(-1), 'The code is locked: nobody, not even its creator, can replace it.');
  });

  // ---------- Stress test: edges and a seeded random run against an exact model ----------
  await t.test('stress: a max-supply token, every edge, and a seeded random run that must match an exact model', async (tt) => {
    const seed = stressSeed();
    tt.diagnostic(`stress seed ${seed} (replay with STRESS_SEED=${seed})`);
    const rng = makeRng(seed);
    const key3 = await chain.newAccount({ koin: '500', token: '0' });
    const T3 = key3.getAddress();
    const w1 = await chain.newAccount({ koin: '1000', token: '0' });
    const w2 = await chain.newAccount({ koin: '1000', token: '0' });
    const W1 = w1.getAddress();
    const W2 = w2.getAddress();
    const W3 = new Signer({ privateKey: randomBytes(32) }).getAddress();
    const TAXW = new Signer({ privateKey: randomBytes(32) }).getAddress();
    await launchToken({
      provider, nodeUrl: url, signer: key3, bytecode, network: 'test',
      form: { name: 'Max Test', symbol: 'MAXT', decimals: '0', supply: U64_MAX.toString(), owner: W1, buyTax: '1', sellTax: '10', taxTo: TAXW, burnTax: false, lockCode: true },
    });
    const t3 = (signer) => new Contract({ id: T3, abi: LAUNCH_TOKEN_ABI, provider, signer }).functions;
    // A relay contract acts as a "pool" (it can send its own tokens) and as a dApp holding allowances.
    const relayKey = await chain.newAccount({ koin: '1000', token: '0' });
    const RP = relayKey.getAddress();
    await chain.send([{ upload_contract: { contract_id: RP, bytecode: utils.encodeBase64url(readFileSync(RELAY)), abi: '' } }], [relayKey]);
    const viaRelay = async (name, args) => {
      const { operation } = await t3()[name](args, { onlyOperation: true });
      const entry = Buffer.alloc(4);
      entry.writeUInt32BE(operation.call_contract.entry_point);
      const a = Buffer.concat([Buffer.from(utils.decodeBase58(T3)), entry, Buffer.from(utils.decodeBase64url(operation.call_contract.args))]);
      return { call_contract: { contract_id: RP, entry_point: 1, args: utils.encodeBase64url(a) } };
    };
    const sendOps = async (signer, ops) => {
      signer.provider = provider;
      const tx = new Transaction({ signer, provider, options: { rcLimit: '200000000' } });
      for (const o of ops) await tx.pushOperation(o);
      const receipt = await tx.send();
      if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
      await tx.wait('byBlock', 60_000);
    };
    await sendOwnerAction({ provider, nodeUrl: url, signer: w1, token: T3, action: 'set_pool', params: { address: RP, enabled: true }, network: 'test' });

    // The exact model of the contract's rules.
    const m = { bal: new Map([[W1, U64_MAX]]), supply: U64_MAX, pools: new Set([RP]), exempt: new Set([W1]), taxTo: TAXW, buy: 100, sell: 1000, allow: new Map() };
    const b = (a) => m.bal.get(a) ?? 0n;
    const expectTransfer = (from, to, value) => {
      if (from === to) return 'from and to must differ';
      if (to === T3) return 'own address';
      const fromPool = m.pools.has(from); const toPool = m.pools.has(to);
      let buyTax = 0n; let sellTax = 0n;
      if (!(fromPool && toPool) && !m.exempt.has(from) && !m.exempt.has(to)) {
        if (toPool) sellTax = taxOf(value, m.sell); else if (fromPool) buyTax = taxOf(value, m.buy);
      }
      if (value > U64_MAX - sellTax) return 'amount too large';
      if (b(from) < value + sellTax) return sellTax > 0n && b(from) >= value ? 'keep' : 'insufficient';
      return { debit: value + sellTax, received: value - buyTax, tax: buyTax + sellTax };
    };
    const applyTransfer = (from, to, e) => {
      m.bal.set(from, b(from) - e.debit);
      m.bal.set(to, b(to) + e.received);
      if (e.tax > 0n) { if (m.taxTo) m.bal.set(m.taxTo, b(m.taxTo) + e.tax); else m.supply -= e.tax; }
    };
    const holders = [W1, W2, W3, RP, TAXW];
    // The contract's own words for each refusal the model predicts, so an unrelated failure can't pass as one.
    const WHY = { 'from and to must differ': /must differ/, 'own address': /own address/, 'amount too large': /amount too large/, keep: /keep \d+ more/, insufficient: /insufficient balance/, 'not authorized': /not authorized/ };
    const checkChain = async (label) => {
      let sum = 0n;
      for (const h of holders) {
        const got = await balance(h, T3);
        assert.equal(got, b(h), `${label}: balance of ${h}`);
        sum += got;
      }
      const supply = BigInt((await t3().total_supply()).result.value);
      assert.equal(supply, m.supply, `${label}: supply`);
      assert.equal(sum, supply, `${label}: all balances add up to the supply`);
    };

    // Fixed edges first.
    let e;
    await sendOps(w1, [(await t3(w1).transfer({ from: W1, to: W2, value: (U64_MAX / 2n).toString() }, { onlyOperation: true })).operation]);
    applyTransfer(W1, W2, expectTransfer(W1, W2, U64_MAX / 2n));
    // u64 max to the pool with a 10% sell tax: refused, nothing moves.
    assert.equal(expectTransfer(W2, RP, U64_MAX), 'amount too large');
    await assert.rejects(sendOps(w2, [(await t3(w2).transfer({ from: W2, to: RP, value: U64_MAX.toString() }, { onlyOperation: true })).operation]), /amount too large/);
    // Sending to the token's own address is refused.
    await assert.rejects(sendOps(w2, [(await t3(w2).transfer({ from: W2, to: T3, value: '5' }, { onlyOperation: true })).operation]), /own address/);
    // Zero-amount fake records: a contract can't send or burn 0 "from" someone else.
    await assert.rejects(sendOps(relayKey, [await viaRelay('transfer', { from: W2, to: RP, value: '0' })]), /not authorized|authoriz/i);
    await assert.rejects(sendOps(relayKey, [await viaRelay('burn', { from: W2, value: '0' })]), /not authorized|authoriz/i);
    // AB-025: W2's OWN signature does not let a contract move W2's tokens (no allowance: refused, nothing moves).
    await assert.rejects(sendOps(w2, [await viaRelay('transfer', { from: W2, to: RP, value: '5' })]), /not authorized/);
    await assert.rejects(sendOps(w2, [await viaRelay('burn', { from: W2, value: '5' })]), /not authorized/);
    await assert.rejects(sendOps(w2, [await viaRelay('approve', { owner: W2, spender: RP, value: '5' })]), /not authorized/);
    await checkChain('after the signed-through-a-contract attempts');
    // The wallet itself may still send 0 (KCS-4 behaviour).
    await sendOps(w2, [(await t3(w2).transfer({ from: W2, to: W3, value: '0' }, { onlyOperation: true })).operation]);
    // Tiny sells pay the tax (rounded up): 1 unit to the pool costs 2.
    e = expectTransfer(W2, RP, 1n);
    assert.equal(e.tax, 1n);
    await sendOps(w2, [(await t3(w2).transfer({ from: W2, to: RP, value: '1' }, { onlyOperation: true })).operation]);
    applyTransfer(W2, RP, e);
    // A pool buy of 1 unit pays the buy tax too: the buyer gets 0.
    e = expectTransfer(RP, W2, 1n);
    assert.equal(e.received, 0n);
    await sendOps(relayKey, [await viaRelay('transfer', { from: RP, to: W2, value: '1' })]);
    applyTransfer(RP, W2, e);
    // Newest-first allowance list with no start returns entries (was always empty).
    await sendOps(w2, [
      (await t3(w2).approve({ owner: W2, spender: RP, value: '7' }, { onlyOperation: true })).operation,
      (await t3(w2).approve({ owner: W2, spender: W3, value: '9' }, { onlyOperation: true })).operation,
    ]);
    m.allow.set(`${W2}>${RP}`, 7n);
    const asc = (await t3().get_allowances({ owner: W2 })).result.allowances.map((x) => x.spender);
    const desc = (await t3().get_allowances({ owner: W2, descending: true })).result.allowances.map((x) => x.spender);
    assert.equal(asc.length, 2);
    assert.deepEqual(desc, [...asc].reverse());
    await checkChain('after the edges');

    // The seeded random run: transfers, burns, allowance spends, and attacks, each checked against the model.
    const signers = { [W1]: w1, [W2]: w2 };
    const tally = { passed: 0, refused: 0 };
    const runOps = async (n) => {
      for (let i = 0; i < n; i++) {
        const kind = rng.pick(['transfer', 'transfer', 'transfer', 'pool', 'burn', 'allowance', 'attack']);
        const label = `op ${i} ${kind}`;
        if (kind === 'transfer' || kind === 'pool') {
          const from = kind === 'pool' ? RP : rng.pick([W1, W2]);
          const to = rng.pick([W1, W2, W3, RP, T3].filter((x) => kind !== 'pool' || x !== RP));
          const value = rng.edgeAmount(b(from));
          const want = expectTransfer(from, to, value);
          const op = kind === 'pool'
            ? await viaRelay('transfer', { from, to, value: value.toString() })
            : (await t3(signers[from]).transfer({ from, to, value: value.toString() }, { onlyOperation: true })).operation;
          const run = sendOps(kind === 'pool' ? relayKey : signers[from], [op]);
          if (typeof want === 'string') { await assert.rejects(run, WHY[want], `${label}: ${value} ${from}->${to} should fail (${want})`); tally.refused++; } else { await run; applyTransfer(from, to, want); tally.passed++; }
        } else if (kind === 'burn') {
          const from = rng.pick([W1, W2]);
          const value = rng.edgeAmount(b(from));
          const run = sendOps(signers[from], [(await t3(signers[from]).burn({ from, value: value.toString() }, { onlyOperation: true })).operation]);
          if (b(from) < value) await assert.rejects(run, /insufficient balance/, label);
          else { await run; m.bal.set(from, b(from) - value); m.supply -= value; }
        } else if (kind === 'allowance') {
          // W approves the relay for X, then the relay pulls Y from W to someone.
          const from = rng.pick([W1, W2]);
          const x = rng.edgeAmount(b(from));
          await sendOps(signers[from], [(await t3(signers[from]).approve({ owner: from, spender: RP, value: x.toString() }, { onlyOperation: true })).operation]);
          m.allow.set(`${from}>${RP}`, x);
          // A pull one more than the allowance, but never past the u64 limit: a value the chain cannot even hold
          // is not a "more than allowed" test (seed 889440193 drew x = u64 max).
          const y = rng.pick([x, x < U64_MAX ? x + 1n : U64_MAX, x > 0n ? x - 1n : 0n, 0n]);
          const to = rng.pick([W3, from === W1 ? W2 : W1]);
          let want = expectTransfer(from, to, y);
          // The relay can't use the wallet's signature: zero always fails, more than the allowance fails. Build 5
          // checks the balance before the allowance (AB-033), so a transfer that fails anyway says why first.
          if (typeof want !== 'string' && (y === 0n || y > x)) want = 'not authorized';
          const run = sendOps(relayKey, [await viaRelay('transfer', { from, to, value: y.toString() })]);
          if (typeof want === 'string') await assert.rejects(run, WHY[want], `${label}: pull ${y} of ${x}`);
          else { await run; applyTransfer(from, to, want); m.allow.set(`${from}>${RP}`, x - y); }
          const left = BigInt((await t3().allowance({ owner: from, spender: RP })).result?.value ?? '0');
          assert.equal(left, m.allow.get(`${from}>${RP}`), `${label}: allowance left`);
        } else {
          // Attacks that must always fail: owner actions from a non-owner, a raised tax, a mint.
          const a = rng.pick(['set_taxes_up', 'mint', 'stranger_set_pool', 'transfer_from_other']);
          let run;
          if (a === 'set_taxes_up') run = sendOps(w1, [(await t3(w1).set_taxes({ buy_tax_bps: m.buy + 1, sell_tax_bps: m.sell }, { onlyOperation: true })).operation]);
          if (a === 'mint') run = sendOps(w1, [(await t3(w1).mint({ to: W1, value: '1' }, { onlyOperation: true })).operation]);
          if (a === 'stranger_set_pool') run = sendOps(w2, [(await t3(w2).set_pool({ address: RP, enabled: false }, { onlyOperation: true })).operation]);
          if (a === 'transfer_from_other') run = sendOps(w2, [(await t3(w2).transfer({ from: W1, to: W2, value: '1' }, { onlyOperation: true })).operation]);
          await assert.rejects(run, undefined, `${label}: ${a}`);
        }
      }
      await checkChain(`after ${n} random steps`);
    };
    await runOps(Number(process.env.STRESS_STEPS ?? 80));
    // Same again with the tax burned instead of sent to a wallet.
    await sendOwnerAction({ provider, nodeUrl: url, signer: w1, token: T3, action: 'set_tax_to', params: { address: '' }, network: 'test' });
    m.taxTo = '';
    await runOps(Number(process.env.STRESS_STEPS ?? 80) / 2);
    tt.diagnostic(`random transfers: ${tally.passed} went through, ${tally.refused} refused as the model said`);
    assert.ok(tally.passed > 0 && tally.refused > 0, 'the run tried both good and bad transfers');
  });

  // ---------- Template /2 options: each one works, and each can only move in holders' favour ----------
  await t.test('template /2 options: team share, minting, launch limits, trading start, tax burn share, about', async (tt) => {
    const head = async () => Number((await provider.getHeadInfo()).head_block_time);
    const w1 = await chain.newAccount({ koin: '1000', token: '0' });
    const w2 = await chain.newAccount({ koin: '1000', token: '0' });
    const w3 = await chain.newAccount({ koin: '1000', token: '0' });
    const W1 = w1.getAddress();
    const W2 = w2.getAddress();
    const W3 = w3.getAddress();
    const TEAM = new Signer({ privateKey: randomBytes(32) }).getAddress();
    const TAXW = new Signer({ privateKey: randomBytes(32) }).getAddress();
    const relayKey = await chain.newAccount({ koin: '1000', token: '0' });
    const RP = relayKey.getAddress();
    await chain.send([{ upload_contract: { contract_id: RP, bytecode: utils.encodeBase64url(readFileSync(RELAY)), abi: '' } }], [relayKey]);
    const sendOps = async (signer, ops) => {
      signer.provider = provider;
      const tx = new Transaction({ signer, provider, options: { rcLimit: '200000000' } });
      for (const o of ops) await tx.pushOperation(o);
      const receipt = await tx.send();
      if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
      await tx.wait('byBlock', 60_000);
    };
    const fns = (id, signer) => new Contract({ id, abi: LAUNCH_TOKEN_ABI, provider, signer }).functions;
    const op = async (id, signer, name, args) => (await fns(id, signer)[name](args, { onlyOperation: true })).operation;
    const viaRelay = async (id, name, args) => {
      const o = await op(id, undefined, name, args);
      const entry = Buffer.alloc(4);
      entry.writeUInt32BE(o.call_contract.entry_point);
      const a = Buffer.concat([Buffer.from(utils.decodeBase58(id)), entry, Buffer.from(utils.decodeBase64url(o.call_contract.args))]);
      return { call_contract: { contract_id: RP, entry_point: 1, args: utils.encodeBase64url(a) } };
    };
    const settingsOf = async (id) => (await readLaunchToken(url, id)).settings;
    const supplyOf = async (id) => BigInt((await fns(id).total_supply()).result?.value ?? '0');

    // The contract itself refuses dishonest options, even when a launch skips the page's checks.
    await tt.test('the contract refuses options outside the honest limits', async () => {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      const T = key.getAddress();
      const now = await head();
      const base = readLaunchForm({ name: 'Bad', symbol: 'BAD', decimals: '0', supply: '1000000', owner: W1, buyTax: '0', sellTax: '0', lockCode: true }, now).args;
      const bad = [
        [{ max_wallet: '10', limits_end_ms: String(now + DAY) }, /at least 0\.1% of the supply/],
        [{ max_tx: '5000', limits_end_ms: String(now + 31 * DAY) }, /end within 30 days/],
        [{ max_tx: '5000' }, /end within 30 days/],
        [{ trading_start_ms: String(now + 31 * DAY) }, /within 30 days/],
        [{ team_amount: '100', team_wallet: TEAM, team_end_ms: String(now + 29 * DAY) }, /at least 30 days/],
        [{ team_amount: '100', team_wallet: T, team_end_ms: String(now + 40 * DAY) }, /another wallet/],
        [{ team_amount: '0', team_wallet: TEAM }, /no team share/],
        [{ mint_cap: '999999', mint_end_ms: String(now + DAY) }, /at least the supply/],
        [{ mint_cap: '2000000', mint_end_ms: '0' }, /within 10 years/],
        [{ mint_cap: '0', mint_end_ms: String(now + DAY) }, /fixed supply has no mint end/],
        [{ tax_burn_bps: 10001 }, /0% to 100%/],
        [{ website: 'javascript:alert(1)' }, /https:\/\//],
        [{ logo_url: 'https://x.test/"><script>' }, /https:\/\//],
      ];
      for (const [change, why] of bad) {
        const ops = await buildLaunchOperations({ token: T, bytecode, args: { ...base, ...change } });
        await assert.rejects(chain.send(ops, [key]), why, JSON.stringify(change));
      }
    });

    // One token with most options on: 0 decimals, 1,000,000 for the owner + 100,000 team share.
    const key4 = await chain.newAccount({ koin: '500', token: '0' });
    const T4 = key4.getAddress();
    const L4 = await launchToken({
      provider, nodeUrl: url, signer: key4, bytecode, network: 'test',
      form: {
        name: 'Options Test', symbol: 'OPT', decimals: '0', supply: '1000000', owner: W1, buyTax: '0', sellTax: '10', taxTo: TAXW, taxBurnPercent: '50',
        lockCode: false, team: true, teamAmount: '100000', teamWallet: TEAM, teamDays: '30', teamCliffDays: '0',
        mintable: true, mintCap: '1200000', mintDays: '20', limits: true, maxWalletPercent: '2', maxTxPercent: '1', limitsDays: '2',
        tradingDelay: true, tradingHours: '12', logoUrl: 'https://example.com/logo.png', website: 'https://example.com', description: 'Options test.',
      },
    });
    const s4 = L4.info.settings;
    await tt.test('launch: every option reads back from the chain', async () => {
      assert.equal(s4.template, 'koinos-tools-launch-token/3');
      assert.equal(s4.initial_supply, 1_000_000n);
      assert.equal(s4.team_amount, 100_000n);
      assert.equal(s4.minted, 1_100_000n);
      assert.equal(s4.mint_cap, 1_200_000n);
      assert.equal(s4.max_wallet, 22_000n);
      assert.equal(s4.max_tx, 11_000n);
      assert.equal(s4.tax_burn_bps, 5000);
      assert.equal(s4.website, 'https://example.com');
      assert.ok(s4.trading_start_ms > s4.launched_ms && s4.limits_end_ms > s4.launched_ms);
      assert.equal(await supplyOf(T4), 1_100_000n);
      assert.equal(await balance(T4, T4), 100_000n, 'the token address holds the team share, in plain sight');
      assert.equal(await balance(W1, T4), 1_000_000n);
      const d = describeLaunchToken(L4.info, await head());
      assert.equal(d.level, 'warning', 'open minting and an unlocked code are warnings');
      assert.match(d.lines.join(' '), /NOT a fixed supply/);
      assert.match(d.lines.join(' '), /Team share: 100,000 OPT/);
    });

    await tt.test('trading start: before it, only the owner may add to a pool, nobody buys (not even the owner)', async () => {
      await sendOwnerAction({ provider, nodeUrl: url, signer: w1, token: T4, action: 'set_pool', params: { address: RP, enabled: true }, network: 'test' });
      await sendOwnerAction({ provider, nodeUrl: url, signer: w1, token: T4, action: 'set_tax_exempt', params: { address: W3, enabled: true }, network: 'test' });
      // The owner adds "liquidity" (sends to the pool) before trading opens: allowed.
      await sendOps(w1, [await op(T4, w1, 'transfer', { from: W1, to: RP, value: '500000' })]);
      await sendOps(w1, [await op(T4, w1, 'transfer', { from: W1, to: W3, value: '30000' })]);
      // W3 is tax-free but not the owner: still waits for trading to open.
      await assert.rejects(sendOps(w3, [await op(T4, w3, 'transfer', { from: W3, to: RP, value: '10' })]), /trading has not started yet/);
      await assert.rejects(sendOps(relayKey, [await viaRelay(T4, 'transfer', { from: RP, to: W2, value: '10' })]), /trading has not started yet/);
      // Not even the owner can buy from the pool before trading opens (no sniping your own launch).
      await assert.rejects(sendOps(relayKey, [await viaRelay(T4, 'transfer', { from: RP, to: W1, value: '10' })]), /trading has not started yet/);
      // It can only move sooner.
      const later = (await settingsOf(T4)).trading_start_ms + DAY;
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'set_trading_start', { time_ms: String(later) })]), /only open sooner/);
      await sendOwnerAction({ provider, nodeUrl: url, signer: w1, token: T4, action: 'set_trading_start', params: {}, network: 'test' });
      assert.equal((await settingsOf(T4)).trading_start_ms, 0);
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'set_trading_start', { time_ms: String(later) })]), /only open sooner/);
    });

    await tt.test('launch limits: per trade and per wallet, pools and tax-free addresses skip them, they only loosen', async () => {
      // A buy over 1% of the supply (11,000) is refused; at the limit it passes.
      await assert.rejects(sendOps(relayKey, [await viaRelay(T4, 'transfer', { from: RP, to: W2, value: '11001' })]), /over the launch limit of 11000/);
      await sendOps(relayKey, [await viaRelay(T4, 'transfer', { from: RP, to: W2, value: '11000' })]);
      await sendOps(relayKey, [await viaRelay(T4, 'transfer', { from: RP, to: W2, value: '11000' })]);
      // W2 holds 22,000 = 2%: one more token is over the wallet limit, by a buy or a plain send.
      await assert.rejects(sendOps(relayKey, [await viaRelay(T4, 'transfer', { from: RP, to: W2, value: '1' })]), /more than the launch limit of 22000/);
      await sendOps(w1, [await op(T4, w1, 'transfer', { from: W1, to: W2, value: '1' })]); // the owner is tax-free: skips the limits
      await sendOps(w2, [await op(T4, w2, 'transfer', { from: W2, to: W3, value: '1' })]); // to a tax-free address: skips them too
      // AB-135: a shared contract (escrow, lock, gift, airdrop: here a stand-in contract, not a pool) holds many
      // people's tokens. Filled past the wallet limit, it still takes everyone's deposits: the limit counts plain wallets.
      const sharedKey = await chain.newAccount({ koin: '100', token: '0' });
      const SC = sharedKey.getAddress();
      await chain.send([{ upload_contract: { contract_id: SC, bytecode: utils.encodeBase64url(readFileSync(RELAY)), abi: '' } }], [sharedKey]);
      await sendOps(w1, [await op(T4, w1, 'transfer', { from: W1, to: SC, value: '22000' })]);
      await sendOps(w2, [await op(T4, w2, 'transfer', { from: W2, to: SC, value: '1' })]);
      assert.equal(await balance(SC, T4), 22_001n, 'the shared contract is over the wallet limit and still takes deposits');
      // A sell over the trade limit is refused (W2 pays the 10% sell tax on top when it goes through).
      await assert.rejects(sendOps(w2, [await op(T4, w2, 'transfer', { from: W2, to: RP, value: '11001' })]), /over the launch limit/);
      // Tighter is refused; looser and removing work.
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'loosen_limits', { max_wallet: '21000', max_tx: '11000', limits_end_ms: String(s4.limits_end_ms) })]), /only go up or be removed/);
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'loosen_limits', { max_wallet: '22000', max_tx: '11000', limits_end_ms: String(s4.limits_end_ms + DAY) })]), /only end sooner/);
      await sendOps(w1, [await op(T4, w1, 'loosen_limits', { max_wallet: '50000', max_tx: '11000', limits_end_ms: String(s4.limits_end_ms) })]);
      await sendOps(relayKey, [await viaRelay(T4, 'transfer', { from: RP, to: W2, value: '11000' })]);
      // After the end date they are off by themselves.
      await chain.skipTime(3 * DAY);
      await sendOps(relayKey, [await viaRelay(T4, 'transfer', { from: RP, to: W2, value: '40000' })]);
      assert.match(describeLaunchToken(await readLaunchToken(url, T4), await head()).lines.join(' '), /Launch limits: Ended/);
    });

    await tt.test('team share: only claim_team moves it, only to the team wallet, never faster than the schedule', async () => {
      // Even the token address's own key (the code is not locked) can't move, approve or burn it.
      await assert.rejects(sendOps(key4, [await op(T4, key4, 'transfer', { from: T4, to: W2, value: '1' })]), /leaves only through claim_team/);
      await assert.rejects(sendOps(key4, [await op(T4, key4, 'approve', { owner: T4, spender: W2, value: '1' })]), /can't approve/);
      await assert.rejects(sendOps(key4, [await op(T4, key4, 'burn', { from: T4, value: '1' })]), /can't be burned/);
      // The limits test before this one moved the chain 3 days on.
      await sendOps(w2, [await op(T4, w2, 'claim_team', {})]); // anyone may ask
      const s = await settingsOf(T4);
      const now = await head();
      assert.ok(s.team_claimed > 0n && s.team_claimed <= teamVested(s, now), 'never more than has unlocked');
      assert.ok(s.team_claimed < 100_000n / 9n, 'about a tenth after 3 of 30 days, not more');
      assert.equal(await balance(TEAM, T4), s.team_claimed);
      assert.equal(await balance(T4, T4), 100_000n - s.team_claimed);
      assert.equal(await supplyOf(T4), 1_100_000n, 'claiming moves tokens, it makes none');
    });

    await tt.test('a cliff: nothing unlocks before it', async () => {
      const k = await chain.newAccount({ koin: '500', token: '0' });
      const T = k.getAddress();
      await launchToken({ provider, nodeUrl: url, signer: k, bytecode, network: 'test',
        form: { name: 'Cliff', symbol: 'CLF', decimals: '0', supply: '1000', owner: W1, buyTax: '0', sellTax: '0', lockCode: true, team: true, teamAmount: '1000', teamWallet: TEAM, teamDays: '60', teamCliffDays: '10' } });
      await chain.skipTime(DAY);
      await assert.rejects(sendOps(w2, [await op(T, w2, 'claim_team', {})]), /no team tokens have unlocked yet/);
    });

    await tt.test('tax burn share: half the sell tax is burned, half goes to the tax wallet; the share only goes up', async () => {
      const before = { supply: await supplyOf(T4), tax: await balance(TAXW, T4), seller: await balance(W2, T4), pool: await balance(RP, T4) };
      await sendOps(w2, [await op(T4, w2, 'transfer', { from: W2, to: RP, value: '1000' })]);
      assert.equal(await balance(RP, T4), before.pool + 1000n);
      assert.equal(await balance(W2, T4), before.seller - 1100n);
      assert.equal(await balance(TAXW, T4), before.tax + 50n);
      assert.equal(await supplyOf(T4), before.supply - 50n);
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'set_tax_burn', { tax_burn_bps: 4999 })]), /only go up/);
      await sendOwnerAction({ provider, nodeUrl: url, signer: w1, token: T4, action: 'set_tax_burn', params: { percent: '100' }, network: 'test' });
      const t2 = await balance(TAXW, T4);
      await sendOps(w2, [await op(T4, w2, 'transfer', { from: W2, to: RP, value: '1000' })]);
      assert.equal(await balance(TAXW, T4), t2, 'all burned now');
    });

    await tt.test('minting: only the owner, only up to the cap, only before the end; the cap only goes down', async () => {
      await assert.rejects(sendOps(w2, [await op(T4, w2, 'mint', { to: W2, value: '1' })]), /authoriz|owner/i);
      const s = await settingsOf(T4);
      const room = s.mint_cap - s.minted;
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'mint', { to: W2, value: String(room + 1n) })]), /pass the mint cap/);
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'mint', { to: T4, value: '1' })]), /own address/);
      const supply = await supplyOf(T4);
      await sendOwnerAction({ provider, nodeUrl: url, signer: w1, token: T4, action: 'mint', params: { address: W3, amount: '50000' }, network: 'test' });
      assert.equal(await supplyOf(T4), supply + 50_000n);
      assert.equal((await settingsOf(T4)).minted, s.minted + 50_000n);
      // Burning never makes room under the cap: minted counts every token ever made.
      await sendOps(w3, [await op(T4, w3, 'burn', { from: W3, value: '10000' })]);
      assert.equal((await settingsOf(T4)).minted, s.minted + 50_000n);
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'limit_minting', { mint_cap: String(s.mint_cap + 1n), mint_end_ms: String(s.mint_end_ms) })]), /only go down/);
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'limit_minting', { mint_cap: String(s.mint_cap), mint_end_ms: String(s.mint_end_ms + 1) })]), /only end sooner/);
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'limit_minting', { mint_cap: String(s.minted + 49_999n), mint_end_ms: String(s.mint_end_ms) })]), /not below what was already made/);
      await sendOps(w1, [await op(T4, w1, 'limit_minting', { mint_cap: String(s.minted + 60_000n), mint_end_ms: String(s.mint_end_ms) })]);
      // After the end date (20 days), minting is over for good.
      await chain.skipTime(17 * DAY);
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'mint', { to: W3, value: '1' })]), /minting has ended for good/);
      assert.match(describeLaunchToken(await readLaunchToken(url, T4), await head()).lines.join(' '), /Minting has ended for good/);
    });

    await tt.test('about: owner-only, links checked by the contract, every change counted', async () => {
      await assert.rejects(sendOps(w2, [await op(T4, w2, 'set_metadata', { logo_url: '', website: 'https://evil.test', description: '' })]), /authoriz|owner/i);
      await assert.rejects(sendOps(w1, [await op(T4, w1, 'set_metadata', { logo_url: '', website: 'https://a.test/ x', description: '' })]), /https:\/\//);
      await sendOwnerAction({ provider, nodeUrl: url, signer: w1, token: T4, action: 'set_metadata', params: { website: 'https://new.example.com', description: 'New words.' }, network: 'test' });
      const s = await settingsOf(T4);
      assert.equal(s.website, 'https://new.example.com');
      assert.equal(s.logo_url, '');
      assert.equal(s.metadata_changes, 1);
    });

    await tt.test('the team share keeps unlocking after everything else, to the team wallet only', async () => {
      await chain.skipTime(10 * DAY);
      await sendOps(w3, [await op(T4, w3, 'claim_team', {})]);
      const s = await settingsOf(T4);
      assert.equal(s.team_claimed, 100_000n, 'all of it after the end date');
      assert.equal(await balance(TEAM, T4), 100_000n);
      assert.equal(await balance(T4, T4), 0n);
      await assert.rejects(sendOps(w3, [await op(T4, w3, 'claim_team', {})]), /all claimed/);
    });
  });

  await t.test('giving up ownership freezes the settings forever', async () => {
    const r = await sendOwnerAction({ provider, nodeUrl: url, signer: owner, token: TOKEN, action: 'transfer_ownership', params: { address: '' }, network: 'test' });
    assert.equal(r.info.settings.owner, '');
    assert.deepEqual(r.info.exempt, [], 'the old owner is no longer tax-free');
    assert.equal(r.info.settings.exempt_count, 0);
    await assert.rejects(send(owner, [[tokenFns(owner).set_taxes, { buy_tax_bps: 0, sell_tax_bps: 0 }]]), /no owner any more/);
    assert.match(describeLaunchToken(r.info).lines.join(' '), /Nobody owns it/);
  });

  await t.test('the web page: launch with a wallet, read the token, owner actions', async (tt) => {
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
    const pageKey = await chain.newAccount({ koin: '0', token: '0' }); // the owner's wallet pays
    const PAGE_TOKEN = pageKey.getAddress();
    const keys = { [PAGE_TOKEN]: pageKey, [OWNER]: owner };
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // A stand-in for the Kondor extension: the page talks to window.kondor; this one signs in Node.js
    // with the test keys (memory only) and hands back plain JSON, like the real extension.
    await page.exposeFunction('__testSign', async (address, txJson) => {
      const signer = keys[address];
      if (!signer) throw new Error(`no test key for ${address}`);
      signer.provider = provider;
      return JSON.parse(JSON.stringify(await signer.signTransaction(JSON.parse(txJson))));
    });
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = {
        getAccounts: async () => [{ name: 'Token account', address: '${PAGE_TOKEN}' }, { name: 'Main', address: '${OWNER}' }],
        getSigner: (address) => ({
          getAddress: () => address,
          signTransaction: async (tx) => window.__testSign(address, JSON.stringify(tx)),
        }),
      };`,
    }));
    // On mainnet the page offers what the newest build is cleared for; a test chain offers every option.
    await page.goto(`${base}/token-launch/?steps=all`);
    for (const id of ['opt-team', 'opt-mint', 'lock-code']) assert.equal(await page.isDisabled(`#${id}`), !ALL_OPTIONS_ON_MAINNET, id);
    assert.equal(await page.isChecked('#lock-code'), true);
    await page.click('#extras > summary');
    assert.equal(await page.isVisible('#paused-note'), !ALL_OPTIONS_ON_MAINNET);
    await page.goto(`${base}/token-launch/?steps=all&network=local&rpc=${encodeURIComponent(url)}`);
    for (const id of ['opt-team', 'opt-mint', 'lock-code']) assert.equal(await page.isDisabled(`#${id}`), false, id);
    assert.equal(await page.locator('.tool-side h2').first().textContent(), 'What it is');
    await page.fill('#name', 'Page Token');
    await page.fill('#symbol', 'PAGE');
    await page.fill('#supply', '5000');
    await page.click('#extras > summary');
    await page.fill('#buy-tax', '2');
    await page.fill('#sell-tax', '4');
    await page.click('#burn-tax');
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelectorAll('#token-account option').length >= 2);
    await page.selectOption('#token-account', PAGE_TOKEN);
    await page.selectOption('#owner', OWNER);
    assert.equal(await page.inputValue('#setup-payer'), OWNER, 'the main wallet pays by default');
    await page.waitForFunction(() => /: enough\. Your KOIN stays yours/.test(document.querySelector('#mana-need')?.textContent ?? ''));
    await page.click('#review');
    assert.match(await page.textContent('#summary'), /Buy tax 2%, sell tax 4%.*burned/);
    await page.click('#launch');
    await page.waitForFunction(() => /is live/.test(document.querySelector('#launch-status')?.textContent ?? ''), null, { timeout: 120_000 });
    const info3 = await readLaunchToken(url, PAGE_TOKEN);
    assert.equal(info3.settings.symbol, 'PAGE');
    assert.equal(info3.settings.tax_to, '');
    assert.equal(info3.settings.code_locked, true);

    // Read it back on the page, then an owner action.
    assert.equal(await page.inputValue('#manage-token'), PAGE_TOKEN);
    await page.click('#read-token');
    await page.waitForFunction(() => /Buy tax 2%/.test(document.querySelector('#token-report')?.textContent ?? ''));
    await page.selectOption('#action', 'set_taxes');
    await page.fill('#action-buy', '1');
    await page.fill('#action-sell', '1');
    await page.click('#do-action');
    assert.match(await page.textContent('#action-review'), /Set the buy tax to 1% and the sell tax to 1%/);
    assert.equal(await page.textContent('#do-action'), 'Send');
    await page.click('#do-action');
    await page.waitForFunction(() => /Done/.test(document.querySelector('#action-status')?.textContent ?? ''), null, { timeout: 120_000 });
    assert.equal((await readLaunchToken(url, PAGE_TOKEN)).settings.sell_tax_bps, 100);
    // A raise is refused before Kondor opens.
    await page.fill('#action-buy', '5');
    await page.click('#do-action');
    await page.waitForFunction(() => /only go down/.test(document.querySelector('#action-status')?.textContent ?? ''));
    assert.deepEqual(errors, []);
  });
});
