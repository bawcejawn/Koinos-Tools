// Chain scavenger hunt: the week's clues, block facts, answers and progress.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createReader } from '../../kit/src/chain-read.js';
import {
  CLUES, KNOWLEDGE, SCAN_TOP, STORE_KEY, answerOf, blockFacts, clueContracts, clueTokens, isRight, makeHunt, readProgress,
  shareLine, solve, tidy, weekOf, weekStart, hintFor,
} from '../src/scavenger-hunt.js';

const root = new URL('../../../', import.meta.url);
const tokenList = JSON.parse(readFileSync(new URL('site/token-list/mainnet.json', root), 'utf8'));
const known = JSON.parse(readFileSync(new URL('site/known-contracts/mainnet.json', root), 'utf8'));
const WEEK = weekOf(Date.parse('2026-12-09T09:00:00Z'));
const SIGNER = '1KoinosProducerAddressXXXXXXXXXXXX'.replace(/X/g, 'a').replace(/I|O|l|0/g, 'k');

function fakeFetch(answers, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    const result = typeof answers[method] === 'function' ? answers[method](params) : answers[method];
    if (result === undefined) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'unknown method' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}
const blockAnswer = (h, extra = {}) => ({
  block_items: [{
    block_id: `0x1220${'ab'.repeat(30)}c0de`, block_height: String(h),
    block: { header: { height: String(h), timestamp: String(Date.parse('2023-03-04T05:06:07Z')), signer: SIGNER }, transactions: [{}, {}, {}], ...extra },
  }],
});

test('weeks start on Monday 00:00 UTC', () => {
  assert.equal(weekStart(WEEK), '2026-12-07');
  assert.equal(weekOf(Date.parse('2026-12-07T00:00:00Z')), WEEK);
  assert.equal(weekOf(Date.parse('2026-12-13T23:59:59Z')), WEEK);
  assert.equal(weekOf(Date.parse('2026-12-14T00:00:00Z')), WEEK + 1);
  assert.equal(weekOf(Date.parse('2026-12-06T23:59:59Z')), WEEK - 1);
  assert.equal(STORE_KEY, 'koinos-tools.scavenger-hunt.v1');
});

