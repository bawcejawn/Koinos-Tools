// Mana sponsor page helpers: the station card and the "Check before you sign" lines say what happens, in plain words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STARTING_RULES, bigReview, giftDays, giftEffect, ownerReview, usedOfLimit, planReview, priceCard, priceLine, stationGauges, stationLines, walletGauge, walletLines } from '../src/mana-sponsor.js';
import { Serializer } from 'koilib';
import { MANA_SPONSOR_ABI } from '../src/abi.js';
import { DEFAULT_PRICES, MANA, TEMPLATE, TEMPLATE_CODE, checkRules, normalizeInfo, normalizePlan, normalizePrice, normalizeTicket, readStation } from '../src/sponsor.js';
import { MAINNET_CHAIN_ID_B64URL } from '../../kit/src/chain-id.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';

const A = '1AYz8RCnoafLnifMjJbgNb2aeW5CbZj8Tp';
const B = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
const NOW = Date.UTC(2026, 11, 11, 12);
const usd = { symbol: 'vUSDT', decimals: 8 };

test('gift length: days or weeks, at most 365 days', () => {
  assert.equal(giftDays('3', 1), 3);
  assert.equal(giftDays('2', 7), 14);
  assert.equal(giftDays('0', 7), 0);
  assert.throws(() => giftDays('53', 7), /365/);
  assert.throws(() => giftDays('1.5', 1), /whole number/);
  assert.throws(() => giftDays('-1', 1), /whole number/);
  assert.throws(() => giftDays('2', 3), /days or weeks/);
});

test('starting limits pass the same checks as the contract', () => {
  assert.deepEqual(checkRules(STARTING_RULES), { ...STARTING_RULES, treasury: '' });
});

test('the station card: paused, Mana, caps, where payments go', () => {
  const info = normalizeInfo({
    owner: A, paused: true, sold: String(20n * MANA), free_day: String(Math.floor(NOW / 86_400_000)), free_used: String(3n * MANA),
    rules: { max_rc: String(2n * MANA), free_day_cap: String(10n * MANA), keep_mana: String(MANA), sell_cap: String(100n * MANA) },
  });
  const lines = stationLines(info, 500n * MANA, NOW).join('\n');
  assert.match(lines, /Paused/);
  assert.match(lines, /Mana now: 500 Mana/);
  assert.match(lines, /Free wallets today: 3 Mana of 10 Mana/);
  assert.match(lines, /Plans sold: 20 Mana a day of 100 Mana/);
  assert.match(lines, new RegExp(`the owner \\(${A}\\)`));
  // Another day: today's use starts at 0.
  assert.match(stationLines(info, 0n, NOW + 86_400_000).join('\n'), /Free wallets today: 0 Mana/);
});

test('prices in words: Carl\'s starting prices', () => {
  const row = normalizePrice({ token: B, ...Object.fromEntries(Object.entries(DEFAULT_PRICES).map(([k, v]) => [k, String(v)])), active: true });
  assert.equal(priceLine(row, usd), 'vUSDT: 1,000 Mana a day: 1 day 0.03 vUSDT, 7 days 0.2 vUSDT, 30 days 0.75 vUSDT; big upload 0.05 vUSDT per 1,000 Mana (at least 5,000 Mana).');
  assert.match(priceLine({ ...row, active: false, price7d: 0n }, usd), /^\(not on sale\) .*1 day 0.03 vUSDT, 30 days/);
});

test('prices as a card (the page, Carl 2026-12-19): one tile per plan length, small notes, never a missing length', () => {
  const row = normalizePrice({ token: B, ...Object.fromEntries(Object.entries(DEFAULT_PRICES).map(([k, v]) => [k, String(v)])), active: true });
  assert.deepEqual(priceCard(row, usd), {
    title: 'Pay with vUSDT', active: true,
    tiles: [{ label: '1 day', price: '0.03 vUSDT' }, { label: '7 days', price: '0.2 vUSDT' }, { label: '30 days', price: '0.75 vUSDT' }],
    notes: ['Big upload: 0.05 vUSDT per 1,000 Mana (at least 5,000 Mana)'],
  });
  const card = priceCard({ ...row, active: false, price7d: 0n, bigPer1000: 0n, maxPerPurchase: 5n * 10n ** 8n }, null);
  assert.equal(card.title, `Pay with ${B}`);
  assert.deepEqual(card.tiles.map((t) => t.label), ['1 day', '30 days']);
  assert.equal(card.active, false);
  assert.match(card.notes.join(), /At most 5 /);
});

test('a wallet on the station: today, plan, gift, ticket', () => {
  const plan = normalizePlan({
    sender: A, label: 'bot', mana_per_day: String(5n * MANA), until: String(NOW + 86_400_000), paid: true, used_today: String(2n * MANA),
    gift_per_day: String(MANA), gift_until: String(NOW + 3600_000), used_total: String(9n * MANA), tx_count: '4',
  });
  const ticket = normalizeTicket({ payee: A, remaining: String(40n * MANA), until: String(NOW + 1000) });
  const lines = walletLines(plan, ticket, NOW).join('\n');
  assert.match(lines, /Today: 2 Mana used of 6 Mana \(bot\)/);
  assert.match(lines, /Plan: 5 Mana a day until 2026-12-12 12:00 UTC/);
  assert.match(lines, /Gift: 1 Mana more a day/);
  assert.match(lines, /not paid for/);
  assert.match(lines, /Big-upload ticket: 40 Mana left/);
  assert.deepEqual(walletLines(normalizePlan({}), null, NOW), ['This wallet is not on the station.']);
});

