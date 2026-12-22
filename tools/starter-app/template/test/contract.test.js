// Tests for your contract's plumbing (contract/) and how the app reads it. Run: npm test. The contract itself is tried
// on the local test chain: npm run contract:deploy, then npm run practice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, entryPoint, filesFor } from '../contract/generate.js';
import * as messages from '../contract/messages.js';
import { deploy } from '../contract/deploy.js';
import { mountGuestbook, readMessages } from '../guestbook.js';
import { practiceContract } from '../practice.js';

const ME = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';

test('the generated files are up to date (run: npm run contract:build)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) {
    assert.equal(readFileSync(new URL(`../contract/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n'), text, file);
  }
  assert.equal(entryPoint('transfer'), 0x27f576ca, 'the same method numbers as every Koinos contract');
});

test('slips in messages.js are told in plain words', () => {
  const M = { a: [[1, 'x', 'string']] };
  check({ MESSAGES: M, METHODS: [['go', 'a', 'a', false]] });
  const bad = (m, why) => assert.throws(() => check({ MESSAGES: M, METHODS: [], ...m }), why);
  bad({ MESSAGES: { a: [[1, 'x', 'number']] } }, /a\.x has the unknown type "number"/);
  bad({ MESSAGES: { a: [[1, 'x', 'list:b']] } }, /a\.x uses "b", which is not in MESSAGES/);
  bad({ MESSAGES: { a: [[1, 'x', 'bool'], [1, 'y', 'bool']] } }, /number 1 .*twice/);
  bad({ MESSAGES: { a: [[0, 'x', 'bool']] } }, /field number/);
  bad({ METHODS: [['go', 'a', 'nope', false]] }, /method go uses "nope"/);
  bad({ METHODS: [['go', 'a', 'a']] }, /true \(only reads\) or false/);
  bad({ EVENTS: { 'x.y': 'y' } }, /event x\.y uses "y"/);
});

test('practice mode finds the contract only on the test chain it was put on', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'place-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'practice.json');
  assert.equal(practiceContract('A==', file), '', 'not deployed yet');
  writeFileSync(file, JSON.stringify({ address: ME, chainId: 'A==' }));
  assert.equal(practiceContract('A==', file), ME);
  assert.equal(practiceContract('B==', file), '', 'the test chain was restarted');
  writeFileSync(file, JSON.stringify({ address: '<b>', chainId: 'A==' }));
  assert.equal(practiceContract('A==', file), '');
  writeFileSync(file, 'broken');
  assert.equal(practiceContract('A==', file), '');
});

test('deploy without a build says what to run', async () => {
  await assert.rejects(deploy({ wasm: join(tmpdir(), 'no-such.wasm'), koilib: {} }), /npm run contract:deploy/);
});

test('messages: fields the chain left out are filled in, and an empty guestbook is an empty list', async () => {
  const contract = (result) => ({ functions: { get_latest: async () => ({ result }) } });
  assert.deepEqual(await readMessages(contract(undefined)), []);
  assert.deepEqual(await readMessages(contract({ total: '0' })), []);
  assert.deepEqual(await readMessages(contract({ entries: [{ signer: ME, message: 'hi', time: '5' }, {}] })),
    [{ signer: ME, message: 'hi', time: 5 }, { signer: '', message: '', time: 0 }]);
});

test('the card: hidden without an address; a typo in config.js is said in the card and stops nothing else', () => {
  const card = { hidden: true };
  const said = [];
  const mount = (address) => mountGuestbook({ $: () => card, say: (...x) => said.push(x), address, isAddress: () => { throw new Error('base58'); }, Contract: class { constructor() { throw new Error('never'); } } });
  assert.equal(mount(''), null);
  assert.equal(card.hidden, true);
  assert.equal(mount('0oops'), null);
  assert.equal(card.hidden, false);
  assert.match(said[0][1], /typo/);
});
