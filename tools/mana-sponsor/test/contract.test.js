// The Mana sponsor's contract files: generated from one source, entry points right, build pinned, the rules it
// promises are in the code; prices, limits and owner actions checked in plain words before anything is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UPGRADE_METHODS, entryPoint, filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, MANA_SPONSOR_ABI } from '../src/abi.js';
import {
  DEFAULT_MAX_PER_PURCHASE, DEFAULT_PRICES, MAINNET_TOKENS, MANA, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256, TERMS, buildBuyPlan, buildOwnerOperation,
  checkRules, checkSettings, limitToday, manaText, manaUnits, normalizePlan, planPrice, normalizePrice, priceFor, senderStatus, sponsoredOptions,
  verifyStationTransaction,
} from '../src/sponsor.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/ManaSponsor.ts');
const body = (name) => src.slice(src.indexOf(`  ${name}(`), src.indexOf('\n  }\n', src.indexOf(`  ${name}(`)));
const A = '1AYz8RCnoafLnifMjJbgNb2aeW5CbZj8Tp';
const B = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const C = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
const D = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const rules = { max_rc: 2n * MANA, free_day_cap: 10n * MANA, keep_mana: 50n * MANA, sell_cap: 20n * MANA, big_cap: 300n * MANA };

test('generated files are up to date (run: node scripts/contract-codegen.js tools/mana-sponsor/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points: one per method, plus authorize; the KCS-4 numbers it refuses are right', () => {
  assert.equal(Object.keys(ENTRY).length, messages.METHODS.length + UPGRADE_METHODS.length, 'its own methods plus those of the upgrade rule');
  for (const [name] of messages.METHODS) assert.equal(MANA_SPONSOR_ABI.methods[name].entry_point, entryPoint(name), name);
  assert.match(read('assembly/index.ts'), /case 0x4a2dbd90: \{ \/\/ authorize/);
  const hex = (n) => `0x${n.toString(16).padStart(8, '0')}`;
  assert.match(src, new RegExp(`const TRANSFER: u32 = ${hex(entryPoint('transfer'))};`));
  assert.match(src, new RegExp(`const APPROVE: u32 = ${hex(entryPoint('approve'))};`));
  assert.match(src, new RegExp(`const BURN: u32 = ${hex(entryPoint('burn'))};`));
});

test('the build is pinned: wasm.sha256 is the newest published template', () => {
  const sha = read('wasm.sha256').trim();
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(TEMPLATE_SHA256, sha);
  assert.equal(TEMPLATE_CODE[sha], TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}"`));
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(pkg.devDependencies, { '@koinos/sdk-as': '1.5.1', assemblyscript: '0.27.29' });
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].name, pkg.name);
  assert.equal(read('.npmrc').trim(), 'ignore-scripts=true');
});

test('the terms shown before buying are the contract\'s own words: no refunds, no auto-renew', () => {
  assert.ok(src.includes(`export const TERMS = "${TERMS.replace(/'/g, "'")}";`));
  assert.match(TERMS, /No refunds/);
  assert.match(TERMS, /no auto-renew/);
});

