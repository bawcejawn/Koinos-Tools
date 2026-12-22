import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkBlocks, compoundedPpm, estimate, formatPpm, fundFromBlocks, longTime, networkNumbers, PPM, YEAR_MS } from '../src/rewards.js';
import { DEFAULT_STATE, pobMint } from './fake-node.js';

const KOIN = 100_000_000n;
const base = (over = {}) => ({
  koinSupply: 50_000_000n * KOIN,
  vhpSupply: 50_000_000n * KOIN,
  params: { inflationRate: 39221n, burnPercent: 501000n, blockIntervalMs: 3000n },
  fund: true,
  producers: [{ vhp: 50_000_000n * KOIN }],
  ...over,
});

test('per block numbers follow the PoB contract exactly (integer math, same order)', () => {
  const n = networkNumbers(base());
  const virtual = 100_000_000n * KOIN;
  const bpy = YEAR_MS / 3000n;
  assert.equal(n.blocksPerYear, 10_512_000n);
  assert.equal(n.newPerBlock, (virtual * 39221n / PPM) / bpy);
  assert.equal(n.producerPerBlock, n.newPerBlock / 2n);
  assert.equal(n.fundPerBlock, n.newPerBlock - n.producerPerBlock);
  assert.equal(n.vhpBackPerBlock, (virtual * 501000n) / (bpy * PPM));
  // The fake node's own copy of the contract math gives the same numbers.
  const s = { ...DEFAULT_STATE, koinSupply: 50_000_000n * KOIN, vhpSupply: 50_000_000n * KOIN };
  assert.equal(pobMint(s).producer, n.producerPerBlock + n.vhpBackPerBlock);
});

test('without the Koinos Fund the producer gets all the new KOIN', () => {
  const n = networkNumbers(base({ fund: false }));
  assert.equal(n.producerPerBlock, n.newPerBlock);
  assert.equal(n.fundPerBlock, 0n);
});

test('yearly yield: about inflation / 2 / burned share at the target', () => {
  // 50% burned, all of it producing, half of ~3.92% to producers -> ~3.92% on VHP.
  const n = networkNumbers(base());
  assert.ok(n.yieldPpm > 38_000n && n.yieldPpm < 40_000n, String(n.yieldPpm));
  assert.equal(n.burnedPpm, 500_000n);
  // Less VHP producing -> more for each VHP.
  const fewer = networkNumbers(base({ producers: [{ vhp: 25_000_000n * KOIN }] }));
  assert.ok(fewer.yieldPpm > n.yieldPpm * 19n / 10n);
});

test('no known producers: falls back to all VHP and says so', () => {
  const n = networkNumbers(base({ producers: [] }));
  assert.equal(n.producingKnown, false);
  assert.equal(n.producingVhp, 50_000_000n * KOIN);
});

test('estimate: share, blocks a day, reward, fee, Mana', () => {
  const n = networkNumbers(base());
  const e = estimate(n, { burn: 50_000n * KOIN });
  // 50,000 of 50,050,000 producing VHP.
  assert.equal(e.mine, 50_000n * KOIN);
  assert.equal(e.sharePpm, (50_000n * PPM) / 50_050_000n);
  assert.ok(Math.abs(e.blocksPerDay - 28800 * 50_000 / 50_050_000) < 0.01);
  assert.ok(Math.abs(e.msBetweenBlocks - 3000 * 50_050_000 / 50_000) < 2);
  assert.ok(e.yieldPpm > 38_000n && e.yieldPpm < 40_000n);
  assert.equal(e.rewardPerDay, e.rewardPerYear / 365n);
  assert.equal(e.manaLost, 50_000n * KOIN);
  const pooled = estimate(n, { burn: 50_000n * KOIN, feePpm: 100_000n });
  assert.equal(pooled.rewardPerYear, e.rewardPerYear * 9n / 10n);
});

test('estimate: VHP already producing is not counted twice', () => {
  const n = networkNumbers(base({ producers: [{ vhp: 1000n * KOIN }, { vhp: 3000n * KOIN }] }));
  const counted = estimate(n, { vhp: 1000n * KOIN, counted: true });
  assert.equal(counted.sharePpm, 250_000n);
  const notCounted = estimate(n, { vhp: 1000n * KOIN });
  assert.equal(notCounted.sharePpm, 200_000n);
});

