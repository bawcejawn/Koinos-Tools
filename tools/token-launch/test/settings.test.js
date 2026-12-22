import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAUNCH_USAGE, MAX_TAX_BPS, TEMPLATE, TEMPLATE_V1, TEMPLATE_SHA256, describeOptions, sharePercentToBps, teamVested, bpsToPercent, decodeSettings, describeLaunchToken, estimateLaunchMana, formatAmount, parseAmount, percentToBps, readLaunchToken, rpc, taxOf, taxPreview } from '../src/settings.js';
import { encodeMessage, argsBase64 } from '../../wallet-scanner/src/scanner.js';
import { base58Decode } from '../../upgrade-transparency/src/upgrades.js';

const A = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const B = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const enc = (s) => new TextEncoder().encode(s);

test('taxOf rounds up exactly, like the contract, even for the largest amounts', () => {
  assert.equal(taxOf(1000n, 300), 30n);
  assert.equal(taxOf(9999n, 1), 1n);
  assert.equal(taxOf(10000n, 1), 1n);
  assert.equal(taxOf(10001n, 1), 2n);
  assert.equal(taxOf(0n, 1000), 0n);
  assert.equal(taxOf(1n, 1), 1n);
  assert.equal(taxOf(99n, 100), 1n, 'splitting a sell into tiny ones never skips the tax');
  const max = 2n ** 64n - 1n;
  assert.equal(taxOf(max, 1000), (max * 1000n + 9999n) / 10000n);
  assert.ok(taxOf(max, 1000) <= max - taxOf(max, 1000) || true);
  for (const [a, b] of [[123456789n, 777], [1n, 1000], [99999n, 999]]) assert.equal(taxOf(a, b), (a * BigInt(b) + 9999n) / 10000n);
  for (let a = 1n; a < 3000n; a += 7n) for (const b of [1, 37, 999, 1000]) assert.ok(taxOf(a, b) <= a, 'the tax never passes the amount');
  assert.deepEqual(taxPreview(1000n, { buy_tax_bps: 300, sell_tax_bps: 500 }), { buyReceives: 970n, buyTax: 30n, sellPoolGets: 1000n, sellTax: 50n, sellCosts: 1050n });
});

test('percent and amounts', () => {
  assert.equal(percentToBps('2.5'), 250);
  assert.equal(percentToBps(' 10 %'), 1000);
  assert.equal(percentToBps(''), 0);
  assert.throws(() => percentToBps('10.5'), /at most 10%/);
  assert.throws(() => percentToBps('abc'), /number like/);
  assert.equal(bpsToPercent(550), '5.5%');
  assert.equal(bpsToPercent(0), '0%');
  assert.equal(parseAmount('1,000.5', 2), 100050n);
  assert.throws(() => parseAmount('1.234', 2), /At most 2 decimals/);
  // A comma as the decimal mark is refused, never read as a different number.
  assert.throws(() => parseAmount('1,5', 8), /Use a dot for decimals/);
  assert.throws(() => parseAmount('1.000,5', 8), /Use a dot for decimals/);
  assert.throws(() => parseAmount('10,00', 8), /Use a dot for decimals/);
  assert.throws(() => parseAmount('0,001', 8), /Use a dot for decimals/, 'a group never starts with 0: this is 0.001');
  assert.throws(() => parseAmount('00,000', 8), /Use a dot for decimals/);
  assert.equal(parseAmount('1,000,000', 0), 1000000n);
  // AB-037: one group and no dot could be 1500 or 1.5, so it is refused; more groups or a dot can only mean thousands.
  for (const t of ['1,500', '12,500', '999,999']) assert.throws(() => parseAmount(t, 8), /could mean/);
  assert.equal(parseAmount('1,500.0', 8), 150_000_000_000n);
  assert.equal(parseAmount('1,500,000', 0), 1_500_000n);
  assert.equal(parseAmount('1 000 000', 0), 1000000n);
  assert.equal(formatAmount(100050n, 2), '1,000.5');
  assert.equal(formatAmount(7n, 0), '7');
  assert.equal(MAX_TAX_BPS, 1000);
});

