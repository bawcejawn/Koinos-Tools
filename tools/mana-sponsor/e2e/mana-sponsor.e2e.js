// The Mana sponsor (Mana Station) on a real local chain in Docker: set up, free senders with a daily Mana limit,
// plans bought with a token (paid straight to the owner), big-upload tickets, and every refusal: not a sender,
// daily limit used up, token transfers, other contracts, calls to the station, too much Mana, the station's own
// floor, pause, its own key, other people's owner calls. Never touches mainnet.
// Not part of "npm test". Run it with:   npm run test:mana-sponsor   (needs Docker)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { fileURLToPath } from 'node:url';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { TOKEN_WASM } from '../../local-chain/src/assets.js';
import { FEE_TOKEN_ABI } from '../../escrow/e2e/contracts/fee-token/abi.js';
import { RELAY_ABI } from '../../escrow/e2e/contracts/relay/abi.js';
import { buildTestContract } from './build-test-contracts.js';
import {
  DEFAULT_PRICES, FEE_TO, MANA, SETUP_FEE, MANA_SPONSOR_ABI, feeOf, readFee, TEMPLATE, TEMPLATE_SHA256, buildBuyBigUpload, buildBuyPlan, buildOwnerOperation, checkRules,
  listSenders, priceFor, quoteBigUpload, quotePlan, readOpen, readOpenWallet, readSender, readStation, readTicket, sendStationOperations, setupStation, buildSetupOperations,
  sponsoredOptions, wouldPay, readPairs, checkPairs, PAIR_TEMPLATES,
  ENTRY,
} from '../src/sponsor.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import { VAULT_ABI } from './contracts/vault/abi.js';

const PROJECT = 'koinos-tools-mana-sponsor-test';
const RPC_PORT = 8720;
const WASM = new URL('../contract/build/mana-sponsor.wasm', import.meta.url);
const E8 = 10n ** 8n;
const RC = 50_000_000n;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url)); // 0.5 Mana: plenty for one small call on a local chain (checked below)

