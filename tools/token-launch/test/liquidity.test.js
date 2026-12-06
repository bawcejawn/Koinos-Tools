import test from 'node:test';
import assert from 'node:assert/strict';
import { AFP_POOL, AFP_RULES, PAIR_TOKENS, afpLaunchLink, liquidityChecks, lockTable, pairKoinWorth, pairToken, requiredLock } from '../src/liquidity.js';
import { readFileSync } from 'node:fs';

const TOKEN = '1AWBxG97KSXZmeYKRTX8LnCRY9g3R8wjSU';
const OWNER = '1KfQ4ACh1xX2b6nRgW6rKabDakC8S1MohD';
const NOW = Date.UTC(2027, 0, 1);
const settings = (over = {}) => ({
  symbol: 'TST', owner: OWNER, buy_tax_bps: 300, sell_tax_bps: 300, code_locked: true, mint_cap: 0n, minted: 0n, mint_end_ms: 0,
  max_tx: 0n, limits_end_ms: 0, trading_start_ms: 0, ...over,
});
const info = (over = {}, extra = {}) => ({ isLaunchToken: true, codeSha256: AFP_RULES.acceptedBuilds[0], uploadNeedsContract: true, pools: [AFP_POOL], exempt: [], settings: settings(over), ...extra });
const byKey = (checks) => Object.fromEntries(checks.map((c) => [c.key, c]));

test('pair tokens are the official KOIN, UP and vETH, matching the verified token list', () => {
  const list = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url)));
  const tokens = list.tokens ?? list.list;
  for (const p of PAIR_TOKENS) {
    const t = tokens.find((x) => (x.address ?? x.id) === p.address);
    assert.ok(t, p.symbol);
    assert.equal(t.symbol, p.symbol);
    assert.equal(Number(t.decimals), p.decimals);
  }
  assert.equal(pairToken('koin').symbol, 'KOIN');
  assert.equal(pairToken(PAIR_TOKENS[2].address).symbol, 'vETH');
  assert.equal(pairToken('VHP'), null);
});

test('the A Few Pools link is fixed to its launch page, with checked addresses only', () => {
  assert.equal(afpLaunchLink(TOKEN, 'UP'), `https://afewpools.com/launch.html?token=${TOKEN}&base=${PAIR_TOKENS[1].address}`);
  assert.throws(() => afpLaunchLink('1Bad"><script>', 'KOIN'), /not a token address/);
  assert.throws(() => afpLaunchLink(TOKEN, 'VHP'), /KOIN, UP or vETH/);
  assert.throws(() => afpLaunchLink(PAIR_TOKENS[0].address, 'KOIN'), /different token/);
});

test('minimum and lock follow A Few Pools\' published steps; UP and vETH count at 80%', () => {
  assert.equal(requiredLock(999).ok, false);
  assert.match(requiredLock(999).text, /at least 1,000 KOIN/);
  assert.equal(requiredLock(1000).days, null);
  assert.equal(requiredLock(2500).days, 365);
  assert.equal(requiredLock(5000).days, 180);
  assert.equal(requiredLock(7500).days, 90);
  assert.equal(requiredLock(10000).days, 0);
  assert.equal(pairKoinWorth('KOIN', '1200'), 1200);
  assert.equal(pairKoinWorth('UP', '100', 20), 1600);
  assert.equal(pairKoinWorth('vETH', '1', 0), null, 'no price: unknown, never guessed');
  assert.deepEqual(lockTable(), ['10,000 KOIN or more: no lock', '7,500 KOIN or more: locked 90 days', '5,000 KOIN or more: locked 180 days', '2,500 KOIN or more: locked 365 days', '1,000 KOIN or more: locked forever']);
});

test('checks: a ready token passes; each problem is named; nothing is called accepted that is not', () => {
  const ok = liquidityChecks(info(), NOW);
  assert.ok(ok.every((c) => c.ok !== false), JSON.stringify(ok));
  // A build A Few Pools has not added yet is never shown as accepted.
  assert.equal(byKey(liquidityChecks(info({}, { codeSha256: 'ab'.repeat(32) }), NOW)).build.ok, false);
  assert.equal(byKey(liquidityChecks(info({ code_locked: false }), NOW)).code.ok, false);
  assert.equal(byKey(liquidityChecks(info({}, { uploadNeedsContract: false }), NOW)).code.ok, false, 'locked needs the upload switch too');
  assert.equal(byKey(liquidityChecks(info({ sell_tax_bps: 600 }), NOW)).tax.ok, false);
  assert.equal(byKey(liquidityChecks(info({ mint_cap: 10n, minted: 5n, mint_end_ms: NOW + 1 }), NOW)).mint.ok, false);
  assert.equal(byKey(liquidityChecks(info({ mint_cap: 10n, minted: 5n, mint_end_ms: NOW - 1 }), NOW)).mint, undefined, 'minting ended');
  // Not marked: a must for a taxed token, only a note without tax.
  assert.equal(byKey(liquidityChecks(info({}, { pools: [] }), NOW)).pool.ok, false);
  assert.equal(byKey(liquidityChecks(info({ buy_tax_bps: 0, sell_tax_bps: 0 }, { pools: [] }), NOW)).pool.ok, 'note');
  assert.equal(byKey(liquidityChecks(info({ trading_start_ms: NOW + 1 }), NOW)).start.ok, 'note');
  assert.equal(byKey(liquidityChecks(info({ max_tx: 5n, limits_end_ms: NOW + 1 }), NOW)).limits.ok, 'note');
  assert.equal(liquidityChecks({ isLaunchToken: false })[0].ok, false);
  // The owner is tax-free only while on the exempt list (handing over ownership removes it).
  assert.match(byKey(liquidityChecks(info({}, { exempt: [OWNER] }), NOW)).owner.text, /tax-free/);
  assert.match(byKey(liquidityChecks(info(), NOW)).owner.text, /would pay the sell tax/);
  assert.equal(byKey(liquidityChecks(info({ buy_tax_bps: 0, sell_tax_bps: 0 }), NOW)).owner, undefined);
});
