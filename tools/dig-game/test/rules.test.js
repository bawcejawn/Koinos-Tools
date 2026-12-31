// The Big Dig's rules without a chain: the curve, the pots, the books, the shared world and the checkers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Signer } from 'koilib';
import { Checker } from '../src/checker.js';
import { CURVE, HALF_MS, SUPPLY, allowedAfter } from '../src/curve.js';
import { buildTree, postText } from '../src/finds.js';
import { sparkle } from '../src/ground.js';
import { GroundFile } from '../src/ground-file.js';
import { History } from '../src/history.js';
import { Ledger } from '../src/ledger.js';
import { FULL_ROCKS, ROUND_MS, listRoot, sha } from '../src/rules.js';
import { sameHome } from '../src/server.js';
import { World } from '../src/world.js';

const DAY = 86_400_000;
const YEAR = 365 * DAY;
const wallets = Array.from({ length: 6 }, () => new Signer({ privateKey: randomBytes(32) }).getAddress());

test('the curve: 75% in 10 years, less every year, never a billion, always under the true curve', () => {
  const src = readFileSync(new URL('../contract/assembly/DigToken.ts', import.meta.url), 'utf8');
  const inContract = src.match(/const CURVE: u64\[\] = \[\n([\s\S]*?)\n\];/)[1].match(/\d+/g).map(BigInt);
  assert.deepEqual(CURVE, inContract, 'the contract has the same table');
  const S60 = SUPPLY ** 60n; // each step is exactly floor(SUPPLY * (1 - 2^(-i/60))), checked with whole numbers
  CURVE.forEach((v, i) => {
    const left = SUPPLY - v;
    assert.ok(left ** 60n * 2n ** BigInt(i) >= S60 && (left - 1n) ** 60n * 2n ** BigInt(i) < S60, `step ${i}`);
  });
  const share = (ms) => Number(allowedAfter(ms) / 10n ** 9n) / 1e8;
  assert.ok(Math.abs(share(10 * YEAR) - 0.75) < 1e-6);
  assert.ok(Math.abs(share(5 * YEAR) - 0.5) < 1e-6);
  let last = 0n;
  let lastYear = SUPPLY;
  for (let y = 1; y <= 300; y += 1) {
    const now = allowedAfter(y * YEAR);
    assert.ok(now >= last && now < SUPPLY);
    if (y < 200) assert.ok(now - last < lastYear, `year ${y} brings less than the year before`);
    lastYear = now - last;
    last = now;
  }
  for (let i = 0; i < 5_000; i += 1) {
    const ms = Math.floor(Math.random() * 100 * YEAR);
    assert.ok(Number(allowedAfter(ms)) <= 1e17 * (1 - 2 ** (-ms / Number(HALF_MS))) * (1 + 1e-12) + 100);
    assert.ok(allowedAfter(ms + 1000) >= allowedAfter(ms) - 1n);
  }
  assert.equal(allowedAfter(-5), 0n);
});

test('the books never pay more than the curve, start at a quarter, and split the same way twice', () => {
  for (const crowd of [1, 40, 2_000]) {
    const names = Array.from({ length: crowd }, (_, i) => `p${String(i).padStart(5, '0')}`);
    const books = new Ledger();
    const again = new Ledger();
    let ms = 0;
    for (let n = 1; n <= (crowd > 1000 ? 60 : 1_500); n += 1) {
      ms += n % 100 === 0 ? 40 * DAY : ROUND_MS; // now and then the server is off for weeks
      const round = { n, ms, list: names.map((w) => [w, 8, 10]) };
      const seed = sha(`seed ${n}`);
      books.apply(round, seed);
      assert.ok(books.total <= allowedAfter(ms), `round ${n}`);
      again.apply(round, seed);
    }
    assert.deepEqual(again.found, books.found);
    assert.equal([...books.found.values()].reduce((a, b) => a + b, 0n), books.total);
  }
  const perRound = (at) => {
    const b = new Ledger();
    b.pots.at = at;
    let sum = 0;
    for (let n = 1; n <= 300; n += 1) sum += Number(b.apply({ n, ms: at + n * ROUND_MS, list: Array.from({ length: 100 }, (_, i) => [`p${100 + i}`, 8, 10]) }, sha(`x${n}`)).crumb);
    return sum;
  };
  assert.ok(Math.abs(perRound(0) / perRound(15 * DAY) - 0.25) < 0.02);
});