test('estimate: tiny holders do not round to zero; nothing held gives zeros', () => {
  const n = networkNumbers(base());
  const e = estimate(n, { burn: 1n * KOIN });
  assert.ok(e.rewardPerYear > 0n);
  assert.ok(e.msBetweenBlocks > 86_400_000 * 365);
  const none = estimate(n, {});
  assert.equal(none.rewardPerYear, 0n);
  assert.equal(none.msBetweenBlocks, null);
});

test('estimate: VHP turning back into KOIN, and half-life', () => {
  const n = networkNumbers(base());
  const e = estimate(n, { burn: 1000n * KOIN });
  // All VHP producing at the 50.1% target: about 100% of it a year (capped at what you hold).
  assert.ok(e.vhpBackPerYear <= e.mine);
  // Never burning again earns less than burning again what turns back: about 63% of it when 100% turns back a year.
  const share = Number(e.rewardFirstYear * 1000n / e.rewardPerYear) / 1000;
  assert.ok(share > 0.6 && share < 0.66, String(share));
  assert.equal(estimate(n, {}).rewardFirstYear, 0n);
  assert.ok(e.msToHalfBack > 200 * 86_400_000 && e.msToHalfBack < 300 * 86_400_000, String(e.msToHalfBack));
});

test('bad input is refused in plain words', () => {
  assert.throws(() => networkNumbers(base({ koinSupply: -1n })), /koinSupply/);
  assert.throws(() => networkNumbers(base({ params: { inflationRate: 1n, burnPercent: 1n, blockIntervalMs: 0n } })), /interval/);
  const n = networkNumbers(base());
  assert.throws(() => estimate(n, { burn: 1n, feePpm: PPM + 1n }), /100%/);
  assert.throws(() => estimate(n, { burn: 5 }), /BigInt/);
});

test('fundFromBlocks reads the mint events', () => {
  assert.equal(fundFromBlocks([{ signer: 'a', minted: [{ address: 'a', value: 1n }, { address: 'f', value: 1n }] }]), true);
  assert.equal(fundFromBlocks([{ signer: 'a', minted: [{ address: 'a', value: 1n }] }]), false);
  assert.equal(fundFromBlocks([{ signer: 'a', minted: [] }]), null);
  assert.equal(fundFromBlocks(undefined), null);
});

test('checkBlocks: matches within 1%, finds the worst block', () => {
  const n = networkNumbers(base());
  const exp = n.producerPerBlock + n.vhpBackPerBlock;
  const blocks = [
    { height: 1, signer: 'a', minted: [{ address: 'a', value: exp }] },
    { height: 2, signer: 'a', minted: [{ address: 'a', value: exp * 1005n / 1000n }, { address: 'f', value: 9n }] },
    { height: 3, signer: 'a', minted: [{ address: 'a', value: exp * 2n }] },
    { height: 4, signer: 'a', minted: [] },
  ];
  const c = checkBlocks(n, blocks);
  assert.equal(c.checked, 3);
  assert.equal(c.matched, 2);
  assert.equal(c.worst.height, 3);
});

test('formatting helpers', () => {
  assert.equal(formatPpm(39221n), '3.92%');
  assert.equal(formatPpm(501000n, 1), '50.1%');
  // The contract's 39221 ppm, compounded every block, is the 4% a year its comment promises.
  assert.equal(formatPpm(compoundedPpm(39221n, 10_512_000n)), '4.00%');
});

test('a long time reads the way people say it', () => {
  const day = 86_400_000;
  assert.equal(longTime(70 * day), '70 days');
  assert.equal(longTime(134.7 * day), '4 and a half months');
  assert.equal(longTime(180 * day), '6 months');
  assert.equal(longTime(729 * day), '2 years');
  assert.equal(longTime(920 * day), '2 and a half years');
});

test('the example shown when no node answers is what the math gave for mainnet on December 5, 2026', () => {
  const coin = 100_000_000n;
  const net = networkNumbers({
    koinSupply: 63_000_000n * coin, vhpSupply: 23_000_000n * coin, fund: true, producers: [{ vhp: 11_900_000n * coin }],
    params: { inflationRate: 39_221n, burnPercent: 501_000n, blockIntervalMs: 3000n },
  });
  const e = estimate(net, { burn: 10_000n * coin });
  const html = readFileSync(new URL('../../../site/burn-rewards/index.html', import.meta.url), 'utf8');
  assert.match(html, new RegExp(`About ${(Number(e.rewardPerDay) / 1e8).toFixed(1)} KOIN a day</p>`));
  assert.match(html, new RegExp(`about ${Math.round(Number(e.rewardFirstYear) / 1e8)} KOIN in a year`));
  assert.match(html, new RegExp(`after about ${longTime(e.msToHalfBack)}<`));
});