test('check before you sign: buying says the price, the owner gets it, no refunds', () => {
  const lines = planReview({ station: B, wallet: A, manaPerDay: 10n * MANA, days: 7, price: 200_000n, until: NOW, token: usd }).join('\n');
  assert.match(lines, /10 Mana, for 7 day\(s\)/);
  assert.match(lines, /You pay: 0.002 vUSDT, straight to the station's owner. No refunds./);
  assert.match(lines, /exactly 0.002 vUSDT/);
  assert.match(bigReview({ station: B, wallet: A, manaAmount: 5000n * MANA, price: 25_000_000n, until: NOW, token: usd }).join('\n'), /5,000 Mana.*own contract/);
  assert.match(bigReview({ station: B, wallet: A, manaAmount: 5000n * MANA, price: 25_000_000n, until: NOW, token: usd }).join('\n'), /exactly 0.25 vUSDT, then buy/);
});

test('check before you sign: every owner action in words', () => {
  const s = { station: B };
  assert.match(ownerReview('set_sender', { sender: A, manaPerDay: 5n * MANA, until: 0, contracts: [], allowTransfers: false }, s).join('\n'), /5 Mana a day, free, no end.*\n.*any contract.*\n.*not paid for/);
  assert.match(ownerReview('gift_mana', { sender: A, manaPerDay: MANA, days: 14, nowMs: NOW }, s).join('\n'), /1 Mana more a day, free, until /);
  assert.match(ownerReview('gift_mana', { sender: A, days: 0 }, s).join('\n'), /End the gift/);
  assert.match(ownerReview('remove_sender', { sender: A }, s).join('\n'), /no refund/);
  assert.match(ownerReview('withdraw', { to: A, value: 150_000_000n }, s).join('\n'), /Send 1.5 KOIN/);
  assert.match(ownerReview('set_owner', { owner: A }, s).join('\n'), /can do nothing/);
  assert.match(ownerReview('set_paused', { paused: true }, s).join('\n'), /Pause/);
  assert.match(ownerReview('set_rules', { rules: checkRules(STARTING_RULES) }, s).join('\n'), /Most per transaction 5 Mana/);
  // The set-up page's chips say the same starting limit, with room for the station's own check.
  assert.match(readFileSync(new URL('../../../site/mana-sponsor/index.html', import.meta.url), 'utf8'), /<li>5 Mana per transaction<\/li>/);
  assert.match(ownerReview('set_price', { token: B, ...DEFAULT_PRICES, max_per_purchase: 0n }, { ...s, token: usd }).join('\n'), /30 days 0.75 vUSDT[\s\S]*no limit/);
  assert.throws(() => ownerReview('nope', {}, s), /Unknown/);
});

test('gift review: end date, extend or replace, the station cap', () => {
  const DAYMS = 86400000;
  const now = 1_800_000_000_000;
  const running = { sender: A, paid: false, manaPerDay: 0n, giftPerDay: 5n * MANA, giftUntil: now + 3 * DAYMS };
  // Same amount: days go after the current end.
  const same = giftEffect(running, 5n * MANA, 7, now);
  assert.equal(same.until, now + 10 * DAYMS);
  assert.equal(same.extends, true);
  assert.equal(same.replaces, null);
  // Another amount: starts now, the old gift is dropped.
  const other = giftEffect(running, 2n * MANA, 7, now);
  assert.equal(other.until, now + 7 * DAYMS);
  assert.deepEqual(other.replaces, { perDay: 5n * MANA, until: now + 3 * DAYMS });
  // An ended gift or no record: from now.
  assert.equal(giftEffect({ ...running, giftUntil: now - 1 }, 5n * MANA, 1, now).until, now + DAYMS);
  assert.equal(giftEffect(null, 5n * MANA, 1, now).until, now + DAYMS);
  const s = { station: B };
  const text = (a) => ownerReview('gift_mana', { sender: A, nowMs: now, ...a }, s).join('\n');
  assert.match(text({ manaPerDay: 2n * MANA, days: 7, current: running, giftDayCap: 100n * MANA }), /Replaces its current gift of 5 Mana a day/);
  assert.match(text({ manaPerDay: 5n * MANA, days: 7, current: running, giftDayCap: 100n * MANA }), /Adds 7 day\(s\) after its current gift ends/);
  assert.match(text({ manaPerDay: 5n * MANA, days: 7, current: null, giftDayCap: 0n }), /Warning: the station's gift Mana a day is 0/);
  assert.match(text({ manaPerDay: 500n * MANA, days: 7, current: null, giftDayCap: 100n * MANA }), /Warning: more than the station's gift Mana/);
  assert.doesNotMatch(text({ manaPerDay: 5n * MANA, days: 7, current: null, giftDayCap: 100n * MANA }), /Warning/);
  assert.match(text({ days: 0, current: running }), /leaves the station's list/);
  assert.doesNotMatch(text({ days: 0, current: { ...running, manaPerDay: MANA } }), /leaves/);
});

test('used today: a plan that ended mid-day does not eat into the gift', () => {
  const now = 1_800_000_000_000;
  const plan = { sender: A, paid: true, manaPerDay: 100n * MANA, until: now - 1, giftPerDay: 50n * MANA, giftUntil: now + 86400000, usedToday: 100n * MANA, giftUsedToday: 0n };
  assert.equal(usedOfLimit(plan, now), 0n);
  assert.equal(usedOfLimit({ ...plan, usedToday: 110n * MANA, giftUsedToday: 10n * MANA }, now), 10n * MANA);
  assert.equal(usedOfLimit({ ...plan, until: now + 1 }, now), 100n * MANA);
  assert.throws(() => ownerReview('gift_mana', { sender: A, manaPerDay: MANA, days: 365, nowMs: now, current: { ...plan, giftPerDay: MANA } }, { station: B }), /365 days/);
  assert.match(ownerReview('gift_mana', { sender: A, manaPerDay: MANA, days: 3, nowMs: now, current: null, currentUnknown: true }, { station: B }).join('\n'), /Could not read/);
});

test('a gift that is used up for today is not said to be left', async () => {
  const { stationOffer } = await import('../src/mana-sponsor.js');
  const day = Math.floor(NOW / 86_400_000);
  const info = normalizeInfo({ owner: A, free_day: String(day), gift_used: String(5n * MANA), rules: { max_rc: String(5n * MANA), gift_day_cap: String(100n * MANA), free_day_cap: String(100n * MANA) } });
  const plan = { sender: A, paid: false, manaPerDay: 0n, until: 1, giftPerDay: 5n * MANA, giftUntil: NOW + 86_400_000, usedToday: 0n, giftUsedToday: 0n };
  const offer = (over, i = info) => stationOffer({ info: i, rc: 1000n * MANA, plan: { ...plan, ...over } }, NOW);
  assert.match(offer({}), /Your wallet has 5 Mana a day here/);
  const full = normalizeInfo({ owner: A, free_day: String(day), gift_used: String(100n * MANA), rules: { max_rc: String(5n * MANA), gift_day_cap: String(100n * MANA), free_day_cap: String(100n * MANA) } });
  assert.match(offer({}, full), /used up: nothing is left/, 'every gift of the day is given');
  // Its own gift is used, and the free wallets' share of the day is gone: its other 5 Mana can't be paid either.
  const both = normalizeInfo({ owner: A, free_day: String(day), free_used: String(100n * MANA), gift_used: String(5n * MANA), rules: { max_rc: String(5n * MANA), gift_day_cap: String(100n * MANA), free_day_cap: String(100n * MANA) } });
  assert.match(offer({ manaPerDay: 5n * MANA, until: 0, usedToday: 5n * MANA, giftUsedToday: 5n * MANA }, both), /used up: nothing is left/);
});

test('meters: today out of each cap, full at the cap, off when the cap is 0, a new day starts empty', () => {
  const info = normalizeInfo({
    owner: A, sold: String(20n * MANA), free_day: String(Math.floor(NOW / 86_400_000)), free_used: String(3n * MANA), gift_used: String(50n * MANA),
    rules: { free_day_cap: String(10n * MANA), gift_day_cap: String(20n * MANA), sell_cap: String(100n * MANA), big_cap: '0' },
  });
  const [free, gift, sold, big] = stationGauges(info, NOW);
  assert.deepEqual([free.label, free.permille, free.text], ['Free wallets today', 300, '3 Mana of 10 Mana']);
  assert.equal(gift.permille, 1000, 'more than the cap shows as full, never past it');
  assert.equal(sold.permille, 200);
  assert.deepEqual([big.permille, big.text], [0, 'off']);
  assert.equal(stationGauges(info, NOW + 86_400_000)[0].permille, 0);
  const plan = normalizePlan({ sender: A, mana_per_day: String(5n * MANA), until: String(NOW + 86_400_000), paid: true, used_today: String(2n * MANA) });
  const me = walletGauge(plan, NOW);
  assert.deepEqual([me.label, me.permille, me.text], ['Your Mana today', 400, '2 Mana of 5 Mana']);
  assert.equal(walletGauge(normalizePlan({}), NOW), null);
});

test('open mode in words: the owner\'s box, the station card, a wallet not on the list', async () => {
  const { openGauges, openLines, openWalletLines, parseTargets, targetsText } = await import('../src/mana-sponsor.js');
  const { normalizeOpen, normalizeOpenWallet } = await import('../src/sponsor.js');
  const targets = parseTargets(`${A}\n\n  ${B} 0x12ab34cd  \n`);
  assert.deepEqual(targets, [{ contract: A, entryPoint: 0 }, { contract: B, entryPoint: 0x12ab34cd }]);
  assert.equal(targetsText(targets), `${A}\n${B} 0x12ab34cd`);
  assert.throws(() => parseTargets('not-an-address'), /contract address/);
  assert.throws(() => parseTargets(`${A} transfer`), /method number/);
  assert.throws(() => parseTargets(`${A} 0x1 0x2`), /contract address/);

  const on = { on: true, walletDay: 20n * MANA, walletWeek: 100n * MANA, poolDay: 20_000n * MANA, hourPct: 10, targets };
  const lines = ownerReview('set_open', on, { station: B }).join('\n');
  assert.match(lines, /ANY wallet is paid for, with no sign-up/);
  assert.match(lines, /20 Mana a day, 100 Mana a week \(weeks start Monday 00:00 UTC\)/);
  assert.match(lines, /20,000 Mana a day, at most 10% of that in one hour/);
  assert.ok(lines.includes(`${A} (any method); ${B} (method 0x12ab34cd)`));
  assert.match(lines, /must sign its own transaction/);
  assert.match(ownerReview('set_open', { on: false }, { station: B }).join('\n'), /Open mode OFF/);
  assert.match(ownerReview('set_open', { ...on, walletWeek: 0n, hourPct: 0 }, { station: B }).join('\n'), /no weekly limit\.\n.*20,000 Mana a day\./);

  const day = Math.floor(NOW / 86_400_000);
  const open = normalizeOpen({ rules: { on: true, wallet_day: String(20n * MANA), wallet_week: String(100n * MANA), pool_day: String(20_000n * MANA), hour_pct: 10, targets: [{ contract: A }] }, counters: { day: String(day), used_day: String(500n * MANA), hour: String(Math.floor(NOW / 3_600_000)), used_hour: String(200n * MANA) } });
  assert.match(openLines(open, NOW).join('\n'), /Any wallet gets 20 Mana a day and 100 Mana a week[\s\S]*500 Mana of 20,000 Mana/);
  assert.deepEqual(openGauges(open, NOW).map((g) => g.text), ['500 Mana of 20,000 Mana', '200 Mana of 2,000 Mana']);
  assert.deepEqual(openGauges(open, NOW + 86_400_000).map((g) => g.text), ['0 Mana of 20,000 Mana', '0 Mana of 2,000 Mana']); // a new day
  assert.deepEqual(openLines(normalizeOpen({}), NOW), ['🌐 Open mode: off (only wallets on the list are paid for).']);
  assert.deepEqual(openGauges(normalizeOpen({}), NOW), []);
  const w = normalizeOpenWallet({ wallet: A, day: String(day), used_day: String(5n * MANA), week: String(Math.floor((day + 3) / 7)), used_week: String(30n * MANA) });
  assert.match(openWalletLines(open, w, NOW).join('\n'), /5 Mana used of 20 Mana today[\s\S]*30 Mana used of 100 Mana \(a new week starts 2026-12-14 00:00 UTC\)/);
  assert.match(openWalletLines(open, normalizeOpenWallet({}), NOW)[0], /0 Mana used of 20 Mana today/);
  assert.deepEqual(openWalletLines(normalizeOpen({}), w, NOW), []);
});

test('open mode review fixes: block a wallet, "any method" warned, 0x0 refused, the pool can be used up by one person', async () => {
  const { openWalletLines, parseTargets } = await import('../src/mana-sponsor.js');
  const { normalizeOpen, normalizeOpenWallet, buildOwnerOperation, ENTRY } = await import('../src/sponsor.js');
  assert.throws(() => parseTargets(`${A} 0x0`), /Leave the method out/);
  const on = { on: true, walletDay: 20n * MANA, walletWeek: 0n, poolDay: 100n * MANA, hourPct: 0, targets: [{ contract: A, entryPoint: 0 }] };
  const lines = ownerReview('set_open', on, { station: B }).join('\n');
  assert.match(lines, /"Any method" means every method/);
  assert.match(lines, /one person with many wallets can use up the daily amount/);
  assert.doesNotMatch(ownerReview('set_open', { ...on, targets: [{ contract: A, entryPoint: 5 }] }, { station: B }).join('\n'), /Any method/);
  assert.match(ownerReview('set_open_block', { wallet: A }, { station: B }).join('\n'), /Stop open play for 1AYz/);
  assert.match(ownerReview('set_open_block', { wallet: A, blocked: false }, { station: B }).join('\n'), /Allow open play again/);
  const op = await buildOwnerOperation(B, 'set_open_block', { wallet: A });
  assert.equal(op.call_contract.entry_point, ENTRY.set_open_block);
  await assert.rejects(buildOwnerOperation(B, 'set_open_block', { wallet: B }), /wallet address/);
  const open = normalizeOpen({ rules: { on: true, wallet_day: String(20n * MANA), pool_day: '1', targets: [{ contract: A }] } });
  assert.deepEqual(openWalletLines(open, normalizeOpenWallet({ wallet: A, blocked: true }), NOW), ['Open play: the owner stopped it for this wallet.']);
});

test('handing the station over: an offer, then the new owner accepts (audit 3, Dec 19)', async () => {
  const { buildOwnerOperation, ENTRY, normalizeInfo: info } = await import('../src/sponsor.js');
  assert.match(ownerReview('set_owner', { owner: A }, { station: B }).join('\n'), /Nothing changes until that wallet accepts it/);
  assert.match(ownerReview('set_owner', { owner: '' }, { station: B }).join('\n'), /Cancel the offer/);
  assert.match(ownerReview('accept_owner', {}, { station: B }).join('\n'), /your wallet becomes its owner/);
  assert.equal((await buildOwnerOperation(B, 'accept_owner')).call_contract.entry_point, ENTRY.accept_owner);
  assert.equal((await buildOwnerOperation(B, 'set_owner', { owner: '' })).call_contract.entry_point, ENTRY.set_owner);
  await assert.rejects(buildOwnerOperation(B, 'set_owner', { owner: `${A.slice(0, -1)}${A.at(-1) === 'p' ? 'q' : 'p'}` }), /checked/);
  assert.match(stationLines(info({ owner: A, offered_owner: B, rules: {} }), 0n).join('\n'), /offered to 199c.*not accepted yet/);
});

test('the "I need Mana" tab: ways to get Mana, and a plan\'s total as the person types (Carl, 2026-12-19)', async () => {
  const { waysToGetMana, planTotal, ownerTodo } = await import('../src/mana-sponsor.js');
  const row = normalizePrice({ token: B, ...Object.fromEntries(Object.entries(DEFAULT_PRICES).map(([k, v]) => [k, String(v)])), active: true });
  const off = waysToGetMana({ open: { on: false }, prices: [] });
  assert.deepEqual(off.map((w) => w.state), ['off', 'ask', 'off']);
  assert.match(off[2].text, /not set prices/);
  const on = waysToGetMana({ open: { on: true, walletDay: 60n * MANA, targets: [{}, {}] }, prices: [row], ownerShort: '1abc…wxyz' });
  assert.deepEqual(on.map((w) => w.state), ['on', 'ask', 'on']);
  assert.match(on[0].text, /60 Mana a day free on 2 app contracts/);
  assert.match(on[1].text, /1abc…wxyz/);
  assert.deepEqual(waysToGetMana({ open: { on: true, walletDay: MANA, targets: [{}] }, stop: 'Not now.' })[0], { icon: '🌐', title: 'Free play', state: 'off', text: 'Not now.' });
  // An inactive price row is not "selling".
  assert.equal(waysToGetMana({ prices: [{ ...row, active: false }] })[2].state, 'off');
  assert.equal(waysToGetMana({ prices: [{ ...row, price1d: 0n, price7d: 0n, price30d: 0n }] })[2].state, 'off', 'on sale at no price = not selling');

  assert.deepEqual(planTotal(row, 25n * MANA, '7', usd), { ok: true, price: 500_000n, text: '0.005 vUSDT', detail: '25 Mana a day for 7 days' });
  assert.equal(planTotal(null, MANA, 7, usd).ok, false);
  assert.match(planTotal(row, 0n, 7, usd).text, /how much Mana/);
  assert.match(planTotal({ ...row, price1d: 0n }, MANA, '1', usd).text, /1 day is not for sale/);

  const todo = ownerTodo({ rc: 50n * MANA, rules: { keepMana: 100n * MANA }, prices: [], open: { on: false } });
  assert.deepEqual(todo.map((t) => [t.job, t.done]), [['koin', false], ['prices', false], ['open', false]]);
  assert.match(todo[0].text, /can pay for nothing yet/);
  const done = ownerTodo({ rc: 300n * MANA, rules: { keepMana: 100n * MANA }, prices: [row], open: { on: true, walletDay: 60n * MANA, targets: [{}] } });
  assert.ok(done.every((t) => t.done));
  assert.match(done[0].text, /200 Mana ready/);
  assert.match(done[2].text, /1 covered contract\./);
});

test('one line says what a station gives, and never promises Mana it can not pay', async () => {
  const { stationOffer } = await import('../src/mana-sponsor.js');
  const price = normalizePrice({ token: B, ...Object.fromEntries(Object.entries(DEFAULT_PRICES).map(([k, v]) => [k, String(v)])), active: true });
  const open = { on: true, walletDay: 60n * MANA, poolDay: 100n * MANA, targets: [{}] };
  const day = Math.floor(NOW / 86_400_000);
  const row = (r) => normalizePlan({ sender: B, ...r });
  const paid = (n) => row({ mana_per_day: String(BigInt(n) * MANA), until: String(NOW + 864e5) });
  const base = { info: { paused: false, rules: { keepMana: 100n * MANA } }, rc: 500n * MANA, prices: [price], open };
  assert.match(stationOffer(base), /^Any wallet can use 60 Mana a day free here, in the apps this station covers\.$/);
  assert.match(stationOffer({ ...base, plan: paid(5) }, NOW), /^Your wallet has 5 Mana a day here\.$/);
  assert.match(stationOffer({ ...base, open: { on: true, walletDay: MANA, targets: [] } }), /buy Mana by the day/, 'open mode that covers no app gives nothing');
  assert.match(stationOffer({ ...base, open: { on: false } }), /buy Mana by the day/);
  assert.match(stationOffer({ ...base, open: { on: false }, prices: [{ ...price, active: false }] }), /only to wallets its owner adds/);
  for (const plan of [null, paid(5)]) {
    assert.match(stationOffer({ ...base, plan, info: { ...base.info, paused: true } }, NOW), /paused/);
    assert.match(stationOffer({ ...base, plan, rc: 100n * MANA }, NOW), /no Mana to give/);
  }
  // What is true for this wallet today wins (review of PR 338): never a plan that ended, nor free play it can't use.
  const gift = { gift_per_day: String(5n * MANA), gift_until: String(NOW + 864e5) };
  assert.match(stationOffer({ ...base, plan: row({ mana_per_day: String(500n * MANA), until: String(NOW - 1), ...gift }) }, NOW), /^Your wallet has 5 Mana a day here\.$/);
  assert.match(stationOffer({ ...base, open: { on: false }, prices: [], plan: row(gift) }, NOW), /^Your wallet has 5 Mana a day here\.$/);
  assert.match(stationOffer({ ...base, plan: row({ ...gift, day: String(day), used_today: String(5n * MANA), gift_used_today: String(5n * MANA) }) }, NOW), /has used its 5 Mana for today/);
  assert.match(stationOffer({ ...base, plan: { ...paid(5), contracts: [A] } }, NOW), /only for the contracts its owner picked/);
  assert.match(stationOffer({ ...base, plan: row({ mana_per_day: String(5n * MANA), until: String(NOW - 1) }) }, NOW), /^Any wallet can use/, 'an ended plan gives nothing');
  assert.match(stationOffer({ ...base, openWallet: { wallet: B, blocked: true } }, NOW), /^The owner stopped free Mana for your wallet\. You can buy/);
  assert.match(stationOffer({ ...base, open: { ...open, day, usedDay: 100n * MANA } }, NOW), /^Today's free Mana is used up here/);
  const hour = Math.floor(NOW / 3_600_000);
  assert.match(stationOffer({ ...base, open: { ...open, hourPct: 10, hour, usedHour: 10n * MANA } }, NOW), /^This hour's free Mana is used up here/);
  assert.match(stationOffer({ ...base, open: { ...open, hourPct: 10, hour: hour - 1, usedHour: 10n * MANA } }, NOW), /^Any wallet can use/);
  assert.match(stationOffer({ ...base, open: { ...open, day: day - 1, usedDay: 100n * MANA } }, NOW), /^Any wallet can use/, 'yesterday does not count');
  assert.match(stationOffer({ ...base, openWallet: { wallet: B, day, usedDay: 60n * MANA } }, NOW), /has used its free 60 Mana for today/);
  // The contract's own rules (openPays, senderPays): no second allowance on the day a plan ended, and Mana held for tickets.
  assert.match(stationOffer({ ...base, plan: row({ mana_per_day: String(5n * MANA), until: String(NOW - 1), used_today: '1' }) }, NOW), /free play starts tomorrow/);
  assert.match(stationOffer({ ...base, info: { ...base.info, bigOpen: 400n * MANA } }, NOW), /no Mana to give/);
  // (Read the way the page reads it: the chain's day is a BigInt there.)
  const { normalizeInfo: asRead } = await import('../src/sponsor.js');
  const station = (r = {}, caps = {}) => asRead({ owner: A, rules: { keep_mana: String(100n * MANA), free_day_cap: String(50n * MANA), gift_day_cap: String(20n * MANA), ...caps },
    free_day: String(day), free_used: String(50n * MANA), gift_used: '0', ...r });
  const capped = station();
  assert.match(stationOffer({ ...base, info: capped, plan: paid(5) }, NOW), /nothing is left for your wallet/);
  assert.match(stationOffer({ ...base, info: capped, plan: { ...paid(5), paid: true } }, NOW), /^Your wallet has 5 Mana a day here/, 'a bought plan does not share the free Mana');
  assert.match(stationOffer({ ...base, info: capped, plan: row(gift) }, NOW), /^Your wallet has 5 Mana a day here/, 'gifts have a daily cap of their own');
  assert.match(stationOffer({ ...base, info: station({ gift_used: String(20n * MANA) }), plan: row(gift) }, NOW), /nothing is left/);
  assert.match(stationOffer({ ...base, info: station({ free_day: String(day - 1) }), plan: paid(5) }, NOW), /^Your wallet has 5 Mana a day here/, 'yesterday does not count');
  // Own Mana all used by the wallet, gift Mana all used by others: nothing is left, though neither says so alone.
  const both = row({ mana_per_day: String(5n * MANA), until: '0', ...gift, used_today: String(5n * MANA) });
  assert.match(stationOffer({ ...base, info: station({ gift_used: String(20n * MANA) }), plan: both }, NOW), /nothing is left for your wallet/);
  assert.match(stationOffer({ ...base, info: capped, plan: both }, NOW), /^Your wallet has 10 Mana a day here/);
  assert.doesNotMatch(stationOffer({ ...base, info: station({ free_day: '0' }, { free_day_cap: '0' }), plan: paid(5) }, NOW), /has 5 Mana|tomorrow/, 'a station that gives free wallets nothing');
  const { freePlayStop, waysToGetMana } = await import('../src/mana-sponsor.js');
  assert.match(freePlayStop({ ...base, plan: paid(5) }, NOW), /its own Mana here, 5 Mana a day/);
  assert.equal(waysToGetMana({ open, prices: [price], paused: true })[2].state, 'off');
});

test('the Check before you sign box says where the money goes on a /4 station', () => {
  const base = { station: A, wallet: B, manaPerDay: 10n * MANA, days: 7, price: 2_000_000n, until: NOW, token: usd };
  assert.match(planReview(base).join('\n'), /You pay: 0\.02 vUSDT, straight to the station's owner\. No refunds\./);
  const withFee = planReview({ ...base, fee: 200_000n }).join('\n');
  assert.match(withFee, /You pay: 0\.02 vUSDT\. 0\.002 vUSDT \(10%\) goes to Koinos Tools \(199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB\) and 0\.018 vUSDT to the station's owner\. No refunds\./);
  assert.match(bigReview({ station: A, wallet: B, manaAmount: 5000n * MANA, price: 25_000_000n, until: NOW, token: usd, fee: 2_500_000n }).join('\n'), /0\.025 vUSDT \(10%\) goes to Koinos Tools/);
});

test('use this station in your app: code, AI prompt, method numbers, the would-pay answer in plain words', async () => {
  const { appPrompt, appSnippet, parseMethod, payCheckText } = await import('../src/mana-sponsor.js');
  const S = '18VkxffUCmCc23zS51mkrbijn7ibLNZXHN';
  const code = appSnippet(S, { maxRc: 450_000_000n });
  assert.match(code, new RegExp(`const STATION = '${S}'`));
  assert.match(code, /payer: STATION, payee: playerAddress, rcLimit: '450000000' \}, \/\/ at most 4\.5 Mana/);
  assert.match(appSnippet(S), /rcLimit: '100000000'/); // 1 Mana when the limit isn't known
  assert.throws(() => appSnippet('nope'), /Station/);
  const p = appPrompt(S, { targets: [{ contract: '1LmgqBGctL9F2YkyjTXgieTXwnYHh8Y6Pm', entryPoint: 0 }, { contract: '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz', entryPoint: 0xdc6f17bb }], maxRc: 450_000_000n });
  assert.match(p, new RegExp(`Mana Station address \\(mainnet\\): ${S}`));
  assert.match(p, /- 1LmgqBGctL9F2YkyjTXgieTXwnYHh8Y6Pm \(any method\)\n- 1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz \(only method 0xdc6f17bb\)/);
  assert.match(p, /never above 4\.5 Mana \(450000000 in rc_limit units\)/);
  assert.match(p, /must still sign it in their own wallet/);
  assert.match(p, /Never put token transfers, approvals or burns/);
  assert.match(p, /send the same transaction again with the user as payer/);
  // Knode, Dec 20: rc_limit 4.0 for a 3.30 Mana batch was refused ("insufficient rc"): the station's own check adds Mana.
  assert.match(p, /PLUS 1\.5 Mana for the station's own check \(it runs once per transaction/);
  assert.match(p, /insufficient rc/);
  assert.match(appPrompt(S), /covers no contracts in open mode yet/);
  assert.match(appPrompt(S, { targets: [{ contract: S, entryPoint: 0 }], openOn: false }), /open mode is OFF/);
  assert.match(appPrompt(S, { network: 'a test network, not mainnet' }), /Mana Station address \(a test network, not mainnet\)/);
  assert.equal(parseMethod(''), 0);
  assert.equal(parseMethod(' 0xdc6f17bb '), 0xdc6f17bb);
  assert.throws(() => parseMethod('dc6f17bb'), /not a method number/);
  assert.throws(() => parseMethod('0x0'), /not a method/);
  assert.throws(() => parseMethod('0x123456789'), /not a method number/);
  assert.equal(payCheckText({ ok: true, kind: 'open', leftToday: 60n * MANA, leftWeek: 420n * MANA }),
    '✅ Yes, through open mode (free play). After it, this wallet has 60 Mana left today, 420 Mana this week. The wallet must sign the transaction itself. This checks the station\'s limits, not what the transaction will cost: set its Mana (rc_limit) to what it costs when the wallet pays plus 1.5 Mana, or the node stops it with "insufficient rc".');
  assert.match(payCheckText({ ok: true, kind: 'sender', leftToday: 5n * MANA, leftWeek: 0n }), /through its list of wallets\. After it, this wallet has 5 Mana left today\. /);
  assert.equal(payCheckText({ ok: false, reason: 'contract not covered.' }), '❌ No, the station would not pay: contract not covered.');
  assert.match(payCheckText({ ok: false, reason: '' }), /no reason given\.$/);
  assert.match(payCheckText({ ok: true, kind: 'open', leftToday: MANA, leftWeek: 0n }, { noMethod: true }), /no method: a transfer, approve or burn is never paid for/);
});

test('Mana for people to read: grouped, no long tail of decimals (Carl, Dec 20: "100144.39485184")', async () => {
  const { manaEasy } = await import('../src/mana-sponsor.js');
  assert.equal(manaEasy(10_014_439_485_184n), '100,144');
  assert.equal(manaEasy(2_000_000_000_000n), '20,000');
  assert.equal(manaEasy(450_000_000n), '4.5');
  assert.equal(manaEasy(25_000_000n), '0.25');
  assert.equal(manaEasy(9_999_000_000n), '99.99');
  assert.equal(manaEasy(10_000_000_000n), '100');
  assert.equal(manaEasy(0n), '0');
  assert.equal(manaEasy(-150_000_000n), '-1.5');
  // "Check before you sign" keeps every decimal (review finding): only meters round.
  const { manaExact, ownerReview } = await import('../src/mana-sponsor.js');
  assert.equal(manaExact(15_050_000_000n), '150.5');
  assert.equal(manaExact(500_025_000_000n), '5,000.25');
  assert.equal(manaExact(400_000n), '0.004');
  assert.match(ownerReview('set_sender', { sender: '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz', manaPerDay: 250_500_000n }, { station: '18VkxffUCmCc23zS51mkrbijn7ibLNZXHN' }).join('\n'), /2\.505 Mana/);
});

test('paired approvals on the page: the box, the review and the station card', async () => {
  const { parsePairs, pairsText, pairLines } = await import('../src/mana-sponsor.js');
  const T = '1Mpmf2ERhjYpX7CCiM11WERuM4j17uT1sr';
  const V = '1LmgqBGctL9F2YkyjTXgieTXwnYHh8Y6Pm';
  const pairs = parsePairs(`\n ${T} ${V} 0x7bb5c436 3 bytes,address,uint64,string \n${T} ${V} 0x1fca9c49 2 bytes,uint64,fixed32\n`);
  assert.deepEqual(pairs, [
    { token: T, spender: V, entryPoint: 0x7bb5c436, amountField: 3, wires: [2, 2, 0, 2] },
    { token: T, spender: V, entryPoint: 0x1fca9c49, amountField: 2, wires: [2, 0, 5] },
  ]);
  assert.deepEqual(parsePairs(pairsText(pairs)), pairs);
  assert.deepEqual(parsePairs(''), []);
  for (const bad of [`${T} ${V} 0x7bb5c436 3`, `${T} ${V} 7bb5c436 3 bytes,bytes,uint64`, `${T} ${V} 0x7bb5c436 3 bytes,bytes,uint64 x`, `nope ${V} 0x7bb5c436 3 bytes,bytes,uint64`,
    `${T} ${V} 0x7bb5c436 x bytes,bytes,uint64`, `${T} ${V} 0x7bb5c436 3 bytes,bytes,uint32`, `${T} ${V} 0x7bb5c436 3 bytes,bytes,sint64`, `${T} ${V} 0x7bb5c436 3 bytes,bytes,string`,
    `${T} ${V} 0x7bb5c436 4 bytes,bytes,uint64`, `${T} ${V} 0x7bb5c436 3 bytes,bytes,uint64,group`]) {
    assert.throws(() => parsePairs(bad), /Paired approvals[:,]/, bad);
  }
  const on = ownerReview('set_pairs', { pairs }, { station: '1S' }).join('\n');
  assert.match(on, /ONLY when the very next call/);
  assert.match(on, /0x7bb5c436 with the amount in field 3, which the contract must read as a uint64 \(arguments: bytes,bytes,uint64,bytes\)/);
  assert.throws(() => parsePairs(`${T} ${V} 0x7bb5c436 3 bytes,bytes,varint`), /must be a uint64/, 'the amount: uint64 only');
  assert.throws(() => parsePairs(`${T} ${V} 0x7bb5c436 3 bytes,constructor,uint64`), /field types can be/);
  assert.match(ownerReview('set_pairs', { pairs, current: 2 }, { station: '1S' }).join('\n'), /replaces your current list \(2 pairs\)/);
  assert.match(on, /signing wallet's own/);
  assert.match(on, /transfers and burns are still never paid for/);
  assert.match(ownerReview('set_pairs', { pairs: [] }, { station: '1S' }).join('\n'), /OFF/);
  assert.deepEqual(pairLines(null), [], 'older stations: no line');
  assert.match(pairLines([])[0], /off/);
  assert.match(pairLines(pairs)[0], /these calls/);
});

test('a station is never read as good when the node will not say which chain it is on', async (t) => {
  // The real-KOIN check only applies on mainnet, so without a chain id it can not be made: that is a "try again".
  const code = Object.entries(TEMPLATE_CODE).find(([, name]) => name === TEMPLATE)[0];
  const hash = Uint8Array.from([0x12, 0x20, ...Buffer.from(code, 'hex')]);
  const metadata = Buffer.from(encodeMessage([[1, encodeMessage([[1, hash], [3, true], [4, true], [5, true]])]])).toString('base64url');
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  globalThis.fetch = async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value: metadata } }));
  const info = await new Serializer(MANA_SPONSOR_ABI.koilib_types).serialize({ template: TEMPLATE, koin: A, owner: B }, 'sponsor.station_info');
  const station = (getChainId) => readStation({ nodeUrl: 'https://node.example', provider: { getChainId, readContract: async () => ({ result: Buffer.from(info).toString('base64url') }) } }, A);

  const silent = await station(async () => { throw new Error('busy'); });
  assert.equal(silent.sealed, true);
  assert.equal(silent.proven, false);
  assert.match(silent.reason, /did not say which chain/);
  const mainnet = await station(async () => MAINNET_CHAIN_ID_B64URL);
  assert.match(mainnet.reason, /KOIN contract that is not the real one/);
});

test('station notices: announced code with its date, and a check that did not finish; silent otherwise', async () => {
  const { stationNotices } = await import('../src/mana-sponsor.js');
  const { ALLOWANCE_UNCHECKED, TEMPLATE_SHA256 } = await import('../src/sponsor.js');
  const upgrade = { pendingHash: TEMPLATE_SHA256, readyAt: BigInt(Date.UTC(2026, 11, 25, 21, 30)), expiresAt: BigInt(Date.UTC(2027, 0, 1, 21, 30)) };
  const [announced, ...none] = stationNotices({ upgradeLevel: 'announced', upgrade, allowanceWarning: '' });
  assert.equal(none.length, 0);
  assert.match(announced, /^🔧 New code is announced for this station: .*It can go in from 2026-12-25 21:30 UTC \(\w{3}, Dec 2[56], \d{1,2}:\d{2}\s[AP]M your time\)\. Until then the station keeps the code it has\.$/);
  assert.ok(announced.includes(`${TEMPLATE} (fingerprint ${TEMPLATE_SHA256.slice(0, 12)}…), published by Koinos Tools`));
  assert.match(stationNotices({ upgradeLevel: 'ready', upgrade })[0], /at any moment now, until 2027-01-01 21:30 UTC \(.* your time\)\./);
  const both = stationNotices({ upgradeLevel: 'announced', upgrade, allowanceWarning: ALLOWANCE_UNCHECKED });
  assert.equal(both.length, 2);
  assert.match(both[0], /^⚠️ This node could not check .*Don't buy a plan or send it KOIN/, 'the warning about money comes first');
  for (const upgradeLevel of ['upgradeable', 'sealed']) assert.deepEqual(stationNotices({ upgradeLevel, upgrade, allowanceWarning: '' }), []);
  assert.deepEqual(stationNotices(null), []);
});

test('paused Vortex bridge tokens: an owner may collect in them, and everyone sees the plain fact', async () => {
  const { pausedBridgeNote, pausedBridgeToken, priceCard: card, ownerTodo: todo, ownerReview: review } = await import('../src/mana-sponsor.js');
  const { MAINNET_TOKENS: T, DEFAULT_PRICES: P } = await import('../src/sponsor.js');
  assert.deepEqual(pausedBridgeToken(T.vUSDT), { symbol: 'vUSDT', real: 'USDT' });
  assert.equal(pausedBridgeToken(T.vUSDC).real, 'USDC');
  assert.equal(pausedBridgeToken('17t977jJZ7DYKPQsjqtStbpvmde1DditXW'), null);
  assert.equal(pausedBridgeNote('1AnyOtherToken'), '');
  assert.match(pausedBridgeNote(T.vUSDT), /Vortex bridge, which is paused for now \(since December 12, 2026\)\. Until it reopens.*USDT.*\$1\.$/);
  const row = { token: T.vUSDT, active: true, price1d: 3_000_000n, price7d: 20_000_000n, price30d: 75_000_000n, bigPer1000: 0n, bigMinMana: 0n, maxPerPurchase: 0n };
  assert.ok(card(row, { symbol: 'vUSDT', decimals: 8 }).notes.some((n) => /^vUSDT comes from the Vortex bridge/.test(n)));
  assert.ok(!card({ ...row, token: '1Other' }, { symbol: 'UP', decimals: 8 }).notes.some((n) => /Vortex/.test(n)));
  const rules = { keepMana: 0n };
  const prices = todo({ rc: 0n, rules, prices: [row] }).find((t) => t.job === 'prices');
  assert.equal(prices.done, true, 'selling in vUSDT is a finished step, not a problem to fix');
  assert.match(prices.text, /^Selling plans in one token\. Good to know: vUSDT can't be turned back into dollars until the Vortex bridge reopens\.$/);
  assert.equal(todo({ rc: 0n, rules, prices: [{ ...row, active: false }] }).find((t) => t.job === 'prices').done, false);
  assert.equal(todo({ rc: 0n, rules, prices: [{ ...row, token: '1Other' }] }).find((t) => t.job === 'prices').done, true);
  const a = { token: T.vUSDC, ...P, max_per_purchase: 0n, active: true };
  assert.match(review('set_price', a, { station: 'S', token: { symbol: 'vUSDC', decimals: 8 } }).join('\n'), /Good to know: vUSDC comes from the Vortex bridge/);
  assert.doesNotMatch(review('set_price', { ...a, active: false }, { station: 'S', token: { symbol: 'vUSDC', decimals: 8 } }).join('\n'), /Good to know/);
  const said = [pausedBridgeNote(T.vUSDT), prices.text, ...review('set_price', a, { station: 'S', token: { symbol: 'vUSDC', decimals: 8 } })].join('\n');
  assert.doesNotMatch(said, /Warning|⚠️|another token|Not on sale|worth nothing/, 'no page scolds an owner for collecting in them');
});

test('the page never fills in or suggests vUSDT or vUSDC', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../../../site/mana-sponsor/app.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../../../site/mana-sponsor/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /value = MAINNET_TOKENS\.vUSD/);
  assert.doesNotMatch(app + html, /for example[^.]*vUSD/);
  assert.match(app, /pausedBridgeNote\(token\)/);
  // The token line still says "Buyers pay in vUSDT" and adds the fact: no early return, no red line.
  assert.doesNotMatch(app, /if \(paused\)/);
  assert.match(app, /✅ Buyers pay in \$\{t\.symbol\}.*\$\{paused \?/);
});