test('the rules the contract promises are in its code', () => {
  const authorize = body('authorize');
  assert.match(authorize, /template\.length == 0\) return new authority\.authorize_result\(isSignedBy\(this\.contractId\)\)/);
  // Only its own KOIN transfer (withdraw) gets a yes for a contract call (audit 3, Dec 19).
  assert.match(authorize, /Arrays\.equal\(c\.caller, this\.contractId\) && Arrays\.equal\(c\.contract_id, i\.koin\) && c\.entry_point == TRANSFER/);
  // The payee signed, on every kind of payment (audit 3).
  assert.match(body('paysFor'), /if \(!isSignedBy\(payee\)\) return false;\s*return this\.decide/);
  // Handing over takes two steps and a checked address.
  assert.match(body('set_owner'), /i\.offered_owner = args\.address/);
  assert.match(body('set_owner'), /isCheckedAddress\(args\.address\)/);
  assert.match(body('accept_owner'), /requireSigner\(i\.offered_owner\)/);
  assert.match(body('checkRules'), /isCheckedAddress\(r\.treasury\)/);
  assert.match(authorize, /return new authority\.authorize_result\(false\);/); // never an upload
  const decide = body('decide') + body('senderPays') + body('ticketPays');
  assert.match(body('paysFor'), /getCaller\(\)\.caller\.length != 0\) return false/);
  assert.match(body('send'), /after - before == amount/); // each part of a payment (owner, Koinos Tools' share) must arrive in full
  assert.match(body('pay'), /this\.send\(token, from, to, amount - fee\)/);
  for (const rule of ['gift_day_cap', 'giftPart', 'i.paused', 'MAX_OPS', 'r.max_rc', 's.contracts', 'allow_transfers', 'TRANSFER', 'APPROVE', 'BURN', 'free_day_cap', 'keep_mana', 'big_open', 'this.contractId']) {
    assert.ok(decide.includes(rule), rule);
  }
  assert.match(body('paysFor'), /header\.payer/);
  for (const m of ['set_sender', 'gift_mana', 'set_rules', 'set_price', 'set_paused', 'set_owner', 'withdraw']) assert.match(body(m), /requireOwner\(i\)/, m);
  assert.match(body('buy_plan'), /requireSigner\(args\.sender\)/);
  assert.match(body('buy_big_upload'), /requireSigner\(args\.payee\)/);
  assert.match(body('planCheck'), /days != 1 && days != 7 && days != 30/);
  assert.match(body('planCheck'), /plan.until == 0 || plan.until > now/); // an ended free wallet may buy
  assert.match(body('checkRules'), /Arrays\.equal\(r\.treasury, this\.contractId\)/);
  assert.match(body('pay'), /this\.treasury\(i\)/);
  assert.match(body('withdraw'), /m - args\.value >= c\.big_open/); // Mana paid for by open tickets stays
  assert.match(body('senderPays'), /gift_used_today/); // own Mana and gift counted apart
});

test('prices: Carl\'s Mana Station prices, the same rounding as the contract', () => {
  assert.equal(DEFAULT_PRICES.price_1d, 3_000_000n);   // $0.03 per 1,000 Mana a day, 1 day
  assert.equal(DEFAULT_PRICES.price_7d, 20_000_000n);  // $0.20, 7 days
  assert.equal(DEFAULT_PRICES.price_30d, 75_000_000n); // $0.75, 30 days
  assert.equal(DEFAULT_PRICES.big_per_1000, 5_000_000n);
  assert.equal(DEFAULT_PRICES.big_min_mana, 5_000n * MANA);
  assert.equal(DEFAULT_MAX_PER_PURCHASE.vUSDT, 500n * 10n ** 8n);
  assert.equal(MAINNET_TOKENS.vUSDT, '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh');
  assert.equal(priceFor(1_000n * MANA, DEFAULT_PRICES.price_30d), 75_000_000n);
  assert.equal(priceFor(1n, 1000n), 1n); // a part of a Mana counts as a whole one
  assert.equal(priceFor(MANA + 1n, 1000n), 2n);
  assert.equal(priceFor(1n * MANA, 1n), 1n); // rounded up, never 0 for a priced term
  const row = normalizePrice({ price_1d: '3000000', price_7d: '0', price_30d: '75000000' });
  assert.equal(planPrice(row, 1_000n * MANA, 7), null);
  assert.equal(planPrice(row, 2_000n * MANA, 1), 6_000_000n);
  assert.equal(planPrice(row, 2_000n * MANA, 3), null);
});

test('Mana amounts in words and base units', () => {
  assert.equal(manaUnits('2.5'), 250_000_000n);
  assert.equal(manaUnits('50'), 50n * MANA);
  assert.throws(() => manaUnits('-1'), /number of Mana/);
  assert.throws(() => manaUnits('1.123456789'), /number of Mana/);
  assert.equal(manaText(250_000_000n), '2.5');
  assert.equal(manaText(0n), '0');
});

test('limits and settings are checked in plain words', () => {
  assert.deepEqual(checkRules(rules), { ...rules, treasury: '', min_plan_mana: 0n, gift_day_cap: 0n });
  assert.throws(() => checkRules({ ...rules, keep_mana: 2n ** 63n }), /1,000,000,000/);
  assert.throws(() => checkRules({ ...rules, gift_day_cap: 1_000_001n * MANA }), /1,000,000/);
  assert.throws(() => checkRules({ ...rules, max_rc: 0n }), /more than 0/);
  assert.throws(() => checkRules({ ...rules, big_cap: 1_000_001n * MANA }), /1,000,000/);
  assert.throws(() => checkRules({ ...rules, treasury: 'nope' }), /Payments go to/);
  assert.throws(() => checkRules({ ...rules, treasury: A }, { station: A }), /not the station/);
  assert.throws(() => checkSettings({ koin: A, owner: B, rules }, { station: B }), /your own wallet/);
  assert.throws(() => checkSettings({ koin: A, owner: A, rules }), /not the KOIN contract/);
});