test('Mana sponsor on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build first: npm run build:mana-sponsor-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is the published template', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'mana-sponsor-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  await chain.installNameService(); // /4 checks its KOIN is the one the name service calls "koin"

  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const KOIN = chain.koin.getId();
  const TKN = chain.token.getId();

  const funded = async (koin = '100', token = '0') => {
    const s = await chain.newAccount({ koin, token });
    s.provider = provider;
    return s;
  };
  const fresh = () => new Signer({ privateKey: randomBytes(32), provider });
  const rcOf = async (who) => BigInt(await provider.getAccountRc(who));
  const tokenOf = async (who) => BigInt((await chain.token.functions.balanceOf({ owner: who })).result?.value ?? '0');

  const owner = await funded('200');
  const OWNER = owner.getAddress();
  const stationKey = await funded('600');
  const STATION = stationKey.getAddress();
  const rules = { max_rc: 2n * MANA, free_day_cap: 10n * MANA, keep_mana: 50n * MANA, sell_cap: 20n * MANA, big_cap: 300n * MANA, min_plan_mana: MANA, gift_day_cap: 10n * MANA };

  // The owner (or a buyer) signs from its own wallet.
  const ownerDoes = (kind, args, who = owner) => buildOwnerOperation(STATION, kind, args)
    .then((op) => sendStationOperations({ provider, signer: who, station: STATION, operations: [op], network: 'test' }));

  // A call the station pays for: payer = station, payee = sender. ops default to one harmless read call.
  const balanceCall = async (token = TKN, who = OWNER) => (await new Contract({ id: token, abi: utils.tokenAbi }).functions.balanceOf({ owner: who }, { onlyOperation: true })).operation;
  const sponsored = async (sender, { ops, rcLimit = RC, extraSigners = [] } = {}) => {
    const tx = new Transaction({ signer: sender, provider, options: sponsoredOptions({ station: STATION, sender: sender.getAddress(), rcLimit }) });
    for (const o of ops ?? [await balanceCall()]) await tx.pushOperation(o);
    for (const s of extraSigners) await s.signTransaction(tx.transaction);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };
  // A refusal must happen before the transaction gets into a block: the station pays nothing.
  const refused = async (promise, pattern = /authoriz/i) => {
    const before = await rcOf(STATION);
    await assert.rejects(promise, (e) => {
      assert.doesNotMatch(e.message, /^reverted/, 'it got into a block: the station paid');
      assert.match(e.message, pattern);
      return true;
    });
    assert.ok(await rcOf(STATION) >= before, 'the station paid nothing');
  };

  await t.test('limits are checked before anything is sent', () => {
    assert.throws(() => checkRules({ ...rules, max_rc: 0n }), /more than 0/);
    assert.throws(() => checkRules({ ...rules, max_rc: 1001n * MANA }), /at most 1,000/);
    assert.throws(() => checkRules({ ...rules, sell_cap: 2_000_000n * MANA }), /1,000,000/);
    assert.throws(() => checkRules({ ...rules, treasury: STATION }, { station: STATION }), /not the station/);
    assert.throws(() => sponsoredOptions({ station: STATION, sender: STATION, rcLimit: RC }), /Sender/);
  });

  const koinOf = async (who) => BigInt((await chain.koin.functions.balanceOf({ owner: who })).result?.value ?? '0');
  await t.test('set up is refused with a pretend KOIN (no set-up fee dodge) and without 50 KOIN for the fee', async () => {
    const fake = await funded('600');
    await assert.rejects(setupStation({ provider, nodeUrl, signer: fake, bytecode, settings: { koin: TKN, owner: OWNER, rules }, network: 'test' }), /chain's own KOIN|reverted/i);
    assert.equal(await koinOf(FEE_TO), 0n);
    // Enough for the upload's Mana, not for the fee as well.
    const poor = await funded('45');
    await assert.rejects(setupStation({ provider, nodeUrl, signer: poor, bytecode, settings: { koin: KOIN, owner: OWNER, rules }, network: 'test' }), /set-up fee|more KOIN|reverted|mana|rc/i);
    assert.equal(await koinOf(FEE_TO), 0n);
  });

  await t.test('set up: one transaction from the new account, read back as a proven, sealed station', async () => {
    const feeBefore = await koinOf(FEE_TO);
    const stationBefore = await koinOf(STATION);
    const r = await setupStation({ provider, nodeUrl, signer: stationKey, bytecode, settings: { koin: KOIN, owner: OWNER, rules }, network: 'test' });
    assert.equal(r.read.knownTemplate, TEMPLATE);
    assert.ok(r.read.sealed && r.read.proven);
    assert.equal(r.read.info.owner, OWNER);
    assert.equal(r.read.info.rules.maxRc, rules.max_rc);
    assert.deepEqual(r.read.prices, []);
    assert.equal(await koinOf(FEE_TO), feeBefore + SETUP_FEE, 'the 50 KOIN set-up fee reached Koinos Tools');
    assert.equal(await koinOf(STATION), stationBefore - SETUP_FEE, 'the fee came out of the station');
    t.diagnostic(`set up used ${(stationBefore - BigInt(await provider.getAccountRc(STATION)) - SETUP_FEE) / MANA} Mana (approx)`);
  });

  await t.test('the station\'s own key can do nothing now', async () => {
    const init = (await new Contract({ id: STATION, abi: MANA_SPONSOR_ABI }).functions.initialize({ koin: KOIN, owner: STATION, rules: { max_rc: '1' } }, { onlyOperation: true })).operation;
    const tx = new Transaction({ signer: stationKey, provider, options: { rcLimit: String(10n * MANA) } });
    await tx.pushOperation(init);
    await assert.rejects(tx.send(), /authoriz|already holds data|reverted/i);
    await assert.rejects(ownerDoes('withdraw', { to: OWNER, value: E8 }, stationKey), /authority|authoriz|reverted/i);
  });

  let FLAGGED = ''; // a station with an old permission, for the page test below
  await t.test('a station set up by hand after its address gave an allowance is never shown as proven (audit 2026-12-22)', async () => {
    const key = await funded('900', '10');
    const id = key.getAddress();
    FLAGGED = id;
    const sendOps = async (ops, rc = 10n) => {
      const tx = new Transaction({ signer: key, provider, options: { rcLimit: String(rc * MANA) } });
      for (const o of ops) await tx.pushOperation(o);
      const r = await tx.send();
      assert.ok(!r?.reverted, 'sent');
      await tx.wait('byBlock', 60_000);
    };
    // Before set-up, its key approves someone for a token (the local test KOIN has no approve; mainnet KOIN does, and
    // is always checked there); then the usual set-up, sent by hand.
    await sendOps([(await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: id, spender: OWNER, value: String(10n ** 12n) }, { onlyOperation: true })).operation]);
    await sendOps(await buildSetupOperations({ wallet: id, bytecode, settings: { koin: KOIN, owner: OWNER, rules } }), 300n);
    const read = await readStation({ provider, nodeUrl }, id);
    assert.equal(read.isStation, true);
    assert.equal(read.proven, false, 'not proven');
    assert.match(read.reason, new RegExp(`gave ${OWNER} permission to move its`));
    // Our own set-up refuses such an address before anything is sent.
    const other = await funded('600');
    const tx = new Transaction({ signer: other, provider, options: { rcLimit: String(10n * MANA) } });
    await tx.pushOperation((await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: other.getAddress(), spender: OWNER, value: '1' }, { onlyOperation: true })).operation);
    await tx.send(); await tx.wait('byBlock', 60_000);
    await assert.rejects(setupStation({ provider, nodeUrl, signer: other, bytecode, settings: { koin: KOIN, owner: OWNER, rules }, network: 'test' }), /allowance/);
    // The honest station still reads as proven, with no warning.
    const honest = await readStation({ provider, nodeUrl }, STATION);
    assert.ok(honest.proven, honest.reason);
    assert.equal(honest.allowanceWarning, '');
  });

  const S1 = fresh(); // a brand-new wallet: no KOIN, no Mana
  await t.test('only the owner adds senders', async () => {
    const stranger = await funded('20');
    await assert.rejects(ownerDoes('set_sender', { sender: S1.getAddress(), manaPerDay: 1n * MANA }, stranger), /authority|reverted/i);
    await ownerDoes('set_sender', { sender: S1.getAddress(), manaPerDay: 1n * MANA, label: 'first test' });
    const p = await readSender(provider, STATION, S1.getAddress());
    assert.equal(p.manaPerDay, 1n * MANA);
    assert.equal(p.paid, false);
    assert.equal(p.label, 'first test');
  });

  await t.test('a free sender with no KOIN sends; the station pays, up to the daily limit', async () => {
    assert.equal(await rcOf(S1.getAddress()), 0n);
    const before = await rcOf(STATION);
    await sponsored(S1);
    assert.ok(await rcOf(STATION) < before, 'the station paid');
    let p = await readSender(provider, STATION, S1.getAddress());
    assert.equal(p.usedToday, RC);
    assert.equal(p.txCount, 1n);
    const w = await wouldPay(provider, STATION, { sender: S1.getAddress(), rc: RC, contract: TKN, entryPoint: 0x5c721497 });
    assert.ok(w.ok);
    assert.equal(w.leftToday, 0n);
    await sponsored(S1);
    p = await readSender(provider, STATION, S1.getAddress());
    assert.equal(p.usedToday, 2n * RC);
    // 1 Mana a day is used up.
    await refused(sponsored(S1));
    const no = await wouldPay(provider, STATION, { sender: S1.getAddress(), rc: RC, contract: TKN, entryPoint: 0x5c721497 });
    assert.equal(no.ok, false);
    assert.match(no.reason, /used up/);
  });

  const S2 = fresh();
  await t.test('refusals: not a sender, transfers, other contracts, the station itself, too much Mana', async () => {
    await refused(sponsored(fresh()));
    await ownerDoes('set_sender', { sender: S2.getAddress(), manaPerDay: 5n * MANA, contracts: [TKN] });
    await sponsored(S2);
    const transfer = (await chain.token.functions.transfer({ from: S2.getAddress(), to: OWNER, value: '1' }, { onlyOperation: true })).operation;
    await refused(sponsored(S2, { ops: [transfer] }));
    await refused(sponsored(S2, { ops: [await balanceCall(KOIN)] })); // not on its list
    const self = (await new Contract({ id: STATION, abi: MANA_SPONSOR_ABI }).functions.get_prices({}, { onlyOperation: true })).operation;
    await refused(sponsored(S2, { ops: [self] }));
    await refused(sponsored(S2, { rcLimit: rules.max_rc + 1n }));
    await refused(sponsored(S2, { ops: await Promise.all(Array.from({ length: 11 }, () => balanceCall())) }));
    const reasons = await wouldPay(provider, STATION, { sender: S2.getAddress(), rc: RC, contract: KOIN, entryPoint: 0x5c721497 });
    assert.match(reasons.reason, /listed contracts/);
    // Someone else's key can't use S2's Mana (audit 3, Dec 19): the payee must sign.
    const usedBefore = (await readSender(provider, STATION, S2.getAddress())).usedToday;
    const sneaky = new Transaction({ signer: fresh(), provider, options: sponsoredOptions({ station: STATION, sender: S2.getAddress(), rcLimit: RC }) });
    await sneaky.pushOperation(await balanceCall());
    await refused(sneaky.send());
    assert.equal((await readSender(provider, STATION, S2.getAddress())).usedToday, usedBefore);
  });

  await t.test('a sender allowed transfers can send tokens on the station\'s Mana', async () => {
    const S3 = fresh();
    await chain.fund(S3.getAddress(), { koin: '0', token: '5' });
    await ownerDoes('set_sender', { sender: S3.getAddress(), manaPerDay: 2n * MANA, allowTransfers: true });
    const transfer = (await chain.token.functions.transfer({ from: S3.getAddress(), to: OWNER, value: '1' }, { onlyOperation: true })).operation;
    await sponsored(S3, { ops: [transfer] });
    assert.equal(await tokenOf(S3.getAddress()), 5n * E8 - 1n);
  });

  await t.test('free senders share the station\'s free Mana a day; the floor and pause stop everything', async () => {
    await ownerDoes('set_rules', { rules: { ...rules, free_day_cap: 0n } });
    await refused(sponsored(S2));
    await ownerDoes('set_rules', { rules: { ...rules, keep_mana: 10_000n * MANA } });
    await refused(sponsored(S2));
    await ownerDoes('set_rules', { rules });
    await ownerDoes('set_paused', { paused: true });
    await refused(sponsored(S2));
    assert.match((await wouldPay(provider, STATION, { sender: S2.getAddress(), rc: RC, contract: TKN, entryPoint: 0x5c721497 })).reason, /paused/);
    await ownerDoes('set_paused', { paused: false });
    await sponsored(S2);
  });

  const buyer = await funded('50', '100');
  const B = buyer.getAddress();
  const P = fresh(); // the app wallet the plan is for: no KOIN
  await t.test('prices: owner only; quotes use Carl\'s prices', async () => {
    const price = { token: TKN, ...DEFAULT_PRICES, max_per_purchase: 50n * E8 };
    await assert.rejects(ownerDoes('set_price', price, buyer), /authority|reverted/i);
    await ownerDoes('set_price', price);
    const read = await readStation({ provider, nodeUrl }, STATION);
    assert.equal(read.prices.length, 1);
    assert.equal(read.prices[0].price30d, 75_000_000n);
    const q = await quotePlan(provider, STATION, { sender: P.getAddress(), manaPerDay: 10n * MANA, days: 7, token: TKN });
    assert.ok(q.ok, q.reason);
    assert.equal(q.price, priceFor(10n * MANA, DEFAULT_PRICES.price_7d));
    assert.equal(q.price, 200_000n); // 10 Mana a day for 7 days at $0.20 per 1,000 Mana a day
    assert.match(q.terms, /No refunds/);
    assert.match((await quotePlan(provider, STATION, { sender: P.getAddress(), manaPerDay: 10n * MANA, days: 3, token: TKN })).reason, /1, 7 or 30/);
    assert.match((await quotePlan(provider, STATION, { sender: P.getAddress(), manaPerDay: 21n * MANA, days: 1, token: TKN })).reason, /sold out/);
    await ownerDoes('set_rules', { rules: { ...rules, min_plan_mana: 5n * MANA } });
    assert.match((await quotePlan(provider, STATION, { sender: P.getAddress(), manaPerDay: 2n * MANA, days: 1, token: TKN })).reason, /smallest plan/);
    await ownerDoes('set_rules', { rules });
  });

  await t.test('buying a plan: the sender must agree, the price goes straight to the owner (Koinos Tools\' 10% to its fee address), the station holds none', async () => {
    assert.deepEqual(await readFee(provider, STATION), { bps: 1000, to: FEE_TO, setupFee: SETUP_FEE });
    const q = await quotePlan(provider, STATION, { sender: P.getAddress(), manaPerDay: 10n * MANA, days: 7, token: TKN });
    const ops = await buildBuyPlan({ station: STATION, buyer: B, sender: P.getAddress(), manaPerDay: 10n * MANA, days: 7, token: TKN, price: q.price, label: 'my app' });
    // Without the sender's signature: refused.
    await assert.rejects(sendStationOperations({ provider, signer: buyer, station: STATION, operations: ops, payment: { token: TKN }, network: 'test' }), /authority|reverted/i);
    const ownerBefore = await tokenOf(OWNER);
    const feeBefore = await tokenOf(FEE_TO);
    // Buyer and sender both sign (the buyer pays the Mana for this purchase).
    const tx = new Transaction({ signer: buyer, provider, options: { payer: B, rcLimit: String(10n * MANA) } });
    for (const o of ops) await tx.pushOperation(o);
    await tx.prepare();
    await P.signTransaction(tx.transaction);
    await buyer.signTransaction(tx.transaction);
    const receipt = await provider.sendTransaction(tx.transaction, true).then((r) => r.receipt);
    assert.ok(!receipt.reverted, (receipt.logs || []).join('; '));
    await provider.wait(tx.transaction.id, 'byBlock', 60_000);
    const fee = feeOf(q.price);
    assert.ok(fee > 0n && fee === q.price / 10n, `10% of ${q.price}`);
    assert.equal(await tokenOf(FEE_TO), feeBefore + fee, 'Koinos Tools got its share');
    assert.equal(await tokenOf(OWNER), ownerBefore + q.price - fee, 'the owner got the rest');
    assert.equal(await tokenOf(STATION), 0n);
    const p = await readSender(provider, STATION, P.getAddress());
    assert.ok(p.paid);
    assert.equal(p.buyer, B);
    assert.equal(p.paidTotal, q.price);
    assert.ok(Math.abs(p.until - (Date.now() + 7 * 86_400_000)) < 15 * 60_000);
    const s = await readStation({ provider, nodeUrl }, STATION);
    assert.equal(s.info.sold, 10n * MANA);
    assert.deepEqual(s.info.paidSenders, [P.getAddress()]);
  });

  await t.test('a paid sender is not held by the free Mana a day', async () => {
    await ownerDoes('set_rules', { rules: { ...rules, free_day_cap: 0n } });
    await sponsored(P);
    await refused(sponsored(S2));
    await ownerDoes('set_rules', { rules });
  });

  await t.test('renewing adds days at the price then; a bigger plan waits; sold out and price guards hold', async () => {
    const before = await readSender(provider, STATION, P.getAddress());
    const q = await quotePlan(provider, STATION, { sender: P.getAddress(), manaPerDay: 10n * MANA, days: 1, token: TKN });
    assert.ok(q.ok, q.reason);
    assert.equal(q.until, before.until + 86_400_000);
    // The same wallet buys for itself (one signature).
    const self = await funded('20', '10');
    const sq = await quotePlan(provider, STATION, { sender: self.getAddress(), manaPerDay: 10n * MANA, days: 1, token: TKN });
    assert.ok(sq.ok, sq.reason);
    // Too low a max price: refused.
    const low = await buildBuyPlan({ station: STATION, buyer: self.getAddress(), sender: self.getAddress(), manaPerDay: 10n * MANA, days: 1, token: TKN, price: sq.price - 1n });
    await assert.rejects(sendStationOperations({ provider, signer: self, station: STATION, operations: low, payment: { token: TKN }, network: 'test' }), /price went up|reverted|payment/i);
    const ok = await buildBuyPlan({ station: STATION, buyer: self.getAddress(), sender: self.getAddress(), manaPerDay: 10n * MANA, days: 1, token: TKN, price: sq.price });
    await sendStationOperations({ provider, signer: self, station: STATION, operations: ok, payment: { token: TKN }, network: 'test' });
    // 20 Mana a day sold: nothing left.
    assert.match((await quotePlan(provider, STATION, { sender: fresh().getAddress(), manaPerDay: 1n * MANA, days: 1, token: TKN })).reason, /sold out/);
    assert.match((await quotePlan(provider, STATION, { sender: P.getAddress(), manaPerDay: 5n * MANA, days: 1, token: TKN })).reason, /wait until the plan ends/);
    // The owner can't turn a running paid plan into a free one.
    await assert.rejects(ownerDoes('set_sender', { sender: P.getAddress(), manaPerDay: 1n * MANA }), /paid plan|reverted/i);
  });

  await t.test('the sender can leave by itself; the owner can remove a plan, and its Mana a day is free to sell again', async () => {
    const leaver = await funded('20');
    await ownerDoes('set_sender', { sender: leaver.getAddress(), manaPerDay: 1n * MANA });
    await ownerDoes('remove_sender', { sender: leaver.getAddress() }, leaver);
    assert.equal((await readSender(provider, STATION, leaver.getAddress())).sender, '');
    await ownerDoes('remove_sender', { sender: P.getAddress() });
    await refused(sponsored(P));
    const s = await readStation({ provider, nodeUrl }, STATION);
    assert.equal(s.info.sold, 10n * MANA);
    const all = await listSenders(provider, STATION);
    assert.ok(all.some((p) => p.sender === S1.getAddress()) && all.some((p) => p.sender === S2.getAddress()));
    assert.ok(!all.some((p) => p.sender === P.getAddress()));
  });

  let U; // holds a big-upload ticket (used again below)
  await t.test('a station whose payments go to the fee address itself: the whole price arrives once, no split', async () => {
    await ownerDoes('set_rules', { rules: { ...rules, treasury: FEE_TO } });
    const self = await funded('20', '10');
    const q = await quotePlan(provider, STATION, { sender: self.getAddress(), manaPerDay: MANA, days: 1, token: TKN });
    assert.ok(q.ok, q.reason);
    const [feeBefore, ownerBefore] = [await tokenOf(FEE_TO), await tokenOf(OWNER)];
    const ops = await buildBuyPlan({ station: STATION, buyer: self.getAddress(), sender: self.getAddress(), manaPerDay: MANA, days: 1, token: TKN, price: q.price });
    await sendStationOperations({ provider, signer: self, station: STATION, operations: ops, payment: { token: TKN }, network: 'test' });
    assert.equal(await tokenOf(FEE_TO), feeBefore + q.price);
    assert.equal(await tokenOf(OWNER), ownerBefore);
    await ownerDoes('set_rules', { rules });
  });

  await t.test('big-upload ticket: pays only for the payee\'s own contract, up to what was bought', async () => {
    U = await funded('0'); // an account with no KOIN that will hold its own contract
    const q = await quoteBigUpload(provider, STATION, { payee: U.getAddress(), mana: 100n * MANA, token: TKN });
    assert.match(q.reason, /smallest|too big/);
    await ownerDoes('set_price', { token: TKN, ...DEFAULT_PRICES, big_min_mana: 50n * MANA, max_per_purchase: 50n * E8 });
    const q2 = await quoteBigUpload(provider, STATION, { payee: U.getAddress(), mana: 100n * MANA, token: TKN });
    assert.ok(q2.ok, q2.reason);
    assert.equal(q2.price, 500_000n); // 100 Mana at $0.05 per 1,000 = $0.005
    const ops = await buildBuyBigUpload({ station: STATION, buyer: B, payee: U.getAddress(), mana: 100n * MANA, token: TKN, price: q2.price });
    const [ownerBefore, feeBefore] = [await tokenOf(OWNER), await tokenOf(FEE_TO)];
    const tx = new Transaction({ signer: buyer, provider, options: { payer: B, rcLimit: String(10n * MANA) } });
    for (const o of ops) await tx.pushOperation(o);
    await tx.prepare();
    await U.signTransaction(tx.transaction);
    await buyer.signTransaction(tx.transaction);
    const receipt = (await provider.sendTransaction(tx.transaction, true)).receipt;
    assert.ok(!receipt.reverted);
    await provider.wait(tx.transaction.id, 'byBlock', 60_000);
    let ticket = await readTicket(provider, STATION, U.getAddress());
    assert.equal(ticket.remaining, 100n * MANA);
    // A ticket's price is split the same way: 10% to Koinos Tools, the rest to the owner.
    assert.equal(await tokenOf(FEE_TO), feeBefore + 50_000n);
    assert.equal(await tokenOf(OWNER), ownerBefore + 450_000n);
    // Upload U's own contract with the station paying (Mana limit over max_rc: the ticket pays).
    const code = readFileSync(TOKEN_WASM);
    const upload = { upload_contract: { contract_id: U.getAddress(), bytecode: utils.encodeBase64url(code), abi: '' } };
    const up = new Transaction({ signer: U, provider, options: sponsoredOptions({ station: STATION, sender: U.getAddress(), rcLimit: 60n * MANA }) });
    await up.pushOperation(upload);
    const r = await up.send();
    assert.ok(!r.reverted);
    await up.wait('byBlock', 60_000);
    ticket = await readTicket(provider, STATION, U.getAddress());
    assert.equal(ticket.remaining, 40n * MANA);
    // Someone else's key can't spend U's ticket (audit 3, Dec 19): the payee must sign.
    const sneaky = new Transaction({ signer: fresh(), provider, options: sponsoredOptions({ station: STATION, sender: U.getAddress(), rcLimit: 5n * MANA }) });
    await sneaky.pushOperation(await balanceCall(U.getAddress()));
    await refused(sneaky.send());
    assert.equal((await readTicket(provider, STATION, U.getAddress())).remaining, 40n * MANA);
    // More than what is left, or another contract: refused.
    const over = new Transaction({ signer: U, provider, options: sponsoredOptions({ station: STATION, sender: U.getAddress(), rcLimit: 41n * MANA }) });
    await over.pushOperation(upload);
    await refused(over.send());
    const other = new Transaction({ signer: U, provider, options: sponsoredOptions({ station: STATION, sender: U.getAddress(), rcLimit: 10n * MANA }) });
    await other.pushOperation({ upload_contract: { contract_id: OWNER, bytecode: utils.encodeBase64url(code), abi: '' } });
    await refused(other.send());
    // A small call to its own contract is paid by the ticket too (U has no plan).
    const own = new Transaction({ signer: U, provider, options: sponsoredOptions({ station: STATION, sender: U.getAddress(), rcLimit: RC }) });
    await own.pushOperation(await balanceCall(U.getAddress()));
    assert.ok(!(await own.send()).reverted);
    await own.wait('byBlock', 60_000);
    assert.equal((await readTicket(provider, STATION, U.getAddress())).remaining, 40n * MANA - RC);
    // Still running: can't be closed yet.
    await assert.rejects(ownerDoes('withdraw', { to: OWNER, value: 0n }), /more than 0/);
    const s = await readStation({ provider, nodeUrl }, STATION);
    assert.equal(s.info.bigOpen, 40n * MANA - RC);
  });

  await t.test('gifts: extra Mana a day for some days, on top of a plan or alone; owner only', async () => {
    const G = fresh();
    await assert.rejects(ownerDoes('gift_mana', { sender: G.getAddress(), manaPerDay: MANA, days: 7 }, buyer), /authority|reverted/i);
    await refused(sponsored(G));
    await ownerDoes('gift_mana', { sender: G.getAddress(), manaPerDay: MANA, days: 7 });
    let g = await readSender(provider, STATION, G.getAddress());
    assert.equal(g.giftPerDay, MANA);
    assert.ok(Math.abs(g.giftUntil - (Date.now() + 7 * 86_400_000)) < 15 * 60_000);
    await sponsored(G);
    await sponsored(G);
    await refused(sponsored(G)); // 1 Mana a day used
    // The same amount again adds days; 0 days ends it.
    await ownerDoes('gift_mana', { sender: G.getAddress(), manaPerDay: MANA, days: 14 });
    const longer = await readSender(provider, STATION, G.getAddress());
    assert.equal(longer.giftUntil, g.giftUntil + 14 * 86_400_000);
    await ownerDoes('gift_mana', { sender: G.getAddress(), days: 0 });
    g = await readSender(provider, STATION, G.getAddress());
    assert.equal(g.giftUntil, 0);
    assert.ok(!g.sender, 'a gift-only wallet leaves the list when its gift ends');
    // A gift on top of S1's free 1 Mana a day (used up earlier): 1 more today.
    await ownerDoes('gift_mana', { sender: S1.getAddress(), manaPerDay: MANA, days: 1 });
    await sponsored(S1);
    // Gifts have their own Mana a day: with no free Mana at all, a gift still works; past gift_day_cap it stops.
    const giftUsed = (await readStation({ provider, nodeUrl }, STATION)).info.giftUsed;
    assert.equal(giftUsed, 3n * RC); // G twice and S1's extra once today
    await ownerDoes('set_rules', { rules: { ...rules, free_day_cap: 0n, gift_day_cap: giftUsed + RC } });
    const G2 = fresh();
    await ownerDoes('gift_mana', { sender: G2.getAddress(), manaPerDay: MANA, days: 2 });
    await sponsored(G2);
    await refused(sponsored(G2));
    await ownerDoes('set_rules', { rules: { ...rules, gift_day_cap: 0n } });
    await ownerDoes('set_rules', { rules });
    await assert.rejects(ownerDoes('gift_mana', { sender: fresh().getAddress(), days: 0 }), /no gift to end|reverted/i);
    // A gift-only wallet can still buy a plan, and keeps its gift.
    await ownerDoes('gift_mana', { sender: G.getAddress(), manaPerDay: 2n * MANA, days: 3 });
    const q = await quotePlan(provider, STATION, { sender: G.getAddress(), manaPerDay: MANA, days: 1, token: TKN });
    assert.ok(q.ok, q.reason);
  });

  await t.test('a free wallet\'s gift still works when the station\'s free Mana for the day has run out', async () => {
    const F = fresh();
    await ownerDoes('set_sender', { sender: F.getAddress(), manaPerDay: MANA });
    await ownerDoes('gift_mana', { sender: F.getAddress(), manaPerDay: MANA, days: 1 });
    await ownerDoes('set_rules', { rules: { ...rules, free_day_cap: 0n } }); // the free Mana is all used
    await sponsored(F); // paid from the gift
    const f = await readSender(provider, STATION, F.getAddress());
    assert.equal(f.usedToday, RC);
    assert.equal(f.giftUsedToday, RC);
    await sponsored(F);
    // The gift (1 Mana) is used up now, and no free Mana is left: refused, and the reason says which.
    const no = await wouldPay(provider, STATION, { sender: F.getAddress(), rc: RC, contract: TKN, entryPoint: 0x5c721497 });
    assert.equal(no.ok, false);
    assert.match(no.reason, /free Mana for today is used up/);
    await refused(sponsored(F));
    await ownerDoes('set_rules', { rules });
    await sponsored(F); // free Mana again: its own 1 Mana a day
    assert.equal((await readSender(provider, STATION, F.getAddress())).giftUsedToday, 2n * RC);
  });

  await t.test('a wallet with a plan and a ticket: calls to its own contract the plan won\'t pay for go on the ticket', async () => {
    await ownerDoes('set_sender', { sender: U.getAddress(), manaPerDay: MANA, contracts: [TKN] });
    const before = (await readTicket(provider, STATION, U.getAddress())).remaining;
    const own = new Transaction({ signer: U, provider, options: sponsoredOptions({ station: STATION, sender: U.getAddress(), rcLimit: RC }) });
    await own.pushOperation(await balanceCall(U.getAddress()));
    assert.ok(!(await own.send()).reverted);
    await own.wait('byBlock', 60_000);
    assert.equal((await readTicket(provider, STATION, U.getAddress())).remaining, before - RC);
    assert.equal((await readSender(provider, STATION, U.getAddress())).usedToday, 0n, 'the plan paid nothing');
    await sponsored(U); // a call on its list: the plan pays
    assert.equal((await readSender(provider, STATION, U.getAddress())).usedToday, RC);
    assert.equal((await readTicket(provider, STATION, U.getAddress())).remaining, before - RC);
  });

  await t.test('the owner can\'t withdraw the Mana open tickets were paid for', async () => {
    const bigOpen = (await readStation({ provider, nodeUrl }, STATION)).info.bigOpen;
    assert.ok(bigOpen > 0n);
    const mana = await rcOf(STATION);
    await assert.rejects(ownerDoes('withdraw', { to: OWNER, value: mana - bigOpen / 2n }), /held for big-upload tickets|reverted/i);
  });

  await t.test('attack: a token that arrives short (1% fee) can\'t buy a plan', async () => {
    const key = await funded('100');
    const FEE = key.getAddress();
    const up = new Transaction({ signer: key, provider, options: { rcLimit: String(50n * MANA) } });
    await up.pushOperation({ upload_contract: { contract_id: FEE, bytecode: utils.encodeBase64url(buildTestContract('fee-token')), abi: JSON.stringify(FEE_TOKEN_ABI) } });
    assert.ok(!(await up.send()).reverted);
    await up.wait('byBlock', 60_000);
    const fee = new Contract({ id: FEE, abi: FEE_TOKEN_ABI, provider, signer: owner });
    const mint = await fee.functions.mint({ to: B, value: String(100n * E8) }, { rcLimit: String(5n * MANA) });
    await mint.transaction.wait('byBlock', 60_000);
    await ownerDoes('set_price', { token: FEE, ...DEFAULT_PRICES, max_per_purchase: 50n * E8 });
    const q = await quotePlan(provider, STATION, { sender: B, manaPerDay: MANA, days: 1, token: FEE });
    assert.ok(q.ok, q.reason);
    const [, buy] = await buildBuyPlan({ station: STATION, buyer: B, sender: B, manaPerDay: MANA, days: 1, token: FEE, price: q.price });
    const ownerBefore = BigInt((await fee.functions.balance_of({ owner: OWNER })).result?.value ?? '0');
    const tx = new Transaction({ signer: buyer, provider, options: { payer: B, rcLimit: String(10n * MANA) } });
    await tx.pushOperation(buy);
    await assert.rejects(tx.send().then((r) => { if (r?.reverted) throw new Error(`reverted: ${(r.logs || []).join('; ')}`); }), /did not arrive in full/);
    assert.equal(BigInt((await fee.functions.balance_of({ owner: OWNER })).result?.value ?? '0'), ownerBefore);
    assert.ok(!(await readSender(provider, STATION, B)).sender, 'no plan');
  });

  await t.test('attack: a contract calling the station\'s authorize inside a sponsored transaction counts nothing twice', async () => {
    const key = await funded('100');
    const RL = key.getAddress();
    const up = new Transaction({ signer: key, provider, options: { rcLimit: String(50n * MANA) } });
    await up.pushOperation({ upload_contract: { contract_id: RL, bytecode: utils.encodeBase64url(buildTestContract('relay')), abi: JSON.stringify(RELAY_ABI) } });
    assert.ok(!(await up.send()).reverted);
    await up.wait('byBlock', 60_000);
    const R = fresh();
    await ownerDoes('set_sender', { sender: R.getAddress(), manaPerDay: 5n * MANA });
    // authorize_arguments { type: transaction_application (1) }
    const args = utils.encodeBase64url(new Uint8Array([0x08, 0x01]));
    const call = (await new Contract({ id: RL, abi: RELAY_ABI }).functions.relay({ target: STATION, entry: 0x4a2dbd90, args }, { onlyOperation: true })).operation;
    // The chain itself refuses a contract calling authorize ("privileged"); if it ever allows it, the station still
    // says no (it answers only the chain's own ask). Either way the Mana is counted once, by the chain's ask.
    let outcome = 'went on';
    try { await sponsored(R, { ops: [call] }); } catch (e) { assert.match(e.message, /privileged|reverted/); outcome = e.message.slice(0, 120); }
    t.diagnostic(`contract calling authorize: ${outcome}`);
    await new Promise((ok) => setTimeout(ok, 3000));
    const r = await readSender(provider, STATION, R.getAddress());
    // Refused before a block (nothing counted, the station paid nothing) or counted once: never twice.
    if (outcome === 'went on') assert.equal(r.usedToday, RC, 'counted once, by the chain\'s own ask');
    else assert.equal(r.usedToday, 0n, 'refused before a block: nothing counted');
    await sponsored(R); // the sender still works after
    assert.equal((await readSender(provider, STATION, R.getAddress())).usedToday, r.usedToday + RC);
  });

  // ---------- open mode (template /3, Carl 2026-12-18) ----------
  const BALANCE_OF = 0x5c721497;
  const openRules = (o = {}) => ({
    on: true, walletDay: 1n * MANA, walletWeek: 0n, poolDay: 1_000n * MANA, hourPct: 0,
    targets: [{ contract: TKN }, { contract: KOIN, entryPoint: BALANCE_OF }], ...o,
  });
  const O1 = fresh(); // brand-new wallets: no KOIN, no Mana, never on the list
  const O2 = fresh();
  await t.test('open mode is off by default: an unknown wallet is refused, as before', async () => {
    const o = await readOpen(provider, STATION);
    assert.equal(o.on, false);
    await refused(sponsored(O1));
    const w = await wouldPay(provider, STATION, { sender: O1.getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF });
    assert.equal(w.ok, false);
    assert.match(w.reason, /not a sender/);
  });

  await t.test('open mode: only the owner turns it on; then any wallet is paid for, no sign-up, up to its Mana a day', async () => {
    const stranger = await funded('20');
    await assert.rejects(ownerDoes('set_open', openRules(), stranger), /authority|reverted/i);
    await ownerDoes('set_open', openRules());
    const o = await readOpen(provider, STATION);
    assert.ok(o.on);
    assert.equal(o.walletDay, 1n * MANA);
    assert.deepEqual(o.targets, [{ contract: TKN, entryPoint: 0 }, { contract: KOIN, entryPoint: BALANCE_OF }]);
    assert.equal(await rcOf(O1.getAddress()), 0n);
    const w = await wouldPay(provider, STATION, { sender: O1.getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF });
    assert.ok(w.ok, w.reason);
    assert.equal(w.kind, 'open');
    assert.equal(w.leftToday, 1n * MANA - RC);
    assert.equal(w.leftWeek, 1n * MANA - RC); // no weekly limit: the day is the tighter one
    const before = await rcOf(STATION);
    await sponsored(O1);
    assert.ok(await rcOf(STATION) < before, 'the station paid');
    await sponsored(O1, { ops: [await balanceCall(KOIN)] }); // KOIN, but only its balance_of method
    const mine = await readOpenWallet(provider, STATION, O1.getAddress());
    assert.equal(mine.usedDay, 2n * RC);
    assert.equal(mine.usedWeek, 2n * RC);
    assert.equal(mine.txCount, 2n);
    // 1 Mana a day is used up.
    await refused(sponsored(O1));
    assert.match((await wouldPay(provider, STATION, { sender: O1.getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF })).reason, /Mana for today is used up/);
    // Another wallet has its own day.
    await sponsored(O2);
    assert.equal((await readOpen(provider, STATION)).txCount, 3n);
  });

  await t.test('open mode refuses: other contracts and methods, token transfers, the station, too much Mana, another signer', async () => {
    const O3 = fresh();
    await chain.fund(O3.getAddress(), { koin: '0', token: '5' });
    const decimals = (await chain.koin.functions.decimals({}, { onlyOperation: true })).operation; // KOIN, not balance_of
    await refused(sponsored(O3, { ops: [decimals] }));
    assert.match((await wouldPay(provider, STATION, { sender: O3.getAddress(), rc: RC, contract: KOIN, entryPoint: decimals.call_contract.entry_point })).reason, /covered contracts/);
    const transfer = (await chain.token.functions.transfer({ from: O3.getAddress(), to: OWNER, value: '1' }, { onlyOperation: true })).operation;
    await refused(sponsored(O3, { ops: [transfer] }));
    assert.equal(await tokenOf(O3.getAddress()), 5n * E8);
    const self = (await new Contract({ id: STATION, abi: MANA_SPONSOR_ABI }).functions.get_prices({}, { onlyOperation: true })).operation;
    await refused(sponsored(O3, { ops: [self] }));
    await ownerDoes('set_open', openRules({ walletDay: 10n * MANA }));
    await refused(sponsored(O3, { rcLimit: rules.max_rc + 1n }));
    // The wallet it counts against must sign: someone else signing with O3 as payee is refused, though would_pay says yes.
    const other = fresh();
    assert.ok((await wouldPay(provider, STATION, { sender: O3.getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF })).ok);
    const tx = new Transaction({ signer: other, provider, options: sponsoredOptions({ station: STATION, sender: O3.getAddress(), rcLimit: RC }) });
    await tx.pushOperation(await balanceCall());
    await refused(tx.send());
    assert.equal((await readOpenWallet(provider, STATION, O3.getAddress())).txCount, 0n, 'nothing counted');
    // The station's own floor and pause still stop open wallets.
    await ownerDoes('set_rules', { rules: { ...rules, keep_mana: 10_000n * MANA } });
    await refused(sponsored(O3));
    await ownerDoes('set_rules', { rules });
    await ownerDoes('set_paused', { paused: true });
    await refused(sponsored(O3));
    await ownerDoes('set_paused', { paused: false });
    await sponsored(O3);
  });

  await t.test('open mode: the weekly limit, and new limits count from the next transaction', async () => {
    // O1 used 1 Mana this week. A 5-a-day, 1-a-week limit stops it; raising the week lets the next one through.
    await ownerDoes('set_open', openRules({ walletDay: 5n * MANA, walletWeek: 1n * MANA }));
    await refused(sponsored(O1));
    assert.match((await wouldPay(provider, STATION, { sender: O1.getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF })).reason, /this week is used up/);
    await ownerDoes('set_open', openRules({ walletDay: 5n * MANA, walletWeek: 2n * MANA }));
    const w = await wouldPay(provider, STATION, { sender: O1.getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF });
    assert.ok(w.ok, w.reason);
    assert.equal(w.leftWeek, 2n * MANA - 3n * RC);
    assert.equal(w.leftToday, 5n * MANA - 3n * RC);
    await sponsored(O1);
    assert.equal((await readOpenWallet(provider, STATION, O1.getAddress())).usedWeek, 3n * RC);
  });

  await t.test('open mode: all open wallets share the pool a day, and the hourly pace', async () => {
    const used = (await readOpen(provider, STATION)).usedDay;
    await ownerDoes('set_open', openRules({ walletDay: 5n * MANA, poolDay: used + RC }));
    const O4 = fresh();
    await sponsored(O4);
    await refused(sponsored(fresh()));
    assert.match((await wouldPay(provider, STATION, { sender: fresh().getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF })).reason, /open Mana for today is used up/);
    // The hourly pace: set the hour's share to what open wallets used this hour plus 2 transactions.
    // (pool_day x hour_pct / 100 = hour cap; hour_pct 100 makes the hour cap the pool, so the pool is set just above.)
    const before = await readOpen(provider, STATION);
    const hourNow = Math.floor(Number((await provider.getHeadInfo()).head_block_time) / 3_600_000);
    const usedHour = before.hour === hourNow ? before.usedHour : 0n;
    const pool = 50n * (usedHour + 2n * RC); // 2% of it = usedHour + 2 RC
    await ownerDoes('set_open', openRules({ walletDay: 5n * MANA, poolDay: pool + before.usedDay, hourPct: 2 }));
    const cap = ((pool + before.usedDay) * 2n) / 100n;
    assert.ok(cap >= usedHour + 2n * RC);
    const H = [fresh(), fresh(), fresh()];
    await sponsored(H[0]);
    await sponsored(H[1]);
    const after = await readOpen(provider, STATION);
    if (after.hour === hourNow) { // (a new hour may start while the test runs: then the pace starts again, by design)
      assert.ok(after.usedHour <= cap);
      if (cap - after.usedHour < RC) {
        await refused(sponsored(H[2]));
        assert.match((await wouldPay(provider, STATION, { sender: H[2].getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF })).reason, /this hour is used up/);
      }
    }
    // A Mana limit bigger than what is left this hour is refused for the hour, whatever the hour.
    const h = await readOpen(provider, STATION);
    const left = cap - (h.hour === Math.floor(Number((await provider.getHeadInfo()).head_block_time) / 3_600_000) ? h.usedHour : 0n);
    if (left + 1n <= rules.max_rc && left + 1n <= 5n * MANA) {
      assert.match((await wouldPay(provider, STATION, { sender: H[2].getAddress(), rc: left + 1n, contract: TKN, entryPoint: BALANCE_OF })).reason, /this hour is used up/);
    }
  });

  await t.test('open mode: the owner blocks an abusive wallet; a wallet whose list Mana ran out today waits for tomorrow; removed wallets', async () => {
    await ownerDoes('set_open', openRules({ walletDay: 5n * MANA }));
    const X = fresh();
    await sponsored(X);
    const stranger = await funded('20');
    await assert.rejects(ownerDoes('set_open_block', { wallet: X.getAddress() }, stranger), /authority|reverted/i);
    await ownerDoes('set_open_block', { wallet: X.getAddress() });
    assert.equal((await readOpenWallet(provider, STATION, X.getAddress())).blocked, true);
    await refused(sponsored(X));
    assert.match((await wouldPay(provider, STATION, { sender: X.getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF })).reason, /stopped open play/);
    await ownerDoes('set_open_block', { wallet: X.getAddress(), blocked: false });
    await sponsored(X);
    // A free wallet that used its list Mana today, then was removed: no fresh open day until tomorrow.
    const L = fresh();
    await ownerDoes('set_sender', { sender: L.getAddress(), manaPerDay: 1n * MANA, until: 0 });
    await sponsored(L);
    await ownerDoes('set_sender', { sender: L.getAddress(), manaPerDay: 1n * MANA, until: Number((await provider.getHeadInfo()).head_block_time) + 3_000 });
    await new Promise((ok) => setTimeout(ok, 6_000)); // its free Mana ends
    const w = await wouldPay(provider, STATION, { sender: L.getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF });
    assert.equal(w.kind, 'open');
    assert.match(w.reason, /open play starts tomorrow/);
    await refused(sponsored(L));
    // A removed wallet that used nothing today is an open wallet at once.
    const R2 = fresh();
    await ownerDoes('set_sender', { sender: R2.getAddress(), manaPerDay: 1n * MANA });
    await ownerDoes('remove_sender', { sender: R2.getAddress() });
    await sponsored(R2);
    assert.equal((await readOpenWallet(provider, STATION, R2.getAddress())).txCount, 1n);
    // A wallet removed after using list Mana today carries that use into open play: no second allowance.
    const Q = fresh();
    await ownerDoes('set_sender', { sender: Q.getAddress(), manaPerDay: 1n * MANA });
    await sponsored(Q);
    await ownerDoes('remove_sender', { sender: Q.getAddress() });
    assert.equal((await readOpenWallet(provider, STATION, Q.getAddress())).usedDay, RC);
    const q = await wouldPay(provider, STATION, { sender: Q.getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF });
    assert.ok(q.ok, q.reason);
    assert.equal(q.leftToday, 5n * MANA - 2n * RC);
  });

  await t.test('open mode leaves wallets on the list alone, and turning it off is today\'s behaviour again', async () => {
    await ownerDoes('set_open', openRules({ walletDay: 5n * MANA }));
    // S2 is on the list with only TKN: open mode covers KOIN balance_of, but S2 keeps its own list.
    const s2 = await wouldPay(provider, STATION, { sender: S2.getAddress(), rc: RC, contract: KOIN, entryPoint: BALANCE_OF });
    assert.equal(s2.kind, 'sender');
    assert.match(s2.reason, /listed contracts/);
    await refused(sponsored(S2, { ops: [await balanceCall(KOIN)] }));
    await ownerDoes('set_open', { on: false });
    await refused(sponsored(O2));
    assert.match((await wouldPay(provider, STATION, { sender: O2.getAddress(), rc: RC, contract: TKN, entryPoint: BALANCE_OF })).reason, /not a sender/);
    await sponsored(S2); // the list still works
  });

  await t.test('practice of Carl\'s mainnet set-up: upgrade wallet, KOIN in, open mode with Knode\'s numbers, a guest wallet plays', async () => {
    const carlKey = await funded('300');
    const upgrader = fresh().getAddress(); // stands in for Carl's separate upgrade-only Kondor account
    const r = await setupStation({ provider, nodeUrl, signer: carlKey, bytecode, settings: { koin: KOIN, owner: OWNER, rules, upgrader }, network: 'test' });
    assert.ok(r.read.proven && r.read.sealed);
    assert.equal(r.read.upgrade.upgrader, upgrader);
    assert.equal(r.read.upgrade.sealed, false);
    const station = carlKey.getAddress();
    const does = (kind, args) => buildOwnerOperation(station, kind, args)
      .then((op) => sendStationOperations({ provider, signer: owner, station, operations: [op], network: 'test' }));
    await does('set_open', { on: true, walletDay: 60n * MANA, walletWeek: 420n * MANA, poolDay: 20_000n * MANA, hourPct: 10, targets: [{ contract: TKN }] });
    const o = await readOpen(provider, station);
    assert.deepEqual([o.walletDay, o.walletWeek, o.poolDay, o.hourPct], [60n * MANA, 420n * MANA, 20_000n * MANA, 10]);
    const guest = fresh(); // a brand-new guest wallet: no KOIN, never registered
    const w = await wouldPay(provider, station, { sender: guest.getAddress(), rc: RC, contract: TKN, entryPoint: 0x5c721497 });
    assert.ok(w.ok && w.kind === 'open', w.reason);
    const tx = new Transaction({ signer: guest, provider, options: sponsoredOptions({ station, sender: guest.getAddress(), rcLimit: RC }) });
    await tx.pushOperation(await balanceCall());
    const receipt = await tx.send();
    assert.ok(!receipt.reverted);
    await tx.wait('byBlock', 60_000);
    assert.equal((await readOpenWallet(provider, station, guest.getAddress())).usedDay, RC);
  });

  // ---------- paired approvals (template /5, Carl 2026-12-20: staking with free Mana, "rock solid") ----------
  await t.test('paired approvals: a free stake (approve + deposit) is paid for; every other shape of approve is refused', async () => {
    const vaultKey = fresh();
    const VAULT = (await chain.deployContract(buildTestContract('vault'), VAULT_ABI)).getId();
    void vaultKey;
    const stationKey2 = await funded('300');
    const PS = stationKey2.getAddress();
    const setup = await setupStation({ provider, nodeUrl, signer: stationKey2, bytecode, settings: { koin: KOIN, owner: OWNER, rules }, network: 'test' });
    assert.ok(PAIR_TEMPLATES.includes(setup.read.knownTemplate));
    const does = (kind, args, who = owner) => buildOwnerOperation(PS, kind, args)
      .then((op) => sendStationOperations({ provider, signer: who, station: PS, operations: [op], network: 'test' }));
    const DEPOSIT = VAULT_ABI.methods.deposit_to.entry_point;
    const OTHER = VAULT_ABI.methods.deposit_other.entry_point;
    const BALANCE = 0x5c721497;
    // Open mode covers the vault's deposit only (and balanceOf on the token, for a harmless extra call).
    await does('set_open', { on: true, walletDay: 2n * MANA, walletWeek: 0n, poolDay: 100n * MANA, hourPct: 0, targets: [{ contract: VAULT, entryPoint: DEPOSIT }, { contract: VAULT, entryPoint: OTHER }, { contract: TKN, entryPoint: BALANCE }] });

    const approveOp = async (o) => (await new Contract({ id: o.token ?? TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: o.owner, spender: o.spender ?? VAULT, value: String(o.value) }, { onlyOperation: true })).operation;
    const depositOp = async (o) => (await new Contract({ id: VAULT, abi: VAULT_ABI }).functions[o.method ?? 'deposit_to']({ token: o.token ?? TKN, from: o.from, amount: String(o.amount), note: o.note ?? '' }, { onlyOperation: true })).operation;
    const raw = (contract, entry, bytes) => ({ call_contract: { contract_id: contract, entry_point: entry, args: utils.encodeBase64url(Uint8Array.from(bytes)) } });
    const send = async (signers, payee, ops, rcLimit = RC) => {
      const tx = new Transaction({ signer: signers[0], provider, options: sponsoredOptions({ station: PS, sender: payee, rcLimit }) });
      for (const o of ops) await tx.pushOperation(o);
      if (signers.length > 1) await tx.prepare();
      for (const s2 of signers.slice(1)) await s2.signTransaction(tx.transaction);
      const receipt = await tx.send();
      if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
      await tx.wait('byBlock', 60_000);
      return receipt;
    };
    const no = async (promise) => {
      promise.catch(() => {}); // checked below; stops an early refusal counting as unhandled
      const before = await rcOf(PS);
      await assert.rejects(promise, (e) => { assert.doesNotMatch(e.message, /^reverted/, 'it got into a block: the station paid'); return true; });
      assert.ok(await rcOf(PS) >= before, 'the station paid nothing');
    };
    const player = fresh(); // no KOIN, no Mana
    const P = player.getAddress();
    await chain.fund(P, { koin: '0', token: '50' });
    const victim = fresh();
    const V = victim.getAddress();
    await chain.fund(V, { koin: '0', token: '50' });
    // A real allowance read (koilib's token ABI has allowance); a failed read fails the test, never reads as 0.
    const tokenRead = new Contract({ id: TKN, abi: utils.tokenAbi, provider });
    assert.equal(typeof tokenRead.functions.allowance, 'function');
    const allowance = async (ownerA, spender) => BigInt((await tokenRead.functions.allowance({ owner: ownerA, spender })).result?.value ?? '0');
    // deposit_args: token (bytes), from (bytes), amount (uint64), note (string).
    const WIRES = [2, 2, 0, 2];
    const pairs = [{ token: TKN, spender: VAULT, entryPoint: DEPOSIT, amountField: 3, wires: WIRES }];

    // Before any pairs: a stake is refused (the station never pays for an approve by default).
    await no(send([player], P, [await approveOp({ owner: P, value: 5n * E8 }), await depositOp({ from: P, amount: 5n * E8 })]));

    // set_pairs: only the owner, and only well-formed lists (checked by the contract too, not just the page).
    await assert.rejects(does('set_pairs', { pairs }, await funded('20')), /authority|reverted|authoriz/i);
    assert.throws(() => checkPairs([{ ...pairs[0], spender: PS }], { station: PS }), /never the station/);
    assert.throws(() => checkPairs([{ ...pairs[0], entryPoint: 0x74e21680 }]), /not a transfer, approve or burn/);
    assert.throws(() => checkPairs([{ ...pairs[0], amountField: 0 }]), /uint64 field of the layout/);
    assert.throws(() => checkPairs([{ ...pairs[0], amountField: 4 }]), /uint64 field of the layout/);
    assert.throws(() => checkPairs([{ ...pairs[0], wires: [] }]), /argument layout/);
    assert.throws(() => checkPairs([{ ...pairs[0], wires: [2, 2, 0, 3] }]), /argument layout/);
    assert.throws(() => checkPairs([pairs[0], pairs[0]]), /listed twice/);
    assert.throws(() => checkPairs(Array.from({ length: 9 }, (_, k) => ({ ...pairs[0], entryPoint: k + 1 }))), /at most 8/);
    const direct = async (rulesArg) => {
      const op = (await new Contract({ id: PS, abi: MANA_SPONSOR_ABI }).functions.set_pairs({ rules: rulesArg }, { onlyOperation: true })).operation;
      return sendStationOperations({ provider, signer: owner, station: PS, operations: [op], network: 'test' });
    };
    const W = '0x02020002';
    const badAddr = utils.encodeBase58(Uint8Array.from([...utils.decodeBase58(VAULT)].map((b, k) => (k === 24 ? b ^ 1 : b)))); // checksum wrong
    for (const bad of [
      [{ token: TKN, spender: PS, entry_point: DEPOSIT, amount_field: 3, wires: W }],
      [{ token: TKN, spender: VAULT, entry_point: 0x74e21680, amount_field: 3, wires: W }],
      [{ token: TKN, spender: VAULT, entry_point: 0x27f576ca, amount_field: 3, wires: W }],
      [{ token: TKN, spender: VAULT, entry_point: 0, amount_field: 3, wires: W }],
      [{ token: TKN, spender: VAULT, entry_point: DEPOSIT, amount_field: 0, wires: W }],
      [{ token: TKN, spender: VAULT, entry_point: DEPOSIT, amount_field: 4, wires: W }],     // the amount on a text field
      [{ token: TKN, spender: VAULT, entry_point: DEPOSIT, amount_field: 5, wires: W }],     // past the layout
      [{ token: TKN, spender: VAULT, entry_point: DEPOSIT, amount_field: 3 }],              // no layout
      [{ token: TKN, spender: VAULT, entry_point: DEPOSIT, amount_field: 3, wires: '0x02020003' }], // wire type 3
      [{ token: TKN, spender: VAULT, entry_point: DEPOSIT, amount_field: 3, wires: `0x${'00'.repeat(33)}` }], // 33 fields
      [{ token: TKN, spender: TKN, entry_point: DEPOSIT, amount_field: 3, wires: W }],
      [{ token: TKN, spender: VAULT, entry_point: DEPOSIT, amount_field: 3, wires: W }, { token: TKN, spender: VAULT, entry_point: DEPOSIT, amount_field: 3, wires: '0x020200' }],
    ]) await assert.rejects(direct(bad), /paired|station|listed twice|reverted/i);
    assert.deepEqual(await readPairs(provider, PS), []);
    await does('set_pairs', { pairs });
    assert.deepEqual(await readPairs(provider, PS), pairs);

    // would_pay knows the pair.
    const wp = (o) => wouldPay(provider, PS, { sender: P, rc: RC, contract: TKN, entryPoint: 0x74e21680, pair: { contract: VAULT, entryPoint: o.entry ?? DEPOSIT, amount: o.amount ?? 5n * E8 } });
    assert.ok((await wp({})).ok, (await wp({})).reason);
    assert.equal((await wp({ entry: OTHER })).ok, false);
    assert.equal((await wp({ amount: 0n })).ok, false, 'nothing approved: no');
    assert.equal((await wouldPay(provider, PS, { sender: P, rc: RC, contract: TKN, entryPoint: 0x74e21680 })).ok, false, 'a bare approve: no');

    // The free stake: a wallet with no KOIN approves the vault and deposits in one transaction, the station pays.
    const vaultBefore = await chain.balanceOf(chain.token, VAULT);
    await send([player], P, [await approveOp({ owner: P, value: 5n * E8 }), await depositOp({ from: P, amount: 5n * E8 })]);
    assert.equal(await chain.balanceOf(chain.token, VAULT), vaultBefore + 5n * E8, 'the stake arrived');
    assert.equal(await allowance(P, VAULT), 0n, 'no allowance left over');
    assert.equal((await readOpenWallet(provider, PS, P)).usedDay, RC, 'counted against the player\'s free Mana');

    // Every other shape is refused before it gets into a block (the station pays nothing).
    const A = (o = {}) => approveOp({ owner: P, value: 5n * E8, ...o });
    const D = (o = {}) => depositOp({ from: P, amount: 5n * E8, ...o });
    await no(send([player], P, [await A()]));                                                     // approve alone
    await no(send([player], P, [await A(), await D({ amount: 4n * E8 })]));                       // amounts differ
    await no(send([player], P, [await A({ value: 4n * E8 }), await D()]));                        // amounts differ, the other way
    await no(send([player], P, [await A({ spender: OWNER }), await D()]));                         // approves someone else
    await no(send([player], P, [await A(), await D({ method: 'deposit_other' })]));              // a method not paired
    await no(send([player], P, [await A({ token: KOIN }), await D({ token: KOIN })]));             // a token not paired
    await no(send([player], P, [await D(), await A()]));                                          // wrong order
    await no(send([player], P, [await A(), await balanceCall(TKN, P), await D()]));               // not right before
    await no(send([player], P, [await A({ value: E8 }), await D({ amount: E8 }), await A({ value: E8 }), await D({ amount: E8 })])); // two approves
    await no(send([player], P, [await A({ value: 0n }), await D({ amount: 0n })]));               // nothing approved
    await no(send([player], P, [await A({ owner: V }), await D({ from: V })]));                    // someone else's tokens (not signed by them)
    await no(send([player, victim], P, [await A({ owner: V }), await D({ from: V })]));            // even signed by both: owner must be the payee
    await no(send([player], V, [await A({ owner: V }), await D({ from: V })]));                    // payee is the victim, who did not sign
    const transfer = (await new Contract({ id: TKN, abi: utils.tokenAbi }).functions.transfer({ from: P, to: VAULT, value: String(5n * E8) }, { onlyOperation: true })).operation;
    await no(send([player], P, [transfer, await D()]));                                           // a transfer: never
    // Hand-made arguments: the amount twice (last one wins in most readers), an extra field, cut short, a group.
    const key = (field, wire) => [(field << 3) | wire];
    const varint = (n) => { const out = []; let v = BigInt(n); while (v >= 0x80n) { out.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; } out.push(Number(v)); return out; };
    const addr = (a) => [...utils.decodeBase58(a)];
    const lenField = (field, bytes) => [...key(field, 2), bytes.length, ...bytes];
    const approveBytes = (extra = []) => [...lenField(1, addr(P)), ...lenField(2, addr(VAULT)), ...key(3, 0), ...varint(5n * E8), ...extra];
    const depositBytes = (amountParts) => [...lenField(1, addr(TKN)), ...lenField(2, addr(P)), ...amountParts];
    const amt = (n) => [...key(3, 0), ...varint(n)];
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, depositBytes([...amt(5n * E8), ...amt(E8)]))]));
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, depositBytes([...amt(E8), ...amt(5n * E8)]))]));
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes(lenField(4, addr(OWNER)))), raw(VAULT, DEPOSIT, depositBytes(amt(5n * E8)))])); // extra approve field
    await no(send([player], P, [raw(TKN, 0x74e21680, [...lenField(1, addr(P)), ...lenField(2, addr(VAULT)), ...key(3, 0), ...varint(5n * E8), ...key(3, 0), ...varint(1n)]), raw(VAULT, DEPOSIT, depositBytes(amt(1n)))])); // value twice
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, [...depositBytes(amt(5n * E8)), 0x1a])]));         // cut short
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, [...depositBytes(amt(5n * E8)), ...key(5, 3)])])); // a group
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, depositBytes([...key(3, 1), 0, 101, 205, 29, 0, 0, 0, 0]))])); // amount as fixed64
    // set_pairs with a typo in an address (koilib refuses it first, so the bytes are made by hand): the contract refuses too.
    const ruleBytes = (spender) => [...lenField(1, addr(TKN)), ...lenField(2, spender), ...key(3, 0), ...varint(DEPOSIT), ...key(4, 0), 3, ...lenField(5, WIRES)];
    const setPairsRaw = (spender) => sendStationOperations({ provider, signer: owner, station: PS, operations: [raw(PS, MANA_SPONSOR_ABI.methods.set_pairs.entry_point, lenField(1, ruleBytes(spender)))], network: 'test' });
    await assert.rejects(setPairsRaw([...utils.decodeBase58(badAddr)]), /checked|reverted/i);
    await setPairsRaw(addr(VAULT)); // the same bytes with the right address: accepted
    assert.deepEqual(await readPairs(provider, PS), pairs);
    // Reviewer's attack: a field the vault reads as text, sent as a varint, so a second amount hides in the next blob.
    // Our reader would see amount X once; the vault would read the note as 2 bytes and then amount Y. Refused: wrong wire type.
    const hidden = [...key(5, 2), 1 + varint(E8).length, ...key(3, 0), ...varint(E8)]; // a blob holding "amount = 1"
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, depositBytes([...amt(5n * E8), ...key(4, 0), 2, ...hidden]))]));
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, depositBytes([...amt(5n * E8), ...lenField(5, [1])]))])); // a field outside the layout
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, [...key(1, 0), 1, ...lenField(2, addr(P)), ...amt(5n * E8)])])); // token sent as a varint
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, depositBytes([...lenField(3, varint(5n * E8))]))])); // the amount as bytes
    const padded = [...varint(5n * E8).map((b) => b | 0x80), 0x00];                                // same number, not the shortest form
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, depositBytes([...key(3, 0), ...padded]))]));
    await no(send([player], P, [raw(TKN, 0x74e21680, [...lenField(1, addr(P)), ...lenField(2, addr(VAULT)), ...key(3, 0), ...padded]), raw(VAULT, DEPOSIT, depositBytes(amt(5n * E8)))])); // padded approve value
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, depositBytes([...key(3, 0), ...Array(10).fill(0xff), 0x01]))])); // an 11-byte varint
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, depositBytes([...key(3, 0), ...Array(9).fill(0xff), 0x02]))])); // over 64 bits
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, [...depositBytes(amt(5n * E8)), ...key(4, 2), 50, 1, 2])])); // a length past the end
    await no(send([player], P, [raw(TKN, 0x74e21680, approveBytes()), raw(VAULT, DEPOSIT, [0x00, 0x00, ...depositBytes(amt(5n * E8))])])); // field 0
    await no(send([player], P, [raw(TKN, 0x74e21680, [...lenField(1, addr(P).slice(1)), ...lenField(2, addr(VAULT)), ...amt(5n * E8)]), raw(VAULT, DEPOSIT, depositBytes(amt(5n * E8)))])); // a short owner

    // The same stake still works after all that, and the day's limit still holds (2 Mana a day, RC each).
    await send([player], P, [await A({ value: E8 }), await D({ amount: E8 })]);
    assert.equal(await chain.balanceOf(chain.token, VAULT), vaultBefore + 6n * E8);
    await no(send([player], P, [await A({ value: E8 }), await D({ amount: E8 })], 2n * MANA)); // over today's Mana

    // A wallet on the list (list mode) gets the same narrow pair, and only for its listed contracts.
    const listed = fresh();
    const L = listed.getAddress();
    await chain.fund(L, { koin: '0', token: '10' });
    await does('set_sender', { sender: L, manaPerDay: 2n * MANA, contracts: [TKN] });
    await no(send([listed], L, [await approveOp({ owner: L, value: E8 }), await depositOp({ from: L, amount: E8 })])); // the vault is not one of its contracts
    await does('set_sender', { sender: L, manaPerDay: 2n * MANA, contracts: [VAULT] });
    await send([listed], L, [await approveOp({ owner: L, value: E8 }), await depositOp({ from: L, amount: E8 })]);
    await no(send([listed], L, [await approveOp({ owner: L, value: E8 })])); // still no bare approve

    // Emptying the list turns it off again.
    await does('set_pairs', { pairs: [] });
    assert.deepEqual(await readPairs(provider, PS), []);
    const fresh2 = fresh();
    await chain.fund(fresh2.getAddress(), { koin: '0', token: '5' });
    const F2 = fresh2.getAddress();
    await no(send([fresh2], F2, [await approveOp({ owner: F2, value: E8 }), await depositOp({ from: F2, amount: E8 })]));
  });

  await t.test('the owner takes KOIN back out; nobody else can', async () => {
    const before = BigInt((await chain.koin.functions.balanceOf({ owner: OWNER })).result?.value ?? '0');
    await ownerDoes('withdraw', { to: OWNER, value: 10n * E8 });
    const after = BigInt((await chain.koin.functions.balanceOf({ owner: OWNER })).result?.value ?? '0');
    assert.ok(after > before + 9n * E8);
    await assert.rejects(ownerDoes('withdraw', { to: B, value: E8 }, buyer), /authority|reverted/i);
  });

  await t.test('the page in a real browser: owner gives a gift, a buyer buys a plan, a new station is set up (stand-in Kondor)', async () => {
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}/`;
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const shopper = await funded('20', '10');
    const newStation = await funded('300');
    const keys = Object.fromEntries([owner, shopper, newStation].map((k) => [k.getAddress(), k]));
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.exposeFunction('__testSign', async (address, txJson) => {
      const signer = keys[address];
      if (!signer) throw new Error(`no test key for ${address}`);
      return JSON.parse(JSON.stringify(await signer.signTransaction(JSON.parse(txJson))));
    });
    const accounts = JSON.stringify([['<b>Owner</b>', owner], ['Shopper', shopper], ['New station', newStation]].map(([name, k]) => ({ name, address: k.getAddress() })));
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

    await page.goto(`${base}mana-sponsor/?rpc=${encodeURIComponent(nodeUrl)}&koin=${KOIN}&station=${STATION}`);
    assert.equal(await page.locator('.tool-side h2').first().textContent(), 'What it is');
    await statusIs('look-status', /Station read/);
    // One page (Carl, 2026-12-19): the dashboard, then Get Mana open until the owner connects.
    assert.ok(await page.isVisible('#tank-mana'));
    assert.match(await page.textContent('#tank-mana'), /^\d{1,3}(,\d{3})*(\.\d{1,2})? Mana$/, 'an easy number, no long decimals');
    assert.ok(await page.isVisible('#panel-get') && await page.isHidden('#panel-run') && await page.isHidden('#panel-new'));
    assert.match(await page.textContent('#station-facts'), /Owner: /);
    assert.match(await page.textContent('#prices'), /1 day/);
    await page.click('#connect');
    await statusIs('wallet-status', /Connected: 3/);
    // Account names are text, never HTML.
    assert.equal(await page.locator('#wallet b').count(), 0);
    await page.selectOption('#wallet', OWNER);
    await page.waitForFunction(() => !document.getElementById('owner-tools').hidden);
    assert.ok(await page.isVisible('#panel-run') && await page.isHidden('#panel-get'), 'the owner lands on Run my station');
    await statusIs('senders', new RegExp(S1.getAddress()));

    // The owner gives 2 Mana a day for 1 week.
    const lucky = fresh().getAddress();
    await page.click('summary:has-text("Give Mana as a gift")');
    await page.fill('#g-address', lucky);
    await page.fill('#g-mana', '2');
    await page.fill('#g-count', '1');
    await page.selectOption('#g-unit', '7');
    await page.click('#g-save');
    await page.waitForFunction(() => !document.getElementById('review-box').hidden);
    assert.match(await page.textContent('#review-lines'), /2 Mana more a day, free, until \d{4}-\d\d-\d\d/);
    await page.click('#sign');
    await statusIs('status', /Done/);
    const gift = await readSender(provider, STATION, lucky);
    assert.equal(gift.giftPerDay, 2n * MANA);

    // The owner turns open mode on: 3 Mana a day, 10 a week for any wallet, 500 a day for all, TKN only.
    await page.click('summary:has-text("Open mode")');
    assert.equal(await page.isChecked('#op-on'), false);
    await page.check('#op-on');
    await page.fill('#op-day', '3');
    await page.fill('#op-week', '10');
    await page.fill('#op-pool', '500');
    await page.fill('#op-hour', '20');
    await page.fill('#op-targets', `${TKN}\nnot-an-address`);
    await page.click('#op-save');
    await statusIs('status', /not-an-address/);
    await page.fill('#op-targets', `${TKN}\n${KOIN} 0x5c721497`);
    await page.click('#op-save');
    await page.waitForFunction(() => !document.getElementById('review-box').hidden);
    const openReview = await page.textContent('#review-lines');
    assert.match(openReview, /ANY wallet is paid for, with no sign-up/);
    assert.match(openReview, /3 Mana a day, 10 Mana a week \(weeks start Monday 00:00 UTC\)/);
    assert.match(openReview, /500 Mana a day, at most 20% of that in one hour/);
    await page.click('#sign');
    await statusIs('status', /Done/);
    const opened = await readOpen(provider, STATION);
    assert.ok(opened.on);
    assert.equal(opened.walletWeek, 10n * MANA);
    assert.deepEqual(opened.targets, [{ contract: TKN, entryPoint: 0 }, { contract: KOIN, entryPoint: 0x5c721497 }]);
    await statusIs('station-facts', /Open mode: on\. Any wallet gets 3 Mana a day and 10 Mana a week/);
    assert.equal(await page.inputValue('#op-targets'), `${TKN}\n${KOIN} 0x5c721497`);

    // Free stakes job: a typo is caught on the page; a good line is reviewed, signed and read back on the card.
    await statusIs('station-facts', /Free stakes: off/);
    await page.click('summary:has-text("Free stakes")');
    assert.equal(await page.inputValue('#pr-list'), '');
    await page.fill('#pr-list', `${TKN} ${KOIN} 0x12345678`);
    await page.click('#pr-save');
    await statusIs('status', /should be: token address/);
    await page.fill('#pr-list', `${TKN} ${KOIN} 0x12345678 2 bytes,uint32`);
    await page.click('#pr-save');
    await statusIs('status', /the amount, must be a uint64/);
    await page.fill('#pr-list', `${TKN} ${KOIN} 0x12345678 3 bytes,bytes,uint64`);
    await page.click('#pr-save');
    await page.waitForFunction(() => !document.getElementById('review-box').hidden);
    assert.match(await page.textContent('#review-lines'), /ONLY when the very next call[\s\S]*0x12345678 with the amount in field 3, which the contract must read as a uint64 \(arguments: bytes,bytes,uint64\)/);
    await page.click('#sign');
    await statusIs('status', /Done/);
    assert.deepEqual(await readPairs(provider, STATION), [{ token: TKN, spender: KOIN, entryPoint: 0x12345678, amountField: 3, wires: [2, 2, 0] }]);
    await statusIs('station-facts', /Free stakes: the station also pays for an approval right before this call/);
    assert.equal(await page.inputValue('#pr-list'), `${TKN} ${KOIN} 0x12345678 3 bytes,bytes,uint64`);

    // Prices job: the payment token named on every price label as the owner pastes it.
    await page.click('summary:has-text("Prices")');
    const sym = (await chain.token.functions.symbol()).result.value;
    await page.fill('#p-token', TKN);
    await statusIs('p-token-name', new RegExp(`Buyers pay in ${sym} \\(8 decimals\\)`));
    assert.equal(await page.textContent('label[for="p-1d"] .p-unit'), sym);
    await page.fill('#p-token', 'nope');
    await statusIs('p-token-name', /not a Koinos address/);
    await page.fill('#p-token', '');
    await statusIs('p-token-name', /Paste the address/);

    // Use this station in your app: the prompt and code carry this station and its covered contracts.
    await page.click('summary:has-text("Use this station in your app")');
    const prompt = await page.textContent('#app-prompt');
    assert.match(prompt, new RegExp(`Mana Station address \\(a test network, not mainnet\\): ${STATION}`));
    assert.match(prompt, new RegExp(`- ${TKN} \\(any method\\)\\n- ${KOIN} \\(only method 0x5c721497\\)`));
    assert.match(await page.textContent('#app-snippet'), new RegExp(`const STATION = '${STATION}'`));
    // Will the station pay? Asked of the station itself, nothing sent.
    await page.click('summary:has-text("Will the station pay?")');
    const guestWallet = fresh().getAddress();
    await page.fill('#pc-wallet', guestWallet);
    await page.selectOption('#pc-target', '0');
    await page.click('#pc-check');
    await statusIs('pc-result', /Yes, through open mode \(free play\)\. After it, this wallet has 2 Mana left today, 9 Mana this week/);
    await page.selectOption('#pc-target', '1'); // KOIN, covered for balanceOf only: the method comes from the list
    await page.click('#pc-check');
    await statusIs('pc-result', /^✅ Yes/);
    await page.fill('#pc-method', '0x27f576ca'); // KOIN transfer: never paid for
    await page.click('#pc-check');
    await statusIs('pc-result', /^❌ No, the station would not pay/);
    await page.fill('#pc-method', '');
    await page.fill('#pc-contract', OWNER); // not a covered contract
    await page.click('#pc-check');
    await statusIs('pc-result', /^❌ No/);
    await page.fill('#pc-contract', '');
    await page.fill('#pc-mana', '5'); // more than the 3 a day it has
    await page.click('#pc-check');
    await statusIs('pc-result', /^❌ No/);
    await page.fill('#pc-mana', '1');

    // A shopper sees no owner tools, and buys 5 Mana a day for 1 day for their own wallet.
    await page.selectOption('#wallet', shopper.getAddress());
    await page.waitForFunction(() => document.getElementById('owner-tools').hidden);
    assert.ok(await page.isVisible('#panel-get'), 'everyone else lands on Get Mana');
    await statusIs('me', /not on the station/);
    await statusIs('me', /Open play: 0 Mana used of 3 Mana today/);
    // The answer first, then the ways to get Mana here, price cards, and the total as the person types.
    await statusIs('offer', /^Any wallet can use 3 Mana a day free here/);
    assert.ok(await page.isVisible('#offer'));
    assert.match(await page.textContent('#ways'), /Free play[\s\S]*A free spot[\s\S]*Buy a plan/);
    assert.ok(await page.isHidden('#prices-empty'));
    await page.fill('#plan-mana', '5');
    await page.selectOption('#plan-days', '1');
    await statusIs('plan-total-detail', /5 Mana a day for 1 day/);
    assert.match(await page.textContent('#plan-total'), /\d/);
    await page.click('.ms-chips [data-mana="50"]');
    await statusIs('plan-total-detail', /50 Mana a day for 1 day/);
    await page.fill('#plan-mana', '5');
    await statusIs('plan-total-detail', /5 Mana a day for 1 day/);
    await page.click('#plan-quote');
    await page.waitForFunction(() => !document.getElementById('review-box').hidden);
    assert.match(await page.textContent('#review-lines'), /No refunds/);
    assert.match(await page.textContent('#terms'), /No refunds and no auto-renew/);
    const ownerBefore = await tokenOf(OWNER);
    await page.click('#sign');
    await statusIs('status', /Done/);
    const plan = await readSender(provider, STATION, shopper.getAddress());
    assert.ok(plan.paid);
    assert.equal(plan.manaPerDay, 5n * MANA);
    assert.ok(await tokenOf(OWNER) > ownerBefore);
    await statusIs('me', /Plan: 5 Mana a day/);
    await statusIs('offer', /^Your wallet has 5 Mana a day here/);

    // A new station, set up from the page with the new account.
    await page.selectOption('#wallet', OWNER);
    await page.click('.path-tile[data-path="new"]');
    assert.equal(await page.getAttribute('.path-tile[data-path="new"]', 'aria-pressed'), 'true');
    assert.ok(await page.isVisible('#panel-new') && await page.isHidden('#panel-run') && await page.isHidden('#offer') && await page.isHidden('#station-card'));
    await page.waitForFunction(() => !document.getElementById('setup').disabled);
    await page.selectOption('#setup-account', newStation.getAddress());
    await page.fill('#setup-owner', OWNER);
    await page.click('#setup');
    await statusIs('setup-status', /Done: your station is at/);
    // The new station sells nothing yet: the page says so, Buy is off, and its owner gets a to-do list.
    await statusIs('look-status', /Station read/);
    assert.ok(await page.isVisible('#station-card'), 'the new station shows above');
    await statusIs('prices-empty-text', /not selling plans yet/);
    assert.equal(await page.isDisabled('#plan-quote'), true);
    assert.match(await page.textContent('#ways'), /not set prices/);
    assert.match(await page.textContent('#owner-todo'), /Set prices to sell plans/);
    const made = await readStation({ provider, nodeUrl }, newStation.getAddress());
    assert.ok(made.proven && made.sealed);
    assert.equal(made.info.owner, OWNER);

    // A price asked at one station and answered after another was opened never fills the box (review of PR 338): the
    // box would name the wrong shares, with Sign on.
    await page.selectOption('#wallet', shopper.getAddress());
    await page.fill('#station', STATION);
    await page.click('#look');
    await statusIs('look-status', /Station read/);
    await page.click('.path-tile[data-path="get"]');
    let release;
    const held = new Promise((done) => { release = done; });
    let asked = false;
    const holdQuote = async (route) => {
      if (route.request().postData()?.includes(`"entry_point":${ENTRY.quote_plan}`)) { asked = true; await held; }
      return route.fallback();
    };
    await page.route('**/*', holdQuote);
    await page.fill('#plan-mana', '5');
    await page.click('#plan-quote');
    for (let i = 0; i < 50 && !asked; i++) await new Promise((r) => { setTimeout(r, 100); });
    assert.ok(asked, 'the price was asked');
    await page.fill('#station', newStation.getAddress());
    await page.click('#look');
    await statusIs('look-status', /Station read/);
    release();
    await new Promise((r) => { setTimeout(r, 1500); });
    assert.ok(await page.isHidden('#review-box'), 'the last station\'s price is dropped');
    assert.equal(await page.isDisabled('#sign'), true);
    await page.unroute('**/*', holdQuote);
    // Not an address: the last station is gone from the page, and nothing says one is opening.
    await page.fill('#station', 'nope');
    await page.click('#look');
    await statusIs('look-status', /starts with 1/);
    assert.match(await page.textContent('#station-empty'), /No station open yet/);
    assert.ok(await page.isHidden('#offer') && await page.isHidden('#station-card'));

    // A flagged station (an old permission): nobody can use it; its owner can open it to Withdraw, and nothing else.
    assert.ok(FLAGGED, 'the flagged station was made above');
    await page.selectOption('#wallet', shopper.getAddress());
    await page.fill('#station', FLAGGED);
    await page.click('#look');
    await statusIs('look-status', /permission to move its/);
    await page.selectOption('#wallet', OWNER);
    await statusIs('station-notices', /You own it: this page lets you do one thing, Withdraw/);
    await page.click('.path-tile[data-path="run"]');
    const openJob = (id) => page.evaluate((i) => { document.getElementById(i).closest('details').open = true; }, id);
    await openJob('g-address');
    await page.fill('#g-address', fresh().getAddress());
    await page.fill('#g-mana', '1');
    await page.fill('#g-count', '1');
    await page.click('#g-save');
    await statusIs('status', /flagged/);
    assert.ok(await page.isHidden('#review-box'), 'no gift for a flagged station');
    const before = await koinOf(FLAGGED);
    await openJob('w-amount');
    await page.fill('#w-amount', '10');
    await page.fill('#w-to', OWNER);
    await page.click('#w-save');
    await page.waitForFunction(() => !document.getElementById('review-box').hidden);
    await page.click('#sign');
    await statusIs('status', /Done/);
    assert.equal(await koinOf(FLAGGED), before - 10n * E8, 'the owner took its KOIN out');
    assert.deepEqual(errors, []);
  });

  await t.test('the owner offers the station, the new owner accepts it; the old owner can do nothing', async () => {
    const next = await funded('20');
    const someone = await funded('20');
    await assert.rejects(ownerDoes('accept_owner', {}, someone), /not offered|reverted/i);
    await ownerDoes('set_owner', { owner: next.getAddress() });
    let offered = await readStation({ provider, nodeUrl }, STATION);
    assert.equal(offered.info.owner, OWNER, 'nothing changes until it is accepted');
    assert.equal(offered.info.offeredOwner, next.getAddress());
    await assert.rejects(ownerDoes('accept_owner', {}, someone), /authority|reverted/i);
    await ownerDoes('set_owner', { owner: '' }); // cancel
    offered = await readStation({ provider, nodeUrl }, STATION);
    assert.equal(offered.info.offeredOwner, '');
    await assert.rejects(ownerDoes('accept_owner', {}, next), /not offered|reverted/i);
    await ownerDoes('set_owner', { owner: next.getAddress() });
    await ownerDoes('accept_owner', {}, next);
    await assert.rejects(ownerDoes('set_paused', { paused: true }), /authority|reverted/i);
    await ownerDoes('set_paused', { paused: true }, next);
    const s = await readStation({ provider, nodeUrl }, STATION);
    assert.equal(s.info.owner, next.getAddress());
    assert.equal(s.info.paused, true);
  });
});
