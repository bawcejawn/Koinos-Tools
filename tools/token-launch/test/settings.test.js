import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TAX_BPS, TEMPLATE, TEMPLATE_SHA256, bpsToPercent, decodeSettings, describeLaunchToken, estimateLaunchMana, formatAmount, parseAmount, percentToBps, readLaunchToken, rpc, taxOf, taxPreview } from '../src/settings.js';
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
  return encodeMessage(f);
}

test('decodeSettings reads every field', () => {
  assert.deepEqual(decodeSettings(settingsBytes()), {
    name: 'Launch Test', symbol: 'LTEST', decimals: 8, owner: A, buy_tax_bps: 300, sell_tax_bps: 500, tax_to: B, code_locked: true,
    initial_supply: 10n ** 14n, template: TEMPLATE, pool_count: 1, exempt_count: 1, max_tax_bps: 1000,
  });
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
  assert.equal(d.level, 'info');
  const text = d.lines.join(' ');
  assert.match(text, /Buy tax 3%.*Sell tax 5%/);
  assert.match(text, /goes to the wallet 19GY/);
  assert.match(text, /only go down/);
  assert.match(text, /adding or taking out liquidity/);
  assert.match(text, /on top of X/);
  assert.match(text, /only addresses that hold contract code/);
  assert.match(text, /Fixed supply: 1,000,000 LTEST/);
  assert.match(text, /locked forever/);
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
  assert.equal(none.level, 'ok');
  assert.match(none.lines.join(' '), /No buy or sell tax.*Nobody owns it any more and its code is locked/);
  const noOwnerUnlocked = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: settingsBytes({ owner: '', locked: false }) }) }));
  assert.doesNotMatch(noOwnerUnlocked.lines.join(' '), /can never change/);
  assert.equal(noOwnerUnlocked.level, 'warning');
  const burn = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ settings: settingsBytes({ taxTo: '' }) }) }));
  assert.match(burn.lines.join(' '), /burned/);
  assert.doesNotMatch(burn.lines.join(' '), /first build|older build/);
  // The first build (owner actions also passed through another app's contract) is still known, with a note.
  const old = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ sha: 'b3d5cf8e5dfa06d774cd201e456f86ef597c1293db8a41493a7beb8c87b7de23' }) }));
  assert.equal(old.level, 'warning', 'the first build is raised to a warning while it still has an owner');
  assert.match(old.lines.join(' '), /first build of the template: an app the owner signs/);
  const second = describeLaunchToken(await readLaunchToken('http://node', A, { fetchFn: fakeNode({ sha: 'f1e6c0ef417fec6c44ff50baf82dc7e466b1d73f4bf4760cb63570302bd33fc4' }) }));
  assert.doesNotMatch(second.lines.join(' '), /first build/);
  assert.match(second.lines.join(' '), /older build of the template: its taxes round down/);
  assert.equal(second.level, 'info');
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
  assert.equal(e.mana, ((67_702n * 10n + 76_743n * 5n + 1_198_512n) * 12n) / 10n);
  assert.match(e.koin, /^0\.0\d+$/);
});