test('a sender\'s Mana today: plan while it runs, plus a running gift', () => {
  const now = 1_000_000;
  const p = normalizePlan({ sender: A, mana_per_day: String(5n * MANA), until: String(now + 10), gift_per_day: String(MANA), gift_until: String(now + 5) });
  assert.equal(limitToday(p, now), 6n * MANA);
  assert.equal(limitToday(p, now + 6), 5n * MANA);
  assert.equal(limitToday(p, now + 10), 0n);
  assert.equal(senderStatus(p, now + 10), 'ended');
  assert.equal(senderStatus(normalizePlan({ sender: A, mana_per_day: '1', until: '0' }), now), 'active');
  assert.equal(senderStatus(normalizePlan({}), now), 'none');
});

test('owner actions are checked before anything is built', async () => {
  await assert.rejects(buildOwnerOperation(A, 'set_sender', { sender: A, manaPerDay: MANA }), /Sender/);
  await assert.rejects(buildOwnerOperation(A, 'set_sender', { sender: B, manaPerDay: 0n }), /more than 0/);
  await assert.rejects(buildOwnerOperation(A, 'set_sender', { sender: B, manaPerDay: MANA, contracts: [C, C] }), /twice/);
  await assert.rejects(buildOwnerOperation(A, 'set_sender', { sender: B, manaPerDay: MANA, label: 'x'.repeat(41) }), /40/);
  await assert.rejects(buildOwnerOperation(A, 'gift_mana', { sender: B, manaPerDay: MANA, days: 366 }), /365/);
  await assert.rejects(buildOwnerOperation(A, 'gift_mana', { sender: B, manaPerDay: 0n, days: 7 }), /more than 0/);
  await assert.rejects(buildOwnerOperation(A, 'withdraw', { to: A, value: 1n }), /not the station/);
  await assert.rejects(buildOwnerOperation(A, 'set_price', { token: B, price_1d: 10n ** 13n }), /10,000/);
  await assert.rejects(buildOwnerOperation(A, 'nope', {}), /Unknown/);
  const gift = await buildOwnerOperation(A, 'gift_mana', { sender: B, manaPerDay: MANA, days: 14 });
  assert.equal(gift.call_contract.contract_id, A);
  assert.equal(gift.call_contract.entry_point, ENTRY.gift_mana);
  const end = await buildOwnerOperation(A, 'gift_mana', { sender: B, days: 0 });
  assert.equal(end.call_contract.entry_point, ENTRY.gift_mana);
});

test('a purchase is an approve for exactly the price, then buy_plan; anything else is refused', async () => {
  await assert.rejects(buildBuyPlan({ station: A, buyer: B, sender: C, manaPerDay: MANA, days: 3, token: D, price: 1n }), /1, 7 or 30/);
  await assert.rejects(buildBuyPlan({ station: A, buyer: B, sender: C, manaPerDay: 1n, days: 7, token: D, price: 1n }), /1 to 1,000,000/);
  const ops = await buildBuyPlan({ station: A, buyer: B, sender: C, manaPerDay: 10n * MANA, days: 7, token: D, price: 200_000n });
  assert.equal(ops.length, 2);
  assert.equal(ops[0].call_contract.contract_id, D);
  assert.equal(ops[1].call_contract.contract_id, A);
  assert.equal(ops[1].call_contract.entry_point, ENTRY.buy_plan);
  const header = { payer: B, chain_id: 'x' };
  verifyStationTransaction({ header, operations: ops }, { payer: B, station: A, operations: ops, payment: { token: D } });
  assert.throws(() => verifyStationTransaction({ header: { ...header, payer: C }, operations: ops }, { payer: B, station: A, operations: ops, payment: { token: D } }), /another account pays/);
  const swapped = [ops[0], { call_contract: { ...ops[1].call_contract, contract_id: C } }];
  assert.throws(() => verifyStationTransaction({ header, operations: swapped }, { payer: B, station: A, operations: ops, payment: { token: D } }), /another contract/);
  assert.throws(() => verifyStationTransaction({ header, operations: ops }, { payer: B, station: A, operations: ops }), /another contract/);
});

