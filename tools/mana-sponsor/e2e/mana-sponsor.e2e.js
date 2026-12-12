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
  DEFAULT_PRICES, MANA, MANA_SPONSOR_ABI, TEMPLATE, TEMPLATE_SHA256, buildBuyBigUpload, buildBuyPlan, buildOwnerOperation, checkRules,
  listSenders, priceFor, quoteBigUpload, quotePlan, readSender, readStation, readTicket, sendStationOperations, setupStation, sponsoredOptions,
  wouldPay,
} from '../src/sponsor.js';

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

  await t.test('set up: one transaction from the new account, read back as a proven, sealed station', async () => {
    const r = await setupStation({ provider, nodeUrl, signer: stationKey, bytecode, settings: { koin: KOIN, owner: OWNER, rules }, network: 'test' });
    assert.equal(r.read.knownTemplate, TEMPLATE);
    assert.ok(r.read.sealed && r.read.proven);
    assert.equal(r.read.info.owner, OWNER);
    assert.equal(r.read.info.rules.maxRc, rules.max_rc);
    assert.deepEqual(r.read.prices, []);
  });

  await t.test('the station\'s own key can do nothing now', async () => {
    const init = (await new Contract({ id: STATION, abi: MANA_SPONSOR_ABI }).functions.initialize({ koin: KOIN, owner: STATION, rules: { max_rc: '1' } }, { onlyOperation: true })).operation;
    const tx = new Transaction({ signer: stationKey, provider, options: { rcLimit: String(10n * MANA) } });
    await tx.pushOperation(init);
    await assert.rejects(tx.send(), /authoriz|already holds data|reverted/i);
    await assert.rejects(ownerDoes('withdraw', { to: OWNER, value: E8 }, stationKey), /authority|authoriz|reverted/i);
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

  await t.test('buying a plan: the sender must agree, the price goes straight to the owner, the station holds none', async () => {
    const q = await quotePlan(provider, STATION, { sender: P.getAddress(), manaPerDay: 10n * MANA, days: 7, token: TKN });
    const ops = await buildBuyPlan({ station: STATION, buyer: B, sender: P.getAddress(), manaPerDay: 10n * MANA, days: 7, token: TKN, price: q.price, label: 'my app' });
    // Without the sender's signature: refused.
    await assert.rejects(sendStationOperations({ provider, signer: buyer, station: STATION, operations: ops, payment: { token: TKN }, network: 'test' }), /authority|reverted/i);
    const ownerBefore = await tokenOf(OWNER);
    // Buyer and sender both sign (the buyer pays the Mana for this purchase).
    const tx = new Transaction({ signer: buyer, provider, options: { payer: B, rcLimit: String(10n * MANA) } });
    for (const o of ops) await tx.pushOperation(o);
    await tx.prepare();
    await P.signTransaction(tx.transaction);
    await buyer.signTransaction(tx.transaction);
    const receipt = await provider.sendTransaction(tx.transaction, true).then((r) => r.receipt);
    assert.ok(!receipt.reverted, (receipt.logs || []).join('; '));
    await provider.wait(tx.transaction.id, 'byBlock', 60_000);
    assert.equal(await tokenOf(OWNER), ownerBefore + q.price);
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
  await t.test('big-upload ticket: pays only for the payee\'s own contract, up to what was bought', async () => {
    U = await funded('0'); // an account with no KOIN that will hold its own contract
    const q = await quoteBigUpload(provider, STATION, { payee: U.getAddress(), mana: 100n * MANA, token: TKN });
    assert.match(q.reason, /smallest|too big/);
    await ownerDoes('set_price', { token: TKN, ...DEFAULT_PRICES, big_min_mana: 50n * MANA, max_per_purchase: 50n * E8 });
    const q2 = await quoteBigUpload(provider, STATION, { payee: U.getAddress(), mana: 100n * MANA, token: TKN });
    assert.ok(q2.ok, q2.reason);
    assert.equal(q2.price, 500_000n); // 100 Mana at $0.05 per 1,000 = $0.005
    const ops = await buildBuyBigUpload({ station: STATION, buyer: B, payee: U.getAddress(), mana: 100n * MANA, token: TKN, price: q2.price });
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

    await page.goto(`${base}mana-sponsor/?steps=all&rpc=${encodeURIComponent(nodeUrl)}&koin=${KOIN}&station=${STATION}`);
    assert.equal(await page.locator('h2').first().textContent(), 'What it is');
    await statusIs('look-status', /Station read/);
    assert.match(await page.textContent('#station-facts'), /Owner: /);
    assert.match(await page.textContent('#prices'), /1 day/);
    await page.click('#connect');
    await statusIs('wallet-status', /Connected: 3/);
    // Account names are text, never HTML.
    assert.equal(await page.locator('#wallet b').count(), 0);
    await page.selectOption('#wallet', OWNER);
    await page.waitForFunction(() => !document.getElementById('owner-tools').hidden);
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

    // A shopper sees no owner tools, and buys 5 Mana a day for 1 day for their own wallet.
    await page.selectOption('#wallet', shopper.getAddress());
    await page.waitForFunction(() => document.getElementById('owner-tools').hidden);
    await statusIs('me', /not on the station/);
    await page.fill('#plan-mana', '5');
    await page.selectOption('#plan-days', '1');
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

    // A new station, set up from the page with the new account.
    await page.selectOption('#wallet', OWNER);
    await page.waitForFunction(() => !document.getElementById('setup').disabled);
    await page.selectOption('#setup-account', newStation.getAddress());
    await page.fill('#setup-owner', OWNER);
    await page.click('#setup');
    await statusIs('setup-status', /Done: your station is at/);
    const made = await readStation({ provider, nodeUrl }, newStation.getAddress());
    assert.ok(made.proven && made.sealed);
    assert.equal(made.info.owner, OWNER);
    assert.deepEqual(errors, []);
  });

  await t.test('the owner hands the station over; the old owner can do nothing', async () => {
    const next = await funded('20');
    await ownerDoes('set_owner', { owner: next.getAddress() });
    await assert.rejects(ownerDoes('set_paused', { paused: true }), /authority|reverted/i);
    await ownerDoes('set_paused', { paused: true }, next);
    const s = await readStation({ provider, nodeUrl }, STATION);
    assert.equal(s.info.owner, next.getAddress());
    assert.equal(s.info.paused, true);
  });
});
