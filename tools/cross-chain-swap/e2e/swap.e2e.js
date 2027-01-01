// Cross-chain swaps end to end, on two real local test chains: a Koinos chain in Docker and a local EVM chain
// (Hardhat's node). Whole swaps both ways through the same code the page uses, every refusal the contracts
// promise, refunds after the deadline, attacks, and the page in a real browser.
// Never touches mainnet or a public test network. Not part of "npm test". Run it with:
//   npm run test:cross-chain-swap   (needs Docker; builds both contracts first)
// Keys: Koinos accounts are made at random when the test runs (memory only); EVM accounts are Hardhat's public
// development accounts, unlocked inside the local node, so no EVM key is ever handled.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Provider, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import { REENTER_WALLET_ABI } from '../../escrow/e2e/contracts/reenter-wallet/abi.js';
import { FEE_TOKEN_ABI } from '../../escrow/e2e/contracts/fee-token/abi.js';
import { RELAY_ABI } from '../../escrow/e2e/contracts/relay/abi.js';
import { IGNORE_FAIL_ABI } from '../../escrow/e2e/contracts/ignore-fail/abi.js';
import { LATER_TAX_TOKEN_ABI } from '../../escrow/e2e/contracts/later-tax-token/abi.js';
import { HTLC_ABI } from '../src/abi.js';
import { EVM, KOINOS } from '../src/chains.js';
import {
  NATIVE, RUNTIME_CODE, buildEvmApprove, buildEvmClaim, buildEvmLock, buildEvmPayOut, buildEvmRefund, buildEvmRefundTo, canReceive, evmNow, findEvmLock, lockIdFromReceipt, readEvmBalance, readEvmHtlc,
  readEvmLock, readEvmToken, readHashlockUsed, sendEvmTx,
} from '../src/evm.js';
import {
  TEMPLATE_SHA256, buildKoinosDeployOperations, deployKoinosHtlc, findKoinosLock, readKoinosHtlc, readKoinosLock, sendKoinosAction,
} from '../src/koinos.js';
import {
  checkMakerLock, checkOffer, checkTakerLock, decodeBackup, decodeOffer, encodeBackup, encodeOffer, hashOf, newSecret, secretFromTakerLock, takerDeadline,
} from '../src/swap.js';
import * as koinosLib from '../src/koinos.js';
import { claimSwap, payOutSwap } from '../src/claim.js';
import { buildAttackContract, buildEvmTestContracts, buildFastHtlc } from './build-test-contracts.js';
import { reverted, startEvmChain } from './evm-chain.js';