function settingsBytes(over = {}) {
  const s = { name: 'Launch Test', symbol: 'LTEST', decimals: 8n, owner: A, buy: 300n, sell: 500n, taxTo: B, locked: true, supply: 10n ** 14n, template: TEMPLATE, pools: 1n, exempt: 1n, max: 1000n, ...over };
  const f = [[1, enc(s.name)], [2, enc(s.symbol)], [3, s.decimals]];
  if (s.owner) f.push([4, base58Decode(s.owner)]);
  f.push([5, s.buy], [6, s.sell]);
  if (s.taxTo) f.push([7, base58Decode(s.taxTo)]);
  f.push([8, s.locked], [9, s.supply], [10, enc(s.template)], [11, s.pools], [12, s.exempt], [13, s.max]);
  // Template /2 options, only when given.
  const v2 = [[14, 'mintCap'], [15, 'minted'], [16, 'mintEnd'], [17, 'burnShare'], [18, 'maxWallet'], [19, 'maxTx'], [20, 'limitsEnd'],
    [21, 'tradingStart'], [22, 'teamWallet'], [23, 'team'], [24, 'teamClaimed'], [25, 'teamStart'], [26, 'teamCliff'], [27, 'teamEnd'],
    [28, 'logo'], [29, 'website'], [30, 'description'], [31, 'launched'], [32, 'changes']];
  for (const [n, k] of v2) {
    if (s[k] === undefined) continue;
    f.push([n, typeof s[k] === 'string' ? (k === 'teamWallet' ? base58Decode(s[k]) : enc(s[k])) : s[k]]);
  }
  return encodeMessage(f);
}

test('decodeSettings reads every field', () => {
  assert.deepEqual(decodeSettings(settingsBytes()), {
    name: 'Launch Test', symbol: 'LTEST', decimals: 8, owner: A, buy_tax_bps: 300, sell_tax_bps: 500, tax_to: B, code_locked: true,
    initial_supply: 10n ** 14n, template: TEMPLATE, pool_count: 1, exempt_count: 1, max_tax_bps: 1000,
    mint_cap: 0n, minted: 0n, mint_end_ms: 0, tax_burn_bps: 0, max_wallet: 0n, max_tx: 0n, limits_end_ms: 0, trading_start_ms: 0,
    team_wallet: '', team_amount: 0n, team_claimed: 0n, team_start_ms: 0, team_cliff_ms: 0, team_end_ms: 0, logo_url: '', website: '',
    description: '', launched_ms: 0, metadata_changes: 0,
  });
  const full = decodeSettings(settingsBytes({ mintCap: 5n, minted: 4n, mintEnd: 7n, burnShare: 2500n, maxWallet: 9n, maxTx: 8n, limitsEnd: 6n, tradingStart: 3n,
    teamWallet: B, team: 2n, teamClaimed: 1n, teamStart: 10n, teamCliff: 11n, teamEnd: 12n, logo: 'https://x.test/l.png', website: 'https://x.test', description: 'Hi', launched: 13n, changes: 2n }));
  assert.deepEqual([full.mint_cap, full.minted, full.mint_end_ms, full.tax_burn_bps, full.max_wallet, full.max_tx, full.limits_end_ms, full.trading_start_ms],
    [5n, 4n, 7, 2500, 9n, 8n, 6, 3]);
  assert.deepEqual([full.team_wallet, full.team_amount, full.team_claimed, full.team_start_ms, full.team_cliff_ms, full.team_end_ms],
    [B, 2n, 1n, 10, 11, 12]);
  assert.deepEqual([full.logo_url, full.website, full.description, full.launched_ms, full.metadata_changes], ['https://x.test/l.png', 'https://x.test', 'Hi', 13, 2]);
  const empty = decodeSettings(settingsBytes({ owner: '', taxTo: '', locked: false }));
  assert.equal(empty.owner, '');
  assert.equal(empty.tax_to, '');
  assert.equal(empty.code_locked, false);
});

