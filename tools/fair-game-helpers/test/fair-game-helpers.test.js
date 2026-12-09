// Fair game helpers: secret moves, block dice and the one block read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReader } from '../../kit/src/chain-read.js';
import {
  newMoveCode, lockMove, checkMove, revealText, readReveal, pickHeight, rollDice, checkDice, shuffleFromBlock, readBlockId,
  MIN_DELAY_BLOCKS,
} from '../src/fair-game-helpers.js';

const CODE = 'ab'.repeat(32);
const BLOCK = '0x1220' + 'cd'.repeat(32);

function fakeFetch(answers, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ url, method, params });
    const result = typeof answers[method] === 'function' ? answers[method](params) : answers[method];
    if (result === undefined) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'unknown method' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}

test('lockMove is SHA-256 of the spec line, the code and the move (checked by an independent hash)', async () => {
  const want = createHash('sha256').update(`koinos-fair-move v1\n${CODE}\nrock`).digest('hex');
  assert.equal(await lockMove('rock', CODE), want);
  assert.equal(await lockMove('rock', CODE.toUpperCase()), want, 'the code is not case sensitive');
});

test('checkMove: true for the locked move, false for any change', async () => {
  const f = await lockMove('rock', CODE);
  assert.equal(await checkMove(f, 'rock', CODE), true);
  assert.equal(await checkMove(f.toUpperCase(), 'rock', CODE), true);
  assert.equal(await checkMove(f, 'paper', CODE), false);
  assert.equal(await checkMove(f, 'rock ', CODE), false);
  assert.equal(await checkMove(f, 'rock', 'cd'.repeat(32)), false);
  await assert.rejects(checkMove('nothex', 'rock', CODE), /fingerprint must be 64/);
  await assert.rejects(lockMove('', CODE), /move is empty/);
  await assert.rejects(lockMove('x'.repeat(501), CODE), /longer than 500/);
  await assert.rejects(lockMove('rock', 'short'), /code must be 64/);
});

test('newMoveCode: 64 hex characters, different each time', () => {
  const a = newMoveCode();
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, newMoveCode());
  assert.equal(newMoveCode((n) => new Uint8Array(n).fill(255)), 'ff'.repeat(32));
});

test('reveal text round-trips, moves keep their inner spaces', async () => {
  const fingerprint = await lockMove('go left', CODE);
  const text = revealText({ fingerprint, move: 'go left', code: CODE });
  assert.deepEqual(readReveal(text), { fingerprint, move: 'go left', code: CODE });
  assert.deepEqual(readReveal(`  move: a\r\ncode: ${CODE}\nmove: b`), { fingerprint: '', move: 'a', code: CODE });
  assert.equal(await checkMove(...Object.values(readReveal(text))), true);
});

test('pickHeight: at least 20 blocks ahead', () => {
  assert.equal(pickHeight(1000), 1000 + MIN_DELAY_BLOCKS);
  assert.equal(pickHeight(1000, 100), 1100);
  assert.throws(() => pickHeight(1000, 5), /at least 20/);
  assert.throws(() => pickHeight(-1), /Bad block height/);
});

test('rollDice: the same block and game name give the same rolls; each is 1..sides; other names differ', async () => {
  const a = await rollDice(BLOCK, { sides: 6, count: 50, label: 'game A' });
  assert.deepEqual(a, await rollDice(BLOCK.toUpperCase().replace('0X', '0x'), { sides: 6, count: 50, label: 'game A' }));
  assert.equal(a.length, 50);
  for (const r of a) assert.ok(r >= 1 && r <= 6);
  assert.ok(new Set(a).size === 6, 'all faces show up in 50 rolls');
  assert.notDeepEqual(a, await rollDice(BLOCK, { sides: 6, count: 50, label: 'game B' }));
  assert.notDeepEqual(a, await rollDice('0x1220' + 'ce'.repeat(32), { sides: 6, count: 50, label: 'game A' }));
});

test('rollDice: fair over many blocks (each face near 1/6)', async () => {
  const counts = new Array(6).fill(0);
  for (let i = 0; i < 600; i += 1) {
    const [r] = await rollDice(`0x${i.toString(16).padStart(8, '0')}`, { sides: 6, count: 1 });
    counts[r - 1] += 1;
  }
  for (const c of counts) assert.ok(c > 60 && c < 140, counts.join(','));
});

test('dice and names are checked', async () => {
  assert.throws(() => checkDice({ sides: 1 }), /2 to/);
  assert.throws(() => checkDice({ sides: 6, count: 0 }), /1 to 100/);
  assert.throws(() => checkDice({ sides: 6, count: 101 }), /1 to 100/);
  assert.throws(() => checkDice({ label: '' }), /game name is empty/);
  assert.throws(() => checkDice({ label: 'a\nb' }), /newline/);
  await assert.rejects(rollDice('1234', {}), /block id must look like/);
});

test('shuffleFromBlock: every item once, the same order for everyone', async () => {
  const items = ['ana', 'jo', 'kim', 'lee', 'mia', 'sam'];
  const a = await shuffleFromBlock(BLOCK, items, { label: 'winners' });
  assert.deepEqual([...a].sort(), [...items].sort());
  assert.deepEqual(a, await shuffleFromBlock(BLOCK, items, { label: 'winners' }));
  await assert.rejects(shuffleFromBlock(BLOCK, []), /empty/);
});

test('readBlockId: waits until irreversible, then reads one block id, read calls only', async () => {
  const calls = [];
  const answers = {
    'chain.get_head_info': { head_topology: { height: '200', id: '0x1220aa' }, last_irreversible_block: '140' },
    'block_store.get_blocks_by_height': (p) => ({ block_items: [{ block_id: BLOCK, block_height: p.ancestor_start_height }] }),
  };
  const reader = createReader({ network: 'mainnet', fetch: fakeFetch(answers, calls) });
  assert.deepEqual(await readBlockId(reader, 150), { ready: false, height: 150, blocksLeft: 10 });
  assert.deepEqual(await readBlockId(reader, 120), { ready: true, height: 120, id: BLOCK });
  const q = calls.find((c) => c.method === 'block_store.get_blocks_by_height').params;
  assert.equal(q.ancestor_start_height, '120');
  assert.equal(q.num_blocks, 1);
  answers['block_store.get_blocks_by_height'] = { block_items: [{ block_id: BLOCK, block_height: '121' }] };
  await assert.rejects(readBlockId(reader, 120), /wrong block/);
  await assert.rejects(readBlockId(reader, 0), /Bad block height/);
});
