// The plant's picture: plain shapes that grow with the streak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLOWERS, LEAVES, partsOf, plantShapes, tomorrow } from '../src/plant.js';

test('every day of watering changes the drawing, for the first 100 days', () => {
  for (let s = 0; s < 100; s += 1) assert.notDeepEqual(plantShapes(s + 1), plantShapes(s), `day ${s + 1} looks like day ${s}`);
});

test('parts only grow, stay within their limits, and the tree comes at 100', () => {
  assert.deepEqual(plantShapes(0), []);
  let last = partsOf(0);
  for (let s = 1; s < 400; s += 1) {
    const p = partsOf(s);
    assert.ok(p.leaves >= last.leaves && p.leaves <= LEAVES, `leaves on day ${s}`);
    assert.ok(p.buds >= 0 && p.flowers + p.buds <= FLOWERS, `flowers on day ${s}`);
    assert.equal(p.tree, s >= 100);
    assert.ok(p.fruit <= 12);
    last = p;
  }
});

test('what tomorrow brings is true: the promised part is there the next day', () => {
  const promised = [[/leaf|leaves/, 'leaves'], [/bud/, 'buds'], [/flower opens/, 'flowers'], [/fruit/, 'fruit']];
  for (let s = 0; s < 250; s += 1) {
    const words = tomorrow(s);
    for (const [re, part] of promised) if (re.test(words)) assert.ok(partsOf(s + 1)[part] > partsOf(s)[part], `day ${s}: ${words}`);
  }
  assert.equal(tomorrow(1), 'the shoot pushes up');
  assert.equal(tomorrow(99), 'your plant becomes a tree');
});

test('shapes are drawing parts only: known tags, finite numbers, also when wilted', () => {
  for (const shapes of [plantShapes(1), plantShapes(2), plantShapes(45), plantShapes(180), plantShapes(12, { wilted: true })]) {
    assert.ok(shapes.length);
    for (const { tag, attrs } of shapes) {
      assert.ok(['path', 'circle'].includes(tag));
      assert.doesNotMatch(JSON.stringify(attrs), /null|NaN|Infinity/);
      for (const k of Object.keys(attrs)) assert.match(k, /^(d|fill|stroke|stroke-width|stroke-linecap|cx|cy|r)$/);
    }
  }
});
