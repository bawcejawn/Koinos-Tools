// The claims contract's one-time set-up: what it costs, and every refusal before anything is signed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Signer } from 'koilib';
import { UPLOAD_SPARE_PERCENT, deployClaims, uploadCost } from '../src/deploy.js';
import { ENTRY } from '../src/abi.js';

// Mainnet prices on 2026-12-07 (BUN's set-up day) and 2026-12-08.
const DEC7 = { disk_storage_cost: '61328', network_bandwidth_cost: '9287', compute_bandwidth_cost: '48' };
const DEC8 = { disk_storage_cost: '61374', network_bandwidth_cost: '9287', compute_bandwidth_cost: '48' };
const koin = (sat) => Number(sat) / 1e8;

test('the upload cost rule matches what BUN really used on mainnet', () => {
  // BUN: 64,350 bytes of code and 7,055 of ABI used 47.28 KOIN of Mana.
  const asked = koin(uploadCost({ codeBytes: 64350, abiBytes: 7055 }, DEC7));
  assert.ok(asked >= 47.28, `asks ${asked}, below what BUN used`);
  assert.ok(asked <= 47.28 * (1 + Number(UPLOAD_SPARE_PERCENT) / 100) + 0.2, `asks ${asked}, too much to spare`);
});

test('the claims and gift uploads, at Dec 8 prices: 56.8 and 57.4 KOIN (with the 2% spare)', () => {
  assert.equal(koin(uploadCost({ codeBytes: 75820, abiBytes: 8614 }, DEC8)), 56.8);
  assert.equal(koin(uploadCost({ codeBytes: 77126, abiBytes: 5393 }, DEC8)), 57.4);
});

test('the amount is rounded up to 0.1 KOIN, and missing prices or sizes are refused', () => {
  assert.equal(uploadCost({ codeBytes: 1 }, { disk_storage_cost: '1', network_bandwidth_cost: '1', compute_bandwidth_cost: '0' }) % 10_000_000n, 0n);
  assert.throws(() => uploadCost({ codeBytes: 1000 }, {}), /did not give the chain's Mana prices/);
  assert.throws(() => uploadCost({ codeBytes: 0 }, DEC8), /codeBytes/);
  assert.throws(() => uploadCost({ codeBytes: 1.5 }, DEC8), /codeBytes/);
});

const wasm = () => readFileSync(new URL('../contract/build/airdrop-claims.wasm', import.meta.url));
const provider = (chainId) => ({ getChainId: async () => chainId });
const signer = new Signer({ privateKey: randomBytes(32) }); // made at run time, never a real key
const never = () => { throw new Error('must not be reached'); };

test('set-up refusals: wrong network, wrong code, an address that has a contract, a used account', async (t) => {
  let bytecode;
  try { bytecode = wasm(); } catch { t.skip('build the contract first: npm run build:claims-contract'); return; }
  const base = { nodeUrl: 'http://node', signer, bytecode, network: 'mainnet', deps: { readContractState: async () => ({ exists: false }), checkSetupAccount: async () => {}, signAndSend: never, checkClaimsContract: never } };
  await assert.rejects(deployClaims({ ...base, provider: provider('test-chain') }), /not Koinos mainnet/);
  const MAIN = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
  await assert.rejects(deployClaims({ ...base, provider: provider(MAIN), bytecode: Uint8Array.from([1, 2, 3]) }), /not the build Koinos Tools publishes/);
  await assert.rejects(deployClaims({ ...base, provider: provider(MAIN), deps: { ...base.deps, readContractState: async () => ({ exists: true }) } }), /already has a contract/);
  await assert.rejects(deployClaims({ ...base, provider: provider(MAIN), deps: { ...base.deps, checkSetupAccount: async () => { throw new Error('This account has already sent transactions'); } } }), /already sent transactions/);
  // All checks pass: it signs once, as the new account paying for itself, with the sealed upload only.
  let sent;
  const r = await deployClaims({ ...base, provider: provider(MAIN), deps: { ...base.deps, signAndSend: async (a) => { sent = a; return { transactionId: '0x1', blockNumber: 5, rcUsed: 1n }; }, checkClaimsContract: async () => ({}) } });
  assert.equal(r.contract, signer.getAddress());
  assert.equal(sent.payer, signer.getAddress());
  assert.equal(sent.operations.length, 2, 'the upload, then initialize in the same transaction (AB-125)');
  assert.deepEqual(sent.operations[1], { call_contract: { contract_id: sent.operations[0].upload_contract.contract_id, entry_point: ENTRY.initialize, args: '' } });
  const up = sent.operations[0].upload_contract;
  assert.equal(up.contract_id, signer.getAddress());
  assert.deepEqual([up.authorizes_call_contract, up.authorizes_transaction_application, up.authorizes_upload_contract], [true, true, true]);
  // Sent, but it does not read back as the locked claims contract: said plainly, with the transaction id.
  await assert.rejects(deployClaims({ ...base, provider: provider(MAIN), deps: { ...base.deps, signAndSend: async () => ({ transactionId: '0xabc' }), checkClaimsContract: async () => { throw new Error('not locked'); } } }), /Sent \(transaction 0xabc\).*not locked/);
});

test('the gift contract\'s live upload cost reads the chain\'s prices and nothing else', async () => {
  const { giftsUploadKoin } = await import('../../gift-links/src/gifts.js');
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push(JSON.parse(init.body).method);
    return { ok: true, json: async () => ({ result: { resource_limit_data: DEC8 } }) };
  };
  const need = await giftsUploadKoin('http://node.test', new Uint8Array(77126), { fetchFn });
  assert.deepEqual(calls, ['chain.get_resource_limits']);
  assert.ok(koin(need) >= 57 && koin(need) <= 58, `asks ${koin(need)}`);
});

test('docs: first-come drafts can be cancelled; spare upload KOIN is safe only from build 3 on (AB-012)', async () => {
  const { readFile } = await import('node:fs/promises');
  const root = new URL('../../../', import.meta.url);
  const readme = await readFile(new URL('tools/airdrop-claims/README.md', root), 'utf8');
  assert.doesNotMatch(readme, /first-come airdrop can't be cancelled/, 'drafts of any kind can be cancelled');
  assert.match(readme, /builds 1 and 2 let anyone take it/);
});
