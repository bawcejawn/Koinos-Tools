// The fair sale on a real local chain in Docker: made and used through the same code the web page uses (set up,
// put the tokens in, buy, sell back, finish), the curve checked against the contract, every refusal it promises,
// the deploy key locked out, the end of a sale (with a TEST ONLY fast-clock build), attacks, and the page.
// Never touches mainnet. Not part of "npm test". Run it with:
//   npm run test:fair-sale   (needs Docker; builds the contract first)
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
import { REENTER_WALLET_ABI } from '../../escrow/e2e/contracts/reenter-wallet/abi.js';
import { FEE_TOKEN_ABI } from '../../escrow/e2e/contracts/fee-token/abi.js';
import { RELAY_ABI } from '../../escrow/e2e/contracts/relay/abi.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import { FAIR_SALE_ABI } from '../src/abi.js';
import { buildAttackContract, buildFastSale } from './build-test-contracts.js';
import {
  TEMPLATE_SHA256, buildBuyOperations, buildDeployOperations, buildFundOperations, buildSellOperations, deploySale, priceLimit, quoteBuy,
  quoteSell, readBought, readInfo, readSale, sendSaleAction, span,
} from '../src/sale.js';

const PROJECT = 'koinos-tools-fair-sale-test';
const RPC_PORT = 8500;
const WASM = new URL('../contract/build/fair-sale.wasm', import.meta.url);
const E8 = 10n ** 8n;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('fair sale on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:fair-sale-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the page offers', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'fair-sale-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info0 = await chain.start();
  assert.notEqual(info0.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const KOIN = info0.koin.address;
  const TKN = info0.testToken.address;

  const deployer = await chain.newAccount({ koin: '500', token: '0' });
  const S = deployer.getAddress();
  const alice = await chain.newAccount({ koin: '1000', token: '5000' });
  const bob = await chain.newAccount({ koin: '1000', token: '0' });
  const carol = await chain.newAccount({ koin: '1000', token: '0' });
  const A = alice.getAddress();
  const B = bob.getAddress();
  const C = carol.getAddress();
  for (const s of [deployer, alice, bob, carol]) s.provider = provider;

  const balance = async (token, who) => BigInt((await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: who })).result?.value ?? '0');
  const saleC = (address) => new Contract({ id: address, abi: FAIR_SALE_ABI, provider });
  const op = async (address, fn, args = {}) => (await saleC(address).functions[fn](args, { onlyOperation: true })).operation;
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
  const action = (signer, args) => sendSaleAction({ provider, nodeUrl, signer, sale: S, network: 'test', ...args });
  // 1,000 TKN in 10 steps, 0.01 KOIN per TKN rising to 0.1 KOIN; selling out raises 55 KOIN
  const rules = { name: 'Test sale', creator: A, saleToken: TKN, payToken: KOIN, amount: '1000', steps: '10', startPrice: '0.01', endPrice: '0.1', days: '7' };
  const initArgs = (over = {}) => ({ name: 'Raw', creator: A, sale_token: TKN, pay_token: KOIN, supply: String(100n * E8), steps: 10, start_price: String(E8 / 100n), end_price: String(E8 / 10n), start_delay_hours: 0, days: 1, ...over });
  // what the sale's KOIN balance held before trading (the deployer's Mana KOIN stays there by design)
  let manaKoin = 0n;
  const holds = async () => ({ koin: (await balance(KOIN, S)) - manaKoin, tkn: await balance(TKN, S) });

  await t.test('make a sale: refused for mainnet, changed code and bad rules, then done from a new account', async () => {
    await assert.rejects(deploySale({ provider, nodeUrl, signer: deployer, bytecode, network: 'mainnet', form: rules }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deploySale({ provider, nodeUrl, signer: deployer, bytecode: changed, network: 'test', form: rules }), /not a build published/);
    await assert.rejects(deploySale({ provider, nodeUrl, signer: deployer, bytecode, network: 'test', form: { ...rules, endPrice: '0.001' } }), /at least the start price/);
    await assert.rejects(deploySale({ provider, nodeUrl, signer: deployer, bytecode, network: 'test', form: { ...rules, creator: S } }), /your own wallet/);
    const steps = [];
    const d = await deploySale({ provider, nodeUrl, signer: deployer, bytecode, network: 'test', form: rules, onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(d.sale, S);
    t.diagnostic(`make a sale used ${d.rcUsed} rc`);
    const r = await readSale({ nodeUrl, provider, address: S });
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.info.state, 'waiting');
    assert.equal(r.info.supply, 1000n * E8);
    assert.equal(r.info.decimals, 8);
    assert.equal(r.info.raiseIfSoldOut, 55n * E8);
    assert.equal(r.info.raiseIfSoldOut, span(r.info, 0n, r.info.supply), 'the page math matches the contract');
    await assert.rejects(deploySale({ provider, nodeUrl, signer: deployer, bytecode, network: 'test', form: rules }), /already has a contract/);
    manaKoin = await balance(KOIN, S);
  });

  await t.test('set up runs once, only with the sale address\'s own signature, and refuses bad rules', async () => {
    assert.match(await raw(alice, [await op(S, 'initialize', initArgs())]), /already set up/);
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const [upload] = await buildDeployOperations(other.getAddress(), bytecode, initArgs());
    assert.equal(await raw(other, [upload]), 'ok');
    assert.match((await readSale({ nodeUrl, provider, address: other.getAddress() })).reason, /never set up/);
    assert.match(await raw(alice, [await op(other.getAddress(), 'initialize', initArgs())]), /own signature/);
    const third = await chain.newAccount({ koin: '500', token: '0' });
    third.provider = provider;
    for (const [bad, why] of [
      [{ steps: 0 }, /steps/], [{ steps: 101 }, /steps/], [{ supply: String(100n * E8 + 1n) }, /split evenly/], [{ supply: '0' }, /supply/],
      [{ start_price: '0' }, /prices/], [{ end_price: '1' }, /prices/], [{ steps: 1 }, /one step/], [{ pay_token: TKN }, /must differ/],
      [{ days: 0 }, /1 to 90/], [{ days: 91 }, /1 to 90/], [{ start_delay_hours: 169 }, /7 days/], [{ name: '' }, /name/],
      [{ start_price: '1', end_price: '1', supply: '10', steps: 10 }, /raise nothing/], [{ sale_token: third.getAddress() }, /sale token/],
    ]) {
      assert.match(await raw(third, await buildDeployOperations(third.getAddress(), bytecode, initArgs(bad))), why, JSON.stringify(bad));
    }
  });

  await t.test('a sale uploaded the unsafe way (key keeps its powers) is refused by the page code', async () => {
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const ops = await buildDeployOperations(other.getAddress(), bytecode, initArgs());
    ops[0].upload_contract.authorizes_transaction_application = false;
    assert.equal(await raw(other, ops), 'ok');
    assert.match((await readSale({ nodeUrl, provider, address: other.getAddress() })).reason, /safe way/);
  });

  await t.test('put the tokens in: only the creator, the exact supply, once', async () => {
    await assert.rejects(action(bob, { action: 'buy', amount: '1', limit: E8 }), /not put the tokens in/);
    await assert.rejects(action(bob, { action: 'fund' }), /Only the wallet named as the creator/);
    assert.match(await raw(bob, [await op(S, 'fund')]), /not signed by the creator/);
    const before = await balance(TKN, A);
    const r = await action(alice, { action: 'fund' });
    t.diagnostic(`fund (approve + fund) used ${r.rcUsed} rc`);
    assert.equal(r.info.state, 'open');
    assert.equal(await balance(TKN, A), before - 1000n * E8);
    assert.equal((await holds()).tkn, 1000n * E8);
    await assert.rejects(action(alice, { action: 'fund' }), /already in/);
    assert.match(await raw(alice, await buildFundOperations(S, { creator: A, saleToken: TKN, supply: 1000n * E8, approve: true })), /already in/);
  });

  // after every trade: the sale holds exactly the curve's value of what is sold, and the unsold tokens
  // and what each wallet may sell back (its record of tokens bought here) adds up to exactly what is sold
  const buyers = [A, B, C];
  const invariant = async () => {
    const info = await readInfo({ provider, address: S });
    assert.equal(info.reserve, span(info, 0n, info.sold), 'reserve = V(sold)');
    let records = 0n;
    for (const w of buyers) records += await readBought({ provider, address: S, account: w });
    assert.equal(records, info.sold, 'the buyers\' records add up to sold');
    assert.deepEqual(await holds(), { koin: info.reserve, tkn: info.supply - info.sold });
    return info;
  };

  await t.test('buy: pays the curve price (the same as the page works out), the price rises with sales', async () => {
    const q = await quoteBuy({ provider, address: S, amount: 150n * E8 });
    const info = await readInfo({ provider, address: S });
    assert.equal(q, span(info, 0n, 150n * E8));
    assert.equal(q, 100n * E8 / 100n + 50n * E8 * 2n / 100n, '100 TKN at 0.01 + 50 TKN at 0.02 = 2 KOIN');
    const koin = await balance(KOIN, B);
    const r = await action(bob, { action: 'buy', amount: '150', limit: priceLimit(q, 'buy') });
    t.diagnostic(`buy used ${r.rcUsed} rc`);
    assert.equal(await balance(TKN, B), 150n * E8);
    assert.ok(koin - (await balance(KOIN, B)) >= q, 'paid the price (plus Mana)');
    assert.equal(r.info.sold, 150n * E8);
    await invariant();
    const q2 = await quoteBuy({ provider, address: S, amount: 300n * E8 });
    await action(carol, { action: 'buy', amount: '300', limit: q2 });
    const after = await invariant();
    assert.equal(after.sold, 450n * E8);
    // awkward amounts across partial steps: the contract and the page's math agree
    for (const n of [1234567n, 33n * E8 + 7n, 101n * E8 - 1n]) assert.equal(await quoteBuy({ provider, address: S, amount: n }), span(after, after.sold, after.sold + n), String(n));
    // the price now is step 5's
    assert.ok((await quoteBuy({ provider, address: S, amount: E8 })) === E8 * 5n / 100n);
  });

  await t.test('buy refusals: a limit below the price, more than is left, someone else paying', async () => {
    const q = await quoteBuy({ provider, address: S, amount: 10n * E8 });
    await assert.rejects(action(bob, { action: 'buy', amount: '10', limit: q - 1n }), /price went up/);
    assert.match(await raw(bob, await buildBuyOperations(S, { buyer: B, amount: 10n * E8, maxCost: q - 1n, payToken: KOIN, approve: false })), /price went up/);
    assert.match(await raw(bob, await buildBuyOperations(S, { buyer: B, amount: 551n * E8, maxCost: 1000n * E8, payToken: KOIN, approve: false })), /not that many tokens/);
    assert.match(await raw(bob, await buildBuyOperations(S, { buyer: C, amount: E8, maxCost: E8, payToken: KOIN, approve: false })), /not signed by the buyer/);
    assert.match(await raw(bob, await buildBuyOperations(S, { buyer: B, amount: 1n, maxCost: E8, payToken: KOIN, approve: false })), /too small to have a price/);
    assert.match(await raw(bob, [await op(S, 'buy', { buyer: B, amount: '0', max_cost: '1' })]), /more than 0/);
    await invariant();
  });

  await t.test('sell back: gets the price of the step on top, and the sale can always pay everyone', async () => {
    // bob bought at steps 1-2; carol's buy pushed the price up, so selling back now pays bob more than he paid
    const q = await quoteSell({ provider, address: S, amount: 150n * E8 });
    assert.equal(q, span(await readInfo({ provider, address: S }), 300n * E8, 450n * E8));
    const before = await balance(KOIN, B);
    const r = await action(bob, { action: 'sell', amount: '150', limit: priceLimit(q, 'sell') });
    t.diagnostic(`sell (approve + sell) used ${r.rcUsed} rc`);
    assert.equal(await balance(TKN, B), 0n);
    assert.ok((await balance(KOIN, B)) > before);
    await invariant();
    // refusals: bob has sold all he bought; tokens from anywhere else can never be sold back (review finding 1)
    await assert.rejects(action(bob, { action: 'sell', amount: '1', limit: 0n }), /Only tokens this wallet bought here/);
    const extra = (await new Contract({ id: TKN, abi: utils.tokenAbi }).functions.transfer({ from: A, to: B, value: String(50n * E8) }, { onlyOperation: true })).operation;
    assert.equal(await raw(alice, [extra]), 'ok');
    assert.match(await raw(bob, await buildSellOperations(S, { seller: B, amount: 10n * E8, minRefund: 0n, saleToken: TKN, approve: true })), /only tokens this wallet bought here/);
    assert.match(await raw(alice, await buildSellOperations(S, { seller: A, amount: 10n * E8, minRefund: 0n, saleToken: TKN, approve: true })), /only tokens this wallet bought here/, 'the creator can\'t sell her own stock in');
    assert.equal((await readBought({ provider, address: S, account: C })), 300n * E8);
    assert.match(await raw(carol, await buildSellOperations(S, { seller: C, amount: 10n * E8, minRefund: 100n * E8, saleToken: TKN, approve: true })), /price went down/);
    assert.match(await raw(carol, await buildSellOperations(S, { seller: C, amount: 301n * E8, minRefund: 0n, saleToken: TKN, approve: true })), /more than was sold/);
    assert.match(await raw(alice, [await op(S, 'sell', { seller: C, amount: String(E8), min_refund: '0' })]), /not signed by the seller/);
    // a partial sell-back lowers the record by exactly that much
    await action(carol, { action: 'sell', amount: '100', limit: priceLimit(await quoteSell({ provider, address: S, amount: 100n * E8 }), 'sell') });
    assert.equal(await readBought({ provider, address: S, account: C }), 200n * E8);
    await invariant();
    // tokens moved away: the buyer no longer holds them and the receiver has no record, so both are refused
    const move = async (from, signer, to, n) => raw(signer, [(await new Contract({ id: TKN, abi: utils.tokenAbi }).functions.transfer({ from, to, value: String(n) }, { onlyOperation: true })).operation]);
    assert.equal(await move(C, carol, B, 150n * E8), 'ok');
    assert.notEqual(await raw(carol, await buildSellOperations(S, { seller: C, amount: 100n * E8, minRefund: 0n, saleToken: TKN, approve: true })), 'ok', 'carol no longer holds them');
    assert.match(await raw(bob, await buildSellOperations(S, { seller: B, amount: 10n * E8, minRefund: 0n, saleToken: TKN, approve: true })), /only tokens this wallet bought here/, 'bob never bought them here');
    assert.equal(await readBought({ provider, address: S, account: C }), 200n * E8, 'nothing changed');
    await invariant();
    assert.equal(await move(B, bob, C, 150n * E8), 'ok');
    // everyone selling everything back empties the reserve exactly
    const all = await quoteSell({ provider, address: S, amount: 200n * E8 });
    await action(carol, { action: 'sell', amount: '200', limit: all });
    assert.equal(await readBought({ provider, address: S, account: C }), 0n);
    const info = await invariant();
    assert.deepEqual([info.sold, info.reserve], [0n, 0n]);
    assert.match(await raw(alice, [await op(S, 'finish')]), /not ended yet/);
  });

  await t.test('the deploy key can\'t move what the sale holds, act as the sale or change its code', async () => {
    await action(bob, { action: 'buy', amount: '10', limit: 10n * E8 });
    const before = await holds();
    for (const token of [KOIN, TKN]) {
      const { operation: steal } = await new Contract({ id: token, abi: utils.tokenAbi }).functions.transfer({ from: S, to: deployer.getAddress(), value: '1' }, { onlyOperation: true });
      assert.notEqual(await raw(deployer, [steal]), 'ok');
      assert.notEqual(await raw(alice, [steal]), 'ok');
    }
    const [upload] = await buildDeployOperations(S, bytecode, initArgs());
    assert.notEqual(await raw(deployer, [upload]), 'ok');
    assert.deepEqual(await holds(), before);
    assert.equal((await readSale({ nodeUrl, provider, address: S })).codeSha256, TEMPLATE_SHA256);
  });

  // TEST ONLY build with a fast clock (an hour = 1 s, a day = 24 s), so sales end during the test.
  await t.test('the end (fast-clock test build): no more trading, anyone finishes, the creator gets the money and the rest', async () => {
    const fast = buildFastSale();
    assert.notEqual(createHash('sha256').update(fast).digest('hex'), TEMPLATE_SHA256);
    const mk = async (over = {}) => {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      key.provider = provider;
      const F = key.getAddress();
      assert.equal(await raw(key, await buildDeployOperations(F, fast, initArgs(over))), 'ok');
      assert.equal((await readSale({ nodeUrl, provider, address: F })).ok, false, 'the page code never accepts the test build');
      return F;
    };
    const never = await mk(); // made first, so it has ended once F has
    const F = await mk();
    const later = await mk({ start_delay_hours: 30 });
    assert.equal(await raw(alice, await buildFundOperations(F, { creator: A, saleToken: TKN, supply: 100n * E8, approve: true })), 'ok');
    assert.equal(await raw(alice, await buildFundOperations(later, { creator: A, saleToken: TKN, supply: 100n * E8, approve: true })), 'ok');
    assert.match(await raw(bob, await buildBuyOperations(later, { buyer: B, amount: E8, maxCost: E8, payToken: KOIN, approve: false })), /not started/);
    const cost = BigInt((await saleC(F).functions.quote_buy({ amount: String(25n * E8) })).result.value);
    assert.equal(await raw(bob, await buildBuyOperations(F, { buyer: B, amount: 25n * E8, maxCost: cost, payToken: KOIN, approve: false })), 'ok');
    const end = Number((await saleC(F).functions.get_info({})).result.end);
    while (Number((await provider.getHeadInfo()).head_block_time) < end + 1000) await sleep(2000);
    assert.match(await raw(bob, await buildBuyOperations(F, { buyer: B, amount: E8, maxCost: E8, payToken: KOIN, approve: false })), /has ended/);
    assert.match(await raw(bob, await buildSellOperations(F, { seller: B, amount: E8, minRefund: 0n, saleToken: TKN, approve: true })), /has ended/);
    const koinA = await balance(KOIN, A);
    const tknA = await balance(TKN, A);
    const tknB = await balance(TKN, B);
    assert.equal(await raw(carol, [await op(F, 'finish')]), 'ok');
    assert.equal(await balance(KOIN, A), koinA + cost, 'the creator got the money raised');
    assert.equal(await balance(TKN, A), tknA + 75n * E8, 'and the unsold tokens');
    assert.equal(await balance(TKN, B), tknB, 'buyers keep what they bought');
    const fin = await readInfo({ provider, address: F });
    assert.deepEqual([fin.state, fin.reserve, fin.sold], ['finished', 0n, 25n * E8]);
    assert.equal(await balance(TKN, F), 0n);
    assert.match(await raw(carol, [await op(F, 'finish')]), /already finished/);
    // a sale whose tokens never came in just closes
    assert.equal(await raw(carol, [await op(never, 'finish')]), 'ok');
    assert.equal((await readInfo({ provider, address: never })).state, 'finished');
    assert.match(await raw(alice, await buildFundOperations(never, { creator: A, saleToken: TKN, supply: 100n * E8, approve: true })), /already in|ended/);
  });

  const deployTest = async (name, abi, flags = {}) => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const upload = { upload_contract: { contract_id: key.getAddress(), bytecode: utils.encodeBase64url(buildAttackContract(name)), abi: JSON.stringify(abi), ...flags } };
    assert.equal(await raw(key, [upload]), 'ok');
    return key.getAddress();
  };

  await t.test('attack: a smart wallet whose authorize() calls back into the sale gets one trade only', async () => {
    const T = await deployTest('reenter-wallet', REENTER_WALLET_ABI, { authorizes_call_contract: true });
    buyers.push(T);
    await chain.fund(T, { koin: '50', token: '0' });
    const wallet = new Contract({ id: T, abi: REENTER_WALLET_ABI, provider });
    const before = await holds();
    const q = await quoteBuy({ provider, address: S, amount: 20n * E8 });
    const [inner] = await buildBuyOperations(S, { buyer: T, amount: 10n * E8, maxCost: q, payToken: KOIN, approve: false });
    const arm = (await wallet.functions.arm({ target: S, entry: inner.call_contract.entry_point, args: inner.call_contract.args }, { onlyOperation: true })).operation;
    const [outer] = await buildBuyOperations(S, { buyer: T, amount: 20n * E8, maxCost: q, payToken: KOIN, approve: false });
    const result = await raw(carol, [arm, outer]);
    const last = Number((await wallet.functions.get_last_code({})).result?.value ?? 0);
    t.diagnostic(`reentering buy: ${result === 'ok' ? `inner refused (code ${last}), outer went on` : 'whole transaction reverted'}`);
    if (result === 'ok') {
      assert.ok(last !== 0 && last !== 99);
      assert.equal(await balance(TKN, T), 20n * E8, 'bought once');
    } else {
      assert.match(result, /busy/);
      assert.equal(await balance(TKN, T), 0n);
      assert.deepEqual(await holds(), before);
    }
    await invariant();
  });

  await t.test('attack: tokens that keep a fee on transfers are refused, as the pay token and as the token for sale', async () => {
    const FEE = await deployTest('fee-token', FEE_TOKEN_ABI);
    const fee = new Contract({ id: FEE, abi: FEE_TOKEN_ABI, provider });
    for (const who of [A, B]) assert.equal(await raw(alice, [(await fee.functions.mint({ to: who, value: String(1000n * E8) }, { onlyOperation: true })).operation]), 'ok');
    const mk = async (over) => {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      key.provider = provider;
      assert.equal(await raw(key, await buildDeployOperations(key.getAddress(), bytecode, initArgs(over))), 'ok');
      return key.getAddress();
    };
    const asSale = await mk({ sale_token: FEE });
    assert.match(await raw(alice, await buildFundOperations(asSale, { creator: A, saleToken: FEE, supply: 100n * E8, approve: false })), /did not deliver the full amount/);
    const asPay = await mk({ pay_token: FEE });
    assert.equal(await raw(alice, await buildFundOperations(asPay, { creator: A, saleToken: TKN, supply: 100n * E8, approve: true })), 'ok');
    assert.match(await raw(bob, await buildBuyOperations(asPay, { buyer: B, amount: 10n * E8, maxCost: 10n * E8, payToken: FEE, approve: false })), /did not deliver the full amount/);
  });

  await t.test('attack: a contract the buyer called for something else can\'t buy or sell back for them', async () => {
    const R = await deployTest('relay', RELAY_ABI);
    const relayed = async (fn, args) => {
      const inner = (await op(S, fn, args)).call_contract;
      return (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: S, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
    };
    assert.equal(await raw(bob, [await relayed('get_info', {})]), 'ok', 'the relay works for calls that need nobody\'s signature');
    // test KOIN needs no allowance, so before the fix a contract could spend it for whoever signed
    const koin = await balance(KOIN, B);
    assert.match(await raw(bob, [await relayed('buy', { buyer: B, amount: String(E8), max_cost: String(10n * E8) })]), /must call this directly/);
    assert.ok(await balance(KOIN, B) > koin - E8 / 10n, 'nothing was spent (only Mana)');
    assert.match(await raw(bob, [await relayed('sell', { seller: B, amount: String(E8), min_refund: '0' })]), /must call this directly/);
  });

  await t.test('allowances: a set-up account that sent anything is refused, and a sale whose address gave one gets no tokens', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const K = key.getAddress();
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: K, spender: C, value: String(1000n * E8) }, { onlyOperation: true })).operation;
    assert.equal(await raw(key, [ap]), 'ok');
    await assert.rejects(deploySale({ provider, nodeUrl, signer: key, bytecode, network: 'test', form: rules }), /already sent transactions/);
    // set up anyway, by hand: the page code then refuses to put tokens in it
    assert.equal(await raw(key, await buildDeployOperations(K, bytecode, initArgs())), 'ok');
    assert.equal((await readSale({ nodeUrl, provider, address: K })).ok, true);
    await assert.rejects(sendSaleAction({ provider, nodeUrl, signer: alice, sale: K, network: 'test', action: 'fund' }), /permission to move its tokens/);
  });

  await t.test('the web page: make a sale, put the tokens in, buy, sell back, buy from the shared link', async (tt) => {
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
    const newKey = await chain.newAccount({ koin: '500', token: '0' });
    const NEW = newKey.getAddress();
    const keys = { [NEW]: newKey, [A]: alice, [B]: bob };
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
            signTransaction: async (tx) => window.__testSign(address, JSON.stringify(tx)),
          }),
        };`,
      }));
      return { page, errors };
    };
    const waitFor = (page, id, re) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout: 120_000 });

    // 1. alice makes a sale from a new account, then puts the tokens in
    const { page, errors } = await openPage([{ name: 'Main', address: A }, { name: 'New', address: NEW }]);
    await page.goto(`${base}/fair-sale/?steps=all&rpc=${encodeURIComponent(nodeUrl)}`);
    assert.equal(await page.locator('h2').first().textContent(), 'What it is');
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelectorAll('#deploy-account option').length >= 3);
    await page.selectOption('#wallet', A);
    await page.click('summary:has-text("Start a sale")');
    await page.fill('#new-name', '<b>Page sale</b>');
    await page.fill('#new-token', TKN);
    await page.fill('#new-pay', KOIN);
    await page.fill('#new-amount', '100');
    await page.fill('#new-steps', '4');
    await page.fill('#new-start-price', '0.01');
    await page.fill('#new-end-price', '0.04');
    await page.fill('#new-days', '3');
    await page.selectOption('#deploy-account', NEW);
    await page.check('#deploy-confirm');
    await page.click('#deploy');
    await waitFor(page, 'deploy-status', /Read the rules/);
    assert.match(await page.textContent('#deploy-review'), /Selling out raises 2\.5 t?KOIN/);
    await page.click('#deploy');
    await waitFor(page, 'deploy-status', /Done: the sale is at/);
    assert.equal(await page.inputValue('#sale'), NEW);
    await waitFor(page, 'sale-box', /Waiting for the creator/);
    assert.equal(await page.locator('#sale-box b').count(), 0, 'names are text, never HTML');
    await page.click('#sale-box button:text-is("Put the tokens in")');
    await waitFor(page, 'trade-status', /Press "Put the tokens in" again/);
    await page.click('#sale-box button:has-text("Put the tokens in")');
    await waitFor(page, 'trade-status', /Done: the tokens are in/);
    assert.equal(await balance(TKN, NEW), 100n * E8);

    // 2. alice buys 30, sees the price, then sells 10 back
    await waitFor(page, 'sale-box', /Open for/);
    await page.fill('#amount', '30');
    await page.click('#buy');
    await waitFor(page, 'trade-status', /0\.35 t?KOIN now\. You pay at most 0\.3535 t?KOIN/);
    await page.click('#buy');
    await waitFor(page, 'trade-status', /Done: you bought 30/);
    await page.fill('#amount', '10');
    await page.click('#sell');
    await waitFor(page, 'trade-status', /You get at least/);
    await page.click('#sell');
    await waitFor(page, 'trade-status', /Done: you sold 10/);
    const info = await readInfo({ provider, address: NEW });
    assert.equal(info.sold, 20n * E8);
    assert.equal(info.reserve, span(info, 0n, 20n * E8));
    const link = await page.textContent('#share-link');
    assert.match(link, /sale=/);
    assert.deepEqual(errors, []);

    // 3. bob opens the shared link and buys
    const buyer = await openPage([{ name: 'Bob', address: B }]);
    await buyer.page.goto(`${link}&steps=all`);
    await waitFor(buyer.page, 'sale-box', /Open for/);
    assert.match(await buyer.page.textContent('#steps'), /0\.04 t?KOIN/);
    await buyer.page.click('#connect');
    await buyer.page.waitForFunction(() => document.querySelector('#wallet').value !== '');
    await buyer.page.fill('#amount', '5');
    await buyer.page.click('#buy');
    await waitFor(buyer.page, 'trade-status', /You pay at most/);
    await buyer.page.click('#buy');
    await waitFor(buyer.page, 'trade-status', /Done: you bought 5/);
    assert.equal((await readInfo({ provider, address: NEW })).sold, 25n * E8);
    assert.deepEqual(buyer.errors, []);
  });
});