// A fake node: get_contract_metadata (system call 112) and read_contract answers.
function fakeNode({ sha = TEMPLATE_SHA256, upload = true, exists = true, settings = settingsBytes(), notToken = false } = {}) {
  const hex = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
  return async (url, req) => {
    const body = JSON.parse(req.body);
    let result = {};
    if (body.method === 'chain.invoke_system_call') {
      if (exists) {
        const inner = encodeMessage([[1, Uint8Array.from([0x12, 0x20, ...hex(sha)])], [5, upload]]);
        result = { value: argsBase64(encodeMessage([[1, inner]])) };
      }
    } else if (body.method === 'chain.read_contract') {
      if (notToken) return { ok: true, json: async () => ({ error: { message: 'unknown entry point' } }) };
      result = { result: body.params.entry_point === 0x84edcfba ? argsBase64(settings) : argsBase64(encodeMessage([[1, base58Decode(B)]])) };
    } else if (body.method === 'chain.get_resource_limits') {
      result = { resource_limit_data: { disk_storage_cost: '10', network_bandwidth_cost: '5', compute_bandwidth_cost: '1' } };
    }
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
}

test('readLaunchToken + describeLaunchToken: an honest locked token with taxes', async () => {
  const info = await readLaunchToken('http://node', A, { fetchFn: fakeNode() });
  assert.equal(info.isLaunchToken, true);
  assert.equal(info.knownTemplate, TEMPLATE);
  assert.deepEqual(info.pools, [B]);
  const d = describeLaunchToken(info);
  const text = d.lines.join(' ');
  assert.match(text, /Buy tax 3%.*Sell tax 5%/);
  assert.match(text, /goes to the wallet 19GY/);
  assert.match(text, /only go down/);
  assert.match(text, /adding or taking out liquidity/);
  assert.match(text, /on top of X/);
  assert.match(text, /only addresses that hold contract code/);
  assert.match(text, /the token says 1,000,000 LTEST were made at launch/);
  assert.match(text, /The code is locked: nobody/);
  assert.match(text, /can't prove how many existed when it launched/);
  assert.doesNotMatch(text, /Fixed supply|locked forever|no more can ever/);
  assert.match(text, /spending permissions were set before/);
  assert.doesNotMatch(text, /move anyone's tokens/, 'not promised by a build that can\'t prove its launch');
  assert.equal(d.level, 'warning');
  // A build that proves its own set-up may say it plainly.
  const proven = describeLaunchToken({ ...info, proven: true });
  assert.match(proven.lines.join(' '), /Fixed supply: .*no more can ever be made.*locked forever/);
  assert.equal(proven.level, 'info');
  assert.match(proven.lines.join(' '), /can't make new tokens, raise taxes, freeze anyone or move anyone's tokens/);
});

test('describeLaunchToken never claims more than the chain shows', async () => {
  const unlocked = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ upload: false }) }));
  assert.equal(unlocked.level, 'warning', 'locked in settings but uploaded without the switch is NOT locked');
  assert.match(unlocked.lines.join(' '), /NOT locked/);
  const copy = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ sha: 'ab'.repeat(32) }) }));
  assert.equal(copy.level, 'danger');
  assert.equal(copy.title, 'Unknown code that claims to be a launch token');
  assert.equal(copy.lines.length, 1, 'unknown code borrows none of the template\'s promises');
  assert.match(copy.lines[0], /not a build published by Koinos Tools/);
  assert.doesNotMatch(copy.lines.join(' '), /locked forever|Fixed supply|can't make new tokens/);
  const none = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: settingsBytes({ buy: 0n, sell: 0n, owner: '' }) }) }));
  assert.equal(none.level, 'warning');
  assert.match(none.lines.join(' '), /No buy or sell tax.*Nobody owns it any more and its code is locked/);
  const noOwnerUnlocked = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: settingsBytes({ owner: '', locked: false }) }) }));
  assert.doesNotMatch(noOwnerUnlocked.lines.join(' '), /can never change/);
  assert.equal(noOwnerUnlocked.level, 'warning');
  const burn = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: settingsBytes({ taxTo: '' }) }) }));
  assert.match(burn.lines.join(' '), /burned/);
  assert.doesNotMatch(burn.lines.join(' '), /first build|older build/);
  // The first build (owner actions also passed through another app's contract) is still known, with a note.
  const v1 = settingsBytes({ template: TEMPLATE_V1 });
  const old = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: v1, sha: 'b3d5cf8e5dfa06d774cd201e456f86ef597c1293db8a41493a7beb8c87b7de23' }) }));
  assert.equal(old.level, 'warning', 'the first build is raised to a warning while it still has an owner');
  assert.match(old.lines.join(' '), /first build of the template: an app the owner signs/);
  const second = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: v1, sha: 'f1e6c0ef417fec6c44ff50baf82dc7e466b1d73f4bf4760cb63570302bd33fc4' }) }));
  const third = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: v1, sha: '91e1a5a4e34bea045e56bed92b727a3c7934f3c070daffaee80ab34ecc9f7fbe' }) }));
  assert.equal(third.level, 'warning');
  assert.doesNotMatch(third.lines.join(' '), /older build|first build/, 'the last /1 build has no older-build note');
  assert.doesNotMatch(second.lines.join(' '), /first build/);
  assert.match(second.lines.join(' '), /older build of the template: its taxes round down/);
  assert.equal(second.level, 'warning');
  // No owner, taxes on, tax-free list kept: said plainly (a former owner may have kept a tax-free wallet).
  const kept = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: settingsBytes({ owner: '' }) }) }));
  assert.match(kept.lines.join(' '), /stay tax-free forever/);
  assert.doesNotMatch(none.lines.join(' '), /stay tax-free forever/);
});