test('a tired rock is worth a tenth', () => {
  const list = [['a', 8, 10], ['b', 8, 1]];
  let a = 0n;
  let b = 0n;
  const books = new Ledger();
  for (let n = 1; n <= 3_000; n += 1) books.apply({ n, ms: n * ROUND_MS, list }, sha(`t${n}`));
  a = books.found.get('a');
  b = books.found.get('b');
  assert.ok(Number(a) / Number(b) > 5);
});

function clockWorld(limits) {
  const clock = { t: 1_800_000_000_000 };
  return { clock, world: new World({ startMs: clock.t, now: () => clock.t, limits }) };
}

test('digging: only new earth holds rocks, time comes from the server, and 20 minutes a day count in full', () => {
  const { clock, world } = clockWorld();
  const p = world.join(wallets[0], 'x');
  assert.equal(world.dig(p, 'd'.repeat(200)), 0, 'no time has passed');
  clock.t += 3_300;
  assert.equal(world.dig(p, 'd'.repeat(200)), 10);
  assert.equal(p.r, 9);
  clock.t += 3_600_000;
  assert.ok(world.dig(p, 'd'.repeat(200)) <= 19, 'waiting an hour saves up a few seconds only');
  assert.throws(() => world.dig(p, 'up'), /bad moves/);
  assert.throws(() => world.dig(p, 5), /bad moves/);

  // falling through someone's shaft is quick and holds nothing
  const q = world.join(wallets[1], 'x');
  q.c = p.c;
  clock.t += 1_000;
  world.dig(q, 'd'.repeat(12));
  assert.equal(q.r, 11);
  assert.equal(q.gap, 0);

  let full = 0;
  let tenth = 0;
  for (let n = 1; n <= 60; n += 1) {
    for (let k = 0; k < 6; k += 1) { clock.t += 5_000; world.dig(p, 'd'.repeat(15)); }
    const round = world.lock();
    for (const [, rocks, tenths] of round.list) { assert.ok(rocks <= 8); if (tenths === 10) full += rocks; else tenth += rocks; }
    world.open(sha(`${n}`), clock.t);
  }
  assert.ok(full <= FULL_ROCKS && full > FULL_ROCKS - 16, `${full}`);
  assert.ok(tenth > 0);
});

test('one connection can\'t bring a crowd at full worth, and sparkles are part of the ground', () => {
  const { clock, world } = clockWorld({ perIp: 2 });
  const many = wallets.map((w) => world.join(w, 'same'));
  clock.t += 5_000;
  for (const p of many) world.dig(p, 'd'.repeat(15));
  assert.equal(world.lock().list.filter(([, , t]) => t === 10).length, 2);
  let n = 0;
  for (let i = 0; i < 10_000; i += 1) n += sparkle(i % 100, Math.floor(i / 100));
  assert.ok(n > 500 && n < 900);
});

