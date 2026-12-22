// The shared set-up of a sealed contract: what may be signed, and who pays (tools/token-lock/src/setup-send.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Signer } from 'koilib';
import { sendSetup, verifySetup } from '../src/setup-send.js';
import { readSetupMana } from '../src/setup-mana.js';

const key = () => new Signer({ privateKey: crypto.getRandomValues(new Uint8Array(32)) });
const [NEW, MAIN, OTHER] = [key(), key(), key()].map((s) => s.getAddress());
const upload = (extra = {}) => ({ upload_contract: { contract_id: NEW, bytecode: 'AGFzbQ==', abi: '{}', authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true, ...extra } });
const call = (contract = NEW) => ({ call_contract: { contract_id: contract, entry_point: 1, args: 'AA==' } });
const header = { chain_id: 'test-chain', rc_limit: '100', nonce: 'x', operation_merkle_root: 'y', payer: MAIN, payee: NEW };
const check = (operations, h = header, built = operations, payer = MAIN) => verifySetup({ header: h, operations }, { contract: NEW, payer, operations: built });

test('a set-up is the sealed upload, then only calls to the new contract, paid by the picked wallet', () => {
  check([upload(), call()]);
  check([upload()]); // a contract with no set-up call (the shared DAO)
  check([upload(), call()], { ...header, payer: NEW, payee: undefined }, undefined, NEW); // the new account pays itself
  assert.throws(() => check([]), /different number of operations/);
  assert.throws(() => check([upload(), call()], header, [upload()]), /different number of operations/);
  assert.throws(() => check([call(), upload()]), /first operation is not the upload/);
  assert.throws(() => check([{ ...upload(), ...call() }]), /first operation is not the upload/);
  assert.throws(() => check([upload({ contract_id: OTHER })]), /uploads to another address/);
  for (const flag of ['authorizes_call_contract', 'authorizes_transaction_application', 'authorizes_upload_contract']) {
    assert.throws(() => check([upload({ [flag]: false })]), /safety switch is off/, flag);
  }
  assert.throws(() => check([upload(), call(OTHER)]), /more than set up the new contract/);
  assert.throws(() => check([upload(), upload()]), /more than set up the new contract/);
  assert.throws(() => check([upload(), call()], header, [upload(), { call_contract: { ...call().call_contract, args: 'AQ==' } }]), /operations were changed/);
});

test('another payer needs the new account as payee; another payer or payee is refused', () => {
  const ops = [upload(), call()];
  assert.throws(() => check(ops, { ...header, payee: undefined }), /new account is not its payee/);
  assert.throws(() => check(ops, { ...header, payee: OTHER }), /another account is its payee/);
  assert.throws(() => check(ops, { ...header, payer: OTHER }), /another account pays/);
});

test('a paying wallet that is no address is refused before anything is read or signed', async () => {
  const signer = { getAddress: () => NEW, signTransaction: () => assert.fail('must not sign') };
  await assert.rejects(sendSetup({ provider: {}, signer, payerSigner: { getAddress: () => '' }, chainId: 'x', network: 'test', operations: [upload()] }), /Pick the wallet that pays the Mana/);
});

test('the Mana a set-up needs: the code and ABI at the live prices, next to what the wallet has free', async () => {
  const provider = (rc, reserved = '0') => ({
    getAccountRc: async (a) => { assert.equal(a, MAIN); return rc; },
    call: async (method) => (method === 'chain.get_resource_limits'
      ? { resource_limit_data: { disk_storage_cost: '60948', network_bandwidth_cost: '9223', compute_bandwidth_cost: '47' } } : { rc: reserved }),
  });
  const args = { payer: MAIN, bytecode: new Uint8Array(71_448), abi: { methods: {} } };
  const r = await readSetupMana({ provider: provider('10000000000'), ...args });
  assert.ok(r.need > 50n * 10n ** 8n && r.need < 55n * 10n ** 8n, `${r.need}`);
  assert.equal(r.enough, true);
  assert.equal((await readSetupMana({ provider: provider(String(r.need)), ...args })).enough, true);
  assert.equal((await readSetupMana({ provider: provider(String(r.need - 1n)), ...args })).enough, false);
  assert.equal((await readSetupMana({ provider: provider('10000000000', '9000000000'), ...args })).enough, false, 'Mana held for a waiting transaction is not free');
});