test('sponsored transactions: the station pays, the sender is the payee', () => {
  assert.deepEqual(sponsoredOptions({ station: A, sender: B, rcLimit: 50_000_000n }), { payer: A, payee: B, rcLimit: '50000000' });
  assert.throws(() => sponsoredOptions({ station: A, sender: A, rcLimit: 1n }), /Sender/);
  assert.throws(() => sponsoredOptions({ station: A, sender: B, rcLimit: 0n }), /more than 0/);
  assert.throws(() => sponsoredOptions({ station: A, sender: B, rcLimit: 1_000_001n * MANA }), /1,000,000 Mana/);
});

test('open mode: off unless the owner turns it on, every guard in its code (Carl, 2026-12-18)', () => {
  const open = body('openPays');
  for (const rule of ['r.max_rc', 'this.contractId', 'TRANSFER', 'APPROVE', 'BURN', 'this.covers', 'wallet_day', 'wallet_week', 'pool_day', 'hour_pct', 'keep_mana', 'big_open']) {
    assert.ok(open.includes(rule), rule);
  }
  // Only a wallet with nothing running on the list is an open wallet, and only while open mode is on.
  assert.match(body('decide'), /noPlan \? this\.openRules\.get\(\)! : null/);
  assert.match(body('decide'), /o != null && o\.on/);
  assert.match(body('set_open'), /requireOwner\(i\)/);
  assert.match(body('set_open'), /t\.entry_point != TRANSFER && t\.entry_point != APPROVE && t\.entry_point != BURN/);
  // Review fixes: a blocked wallet is refused first; a wallet that used list Mana today gets no second allowance.
  assert.match(open, /w != null && w\.blocked/);
  assert.match(open, /p != null && p\.day == now \/ DAY && p\.used_today > 0/);
  assert.match(body('set_open_block'), /requireOwner\(i\)/);
  // Leaving the list carries today's use into open play (second review).
  assert.match(body('remove_sender'), /carryToOpen\(p!, args\.address\);\s*this\.senders\.remove/);
  assert.match(body('gift_mana'), /carryToOpen\(p, args\.sender\);\s*this\.senders\.remove/);
  // Weeks start Monday 00:00 UTC: 1 Jan 1970 (day 0) was a Thursday.
  assert.match(src, /return \(day \+ 3\) \/ 7;/);
  // Open mode keeps its own storage spaces: the list, plans, tickets and counters are untouched.
  for (const n of [5, 6, 7]) assert.match(src, new RegExp(`const OPEN\\w*SPACE = ${n};`));
});

test('open mode settings are checked like the contract does', async () => {
  const { checkOpen, openWeek } = await import('../src/sponsor.js');
  const ok = { on: true, walletDay: 20n * MANA, walletWeek: 100n * MANA, poolDay: 20_000n * MANA, hourPct: 10, targets: [{ contract: A }, { contract: B, entryPoint: 0x12ab34cd }] };
  assert.deepEqual(checkOpen(ok), {
    on: true, wallet_day: String(20n * MANA), wallet_week: String(100n * MANA), pool_day: String(20_000n * MANA), hour_pct: 10,
    targets: [{ contract: A, entry_point: 0 }, { contract: B, entry_point: 0x12ab34cd }],
  });
  assert.equal(checkOpen({}).on, false); // off needs nothing else
  assert.throws(() => checkOpen({ ...ok, walletDay: 0n }), /Mana a day for each wallet and for all/);
  assert.throws(() => checkOpen({ ...ok, poolDay: 0n }), /Mana a day for each wallet and for all/);
  assert.throws(() => checkOpen({ ...ok, targets: [] }), /at least one covered contract/);
  assert.throws(() => checkOpen({ ...ok, poolDay: 1_000_001n * MANA }), /1,000,000/);
  assert.throws(() => checkOpen({ ...ok, walletWeek: 7_000_001n * MANA }), /7,000,000/);
  assert.throws(() => checkOpen({ ...ok, hourPct: 101 }), /0 to 100/);
  assert.throws(() => checkOpen({ ...ok, targets: [{ contract: A }, { contract: A }] }), /twice/);
  assert.throws(() => checkOpen({ ...ok, targets: [{ contract: A, entryPoint: 0x27f576ca }] }), /transfers/);
  assert.throws(() => checkOpen({ ...ok, targets: [{ contract: C }] }, { station: C }), /not a contract address/);
  assert.throws(() => checkOpen({ ...ok, targets: Array.from({ length: 33 }, () => ({ contract: A })) }), /at most 32/);
  const op = await buildOwnerOperation(C, 'set_open', ok);
  assert.equal(op.call_contract.entry_point, ENTRY.set_open);
  // Monday 2026-12-14 00:00 UTC starts a week; Sunday 23:59 is still the week before.
  const monday = Date.UTC(2026, 11, 14);
  assert.equal(openWeek(monday).week, openWeek(monday + 6 * 86_400_000 + 86_399_999).week);
  assert.equal(openWeek(monday - 1).week, openWeek(monday).week - 1);
  assert.equal(openWeek(monday + 3 * 86_400_000).nextStart, Date.UTC(2026, 11, 21));
});

