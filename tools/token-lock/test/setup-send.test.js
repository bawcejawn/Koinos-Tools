// The shared set-up of a sealed contract: what may be signed, and who pays (tools/token-lock/src/setup-send.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Signer, Transaction } from 'koilib';
import { kondorLike } from '../../kit/testing/kondor-like.js';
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

// ---------- sendSetup end to end, with a pretend node and keys made here ----------

const TEST_CHAIN = `EiB${'A'.repeat(43)}`;
const newKey = key;

function fixture() {
  const [account, main, other] = [newKey(), newKey(), newKey()];
  const sent = [];
  const nonces = [];
  const provider = {
    getChainId: async () => TEST_CHAIN,
    getNextNonce: async (a) => { nonces.push(a); return 'KAE='; },
    getAccountRc: async (a) => (a === main.getAddress() ? '10000000000' : '0'),
    call: async () => ({ block_items: [{ receipt: { transaction_receipts: sent.map((t) => ({ id: t.id })) } }] }),
    sendTransaction: async (tx, broadcast) => {
      if (broadcast) sent.push(JSON.parse(JSON.stringify(tx)));
      return { transaction: { ...tx, wait: async () => ({ blockNumber: 5 }) }, receipt: { rc_used: '5000000000', id: tx.id } };
    },
    wait: async () => ({ blockId: 'x', blockNumber: 5 }),
    getHeadInfo: async () => ({ head_topology: { id: 'x', height: '5' } }),
  };
  const contract = account.getAddress();
  const operations = [
    { upload_contract: { contract_id: contract, bytecode: 'AQID', abi: '{}', authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } },
    { call_contract: { contract_id: contract, entry_point: 7, args: '-_8=' } },
  ];
  const run = (signer, payerSigner) => sendSetup({ provider, signer, payerSigner, chainId: TEST_CHAIN, network: 'test', operations });
  return { account, main, other, sent, nonces, contract, operations, run };
}

// A wallet that changes the transaction before it signs: every time, or (realOnly) only on the real one, after a
// well-behaved free test run.
function cheat(key, change, realOnly) {
  let turn = 0;
  return {
    getAddress: () => key.getAddress(),
    signTransaction: async (tx) => {
      turn += 1;
      const copy = JSON.parse(JSON.stringify(tx));
      if (realOnly && turn === 1) return key.signTransaction(copy);
      change(copy);
      const { chain_id, rc_limit, nonce, payer, payee } = copy.header;
      const again = await Transaction.prepareTransaction({ header: { chain_id, rc_limit, nonce, payer, ...(payee ? { payee } : {}) }, operations: copy.operations });
      return key.signTransaction({ ...again, signatures: copy.signatures ?? [] });
    },
  };
}

test('sendSetup: the main wallet pays, the new account is the payee, and exactly what was built is sent', async () => {
  for (const wrap of [(k) => k, kondorLike]) {
    const f = fixture();
    await f.run(wrap(f.account), wrap(f.main));
    assert.equal(f.sent.length, 1);
    const [tx] = f.sent;
    assert.equal(tx.header.payer, f.main.getAddress());
    assert.equal(tx.header.payee, f.contract);
    assert.deepEqual(tx.operations, f.operations);
    assert.equal(tx.signatures.length, 2);
    assert.equal(f.nonces[0], f.contract, 'the new account\'s own turn number');
    // 20% room over the test run, not double (independent review)
    assert.equal(tx.header.rc_limit, String(5_000_000_000n * 12n / 10n + 2_000_000n));
  }
});

test('sendSetup: a wallet that changes anything is refused and nothing is sent, also when only the real signature cheats', async () => {
  const cases = {
    'another call': (tx) => { tx.operations[1].call_contract.args = 'AA=='; },
    'another payer': (tx) => { tx.header.payer = newKey().getAddress(); },
    'no payee': (tx) => { delete tx.header.payee; },
    'another nonce': (tx) => { tx.header.nonce = 'KAI='; },
    'another chain': (tx) => { tx.header.chain_id = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA=='; },
    'more Mana than the wallet has': (tx) => { tx.header.rc_limit = '99990000000000'; },
  };
  for (const [name, change] of Object.entries(cases)) {
    for (const realOnly of [false, true]) {
      for (const who of ['account', 'main']) {
        const f = fixture();
        const signer = who === 'account' ? cheat(f.account, change, realOnly) : f.account;
        const payer = who === 'main' ? cheat(f.main, change, realOnly) : f.main;
        await assert.rejects(f.run(signer, payer), Error, `${name}, ${who}, realOnly ${realOnly}`);
        assert.equal(f.sent.length, 0, `${name}, ${who}, realOnly ${realOnly}`);
      }
    }
  }
});

test('sendSetup: a Mana limit the wallet picks passes only between what the test run used and what the wallet has', async () => {
  const limit = (rc) => (tx) => { tx.header.rc_limit = rc; };
  const ok = fixture();
  await ok.run(cheat(ok.account, limit('7000000000'), true), ok.main);
  assert.equal(ok.sent[0].header.rc_limit, '7000000000');
  const low = fixture();
  await assert.rejects(low.run(cheat(low.account, limit('1000000000'), true), low.main), /below what this needs/);
  assert.equal(low.sent.length, 0);
});

test('sendSetup: the paying wallet can not throw away the new account\'s signature', async () => {
  const f = fixture();
  await assert.rejects(f.run(f.account, { getAddress: () => f.main.getAddress(), signTransaction: async (tx) => f.main.signTransaction({ ...tx, signatures: [] }) }));
  assert.equal(f.sent.length, 0);
});

test('every set-up a main wallet can pay asks for the same 20% Mana room', () => {
  for (const [file, setup] of [['../src/setup-send.js', 'sendSetup'], ['../src/lock.js', 'setupTokenLock'], ['../../token-launch/src/splitter.js', 'setupSplitter']]) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    const at = src.indexOf(`export async function ${setup}(`);
    assert.ok(at > 0, setup);
    const body = src.slice(at, src.indexOf('\n}\n', at));
    assert.match(body, /signAndSend\(transaction, verify, onStep, waitMs, SETUP_ROOM\)/, setup);
  }
});