test('a block that is replaced later changes the finds back; a restart goes on where it was', () => {
  const { clock, world } = clockWorld();
  const p = world.join(wallets[0], 'x');
  const straight = new Ledger();
  const times = [];
  for (let n = 1; n <= 6; n += 1) {
    for (let k = 0; k < 6; k += 1) { clock.t += 5_000; world.dig(p, 'd'.repeat(15)); }
    const round = world.lock();
    world.open(sha(`${n} first`), clock.t);
    times.push(clock.t);
    straight.apply(round, sha(`${n} ${n === 3 ? 'second' : 'first'}`));
  }
  for (let n = 1; n <= 4; n += 1) assert.equal(world.settle(n, sha(`${n} ${n === 3 ? 'second' : 'first'}`), times[n - 1]), n === 3);
  assert.deepEqual(world.books.found, straight.found);
  const back = World.load(JSON.parse(JSON.stringify(world.save())), { now: () => clock.t, chunks: world.chunks });
  assert.deepEqual(back.books.found, world.books.found);
  assert.equal(back.final.total, world.final.total);
  const q = back.join(wallets[0], 'x');
  assert.equal(q.rocks, p.rocks, 'today\'s 20 minutes are remembered');
  assert.throws(() => back.settle(6, sha('6 first'), times[5]), /not the next/, 'a block can only open its own round');
  back.settle(5, sha('5 first'), times[4]);
  // a list that reached the chain too late: nothing found, nobody's day used up, and the next one goes on
  clock.t += 6_000;
  back.dig(q, 'd'.repeat(18));
  const had = q.rocks;
  const total = back.books.total;
  const { list } = back.lock();
  const late = clock.t + 200_000;
  assert.match(back.open(sha('late'), late).why, /too late/);
  assert.equal(q.rocks, had - list[0][1]);
  assert.equal(back.books.total, total);
  const again = World.load(JSON.parse(JSON.stringify(back.save())), { now: () => clock.t });
  for (const w of [back, again]) { w.settle(6, sha('6 first'), times[5]); w.settle(7, sha('late'), late); w.lock(); w.open(sha('8'), clock.t); assert.equal(w.books.n, 8); }
});

// A pretend chain that holds locked lists, and a checker that reads it.
function checking() {
  const signer = new Signer({ privateKey: randomBytes(32) });
  const where = { chainId: 'EiCo796wlzRh5mfeZ-c3nGFwz5ejKjkfyjrUeRlptf_l8A==', contract: wallets[5] };
  const game = wallets[4];
  const startMs = 1_800_000_000_000;
  const it = { now: startMs, head: 1, final: 1e9, posts: 0, n: 0, slow: 0, down: false, locked: new Map() };
  const wait = async () => { if (it.down) throw new Error('fetch failed'); if (it.slow) await new Promise((r) => { setTimeout(r, it.slow); }); };
  const chain = {
    heights: async () => { await wait(); return { head: it.head, final: it.final }; },
    token: async () => ({ posts: it.posts }),
    lockedAt: async (height, { by, round }) => { await wait(); const l = it.locked.get(height); return l?.by === by && l.round === round ? l : null; },
    seedAt: async (x) => { await wait(); return sha(`block ${x}`); },
  };
  const make = () => new Checker({ signer, where, game, startMs, chain });
  const lock = (list, { ms = it.now - startMs, time = it.now, ...more } = {}) => {
    const round = { n: it.n + 1, ms, list };
    it.n += 1;
    it.head += 3;
    it.now += ROUND_MS;
    it.locked.set(it.head, { by: game, round: round.n, root: listRoot(round), time, ...more });
    return { round, height: it.head };
  };
  return { it, where, make, lock, signer, startMs };
}
const [a1, b1] = [...wallets.slice(0, 2)].sort();

test('a fingerprint stands for one list only, and only a real list has one', () => {
  const ok = { n: 1, ms: 5, list: [[a1, 8, 10], [b1, 8, 10]] };
  assert.match(listRoot(ok), /^[0-9a-f]{64}$/);
  for (const bad of [
    { ...ok, list: [[a1, `8:10\n${b1}:8`, 10]] }, { ...ok, list: [[a1, 9, 10]] }, { ...ok, list: [[a1, 1.5, 10]] }, { ...ok, list: [[a1, 8, 11]] }, { ...ok, list: [[a1, 0, 10]] },
    { ...ok, list: [[b1, 1, 10], [a1, 1, 10]] }, { ...ok, list: [[a1, 1, 10], [a1, 1, 10]] }, { ...ok, list: [[`${a1}|x`, 1, 10]] }, { ...ok, ms: -1 }, { ...ok, ms: '5' }, { ...ok, n: 0 }, { ...ok, list: 'x' },
  ]) assert.throws(() => listRoot(bad), /not a round/, JSON.stringify(bad));
});

