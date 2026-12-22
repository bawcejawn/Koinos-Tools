// A creator that is a smart wallet calling back into the claims contract from its own authorize() must never get
// back more than it put in, nor touch another airdrop's tokens (audit 2026-12-21; fixed in build 6). Local test chain only, every key made at
// run time. Runs inside npm run test:airdrop-claims (airdrop-claims.e2e.js imports it), on its own chain at port 8800.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { CLAIMS_ABI } from '../src/abi.js';
import { deployClaims } from '../src/deploy.js';
import { readInfo } from '../src/claims.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import { buildTestContract } from '../../escrow/e2e/build-test-contracts.js';
import { REENTER_WALLET_ABI } from '../../escrow/e2e/contracts/reenter-wallet/abi.js';

const E8 = 10n ** 8n;

test('airdrop claims: a creator wallet that calls back in is never paid twice', { timeout: 10 * 60_000 }, async (t) => {
  const bytecode = readFileSync(new URL('../contract/build/airdrop-claims.wasm', import.meta.url));
  const runDir = mkdtempSync(join(tmpdir(), 'claims-reentry-'));
  const chain = new LocalChain({ runDir, project: 'koinos-tools-claims-reentry-test', rpcPort: 8800, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const TKN = info.testToken.address;
  const tkn = new Contract({ id: TKN, abi: utils.tokenAbi, provider });
  const bal = async (owner) => BigInt((await tkn.functions.balanceOf({ owner })).result?.value ?? '0');
  const send = async (who, ops) => {
    who.provider = provider;
    const tx = new Transaction({ signer: who, provider, options: { rcLimit: '900000000' } });
    for (const o of ops) await tx.pushOperation(o);
    try {
      const r = await tx.send();
      await tx.wait('byBlock', 60_000);
      return r?.reverted ? `reverted: ${(r.logs || []).join('; ')}` : 'ok';
    } catch (e) { return `refused: ${e.message}`; }
  };

  const claimsKey = new Signer({ privateKey: randomBytes(32), provider });
  const CLAIMS = claimsKey.getAddress();
  await chain.fund(CLAIMS, { koin: '100', token: '0' });
  await deployClaims({ provider, nodeUrl: chain.rpcUrl, signer: claimsKey, bytecode, network: 'test', waitMs: 60_000 });
  const c = new Contract({ id: CLAIMS, abi: CLAIMS_ABI, provider });
  const op = async (name, args) => (await c.functions[name](args, { onlyOperation: true })).operation;
  const attacker = await chain.newAccount({ koin: '1000', token: '0' });
  const alice = await chain.newAccount({ koin: '1000', token: '1000' });
  const create = async (creator, total) => {
    const id = (await readInfo(provider, CLAIMS)).nextId;
    return { id, op: await op('create', { creator, token: TKN, total: String(total), expires: '0', title: '', expected_id: String(id) }) };
  };

  // Another person's airdrop: 500 tokens that belong to nobody here but its recipients.
  const honest = await create(alice.getAddress(), 500n * E8);
  const approve = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: alice.getAddress(), spender: CLAIMS, value: String(500n * E8) }, { onlyOperation: true })).operation;
  assert.equal(await send(alice, [approve, honest.op]), 'ok');

  const deployWallet = async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    const W = key.getAddress();
    assert.equal(await send(key, [{ upload_contract: { contract_id: W, bytecode: utils.encodeBase64url(buildTestContract('reenter-wallet')), abi: JSON.stringify(REENTER_WALLET_ABI), authorizes_call_contract: true } }]), 'ok');
    await chain.fund(W, { koin: '1', token: '100' });
    const w = new Contract({ id: W, abi: REENTER_WALLET_ABI, provider });
    return { W, arm: async (o) => (await w.functions.arm({ target: CLAIMS, entry: o.call_contract.entry_point, args: o.call_contract.args }, { onlyOperation: true })).operation };
  };

  for (const outer of ['cancel', 'add_recipients', 'open']) {
    await t.test(`calling back in from ${outer}`, async () => {
      const { W, arm } = await deployWallet();
      const mine = await create(W, 100n * E8);
      assert.equal(await send(attacker, [mine.op]), 'ok');
      assert.equal(await bal(W), 0n);
      const before = await bal(CLAIMS);
      const cancel = await op('cancel', { id: String(mine.id) });
      const list = await op('add_recipients', { id: String(mine.id), recipients: [{ address: W, amount: String(100n * E8) }] });
      const steps = {
        cancel: [await arm(cancel), cancel],
        add_recipients: [await arm(cancel), list, cancel],
        open: [list, await arm(cancel), await op('open', { id: String(mine.id) }), await op('claim', { id: String(mine.id), address: W, min_amount: '0' })],
      }[outer];
      const result = await send(attacker, steps);
      const got = await bal(W);
      const left = await bal(CLAIMS);
      t.diagnostic(`${outer}: ${result.slice(0, 160)}; wallet put in 100, has ${got / E8}; contract ${before / E8} -> ${left / E8}`);
      // build 6: the call back in is refused as busy, which undoes the whole transaction
      assert.match(result, /busy: try again/);
      assert.equal(got, 0n, 'nothing was refunded');
      assert.equal(left, before, 'the contract holds exactly what it held');
      assert.ok(got <= 100n * E8, `the wallet put in 100 tokens and got ${got / E8} back`);
      assert.ok(left >= 500n * E8, `Alice's airdrop needs 500 tokens, the contract holds ${left / E8}`);
    });
  }
});
