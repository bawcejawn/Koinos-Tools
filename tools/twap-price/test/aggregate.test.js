import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, aggregate, weightedMedian } from '../src/aggregate.js';

test('weighted median', () => {
  assert.equal(weightedMedian([]), 0);
  assert.equal(weightedMedian([{ price: 2, weight: 1 }]), 2);
  assert.equal(weightedMedian([{ price: 1, weight: 1 }, { price: 3, weight: 1 }]), 2); // exactly half: midpoint
  assert.equal(weightedMedian([{ price: 1, weight: 1 }, { price: 3, weight: 5 }, { price: 100, weight: 1 }]), 3);
  // bad rows are ignored, not counted
  assert.equal(weightedMedian([{ price: NaN, weight: 9 }, { price: -1, weight: 9 }, { price: 4, weight: Infinity }, { price: 5, weight: 1 }, null]), 5);
});

test('one big pool cannot be outvoted by many tiny ones, and a tiny pool cannot move the price', () => {
  const r = aggregate([
    { id: 'deep', price: 0.10, weight: 50_000 },
    { id: 'mid', price: 0.101, weight: 10_000 },
    { id: 'drained', price: 0.18, weight: 77 }, // the 2026-12-03 case: a pool that lost 99% of its money
  ]);
  assert.equal(r.price, 0.10);
  assert.equal(r.used, 2);
  assert.equal(r.thin, false);
  assert.equal(r.sources.find((s) => s.id === 'drained').why, 'too little money in it');
});

test('a pool far from the others is dropped', () => {
  const r = aggregate([
    { id: 'a', price: 1.0, weight: 1000 },
    { id: 'b', price: 1.02, weight: 900 },
    { id: 'c', price: 1.5, weight: 800 },
  ]);
  assert.equal(r.used, 2);
  assert.match(r.sources.find((s) => s.id === 'c').why, /more than 15%/);
  assert.equal(r.price, 1.0);
});

test('when every pool disagrees, the one nearest the median is kept and the answer is thin', () => {
  const r = aggregate([{ id: 'a', price: 1, weight: 1000 }, { id: 'b', price: 2, weight: 1000 }]);
  assert.equal(r.used, 1);
  assert.equal(r.thin, true);
});

test('thin and empty cases', () => {
  assert.equal(aggregate([]), null);
  assert.equal(aggregate([{ price: 1, weight: 10 }]), null); // below the floor
  assert.equal(aggregate([{ price: 1, weight: 200 }, { price: 1, weight: 200 }]).thin, true); // 400 < 500
  assert.equal(aggregate([{ price: 1, weight: 10 }], { minWeight: 0 }).price, 1);
  assert.deepEqual(Object.keys(DEFAULTS).sort(), ['minWeight', 'outlierPct', 'thinWeight']);
  assert.throws(() => { DEFAULTS.minWeight = 1; });
});

test('labels are kept as plain text', () => {
  const r = aggregate([{ id: '<b>x</b>', price: 1, weight: 1000 }, { price: 1, weight: 1000 }]);
  assert.equal(r.sources[0].label, '<b>x</b>'); // the page escapes it when showing it
  assert.equal(typeof r.sources[1].label, 'string');
});
