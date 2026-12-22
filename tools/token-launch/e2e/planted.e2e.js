// Attack: hidden tokens. Before the launch, the token's address runs other code that writes a balance into the
// storage the template uses; then the published template is uploaded over it and set up the normal way.
// Second try: launch unlocked on a clean address, swap in the other code, put the template back, then lock it.
// Local test chain only, every key made at run time. Run: npm run test:token-launch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { LAUNCH_TOKEN_ABI } from '../src/abi.js';
import { buildLaunchOperations, readLaunchForm } from '../src/launch.js';
import { describeLaunchToken, readLaunchToken } from '../src/settings.js';
import { buildTestContract } from '../../escrow/e2e/build-test-contracts.js';
import { RAW_PLANTER_ABI } from '../../escrow/e2e/contracts/raw-planter/abi.js';

const E8 = 10n ** 8n;
const varint = (v) => { const o = []; while (v > 127n) { o.push(Number(v & 127n) | 128); v >>= 7n; } o.push(Number(v)); return o; };

test('launch token: an address that held hidden balances is refused or flagged', { timeout: 10 * 60_000 }, async (t) => {
  const bytecode = readFileSync(new URL('../contract/build/launch-token.wasm', import.meta.url));
  const runDir = mkdtempSync(join(tmpdir(), 'launch-planted-'));
  const chain = new LocalChain({ runDir, project: 'koinos-tools-launch-planted-test', rpcPort: 8860, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const send = async (who, ops) => {
    who.provider = provider;
    const tx = new Transaction({ signer: who, provider, options: { rcLimit: '9000000000' } });
    for (const o of ops) await tx.pushOperation(o);
    const r = await tx.send();
    if (r?.reverted) throw new Error(`reverted: ${(r.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
  };
  const key = await chain.newAccount({ koin: '900', token: '0' });
  const T = key.getAddress();
  const owner = (await chain.newAccount({ koin: '10', token: '0' })).getAddress();
  const hidden = await chain.newAccount({ koin: '100', token: '0' });
  const H = hidden.getAddress();
  const plantOp = (await new Contract({ id: T, abi: RAW_PLANTER_ABI }).functions.plant({
    space: 2, key: utils.encodeBase64url(utils.decodeBase58(H)), value: utils.encodeBase64url(Uint8Array.from([8, ...varint(1_000_000n * E8)])),
  }, { onlyOperation: true })).operation;
  await send(key, [{ upload_contract: { contract_id: T, bytecode: utils.encodeBase64url(buildTestContract('raw-planter')), abi: '{}', authorizes_upload_contract: true } }, plantOp]);

  const { args, problems } = readLaunchForm({ name: 'Planted', symbol: 'PLANT', decimals: '8', supply: '1000', owner, buyTax: '0', sellTax: '0', lockCode: true, token: T });
  assert.deepEqual(problems, []);
  let refusedAtSetup = '';
  await send(key, await buildLaunchOperations({ token: T, bytecode, args })).catch((e) => { refusedAtSetup = e.message; });
  t.diagnostic(`refused at set-up: ${refusedAtSetup}`);
  assert.match(refusedAtSetup, /already holds data from other code/);
  assert.equal((await readLaunchToken(chain.rpcUrl, T)).isLaunchToken, false, 'nothing of the refused launch stays');

  await t.test('a token launched unlocked, tampered with and locked later never counts as proven', async () => {
    const key2 = await chain.newAccount({ koin: '1500', token: '0' });
    const T2 = key2.getAddress();
    const form = { name: 'Swapped', symbol: 'SWAP', decimals: '8', supply: '1000', owner: key2.getAddress(), buyTax: '0', sellTax: '0', lockCode: false, token: T2 };
    const ownerKey = await chain.newAccount({ koin: '100', token: '0' });
    const ready = readLaunchForm({ ...form, owner: ownerKey.getAddress() });
    assert.deepEqual(ready.problems, []);
    const ops = await buildLaunchOperations({ token: T2, bytecode, args: ready.args });
    await send(key2, ops);
    const plant2 = { call_contract: { ...plantOp.call_contract, contract_id: T2 } };
    await send(key2, [{ upload_contract: { contract_id: T2, bytecode: utils.encodeBase64url(buildTestContract('raw-planter')), abi: '{}', authorizes_upload_contract: true } }, plant2]);
    await send(key2, [ops[0]]);
    const c = new Contract({ id: T2, abi: LAUNCH_TOKEN_ABI, provider });
    await send(ownerKey, [(await c.functions.lock_code({}, { onlyOperation: true })).operation]);
    const hiddenHas = BigInt((await c.functions.balance_of({ owner: H })).result?.value ?? '0');
    assert.equal(hiddenHas, 1_000_000n * E8, 'the attack works on the chain: only the proof can tell');
    const read = await readLaunchToken(chain.rpcUrl, T2);
    assert.equal(read.knownTemplate, 'koinos-tools-launch-token/3');
    assert.equal(read.settings.code_locked, true);
    assert.equal(read.proven, false);
    const d = describeLaunchToken(read);
    assert.equal(d.level, 'warning');
    assert.match(d.lines.join(' '), /not locked at launch/);
    assert.doesNotMatch(d.lines.join(' '), /Fixed supply|locked forever/);
  });
});

test('launch token: an address that held a hidden allowance can not let anyone move a holder\'s tokens', { timeout: 10 * 60_000 }, async (t) => {
  const bytecode = readFileSync(new URL('../contract/build/launch-token.wasm', import.meta.url));
  const runDir = mkdtempSync(join(tmpdir(), 'launch-planted-'));
  const chain = new LocalChain({ runDir, project: 'koinos-tools-launch-planted-test', rpcPort: 8860, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const send = async (who, ops) => {
    who.provider = provider;
    const tx = new Transaction({ signer: who, provider, options: { rcLimit: '9000000000' } });
    for (const o of ops) await tx.pushOperation(o);
    const r = await tx.send();
    if (r?.reverted) throw new Error(`reverted: ${(r.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
  };
  const key = await chain.newAccount({ koin: '900', token: '0' });
  const T = key.getAddress();
  const owner = await chain.newAccount({ koin: '100', token: '0' });
  const holder = (await chain.newAccount({ koin: '10', token: '0' })).getAddress();
  const thief = await chain.newAccount({ koin: '500', token: '0' });
  const R = thief.getAddress(); // the thief's own contract is the spender
  await send(thief, [{ upload_contract: { contract_id: R, bytecode: utils.encodeBase64url(buildTestContract('relay')), abi: '{}' } }]);
  const plantOp = (await new Contract({ id: T, abi: RAW_PLANTER_ABI }).functions.plant({
    space: 3, key: utils.encodeBase64url(Buffer.concat([utils.decodeBase58(holder), utils.decodeBase58(R)])), value: utils.encodeBase64url(Uint8Array.from([8, ...varint(2n ** 64n - 1n)])),
  }, { onlyOperation: true })).operation;
  await send(key, [{ upload_contract: { contract_id: T, bytecode: utils.encodeBase64url(buildTestContract('raw-planter')), abi: '{}', authorizes_upload_contract: true } }, plantOp]);
  const { args } = readLaunchForm({ name: 'Planted', symbol: 'PLANT', decimals: '8', supply: '1000', owner: owner.getAddress(), buyTax: '0', sellTax: '0', lockCode: true, token: T });
  const refused = await send(key, await buildLaunchOperations({ token: T, bytecode, args })).then(() => '', (e) => e.message);
  t.diagnostic(`refused at set-up: ${refused}`);
  assert.match(refused, /already holds data from other code/);
  // The pool and tax-free lists too: a planted pool would tax or limit transfers nobody agreed to.
  for (const space of [4, 5]) {
    const k = await chain.newAccount({ koin: '900', token: '0' });
    const id = k.getAddress();
    const plant = (await new Contract({ id, abi: RAW_PLANTER_ABI }).functions.plant({
      space, key: utils.encodeBase64url(utils.decodeBase58(holder)), value: utils.encodeBase64url(Uint8Array.from([8, 1])),
    }, { onlyOperation: true })).operation;
    await send(k, [{ upload_contract: { contract_id: id, bytecode: utils.encodeBase64url(buildTestContract('raw-planter')), abi: '{}', authorizes_upload_contract: true } }, plant]);
    await assert.rejects(send(k, await buildLaunchOperations({ token: id, bytecode, args })), /already holds data from other code/, `space ${space}`);
  }
});