test('the week\'s ten clues: four blocks (one of each ask), three tokens, one contract, two words', () => {
  const hunt = makeHunt({ week: WEEK, tokenList, known });
  assert.equal(hunt.length, CLUES);
  assert.deepEqual(hunt.map((c) => c.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const kinds = (k) => hunt.filter((c) => c.kind === k);
  assert.equal(kinds('block').length, 4);
  assert.deepEqual(kinds('block').map((c) => c.ask).sort(), ['day', 'id-end', 'signer', 'txs']);
  assert.equal(new Set(kinds('block').map((c) => c.height)).size, 4);
  for (const c of kinds('block')) assert.ok(c.height >= 1 && c.height <= SCAN_TOP && c.text.includes(c.height.toLocaleString('en-US')));
  assert.deepEqual(kinds('token').map((c) => c.ask).sort(), ['address-end', 'decimals', 'symbol']);
  assert.equal(kinds('contract').length, 1);
  assert.equal(kinds('knowledge').length, 2);
  for (const c of hunt) {
    assert.ok(c.text && c.where, c.n);
    if (c.kind !== 'block') assert.ok(String(c.answer).length > 0 && c.link.startsWith('../'), c.n);
  }
});

test('the same week gives the same clues; another week gives others', () => {
  const a = makeHunt({ week: WEEK, tokenList, known });
  assert.deepEqual(makeHunt({ week: WEEK, tokenList, known }), a);
  assert.notDeepEqual(makeHunt({ week: WEEK + 1, tokenList, known }), a);
  // over a year, every knowledge clue and every block ask comes up
  const seen = new Set();
  for (let w = WEEK; w < WEEK + 52; w += 1) for (const c of makeHunt({ week: w, tokenList, known })) seen.add(c.text);
  for (const k of KNOWLEDGE) assert.ok(seen.has(k.text), k.id);
});

test('token clues name only tokens with a symbol nobody else in the list uses', () => {
  const tokens = clueTokens(tokenList);
  assert.ok(tokens.length >= 20);
  const symbols = tokens.map((t) => t.symbol.toLowerCase());
  assert.equal(new Set(symbols).size, symbols.length);
  assert.ok(!symbols.includes('koindx-lp') && !symbols.includes('test'));
  const all = tokenList.tokens.map((t) => t.symbol.toLowerCase());
  for (const s of symbols) assert.equal(all.filter((x) => x === s).length, 1, s);
  // a token whose symbol is shared, or with a broken address, is left out
  const list = { tokens: [
    { address: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', symbol: 'DUP', name: 'a', decimals: 8 },
    { address: '1BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', symbol: 'dup', name: 'b', decimals: 8 },
    { address: 'not an address', symbol: 'BAD', name: 'c', decimals: 8 },
    { address: '1CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', symbol: '<b>', name: 'd', decimals: 8 },
    { address: '1DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD', symbol: 'OK', name: 'e', decimals: 8 },
  ] };
  assert.deepEqual(clueTokens(list).map((t) => t.symbol), ['OK']);
});

test('the contract clue never names KoinCity (it no longer exists)', () => {
  const contracts = clueContracts(known);
  assert.ok(contracts.length >= 1);
  assert.ok(contracts.every((c) => !/koincity/i.test(c.project)));
  for (let w = WEEK; w < WEEK + 30; w += 1) {
    const c = makeHunt({ week: w, tokenList, known }).find((x) => x.kind === 'contract');
    assert.ok(contracts.some((k) => k.address && c.text.includes(k.address) && k.project === c.answer));
  }
});

test('a hunt needs the lists and enough blocks', () => {
  assert.throws(() => makeHunt({ week: WEEK, tokenList: null, known }), /did not load/);
  assert.throws(() => makeHunt({ week: WEEK, tokenList, known: { contracts: [] } }), /did not load/);
  assert.throws(() => makeHunt({ week: WEEK, tokenList, known, maxHeight: 3 }), /enough blocks/);
  assert.throws(() => makeHunt({ week: 1.5, tokenList, known }), /week/);
  // a small test chain: heights stay inside it
  for (let w = WEEK; w < WEEK + 20; w += 1) {
    for (const c of makeHunt({ week: w, tokenList, known, maxHeight: 4 }).filter((x) => x.kind === 'block')) assert.ok(c.height >= 1 && c.height <= 4);
  }
});

test('blockFacts reads one block and works out each answer', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch({ 'block_store.get_blocks_by_height': blockAnswer(1234) }, calls) });
  const facts = await blockFacts(reader, '0xhead', 1234);
  assert.deepEqual(facts, { height: 1234, id: `0x1220${'ab'.repeat(30)}c0de`, txs: 3, day: '2023-03-04', signer: SIGNER });
  assert.deepEqual(calls.map((c) => c.method), ['block_store.get_blocks_by_height']);
  assert.deepEqual(calls[0].params, { head_block_id: '0xhead', ancestor_start_height: 1234, num_blocks: 1, return_block: true, return_receipt: false });
  const clue = (ask) => ({ kind: 'block', ask, height: 1234 });
  assert.equal(answerOf(clue('txs'), facts), '3');
  assert.equal(answerOf(clue('day'), facts), '2023-03-04');
  assert.equal(answerOf(clue('signer'), facts), SIGNER.slice(0, 6));
  assert.equal(answerOf(clue('id-end'), facts), 'c0de');
  assert.ok(isRight(clue('id-end'), ' C0DE ', facts));
  assert.ok(!isRight(clue('txs'), '4', facts));
  assert.throws(() => answerOf({ kind: 'block', ask: 'txs', height: 99 }, facts), /Read the block first/);
  assert.throws(() => answerOf(clue('txs'), null), /Read the block first/);
});

