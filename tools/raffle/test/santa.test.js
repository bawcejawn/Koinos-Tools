import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PEOPLE, SANTA_SPEC, checkLink, drawSanta, lockMessage, lockSanta, newSecret, personLink, readNames, readSantaHash, santaStart,
} from '../src/santa.js';

const BLOCKS = ['0x1220aa01', '0x1220bb02', '0x1220cc03', '0x1220dd04', '0x1220ee05'];
const SECRET = '0123456789abcdef0123456789abcdef';
const NAMES = ['Ana', 'Ben', 'Cleo', 'Dev', 'Eli', 'Fay'];
const PAGE = 'https://koinos-tools.pages.dev/raffle/';

test('names: one per line, trimmed; refuses too few, repeats in any case and hidden characters', () => {
  assert.deepEqual(readNames('  Ana \n\nBen\r\nCleo  Rose\n'), ['Ana', 'Ben', 'Cleo Rose']);
  assert.throws(() => readNames('Ana\nBen'), /at least 3/);
  assert.throws(() => readNames('Ana\nBen\nana'), /twice/);
  assert.throws(() => readNames('Ana\nBen\nC‮leo'), /hidden or control/);
  assert.throws(() => readNames(`Ana\nBen\n${'x'.repeat(61)}`), /longer than 60/);
  assert.throws(() => readNames(Array.from({ length: MAX_PEOPLE + 1 }, (_, i) => `p${i}`).join('\n')), /At most/);
});

test('the secret code is 16 random bytes, and a missing random source is refused', () => {
  assert.match(newSecret(), /^[0-9a-f]{32}$/);
  assert.notEqual(newSecret(), newSecret());
  assert.equal(newSecret(() => new Uint8Array(16).fill(255)), 'f'.repeat(32));
  assert.throws(() => newSecret(() => new Uint8Array(4)), /random/);
});

test('the fingerprint fixes names and code, in any typed order', async () => {
  const a = await lockSanta(NAMES, SECRET);
  const b = await lockSanta([...NAMES].reverse(), SECRET);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.match(a.fingerprint, /^[0-9a-f]{64}$/);
  assert.notEqual((await lockSanta(NAMES, 'f'.repeat(32))).fingerprint, a.fingerprint, 'another code, another fingerprint');
  assert.notEqual((await lockSanta([...NAMES, 'Gus'], SECRET)).fingerprint, a.fingerprint, 'another list, another fingerprint');
  await assert.rejects(() => lockSanta(NAMES, 'short'), /secret code/);
  assert.equal(SANTA_SPEC, 'koinos-secret-santa v1');
});

test('the draw: everyone gives once and gets once, nobody draws themselves, one circle, same blocks same result', async () => {
  const { fingerprint } = await lockSanta(NAMES, SECRET);
  const r = await drawSanta({ names: NAMES, secret: SECRET, fingerprint, blockIds: BLOCKS });
  assert.equal(r.fingerprint, fingerprint);
  assert.deepEqual(r.pairs.map((p) => p.from), [...NAMES].sort());
  assert.deepEqual(r.pairs.map((p) => p.to).sort(), [...NAMES].sort());
  for (const p of r.pairs) assert.notEqual(p.from, p.to);
  // one circle: following "gives to" from anyone visits everybody before coming back
  const to = new Map(r.pairs.map((p) => [p.from, p.to]));
  let at = 'Ana';
  const seen = new Set();
  do { seen.add(at); at = to.get(at); } while (at !== 'Ana');
  assert.equal(seen.size, NAMES.length);
  assert.deepEqual(await drawSanta({ names: [...NAMES].reverse(), secret: SECRET, fingerprint, blockIds: BLOCKS }), r);
  const other = await drawSanta({ names: NAMES, secret: SECRET, fingerprint, blockIds: [...BLOCKS.slice(0, 4), '0x1220ff06'] });
  assert.notDeepEqual(other.pairs, r.pairs, 'other blocks, other matches');
});