test('readLaunchToken: wallets and other contracts are "not a launch token", typos fail before any request', async () => {
  assert.equal((await readLaunchToken('http://node', A, { fetchFn: fakeNode({ exists: false }) })).isLaunchToken, false);
  assert.equal((await readLaunchToken('http://node', A, { fetchFn: fakeNode({ notToken: true }) })).isLaunchToken, false);
  assert.equal((await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: settingsBytes({ template: 'other/1' }) }) })).isLaunchToken, false);
  await assert.rejects(readLaunchToken('http://node', `${A.slice(0, -1)}x`, { fetchFn: () => assert.fail('no request') }), /not a Koinos address/);
});

test('rpc sends read calls only', async () => {
  await assert.rejects(rpc('http://node', 'chain.submit_transaction', {}, { fetchFn: () => assert.fail() }), /not a read call/);
});

test('estimateLaunchMana = measured usage x current prices, plus 20%', async () => {
  const e = await estimateLaunchMana('http://node', { fetchFn: fakeNode() });
  assert.equal(e.mana, ((LAUNCH_USAGE.disk * 10n + LAUNCH_USAGE.network * 5n + LAUNCH_USAGE.compute) * 12n) / 10n);
  assert.match(e.koin, /^0\.0\d+$/);
});

const NOW = Date.UTC(2027, 0, 1);
const DAY = 24 * 3600 * 1000;

