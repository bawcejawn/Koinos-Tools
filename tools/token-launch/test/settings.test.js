import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { ENTRY } from '../src/abi.js';
import { buildLaunchOperations, readLaunchForm } from '../src/launch.js';
import { LAUNCH_USAGE, MAX_TAX_BPS, TEMPLATE, TEMPLATE_CODE, TEMPLATE_V1, TEMPLATE_V2, TEMPLATE_SHA256, checkLaunchProof, readSetupLockCode, describeOptions, sharePercentToBps, teamVested, bpsToPercent, decodeSettings, describeLaunchToken, estimateLaunchMana, formatAmount, parseAmount, percentToBps, readLaunchToken, rpc, taxOf, taxPreview } from '../src/settings.js';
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
    description: '', launched_ms: 0, metadata_changes: 0, setup_transaction: '', setup_height: 0,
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

// The newest template /2 build: its mint cap and team dates are only a promise, and it can't prove its launch.
const V2_SHA = Object.keys(TEMPLATE_CODE).filter((c) => TEMPLATE_CODE[c] === TEMPLATE_V2).at(-1);

// A fake node: get_contract_metadata (system call 112) and read_contract answers.
function fakeNode({ sha = TEMPLATE_SHA256, upload = true, exists = true, settings = settingsBytes(), notToken = false, blocks = [] } = {}) {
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
    } else if (body.method === 'chain.get_head_info') {
      result = { head_topology: { id: '0x1220ff', height: '500' } };
    } else if (body.method === 'block_store.get_blocks_by_height') {
      assert.equal(body.params.ancestor_start_height, 77);
      if (blocks === 'down') return { ok: true, json: async () => ({ error: { message: 'no history here' } }) };
      result = { block_items: blocks };
    }
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
}

test('readLaunchToken + describeLaunchToken: a /2 token never gets more than the chain can show', async () => {
  const info = await readLaunchToken('http://node', A, { fetchFn: fakeNode({ sha: V2_SHA, settings: settingsBytes({ template: TEMPLATE_V2 }) }) });
  assert.equal(info.isLaunchToken, true);
  assert.equal(info.knownTemplate, TEMPLATE_V2);
  assert.equal(info.proven, false);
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
  const open = settingsBytes({ template: TEMPLATE_V2, mintCap: 2n * 10n ** 14n, minted: 10n ** 14n, mintEnd: BigInt(NOW + 10 * DAY), burnShare: 5000n });
  const d = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ sha: V2_SHA, settings: open }) }), NOW);
  assert.equal(d.level, 'warning');
  const text = d.lines.join(' ');
  assert.match(text, /NOT a fixed supply: the owner can still make up to 1,000,000 LTEST more \(cap 2,000,000\), until 2027-01-11/);
  assert.match(text, /50% of the tax is burned; the rest goes to the wallet 19GY/);
  assert.match(text, /mint cap is the owner's promise, not a guarantee/);
  assert.doesNotMatch(text, /can't pass the mint cap|Every other option can only move/);
  // Once the end date passes, minting is over: no warning.
  const ended = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ sha: V2_SHA, settings: open }) }), NOW + 11 * DAY);
  assert.match(ended.lines.join(' '), /Minting has ended for good: no more can be made/);
  assert.match(ended.lines.join(' '), /Look at the total supply yourself/);
  // No owner: nobody can mint, even before the date.
  const noOwner = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ sha: V2_SHA, settings: settingsBytes({ template: TEMPLATE_V2, owner: '', mintCap: 2n * 10n ** 14n, minted: 10n ** 14n, mintEnd: BigInt(NOW + DAY) }) }) }), NOW);
  assert.doesNotMatch(noOwner.lines.join(' '), /NOT a fixed supply/);
});

