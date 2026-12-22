import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toKoin, toUsd } from '../src/convert.js';

test('KOIN to dollars and back', () => {
  assert.equal(toUsd('1000', 0.0157), '15.70');
  assert.equal(toUsd('1,000,000', 0.0157), '15700.00');
  assert.equal(toUsd('1', 0.0157), '0.0157');
  assert.equal(toKoin('15.7', 0.0157), '1000.00');
  assert.equal(toUsd('0', 0.0157), '0.00');
});

test('nothing to work out gives an empty box, never NaN or Infinity', () => {
  for (const bad of ['', 'abc', '-5', '1e9', '1.2.3', null, undefined]) {
    assert.equal(toUsd(bad, 0.0157), '', String(bad));
    assert.equal(toKoin(bad, 0.0157), '', String(bad));
  }
  for (const price of [null, 0, NaN, -1, Infinity]) {
    assert.equal(toUsd('5', price), '', String(price));
    assert.equal(toKoin('5', price), '', String(price));
  }
});
