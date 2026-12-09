import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HELD_MS, REGEN_MS, formatAmount, formatWait, gauge, koinFor, manaAfter, parseAmount, timesNow, timesPerDay, waitFor } from '../src/mana.js';

const M = 100_000_000n; // 1 Mana / 1 KOIN in rc

test('parseAmount reads plain numbers into rc', () => {
  assert.equal(parseAmount('1'), M);
  assert.equal(parseAmount('1.5'), 150_000_000n);
  assert.equal(parseAmount(' 0.00000001 '), 1n);
  assert.equal(parseAmount('.5'), 50_000_000n);
  assert.equal(parseAmount('1,250.5'), 125_050_000_000n);
  assert.throws(() => parseAmount('1,250'), /dot for decimals/, '1,250 could mean 1.25 (AB-037)');
  assert.equal(parseAmount('3.'), 3n * M);
  for (const bad of ['', 'abc', '-1', '1e5', '0.000000001', '1.2.3', '0x10', '9999999999999']) {
    assert.throws(() => parseAmount(bad), /Type a number/, bad);
  }
});

test('formatAmount shows rc as Mana, rounded down, never as a misleading 0', () => {
  assert.equal(formatAmount(123_456_789n), '1.23456789');
  assert.equal(formatAmount(123_456_789n, { digits: 2 }), '1.23');
  assert.equal(formatAmount(199_999_999n, { digits: 2 }), '1.99');
  assert.equal(formatAmount(1234n * M, { digits: 2 }), '1,234');
  assert.equal(formatAmount(0n), '0');
  assert.equal(formatAmount(355_050n, { digits: 2 }), '0.0035505');
  assert.throws(() => formatAmount(-1n), /negative/);
  assert.throws(() => formatAmount('x'), /whole number/);
});

test('gauge: full, empty, half and over-full accounts', () => {
  const full = gauge({ koin: 100n * M, mana: 100n * M });
  assert.equal(full.msToFull, 0);
  assert.equal(full.percent, 100);
  assert.equal(full.perDay, 20n * M); // 100 KOIN refills 20 Mana a day (5 days for all of it)
  const empty = gauge({ koin: 100n * M, mana: 0n });
  assert.equal(empty.msToFull, Number(REGEN_MS));
  assert.equal(empty.percent, 0);
  const half = gauge({ koin: 100n * M, mana: 50n * M });
  assert.equal(half.msToFull, Number(REGEN_MS / 2n));
  assert.equal(half.percent, 50);
  // A node may report more Mana than KOIN right after a transfer out: never show more than 100%.
  assert.equal(gauge({ koin: 10n * M, mana: 11n * M }).now, 10n * M);
  const none = gauge({ koin: 0n, mana: 0n });
  assert.equal(none.msToFull, 0);
  assert.equal(none.perHour, 0n);
  assert.throws(() => gauge({ koin: -1n, mana: 0n }), /negative/);
});

test('gauge: Mana held for a pending transaction is not free', () => {
  const g = gauge({ koin: 10n * M, mana: 5n * M, reserved: 2n * M });
  assert.equal(g.available, 3n * M);
  assert.equal(gauge({ koin: 10n * M, mana: 1n * M, reserved: 2n * M }).available, 0n);
});

test('manaAfter grows in a straight line and stops at the top', () => {
  const g = gauge({ koin: 100n * M, mana: 0n });
  assert.equal(manaAfter(g, Number(REGEN_MS) / 5), 20n * M);
  assert.equal(manaAfter(g, Number(REGEN_MS) * 2), 100n * M);
  assert.equal(manaAfter(g, -5), 0n);
});

test('waitFor: now, later, after held Mana is freed, and never', () => {
  const g = gauge({ koin: 100n * M, mana: 10n * M });
  assert.equal(waitFor(g, 5n * M), 0);
  // 20 Mana a day: 10 more Mana takes half a day.
  assert.equal(waitFor(g, 20n * M), 43_200_000);
  assert.equal(waitFor(g, 101n * M), null);
  const held = gauge({ koin: 100n * M, mana: 10n * M, reserved: 8n * M });
  assert.equal(waitFor(held, 5n * M), HELD_MS);
  assert.equal(waitFor(held, 20n * M), 43_200_000);
  // Rounded up: never says "ready" a moment too early.
  const odd = gauge({ koin: 3n, mana: 0n });
  assert.ok(waitFor(odd, 1n) * 3 >= Number(REGEN_MS));
});

test('timesNow, timesPerDay and koinFor', () => {
  assert.equal(timesNow(10n * M, 3n * M), 3n);
  assert.equal(timesNow(0n, 3n * M), 0n);
  assert.throws(() => timesNow(1n, 0n), /more than 0/);
  // 100 KOIN refills 20 Mana a day: 0.3 Mana actions, 66 a day.
  assert.equal(timesPerDay(100n * M, 30_000_000n), 66n);
  // 10 actions of 0.3 Mana a day = 3 Mana a day, so 15 KOIN.
  assert.equal(koinFor(30_000_000n, 10), 15n * M);
  assert.equal(koinFor(30_000_000n, 0), 0n);
});

test('formatWait in plain words', () => {
  assert.equal(formatWait(0), 'now');
  assert.equal(formatWait(-1), 'now');
  assert.equal(formatWait(null), 'never (needs more KOIN)');
  assert.equal(formatWait(1), '1 min');
  assert.equal(formatWait(125_000), '3 min');
  assert.equal(formatWait(3_600_000), '1 h');
  assert.equal(formatWait(5_400_000), '1 h 30 min');
  assert.equal(formatWait(86_400_000), '1 day');
  assert.equal(formatWait(93_784_000), '1 day 2 h');
  assert.equal(formatWait(Number(REGEN_MS)), '5 days');
});