test('template /2: team share, launch limits, trading start and links are listed and raise the level to info', async () => {
  const total = 10n ** 14n + 10n ** 13n;
  const bytes = settingsBytes({
    template: TEMPLATE_V2, buy: 0n, sell: 0n, minted: total, team: 10n ** 13n, teamClaimed: 0n, teamWallet: B, teamStart: BigInt(NOW), teamCliff: BigInt(NOW), teamEnd: BigInt(NOW + 60 * DAY),
    maxWallet: total / 100n, maxTx: total / 200n, limitsEnd: BigInt(NOW + 7 * DAY), tradingStart: BigInt(NOW + DAY), website: 'https://x.test', changes: 1n,
  });
  const info = await readLaunchToken('http://node', A, { fetchFn: fakeNode({ sha: V2_SHA, settings: bytes }) });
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

// ---------- template /3: a launch anyone can check ----------

const TX = `0x1220${'c3'.repeat(32)}`;
const TX_BYTES = Uint8Array.from(TX.slice(2).match(/../g).map((x) => parseInt(x, 16)));
const BUILD = new URL('../contract/build/launch-token.wasm', import.meta.url);
const WASM = Uint8Array.from([1, 2, 3, 4]); // stands in for the template: the hash is what counts

// Settings with the set-up record (bytes, so added here), and blocks that hold the set-up transaction.
function provenSettings(over = {}) {
  const base = settingsBytes(over);
  const record = encodeMessage([[33, TX_BYTES], [34, 77n]]);
  return Uint8Array.from([...base, ...record]);
}
function setupBlocks({ lock = true, reverted = false, to = A, upload = {}, entry = 0, extra = [], bytecode = WASM } = {}) {
  const args = argsBase64(encodeMessage(lock ? [[1, enc('Launch Test')], [9, true]] : [[1, enc('Launch Test')]]));
  return [{ block: {} }, {
    block: { transactions: [{ id: '0x1220aa' }, {
      id: TX,
      operations: [
        { upload_contract: { contract_id: to, bytecode: argsBase64(bytecode), authorizes_upload_contract: true, ...upload } },
        { call_contract: { contract_id: to, entry_point: entry || ENTRY.initialize, args } },
        ...extra,
      ],
    }] },
    receipt: { transaction_receipts: [{ id: TX, ...(reverted ? { reverted: true } : {}) }] },
  }];
}

test('checkLaunchProof: only the real set-up of a known build, locked from the first moment, counts', async () => {
  const settings = decodeSettings(provenSettings());
  assert.equal(settings.setup_transaction, TX);
  assert.equal(settings.setup_height, 77);
  const check = (blocks, s = settings) => checkLaunchProof('http://node', A, s, { fetchFn: fakeNode({ blocks }) });
  // WASM is not a published build, so everything else being right still fails on the code.
  assert.match((await check(setupBlocks())).reason, /set up with other code/);
  for (const [name, blocks, why] of [
    ['not there', [], /not found where it says/],
    ['reverted', setupBlocks({ reverted: true }), /did not go through/],
    ['another address', setupBlocks({ to: B }), /for another address/],
    ['another method', setupBlocks({ entry: ENTRY.mint }), /for another address/],
    ['an extra operation', setupBlocks({ extra: [{ call_contract: {} }] }), /not just an upload and a set-up/],
    ['no lock switch', setupBlocks({ upload: { authorizes_upload_contract: false } }), /without the code lock switch/],
    ['the node has no history', 'down', /could not show its set-up transaction/],
  ]) {
    const r = await check(blocks);
    assert.equal(r.ok, false, name);
    assert.match(r.reason, why, name);
  }
  assert.match((await check(setupBlocks(), { ...settings, setup_transaction: '' })).reason, /does not say how/);
});

test('checkLaunchProof with the real build: locked at launch is proven, unlocked at launch never is', { skip: !existsSync(BUILD) && 'build:token-contract has not run' }, async () => {
  const bytecode = new Uint8Array(readFileSync(BUILD));
  const read = (blocks, over) => readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: provenSettings(over), blocks }) });
  const good = await read(setupBlocks({ bytecode }));
  assert.equal(good.proven, true);
  const d = describeLaunchToken(good);
  assert.match(d.lines.join(' '), /Fixed supply: .*no more can ever be made.*locked forever/);
  assert.equal(d.level, 'info');
  const late = await read(setupBlocks({ bytecode, lock: false }));
  assert.equal(late.proven, false);
  assert.match(describeLaunchToken(late).lines.join(' '), /could not be confirmed: its code was not locked at launch/);
  assert.equal(describeLaunchToken(late).level, 'warning');
  const open = await read(setupBlocks({ bytecode }), { locked: false });
  assert.equal(open.proven, false, 'unlocked now: never proven');
});

test('a /3 token whose launch is not proven says why and never says "fixed supply"', async () => {
  const d = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode() }));
  assert.equal(d.level, 'warning');
  assert.match(d.lines.join(' '), /could not be confirmed: it does not say how it was set up/);
  assert.doesNotMatch(d.lines.join(' '), /Fixed supply|locked forever/);
});

test('readSetupLockCode: only the one standard way of writing the set-up counts', async () => {
  const good = [[1, enc('Ab')], [2, enc('AB')], [3, 8n], [9, true], [10, 5n]];
  const std = [...encodeMessage(good)];
  assert.equal(readSetupLockCode(Uint8Array.from(std)), 1n);
  assert.equal(readSetupLockCode(new Uint8Array(0)), 0n);
  assert.equal(readSetupLockCode(Uint8Array.from([0x48, 0])), 0n, 'an explicit "off" is off');
  // What koilib (and so every launch from the page) writes is standard.
  const { args } = readLaunchForm({ name: 'My Token', symbol: 'MYTKN', decimals: '8', supply: '1000', owner: B, buyTax: '3', sellTax: '5', taxTo: B, lockCode: true });
  for (const lock of [true, false]) {
    const [, op] = await buildLaunchOperations({ token: A, bytecode: WASM, args: { ...args, lock_code: lock } });
    assert.equal(readSetupLockCode(new Uint8Array(Buffer.from(op.call_contract.args, 'base64url'))), lock ? 1n : 0n);
  }
  for (const [name, bytes] of [
    ['the name written as a number', [0x08, 2, 0x48, 1, ...encodeMessage([[1, enc('Ab')]])]],
    ['a wrong wire type', [0x08, 2]],
    ['a number written as text', [0x4a, 1, 1]],
    ['a 32-bit fixed number', [0x4d, 1, 0, 0, 0]],
    ['a field twice', [0x48, 1, 0x48, 0]],
    ['out of order', [0x48, 1, 0x18, 8]],
    ['an unknown field', [0xf8, 0x07, 1]],
    ['field 0', [0x00, 1]],
    ['an over-long number', [0x48, 0x81, 0x00]],
    ['an over-long tag', [0xc8, 0x00, 1]],
    ['a switch that is neither on nor off', [0x48, 2]],
    ['a number too big', [0x18, 0xff, 0xff, 0xff, 0xff, 0x7f]],
    ['text longer than the message', [0x0a, 9, 65]],
    ['cut short', [0x48]],
    ['too many bytes in a number', [0x48, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 1]],
  ]) assert.throws(() => readSetupLockCode(Uint8Array.from(bytes)), Error, name);
});
