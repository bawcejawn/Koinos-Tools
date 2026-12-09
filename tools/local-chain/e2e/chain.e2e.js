// Starts a real local chain in Docker and checks it end to end. Needs Docker with Linux
// containers, so it is not part of "npm test". Run it with:  npm run test:chain
// CI runs it on Linux (GitHub's Windows machines cannot run Linux containers).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Signer, utils } from 'koilib';
import { randomBytes } from 'node:crypto';
import { LocalChain, MAINNET_CHAIN_ID } from '../src/local-chain.js';
import { createFaucet, listen } from '../src/faucet.js';
import { run } from '../src/docker.js';

const PROJECT = 'koinos-tools-ci-test';

test('local chain end to end', { timeout: 20 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'local-chain-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: 8290, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });

  const info = await chain.start();
  // Keep the genesis key's raw bytes so we can prove it never reached the disk.
  const genesisKeyHex = chain.genesis.getPrivateKey('hex');
  const genesisWif = chain.genesis.getPrivateKey('wif');

  await t.test('it is a fresh local chain, not mainnet', async () => {
    assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
    assert.equal(info.rpcUrl, 'http://127.0.0.1:8290');
    assert.deepEqual(
      { name: info.koin.symbol, decimals: info.koin.decimals },
      { name: 'tKOIN', decimals: 8 },
    );
    assert.equal(info.testToken.decimals, 8);
  });

  await t.test('empty blocks keep coming when idle', async () => {
    // The last block with transactions may still be waiting for the account history service (on a busy CI
    // runner that can take many seconds); idle starts once that block is done.
    await chain.queue;
    const before = Number((await chain.provider.getHeadInfo()).head_topology.height);
    await new Promise((r) => setTimeout(r, 7000));
    const after = Number((await chain.provider.getHeadInfo()).head_topology.height);
    assert.ok(after >= before + 2, `height went from ${before} to ${after}`);
  });

  const koin = new Contract({ id: info.koin.address, abi: utils.tokenAbi, provider: chain.provider });
  const token = new Contract({ id: info.testToken.address, abi: utils.tokenAbi, provider: chain.provider });
  const bal = async (c, a) => BigInt((await c.functions.balanceOf({ owner: a })).result?.value ?? '0');

  await t.test('fund mints exact amounts, and Mana comes from KOIN like mainnet', async () => {
    const alice = new Signer({ privateKey: randomBytes(32), provider: chain.provider });
    assert.equal(await chain.provider.getAccountRc(alice.getAddress()), '0');
    const result = await chain.fund(alice.getAddress(), { koin: '12.5', token: '3' });
    assert.equal(result.mints.length, 2);
    assert.equal(await bal(koin, alice.getAddress()), 1_250_000_000n);
    assert.equal(await bal(token, alice.getAddress()), 300_000_000n);
    assert.equal(await chain.provider.getAccountRc(alice.getAddress()), '1250000000');
  });

  await t.test('many fund() calls at once all arrive (no nonce clash)', async () => {
    const people = Array.from({ length: 4 }, () => new Signer({ privateKey: randomBytes(32) }).getAddress());
    const results = await Promise.allSettled(people.map((a, i) => chain.fund(a, { koin: String(i + 1), token: '0' })));
    assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled']);
    for (const [i, a] of people.entries()) assert.equal(await bal(koin, a), BigInt(i + 1) * 100_000_000n);
  });

  await t.test('chain info holds no key material', () => {
    const text = JSON.stringify(chain.info);
    // Field names only: random base58 addresses can contain "wif" by chance (seen in CI: "...sSktwKwiFe").
    const keys = [];
    const walk = (o) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { keys.push(k); walk(v); } };
    walk(chain.info);
    for (const k of keys) assert.doesNotMatch(k, /priv|wif|secret|seed|key/i, k);
    assert.ok(!text.includes(genesisKeyHex) && !text.includes(genesisWif));
  });

  await t.test('a funded account can send, and the mempool Mana reservation behaves like mainnet', async () => {
    const alice = await chain.newAccount({ koin: '10', token: '0' });
    const bob = new Signer({ privateKey: randomBytes(32), provider: chain.provider }).getAddress();
    const asAlice = new Contract({ id: info.koin.address, abi: utils.tokenAbi, provider: chain.provider, signer: alice });
    // koilib's default asks for all of Alice's Mana, so her next transaction must wait.
    const { transaction } = await asAlice.functions.transfer({ from: alice.getAddress(), to: bob, value: '100000000' });
    await transaction.wait('byBlock', 30_000);
    assert.equal(await bal(koin, bob), 100_000_000n);
    await assert.rejects(
      asAlice.functions.transfer({ from: alice.getAddress(), to: bob, value: '1' }),
      /insufficient pending account resources/,
    );
    // 60 blocks later the reservation is released (about 3 minutes on mainnet).
    await chain.advanceBlocks(61);
    const second = await asAlice.functions.transfer({ from: alice.getAddress(), to: bob, value: '1' });
    await second.transaction.wait('byBlock', 30_000);
    assert.equal(await bal(koin, bob), 100_000_001n);
  });

  await t.test('only the token keys can mint', async () => {
    const mallory = await chain.newAccount({ koin: '10', token: '0' });
    const asMallory = new Contract({ id: info.koin.address, abi: utils.tokenAbi, provider: chain.provider, signer: mallory });
    let failed = false;
    try {
      const { transaction, receipt } = await asMallory.functions.mint({ to: mallory.getAddress(), value: '1' }, { rcLimit: '100000000' });
      if (receipt?.reverted) failed = true;
      else await transaction.wait('byBlock', 30_000);
    } catch {
      failed = true;
    }
    assert.ok(failed, 'a random account was able to mint test KOIN');
    assert.equal(await bal(koin, mallory.getAddress()), 1_000_000_000n);
  });

  await t.test('TKN has KCS-4 allowances, and the node keeps account history', async () => {
    const owner = await chain.newAccount({ koin: '10', token: '5' });
    const spender = new Signer({ privateKey: randomBytes(32) }).getAddress();
    const asOwner = new Contract({ id: info.testToken.address, abi: utils.tokenAbi, provider: chain.provider, signer: owner });
    const { transaction } = await asOwner.functions.approve({ owner: owner.getAddress(), spender, value: '123' }, { rcLimit: '20000000' });
    await transaction.wait('byBlock', 30_000);
    assert.equal((await token.functions.allowance({ owner: owner.getAddress(), spender })).result?.value, '123');
    const { result } = await token.functions.getAllowances({ owner: owner.getAddress(), start: '', limit: 10, descending: false });
    assert.deepEqual(result.allowances, [{ spender, value: '123' }]);
    // The kit waits for account_history to index each block it makes, so the approve is there at once
    // (no retry here on purpose: tests everywhere read history right after their transaction's block).
    const history = await chain.provider.call('account_history.get_account_history', { address: owner.getAddress(), limit: 10, ascending: false });
    const names = (history?.values ?? []).flatMap((v) => v.trx?.receipt?.events?.map((e) => e.name) ?? []);
    assert.ok(names.includes('token.approve_event'), `history events: ${names.join(', ')}`);
  });

  await t.test('the faucet funds over HTTP and refuses bad requests', async () => {
    const server = createFaucet(chain);
    const port = await listen(server, 0);
    try {
      const carol = new Signer({ privateKey: randomBytes(32) }).getAddress();
      const ok = await fetch(`http://127.0.0.1:${port}/fund`, { method: 'POST', body: JSON.stringify({ address: carol }) });
      assert.equal(ok.status, 200);
      assert.equal(await bal(koin, carol), 100_000_000_000n);
      const bad = await fetch(`http://127.0.0.1:${port}/fund`, { method: 'POST', body: JSON.stringify({ address: carol, koin: '-5' }) });
      assert.equal(bad.status, 400);
    } finally {
      server.close();
    }
  });

  await t.test('no key was written to disk', () => {
    for (const name of readdirSync(runDir)) {
      const text = readFileSync(join(runDir, name)).toString('latin1');
      assert.ok(!text.includes(genesisKeyHex) && !text.includes(genesisWif), `${name} contains the genesis key`);
    }
  });

  await t.test('stop removes the containers and the chain data', async () => {
    await chain.stop();
    const ps = await run('docker', ['ps', '-a', '--filter', `label=com.docker.compose.project=${PROJECT}`, '-q']);
    assert.equal(ps.stdout.trim(), '');
    const vols = await run('docker', ['volume', 'ls', '-q', '--filter', `label=com.docker.compose.project=${PROJECT}`]);
    assert.equal(vols.stdout.trim(), '');
    assert.equal(chain.genesis, undefined);
  });
});