test('a checker takes a round only as the chain has it, in order, once it is final', async () => {
  const { it, make, lock } = checking();
  const c = make();
  const e = lock([[a1, 8, 10], [b1, 8, 10]]);
  await assert.rejects(c.add({ ...e, round: { ...e.round, list: [[a1, 8, 10]] } }), /not the list on the chain/);
  await assert.rejects(c.add({ ...e, round: { ...e.round, list: [[a1, `8,10],["${b1}",8`, 10]] } }), /not a round/);
  await assert.rejects(c.add({ ...e, height: e.height - 1 }), /not the list on the chain/);
  it.final = e.height + 1;
  await assert.rejects(c.add(e), /still be replaced/);
  it.final = 1e9;
  it.down = true;
  await assert.rejects(c.add(e), /fetch failed/);
  it.down = false;
  await c.add(e); // a node that was away changes nothing
  await c.add(e);
  assert.equal(c.n, 1);
  const wrong = lock([], { by: wallets[3] });
  await assert.rejects(c.add(wrong), /not the list/, 'locked by another wallet');
  await assert.rejects(c.add(lock([])), /I am at list 1/);
});

test('every checker and the game agree on which rounds don\'t count; one that starts again catches up and signs', async () => {
  const { it, make, lock, where, signer, startMs } = checking();
  const all = [
    lock([[a1, 8, 10], [b1, 8, 1]]), lock([[a1, 8, 10]], { time: startMs + 1e6 }), lock([[b1, 8, 10]]), lock([[b1, 8, 10]], { ms: 0 }),
    ...Array.from({ length: 41 }, () => lock([[a1, 8, 10]])), // 41 bags: one of room around midnight; the next is too much
  ];
  const books = new Ledger({ startMs });
  const why = all.map(({ round, height }) => books.play(round, sha(`block ${height + 2}`), it.locked.get(height).time).why ?? '');
  assert.match(why[1], /too late/);
  assert.match(why[3], /backwards/);
  assert.match(why.at(-1), /20 minutes/);
  assert.equal(why.filter(Boolean).length, 3);
  const c = make();
  for (const e of all) await c.add(e);
  const tree = buildTree(where.contract, books.found);
  const list = { post: 1, n: all.length, root: tree.root, total: tree.total };
  await assert.rejects(c.sign({ ...list, total: tree.total + 1n }), /different/);
  await assert.rejects(c.sign({ ...list, n: 2 }), /not 2/);
  await assert.rejects(c.sign({ ...list, post: 9 }), /next list is number 1/);
  assert.equal(Signer.recoverAddress(postText({ ...where, post: 1 }, tree), await c.sign(list)), signer.getAddress());
  assert.ok(await c.sign(list), 'the same number again, when the first try did not reach the chain');
});

test('asked many things at once, a checker never opens a round with another round\'s block', async () => {
  const { it, make, lock, startMs } = checking();
  const all = [lock([[a1, 8, 10], [b1, 8, 10]]), lock([[a1, 8, 10]])];
  const books = new Ledger({ startMs });
  for (const { round, height } of all) books.apply(round, sha(`block ${height + 2}`));
  it.slow = 20;
  const c = make();
  await Promise.all([c.add(all[0]), c.add(all[0]), c.add(all[1]), c.add(all[0]), c.add(all[1])]);
  assert.deepEqual(c.books.found, books.found);
});

