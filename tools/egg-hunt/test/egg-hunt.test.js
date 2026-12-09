// Easter egg hunt: the rules. TODO(new-tool): a test for every rule, including the failure cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeAction } from '../src/egg-hunt.js';

const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape (the KOIN contract), only as text

test('eggHunt: the check box says who signs and how much', () => {
  const plan = describeAction({ from: ME, amount: 150000000n });
  assert.ok(plan.lines.some((l) => l.includes(ME)));
  assert.ok(plan.lines.some((l) => l.includes('1.5')));
});

test('eggHunt: refuses a bad address or amount', () => {
  assert.throws(() => describeAction({ from: 'nope', amount: 1n }), /not a Koinos address/);
  assert.throws(() => describeAction({ from: ME, amount: 0n }), /above 0/);
  assert.throws(() => describeAction({ from: ME, amount: 1 }), /above 0/);
});
