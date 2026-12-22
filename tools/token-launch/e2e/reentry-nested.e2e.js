// Attack: a token owned by a smart wallet whose authorize() calls back into the token while an owner method still
// holds an old copy of the settings. Local test chain only, every key made at run time.
// The two breaks, one by one, with every number checked, and a plain wallet as control.
// Run: npm run test:token-launch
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
const PORT = Number(process.env.NESTED_PORT || 8821);

test('launch token: nested claim_team and nested mint', { timeout: 10 * 60_000 }, async (t) => {
  const bytecode = readFileSync(new URL('../contract/build/launch-token.wasm', import.meta.url));
  const runDir = mkdtempSync(join(tmpdir(), 'launch-reentry-'));
  const chain = new LocalChain({ runDir, project: `koinos-tools-launch-nested-${PORT}`, rpcPort: PORT, timeOffsetMs: -45 * DAY, log: (m) => t.diagnostic(m) });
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
  const team2 = new Signer({ privateKey: randomBytes(32) }).getAddress();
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
    const lastCode = async () => Number((await w.functions.get_last_code({})).result?.value ?? 0);
    return { T, op, arm, supply, bal, read, lastCode };
  };

  const META = { logo_url: '', website: '', description: 'x' };
  const show = (n) => `${Number(n) / 1e8}`;

  // Break 1: a 300-token team share over 30 days, claimed inside set_metadata again and again on day 1.
  await t.test('claim_team inside set_metadata pays once, and the record keeps it', async () => {
    const k = await launch({ team: true, teamAmount: '300', teamWallet: team, teamDays: '30', teamCliffDays: '0', lockCode: true });
    await chain.skipTime(DAY);
    const claim = await k.op('claim_team', {});
    const meta = await k.op('set_metadata', META);
    const before = await k.read();
    for (let i = 1; i <= 5; i++) {
      const r = await send(sender, [await k.arm(claim), meta]);
      const s = await k.read();
      const got = await k.bal(team);
      const held = await k.bal(k.T);
      t.diagnostic(`round ${i}: ${r.slice(0, 120)}; nested call code ${await k.lastCode()}; team has ${show(got)}, recorded ${show(BigInt(s.team_claimed || 0))}, still held ${show(held)}`);
      if (i === 1) { assert.equal(r, 'ok'); assert.equal(await k.lastCode(), 0, 'the nested claim really ran'); assert.ok(got > 0n); }
      assert.equal(BigInt(s.team_claimed), got, 'the record says exactly what was paid');
      assert.equal(got + held, 300n * E8, 'nothing was made or lost');
      assert.ok(got <= 11n * E8, `about 10 tokens unlock on day 1 and the team has ${show(got)}`);
      if (r === 'ok') assert.equal(s.description, 'x', 'the outer change is kept too');
    }
    assert.equal(before.description, '');
  });

  // Break 2: cap 2000, 1000 made at launch, mint inside mint over and over.
  await t.test('mint inside mint counts both mints, and stops at the cap', async () => {
    const k = await launch({ mintable: true, mintCap: '2000', mintDays: '20', lockCode: true });
    const mint = await k.op('mint', { to: W, value: String(300n * E8) });
    const r1 = await send(sender, [await k.arm(mint), mint]);
    let s = await k.read();
    t.diagnostic(`first round: ${r1.slice(0, 120)}; nested call code ${await k.lastCode()}; made ${show(BigInt(s.minted))}, supply ${show(await k.supply())}`);
    assert.equal(r1, 'ok');
    assert.equal(await k.lastCode(), 0, 'the nested mint really ran');
    assert.equal(BigInt(s.minted), 1600n * E8, 'both mints are counted');
    assert.equal(await k.supply(), 1600n * E8);
    for (let i = 2; i <= 5; i++) {
      const r = await send(sender, [await k.arm(mint), mint]);
      s = await k.read();
      t.diagnostic(`round ${i}: ${r.slice(0, 160)}; made ${show(BigInt(s.minted))}, supply ${show(await k.supply())}`);
      assert.match(r, /that would pass the mint cap/);
      assert.equal(BigInt(s.minted), await k.supply(), 'the count and the supply agree');
      assert.ok((await k.supply()) <= 2000n * E8);
    }
  });

  await t.test('control: an owner that is a plain wallet mints and claims as promised', async () => {
    const owner = await chain.newAccount({ koin: '100', token: '0' });
    const k = await launch({ owner: owner.getAddress(), mintable: true, mintCap: '2000', mintDays: '20', team: true, teamAmount: '300', teamWallet: team2, teamDays: '30', teamCliffDays: '0', lockCode: true });
    const mint = await k.op('mint', { to: owner.getAddress(), value: String(300n * E8) });
    assert.equal(await send(owner, [mint, mint]), 'ok');
    assert.match(await send(owner, [mint]), /that would pass the mint cap/);
    assert.equal(BigInt((await k.read()).minted), 1900n * E8);
    assert.equal(await k.supply(), 1900n * E8);
    await chain.skipTime(DAY);
    const claim = await k.op('claim_team', {});
    const meta = await k.op('set_metadata', META);
    assert.equal(await send(owner, [claim, meta]), 'ok');
    const s = await k.read();
    assert.equal(BigInt(s.team_claimed), await k.bal(team2));
    assert.ok(BigInt(s.team_claimed) <= 11n * E8);
  });
});
