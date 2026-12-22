// Attack on checkLaunchProof: the contract and the page read the same set-up bytes differently. The contract's reader
// ignores a field's wire type, so a "name" sent as a number hides a lock_code only the page sees. Local chain only.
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

test('a token launched unlocked with oddly packed set-up bytes never counts as proven', { timeout: 10 * 60_000 }, async (t) => {
  const bytecode = readFileSync(new URL('../contract/build/launch-token.wasm', import.meta.url));
  const runDir = mkdtempSync(join(tmpdir(), 'launch-encoding-'));
  const chain = new LocalChain({ runDir, project: 'koinos-tools-launch-encoding-test', rpcPort: 8880, log: (m) => t.diagnostic(m) });
  t.after(async () => { await chain.stop().catch(() => {}); rmSync(runDir, { recursive: true, force: true }); });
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
  const key = await chain.newAccount({ koin: '1500', token: '0' });
  const owner = await chain.newAccount({ koin: '100', token: '0' });
  const H = (await chain.newAccount({ koin: '1', token: '0' })).getAddress();
  const T = key.getAddress();
  const { args, problems } = readLaunchForm({ name: 'Odd', symbol: 'ODD', decimals: '8', supply: '1000', owner: owner.getAddress(), buyTax: '0', sellTax: '0', lockCode: false, token: T });
  assert.deepEqual(problems, []);
  const ops = await buildLaunchOperations({ token: T, bytecode, args });
  // Contract: name = 2 bytes (replaced by the real name after). Page: name = the number 2, then lock_code = 1.
  const odd = utils.encodeBase64url(Buffer.concat([Buffer.from([0x08, 0x02, 0x48, 0x01]), Buffer.from(utils.decodeBase64url(ops[1].call_contract.args))]));
  await send(key, [ops[0], { call_contract: { ...ops[1].call_contract, args: odd } }]);
  t.diagnostic(`contract says locked at launch: ${(await readLaunchToken(chain.rpcUrl, T)).settings.code_locked}`);
  const plant = (await new Contract({ id: T, abi: RAW_PLANTER_ABI }).functions.plant({
    space: 2, key: utils.encodeBase64url(utils.decodeBase58(H)), value: utils.encodeBase64url(Uint8Array.from([8, ...varint(1_000_000n * E8)])),
  }, { onlyOperation: true })).operation;
  await send(key, [{ upload_contract: { contract_id: T, bytecode: utils.encodeBase64url(buildTestContract('raw-planter')), abi: '{}', authorizes_upload_contract: true } }, plant]);
  await send(key, [ops[0]]);
  const c = new Contract({ id: T, abi: LAUNCH_TOKEN_ABI, provider });
  await send(owner, [(await c.functions.lock_code({}, { onlyOperation: true })).operation]);
  t.diagnostic(`hidden balance: ${(await c.functions.balance_of({ owner: H })).result?.value}`);
  const read = await readLaunchToken(chain.rpcUrl, T);
  const d = describeLaunchToken(read);
  t.diagnostic(`proven: ${read.proven}; level: ${d.level}; ${d.lines.filter((l) => /supply|lock/i.test(l)).join(' | ')}`);
  assert.equal(read.proven, false, 'a hidden balance exists, yet the page calls the supply certain');
});