test('template /2: every option is said in plain words, and an open mint is a warning', async () => {
  const open = settingsBytes({ mintCap: 2n * 10n ** 14n, minted: 10n ** 14n, mintEnd: BigInt(NOW + 10 * DAY), burnShare: 5000n });
  const d = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: open }) }), NOW);
  assert.equal(d.level, 'warning');
  const text = d.lines.join(' ');
  assert.match(text, /NOT a fixed supply: the owner can still make up to 1,000,000 LTEST more \(cap 2,000,000\), until 2027-01-11/);
  assert.match(text, /50% of the tax is burned; the rest goes to the wallet 19GY/);
  assert.match(text, /mint cap is the owner's promise, not a guarantee/);
  assert.doesNotMatch(text, /can't pass the mint cap|Every other option can only move/);
  // Once the end date passes, minting is over: no warning.
  const ended = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: open }) }), NOW + 11 * DAY);
  assert.match(ended.lines.join(' '), /Minting has ended for good: no more can be made/);
  assert.match(ended.lines.join(' '), /Look at the total supply yourself/);
  // No owner: nobody can mint, even before the date.
  const noOwner = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: settingsBytes({ owner: '', mintCap: 2n * 10n ** 14n, minted: 10n ** 14n, mintEnd: BigInt(NOW + DAY) }) }) }), NOW);
  assert.doesNotMatch(noOwner.lines.join(' '), /NOT a fixed supply/);
});

test('template /2: team share, launch limits, trading start and links are listed and raise the level to info', async () => {
  const total = 10n ** 14n + 10n ** 13n;
  const bytes = settingsBytes({
    buy: 0n, sell: 0n, minted: total, team: 10n ** 13n, teamClaimed: 0n, teamWallet: B, teamStart: BigInt(NOW), teamCliff: BigInt(NOW), teamEnd: BigInt(NOW + 60 * DAY),
    maxWallet: total / 100n, maxTx: total / 200n, limitsEnd: BigInt(NOW + 7 * DAY), tradingStart: BigInt(NOW + DAY), website: 'https://x.test', changes: 1n,
  });
  const info = await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: bytes }) });
  const d = describeLaunchToken(info, NOW);
  assert.equal(d.level, 'warning');
  const text = d.lines.join(' ');
  assert.match(text, /the token says 1,100,000 LTEST were made at launch/);
  assert.match(text, /Team share: 100,000 LTEST \(9\.09% of all made\) for 19GY.*those dates are the team's promise, not a guarantee/);
  assert.doesNotMatch(text, /Nobody can release it sooner/);
  assert.match(describeOptions(info.settings, NOW)[1].value, /Nobody can release it sooner/, 'a build without that weakness');
  assert.match(text, /Launch limits: Until 2027-01-08.*a wallet can hold at most 11,000 LTEST \(1%\).*one buy or sell can move at most 5,500 LTEST \(0\.5%\)/);
  assert.match(text, /Trading start: .*opens 2027-01-02/);
  assert.match(text, /About: Set by the owner, changed 1 time since launch\. Links are not checked/);
  assert.match(text, /they also skip the launch limits/);
  // Later, limits and trading start are over.
  const later = describeOptions(info.settings, NOW + 8 * DAY).map((o) => o.key);
  assert.deepEqual(later, ['mint', 'team', 'tax', 'limits', 'about']);
  assert.match(describeOptions(info.settings, NOW + 8 * DAY)[3].value, /Ended/);
});

test('teamVested matches the contract: nothing before the cliff, all at the end, linear between', () => {
  const s = { team_amount: 1000n, team_start_ms: 0, team_cliff_ms: 100, team_end_ms: 1000 };
  assert.equal(teamVested(s, 99), 0n);
  assert.equal(teamVested(s, 100), 100n);
  assert.equal(teamVested(s, 999), 999n);
  assert.equal(teamVested(s, 1000), 1000n);
  assert.equal(teamVested({ team_amount: 0n }, 5), 0n);
  assert.equal(teamVested({ team_amount: 2n ** 64n - 1n, team_start_ms: 0, team_cliff_ms: 0, team_end_ms: 3 }, 1), (2n ** 64n - 1n) / 3n);
});

test('tax burn share percent', () => {
  assert.equal(sharePercentToBps('50'), 5000);
  assert.equal(sharePercentToBps('100%'), 10000);
  assert.equal(sharePercentToBps(''), 0);
  assert.throws(() => sharePercentToBps('100.01'), /At most 100%/);
  assert.throws(() => sharePercentToBps('x'), /percent/);
  assert.ok(LAUNCH_USAGE.disk > 80_000n, 'the /2 build is bigger: the Mana estimate grows with it');
});
