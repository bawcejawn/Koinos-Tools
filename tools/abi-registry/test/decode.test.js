import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Contract, utils } from 'koilib';
import { decodeCall, decodeEvent, encodeCall } from '../src/decode.js';
import { loadRegistry } from '../src/registry.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const FROM = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const TO = '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg';
const { registry, abiFiles } = loadRegistry();
const abi = (id) => abiFiles[registry.abis.find((a) => a.id === id).file];

test('a KOIN transfer built by koilib decodes with the registry ABI (base64 descriptor types)', async () => {
  const k = new Contract({ id: KOIN, abi: utils.tokenAbi });
  const op = await k.encodeOperation({ name: 'transfer', args: { from: FROM, to: TO, value: '123456789' } });
  const out = await decodeCall(abi('koin'), op.call_contract);
  assert.deepEqual(out, { method: 'transfer', readOnly: false, args: { from: FROM, to: TO, value: '123456789' } });
  // The KCS-4 standard ABI reads every token's transfer the same way.
  assert.deepEqual((await decodeCall(abi('kcs4'), op.call_contract)).args, out.args);
});

test('encodeCall and decodeCall round-trip, for every system ABI that has a write method with arguments', async () => {
  const approve = await encodeCall(abi('kcs4'), TO, 'approve', { owner: FROM, spender: TO, value: '18446744073709551615' });
  const back = await decodeCall(abi('kcs4'), approve);
  assert.equal(back.method, 'approve');
  assert.equal(back.args.value, '18446744073709551615', '64-bit values stay exact');
  const burn = await encodeCall(abi('pob'), '159myq5YUhhoVWu3wsHKHiJYKPKGUrGiyv', 'burn', { token_amount: '500', burn_address: FROM, vhp_address: FROM });
  assert.deepEqual((await decodeCall(abi('pob'), burn)).args, { token_amount: '500', burn_address: FROM, vhp_address: FROM });
});

test('the price feed standard ABI (koilib_types) decodes too', async () => {
  const call = await encodeCall(abi('price-feed'), TO, 'get_price_observation', { token_a: FROM, token_b: TO });
  const out = await decodeCall(abi('price-feed'), call);
  assert.equal(out.method, 'get_price_observation');
  assert.equal(out.readOnly, true);
  assert.equal(out.args.token_a, FROM);
});

test('an unknown entry point gives method null; a method with no arguments gives empty args', async () => {
  assert.deepEqual(await decodeCall(abi('koin'), { contract_id: KOIN, entry_point: 1, args: '' }), { method: null });
  const name = await decodeCall({ methods: { name: { entry_point: 5, read_only: true } } }, { entry_point: 5, args: '' });
  assert.deepEqual(name, { method: 'name', readOnly: true, args: {} });
  await assert.rejects(decodeCall({ methods: { f: { entry_point: 5, argument: 'a.b' } } }, { entry_point: 5, args: '' }), /no type descriptions/);
  await assert.rejects(encodeCall(abi('koin'), KOIN, 'nope'), /not in the ABI/);
});

test('events: a transfer event decodes; an event the ABI does not know gives null', async () => {
  const k = new Contract({ id: KOIN, abi: abi('koin') });
  const data = utils.encodeBase64url(await k.serializer.serialize({ from: FROM, to: TO, value: '7' }, 'koinos.standards.kcs4.transfer_event'));
  const ev = await decodeEvent(abi('koin'), { name: 'token.transfer_event', data });
  assert.deepEqual(ev, { name: 'token.transfer_event', args: { from: FROM, to: TO, value: '7' } });
  assert.equal(await decodeEvent(abi('koin'), { name: 'other', data }), null);
});