test('the ground file: only what changed is written, it comes back the same, and the oldest ground caves in', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dig-ground-'));
  const path = join(dir, 'world.ground');
  const world = new World({ startMs: 1, limits: { areas: 3 } });
  const disk = new GroundFile(path);
  for (const c of [0, 64, 128]) world._dig(c, 5);
  disk.save(world.chunks, world.changed);
  world._dig(1, 5); // the first area is used again, so the second is the oldest now
  world._dig(192, 70);
  assert.deepEqual([...world.chunks.keys()], ['2,0', '0,0', '3,1']);
  assert.equal(world.changed.size, 3);
  assert.equal(world.isDug(64, 5), false);
  disk.save(world.chunks, world.changed);
  assert.equal(statSync(path).size, 3 * 520);
  disk.close();
  const again = new GroundFile(path);
  const back = new World({ startMs: 1, chunks: again.load() });
  assert.deepEqual(new Map([...back.chunks].sort()), new Map([...world.chunks].sort()));
  assert.ok(back.isDug(0, 5) && back.isDug(1, 5) && back.isDug(192, 70) && !back.isDug(2, 5));
  again.close();
  rmSync(dir, { recursive: true, force: true });
});

test('past 60 wallets a day from one connection, the rest find nothing and are not remembered', () => {
  const t = { now: 1_800_000_000_000 };
  const world = new World({ startMs: t.now, now: () => t.now, limits: { walletsPerIp: 2 } });
  const ps = [0, 1, 2].map((i) => world.join(wallets[i], '9.9.9.9'));
  for (let i = 0; i < 20; i += 1) { t.now += 5_000; for (const p of ps) world.dig(p, 'd'.repeat(15)); }
  assert.ok(world.bagOf(ps[0]) > 0 && world.bagOf(ps[1]) > 0);
  assert.equal(world.bagOf(ps[2]) + ps[2].rocks, 0);
});

test('the rounds file: read back by number, also after a restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dig-history-'));
  const path = join(dir, 'rounds.jsonl');
  const h = new History(path);
  for (let n = 1; n <= 5; n += 1) h.add({ round: { n, ms: n, list: [[a1, 8, 10]] }, height: n });
  assert.throws(() => h.add({ round: { n: 9 } }), /came after/);
  h.close();
  const again = new History(path);
  assert.equal(again.length, 5);
  assert.equal(again.get(3).height, 3);
  assert.equal(again.get(6), null);
  again.add({ round: { n: 6 } });
  assert.equal(again.get(6).round.n, 6);
  again.close();
  appendFileSync(path, '{"half');
  const mended = new History(path);
  assert.equal(mended.length, 6, 'half a line from a crash is dropped');
  mended.add({ round: { n: 7 } });
  assert.equal(mended.get(7).round.n, 7);
  mended.close();
  rmSync(dir, { recursive: true, force: true });
});

test('one home counts once, also on IPv6', () => {
  assert.equal(sameHome('::ffff:10.0.0.7'), '10.0.0.7');
  assert.equal(sameHome('2001:db8:1:2:aaaa::1'), sameHome('2001:0db8:0001:0002:ffff:1:2:3'));
  assert.equal(sameHome('2001:db8:1:2::1'), sameHome('2001:db8:1:3::1'), 'a home can hold many /64s');
  assert.notEqual(sameHome('2001:db8:1:2::1'), sameHome('2001:db8:2:2::1'));
  assert.equal(sameHome('::1'), '0:0:0::/48');
});

test('proofs: every player has one, nobody else does', () => {
  for (const n of [1, 2, 3, 7, 33]) {
    const found = new Map(Array.from({ length: n }, (_, i) => [new Signer({ privateKey: randomBytes(32) }).getAddress(), BigInt(i + 1)]));
    const tree = buildTree(wallets[5], new Map([...found, [wallets[0], 0n]]));
    assert.equal(tree.total, BigInt((n * (n + 1)) / 2));
    for (const [w, u] of found) assert.equal(tree.proofOf(w).found, u);
    assert.equal(tree.proofOf(wallets[0]), null);
  }
});
