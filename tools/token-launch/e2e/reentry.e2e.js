// Attack: a token owned by a smart wallet whose authorize() calls back into the token while an owner method still
// holds an old copy of the settings. Local test chain only, every key made at run time.
// Run: npm run test:token-launch (this file and planted.e2e.js run after the main end-to-end test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { LAUNCH_TOKEN_ABI } from '../src/abi.js';
import { launchToken } from '../src/launch.js';
import { readLaunchToken } from '../src/settings.js';
import { buildTestContract } from '../../escrow/e2e/build-test-contracts.js';
import { REENTER_WALLET_ABI } from '../../escrow/e2e/contracts/reenter-wallet/abi.js';

const E8 = 10n ** 8n;
const DAY = 86_400_000;

test('launch token: an owner wallet that calls back in cannot break the promises to holders', { timeout: 10 * 60_000 }, async (t) => {
  const bytecode = readFileSync(new URL('../contract/build/launch-token.wasm', import.meta.url));
  const runDir = mkdtempSync(join(tmpdir(), 'launch-reentry-'));
  const chain = new LocalChain({ runDir, project: 'koinos-tools-launch-reentry-test', rpcPort: 8820, timeOffsetMs: -45 * DAY, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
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

  // The owner is a smart wallet; anyone can send its transactions.
  const walletKey = await chain.newAccount({ koin: '500', token: '0' });
  const W = walletKey.getAddress();
  assert.equal(await send(walletKey, [{ upload_contract: { contract_id: W, bytecode: utils.encodeBase64url(buildTestContract('reenter-wallet')), abi: JSON.stringify(REENTER_WALLET_ABI), authorizes_call_contract: true } }]), 'ok');
  const w = new Contract({ id: W, abi: REENTER_WALLET_ABI, provider });
  const team = new Signer({ privateKey: randomBytes(32) }).getAddress();
  const sender = await chain.newAccount({ koin: '1000', token: '0' });

  const launch = async (extra) => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    const form = { name: 'Reentry Test', symbol: 'RTEST', decimals: '8', supply: '1000', owner: W, buyTax: '0', sellTax: '0', ...extra };
    const nowMs = Number((await provider.getHeadInfo()).head_block_time);
    await launchToken({ provider, nodeUrl: chain.rpcUrl, signer: key, bytecode, form, network: 'test', nowMs });
    const T = key.getAddress();
    const c = new Contract({ id: T, abi: LAUNCH_TOKEN_ABI, provider });
    const op = async (name, args) => (await c.functions[name](args, { onlyOperation: true })).operation;
    const arm = async (o) => (await w.functions.arm({ target: T, entry: o.call_contract.entry_point, args: o.call_contract.args }, { onlyOperation: true })).operation;
    const supply = async () => BigInt((await c.functions.total_supply({})).result?.value ?? '0');
    const bal = async (owner) => BigInt((await c.functions.balance_of({ owner })).result?.value ?? '0');
    const read = async () => (await readLaunchToken(chain.rpcUrl, T, { fetchFn: fetch })).settings;
    return { T, op, arm, supply, bal, read };
  };

  await t.test('minting inside minting stays under the hard cap', async () => {
    const k = await launch({ mintable: true, mintCap: '1500', mintDays: '20', lockCode: true });
    const mint = await k.op('mint', { to: W, value: String(500n * E8) });
    const r = await send(sender, [await k.arm(mint), mint]);
    const s = await k.supply();
    t.diagnostic(`mint in mint: ${r.slice(0, 200)}; cap 1500, supply ${s / E8}`);
    assert.ok(s <= 1500n * E8, `the cap is 1500 tokens and ${s / E8} exist`);
  });

  await t.test('minting inside another owner method stays under the hard cap', async () => {
    const k = await launch({ mintable: true, mintCap: '1500', mintDays: '20', lockCode: true });
    const mint = await k.op('mint', { to: W, value: String(500n * E8) });
    const meta = await k.op('set_metadata', { logo_url: '', website: '', description: 'x' });
    const r1 = await send(sender, [await k.arm(mint), meta]);
    const r2 = await send(sender, [mint]);
    const s = await k.supply();
    t.diagnostic(`mint in set_metadata: ${r1.slice(0, 200)}; mint again: ${r2.slice(0, 200)}; cap 1500, supply ${s / E8}`);
    assert.ok(s <= 1500n * E8, `the cap is 1500 tokens and ${s / E8} exist`);
  });

  await t.test('the team share unlocks no faster than promised', async () => {
    const k = await launch({ team: true, teamAmount: '1000', teamWallet: team, teamDays: '30', teamCliffDays: '0', lockCode: true });
    await chain.skipTime(10 * DAY);
    const claim = await k.op('claim_team', {});
    const meta = await k.op('set_metadata', { logo_url: '', website: '', description: 'x' });
    const r1 = await send(sender, [await k.arm(claim), meta]);
    const after1 = await k.bal(team);
    const r2 = await send(sender, [claim]);
    const got = await k.bal(team);
    t.diagnostic(`claim_team in set_metadata: ${r1.slice(0, 200)}; claim again: ${r2.slice(0, 200)}; after a third of the time the team has ${after1 / E8}, then ${got / E8} of 1000`);
    assert.ok(after1 > 0n, 'the first claim paid out');
    assert.ok(got <= 350n * E8, `about 333 tokens are unlocked and the team has ${got / E8}`);
  });

  // The change that disappears must be a promise: the page and other people read it as done for good.
  await t.test('a code lock made inside another owner method is kept', async () => {
    const k = await launch({ lockCode: false });
    const lock = await k.op('lock_code', {});
    const meta = await k.op('set_metadata', { logo_url: '', website: '', description: 'x' });
    const r = await send(sender, [await k.arm(lock), meta]);
    t.diagnostic(`lock_code in set_metadata: ${r.slice(0, 200)}; locked: ${(await k.read()).code_locked}`);
    assert.equal((await k.read()).code_locked, true);
  });

  await t.test('handing the token over inside another owner method stops that method', async () => {
    const k = await launch({ lockCode: true });
    const next = sender.getAddress();
    const hand = await k.op('transfer_ownership', { address: next });
    const meta = await k.op('set_metadata', { logo_url: '', website: '', description: 'x' });
    const r = await send(sender, [await k.arm(hand), meta]);
    const s = await k.read();
    t.diagnostic(`transfer_ownership in set_metadata: ${r.slice(0, 200)}`);
    assert.match(r, /the owner changed while this ran/);
    assert.equal(s.owner, W, 'the whole transaction was undone');
    assert.equal(s.description, '');
  });
});
