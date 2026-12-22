import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GOAL_NAME_LIMIT, GOAL_STORAGE_KEY, formatGoalAmount, goalProgress, parseGoal } from '../src/goals.js';

test('a goal is a short name and a positive target in KOIN or dollars', () => {
  assert.deepEqual(parseGoal({ name: '  Reach   500 KOIN ', target: '500', unit: 'koin' }), {
    name: 'Reach 500 KOIN', target: 500, unit: 'koin',
  });
  assert.equal(parseGoal({ name: 'Holiday', target: '$1,200.50', unit: 'usd' }).target, 1200.5);
  assert.equal(parseGoal({ name: 'Big', target: '1,200,000' }).target, 1200000);
  for (const target of ['0,5', '1,500', '1,2,3']) assert.throws(() => parseGoal({ name: 'ok', target }), /Leave commas out/, target);
  assert.equal(parseGoal({ name: 'Stack', target: 10 }).unit, 'koin');
  assert.throws(() => parseGoal({ name: '', target: 10 }), /Name the goal/);
  assert.throws(() => parseGoal({ name: 'x'.repeat(GOAL_NAME_LIMIT + 1), target: 10 }), /under 40/);
  assert.throws(() => parseGoal({ name: 'my seed phrase is here', target: 10 }), /backup words/);
  assert.throws(() => parseGoal({ name: 'ok', target: '0' }), /greater than 0/);
  assert.throws(() => parseGoal({ name: 'ok', target: '-5' }), /greater than 0/);
  assert.throws(() => parseGoal({ name: 'ok', target: 'abc' }), /greater than 0/);
  assert.throws(() => parseGoal({ name: 'ok', target: 10, unit: 'vhp' }), /KOIN or in US dollars/);
});

test('the bar fills toward the target and celebrates at the goal', () => {
  const goal = parseGoal({ name: 'Reach 500 KOIN', target: 500, unit: 'koin' });
  const early = goalProgress(goal, 120);
  assert.equal(early.percent, 24);
  assert.equal(early.reached, false);
  assert.equal(early.left, 380);
  assert.equal(early.cheer, '');
  const done = goalProgress(goal, 500);
  assert.equal(done.percent, 100);
  assert.equal(done.reached, true);
  assert.match(done.cheer, /Nice work/);
  assert.equal(goalProgress(goal, 800).percent, 100);
  assert.equal(goalProgress(goal, 0).percent, 0);
  assert.equal(goalProgress(goal, Number.NaN).current, 0);
});

test('amounts are shown in plain words, and the saved record drops anything extra', () => {
  assert.equal(formatGoalAmount(120, 'koin'), '120 KOIN');
  assert.equal(formatGoalAmount(1200.5, 'usd'), '$1,200.5');
  const parsed = parseGoal({ name: 'Reach 500 KOIN', target: 500, unit: 'koin', privateKey: 'nope', note: 'x' });
  assert.deepEqual(Object.keys(parsed).sort(), ['name', 'target', 'unit']);
  assert.equal(GOAL_STORAGE_KEY, 'koinos-tools.portfolio-goal');
});