test('every possible circle can come up: 3 people across many blocks give both directions', async () => {
  const names = ['A', 'B', 'C'];
  const seen = new Set();
  for (let i = 0; i < 40 && seen.size < 2; i++) {
    const r = await drawSanta({ names, secret: SECRET, blockIds: BLOCKS.map((b) => `${b}${i.toString(16).padStart(2, '0')}`) });
    seen.add(r.pairs.map((p) => p.to).join(''));
  }
  assert.deepEqual([...seen].sort(), ['BCA', 'CAB']);
});

test('a list or code that does not match the posted fingerprint is refused', async () => {
  const { fingerprint } = await lockSanta(NAMES, SECRET);
  await assert.rejects(() => drawSanta({ names: [...NAMES, 'Gus'], secret: SECRET, fingerprint, blockIds: BLOCKS }), /do not match/);
  await assert.rejects(() => drawSanta({ names: NAMES, secret: 'e'.repeat(32), fingerprint, blockIds: BLOCKS }), /do not match/);
  await assert.rejects(() => drawSanta({ names: NAMES, secret: SECRET, fingerprint, blockIds: BLOCKS.slice(0, 4) }), /5 block ids|5 deciding/);
});

test('the start block is a little after the head', () => {
  assert.equal(santaStart(1000), 1060);
  assert.throws(() => santaStart(-1), /Bad block/);
});

test('a person link holds only their own match, after #, and reads back', async () => {
  const { fingerprint } = await lockSanta(NAMES, SECRET);
  const link = personLink(`${PAGE}?steps=all#x`, { from: 'Ana', to: 'Cleo', fingerprint, start: 1020 });
  const url = new URL(link);
  assert.equal(url.search, '?santa=1');
  assert.equal(url.origin + url.pathname, PAGE);
  for (const n of NAMES) assert.ok(!link.includes(n), 'no name is readable in the link');
  assert.ok(!link.includes(SECRET), 'the secret code is never in a person link');
  assert.deepEqual(readSantaHash(url.hash), { kind: 'person', from: 'Ana', to: 'Cleo', fingerprint, start: 1020 });
});

test('the check link carries names, code and start, and gives the same draw', async () => {
  const link = checkLink(PAGE, { names: NAMES, secret: SECRET, start: 1020 });
  const read = readSantaHash(new URL(link).hash);
  assert.equal(read.kind, 'check');
  assert.deepEqual(read.names, NAMES);
  const a = await drawSanta({ names: NAMES, secret: SECRET, blockIds: BLOCKS });
  const b = await drawSanta({ names: read.names, secret: read.secret, blockIds: BLOCKS });
  assert.deepEqual(a, b);
});

test('damaged, odd or foreign links are refused in plain words; other hashes are ignored', () => {
  assert.equal(readSantaHash(''), null);
  assert.equal(readSantaHash('#list=abc'), null);
  assert.throws(() => readSantaHash('#santa=%%%'), /damaged/);
  assert.throws(() => readSantaHash('#santa=bm90IGpzb24'), /damaged/);
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  assert.throws(() => readSantaHash(`#santa=${enc({ v: 2 })}`), /newer version/);
  assert.throws(() => readSantaHash(`#santa=${enc({ v: 1, from: 'A', to: 'x'.repeat(61), fp: 'a'.repeat(64), start: 5 })}`), /damaged/);
  assert.throws(() => readSantaHash(`#santa=${enc({ v: 1, from: 'A', to: 'B', fp: 'nope', start: 5 })}`), /damaged/);
  assert.throws(() => readSantaHash(`#santa-check=${enc({ v: 1, names: ['A', 'B'], secret: SECRET, start: 5 })}`), /at least 3/);
  assert.throws(() => readSantaHash(`#santa-check=${enc({ v: 1, names: NAMES, secret: '<script>', start: 5 })}`), /secret code/);
});

test('the lock message names the fingerprint and start block, and nothing secret', async () => {
  const { fingerprint } = await lockSanta(NAMES, SECRET);
  const text = lockMessage({ fingerprint, start: 1020, people: 6 });
  assert.match(text, /Posted after that block already exists\? Then ask for a new draw/);
  assert.match(text, new RegExp(fingerprint));
  assert.match(text, /Start block: 1020/);
  assert.ok(!text.includes(SECRET));
  for (const n of NAMES) assert.ok(!text.includes(n));
});