test('Koinos Tools\' share of each sale (template /4, Carl 2026-12-20): the contract and the page agree', async () => {
  const { utils } = await import('koilib');
  const { FEE_BPS, FEE_TO, FEE_TEMPLATES, OPEN_TEMPLATES, TEMPLATE_V3, TEMPLATE_V4, feeFor, feeOf } = await import('../src/sponsor.js');
  const src = readFileSync(new URL('../contract/assembly/ManaSponsor.ts', import.meta.url), 'utf8');
  assert.equal(src.match(/const FEE_BPS: u32 = ([\d_]+);/)[1].replace(/_/g, ''), String(FEE_BPS));
  const bytes = src.match(/const FEE_TO: u8\[\] = \[([\d, ]+)\];/)[1].split(',').map((n) => Number(n.trim()));
  assert.deepEqual(bytes, [...utils.decodeBase58(FEE_TO)], 'FEE_TO bytes are Carl\'s fee address');
  assert.equal(FEE_TO, '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB');
  assert.equal(FEE_BPS, 1_000n);
  // Rounded down, like the contract; exact for big amounts.
  assert.equal(feeOf(20_000_000n), 2_000_000n);
  assert.equal(feeOf(9n), 1n); // rounded up: even a tiny price pays its share
  assert.equal(feeOf(1n), 1n);
  assert.equal(feeOf(0n), 0n);
  assert.equal(feeOf(10_009n), 1_001n);
  assert.equal(feeOf(18_446_744_073_709_551_615n), 1_844_674_407_370_955_162n);
  // No fee when the buyer or the treasury is the fee address.
  assert.equal(feeFor(1000n, { buyer: FEE_TO }), 0n);
  assert.equal(feeFor(1000n, { treasury: FEE_TO }), 0n);
  assert.equal(feeFor(1000n, { buyer: '1abc', treasury: '1def' }), 100n);
  // Carl's own /3 station keeps open mode and pays no fee; /4 has both.
  assert.ok(OPEN_TEMPLATES.includes(TEMPLATE_V3) && OPEN_TEMPLATES.includes(TEMPLATE));
  assert.deepEqual([...FEE_TEMPLATES], [TEMPLATE_V4, TEMPLATE]);
  assert.equal(TEMPLATE_CODE.d4533ced21d504f6dc047e322b73fbef7b4d234311b181728f8ff4d7df821261, TEMPLATE_V3);
  assert.match(src, /pay\(i: sponsor\.station_info[\s\S]*?const fee: u64 = Arrays\.equal\(from, feeTo\) \|\| Arrays\.equal\(to, feeTo\) \? 0 : feeOf\(amount\);/);
});

test('/4 set-up fee: 50 KOIN to the fee address inside initialize, only to the chain\'s own KOIN', async () => {
  const src = readFileSync(new URL('../contract/assembly/ManaSponsor.ts', import.meta.url), 'utf8');
  const { SETUP_FEE, setupKoinNeeded } = await import('../src/sponsor.js');
  assert.equal(SETUP_FEE, 5_000_000_000n);
  assert.equal(src.match(/const SETUP_FEE: u64 = ([\d_ *]+);/)[1].replace(/_/g, '').replace(/\s/g, ''), '50*100000000');
  const init = src.slice(src.indexOf('  initialize(args'), src.indexOf('  authorize(args'));
  // The KOIN the fee is paid in is the one the name service calls "koin" (no pretend KOIN to skip it).
  assert.match(init, /Arrays\.equal\(args\.koin, System\.getContractAddress\("koin"\)\)/);
  // Paid after the station's data is saved (so its authorize allows moving its own KOIN), and required.
  assert.ok(init.indexOf('this.info.put(n)') < init.indexOf('t.value = SETUP_FEE'));
  assert.match(init, /t\.from = this\.contractId;\s*t\.to = this\.feeTo\(\);\s*t\.value = SETUP_FEE;\s*const r = System\.call\(n\.koin, TRANSFER,[^\n]*\n\s*System\.require\(r\.code == 0,/);
  // KOIN the new account needs before Set up.
  assert.equal(setupKoinNeeded({ mainnet: true }), 15_000_000_000n);
  assert.equal(setupKoinNeeded(), 5_100_000_000n);
});

test('fee-free /3 code is trusted only at Carl\'s own station, and an upgrade may bring in only the newest code', async () => {
  const { LEGACY_STATIONS, UPGRADE_CODES, KNOWN_STATIONS, TEMPLATE_V3 } = await import('../src/sponsor.js');
  assert.deepEqual([...LEGACY_STATIONS], [KNOWN_STATIONS.mainnet[0].address]);
  assert.deepEqual(UPGRADE_CODES, { [TEMPLATE_SHA256]: TEMPLATE });
  assert.ok(!Object.values(UPGRADE_CODES).includes(TEMPLATE_V3));
  const src = readFileSync(new URL('../src/sponsor.js', import.meta.url), 'utf8');
  assert.match(src, /readStation\(\{ provider, nodeUrl, legacy = LEGACY_STATIONS \}, address\)/);
  assert.match(src, /knownTemplate === TEMPLATE_V3 && !legacy\.includes\(address\)/);
  // A station SET UP with /3 code (no set-up fee) and upgraded later is refused too, except Carl's own.
  assert.match(src, /const setupCodes = legacy\.includes\(address\) \? TEMPLATE_CODE\s*: Object\.fromEntries\(Object\.entries\(TEMPLATE_CODE\)\.filter\(\(\[, t\]\) => t !== TEMPLATE_V3\)\);/);
  assert.match(src, /describeUpgrade\(upgrade, \{[^}]*codes: UPGRADE_CODES/);
  assert.match(readFileSync(new URL('../../../site/mana-sponsor/app.js', import.meta.url), 'utf8'), /codes: UPGRADE_CODES/);
  // The set-up check counts Mana (KOIN's transfer needs Mana to cover it), not the KOIN balance.
  assert.match(src, /const manaHeld = BigInt\(await provider\.getAccountRc\(wallet\)\);\s*if \(manaHeld < need\)/);
});

test('paired approvals (template /5, Carl 2026-12-20): free stakes, with every other approve refused', async () => {
  const { checkPairs, PAIR_TEMPLATES, TEMPLATE_V3, TEMPLATE_V4 } = await import('../src/sponsor.js');
  assert.deepEqual([...PAIR_TEMPLATES], [TEMPLATE]);
  assert.ok(![TEMPLATE_V3, TEMPLATE_V4].some((t) => PAIR_TEMPLATES.includes(t)));
  const T = '1Mpmf2ERhjYpX7CCiM11WERuM4j17uT1sr';
  const V = '1LmgqBGctL9F2YkyjTXgieTXwnYHh8Y6Pm';
  const ok = { token: T, spender: V, entryPoint: 0x7bb5c436, amountField: 3, wires: [2, 2, 0, 2] };
  assert.deepEqual(checkPairs([ok]), [ok]);
  assert.deepEqual(checkPairs([]), []);
  assert.throws(() => checkPairs([{ ...ok, spender: T }]), /must differ/);
  assert.throws(() => checkPairs([{ ...ok, token: 'nope' }]), /as addresses/);
  assert.throws(() => checkPairs([ok], { station: V }), /never the station/);
  for (const e of [0x74e21680, 0x27f576ca, 0x859facc5, -1, 2 ** 32, 1.5]) assert.throws(() => checkPairs([{ ...ok, entryPoint: e }]), /method number/);
  for (const f of [0, 4, 5, 2.5, 'x']) assert.throws(() => checkPairs([{ ...ok, amountField: f }]), /uint64 field of the layout/);
  for (const w of [[], [2, 2, 0, 3], Array(33).fill(0), undefined]) assert.throws(() => checkPairs([{ ...ok, wires: w }]), /argument layout/);
  assert.throws(() => checkPairs([{ ...ok, spender: '1LmgqBGctL9F2YkyjTXgieTXwnYHh8Y6Pn' }]), /checked/, 'a typo in the address');
  assert.throws(() => checkPairs([ok, { ...ok, amountField: 1, wires: [0] }]), /listed twice/);
  assert.throws(() => checkPairs(Array.from({ length: 9 }, (_, k) => ({ ...ok, entryPoint: k + 1 }))), /at most 8/);
  const src = readFileSync(new URL('../contract/assembly/ManaSponsor.ts', import.meta.url), 'utf8');
  // Both paths allow at most one approve, only when pairedApprove says yes; transfers and burns never.
  const loops = src.match(/if \(call\.entry_point != APPROVE \|\| approves > 0 \|\| !this\.pairedApprove\(ops, k, payee\)\)/g) ?? [];
  assert.equal(loops.length, 2, 'senderPays and openPays both use the paired rule');
  const pa = src.slice(src.indexOf('  pairedApprove(ops'), src.indexOf('\n  }\n', src.indexOf('  pairedApprove(ops')));
  assert.match(pa, /k \+ 1 >= ops\.length/, 'the paired call is the very next operation');
  assert.match(pa, /next\.entry_point == TRANSFER \|\| next\.entry_point == APPROVE \|\| next\.entry_point == BURN/);
  assert.match(pa, /payee/, 'the approved tokens are the signer\'s own');
  assert.match(src, /const MAX_PAIRS: i32 = 8;/);
  // The paired call's arguments must follow the owner's layout exactly (no wire-type tricks), and varints be shortest.
  assert.match(pa, /f\.num > <u64>rule\.wires\.length \|\| <u64>rule\.wires\[<i32>f\.num - 1\] != f\.wire/);
  assert.match(src, /if \(n > 0 && byte == 0\) return v;/);
  assert.match(src, /isCheckedAddress\(p\.token\) && isCheckedAddress\(p\.spender\)/);
});

test('station allowance check: reads history only up to the set-up, includes KOIN and payment tokens; a failure is never a pass', async () => {
  const { checkStationAllowances, allowanceDanger, ALLOWANCE_UNCHECKED } = await import('../src/sponsor.js');
  const K = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';
  const T = '19WxDJ9Kcvx4VqQFkpwVmwVEy1hMuwXtQE';
  let seen;
  const info = { koin: K, setupTransaction: 'EiAB' }; // 0x122001
  const ok = await checkStationAllowances({}, 'x', { info, prices: [{ token: T }, { token: T }], mainnet: true, deps: { checkAccountAllowances: async (p, a, o) => { seen = o; return { rows: [], complete: true }; } } });
  assert.deepEqual(ok, { rows: [], complete: true });
  assert.equal(seen.network, 'mainnet');
  assert.equal(seen.untilTransaction, '0x122001');
  assert.deepEqual(seen.extraTokens, [K, T]);
  // No set-up transaction to stop at: never complete.
  assert.equal((await checkStationAllowances({}, 'x', { info: { koin: K }, deps: { checkAccountAllowances: async () => ({ rows: [], complete: true }) } })).complete, false);
  // A failed read: incomplete, not a pass.
  assert.deepEqual(await checkStationAllowances({}, 'x', { info, deps: { checkAccountAllowances: async () => { throw new Error('down'); } } }), { rows: [], complete: false });
  const row = { token: { symbol: 'KOIN', address: K }, spender: T };
  assert.match(allowanceDanger([row, row]), new RegExp(`gave ${T} permission to move its KOIN \\(and 1 more\\)`));
  assert.match(ALLOWANCE_UNCHECKED, /Don't buy a plan/);
});

test('readStation only uses chain ids it declares (a merge once left a renamed one behind)', () => {
  const src = readFileSync(new URL('../src/sponsor.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export async function readStation('), src.indexOf('export const ALLOWANCE_UNCHECKED'));
  const used = new Set([...body.matchAll(/isMainnetChainId\((\w+)\)/g)].map((m) => m[1]));
  assert.ok(used.size > 0);
  for (const name of used) assert.match(body, new RegExp(`(const|let) ${name}\\b|\\b${name} = `), `${name} is declared in readStation`);
});
