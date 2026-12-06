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
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import { REENTER_WALLET_ABI } from '../../escrow/e2e/contracts/reenter-wallet/abi.js';
import { FEE_TOKEN_ABI } from '../../escrow/e2e/contracts/fee-token/abi.js';
import { RELAY_ABI } from '../../escrow/e2e/contracts/relay/abi.js';
import { HTLC_ABI } from '../src/abi.js';
import { EVM, KOINOS } from '../src/chains.js';
import {
  NATIVE, RUNTIME_CODE, buildEvmApprove, buildEvmClaim, buildEvmLock, buildEvmPayOut, buildEvmRefund, canReceive, evmNow, lockIdFromReceipt, readEvmBalance, readEvmHtlc,
  CLAIM_GAS, encodeFeeConfig, readEvmFee, readEvmFeeConfig, buildEvmSendFees, readEvmLock, readEvmToken, sendEvmTx,
} from '../src/evm.js';
import {
  TEMPLATE_SHA256, buildKoinosDeployOperations, deployKoinosHtlc, readKoinosHtlc, readKoinosLock, sendKoinosAction,
} from '../src/koinos.js';
import {
  checkMakerLock, checkOffer, checkTakerLock, decodeBackup, decodeOffer, encodeOffer, hashOf, newSecret, secretFromTakerLock, takerDeadline,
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
    assert.equal(RUNTIME_CODE[runtime], 'koinos-tools-htlc/3');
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
    E = await evm.deploy(EVM_DEPLOYER, `${evmBuild.bytecode}${encodeFeeConfig({})}`); // no fee: the amounts below stay exact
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
    E2 = await evm2.deploy(EVM_DEPLOYER, `${evmBuild.bytecode}${encodeFeeConfig({})}`);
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
    const done = await claimSwap({ chain: evmChain2, contract: E2, id: idB, secret, offer, url: evm2.url, wallet: walletFor2(EA), from: EA });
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
    const upload = await buildKoinosDeployOperations(H, bytecode);
    assert.notEqual(await raw(deployer, upload), 'ok');
    // the fees were set in the deploy transaction and can never be set again, not even with the contract key
    assert.notEqual(await raw(deployer, [upload[1]]), 'ok');
    const setFees = (await htlc(H).functions.set_fees({ fee_to: A, caps: [], set: true }, { onlyOperation: true })).operation;
    assert.notEqual(await raw(deployer, [setFees]), 'ok');
    assert.match(await raw(alice, [setFees]), /already set/);
  });

  await t.test('Koinos swap fee: 0.15% capped, sent to the fee address in the claim; set once, in the deploy transaction', async () => {
    const feeAccount = await chain.newAccount({ koin: '0', token: '0' });
    const FK = feeAccount.getAddress();
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const HF = key.getAddress();
    // caps: at most 0.01 tKOIN per lock; TKN has no cap
    await deployKoinosHtlc({ provider, nodeUrl, signer: key, bytecode, fee: { to: FK, caps: [[KOIN, 1_000_000n]] } });
    const h = await readKoinosHtlc({ nodeUrl, provider, address: HF });
    assert.equal(h.ok, true, h.reason);
    assert.equal(h.feeTo, FK);
    assert.equal(await koinosLib.readKoinosFee({ provider, address: HF, token: TKN, amount: 100n * E8 }), 15n * E8 / 100n, '0.15% of 100 TKN');
    assert.equal(await koinosLib.readKoinosFee({ provider, address: HF, token: KOIN, amount: 100n * E8 }), 1_000_000n, 'capped');
    assert.equal(await koinosLib.readKoinosFee({ provider, address: H, token: TKN, amount: 100n * E8 }), 0n, 'no fee address: no fee');
    // the fee address can't be a receiver
    await assert.rejects(sendKoinosAction({ provider, nodeUrl, signer: alice, htlc: HF, action: 'lock', args: { sender: A, receiver: FK, token: KOIN, amount: E8, hashlock: await hashOf(newSecret()), deadline: (await kNow()) + 3 * HOUR } }), /fee address can't be the receiver/);

    // a claim: Bob gets 100 TKN less 0.15 TKN, the fee address gets 0.15 TKN, in the same transaction
    const secret = newSecret();
    const l = await sendKoinosAction({ provider, nodeUrl, signer: alice, htlc: HF, action: 'lock', args: { sender: A, receiver: B, token: TKN, amount: 100n * E8, hashlock: await hashOf(secret), deadline: (await kNow()) + 3 * HOUR } });
    assert.equal(l.lock.fee, 15n * E8 / 100n);
    const tknB = await balance(TKN, B);
    const rc = await claimSwap({ chain: KOINOS['koinos-local'], contract: HF, id: l.lock.id, secret, secretPublic: true, provider, nodeUrl, signer: carol, koinos: koinosLib });
    // the fee adds a transfer, and here the fee address never held TKN (new storage costs the most): the claim must
    // still use well under the Mana it needs free
    t.diagnostic(`Koinos claim with a fee (new fee address) used ${rc.rcUsed} rc`);
    assert.ok(rc.rcUsed > 0n && rc.rcUsed * 2n < koinosLib.CLAIM_RC_MIN, `claim used ${rc.rcUsed} rc`);
    assert.equal(await balance(TKN, B), tknB + 100n * E8 - 15n * E8 / 100n);
    // the worst: a receiver that never held the token either
    const fresh = (await chain.newAccount({ koin: '0', token: '0' })).getAddress();
    const sw = newSecret();
    const lw = await sendKoinosAction({ provider, nodeUrl, signer: alice, htlc: HF, action: 'lock', args: { sender: A, receiver: fresh, token: TKN, amount: 10n * E8, hashlock: await hashOf(sw), deadline: (await kNow()) + 3 * HOUR } });
    const rw = await claimSwap({ chain: KOINOS['koinos-local'], contract: HF, id: lw.lock.id, secret: sw, secretPublic: true, provider, nodeUrl, signer: carol, koinos: koinosLib });
    t.diagnostic(`Koinos claim with a fee (new receiver) used ${rw.rcUsed} rc`);
    assert.ok(rw.rcUsed * 2n < koinosLib.CLAIM_RC_MIN, `claim used ${rw.rcUsed} rc`);
    assert.equal(await balance(TKN, fresh), 10n * E8 - 15n * E8 / 1000n);
    assert.equal(await balance(TKN, FK), 15n * E8 / 100n + 15n * E8 / 1000n, 'both claims\' fees');
    assert.equal(await balance(TKN, HF), 0n);
    // a capped KOIN lock
    const s2 = newSecret();
    const l2 = await sendKoinosAction({ provider, nodeUrl, signer: alice, htlc: HF, action: 'lock', args: { sender: A, receiver: B, token: KOIN, amount: 50n * E8, hashlock: await hashOf(s2), deadline: (await kNow()) + 3 * HOUR } });
    assert.equal(l2.lock.fee, 1_000_000n);
    await sendKoinosAction({ provider, nodeUrl, signer: carol, htlc: HF, action: 'claim', id: l2.lock.id, secret: s2 });
    assert.equal(await balance(KOIN, FK), 1_000_000n);
    // the fee address never sent anything
    const nonce = await provider.getNonce(FK).catch(() => 0);
    assert.equal(Number(nonce), 0);

    // a contract uploaded WITHOUT its fees in the same transaction takes no lock, and its own key can't pay for a later set-up
    const bare = await chain.newAccount({ koin: '500', token: '0' });
    bare.provider = provider;
    const X = bare.getAddress();
    const ops = await buildKoinosDeployOperations(X, bytecode);
    assert.equal(await raw(bare, [ops[0]]), 'ok');
    assert.match(await raw(alice, [await op(X, 'lock', { sender: A, receiver: B, token: KOIN, amount: String(E8), hashlock: `0x${await hashOf(newSecret())}`, deadline: String((await kNow()) + 2 * HOUR) })]), /not set up|reverted/);
    assert.notEqual(await raw(bare, [ops[1]]), 'ok');
  });

  await t.test('Koinos refund after the deadline (TEST ONLY build with a 1-second minimum): anyone, back to the sender', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const F = key.getAddress();
    const upload = { upload_contract: { contract_id: F, bytecode: utils.encodeBase64url(buildFastHtlc()), abi: JSON.stringify(HTLC_ABI), authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } };
    assert.equal(await raw(key, [upload, await op(F, 'set_fees', { fee_to: '', caps: [], set: true })]), 'ok');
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
    assert.equal(await raw(key, await buildKoinosDeployOperations(K, bytecode)), 'ok');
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
    assert.match(await reverted(evm.send(EB, buildEvmLock(E, { receiver: EA, token: FEE, amount: 10n ** 19n, hashlock, deadlineMs: t2 + 2 * HOUR }))), /full amount/);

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
      let hi = 1_000_000n;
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
    let why = '';
    try { await evm.raw('eth_call', [{ from: EC, to: E, data: slowData, gas: `0x${(hiSlow - 1n).toString(16)}` }, 'latest']); } catch (e) { why = String(e.message); }
    assert.match(why, /not enough gas/, 'one gas below the boundary, the contract\'s own check refuses: nothing runs out of gas after it');
    assert.equal(await reverted(evm.send(EC, { ...buildEvmClaim(E, id9, s9), gas: `0x${hiSlow.toString(16)}` })), 'ok');
    assert.equal((await readEvmLock(evm.url, E, id9)).state, 2);
  });

  await t.test('swap fee: 0.15% of each lock, capped per token, sent to the fee address in the claim (which never sends anything)', async () => {
    const { selector: sel } = await import('../src/evm.js');
    const FEE = evm.accounts[6].toLowerCase(); // the fee address: it only ever receives
    const nonceOf = async (a) => BigInt(await evm.raw('eth_getTransactionCount', [a, 'latest']));
    const FUSDC = await evm.deploy(EVM_DEPLOYER, T.FreezableToken);
    const addr = (a) => a.slice(2).toLowerCase().padStart(64, '0');
    const num = (v) => BigInt(v).toString(16).padStart(64, '0');
    const freeze = (who, on) => evm.send(EVM_DEPLOYER, { to: FUSDC, data: `${sel('freeze(address,bool)')}${addr(who)}${num(on ? 1 : 0)}` });
    await evm.send(EVM_DEPLOYER, { to: FUSDC, data: `0x40c10f19${addr(EB)}${num(10n ** 15n)}` });
    // caps: 0.001 ETH for the chain's coin, 15 USDC; the freezable token has no cap
    const EF = await evm.deploy(EVM_DEPLOYER, `${evmBuild.bytecode}${encodeFeeConfig({ to: FEE, caps: [[NATIVE, 10n ** 15n], [USDC, 15n * 10n ** 6n]] })}`);
    assert.equal((await readEvmHtlc(evm.url, EF)).template, 'koinos-tools-htlc/3');
    assert.equal((await readEvmFeeConfig(evm.url, EF)).to.toLowerCase(), FEE);
    assert.equal((await readEvmFeeConfig(evm.url, EF, USDC)).cap, 15n * 10n ** 6n);
    assert.equal(await readEvmFee(evm.url, EF, USDC, 100n * 10n ** 6n), 150_000n, '0.15% of 100 USDC');
    assert.equal(await readEvmFee(evm.url, EF, USDC, 100_000n * 10n ** 6n), 15n * 10n ** 6n, 'capped at 15 USDC');
    assert.equal(await readEvmFee(evm.url, EF, NATIVE, E18), 10n ** 15n, '0.0015 ETH capped at 0.001');
    assert.equal(await readEvmFee(evm.url, E, NATIVE, E18), 0n, 'a contract with no fee address charges nothing');
    const feeNonce = await nonceOf(FEE);
    const deadline = async () => (await evmNow(evm.url)) + 24 * HOUR;

    // the fee address can't be a lock's receiver
    assert.match(await reverted(evm.send(EB, buildEvmLock(EF, { receiver: FEE, token: NATIVE, amount: E18, hashlock: await hashOf(newSecret()), deadlineMs: await deadline() }))), /bad receiver/);

    // ETH: Alice gets 1 ETH less the capped fee; the fee goes to the fee address in the same claim
    const s1 = newSecret();
    const id1 = lockIdFromReceipt(await evm.send(EB, buildEvmLock(EF, { receiver: EA, token: NATIVE, amount: E18, hashlock: await hashOf(s1), deadlineMs: await deadline() })), EF);
    assert.equal((await readEvmLock(evm.url, EF, id1)).fee, 10n ** 15n);
    const [a1, f1] = [await readEvmBalance(evm.url, NATIVE, EA), await readEvmBalance(evm.url, NATIVE, FEE)];
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(EF, id1, s1))), 'ok');
    assert.equal(await readEvmBalance(evm.url, NATIVE, EA), a1 + E18 - 10n ** 15n);
    assert.equal(await readEvmBalance(evm.url, NATIVE, FEE), f1 + 10n ** 15n);
    assert.equal(await readEvmBalance(evm.url, NATIVE, EF), 0n);

    // USDC through the claim step: the payment check uses what Alice really gets
    const s2 = newSecret();
    await evm.send(EB, buildEvmApprove(USDC, EF, 200n * 10n ** 6n));
    const id2 = lockIdFromReceipt(await evm.send(EB, buildEvmLock(EF, { receiver: EA, token: USDC, amount: 200n * 10n ** 6n, hashlock: await hashOf(s2), deadlineMs: await deadline() })), EF);
    const [u1, uf1] = [await readEvmBalance(evm.url, USDC, EA), await readEvmBalance(evm.url, USDC, FEE)];
    const r2 = await claimSwap({ chain: evmChain, contract: EF, id: id2, secret: s2, secretPublic: true, url: evm.url, wallet: walletFor(EC), from: EC });
    assert.equal(r2.payout, 'paid');
    assert.equal(await readEvmBalance(evm.url, USDC, EA), u1 + 200n * 10n ** 6n - 300_000n);
    assert.equal(await readEvmBalance(evm.url, USDC, FEE), uf1 + 300_000n);

    // a refund pays no fee
    const s3 = newSecret();
    const t3 = (await evmNow(evm.url)) + 2 * HOUR;
    const id3 = lockIdFromReceipt(await evm.send(EB, buildEvmLock(EF, { receiver: EA, token: NATIVE, amount: E18, hashlock: await hashOf(s3), deadlineMs: t3 })), EF);
    await evm.later(2 * 3600 + 5);
    const b3 = await readEvmBalance(evm.url, NATIVE, EB);
    assert.equal(await reverted(evm.send(EC, buildEvmRefund(EF, id3))), 'ok');
    assert.equal(await readEvmBalance(evm.url, NATIVE, EB), b3 + E18, 'all of it back');

    // the fee address frozen: Alice is still paid, the fee waits, and anyone sends it on later; never elsewhere
    const s4 = newSecret();
    const amount = 1000n * 10n ** 6n;
    await evm.send(EB, buildEvmApprove(FUSDC, EF, amount));
    const id4 = lockIdFromReceipt(await evm.send(EB, buildEvmLock(EF, { receiver: EA, token: FUSDC, amount, hashlock: await hashOf(s4), deadlineMs: await deadline() })), EF);
    await freeze(FEE, true);
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(EF, id4, s4))), 'ok');
    assert.equal(await readEvmBalance(evm.url, FUSDC, EA), amount - 1_500_000n, 'Alice paid, less 0.15%');
    assert.equal((await readEvmLock(evm.url, EF, id4)).payout, 1);
    assert.equal((await readEvmFeeConfig(evm.url, EF, FUSDC)).owed, 1_500_000n);
    assert.match(await reverted(evm.send(EC, buildEvmSendFees(EF, FUSDC))), /token transfer failed/);
    await freeze(FEE, false);
    assert.equal(await reverted(evm.send(EC, buildEvmSendFees(EF, FUSDC))), 'ok', 'anyone (here Carol) sends it on');
    assert.equal(await readEvmBalance(evm.url, FUSDC, FEE), 1_500_000n);
    assert.equal((await readEvmFeeConfig(evm.url, EF, FUSDC)).owed, 0n);
    assert.match(await reverted(evm.send(EC, buildEvmSendFees(EF, FUSDC))), /no fees waiting/);

    // the receiver frozen: the payment waits; payOut later pays the amount less the fee, and the fee went at the claim
    const s5 = newSecret();
    await evm.send(EB, buildEvmApprove(FUSDC, EF, amount));
    const id5 = lockIdFromReceipt(await evm.send(EB, buildEvmLock(EF, { receiver: EA, token: FUSDC, amount, hashlock: await hashOf(s5), deadlineMs: await deadline() })), EF);
    await freeze(EA, true);
    const fa = await readEvmBalance(evm.url, FUSDC, EA);
    assert.equal(await reverted(evm.send(EC, buildEvmClaim(EF, id5, s5))), 'ok');
    assert.equal((await readEvmLock(evm.url, EF, id5)).payout, 2);
    assert.equal(await readEvmBalance(evm.url, FUSDC, FEE), 3_000_000n);
    await freeze(EA, false);
    assert.equal(await reverted(evm.send(EC, buildEvmPayOut(EF, id5))), 'ok');
    assert.equal(await readEvmBalance(evm.url, FUSDC, EA), fa + amount - 1_500_000n);
    assert.equal(await readEvmBalance(evm.url, FUSDC, EF), 0n, 'nothing left behind');

    assert.equal(await nonceOf(FEE), feeNonce, 'the fee address never sent a transaction');

    // the gas boundary with two payments, at their worst: a receiver AND a fee address that burn all their gas
    const GBr = await evm.deploy(EVM_DEPLOYER, T.GasBurner);
    const GBf = await evm.deploy(EVM_DEPLOYER, T.GasBurner);
    const EG = await evm.deploy(EVM_DEPLOYER, `${evmBuild.bytecode}${encodeFeeConfig({ to: GBf })}`);
    const s6 = newSecret();
    const id6 = lockIdFromReceipt(await evm.send(EB, buildEvmLock(EG, { receiver: GBr, token: NATIVE, amount: E18, hashlock: await hashOf(s6), deadlineMs: await deadline() })), EG);
    const data6 = buildEvmClaim(EG, id6, s6).data;
    const passes = async (g) => {
      try { await evm.raw('eth_call', [{ from: EC, to: EG, data: data6, gas: `0x${g.toString(16)}` }, 'latest']); return ''; } catch (e) { return String(e.message); }
    };
    let lo = 21_000n;
    let hi = BigInt(CLAIM_GAS);
    assert.equal(await passes(hi), '');
    while (hi - lo > 1n) { const mid = (lo + hi) / 2n; if (await passes(mid) === '') hi = mid; else lo = mid; }
    t.diagnostic(`lowest gas a claim with two gas-burning payments goes through with: ${hi}`);
    assert.ok(hi * 5n < BigInt(CLAIM_GAS) * 4n, `${hi} leaves less than 20% margin under CLAIM_GAS`);
    assert.match(await passes(hi - 1n), /not enough gas/, 'below the boundary the contract\'s own check refuses');
    assert.equal(await reverted(evm.send(EC, { ...buildEvmClaim(EG, id6, s6), gas: `0x${hi.toString(16)}` })), 'ok');
    const l6 = await readEvmLock(evm.url, EG, id6);
    assert.deepEqual([l6.state, l6.payout], [2, 2], 'claimed; the payment waits');
    assert.equal((await readEvmFeeConfig(evm.url, EG)).owed, 15n * 10n ** 14n, 'the fee is owed, not lost');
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
    await assert.rejects(claimSwap({ chain: evmChain, contract: E, id, secret, offer: hOffer, url: evm.url, wallet: counting, from: EA }), /less than 3 hours.*Nothing was sent/);
    // a contract with other code is refused before anything else
    await assert.rejects(claimSwap({ chain: evmChain, contract: USDC, id, secret, secretPublic: true, url: evm.url, wallet: counting, from: EA }), /not a swap contract/);
    assert.equal(asked, 0);
    // with the secret already public (a retry), claiming right away is allowed and pays
    const before = await readEvmBalance(evm.url, NATIVE, EA);
    const r = await claimSwap({ chain: evmChain, contract: E, id, secret, secretPublic: true, url: evm.url, wallet: walletFor(EC), from: EC });
    assert.equal(r.payout, 'paid');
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
    const waitFor = (page, id, re) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout: 120_000 });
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
    assert.equal(await maker.page.locator('h2').first().textContent(), 'What it is');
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
    await dep.page.fill('#deploy-fee-to', EC);
    await dep.page.fill('#deploy-fee-caps', `native 0.005\n${USDC} 15`);
    await dep.page.click('#deploy');
    await waitFor(dep.page, 'deploy-status', /Done: the swap contract on EVM local test chain/);
    const newEvm = await dep.page.inputValue('#want-contract');
    assert.notEqual(newEvm.toLowerCase(), E.toLowerCase());
    assert.equal((await readEvmHtlc(evm.url, newEvm)).ok, true);
    assert.equal((await readEvmFeeConfig(evm.url, newEvm)).to.toLowerCase(), EC);
    assert.equal((await readEvmFeeConfig(evm.url, newEvm, NATIVE)).cap, 5n * 10n ** 15n);
    assert.equal((await readEvmFeeConfig(evm.url, newEvm, USDC)).cap, 15n * 10n ** 6n, 'caps read with each token\'s decimals');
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
    // with the swap fee on both chains: 0.001 ETH cap on the first, 15 USDC cap on the second
    const FEEA = evm.accounts[7].toLowerCase();
    const EFa = await evm.deploy(EVM_DEPLOYER, `${evmBuild.bytecode}${encodeFeeConfig({ to: FEEA, caps: [[NATIVE, 10n ** 15n]] })}`);
    const EFb = await evm2.deploy(EVM_DEPLOYER, `${evmBuild.bytecode}${encodeFeeConfig({ to: FEEA, caps: [[USDC2, 15n * 10n ** 6n]] })}`);
    const m2 = await openPage([], EA);
    await m2.page.goto(`${base}/cross-chain-swap/?steps=all`);
    await setNodes(m2.page, [EFa, EFb]);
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
    assert.match(await m2.page.textContent('#make-review'), /You get 20 USDC, less the swap fee \(0\.15%, capped\) of 0\.03 USDC/);
    assert.match(await m2.page.textContent('#make-review'), /They get 0\.00015 ETH|They get 0\.09985 ETH/);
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
    await press(t2.page, 'Lock my side', /Done: your coins are locked/);
    const reply2 = await t2.page.textContent('#share-link');
    const usdcA2 = await readEvmBalance(evm2.url, USDC2, EA);
    await m2.page.fill('#link', reply2);
    await m2.page.click('#open');
    await m2.page.waitForSelector('#actions button:text-is("Claim")');
    await press(m2.page, 'Claim', /Done: you got the coins/);
    assert.equal(await readEvmBalance(evm2.url, USDC2, EA), usdcA2 + 20n * 10n ** 6n - 30_000n, 'Alice got 20 USDC less 0.15% on the second chain');
    assert.equal(await readEvmBalance(evm2.url, USDC2, FEEA), 30_000n, 'the fee went to the fee address');
    const ethB2 = await readEvmBalance(evm.url, NATIVE, EB);
    await t2.page.click('#open');
    await t2.page.waitForSelector('#actions button:text-is("Claim")');
    await press(t2.page, 'Claim', /Done: the maker's coins went to/);
    assert.ok((await readEvmBalance(evm.url, NATIVE, EB)) > ethB2 + E18 / 10n - E18 / 100n, 'Bob got 0.1 ETH less 0.15% on the first chain (less gas)');
    assert.equal(await readEvmBalance(evm.url, NATIVE, FEEA) - 10_000n * E18, 15n * 10n ** 13n, '0.15% of 0.1 ETH (under the cap)');
    assert.deepEqual(m2.errors, []);
    assert.deepEqual(t2.errors, []);

    // a broken or tampered link is refused in plain words
    await taker.page.fill('#link', `${base}/cross-chain-swap/?offer=eyJ2IjoxfQ`);
    await taker.page.click('#open');
    await waitFor(taker.page, 'swap-status', /no give side|not a swap offer/);
  });
});
