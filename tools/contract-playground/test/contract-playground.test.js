// Contract playground: unit tests (no network). Answers are built with the same checked ABIs, in the
// real on-chain layout, and handed back by a pretend reader.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Serializer } from 'koilib';
import {
  answerText, argumentsTemplate, callRead, checkedAbiFor, codeExample, parseArguments, playgroundContracts, readFunctions,
} from '../src/contract-playground.js';

const root = new URL('../../../', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const registry = json('site/abi-registry/registry.json');
const abis = Object.fromEntries(registry.abis.map((a) => [a.id, json(`site/abi-registry/${a.file}`)]));
const tokens = json('site/token-list/mainnet.json').tokens;
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const ME = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';

function pretendReader(answers) {
  const calls = [];
  return {
    calls,
    async readContract(contractId, entryPoint, args) {
      calls.push({ contractId, entryPoint, args });
      return answers(entryPoint, args);
    },
  };
}

test('lists registry contracts and checked tokens once each', () => {
  const list = playgroundContracts({ registry, tokens });
  const addresses = list.map((c) => c.address);
  assert.equal(new Set(addresses).size, addresses.length);
  assert.equal(list[0].from, 'registry');
  assert.ok(list.some((c) => c.from === 'token-list' && c.abiId === 'kcs4'));
});

test('a contract with no checked ABI is refused (the chain is never asked)', () => {
  assert.equal(checkedAbiFor('1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ', { registry, abis, tokens }), null);
  assert.equal(checkedAbiFor('not an address', { registry, abis, tokens }), null);
  const koin = checkedAbiFor(KOIN, { registry, abis, tokens });
  assert.equal(koin.abiId, 'koin');
});

test('only read functions are offered, with a starting form', () => {
  const { abi } = checkedAbiFor(KOIN, { registry, abis, tokens });
  const names = readFunctions(abi).map((m) => m.name);
  assert.ok(names.includes('balance_of'));
  assert.ok(!names.includes('transfer'));
  const t = argumentsTemplate(abi, 'balance_of');
  assert.deepEqual(t.fields.map((f) => [f.name, f.kind]), [['owner', 'address']]);
  assert.deepEqual(JSON.parse(t.text), { owner: '1...' });
  assert.equal(argumentsTemplate(abi, 'name').text, '{}');
});

test('calls balance_of and decodes the answer with the checked ABI', async () => {
  const { abi } = checkedAbiFor(KOIN, { registry, abis, tokens });
  const s = new Serializer(abis.koin.types);
  const answer = await s.serialize({ value: '123456789' }, abi.methods.balance_of.return);
  const reader = pretendReader(() => answer);
  const r = await callRead(reader, { address: KOIN, abi, method: 'balance_of', args: { owner: ME } });
  assert.equal(r.answer.value, '123456789');
  assert.equal(reader.calls[0].entryPoint, abi.methods.balance_of.entry_point);
  const sent = await s.deserialize(reader.calls[0].args, abi.methods.balance_of.argument);
  assert.equal(sent.owner, ME);
  assert.match(answerText(r.answer), /"value": "123456789"/);
});

test('an empty answer is an empty object', async () => {
  const { abi } = checkedAbiFor(KOIN, { registry, abis, tokens });
  const r = await callRead(pretendReader(() => new Uint8Array()), { address: KOIN, abi, method: 'name' });
  assert.deepEqual(r.answer, {});
});

test('refuses functions that write, unknown functions, bad addresses and bad arguments', async () => {
  const { abi } = checkedAbiFor(KOIN, { registry, abis, tokens });
  const reader = pretendReader(() => new Uint8Array());
  await assert.rejects(callRead(reader, { address: KOIN, abi, method: 'transfer', args: {} }), /will not call it/);
  await assert.rejects(callRead(reader, { address: KOIN, abi, method: 'nope' }), /not a function/);
  await assert.rejects(callRead(reader, { address: KOIN, abi, method: 'constructor' }), /not a function/);
  await assert.rejects(callRead(reader, { address: 'nope', abi, method: 'name' }));
  await assert.rejects(callRead(reader, { address: KOIN, abi, method: 'balance_of', args: { owner: '1bad' } }));
  assert.equal(reader.calls.length, 0);
});

test('arguments text: JSON objects only, with a size limit', () => {
  assert.deepEqual(parseArguments(''), {});
  assert.deepEqual(parseArguments('{"owner":"1x"}'), { owner: '1x' });
  assert.throws(() => parseArguments('{owner:1}'), /not valid JSON/);
  assert.throws(() => parseArguments('[1]'), /one \{ \.\.\. \} object/);
  assert.throws(() => parseArguments('null'), /one \{ \.\.\. \} object/);
  assert.throws(() => parseArguments(`{"a":"${'x'.repeat(5000)}"}`), /too long/);
});

test('code example uses the checked ABI file, not the chain', () => {
  const text = codeExample({ address: KOIN, abiId: 'koin', method: 'balance_of', args: { owner: ME } });
  assert.match(text, /abi-registry\/abis\/koin\.json/);
  assert.match(text, /contract\.functions\.balance_of\(\{"owner":"1NsQ/);
  assert.doesNotMatch(text, /fetchAbi|get_contract_meta/);
});