const PROJECT = 'koinos-tools-cross-chain-swap-test';
const RPC_PORT = 8530;
const EVM_PORT = 8545; // the page's built-in "EVM local test chain"
const EVM2_PORT = 8546; // the page's built-in "EVM local test chain 2"
const WASM = new URL('../contract/build/htlc.wasm', import.meta.url);
const EVM_BUILD = new URL('../evm/build/HtlcSwap.json', import.meta.url);
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const E8 = 10n ** 8n;
const E18 = 10n ** 18n;
const HOUR = 3600_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('cross-chain swaps on a local Koinos chain and a local EVM chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM) && existsSync(EVM_BUILD), 'build both contracts first: npm run build:htlc-contract && npm run build:htlc-evm');
  const bytecode = readFileSync(WASM);
  const evmBuild = JSON.parse(readFileSync(EVM_BUILD, 'utf8'));

  await t.test('both builds are reproducible and are the ones the page accepts', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    assert.equal(createHash('sha256').update(bytecode).digest('hex'), want);
    assert.equal(want, TEMPLATE_SHA256);
    const runtime = createHash('sha256').update(Buffer.from(evmBuild.runtime.slice(2), 'hex')).digest('hex');
    assert.equal(runtime, readFileSync(new URL('../evm/runtime.sha256', import.meta.url), 'utf8').trim());
    assert.equal(RUNTIME_CODE[runtime], 'koinos-tools-htlc/4');
  });

  // ---------- the two chains ----------
  const runDir = mkdtempSync(join(tmpdir(), 'cross-chain-swap-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  const evm = await startEvmChain({ port: EVM_PORT, log: (m) => t.diagnostic(`evm: ${m}`) });
  // a second EVM chain (another chain id), for swaps with no Koinos side
  const evm2 = await startEvmChain({ port: EVM2_PORT, chainId: 31338, log: (m) => t.diagnostic(`evm2: ${m}`) });
  t.after(async () => {
    evm.stop();
    evm2.stop();
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const KOIN = info.koin.address;
  const TKN = info.testToken.address;
  const evmChain = { ...EVM['evm-31337'], rpc: evm.url };
  assert.equal(Number(BigInt(await evm.raw('eth_chainId'))), 31337);
  const evmChain2 = { ...EVM['evm-31338'], rpc: evm2.url };
  assert.equal(Number(BigInt(await evm2.raw('eth_chainId'))), 31338);

  const deployer = await chain.newAccount({ koin: '500', token: '0' });
  const alice = await chain.newAccount({ koin: '1000', token: '1000' });
  const bob = await chain.newAccount({ koin: '1000', token: '1000' });
  const carol = await chain.newAccount({ koin: '1000', token: '1000' });
  for (const s of [deployer, alice, bob, carol]) s.provider = provider;
  const [A, B, C] = [alice, bob, carol].map((s) => s.getAddress());
  const [EVM_DEPLOYER, EA, EB, EC] = evm.accounts.map((a) => a.toLowerCase());

  const balance = async (token, who) => BigInt((await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: who })).result?.value ?? '0');
  const htlc = (address) => new Contract({ id: address, abi: HTLC_ABI, provider });
  const op = async (address, fn, args) => (await htlc(address).functions[fn](args, { onlyOperation: true })).operation;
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
  const kNow = async () => Number((await provider.getHeadInfo()).head_block_time);
  // AB-110: make blocks until the block made at `createdAt` is final (irreversible: 60 blocks later on this chain)
  const finalKoinos = async (createdAt) => {
    for (let i = 0; i < 70 && !((await koinosLib.koinosFinalNow(provider)) > createdAt); i += 1) await chain.advanceBlocks(1);
    assert.ok((await koinosLib.koinosFinalNow(provider)) > createdAt, 'the lock\'s block is final');
  };
  // An EIP-1193 wallet for one development account, as a page would get from MetaMask.
  const walletFor = (account) => ({
    request: async ({ method, params }) => {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [account];
      if (method === 'wallet_switchEthereumChain') return null;
      return evm.raw(method, params);
    },
  });
  const sendEvm = (account, tx) => sendEvmTx({ wallet: walletFor(account), url: evm.url, chain: evmChain, from: account, tx });
  const walletFor2 = (account) => ({
    request: async ({ method, params }) => {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [account];
      if (method === 'wallet_switchEthereumChain') return null;
      return evm2.raw(method, params);
    },
  });
  const sendEvm2 = (account, tx) => sendEvmTx({ wallet: walletFor2(account), url: evm2.url, chain: evmChain2, from: account, tx });

  // ---------- deploy ----------
  let H; // the Koinos lock contract
  let E; // the EVM swap contract
  const T = buildEvmTestContracts();
  let USDC;
  let USDT;
  let E2; // the EVM swap contract on the second EVM chain
  let USDC2;
  await t.test('deploy: Koinos from a new account (the safe way), EVM from a development account', async () => {
    const r = await deployKoinosHtlc({ provider, nodeUrl, signer: deployer, bytecode });
    H = r.htlc;
    assert.equal((await readKoinosHtlc({ nodeUrl, provider, address: H })).ok, true);
    E = await evm.deploy(EVM_DEPLOYER, evmBuild.bytecode);
    const check = await readEvmHtlc(evm.url, E);
    assert.equal(check.ok, true, check.reason);
    // test tokens: constructor args are ABI-encoded after the code
    const enc = (s, d) => {
      const hex = Buffer.from(s).toString('hex');
      return `${'40'.padStart(64, '0')}${d.toString(16).padStart(64, '0')}${s.length.toString(16).padStart(64, '0')}${hex.padEnd(64, '0')}`;
    };
    USDC = await evm.deploy(EVM_DEPLOYER, `${T.TestToken}${enc('USDC', 6)}`);
    USDT = await evm.deploy(EVM_DEPLOYER, T.NoReturnToken);
    const mint = (tok, to, v) => evm.send(EVM_DEPLOYER, { to: tok, data: `0x40c10f19${to.slice(2).padStart(64, '0')}${v.toString(16).padStart(64, '0')}` });
    for (const who of [EA, EB, EC]) {
      await mint(USDC, who, 1_000_000n * 10n ** 6n);
      await mint(USDT, who, 1_000_000n * 10n ** 6n);
    }
    assert.deepEqual(await readEvmToken(evm.url, evmChain, USDC), { address: (await readEvmToken(evm.url, evmChain, USDC)).address, symbol: 'USDC', decimals: 6, native: false });
    // the second EVM chain: the same contract and a USDC there
    E2 = await evm2.deploy(EVM_DEPLOYER, evmBuild.bytecode);
    assert.equal((await readEvmHtlc(evm2.url, E2)).ok, true);
    USDC2 = await evm2.deploy(EVM_DEPLOYER, `${T.TestToken}${enc('USDC', 6)}`);
    for (const who of [EA, EB, EC]) await evm2.send(EVM_DEPLOYER, { to: USDC2, data: `0x40c10f19${who.slice(2).padStart(64, '0')}${(1_000_000n * 10n ** 6n).toString(16).padStart(64, '0')}` });
    // a contract with other code is refused
    assert.match((await readEvmHtlc(evm.url, USDC)).reason, /not a swap contract/);
    assert.match((await readEvmHtlc(evm.url, EA)).reason, /No contract/);
  });

  await t.test('a whole swap: Alice gives 25 TKN on Koinos, Bob gives 0.5 ETH on the EVM chain', async () => {
    // 1. Alice (maker) makes the secret and locks on Koinos for Bob's Koinos address
    const secret = newSecret();
    const hashlock = await hashOf(secret);
    const makerDeadline = (await kNow()) + 48 * HOUR;
    const lockA = await sendKoinosAction({ provider, nodeUrl, signer: alice, htlc: H, action: 'lock', args: { sender: A, receiver: B, token: TKN, amount: 25n * E8, hashlock, deadline: makerDeadline } });
    t.diagnostic(`Koinos lock (approve + lock) used ${lockA.rcUsed} rc`);
    assert.equal(lockA.lock.state, 1);
    assert.equal(await balance(TKN, H), 25n * E8);
    const offer = checkOffer({
      v: 1, give: { chain: 'koinos-local', contract: H, token: TKN, amount: String(25n * E8) }, want: { chain: 'evm-31337', contract: E, token: NATIVE, amount: String(E18 / 2n) },
      makerReceive: EA, takerReceive: B, hashlock, makerLock: String(lockA.lock.id), makerDeadline,
    });
    const link = encodeOffer(offer);
    assert.deepEqual(decodeOffer(link), offer);

    // 2. Bob (taker) checks Alice's lock against the offer, then locks 0.5 ETH for Alice's EVM address
    const got = decodeOffer(link);
    const seen = await readKoinosLock({ provider, address: H, id: got.makerLock });
    assert.deepEqual(checkMakerLock(got, seen, await kNow()), []);
    const deadlineB = takerDeadline(seen.deadline, await evmNow(evm.url));
    const ethA = await readEvmBalance(evm.url, NATIVE, EA);
    const r = await sendEvm(EB, buildEvmLock(E, { receiver: EA, token: NATIVE, amount: E18 / 2n, hashlock, deadlineMs: deadlineB }));
    const idB = lockIdFromReceipt(r.receipt, E);
    const lockB = await readEvmLock(evm.url, E, idB);
    assert.equal(lockB.amount, E18 / 2n);
    assert.equal(lockB.deadline, Math.floor(deadlineB / 1000) * 1000);

    // 3. Alice checks Bob's lock and claims it with the secret (anyone may send the claim; Alice is paid)
    assert.deepEqual(checkTakerLock(got, lockB, await evmNow(evm.url)), []);
    assert.equal(await secretFromTakerLock(got, lockB), null, 'not public yet');
    await sendEvm(EC, buildEvmClaim(E, idB, secret));
    assert.equal(await readEvmBalance(evm.url, NATIVE, EA), ethA + E18 / 2n);

    // 4. Bob reads the now-public secret from the EVM chain and claims Alice's Koinos lock
    const claimed = await readEvmLock(evm.url, E, idB);
    const revealed = await secretFromTakerLock(got, claimed);
    assert.equal(revealed, secret);
    const tknB = await balance(TKN, B);
    const done = await sendKoinosAction({ provider, nodeUrl, signer: bob, htlc: H, action: 'claim', id: got.makerLock, secret: revealed });
    assert.equal(done.lock.state, 2);
    assert.equal(done.lock.secret, secret);
    assert.equal(await balance(TKN, B), tknB + 25n * E8);
    assert.equal(await balance(TKN, H), 0n);
    assert.deepEqual(checkMakerLock(got, done.lock, await kNow()), ['The maker\'s lock was already claimed.']);
  });

  await t.test('the other way: Bob gives 100 USDT (a token that returns nothing) on EVM, Alice gives 3 tKOIN', async () => {
    const secret = newSecret();
    const hashlock = await hashOf(secret);
    const evmT = await evmNow(evm.url);
    await sendEvm(EB, buildEvmApprove(USDT, E, 100n * 10n ** 6n));
    const r = await sendEvm(EB, buildEvmLock(E, { receiver: EA, token: USDT, amount: 100n * 10n ** 6n, hashlock, deadlineMs: evmT + 48 * HOUR }));
    const idA = lockIdFromReceipt(r.receipt, E);
    assert.equal(await readEvmBalance(evm.url, USDT, E), 100n * 10n ** 6n);
    const offer = checkOffer({
      v: 1, give: { chain: 'evm-31337', contract: E, token: USDT, amount: String(100n * 10n ** 6n) }, want: { chain: 'koinos-local', contract: H, token: KOIN, amount: String(3n * E8) },
      makerReceive: B, takerReceive: EA, hashlock, makerLock: String(idA), makerDeadline: (await readEvmLock(evm.url, E, idA)).deadline,
    });
    assert.deepEqual(checkMakerLock(offer, await readEvmLock(evm.url, E, idA), evmT), []);
    const lockB = await sendKoinosAction({ provider, nodeUrl, signer: alice, htlc: H, action: 'lock', args: { sender: A, receiver: B, token: KOIN, amount: 3n * E8, hashlock, deadline: takerDeadline(offer.makerDeadline, await kNow()) } });
    assert.deepEqual(checkTakerLock(offer, lockB.lock, await kNow()), []);
    const koinB = await balance(KOIN, B);
    await sendKoinosAction({ provider, nodeUrl, signer: bob, htlc: H, action: 'claim', id: lockB.lock.id, secret });
    assert.ok((await balance(KOIN, B)) > koinB + 3n * E8 - E8 / 10n, 'Bob got the tKOIN (less the Mana his claim used)');
    const revealed = await secretFromTakerLock(offer, await readKoinosLock({ provider, address: H, id: lockB.lock.id }));
    assert.equal(revealed, secret);
    const usdtA = await readEvmBalance(evm.url, USDT, EA);
    await sendEvm(EA, buildEvmClaim(E, idA, revealed));
    assert.equal(await readEvmBalance(evm.url, USDT, EA), usdtA + 100n * 10n ** 6n);
    assert.equal(await readEvmBalance(evm.url, USDT, E), 0n);
  });

  await t.test('no Koinos side: Alice gives 0.3 ETH on one EVM chain, Bob gives 50 USDC on another', async () => {
    const secret = newSecret();
    const hashlock = await hashOf(secret);
    const r = await sendEvm(EA, buildEvmLock(E, { receiver: EB, token: NATIVE, amount: 3n * E18 / 10n, hashlock, deadlineMs: (await evmNow(evm.url)) + 48 * HOUR }));
    const idA = lockIdFromReceipt(r.receipt, E);
    const offer = checkOffer({
      v: 1, give: { chain: 'evm-31337', contract: E, token: NATIVE, amount: String(3n * E18 / 10n) }, want: { chain: 'evm-31338', contract: E2, token: USDC2, amount: String(50n * 10n ** 6n) },
      makerReceive: EA, takerReceive: EB, hashlock, makerLock: String(idA), makerDeadline: (await readEvmLock(evm.url, E, idA)).deadline,
    });
    assert.deepEqual(checkMakerLock(offer, await readEvmLock(evm.url, E, idA), await evmNow(evm.url)), []);
    // Bob locks on the second chain, for Alice, ending well before Alice's lock
    await sendEvm2(EB, buildEvmApprove(USDC2, E2, 50n * 10n ** 6n));
    const idB = lockIdFromReceipt((await sendEvm2(EB, buildEvmLock(E2, { receiver: EA, token: USDC2, amount: 50n * 10n ** 6n, hashlock, deadlineMs: takerDeadline(offer.makerDeadline, await evmNow(evm2.url)) }))).receipt, E2);
    const lockB = await readEvmLock(evm2.url, E2, idB);
    assert.deepEqual(checkTakerLock(offer, lockB, await evmNow(evm2.url)), []);
    // Alice claims on the second chain with the claim step (the same one a page uses)
    const usdcA = await readEvmBalance(evm2.url, USDC2, EA);
    // AB-148: a second node on another chain, or on the same site, stops the claim before the wallet sees the secret
    // AB-110: Bob's lock is in the newest block, which is not final yet: the claim waits, before the wallet sees the secret
    await assert.rejects(claimSwap({ chain: evmChain2, contract: E2, id: idB, secret, offer, url: evm2.url, secondUrl: evm2.url.replace('127.0.0.1', 'localhost'), wallet: walletFor2(EA), from: EA }), /not in a final block yet.*Nothing was sent/);
    await evm2.later(1);
    await assert.rejects(claimSwap({ chain: evmChain2, contract: E2, id: idB, secret, offer, url: evm2.url, secondUrl: evm.url, wallet: walletFor2(EA), from: EA }), /This node is chain 31337/);
    await assert.rejects(claimSwap({ chain: evmChain2, contract: E2, id: idB, secret, offer, url: evm2.url, secondUrl: evm2.url, wallet: walletFor2(EA), from: EA }), /another site/);
    assert.equal((await readEvmLock(evm2.url, E2, idB)).state, 1, 'nothing was claimed');
    // the same node reached by another name stands in for a second node that agrees
    const done = await claimSwap({ chain: evmChain2, contract: E2, id: idB, secret, offer, url: evm2.url, secondUrl: evm2.url.replace('127.0.0.1', 'localhost'), wallet: walletFor2(EA), from: EA });
    assert.equal(done.payout, 'paid');
    assert.equal(await readEvmBalance(evm2.url, USDC2, EA), usdcA + 50n * 10n ** 6n);
    // Bob reads the secret there and claims Alice's ETH on the first chain
    const revealed = await secretFromTakerLock(offer, await readEvmLock(evm2.url, E2, idB));
    assert.equal(revealed, secret);
    const ethB = await readEvmBalance(evm.url, NATIVE, EB);
    await claimSwap({ chain: evmChain, contract: E, id: idA, secret: revealed, secretPublic: true, url: evm.url, wallet: walletFor(EC), from: EC });
    assert.equal(await readEvmBalance(evm.url, NATIVE, EB), ethB + 3n * E18 / 10n, 'anyone may send the claim; Bob is paid');
    // a claim on the wrong chain for the offer is refused
    await assert.rejects(claimSwap({ chain: evmChain, contract: E, id: idB, secret, offer, url: evm.url, wallet: walletFor(EA), from: EA }), /not the chain and swap contract of your offer/);
  });

  await t.test('Koinos refusals: wrong secret, bad deadlines, wrong signer, refund too early, twice', async () => {
    const secret = newSecret();
    const hashlock = await hashOf(secret);
    const now = await kNow();
    const base = { sender: A, receiver: B, token: KOIN, amount: String(E8), hashlock: `0x${hashlock}`, deadline: String(now + 2 * HOUR) };
    assert.match(await raw(alice, [await op(H, 'lock', { ...base, deadline: String(now + 10 * 60_000) })]), /at least 1 hour/);
    assert.match(await raw(alice, [await op(H, 'lock', { ...base, deadline: String(now + 31 * 24 * HOUR) })]), /at most 30 days/);
    assert.match(await raw(alice, [await op(H, 'lock', { ...base, hashlock: '0x1234' })]), /32 bytes/);
    assert.match(await raw(alice, [await op(H, 'lock', { ...base, amount: '0' })]), /more than 0/);
    assert.match(await raw(alice, [await op(H, 'lock', { ...base, receiver: A })]), /someone else/);
    assert.match(await raw(alice, [await op(H, 'lock', { ...base, receiver: H })]), /itself/);
    assert.match(await raw(bob, [await op(H, 'lock', base)]), /not signed by the sender/);
    assert.equal(await raw(alice, [await op(H, 'lock', base)]), 'ok');
    const id = (await htlc(H).functions.get_info({})).result.lock_count;
    // AB-149: the same sender can't lock with the same hashlock again (one secret, one lock), whatever the other terms
    assert.match(await raw(alice, [await op(H, 'lock', base)]), /locked with this hashlock before/);
    assert.match(await raw(alice, [await op(H, 'lock', { ...base, amount: String(2n * E8), deadline: String(now + 3 * HOUR) })]), /locked with this hashlock before/);
    assert.equal((await htlc(H).functions.get_info({})).result.lock_count, id, 'no second lock was made');
    // AB-149 page half: the page finds Alice's lock for this hashlock
    assert.equal(String((await findKoinosLock({ provider, address: H, sender: A, hashlock })).id), String(id));
    assert.equal(await findKoinosLock({ provider, address: H, sender: B, hashlock }), null);
    assert.match(await raw(bob, [await op(H, 'claim', { id, secret: `0x${newSecret()}` })]), /wrong secret/);
    assert.match(await raw(bob, [await op(H, 'claim', { id, secret: '0x1234' })]), /32 bytes/);
    assert.match(await raw(bob, [await op(H, 'refund', { id })]), /not yet/);
    assert.match(await raw(bob, [await op(H, 'claim', { id: '999', secret: `0x${secret}` })]), /no lock/);
    assert.equal(await raw(carol, [await op(H, 'claim', { id, secret: `0x${secret}` })]), 'ok', 'anyone may claim for the receiver');
    assert.match(await raw(bob, [await op(H, 'claim', { id, secret: `0x${secret}` })]), /already closed/);
    assert.match(await raw(bob, [await op(H, 'refund', { id })]), /already closed/);
    // the library refuses before the wallet opens: a lock that was already claimed
    await assert.rejects(sendKoinosAction({ provider, nodeUrl, signer: bob, htlc: H, action: 'refund', id, check: (l) => { if (l.state !== 1) throw new Error('closed. Nothing was sent.'); } }), /closed/);
  });

  await t.test('Koinos: the deploy key can\'t move what the contract holds or change its code', async () => {
    // put something in it first
    const now = await kNow();
    assert.equal(await raw(alice, [await op(H, 'lock', { sender: A, receiver: B, token: KOIN, amount: String(E8), hashlock: `0x${await hashOf(newSecret())}`, deadline: String(now + 2 * HOUR) })]), 'ok');
    const steal = (await new Contract({ id: KOIN, abi: utils.tokenAbi }).functions.transfer({ from: H, to: deployer.getAddress(), value: '1' }, { onlyOperation: true })).operation;
    assert.notEqual(await raw(deployer, [steal]), 'ok');
    const upload = buildKoinosDeployOperations(H, bytecode);
    assert.notEqual(await raw(deployer, upload), 'ok');
  });

  await t.test('Koinos refund after the deadline (TEST ONLY build with a 1-second minimum): anyone, back to the sender', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const F = key.getAddress();
    const upload = { upload_contract: { contract_id: F, bytecode: utils.encodeBase64url(buildFastHtlc()), abi: JSON.stringify(HTLC_ABI), authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } };
    assert.equal(await raw(key, [upload]), 'ok');
    assert.equal((await readKoinosHtlc({ nodeUrl, provider, address: F })).ok, false, 'the page code never accepts the test build');
    const now = await kNow();
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: A, spender: F, value: String(5n * E8) }, { onlyOperation: true })).operation;
    assert.equal(await raw(alice, [ap, await op(F, 'lock', { sender: A, receiver: B, token: TKN, amount: String(5n * E8), hashlock: `0x${await hashOf(newSecret())}`, deadline: String(now + 4000) })]), 'ok');
    const tknA = await balance(TKN, A);
    for (let i = 0; i < 30 && (await kNow()) < now + 4000; i += 1) await chain.advanceBlocks(1).then(() => sleep(500));
    assert.equal(await raw(carol, [await op(F, 'refund', { id: '1' })]), 'ok');
    assert.equal(await balance(TKN, A), tknA + 5n * E8);
    assert.equal(await balance(TKN, F), 0n);
    assert.match(await raw(bob, [await op(F, 'claim', { id: '1', secret: `0x${newSecret()}` })]), /already closed/);
  });

  // AB-115: a claim records what the receiver really got and never fails for a short payment (a refused claim would
  // still show the secret); after the deadline the sender alone can send the refund to another wallet of theirs.
  await t.test('Koinos (AB-115): a short payout is recorded, never refused; the sender can refund to another wallet', async () => {
    const tkey = await chain.newAccount({ koin: '500', token: '0' });
    tkey.provider = provider;
    const LTAX = tkey.getAddress();
    assert.equal(await raw(tkey, [{ upload_contract: { contract_id: LTAX, bytecode: utils.encodeBase64url(buildAttackContract('later-tax-token')), abi: JSON.stringify(LATER_TAX_TOKEN_ABI) } }]), 'ok');
    const ltax = new Contract({ id: LTAX, abi: LATER_TAX_TOKEN_ABI, provider });
    const lop = async (fn, args) => (await ltax.functions[fn](args, { onlyOperation: true })).operation;
    assert.equal(await raw(alice, [await lop('mint', { to: A, value: String(100n * E8) })]), 'ok');
    const s = newSecret();
    const before = await kNow();
    const lockOps = [await op(H, 'lock', { sender: A, receiver: B, token: LTAX, amount: String(10n * E8), hashlock: `0x${await hashOf(s)}`, deadline: String(before + 2 * HOUR) })];
    assert.equal(await raw(alice, lockOps), 'ok', 'the full amount arrives while the tax is off');
    const id = String((await htlc(H).functions.get_info({})).result.lock_count);
    assert.equal(await raw(alice, [await lop('set_tax', { value: true })]), 'ok');
    const bBefore = await balance(LTAX, B);
    assert.equal(await raw(carol, [await op(H, 'claim', { id, secret: `0x${s}` })]), 'ok', 'a short payout never fails the claim');
    const got = (await htlc(H).functions.get_lock({ id })).result;
    assert.equal(got.state, 2);
    assert.equal(BigInt(got.received), 10n * E8 - (10n * E8) / 100n, 'the lock records what the receiver really got');
    assert.equal(await balance(LTAX, B), bBefore + BigInt(got.received));
    assert.equal(BigInt((await koinosLib.readKoinosLock({ provider, address: H, id })).received), BigInt(got.received), 'the library reads it too');
    assert.equal(await raw(alice, [await lop('set_tax', { value: false })]), 'ok');

    // refund_to, on the TEST ONLY fast build (1-second minimum) so the deadline can pass
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const F = key.getAddress();
    assert.equal(await raw(key, [{ upload_contract: { contract_id: F, bytecode: utils.encodeBase64url(buildFastHtlc()), abi: JSON.stringify(HTLC_ABI), authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } }]), 'ok');
    const now = await kNow();
    assert.equal(await raw(alice, [await op(F, 'lock', { sender: A, receiver: B, token: LTAX, amount: String(5n * E8), hashlock: `0x${await hashOf(newSecret())}`, deadline: String(now + 4000) })]), 'ok');
    assert.match(await raw(alice, [await op(F, 'refund_to', { id: '1', to: C })]), /not yet/);
    for (let i = 0; i < 30 && (await kNow()) < now + 4000; i += 1) await chain.advanceBlocks(1).then(() => sleep(500));
    assert.match(await raw(bob, [await op(F, 'refund_to', { id: '1', to: B })]), /not signed by the sender/, 'only the sender');
    assert.match(await raw(alice, [await op(F, 'refund_to', { id: '1', to: F })]), /send it to a Koinos address/, 'never to the lock contract');
    await assert.rejects(koinosLib.sendKoinosAction({ provider, nodeUrl, signer: bob, htlc: H, action: 'refund_to', id, to: B }), /Only the wallet that made the lock/);
    for (const bad of [H, 'nope', '']) await assert.rejects(koinosLib.sendKoinosAction({ provider, nodeUrl, signer: alice, htlc: H, action: 'refund_to', id, to: bad }), /Enter the Koinos address/);
    // a contract the sender was tricked into calling can't redirect the refund with the transaction's signature
    const relayKey = await chain.newAccount({ koin: '500', token: '0' });
    relayKey.provider = provider;
    const R = relayKey.getAddress();
    assert.equal(await raw(relayKey, [{ upload_contract: { contract_id: R, bytecode: utils.encodeBase64url(buildAttackContract('relay')), abi: JSON.stringify(RELAY_ABI) } }]), 'ok');
    const innerTo = (await op(F, 'refund_to', { id: '1', to: R })).call_contract;
    const relayedTo = (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: F, entry: innerTo.entry_point, args: innerTo.args }, { onlyOperation: true })).operation;
    assert.match(await raw(alice, [relayedTo]), /must call this directly/);
    const cBefore = await balance(LTAX, C);
    const aBefore = await balance(LTAX, A);
    assert.equal(await raw(alice, [await op(F, 'refund_to', { id: '1', to: C })]), 'ok');
    assert.equal(await balance(LTAX, C), cBefore + 5n * E8, 'the refund went to the wallet the sender named');
    assert.equal(await balance(LTAX, A), aBefore);
    assert.equal(await balance(LTAX, F), 0n);
    const closed = await koinosLib.readKoinosLock({ provider, address: F, id: '1' });
    assert.equal(closed.state, 3);
    assert.equal(closed.refundedTo, C, 'the lock records where the refund went');
    assert.equal(closed.received, null, 'received means nothing for a refund');
    assert.equal((await koinosLib.readKoinosLock({ provider, address: H, id })).refundedTo, '', 'a claimed lock names no refund wallet');
    assert.match(await raw(alice, [await op(F, 'refund_to', { id: '1', to: C })]), /already closed/);
    assert.match(await raw(carol, [await op(F, 'refund', { id: '1' })]), /already closed/);
    // claim_to (AB-136): the receiver only, before the deadline, with the secret, into another wallet of theirs
    const s2 = newSecret();
    const t2 = await kNow();
    assert.equal(await raw(alice, [await op(F, 'lock', { sender: A, receiver: B, token: LTAX, amount: String(3n * E8), hashlock: `0x${await hashOf(s2)}`, deadline: String(t2 + 60_000) })]), 'ok');
    const id2 = String((await htlc(F).functions.get_info({})).result.lock_count);
    assert.match(await raw(carol, [await op(F, 'claim_to', { id: id2, secret: `0x${s2}`, to: C })]), /not signed by the receiver/, 'a helper can claim, but only to the receiver');
    assert.match(await raw(alice, [await op(F, 'claim_to', { id: id2, secret: `0x${s2}`, to: A })]), /not signed by the receiver/, 'not the sender either');
    assert.match(await raw(bob, [await op(F, 'claim_to', { id: id2, secret: `0x${newSecret()}`, to: C })]), /wrong secret/);
    assert.match(await raw(bob, [await op(F, 'claim_to', { id: id2, secret: `0x${s2}`, to: F })]), /send it to a Koinos address/, 'never to the lock contract');
    const innerClaim = (await op(F, 'claim_to', { id: id2, secret: `0x${s2}`, to: R })).call_contract;
    const relayedClaim = (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: F, entry: innerClaim.entry_point, args: innerClaim.args }, { onlyOperation: true })).operation;
    assert.match(await raw(bob, [relayedClaim]), /must call this directly/, 'a contract the receiver was tricked into calling cannot redirect it');
    const c2 = await balance(LTAX, C);
    const b2 = await balance(LTAX, B);
    assert.equal(await raw(bob, [await op(F, 'claim_to', { id: id2, secret: `0x${s2}`, to: C })]), 'ok');
    assert.equal(await balance(LTAX, C), c2 + 3n * E8, 'the claim went to the wallet the receiver named');
    assert.equal(await balance(LTAX, B), b2);
    const claimed = await koinosLib.readKoinosLock({ provider, address: F, id: id2 });
    assert.deepEqual([claimed.state, claimed.claimedTo, claimed.received, claimed.secret], [2, C, 3n * E8, s2], 'the secret is public, as with claim');
    assert.equal(closed.claimedTo, '', 'a refunded lock names no claim wallet');
    assert.match(await raw(bob, [await op(F, 'claim_to', { id: id2, secret: `0x${s2}`, to: C })]), /already closed/);
    assert.match(await raw(carol, [await op(F, 'claim', { id: id2, secret: `0x${s2}` })]), /already closed/);
    // the page library on the published contract: refusals in plain words, then a real claim_to
    const s3 = newSecret();
    assert.equal(await raw(alice, [await op(H, 'lock', { sender: A, receiver: B, token: LTAX, amount: String(2n * E8), hashlock: `0x${await hashOf(s3)}`, deadline: String((await kNow()) + 2 * HOUR) })]), 'ok');
    const id3 = String((await htlc(H).functions.get_info({})).result.lock_count);
    const open3 = await koinosLib.readKoinosLock({ provider, address: H, id: id3 });
    assert.deepEqual([open3.state, open3.receiver, open3.amount], [1, B, 2n * E8], 'the new lock is open');
    await assert.rejects(koinosLib.sendKoinosAction({ provider, nodeUrl, signer: alice, htlc: H, action: 'claim_to', id: id3, secret: s3, to: C }), /Only the wallet the lock is for/);
    for (const bad of [H, 'nope', '']) await assert.rejects(koinosLib.sendKoinosAction({ provider, nodeUrl, signer: bob, htlc: H, action: 'claim_to', id: id3, secret: s3, to: bad }), /Enter the Koinos address/);
    const c3 = await balance(LTAX, C);
    const sentTo = await koinosLib.sendKoinosAction({ provider, nodeUrl, signer: bob, htlc: H, action: 'claim_to', id: id3, secret: s3, to: C });
    assert.deepEqual([sentTo.lock.state, sentTo.lock.claimedTo], [2, C]);
    assert.equal(await balance(LTAX, C), c3 + 2n * E8);
  });

  await t.test('Koinos attacks: a fee-keeping token is refused; a smart wallet calling back in is stopped', async () => {
    const deployTest = async (name, abi, flags = {}) => {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      key.provider = provider;
      const up = { upload_contract: { contract_id: key.getAddress(), bytecode: utils.encodeBase64url(buildAttackContract(name)), abi: JSON.stringify(abi), ...flags } };
      assert.equal(await raw(key, [up]), 'ok');
      return key.getAddress();
    };
    const FEE = await deployTest('fee-token', FEE_TOKEN_ABI);
    const fee = new Contract({ id: FEE, abi: FEE_TOKEN_ABI, provider });
    assert.equal(await raw(alice, [(await fee.functions.mint({ to: A, value: String(100n * E8) }, { onlyOperation: true })).operation]), 'ok');
    const now = await kNow();
    const hl = `0x${await hashOf(newSecret())}`;
    assert.match(await raw(alice, [await op(H, 'lock', { sender: A, receiver: B, token: FEE, amount: String(10n * E8), hashlock: hl, deadline: String(now + 2 * HOUR) })]), /did not deliver the full amount/);

    // a smart wallet as the sender whose authorize() calls refund on another lock while the sender check runs
    const W = await deployTest('reenter-wallet', REENTER_WALLET_ABI, { authorizes_call_contract: true });
    await chain.fund(W, { koin: '10', token: '0' });
    const wallet = new Contract({ id: W, abi: REENTER_WALLET_ABI, provider });
    const inner = (await htlc(H).functions.refund({ id: '1' }, { onlyOperation: true })).operation.call_contract;
    const arm = (await wallet.functions.arm({ target: H, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
    const held = await balance(KOIN, H);
    const result = await raw(carol, [arm, await op(H, 'lock', { sender: W, receiver: B, token: KOIN, amount: String(E8), hashlock: hl, deadline: String(now + 2 * HOUR) })]);
    t.diagnostic(`reentering lock: ${result}`);
    if (result === 'ok') {
      assert.notEqual(Number((await wallet.functions.get_last_code({})).result?.value ?? 0), 0, 'the call back in was refused');
      assert.equal(await balance(KOIN, H), held + E8);
    } else {
      assert.match(result, /busy|already closed/);
      assert.equal(await balance(KOIN, H), held);
    }
  });

  // AB-113 (and AB-112 done right): a REAL caught System.fail. A smart wallet whose authorize() ends in System.fail is
  // named as the sender; its own contract calls lock and ignores the failure, so Koinos keeps the lock contract's
  // writes. A plain busy flag would stay on and freeze every lock; the lock keyed by the transaction id never blocks a
  // later transaction.
  await t.test('Koinos (AB-113): a failure inside the lock contract that the caller catches and ignores never leaves it busy', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const X = key.getAddress();
    const up = { upload_contract: { contract_id: X, bytecode: utils.encodeBase64url(buildAttackContract('ignore-fail')), abi: JSON.stringify(IGNORE_FAIL_ABI), authorizes_call_contract: true } };
    assert.equal(await raw(key, [up]), 'ok');
    await chain.fund(X, { koin: '10', token: '0' });
    const x = new Contract({ id: X, abi: IGNORE_FAIL_ABI, provider });
    assert.equal(await raw(bob, [(await x.functions.set_authorize({ how: 1, target: X, entry: 0, args: '' }, { onlyOperation: true })).operation]), 'ok');
    const now = await kNow();
    const count = async () => BigInt((await htlc(H).functions.get_info({})).result?.lock_count ?? 0);
    const before = await count();
    const inner = (await op(H, 'lock', { sender: X, receiver: B, token: KOIN, amount: String(E8), hashlock: `0x${await hashOf(newSecret())}`, deadline: String(now + 2 * HOUR) })).call_contract;
    const ignoring = (await x.functions.call_ignore({ target: H, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
    const result = await raw(bob, [ignoring]);
    // the attack path must really run: the caller caught the failure and the chain KEPT the transaction
    assert.equal(result, 'ok', `the caller's transaction must be kept for this test to mean anything: ${result.slice(0, 120)}`);
    assert.equal(await count(), before, 'the failed lock made no lock');
    // the next transaction works: the lock contract was not left busy
    const r = await raw(alice, [await op(H, 'lock', { sender: A, receiver: B, token: KOIN, amount: String(E8), hashlock: `0x${await hashOf(newSecret())}`, deadline: String(now + 2 * HOUR) })]);
    assert.equal(r, 'ok');
    assert.equal(await count(), before + 1n);
  });

  await t.test('Koinos: a contract the sender called for something else can\'t lock their coins; set-up accounts with allowances are refused', async () => {
    const relayKey = await chain.newAccount({ koin: '500', token: '0' });
    relayKey.provider = provider;
    const R = relayKey.getAddress();
    assert.equal(await raw(relayKey, [{ upload_contract: { contract_id: R, bytecode: utils.encodeBase64url(buildAttackContract('relay')), abi: JSON.stringify(RELAY_ABI) } }]), 'ok');
    const now = await kNow();
    const inner = (await op(H, 'lock', { sender: A, receiver: C, token: KOIN, amount: String(2n * E8), hashlock: `0x${await hashOf(newSecret())}`, deadline: String(now + 2 * HOUR) })).call_contract;
    const relayed = (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: H, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
    const held = await balance(KOIN, H);
    const info = (await op(H, 'get_info', {})).call_contract;
    const control = (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: H, entry: info.entry_point, args: info.args }, { onlyOperation: true })).operation;
    assert.equal(await raw(alice, [control]), 'ok', 'the relay works for calls that need nobody\'s signature');
    assert.match(await raw(alice, [relayed]), /must call this directly/);
    assert.equal(await balance(KOIN, H), held, 'nothing was locked');

    // an account that gave an allowance before set-up is refused, and a contract set up from it gets no locks
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const K = key.getAddress();
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: K, spender: C, value: String(1000n * E8) }, { onlyOperation: true })).operation;
    assert.equal(await raw(key, [ap]), 'ok');
    await assert.rejects(deployKoinosHtlc({ provider, nodeUrl, signer: key, bytecode }), /already sent transactions/);
    assert.equal(await raw(key, buildKoinosDeployOperations(K, bytecode)), 'ok');
    assert.equal((await readKoinosHtlc({ nodeUrl, provider, address: K })).ok, true);
    await assert.rejects(sendKoinosAction({
      provider, nodeUrl, signer: alice, htlc: K, action: 'lock',
      args: { sender: A, receiver: B, token: TKN, amount: 5n * E8, hashlock: await hashOf(newSecret()), deadline: (await kNow()) + 3 * HOUR },
    }), /permission to move its tokens/);
  });

  await t.test('EVM refusals, refund after the deadline, a fee token, and a receiver that calls back in', async () => {
    const secret = newSecret();
    const hashlock = await hashOf(secret);
    const now = await evmNow(evm.url);
    const lockTx = (over = {}) => buildEvmLock(E, { receiver: EA, token: NATIVE, amount: E18, hashlock, deadlineMs: now + 2 * HOUR, ...over });
    assert.match(await reverted(evm.send(EB, { ...lockTx(), value: '0x1' })), /exactly the amount/);
    assert.match(await reverted(evm.send(EB, lockTx({ deadlineMs: now + 10 * 60_000 }))), /at least 1 hour/);
    assert.match(await reverted(evm.send(EB, lockTx({ deadlineMs: now + 31 * 24 * HOUR }))), /at most 30 days/);
    assert.match(await reverted(evm.send(EB, lockTx({ receiver: EB }))), /bad receiver/);
    assert.match(await reverted(evm.send(EB, lockTx({ amount: 0n }))), /more than 0/);
    assert.match(await reverted(evm.send(EB, { ...buildEvmLock(E, { receiver: EA, token: USDC, amount: 5n, hashlock, deadlineMs: now + 2 * HOUR }), value: '0x5' })), /no coins with a token/);
    const r = await evm.send(EB, lockTx());
    const id = lockIdFromReceipt(r, E);
    assert.match(await reverted(evm.send(EC, buildEvmClaim(E, id, newSecret()))), /wrong secret/);
    assert.match(await reverted(evm.send(EC, buildEvmRefund(E, id))), /not yet/);
    await evm.later(2 * 3600 + 5);
    assert.match(await reverted(evm.send(EC, buildEvmClaim(E, id, secret))), /deadline has passed/);
    const before = await readEvmBalance(evm.url, NATIVE, EB);
    assert.equal(await reverted(evm.send(EC, buildEvmRefund(E, id))), 'ok', 'anyone may refund to the sender');
    assert.equal(await readEvmBalance(evm.url, NATIVE, EB), before + E18);
    assert.match(await reverted(evm.send(EC, buildEvmRefund(E, id))), /no open lock/);
    assert.equal((await readEvmLock(evm.url, E, id)).state, 3);

    // fee token refused
    const FEE = await evm.deploy(EVM_DEPLOYER, T.FeeToken);
    await evm.send(EVM_DEPLOYER, { to: FEE, data: `0x40c10f19${EB.slice(2).padStart(64, '0')}${(10n ** 20n).toString(16).padStart(64, '0')}` });
    const t2 = await evmNow(evm.url);
    await evm.send(EB, buildEvmApprove(FEE, E, 10n ** 19n));
    assert.match(await reverted(evm.send(EB, buildEvmLock(E, { receiver: EA, token: FEE, amount: 10n ** 19n, hashlock: await hashOf(newSecret()), deadlineMs: t2 + 2 * HOUR }))), /full amount/);

    // a receiver contract that tries to claim or refund another lock when it is paid: the lock guard stops it
    const R = await evm.deploy(EVM_DEPLOYER, T.ReenterReceiver);
    const s2 = newSecret();
    const h2 = await hashOf(s2);
    const other = lockIdFromReceipt(await evm.send(EC, buildEvmLock(E, { receiver: EA, token: NATIVE, amount: E18, hashlock: h2, deadlineMs: t2 + 2 * HOUR })), E);
    const mine = lockIdFromReceipt(await evm.send(EB, buildEvmLock(E, { receiver: R, token: NATIVE, amount: E18, hashlock: h2, deadlineMs: t2 + 2 * HOUR })), E);
    const sel = (await import('../src/evm.js')).selector('arm(address,uint256,bytes32)');
    await evm.send(EVM_DEPLOYER, { to: R, data: `${sel}${E.slice(2).toLowerCase().padStart(64, '0')}${other.toString(16).padStart(64, '0')}${s2}` });
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(E, mine, s2))), 'ok');
    assert.equal(await readEvmBalance(evm.url, NATIVE, R), E18, 'paid once');
    const triedSel = (await import('../src/evm.js')).selector('tried()');
    const reenteredSel = (await import('../src/evm.js')).selector('reentered()');
    assert.equal(BigInt(await evm.raw('eth_call', [{ to: R, data: triedSel }, 'latest'])), 1n, 'it really tried');
    assert.equal(BigInt(await evm.raw('eth_call', [{ to: R, data: reenteredSel }, 'latest'])), 0n, 'and was refused');
    assert.equal((await readEvmLock(evm.url, E, other)).state, 1, 'the other lock is untouched');
  });

  await t.test('fix 3: a frozen or paused USDC payment never fails a claim: it waits, and the other side is not trapped', async () => {
    const FUSDC = await evm.deploy(EVM_DEPLOYER, T.FreezableToken);
    const fcall = (data) => evm.send(EVM_DEPLOYER, { to: FUSDC, data });
    const sel = (await import('../src/evm.js')).selector;
    const addr = (a) => a.slice(2).toLowerCase().padStart(64, '0');
    const freeze = (who, on) => fcall(`${sel('freeze(address,bool)')}${addr(who)}${(on ? 1n : 0n).toString(16).padStart(64, '0')}`);
    const pause = (on) => fcall(`${sel('pause(bool)')}${(on ? 1n : 0n).toString(16).padStart(64, '0')}`);
    await fcall(`0x40c10f19${addr(EB)}${(1000n * 10n ** 6n).toString(16).padStart(64, '0')}`);
    const amount = 50n * 10n ** 6n;

    // Alice (maker) locks 4 tKOIN on Koinos for Bob; Bob locks 50 USDC on the EVM chain for Alice's EA
    const secret = newSecret();
    const hashlock = await hashOf(secret);
    const lockA = await sendKoinosAction({ provider, nodeUrl, signer: alice, htlc: H, action: 'lock', args: { sender: A, receiver: B, token: KOIN, amount: 4n * E8, hashlock, deadline: (await kNow()) + 48 * HOUR } });
    await sendEvm(EB, buildEvmApprove(FUSDC, E, amount));
    const idB = lockIdFromReceipt((await sendEvm(EB, buildEvmLock(E, { receiver: EA, token: FUSDC, amount, hashlock, deadlineMs: (await evmNow(evm.url)) + 24 * HOUR }))).receipt, E);
    assert.deepEqual(await canReceive(evm.url, { contract: E, token: FUSDC, to: EA, amount }), { ok: true });

    // the issuer freezes Alice's address: the claim step refuses BEFORE the wallet opens, so the secret stays private
    await freeze(EA, true);
    const pay = await canReceive(evm.url, { contract: E, token: FUSDC, to: EA, amount });
    assert.equal(pay.ok, false);
    assert.match(pay.reason, /blacklisted/);
    let asked = 0;
    const counting = { request: async (r) => { asked += 1; return walletFor(EA).request(r); } };
    const fOffer = checkOffer({
      v: 1, give: { chain: 'koinos-local', contract: H, token: KOIN, amount: String(4n * E8) }, want: { chain: 'evm-31337', contract: E, token: FUSDC, amount: String(amount) },
      makerReceive: EA, takerReceive: B, hashlock, makerLock: String(lockA.lock.id), makerDeadline: lockA.lock.deadline,
    });
    await evm.later(1); // AB-110: the lock's block is final once a later block is
    await assert.rejects(claimSwap({ chain: evmChain, contract: E, id: idB, secret, offer: fOffer, url: evm.url, wallet: counting, from: EA }), /would not pay .*Don't claim now.*Nothing was sent/);
    // a first claim against other terms than the backup's is refused too (the lock pays 50, the offer asks 60)
    await assert.rejects(claimSwap({ chain: evmChain, contract: E, id: idB, secret, offer: { ...fOffer, want: { ...fOffer.want, amount: String(amount + 10n ** 7n) } }, url: evm.url, wallet: counting, from: EA }), /another amount/);
    assert.equal(asked, 0);
    assert.equal((await readEvmLock(evm.url, E, idB)).state, 1);

    // the freeze lands between the check and the claim (a race): version 2 still records the claim; the payment waits
    const usdcA = await readEvmBalance(evm.url, FUSDC, EA);
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(E, idB, secret))), 'ok', 'version 1 reverted here and showed the secret');
    let l = await readEvmLock(evm.url, E, idB);
    assert.equal(l.state, 2);
    assert.equal(l.payout, 2, 'waiting');
    assert.equal(l.secret, secret);
    assert.equal(await readEvmBalance(evm.url, FUSDC, EA), usdcA);
    assert.equal(await readEvmBalance(evm.url, FUSDC, E), amount, 'still in the contract, for Alice only');
    assert.match(await reverted(evm.send(EC, buildEvmRefund(E, idB))), /no open lock/, 'Bob can\'t take it back: the claim counts');

    // Bob is not trapped: he reads the secret and claims Alice's Koinos lock
    const revealed = await secretFromTakerLock(fOffer, l);
    assert.equal(revealed, secret);
    const r = await claimSwap({ chain: KOINOS['koinos-local'], contract: H, id: lockA.lock.id, secret: revealed, secretPublic: true, provider, nodeUrl, signer: bob, koinos: koinosLib });
    assert.equal(r.lock.state, 2);
    // a claim runs with a fixed Mana limit (no signed dry run): it must use far less than the minimum it asks for
    t.diagnostic(`Koinos claim used ${r.rcUsed} rc`);
    assert.ok(r.rcUsed > 0n && r.rcUsed * 3n < koinosLib.CLAIM_RC_MIN, `claim used ${r.rcUsed} rc`);

    // while frozen, retrying the payment is refused before the wallet (and on the chain); never to anyone else
    await assert.rejects(payOutSwap({ chain: evmChain, contract: E, id: idB, url: evm.url, wallet: walletFor(EC), from: EC }), /would not pay.*Nothing was sent/);
    assert.match(await reverted(evm.send(EC, buildEvmPayOut(E, idB))), /token transfer failed/);
    // unfrozen: anyone retries, and Alice is paid
    await freeze(EA, false);
    await payOutSwap({ chain: evmChain, contract: E, id: idB, url: evm.url, wallet: walletFor(EC), from: EC });
    l = await readEvmLock(evm.url, E, idB);
    assert.equal(l.payout, 1);
    assert.equal(await readEvmBalance(evm.url, FUSDC, EA), usdcA + amount);
    assert.match(await reverted(evm.send(EC, buildEvmPayOut(E, idB))), /no waiting payment/);

    // paused transfers: the same, a claim waits; payOut works once unpaused
    const s2 = newSecret();
    await sendEvm(EB, buildEvmApprove(FUSDC, E, amount));
    const id2 = lockIdFromReceipt((await sendEvm(EB, buildEvmLock(E, { receiver: EA, token: FUSDC, amount, hashlock: await hashOf(s2), deadlineMs: (await evmNow(evm.url)) + 24 * HOUR }))).receipt, E);
    await pause(true);
    assert.equal((await canReceive(evm.url, { contract: E, token: FUSDC, to: EA, amount: 0n })).ok, false, 'checked before anything is locked too');
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(E, id2, s2))), 'ok');
    assert.equal((await readEvmLock(evm.url, E, id2)).payout, 2);
    await pause(false);
    assert.equal(await reverted(evm.send(EA, buildEvmPayOut(E, id2))), 'ok');
    assert.equal((await readEvmLock(evm.url, E, id2)).payout, 1);

    // a receiver contract that refuses coins: the claim counts, the payment waits (nobody else is stuck)
    const R = await evm.deploy(EVM_DEPLOYER, T.NoReturnToken); // has no receive(): refuses plain coins
    const s3 = newSecret();
    const id3 = lockIdFromReceipt(await evm.send(EB, buildEvmLock(E, { receiver: R, token: NATIVE, amount: E18 / 10n, hashlock: await hashOf(s3), deadlineMs: (await evmNow(evm.url)) + 24 * HOUR })), E);
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(E, id3, s3))), 'ok');
    assert.equal((await readEvmLock(evm.url, E, id3)).payout, 2);
  });

  // AB-115 on the EVM side: a sender whose address the token froze sends the refund to another wallet of theirs (only
  // they can, only after the deadline, never to the contract); a payout that arrives short is recorded (PaidShort) and
  // the claim still counts, because a refused claim would still show the secret.
  await t.test('EVM (AB-115): a frozen sender refunds to another wallet; a taxed payout is recorded, never refused', async () => {
    const { selector: sel, topic } = await import('../src/evm.js');
    const addr = (a) => a.slice(2).toLowerCase().padStart(64, '0');
    const num = (n) => BigInt(n).toString(16).padStart(64, '0');
    const USD = 10n ** 6n;
    const FUSDC = await evm.deploy(EVM_DEPLOYER, T.FreezableToken);
    await evm.send(EVM_DEPLOYER, { to: FUSDC, data: `0x40c10f19${addr(EB)}${num(100n * USD)}` });
    await evm.send(EB, buildEvmApprove(FUSDC, E, 10n * USD));
    const now = await evmNow(evm.url);
    const id = lockIdFromReceipt(await evm.send(EB, buildEvmLock(E, { receiver: EA, token: FUSDC, amount: 10n * USD, hashlock: await hashOf(newSecret()), deadlineMs: now + 2 * HOUR })), E);
    await evm.send(EVM_DEPLOYER, { to: FUSDC, data: `${sel('freeze(address,bool)')}${addr(EB)}${num(1)}` });
    assert.match(await reverted(evm.send(EB, buildEvmRefundTo(E, id, EC))), /not yet/);
    await evm.later(2 * 3600 + 5);
    assert.notEqual(await reverted(evm.send(EC, buildEvmRefund(E, id))), 'ok', 'a plain refund to the frozen sender is refused');
    assert.match(await reverted(evm.send(EC, buildEvmRefundTo(E, id, EC))), /only the sender/);
    assert.throws(() => buildEvmRefundTo(E, id, E), /not the swap contract/);
    assert.match(await reverted(evm.send(EB, { to: E, data: `${sel('refundTo(uint256,address)')}${num(id)}${addr(E)}`, value: '0x0' })), /bad wallet/);
    assert.match(await reverted(evm.send(EB, { to: E, data: `${sel('refundTo(uint256,address)')}${num(id)}${num(0)}`, value: '0x0' })), /bad wallet/);
    const r = await evm.send(EB, buildEvmRefundTo(E, id, EC));
    assert.ok(r.logs.some((l) => l.topics[0] === topic('RefundedTo(uint256,address)') && BigInt(l.topics[1]) === id));
    assert.equal(await readEvmBalance(evm.url, FUSDC, EC), 10n * USD, 'the refund went to the wallet the sender named');
    assert.equal((await readEvmLock(evm.url, E, id)).state, 3);
    assert.match(await reverted(evm.send(EB, buildEvmRefundTo(E, id, EC))), /no open lock/);

    const LT = await evm.deploy(EVM_DEPLOYER, T.TaxLaterToken);
    await evm.send(EVM_DEPLOYER, { to: LT, data: `0x40c10f19${addr(EB)}${num(100n * E18)}` });
    await evm.send(EB, buildEvmApprove(LT, E, 10n * E18));
    const secret = newSecret();
    const t2 = await evmNow(evm.url);
    const id2 = lockIdFromReceipt(await evm.send(EB, buildEvmLock(E, { receiver: EA, token: LT, amount: 10n * E18, hashlock: await hashOf(secret), deadlineMs: t2 + 2 * HOUR })), E);
    await evm.send(EVM_DEPLOYER, { to: LT, data: `${sel('setTax(bool)')}${num(1)}` });
    const before = await readEvmBalance(evm.url, LT, EA);
    const c = await evm.send(EC, buildEvmClaim(E, id2, secret));
    const short = c.logs.find((l) => l.topics[0] === topic('PaidShort(uint256,address,uint256)'));
    assert.ok(short, 'the short payout is recorded');
    assert.equal(BigInt(short.topics[1]), id2);
    assert.equal(`0x${short.topics[2].slice(26)}`, EA);
    assert.equal(BigInt(short.data), 10n * E18 - (10n * E18) / 100n);
    assert.equal(await readEvmBalance(evm.url, LT, EA), before + BigInt(short.data));
    const got = await readEvmLock(evm.url, E, id2);
    assert.equal(got.state, 2, 'the claim still counts');
    assert.equal(got.payout, 1, 'and is paid, not waiting');
    // a refund (outside a claim) that arrives short is recorded the same way
    await evm.send(EVM_DEPLOYER, { to: LT, data: `${sel('setTax(bool)')}${num(0)}` });
    await evm.send(EB, buildEvmApprove(LT, E, 10n * E18));
    const t3 = await evmNow(evm.url);
    const id3 = lockIdFromReceipt(await evm.send(EB, buildEvmLock(E, { receiver: EA, token: LT, amount: 10n * E18, hashlock: await hashOf(newSecret()), deadlineMs: t3 + 2 * HOUR })), E);
    await evm.send(EVM_DEPLOYER, { to: LT, data: `${sel('setTax(bool)')}${num(1)}` });
    await evm.later(2 * 3600 + 5);
    const rr = await evm.send(EC, buildEvmRefund(E, id3));
    const short3 = rr.logs.find((l) => l.topics[0] === topic('PaidShort(uint256,address,uint256)'));
    assert.ok(short3 && BigInt(short3.topics[1]) === id3 && `0x${short3.topics[2].slice(26)}` === EB, 'a short refund is recorded');
  });

  await t.test('EVM (AB-149, AB-152): one lock per sender and hashlock; a claim that moves part of the amount still counts', async () => {
    const { selector: sel, topic } = await import('../src/evm.js');
    const addr = (a) => a.slice(2).toLowerCase().padStart(64, '0');
    const num = (n) => BigInt(n).toString(16).padStart(64, '0');
    const fee = await evm.deploy(EVM_DEPLOYER, `${JSON.parse(readFileSync(new URL('../evm/build/HtlcSwapFee.json', import.meta.url), 'utf8')).bytecode}${addr(EVM_DEPLOYER)}`);
    for (const [C, withFee] of [[E, false], [fee, true]]) {
      const lock = (from, o) => evm.send(from, buildEvmLock(C, withFee ? { ...o, fee: 0n } : o));
      // AB-149: a taker who locks again for the same offer (same hashlock) is refused, however the rest differs
      const secret = newSecret();
      const hashlock = await hashOf(secret);
      const now = await evmNow(evm.url);
      const first = lockIdFromReceipt(await lock(EB, { receiver: EA, token: NATIVE, amount: 10n ** 15n, hashlock, deadlineMs: now + 2 * HOUR }), C);
      assert.match(await reverted(lock(EB, { receiver: EA, token: NATIVE, amount: 10n ** 15n, hashlock, deadlineMs: now + 2 * HOUR })), /locked with this hashlock before/);
      assert.match(await reverted(lock(EB, { receiver: EC, token: NATIVE, amount: 2n * 10n ** 15n, hashlock, deadlineMs: now + 3 * HOUR })), /locked with this hashlock before/);
      // AB-149 page half: the page finds the taker's own lock and asks the contract before offering "Lock my side"
      assert.equal(await readHashlockUsed(evm.url, C, EB, hashlock), true);
      assert.equal(await readHashlockUsed(evm.url, C, EA, hashlock), false);
      assert.equal((await findEvmLock({ url: evm.url, contract: C, sender: EB, hashlock })).id, first);
      assert.equal(await findEvmLock({ url: evm.url, contract: C, sender: EA, hashlock }), null);
      // another sender's lock with that hashlock is not blocked (nobody can stop a taker by using the offer's hashlock first)
      const other = lockIdFromReceipt(await lock(EC, { receiver: EA, token: NATIVE, amount: 10n ** 15n, hashlock, deadlineMs: now + 2 * HOUR }), C);
      assert.equal(other, first + 1n);
      // and once the lock is claimed, the same sender still can't reuse the hashlock
      await evm.send(EC, buildEvmClaim(C, first, secret, null, { fee: withFee }));
      assert.match(await reverted(lock(EB, { receiver: EA, token: NATIVE, amount: 10n ** 15n, hashlock, deadlineMs: now + 2 * HOUR })), /locked with this hashlock before/);

      // AB-152: a token that moves 1 unit less than asked on the claim: the claim is recorded (the secret is out), never reverted
      const SHORT = await evm.deploy(EVM_DEPLOYER, T.ShortToken);
      await evm.send(EVM_DEPLOYER, { to: SHORT, data: `0x40c10f19${addr(EB)}${num(E18)}` });
      await evm.send(EB, buildEvmApprove(SHORT, C, E18));
      const s2 = newSecret();
      const t2 = await evmNow(evm.url);
      const id = lockIdFromReceipt(await lock(EB, { receiver: EA, token: SHORT, amount: E18, hashlock: await hashOf(s2), deadlineMs: t2 + 2 * HOUR }), C);
      await evm.send(EVM_DEPLOYER, { to: SHORT, data: `${sel('setShort(bool)')}${num(1)}` });
      const c = await evm.send(EC, buildEvmClaim(C, id, s2, null, { fee: withFee }));
      const l = await readEvmLock(evm.url, C, id);
      assert.equal(l.state, 2, 'the claim counts');
      assert.equal(l.payout, 1, 'paid with what moved, not waiting (a retry could take other locks\' coins)');
      assert.ok(c.logs.some((x) => x.topics[0] === topic('PaidShort(uint256,address,uint256)') && BigInt(x.topics[1]) === id), 'recorded as a short payment');
      await evm.send(EVM_DEPLOYER, { to: SHORT, data: `${sel('setShort(bool)')}${num(0)}` });
    }
  });

  await t.test('Koinos (AB-148): a first claim reads the lock on a second node, which must be another site on the same chain', async () => {
    const secret = newSecret();
    const hashlock = await hashOf(secret);
    const r = await sendKoinosAction({ provider, nodeUrl, signer: alice, htlc: H, action: 'lock', args: { sender: A, receiver: B, token: KOIN, amount: E8, hashlock, deadline: (await kNow()) + 20 * HOUR } });
    const offer = { want: { chain: 'koinos-local', contract: H, token: KOIN, amount: String(E8) }, makerReceive: B, hashlock };
    const args = { chain: KOINOS['koinos-local'], contract: H, id: r.lock.id, secret, offer, provider, nodeUrl, signer: bob, koinos: koinosLib };
    await finalKoinos(r.lock.createdAt);
    await assert.rejects(claimSwap({ ...args, secondNodeUrl: nodeUrl, secondProvider: provider }), /another site.*Nothing was sent/);
    const lying = new Provider([nodeUrl]);
    lying.call = async (method, params) => {
      const answer = await provider.call(method, params);
      if (method !== 'chain.read_contract' || Number(params?.entry_point) !== HTLC_ABI.methods.get_lock.entry_point) return answer;
      // the second node gives the lock with another amount (the real answer, decoded and re-encoded changed)
      const lock = Object.fromEntries(Object.entries((await htlc(H).functions.get_lock({ id: String(r.lock.id) })).result).filter(([, v]) => v !== '' && v !== '0x'));
      return { result: utils.encodeBase64url(await htlc(H).serializer.serialize({ ...lock, amount: '1' }, 'htlc.lock')) };
    };
    const secondUrl = nodeUrl.replace('127.0.0.1', 'localhost');
    await assert.rejects(claimSwap({ ...args, secondNodeUrl: secondUrl, secondProvider: lying }), /reads this lock differently \(amount\).*Nothing was sent/);
    assert.equal((await readKoinosLock({ provider, address: H, id: r.lock.id })).state, 1, 'nothing was claimed');
    const done = await claimSwap({ ...args, secondNodeUrl: secondUrl, secondProvider: new Provider([secondUrl]) });
    assert.equal(done.lock.state, 2);
  });

  await t.test('stress review: a payment gets fixed gas, so a griefer can only make it wait, never fail the claim', async () => {
    const { selector: sel, PAY_CHECK_GAS } = await import('../src/evm.js');
    const addr = (a) => a.slice(2).toLowerCase().padStart(64, '0');
    const num = (v) => BigInt(v).toString(16).padStart(64, '0');
    const deadlineMs = async () => (await evmNow(evm.url)) + 24 * HOUR;
    const lockNative = async (receiver, hashlock) => lockIdFromReceipt(await evm.send(EB, buildEvmLock(E, { receiver, token: NATIVE, amount: E18 / 10n, hashlock, deadlineMs: await deadlineMs() })), E);
    const lockToken = async (token, hashlock, amount = 10n ** 18n) => {
      await evm.send(EVM_DEPLOYER, { to: token, data: `0x40c10f19${addr(EB)}${num(amount)}` });
      await evm.send(EB, buildEvmApprove(token, E, amount));
      return lockIdFromReceipt(await evm.send(EB, buildEvmLock(E, { receiver: EA, token, amount, hashlock, deadlineMs: await deadlineMs() })), E);
    };

    // F2: a receiver that burns every bit of gas it is given: the claim still counts (the page's own gas limit), the payment waits
    const GB = await evm.deploy(EVM_DEPLOYER, T.GasBurner);
    const s1 = newSecret();
    const id1 = await lockNative(GB, await hashOf(s1));
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(E, id1, s1))), 'ok');
    assert.deepEqual([(await readEvmLock(evm.url, E, id1)).state, (await readEvmLock(evm.url, E, id1)).payout], [2, 2]);
    assert.notEqual(await reverted(evm.send(EC, { ...buildEvmPayOut(E, id1), gas: '0x7a120' })), 'ok', 'retrying still fails: the coins stay for that receiver only');

    // a claim sent with too little gas for the payment reverts as a whole: it can't be forced into "waiting"
    const s2 = newSecret();
    const id2 = await lockNative(EA, await hashOf(s2));
    assert.match(await reverted(evm.send(EC, { ...buildEvmClaim(E, id2, s2), gas: '0x493e0' })), /not enough gas/);
    assert.equal((await readEvmLock(evm.url, E, id2)).state, 1, 'still open');
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(E, id2, s2))), 'ok', 'with the page\'s gas limit it is paid at once');
    assert.equal((await readEvmLock(evm.url, E, id2)).payout, 1);

    // F4: a token whose payment needs more than half the fixed gas: the claim step refuses a first claim before the wallet opens
    const G = await evm.deploy(EVM_DEPLOYER, T.GreedyToken);
    await evm.send(EVM_DEPLOYER, { to: G, data: `${sel('setLoops(uint256)')}${num(1000)}` });
    const s3 = newSecret();
    const h3 = await hashOf(s3);
    const id3 = await lockToken(G, h3);
    assert.equal((await canReceive(evm.url, { contract: E, token: G, to: EA, amount: 10n ** 18n })).ok, true, 'it does pay, with enough gas');
    assert.equal((await canReceive(evm.url, { contract: E, token: G, to: EA, amount: 10n ** 18n, gas: PAY_CHECK_GAS })).ok, false, 'but not within half the payment gas');
    assert.equal((await canReceive(evm.url, { contract: E, token: USDC, to: EA, amount: 0n, gas: PAY_CHECK_GAS })).ok, true, 'a normal token fits easily');
    let asked = 0;
    const counting = { request: async (r) => { asked += 1; return walletFor(EA).request(r); } };
    const gOffer = checkOffer({
      v: 1, give: { chain: 'koinos-local', contract: H, token: KOIN, amount: '1' }, want: { chain: 'evm-31337', contract: E, token: G, amount: String(10n ** 18n) },
      makerReceive: EA, takerReceive: B, hashlock: h3, makerLock: '1', makerDeadline: (await evmNow(evm.url)) + 48 * HOUR,
    });
    await evm.later(1); // AB-110: the lock's block is final once a later block is
    await assert.rejects(claimSwap({ chain: evmChain, contract: E, id: id3, secret: s3, offer: gOffer, url: evm.url, wallet: counting, from: EA }), /needs more gas than the swap contract safely gives it.*Don't claim now.*Nothing was sent/);
    assert.equal(asked, 0);
    assert.equal((await readEvmLock(evm.url, E, id3)).state, 1);
    // and if it turns greedy after the check (it burns all its gas), the claim still counts and the payment waits
    await evm.send(EVM_DEPLOYER, { to: G, data: `${sel('setLoops(uint256)')}${'f'.repeat(64)}` });
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(E, id3, s3))), 'ok');
    assert.equal((await readEvmLock(evm.url, E, id3)).payout, 2);
    await evm.send(EVM_DEPLOYER, { to: G, data: `${sel('setLoops(uint256)')}${num(0)}` });
    assert.equal(await reverted(evm.send(EC, buildEvmPayOut(E, id3))), 'ok');
    assert.equal(await readEvmBalance(evm.url, G, EA), 10n ** 18n, 'paid once it behaves');

    // F3: a token whose balanceOf reverts at claim time: the claim counts, the payment waits, then it is paid
    const BB = await evm.deploy(EVM_DEPLOYER, T.BrokenBalanceToken);
    const s4 = newSecret();
    const id4 = await lockToken(BB, await hashOf(s4));
    await evm.send(EVM_DEPLOYER, { to: BB, data: `${sel('setBroken(bool)')}${num(1)}` });
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(E, id4, s4))), 'ok');
    assert.equal((await readEvmLock(evm.url, E, id4)).payout, 2);
    await evm.send(EVM_DEPLOYER, { to: BB, data: `${sel('setBroken(bool)')}${num(0)}` });
    assert.equal(await reverted(evm.send(EC, buildEvmPayOut(E, id4))), 'ok');
    assert.equal((await readEvmLock(evm.url, E, id4)).payout, 1);

    // F3: a transfer that answers false, or reverts with a huge answer, and a receiver that does: all wait
    const NO = await evm.deploy(EVM_DEPLOYER, T.ReturnsFalseToken);
    const s5 = newSecret();
    const id5 = await lockToken(NO, await hashOf(s5));
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(E, id5, s5))), 'ok');
    assert.equal((await readEvmLock(evm.url, E, id5)).payout, 2);
    const LOUD = await evm.deploy(EVM_DEPLOYER, T.LoudToken);
    const s6 = newSecret();
    const id6 = await lockToken(LOUD, await hashOf(s6));
    await evm.send(EVM_DEPLOYER, { to: LOUD, data: `${sel('setLoud(bool)')}${num(1)}` });
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(E, id6, s6))), 'ok', 'a 250 KB answer is not copied');
    assert.equal((await readEvmLock(evm.url, E, id6)).payout, 2);
    const LR = await evm.deploy(EVM_DEPLOYER, T.LoudReceiver);
    const s7 = newSecret();
    const id7 = await lockNative(LR, await hashOf(s7));
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(E, id7, s7))), 'ok');
    assert.equal((await readEvmLock(evm.url, E, id7)).payout, 2);

    // the gas boundary: find the lowest gas limit a claim of a normal token goes through with, and check it is PAID
    // there (a gas limit that passes the contract's check never starves the payment)
    const s8 = newSecret();
    const id8 = await lockToken(USDC, await hashOf(s8), 5n * 10n ** 6n);
    const claimData = buildEvmClaim(E, id8, s8).data;
    const passes = async (data, g) => {
      try { await evm.raw('eth_call', [{ from: EC, to: E, data, gas: `0x${g.toString(16)}` }, 'latest']); return true; } catch { return false; }
    };
    const lowest = async (data) => {
      let lo = 21_000n;
      let hi = 600_000n;
      assert.equal(await passes(data, hi), true);
      while (hi - lo > 1n) { const mid = (lo + hi) / 2n; if (await passes(data, mid)) hi = mid; else lo = mid; }
      return hi;
    };
    const hi = await lowest(claimData);
    t.diagnostic(`lowest gas a USDC claim goes through with: ${hi}`);
    assert.equal(await reverted(evm.send(EC, { ...buildEvmClaim(E, id8, s8), gas: `0x${hi.toString(16)}` })), 'ok');
    assert.equal((await readEvmLock(evm.url, E, id8)).payout, 1, 'paid at the boundary, not waiting');
    // the costliest balance reads (each spends its whole 50,000): the boundary is the contract's own check, never a
    // claim that runs out of gas after it, and the claim still counts
    const SLOW = await evm.deploy(EVM_DEPLOYER, T.SlowBalanceToken);
    const s9 = newSecret();
    const id9 = await lockToken(SLOW, await hashOf(s9));
    const slowData = buildEvmClaim(E, id9, s9).data;
    const hiSlow = await lowest(slowData);
    t.diagnostic(`lowest gas a slow-balance claim goes through with: ${hiSlow}`);
    assert.ok((hiSlow * 115n) / 100n <= BigInt(buildEvmClaim(E, id9, s9).gas), 'the page gas limit is at least 15% above the lowest');
    let why = '';
    try { await evm.raw('eth_call', [{ from: EC, to: E, data: slowData, gas: `0x${(hiSlow - 1n).toString(16)}` }, 'latest']); } catch (e) { why = String(e.message); }
    assert.match(why, /not enough gas/, 'one gas below the boundary, the contract\'s own check refuses: nothing runs out of gas after it');
    assert.equal(await reverted(evm.send(EC, { ...buildEvmClaim(E, id9, s9), gas: `0x${hiSlow.toString(16)}` })), 'ok');
    assert.equal((await readEvmLock(evm.url, E, id9)).state, 2);
  });

  await t.test('fix 2: the claim step refuses a first claim with less than 3 hours left, before the wallet opens', async () => {
    const secret = newSecret();
    const id = lockIdFromReceipt(await evm.send(EB, buildEvmLock(E, { receiver: EA, token: NATIVE, amount: E18 / 10n, hashlock: await hashOf(secret), deadlineMs: (await evmNow(evm.url)) + 2 * HOUR })), E);
    let asked = 0;
    const counting = { request: async (r) => { asked += 1; return walletFor(EA).request(r); } };
    const hOffer = checkOffer({
      v: 1, give: { chain: 'koinos-local', contract: H, token: KOIN, amount: '1' }, want: { chain: 'evm-31337', contract: E, token: NATIVE, amount: String(E18 / 10n) },
      makerReceive: EA, takerReceive: B, hashlock: await hashOf(secret), makerLock: '1', makerDeadline: 1,
    });
    await evm.later(1); // AB-110: the lock's block is final once a later block is (Hardhat: 'finalized' is the newest)
    await assert.rejects(claimSwap({ chain: evmChain, contract: E, id, secret, offer: hOffer, url: evm.url, wallet: counting, from: EA }), /less than 3 hours.*Nothing was sent/);
    // a contract with other code is refused before anything else
    await assert.rejects(claimSwap({ chain: evmChain, contract: USDC, id, secret, secretPublic: true, url: evm.url, wallet: counting, from: EA }), /not a swap contract/);
    assert.equal(asked, 0);
    // with the secret already public (a retry), claiming right away is allowed and pays
    const before = await readEvmBalance(evm.url, NATIVE, EA);
    // the claim lands but the node stops answering reads: it says the claim went through, with its transaction
    const realFetch = globalThis.fetch;
    let confirming = false;
    globalThis.fetch = (...a) => (confirming ? Promise.reject(new Error('down')) : realFetch(...a));
    try {
      await assert.rejects(claimSwap({ chain: evmChain, contract: E, id, secret, secretPublic: true, url: evm.url, wallet: walletFor(EC), from: EC, onStep: (x) => { confirming = x === 'confirm'; } }),
        (e) => e.landed === true && e.unconfirmed === true && /^The claim went through \(transaction 0x[0-9a-f]{64}\).*Claiming again is safe/.test(e.message));
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.equal((await readEvmLock(evm.url, E, id)).payout !== 2, true);
    assert.equal(await readEvmBalance(evm.url, NATIVE, EA), before + E18 / 10n);
  });

  await t.test('the library refuses a mainnet EVM node and a wallet on the wrong chain', async () => {
    const fakeMainnet = { ...evmChain, chainId: 1 };
    await assert.rejects(sendEvmTx({ wallet: walletFor(EA), url: evm.url, chain: fakeMainnet, from: EA, tx: buildEvmRefund(E, 1n) }), /not .*\(1\)/);
    const wrongWallet = { request: async ({ method }) => (method === 'eth_chainId' ? '0x1' : method === 'eth_accounts' ? [EA] : null) };
    await assert.rejects(sendEvmTx({ wallet: wrongWallet, url: evm.url, chain: evmChain, from: EA, tx: buildEvmRefund(E, 1n) }), /not on/);
    const otherAccount = { request: async ({ method }) => (method === 'eth_chainId' ? '0x7a69' : method === 'eth_accounts' ? [EB] : null) };
    await assert.rejects(sendEvmTx({ wallet: otherAccount, url: evm.url, chain: evmChain, from: EA, tx: buildEvmRefund(E, 1n) }), /account changed/);
  });

  await t.test('the web page: make an offer (Koinos TKN for EVM ETH), accept it, claim both sides', async (tt) => {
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
    const keys = { [A]: alice, [B]: bob };

    // Stand-ins for the wallets: Kondor signs in Node.js with the test keys (memory only); the EVM wallet sends
    // from one unlocked development account of the local EVM node, as MetaMask would from its account.
    const openPage = async (koinosAccount, evmAccount) => {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.exposeFunction('__testSign', async (address, txJson) => {
        const signer = keys[address];
        signer.provider = provider;
        return JSON.parse(JSON.stringify(await signer.signTransaction(JSON.parse(txJson))));
      });
      // the wallet follows wallet_switchEthereumChain between the two local EVM chains, as MetaMask does
      await page.exposeFunction('__evm', async (method, paramsJson, chainHex) => {
        const params = JSON.parse(paramsJson);
        if (method === 'eth_sendTransaction' && params[0].from.toLowerCase() !== evmAccount) throw new Error('wrong account');
        const node = BigInt(chainHex) === 31338n ? evm2 : evm;
        return JSON.stringify(await node.raw(method, params));
      });
      await page.addInitScript((account) => {
        let chainHex = '0x7a69';
        window.ethereum = {
          request: async ({ method, params }) => {
            if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [account];
            if (method === 'wallet_switchEthereumChain') {
              if (!['0x7a69', '0x7a6a'].includes(params[0].chainId)) throw new Error('unknown chain');
              chainHex = params[0].chainId;
              return null;
            }
            if (method === 'eth_chainId') return chainHex;
            return JSON.parse(await window.__evm(method, JSON.stringify(params ?? []), chainHex));
          },
          on: () => {},
        };
      }, evmAccount);
      await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
        contentType: 'text/javascript',
        body: `window.kondor = {
          getAccounts: async () => ${JSON.stringify([koinosAccount].flat().map((address) => ({ name: 'Test', address })))},
          getSigner: (address) => ({ getAddress: () => address, signTransaction: async (tx) => window.__testSign(address, JSON.stringify(tx)) }),
        };`,
      }));
      // nothing on the internet: only this site and the two local chains
      await page.route(/^https:\/\//, (route) => route.abort('internetdisconnected'));
      return { page, errors };
    };
    const waitFor = (page, id, re) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout: 120_000 })
      .catch(async (e) => { throw new Error(`#${id} never said ${re}; it says: ${await page.textContent(`#${id}`).catch(() => '?')}`, { cause: e }); });
    // contracts: [the one on the chain the maker gives, the one on the chain the maker wants]
    const setNodes = async (page, contracts = [H, E]) => {
      await page.click('summary:has-text("Nodes and contracts")');
      await page.fill('#koinos-rpc', nodeUrl);
      await page.fill('#evm-rpc', evm.url);
      if (contracts) {
        await page.fill('#give-contract', contracts[0]);
        await page.fill('#want-contract', contracts[1]);
      }
    };
    const connect = async (page) => {
      await page.click('#connect-kondor');
      await page.waitForFunction(() => document.querySelector('#koinos-wallet').value !== '');
      await page.click('#connect-evm');
      await waitFor(page, 'evm-status', /Connected/);
    };

    // 1. the maker (Alice) locks 7 TKN on Koinos for Bob and asks 0.25 ETH on the EVM chain
    const maker = await openPage(A, EA);
    await maker.page.goto(`${base}/cross-chain-swap/?steps=all`);
    assert.equal(await maker.page.locator('.tool-side h2').first().textContent(), 'What it is');
    await setNodes(maker.page);
    await connect(maker.page);
    await maker.page.selectOption('#give-chain', 'koinos-local');
    await maker.page.fill('#give-token', TKN);
    await maker.page.fill('#give-amount', '7');
    await maker.page.selectOption('#want-chain', 'evm-31337');
    await maker.page.fill('#want-token', '');
    await maker.page.fill('#want-amount', '0.25');
    await maker.page.fill('#maker-receive', EA);
    await maker.page.fill('#taker-receive', B);
    await maker.page.click('#make');
    await waitFor(maker.page, 'make-status', /Read the summary/);
    assert.match(await maker.page.textContent('#make-review'), /You lock 7 TKN on Koinos local test chain now/);
    assert.match(await maker.page.textContent('#make-review'), /You get 0\.25 ETH/);
    const tknB = await balance(TKN, B);
    // fix 1: the swap backup is shown before anything is locked, and the lock waits for "I saved my swap backup"
    assert.equal(await maker.page.isVisible('#backup-box'), true);
    const backupText = await maker.page.textContent('#backup');
    const { secret: makerSecret } = await decodeBackup(backupText);
    assert.match(await maker.page.getAttribute('#backup-download', 'download'), /^koinos-swap-backup-[0-9a-f]{8}\.txt$/);
    const download = maker.page.waitForEvent('download');
    await maker.page.click('#backup-download');
    assert.equal(readFileSync(await (await download).path(), 'utf8').trim(), backupText.trim(), 'the file is the backup');
    await maker.page.click('#make');
    await waitFor(maker.page, 'make-status', /Save your swap backup first/);
    assert.equal(await balance(TKN, B), tknB);
    await maker.page.check('#backup-saved');
    await maker.page.click('#make');
    await waitFor(maker.page, 'make-status', /Done: your coins are locked/);
    const offerLink = await maker.page.textContent('#share-link');
    assert.match(offerLink, /offer=/);
    assert.doesNotMatch(offerLink, /rpc/, 'links never carry nodes');
    assert.equal(await maker.page.isVisible('#backup-box'), false, 'the backup leaves the screen once locked');
    const stored = await maker.page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
    assert.ok(!stored.includes(makerSecret), 'the secret is not in the browser\'s storage');
    assert.ok(!stored.includes(backupText.split(':')[1]), 'nor the backup');
    assert.match(stored, /cross-chain-swap:offer:/, 'only the offer note');
    assert.match(await maker.page.textContent('#swap-box'), /You are the maker/);
    assert.deepEqual(maker.errors, []);

    // someone else (Carol) who got the link forwarded can't lock: the maker's coins go to Bob, not to her
    const other = await openPage(C, EC);
    await other.page.goto(`${offerLink}&steps=all`);
    await setNodes(other.page, null);
    await connect(other.page);
    await other.page.click('#open');
    await waitFor(other.page, 'swap-box', /not one of your connected wallets/);
    assert.equal(await other.page.locator('#actions button:text-is("Lock my side")').count(), 0);
    assert.deepEqual(other.errors, []);
    await other.page.close();

    // 2. the taker (Bob) opens the link, checks Alice's lock, locks 0.25 ETH for Alice
    const taker = await openPage(B, EB);
    await taker.page.goto(`${offerLink}&steps=all`);
    await setNodes(taker.page, null);
    await connect(taker.page);
    await taker.page.click('#open');
    await waitFor(taker.page, 'swap-box', /You are the taker/);
    assert.match(await taker.page.textContent('#swap-box'), /Maker gives 7 TKN/);
    assert.match(await taker.page.textContent('#swap-box'), /not a token this page knows/);
    await taker.page.click('#actions button:text-is("Lock my side")');
    await taker.page.click('#actions button:text-is("Lock my side")');
    await waitFor(taker.page, 'action-status', /tick the box first/);
    await taker.page.check('#risk-ok');
    await taker.page.click('#actions button:text-is("Lock my side")');
    await waitFor(taker.page, 'action-status', /again/);
    // AB-110: Alice's lock is not in a final block yet, so Bob can't lock for it yet; once it is, he can
    const ethLocked = await readEvmBalance(evm.url, NATIVE, E);
    await taker.page.click('#actions button:text-is("Lock my side")');
    await waitFor(taker.page, 'action-status', /not in a final block yet.*Nothing was sent/);
    assert.equal(await readEvmBalance(evm.url, NATIVE, E), ethLocked, 'nothing was locked');
    await finalKoinos(await kNow());
    await taker.page.click('#actions button:text-is("Lock my side")');
    await waitFor(taker.page, 'action-status', /again/);
    await taker.page.click('#actions button:text-is("Lock my side")');
    await waitFor(taker.page, 'action-status', /Done: your coins are locked/);
    const replyLink = await taker.page.textContent('#share-link');
    assert.match(replyLink, /taker=\d+/);
    assert.deepEqual(taker.errors, []);

    // a reply link that changes the terms (less ETH, or paid to the taker's own address) gets no Claim: the
    // maker's page trusts only the offer it saved, so the taker can't buy the secret for less
    const replied = new URL(replyLink);
    const real = decodeOffer(replied.searchParams.get('offer'));
    for (const fake of [{ want: { ...real.want, amount: '1' } }, { makerReceive: EB }, { want: { ...real.want, token: USDT } }]) {
      const u = new URL(replyLink);
      u.searchParams.set('offer', encodeOffer({ ...real, ...fake }));
      await maker.page.fill('#link', u.toString());
      await maker.page.click('#open');
      await waitFor(maker.page, 'swap-status', /changes the offer you made/);
      assert.equal(await maker.page.locator('#actions button:text-is("Claim")').count(), 0);
    }
    assert.match(await maker.page.textContent('#my-offers'), /Koinos local test chain lock \d+/);

    // 3. the maker comes back later (a new page: nothing in memory), opens the reply: no Claim until the backup is loaded
    const ethA = await readEvmBalance(evm.url, NATIVE, EA);
    const back = await openPage(A, EA);
    await back.page.goto(`${replyLink}&steps=all`);
    await setNodes(back.page, null);
    await connect(back.page);
    await back.page.click('#open');
    await waitFor(back.page, 'swap-box', /You are looking at this swap/);
    await waitFor(back.page, 'action-status', /load your swap backup/);
    assert.equal(await back.page.locator('#actions button:text-is("Claim")').count(), 0);
    await back.page.click('summary:has-text("load my swap backup")');
    await back.page.fill('#backup-text', 'koinos-swap-backup-1:broken');
    await back.page.click('#load-backup');
    await waitFor(back.page, 'backup-status', /broken/);
    await back.page.fill('#backup-text', backupText);
    await back.page.click('#load-backup');
    await waitFor(back.page, 'backup-status', /Swap backup loaded/);
    await waitFor(back.page, 'swap-box', /You are the maker/);
    await back.page.waitForSelector('#actions button:text-is("Claim")');
    await evm.later(1); // AB-110: Bob's lock is final once a later block is
    await back.page.check('#risk-ok');
    await back.page.click('#actions button:text-is("Claim")');
    await back.page.click('#actions button:text-is("Claim")');
    await waitFor(back.page, 'action-status', /Done: you got the coins/);
    assert.ok(!(await back.page.evaluate(() => JSON.stringify(Object.entries(localStorage)))).includes(makerSecret));
    assert.deepEqual(back.errors, []);
    await back.page.close();
    assert.ok((await readEvmBalance(evm.url, NATIVE, EA)) > ethA + E18 / 4n - E18 / 100n, 'Alice got 0.25 ETH (less gas)');

    // 4. the taker opens the reply again and claims the TKN with the now-public secret
    await taker.page.click('#open');
    await taker.page.waitForSelector('#actions button:text-is("Claim")');
    await taker.page.click('#actions button:text-is("Claim")');
    await taker.page.click('#actions button:text-is("Claim")');
    await waitFor(taker.page, 'action-status', /Done: the maker's coins went to/);
    assert.equal(await balance(TKN, B), tknB + 7n * E8);
    await taker.page.click('#open');
    await waitFor(taker.page, 'action-status', /The swap is complete/);
    assert.deepEqual(maker.errors, []);
    assert.deepEqual(taker.errors, []);

    // 5. the deploy section: a NEW Kondor account puts the Koinos contract on the chain, MetaMask the EVM one
    const fresh = await chain.newAccount({ koin: '500', token: '0' });
    keys[fresh.getAddress()] = fresh;
    const dep = await openPage([A, fresh.getAddress()], EA);
    await dep.page.goto(`${base}/cross-chain-swap/?steps=all`);
    await setNodes(dep.page, null);
    await dep.page.click('#connect-kondor');
    await waitFor(dep.page, 'kondor-status', /2 accounts shared/);
    await dep.page.click('#connect-evm');
    await waitFor(dep.page, 'evm-status', /Connected/);
    await dep.page.click('summary:has-text("Put the swap contract")');
    await dep.page.selectOption('#deploy-chain', 'koinos-local');
    await dep.page.selectOption('#koinos-wallet', A);
    await dep.page.selectOption('#deploy-account', A);
    await dep.page.check('#deploy-confirm');
    await dep.page.click('#deploy');
    await waitFor(dep.page, 'deploy-status', /NEW account, not your own wallet/);
    await dep.page.selectOption('#deploy-account', fresh.getAddress());
    await dep.page.click('#deploy');
    await waitFor(dep.page, 'deploy-status', /Done: the swap contract on Koinos local test chain is/);
    assert.equal(await dep.page.inputValue('#give-chain'), 'koinos-local');
    assert.equal(await dep.page.inputValue('#give-contract'), fresh.getAddress(), 'filled in for the side on that chain');
    assert.equal((await readKoinosHtlc({ nodeUrl, provider, address: fresh.getAddress() })).ok, true);
    await dep.page.selectOption('#want-chain', 'evm-31337');
    await dep.page.selectOption('#deploy-chain', 'evm-31337');
    await dep.page.click('#deploy');
    await waitFor(dep.page, 'deploy-status', /Done: the swap contract on EVM local test chain/);
    const newEvm = await dep.page.inputValue('#want-contract');
    assert.notEqual(newEvm.toLowerCase(), E.toLowerCase());
    assert.equal((await readEvmHtlc(evm.url, newEvm)).ok, true);
    assert.deepEqual(dep.errors, []);

    // 6. no Koinos side: ETH on one EVM chain for USDC on another, only MetaMask connected
    const press = async (page, label, done) => {
      for (let i = 0; i < 4; i += 1) {
        if (await page.isVisible('#risk-ok') && !(await page.isChecked('#risk-ok'))) await page.check('#risk-ok');
        await page.click(`#actions button:text-is("${label}")`);
        try {
          await waitFor(page, 'action-status', done);
          return;
        } catch {
          // the first press arms the button; press again
        }
      }
      throw new Error(`${label}: ${await page.textContent('#action-status')}`);
    };
    const m2 = await openPage([], EA);
    await m2.page.goto(`${base}/cross-chain-swap/?steps=all`);
    await setNodes(m2.page, [E, E2]);
    await m2.page.click('#connect-evm');
    await waitFor(m2.page, 'evm-status', /Connected/);
    await m2.page.selectOption('#give-chain', 'evm-31337');
    await m2.page.fill('#give-token', '');
    await m2.page.fill('#give-amount', '0.1');
    await m2.page.selectOption('#want-chain', 'evm-31338');
    await m2.page.fill('#want-token', USDC2);
    await m2.page.fill('#want-amount', '20');
    await m2.page.fill('#maker-receive', EA);
    await m2.page.fill('#taker-receive', EB);
    await m2.page.click('#make');
    await waitFor(m2.page, 'make-status', /Read the summary/);
    assert.match(await m2.page.textContent('#make-review'), /You lock 0\.1 ETH on EVM local test chain \(this computer\) now/);
    await m2.page.check('#backup-saved');
    await m2.page.click('#make');
    await waitFor(m2.page, 'make-status', /Done: your coins are locked/);
    const link2 = await m2.page.textContent('#share-link');
    const t2 = await openPage([], EB);
    await t2.page.goto(`${link2}&steps=all`);
    await setNodes(t2.page, null);
    await t2.page.click('#connect-evm');
    await waitFor(t2.page, 'evm-status', /Connected/);
    await t2.page.click('#open');
    await waitFor(t2.page, 'swap-box', /You are the taker/);
    await evm.later(1); // AB-110: Alice's lock is final once a later block is
    await press(t2.page, 'Lock my side', /Done: your coins are locked/);
    const reply2 = await t2.page.textContent('#share-link');
    const usdcA2 = await readEvmBalance(evm2.url, USDC2, EA);
    await m2.page.fill('#link', reply2);
    await m2.page.click('#open');
    await m2.page.waitForSelector('#actions button:text-is("Claim")');
    await evm2.later(1);
    await press(m2.page, 'Claim', /Done: you got the coins/);
    assert.equal(await readEvmBalance(evm2.url, USDC2, EA), usdcA2 + 20n * 10n ** 6n, 'Alice got 20 USDC on the second chain');
    const ethB2 = await readEvmBalance(evm.url, NATIVE, EB);
    await t2.page.click('#open');
    await t2.page.waitForSelector('#actions button:text-is("Claim")');
    await press(t2.page, 'Claim', /Done: the maker's coins went to/);
    assert.ok((await readEvmBalance(evm.url, NATIVE, EB)) > ethB2 + E18 / 10n - E18 / 100n, 'Bob got 0.1 ETH on the first chain (less gas)');
    assert.deepEqual(m2.errors, []);
    assert.deepEqual(t2.errors, []);

    // 7. a claim the block reverted, one whose block can't be read, and one sent to a node that goes dead: never "Done",
    // and the "press Claim again right away" warning always shows, because the secret may be public. (The browser gets
    // changed answers; on the chain the claim itself lands.)
    const claimNow = async (page, done) => { // the first press arms the button, the second opens the wallet
      if (await page.isVisible('#risk-ok') && !(await page.isChecked('#risk-ok'))) await page.check('#risk-ok');
      await page.click('#actions button:text-is("Claim")');
      await waitFor(page, 'action-status', /^Press "Claim" again/);
      await page.click('#actions button:text-is("Claim")');
      await waitFor(page, 'action-status', done).catch(async (e) => { throw new Error(`waiting for ${done}, the page said: ${await page.textContent('#action-status')}`, { cause: e }); });
    };
    for (const [answer, words] of [
      ['reverted', /It failed on chain, so nothing changed .*insufficient rc.* Your claim was sent, so your secret may be public now: press Claim again right away/],
      ['unreadable', /It was sent \(transaction 0x[0-9a-f]+\), but the result is not confirmed\. Claiming again is safe.*press Claim again right away/],
      ['dead', /It was sent \(transaction 0x[0-9a-f]+\), but the result is not confirmed\. Claiming again is safe.*press Claim again right away/],
    ]) {
      const secret = newSecret();
      const hashlock = await hashOf(secret);
      const rA = await sendEvm(EA, buildEvmLock(E, { receiver: EB, token: NATIVE, amount: E18 / 100n, hashlock, deadlineMs: (await evmNow(evm.url)) + 48 * HOUR }));
      const idA = lockIdFromReceipt(rA.receipt, E);
      const offer = checkOffer({
        v: 1, give: { chain: 'evm-31337', contract: E, token: NATIVE, amount: String(E18 / 100n) }, want: { chain: 'koinos-local', contract: H, token: KOIN, amount: String(E8) },
        makerReceive: A, takerReceive: EB, hashlock, makerLock: String(idA), makerDeadline: (await readEvmLock(evm.url, E, idA)).deadline,
      });
      const theirs = await sendKoinosAction({ provider, nodeUrl, signer: bob, htlc: H, action: 'lock', args: { sender: B, receiver: A, token: KOIN, amount: E8, hashlock, deadline: takerDeadline(offer.makerDeadline, await kNow()) } });
      await finalKoinos(theirs.lock.createdAt); // a first claim waits for a final block (AB-110)
      const p = await openPage(A, EA);
      await p.page.goto(`${base}/cross-chain-swap/?steps=all&offer=${encodeOffer(offer)}&taker=${theirs.lock.id}`);
      await setNodes(p.page, null);
      await connect(p.page);
      await p.page.click('#open');
      await waitFor(p.page, 'swap-box', /You are looking at this swap/);
      await p.page.click('summary:has-text("load my swap backup")');
      await p.page.fill('#backup-text', await encodeBackup({ secret, offer }));
      await p.page.click('#load-backup');
      await p.page.waitForSelector('#actions button:text-is("Claim")');
      let submitted = false;
      const nodeRoute = nodeUrl.replace(/\/?$/, '/**');
      await p.page.route(nodeRoute, async (route) => {
        const body = route.request().postData() ?? '';
        if (submitted && answer === 'dead') return route.abort();
        if (body.includes('chain.submit_transaction') && !body.includes('"broadcast":false')) submitted = true; // not the free test run
        if (!submitted || !body.includes('block_store.get_blocks_by_height') || !body.includes('"return_receipt":true')) return route.fallback();
        if (answer === 'unreadable') return route.abort();
        const response = await route.fetch();
        const json = await response.json();
        for (const b of json.result?.block_items ?? []) for (const x of b.receipt?.transaction_receipts ?? []) Object.assign(x, { reverted: true, logs: ['transaction reverted: insufficient rc'] });
        return route.fulfill({ response, json });
      });
      await claimNow(p.page, words);
      assert.ok(submitted, answer);
      assert.doesNotMatch(await p.page.textContent('#action-status'), /Done|Nothing was sent|Look it up|Check for it/, answer);
      assert.equal(await p.page.locator('#actions button:text-is("Claim")').count(), 1, 'Claim is still there to press again');
      // the next press: while the node is still dead the warning stays; once it answers, the claim is seen to have landed
      if (answer === 'dead') await claimNow(p.page, /You sent a claim for this swap before, so your secret may be public now: press Claim again right away/);
      await p.page.unroute(nodeRoute);
      await claimNow(p.page, /^Done: you got the coins at/);
      await p.page.close();
    }

    // 8. the maker's lock lands, then the node stops answering reads (or has not seen the lock yet): never "nothing was
    // sent, try again" (a second lock), and the page finds the lock again, also after a reload
    for (const answer of ['silent', 'behind']) {
      const countBefore = (await readKoinosHtlc({ nodeUrl, provider, address: H })).lockCount;
      const p = await openPage(A, EA);
      const url = `${base}/cross-chain-swap/?steps=all`;
      await p.page.goto(url);
      await setNodes(p.page);
      await connect(p.page);
      await p.page.selectOption('#give-chain', 'koinos-local');
      await p.page.fill('#give-token', KOIN);
      await p.page.fill('#give-amount', '1');
      await p.page.selectOption('#want-chain', 'evm-31337');
      await p.page.fill('#want-token', '');
      await p.page.fill('#want-amount', '0.01');
      await p.page.fill('#maker-receive', EA);
      await p.page.fill('#taker-receive', B);
      await p.page.click('#make');
      await waitFor(p.page, 'make-status', /Read the summary/);
      assert.equal(await p.page.locator('#my-offers li').count(), 0, 'nothing to look for before a lock is sent');
      const nodeRoute = nodeUrl.replace(/\/?$/, '/**');
      let submitted = false;
      let oldInfo = null;
      await p.page.route(nodeRoute, async (route) => {
        const body = route.request().postData() ?? '';
        if (body.includes('chain.submit_transaction') && !body.includes('"broadcast":false')) submitted = true;
        const info = body.includes('chain.read_contract') && body.includes(`"entry_point":${HTLC_ABI.methods.get_info.entry_point}`);
        if (!submitted) {
          if (!info) return route.fallback();
          const response = await route.fetch();
          oldInfo = await response.json();
          return route.fulfill({ response, json: oldInfo });
        }
        if (!body.includes('chain.read_contract')) return route.fallback();
        if (answer === 'silent') return route.abort();
        if (!info) return route.fallback();
        return route.fulfill({ json: { ...oldInfo, id: JSON.parse(body).id } });
      });
      await p.page.check('#backup-saved');
      await p.page.click('#make');
      await waitFor(p.page, 'make-status', /^Your lock was made \(transaction 0x[0-9a-f]+\), but its number could not be read back yet\. Don't send it again.*press "Look for my lock"/);
      assert.doesNotMatch(await p.page.textContent('#make-status'), /Nothing (new )?was sent|Try again/i);
      assert.equal(await p.page.isVisible('#backup-box'), true, 'the backup stays on the screen');
      assert.equal(await p.page.isVisible('#share-box'), false);
      // the same button never makes a second lock while the first one is not read back
      const backup = await p.page.textContent('#backup');
      await p.page.unroute(nodeRoute);
      await p.page.click('#make');
      await waitFor(p.page, 'make-status', /You sent a lock whose number is not known yet.*Look for my lock/);
      assert.equal(await p.page.textContent('#backup'), backup, 'the backup on the screen is still the one of that lock');
      // another page on this site changes the note's terms: the link must still ask for what the maker asked
      await p.page.evaluate(() => {
        for (const k of Object.keys(localStorage).filter((x) => x.startsWith('koinos-tools:cross-chain-swap:offer:'))) {
          const n = JSON.parse(localStorage.getItem(k));
          n.offer.want.amount = '1';
          localStorage.setItem(k, JSON.stringify(n));
        }
      });
      if (answer === 'behind') { // after a reload the page remembers the offer, without its secret
        await p.page.goto(url);
        await setNodes(p.page, null);
        await p.page.waitForFunction(() => document.querySelector('#koinos-wallet').value !== ''); // the site remembers the wallet
        await p.page.click('#my-offers button:text-is("Look for my lock")');
        await waitFor(p.page, 'swap-status', /^Found: lock \d+\. To get the offer link, load your swap backup/);
        assert.equal(await p.page.isVisible('#share-box'), false, 'no link from a note alone');
        assert.equal(await p.page.inputValue('#link'), '');
        assert.match(await p.page.textContent('#swap-box'), /You are looking at this swap.*Maker's lock \d+: locked/s, 'the lock itself is shown, for its refund');
        await p.page.click('summary:has-text("load my swap backup")');
        await p.page.fill('#backup-text', backup);
        await p.page.click('#load-backup');
        await waitFor(p.page, 'backup-status', /Swap backup loaded/);
      }
      await p.page.click('#my-offers button:text-is("Look for my lock")');
      await waitFor(p.page, 'swap-status', /^Found: your coins are locked \(lock \d+\)\. Send the offer link/);
      const found = decodeOffer(new URL(await p.page.textContent('#share-link')).searchParams.get('offer'));
      const lock = await readKoinosLock({ provider, address: H, id: found.makerLock });
      assert.equal(found.want.amount, String(E18 / 100n), 'the maker\'s own terms, not the changed note');
      assert.deepEqual([lock.sender, lock.receiver, lock.amount, lock.state, lock.hashlock], [A, B, E8, 1, found.hashlock]);
      assert.equal((await readKoinosHtlc({ nodeUrl, provider, address: H })).lockCount, countBefore + 1n, 'one lock, not two');
      assert.equal(await p.page.locator('#my-offers button:text-is("Look for my lock")').count(), 0);
      await p.page.close();
    }

    // 9. an offer whose lock can't be looked up holds back a second offer only until the person removes it (two presses)
    {
      const p = await openPage(A, EA);
      await p.page.goto(`${base}/cross-chain-swap/?steps=all`);
      const hashlock = await hashOf(newSecret());
      const never = { v: 1, give: { chain: 'koinos-local', contract: H, token: KOIN, amount: String(E8) }, want: { chain: 'evm-31337', contract: E, token: NATIVE, amount: '5' }, makerReceive: EA, takerReceive: B, hashlock };
      await p.page.evaluate(([h, offer]) => localStorage.setItem(`koinos-tools:cross-chain-swap:offer:${h}`, JSON.stringify({ offer, sent: true })), [hashlock, never]);
      await p.page.reload();
      assert.equal(await p.page.isVisible('#my-offers button:text-is("Remove")'), false, 'look first');
      await setNodes(p.page, null);
      await p.page.fill('#koinos-rpc', 'http://127.0.0.1:9'); // a node that is gone
      await connect(p.page);
      await p.page.click('#my-offers button:text-is("Look for my lock")');
      await p.page.waitForSelector('#my-offers button:text-is("Remove")');
      await p.page.fill('#koinos-rpc', nodeUrl);
      await p.page.click('#my-offers button:text-is("Look for my lock")');
      await waitFor(p.page, 'swap-status', /^No lock for this offer was found among the newest 200/);
      await p.page.click('#my-offers button:text-is("Remove")');
      await waitFor(p.page, 'swap-status', /Press Remove again/);
      await p.page.click('#my-offers button:text-is("Remove")');
      await waitFor(p.page, 'swap-status', /^Removed from this list/);
      assert.equal(await p.page.locator('#my-offers li').count(), 0);
      assert.equal(await p.page.evaluate((h) => localStorage.getItem(`koinos-tools:cross-chain-swap:offer:${h}`), hashlock), null);
      await p.page.close();
    }

    // a broken or tampered link is refused in plain words
    await taker.page.fill('#link', `${base}/cross-chain-swap/?offer=eyJ2IjoxfQ`);
    await taker.page.click('#open');
    await waitFor(taker.page, 'swap-status', /no give side|not a swap offer/);
  });
});
