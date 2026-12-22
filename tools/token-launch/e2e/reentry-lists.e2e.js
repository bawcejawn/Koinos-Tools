// Attack: a token owned by a smart wallet whose authorize() calls back into the token while an owner method still
// holds an old copy of the settings. Local test chain only, every key made at run time.
// Nested calls inside set_pool, set_tax_exempt and transfer_ownership: every total and both lists must agree after each.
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
const PORT = Number(process.env.NESTED_PORT || 8823);

test('launch token: nested calls inside the list actions and the hand-over', { timeout: 10 * 60_000 }, async (t) => {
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

  // A second contract, so a pool other than the owner's wallet can be marked.
  const other = await chain.newAccount({ koin: '500', token: '0' });
  const O = other.getAddress();
  assert.equal(await send(other, [{ upload_contract: { contract_id: O, bytecode: utils.encodeBase64url(buildTestContract('reenter-wallet')), abi: JSON.stringify(REENTER_WALLET_ABI), authorizes_call_contract: true } }]), 'ok');
  const X = new Signer({ privateKey: randomBytes(32) }).getAddress();
  const next = new Signer({ privateKey: randomBytes(32) }).getAddress(); // signs nothing here
  const FORM = { buyTax: '5', sellTax: '5', burnTax: true, mintable: true, mintCap: '3000', mintDays: '20', team: true, teamAmount: '300', teamWallet: team, teamDays: '30', teamCliffDays: '0', lockCode: true };

  const lists = async (k) => {
    const c = new Contract({ id: k.T, abi: LAUNCH_TOKEN_ABI, provider });
    const get = async (m) => (await c.functions[m]({ start: '', limit: 50 })).result?.addresses ?? [];
    return { pools: await get('get_pools'), exempt: await get('get_tax_exempt') };
  };
  // team is shared by every token here, but balances are per token
  const agree = async (k, label) => {
    const s = await k.read();
    const l = await lists(k);
    const supply = await k.supply();
    const [w, tm, held, n] = await Promise.all([W, team, k.T, next].map((a) => k.bal(a)));
    t.diagnostic(`${label}: made ${s.minted}, supply ${supply}, team paid ${tm} recorded ${s.team_claimed || 0}; pools ${l.pools.length}/${s.pool_count || 0}, tax-free ${l.exempt.length}/${s.exempt_count || 0}`);
    assert.equal(BigInt(s.minted), supply, `${label}: the count and the supply agree`);
    assert.equal(w + tm + held + n, supply, `${label}: the wallets add up to the supply`);
    assert.equal(BigInt(s.team_claimed || 0), tm, `${label}: the team record is what was paid`);
    assert.ok(tm <= 11n * E8, `${label}: only what is unlocked`);
    assert.equal(l.pools.length, Number(s.pool_count || 0), `${label}: pool count`);
    assert.equal(l.exempt.length, Number(s.exempt_count || 0), `${label}: tax-free count`);
    return { s, l };
  };
  const ops = (k) => ({
    claim: () => k.op('claim_team', {}),
    mint: () => k.op('mint', { to: W, value: String(100n * E8) }),
    poolOn: (a) => k.op('set_pool', { address: a, enabled: true }),
    poolOff: (a) => k.op('set_pool', { address: a, enabled: false }),
    freeOn: (a) => k.op('set_tax_exempt', { address: a, enabled: true }),
    freeOff: (a) => k.op('set_tax_exempt', { address: a, enabled: false }),
    taxes: () => k.op('set_taxes', { buy_tax_bps: 100, sell_tax_bps: 100 }),
    hand: () => k.op('transfer_ownership', { address: next }),
  });

  await t.test('inside set_pool and set_tax_exempt', async () => {
    const k = await launch(FORM);
    await chain.skipTime(DAY);
    const o = ops(k);
    const run = async (label, nested, outer, want = 'ok') => {
      const r = await send(sender, [await k.arm(await nested), await outer]);
      if (want === 'ok') { assert.equal(r, 'ok', label); assert.equal(await k.lastCode(), 0, `${label}: the nested call really ran`); } else assert.match(r, want, label);
      return agree(k, label);
    };
    let a = await run('claim in set_pool', o.claim(), o.poolOn(O));
    assert.ok(BigInt(a.s.team_claimed) > 0n); assert.deepEqual(a.l.pools, [O]);
    a = await run('mint in set_pool', o.mint(), o.poolOff(O));
    assert.equal(BigInt(a.s.minted), 1400n * E8); assert.deepEqual(a.l.pools, []);
    a = await run('same pool on, inside on', o.poolOn(O), o.poolOn(O)); assert.deepEqual(a.l.pools, [O]);
    a = await run('same pool off, inside off', o.poolOff(O), o.poolOff(O)); assert.deepEqual(a.l.pools, []);
    a = await run('same pool on, inside off', o.poolOn(O), o.poolOff(O)); assert.deepEqual(a.l.pools, []);
    a = await run('another pool on, inside on', o.poolOn(W), o.poolOn(O)); assert.equal(a.l.pools.length, 2);
    a = await run('same pool off, inside on', o.poolOff(O), o.poolOn(O)); assert.equal(a.l.pools.length, 2);
    a = await run('another pool off, inside off', o.poolOff(W), o.poolOff(O)); assert.deepEqual(a.l.pools, []);
    a = await run('mint in set_tax_exempt', o.mint(), o.freeOn(X)); assert.equal(BigInt(a.s.minted), 1500n * E8); assert.equal(a.l.exempt.length, 2);
    a = await run('same tax-free off, inside off', o.freeOff(X), o.freeOff(X)); assert.deepEqual(a.l.exempt, [W]);
    a = await run('same tax-free on, inside on', o.freeOn(X), o.freeOn(X)); assert.equal(a.l.exempt.length, 2);
    a = await run('another tax-free off, inside off', o.freeOff(W), o.freeOff(X)); assert.deepEqual(a.l.exempt, []);
    a = await run('tax-free on, inside set_pool on', o.freeOn(X), o.poolOn(O)); assert.deepEqual([a.l.pools.length, a.l.exempt.length], [1, 1]);
    a = await run('pool off, inside set_tax_exempt off', o.poolOff(O), o.freeOff(X)); assert.deepEqual([a.l.pools.length, a.l.exempt.length], [0, 0]);
    a = await run('taxes down, inside set_pool', o.taxes(), o.poolOn(O)); assert.equal(Number(a.s.sell_tax_bps), 100);
    a = await run('hand-over inside set_pool', o.hand(), o.poolOff(O), /the owner changed while this ran/); assert.equal(a.s.owner, W); assert.deepEqual(a.l.pools, [O]);
    a = await run('hand-over inside set_tax_exempt', o.hand(), o.freeOn(X), /the owner changed while this ran/); assert.equal(a.s.owner, W);
  });

  // Each needs its own token: afterwards the owner is another wallet.
  const cases = {
    claim: (o) => o.claim(), mint: (o) => o.mint(), 'owner tax-free off': (o) => o.freeOff(W), 'other tax-free on': (o) => o.freeOn(X), 'pool on': (o) => o.poolOn(O),
  };
  for (const [name, nested] of Object.entries(cases)) {
    await t.test(`${name} inside transfer_ownership`, async () => {
      const k = await launch(FORM);
      if (name === 'claim') await chain.skipTime(DAY);
      const o = ops(k);
      const r = await send(sender, [await k.arm(await nested(o)), await o.hand()]);
      assert.equal(r, 'ok');
      assert.equal(await k.lastCode(), 0, 'the nested call really ran');
      const { s, l } = await agree(k, name);
      assert.equal(s.owner, next);
      assert.ok(!l.exempt.includes(W), 'the old owner is not tax-free any more');
      if (name === 'mint') assert.equal(BigInt(s.minted), 1400n * E8);
      if (name === 'claim') assert.ok(BigInt(s.team_claimed) > 0n);
      if (name === 'other tax-free on') assert.deepEqual(l.exempt, [X]);
      if (name === 'pool on') assert.deepEqual(l.pools, [O]);
      // the old owner can do nothing more
      assert.match(await send(sender, [await o.mint()]), /refused|reverted/);
      assert.equal(BigInt((await k.read()).minted), BigInt(s.minted));
    });
  }
});
