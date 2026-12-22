// Practice boss: the raid's own damage rule, a boss kept in this browser only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rollDamage } from '../src/boss-raid.js';
import { BOSSES, HITS_A_DAY, MAX_HIT, NOBODY, bossAt, hitsLeft, newPractice, practiceHit, readPractice, shareLine, trophies } from '../src/practice.js';

const id = (n) => n.toString(16).padStart(64, '0');

test('a hit uses the real damage rule, counts, and is the same for the same ids', async () => {
  const p = newPractice();
  const r = await practiceHit(p, 20_000, id(1), id(2));
  assert.equal(r.damage, Number(await rollDamage(`${id(1)}${id(2)}`, NOBODY, 20_000, MAX_HIT)));
  assert.ok(r.damage >= 1 && r.damage <= MAX_HIT);
  assert.equal(r.practice.left, p.left - r.damage);
  assert.equal(r.practice.best, r.damage);
  assert.deepEqual(r.practice.log, [r.damage]);
  assert.equal(hitsLeft(r.practice, 20_000), HITS_A_DAY - 1);
  assert.deepEqual(await practiceHit(p, 20_000, id(1), id(2)), r);
  assert.deepEqual(p, newPractice(), 'the old state is not changed');
});

test('three hits a day, then a rest until tomorrow', async () => {
  let p = newPractice();
  for (let i = 0; i < HITS_A_DAY; i += 1) p = (await practiceHit(p, 7, id(i), id(i + 50))).practice;
  assert.equal(hitsLeft(p, 7), 0);
  await assert.rejects(practiceHit(p, 7, id(1), id(2)), /tomorrow/);
  assert.equal(hitsLeft(p, 8), HITS_A_DAY);
  await practiceHit(p, 8, id(1), id(2));
});

test('the last hit slays the boss, is never more than its health, and the next boss is full', async () => {
  const r = await practiceHit({ ...newPractice(), left: 1 }, 7, id(3), id(4));
  assert.equal(r.damage, 1);
  assert.equal(r.slain.name, BOSSES[0].name);
  assert.equal(r.practice.round, 2);
  assert.equal(r.practice.left, bossAt(2).health);
  assert.equal(bossAt(BOSSES.length + 1).health, BOSSES[0].health * 2, 'a second lap is tougher');
});

test('saved practice: kept when good, started over when broken', async () => {
  const good = (await practiceHit(newPractice(), 7, id(3), id(4))).practice;
  assert.deepEqual(readPractice(JSON.stringify(good)), good);
  for (const bad of [null, '{oops', '[]', '{"v":2}', JSON.stringify({ ...good, left: 0 }), JSON.stringify({ ...good, left: 1e9 }),
    JSON.stringify({ ...good, used: 9 }), JSON.stringify({ ...good, round: '<b>' }), JSON.stringify({ ...good, log: ['<b>'] })]) {
    assert.deepEqual(readPractice(bad), newPractice(), String(bad));
  }
  await assert.rejects(practiceHit(newPractice(), 7, 'abc', id(1)), /64 hex/);
});

test('the practice part of the page reads no node, signs nothing and shows text only', () => {
  const src = readFileSync(new URL('../../../site/boss-raid/practice.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /innerHTML|insertAdjacent|fetch\(|walletSigner|createReader|https?:/);
});

test('trophies: one for each boss beaten, the last twelve shown; the share line says practice', () => {
  assert.deepEqual(trophies(1), { icons: '', more: 0 });
  assert.deepEqual(trophies(3), { icons: `${bossAt(1).icon}${bossAt(2).icon}`, more: 0 });
  assert.equal(trophies(20).more, 7);
  assert.equal(trophies(20).icons, Array.from({ length: 12 }, (_, i) => bossAt(8 + i).icon).join(''));
  const line = shareLine({ ...newPractice(), round: 2, best: 1234 });
  assert.match(line, /^Boss raid practice: .*best hit 1,234, 1 boss beaten\nhttps:/);
  assert.doesNotMatch(shareLine(newPractice()), /beaten/);
});