test('blockFacts: a block with no transactions, and a block the page cannot read', async () => {
  const empty = blockAnswer(7);
  delete empty.block_items[0].block.transactions;
  let reader = createReader({ fetch: fakeFetch({ 'block_store.get_blocks_by_height': empty }) });
  assert.equal((await blockFacts(reader, '0xhead', 7)).txs, 0);
  for (const bad of [
    { block_items: [] },
    blockAnswer(8), // wrong height
    { block_items: [{ block_id: '0x1', block_height: '7', block: { header: { height: '7', timestamp: 'x', signer: SIGNER } } }] },
    { block_items: [{ block_id: '0x1', block_height: '7', block: { header: { height: '7', timestamp: '1' } } }] },
  ]) {
    reader = createReader({ fetch: fakeFetch({ 'block_store.get_blocks_by_height': bad }) });
    await assert.rejects(blockFacts(reader, '0xhead', 7), /cannot read/);
  }
});

test('answers: case, spaces and quotes do not matter; empty is never right', () => {
  assert.equal(tidy('  "Mana". '), 'mana');
  const c = { kind: 'knowledge', answer: 'mana' };
  assert.ok(isRight(c, 'MANA'));
  assert.ok(isRight(c, ' mana '));
  assert.ok(!isRight(c, 'man'));
  assert.ok(!isRight(c, ''));
  assert.ok(!isRight({ kind: 'knowledge', answer: '' }, ''));
  assert.ok(isRight({ kind: 'contract', answer: 'A Few Pools' }, 'afewpools'));
  assert.ok(isRight({ kind: 'knowledge', answer: '@' }, '@'));
});

test('progress: found clues for this week, the badge on the tenth, bad or old data reset', () => {
  let p = readProgress(null, WEEK);
  assert.deepEqual(p, { week: WEEK, solved: [], badges: [] });
  for (let n = 1; n <= 9; n += 1) p = solve(p, n);
  p = solve(p, 3); // twice is once
  assert.deepEqual(p.solved, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(p.badges, []);
  p = solve(p, 10);
  assert.deepEqual(p.badges, [WEEK]);
  assert.deepEqual(solve(p, 10).badges, [WEEK]);
  // reloads the same week; a new week starts fresh but keeps the badges
  assert.deepEqual(readProgress(JSON.stringify(p), WEEK), p);
  assert.deepEqual(readProgress(JSON.stringify(p), WEEK + 1), { week: WEEK + 1, solved: [], badges: [WEEK] });
  for (const bad of ['{', '"x"', '[]', JSON.stringify({ week: WEEK, solved: 'all', badges: 'many' })]) {
    assert.deepEqual(readProgress(bad, WEEK), { week: WEEK, solved: [], badges: [] }, bad);
  }
  assert.deepEqual(readProgress(JSON.stringify({ week: WEEK, solved: [0, 11, 2, 2, 'x', 1.5], badges: [3, 3, 'x', 1] }), WEEK),
    { week: WEEK, solved: [2], badges: [1, 3] });
});

test('the share line shows squares, never answers', () => {
  let p = readProgress(null, WEEK);
  p = solve(solve(p, 1), 4);
  assert.equal(shareLine(p), 'Chain scavenger hunt, week of 2026-12-07: 2/10\n🟩⬜⬜🟩⬜⬜⬜⬜⬜⬜\nhttps://koinos-tools.pages.dev/scavenger-hunt/');
  for (let n = 1; n <= 10; n += 1) p = solve(p, n);
  assert.equal(shareLine(p), 'Chain scavenger hunt, week of 2026-12-07: 10/10 🏅\n🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩\nhttps://koinos-tools.pages.dev/scavenger-hunt/');
});

test('a hint comes after two misses, then the first character, and never the whole answer', () => {
  const clue = { kind: 'knowledge', answer: 'mana' };
  assert.equal(hintFor(clue, null, 0), '');
  assert.equal(hintFor(clue, null, 1), '');
  assert.equal(hintFor(clue, null, 2), 'Hint: the answer is 4 characters long.');
  assert.equal(hintFor(clue, null, 3), 'Hint: it is 4 characters long and starts with "m".');
  assert.equal(hintFor(clue, null, 9), hintFor(clue, null, 3));
  // one character: saying the first one would give it away
  assert.equal(hintFor({ kind: 'knowledge', answer: '6' }, null, 5), 'Hint: the answer is 1 character long.');
});
