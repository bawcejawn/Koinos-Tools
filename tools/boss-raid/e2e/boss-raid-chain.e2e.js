// The boss raid on a real local chain in Docker: made and used through the same code the page uses (set up, hits,
// slaying, new bosses, the top 10), the damage checked against the blocks the aim and the hit landed in (two steps,
// AB-137), the strike window, every refusal the contract
// promises, attacks, the seal, a second "day" (TEST ONLY 4-second day build), and the page itself with a stand-in
// Kondor. Never touches mainnet. Not part of "npm test". Run it with:
//   npm run test:boss-raid   (needs Docker; builds the contract first)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { createReader } from '../../kit/src/chain-read.js';
import { RELAY_ABI } from '../../escrow/e2e/contracts/relay/abi.js';
import { RAW_PLANTER_ABI } from '../../escrow/e2e/contracts/raw-planter/abi.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { BOSS_RAID_ABI } from '../src/abi.js';
import { DODGER_ABI } from './contracts/dodger/abi.js';
import { SHORT_DAY_MS, buildAttackContract, buildDodger, buildShortDayRaid } from './build-test-contracts.js';
import { TEMPLATE_SHA256, decodeHitEvent, glancingDamage, readDamage, readPlayer, readRaid, readRound, rollDamage } from '../src/boss-raid.js';
import { buildAimOperations, buildDeployOperations, buildHitOperations, deployRaid, describeHitError, sendHit } from '../src/send.js';

const PROJECT = 'koinos-tools-boss-raid-test';
const RPC_PORT = 8640;
const WASM = new URL('../contract/build/boss-raid.wasm', import.meta.url);
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('boss raid on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:boss-raid-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the reader accepts', () => {
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim());
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'boss-raid-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, timeOffsetMs: -3 * 86_400_000, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const reader = createReader({ network: 'local', nodes: [chain.rpcUrl] });

  const raidKey = await chain.newAccount({ koin: '500', token: '0' });
  const R = raidKey.getAddress();
  const players = [];
  for (let i = 0; i < 12; i += 1) players.push(await chain.newAccount({ koin: '200', token: '0' }));
  const [alice, bob, carol] = players;
  const A = alice.getAddress();
  const B = bob.getAddress();
  for (const s of [raidKey, ...players]) s.provider = provider;

  const raidC = (address) => new Contract({ id: address, abi: BOSS_RAID_ABI, provider });
  const op = async (address, fn, args = {}) => (await raidC(address).functions[fn](args, { onlyOperation: true })).operation;
  // Sends raw operations (for what the tool itself would never build). Resolves with { status, blockId, id }:
  // status 'ok' or the revert text. payer: another signer who pays (and signs too).
  const send = async (signer, ops, { payer, rcLimit = '300000000', payee, also } = {}) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit, ...(payer ? { payer: payer.getAddress() } : {}), ...(payee ? { payee } : {}) } });
    for (const o of ops) await tx.pushOperation(o);
    try {
      await tx.prepare();
      await signer.signTransaction(tx.transaction);
      if (payer) await payer.signTransaction(tx.transaction);
      if (also) await also.signTransaction(tx.transaction);
      const r = await provider.sendTransaction(tx.transaction);
      if (r?.receipt?.reverted) return { status: `reverted: ${(r.receipt.logs ?? []).join('; ')}` };
      const w = await provider.wait(tx.transaction.id, 'byBlock', 60_000);
      return { status: 'ok', blockId: w.blockId, id: tx.transaction.id };
    } catch (e) {
      return { status: String(e.message) };
    }
  };
  const raw = async (signer, ops, opts) => (await send(signer, ops, opts)).status;
  // Sends operations and makes one block for them (automatic blocks are paused), so a test picks each block itself.
  const inNextBlock = async (signer, ops) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '300000000' } });
    for (const o of ops) await tx.pushOperation(o);
    try {
      await tx.prepare();
      await signer.signTransaction(tx.transaction);
      await provider.sendTransaction(tx.transaction);
      await chain.advanceBlocks(1);
      const { transactions } = await provider.getTransactionsById([tx.transaction.id]);
      const blockId = transactions?.[0]?.containing_blocks?.[0];
      return { status: blockId ? 'ok' : 'left out of the block', blockId, id: tx.transaction.id };
    } catch (e) {
      return { status: String(e.message) };
    }
  };
  // Both steps by hand, block by block: the aim, `gap` empty blocks, then the hit. Resolves with the hit's
  // { status, blockId, id, aim }.
  const aimThenHit = async (signer, raid, gap = 0) => {
    await chain.pauseBlocks();
    try {
      const aim = await inNextBlock(signer, await buildAimOperations(raid, signer.getAddress()));
      if (aim.status !== 'ok') return { status: `aim: ${aim.status}` };
      if (gap) await chain.advanceBlocks(gap);
      return { ...await inNextBlock(signer, await buildHitOperations(raid, signer.getAddress())), aim };
    } finally {
      chain.resumeBlocks();
    }
  };
  // The hit event as stored with its block, and that block's time.
  const hitInBlock = async ({ blockId, id }) => {
    const answer = await provider.call('block_store.get_blocks_by_id', { block_ids: [blockId], return_block: true, return_receipt: true });
    const item = answer.block_items[0];
    const receipt = item.receipt.transaction_receipts.find((x) => x.id === id);
    const ev = receipt.events.find((e) => e.name === 'bossraid.hit_event');
    return { event: decodeHitEvent(utils.decodeBase64url(ev.data)), time: Number(item.block.header.timestamp) };
  };

  await t.test('set up paid by another wallet: the new account needs no KOIN and none is stranded', async () => {
    const fresh = await chain.newAccount({ koin: '0', token: '0' });
    fresh.provider = provider;
    const koinOf = async (a) => BigInt((await new Contract({ id: info.koin.address, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: a })).result?.value ?? '0');
    const before = await koinOf(alice.getAddress());
    // Without a paying wallet, an account with no KOIN can't set anything up: nothing is sent.
    await assert.rejects(deployRaid({ signer: fresh, provider, reader, bytecode, network: 'test', form: { name: 'Paid by Alice', health: '5', maxHit: '5', minRc: '0.1' } }), /Mana/i);
    // A second signature that swaps the payer, or that is missing, is refused.
    const sneaky = { getAddress: () => alice.getAddress(), signTransaction: async (tx) => bob.signTransaction({ ...tx, header: { ...tx.header, payer: bob.getAddress() } }) };
    await assert.rejects(deployRaid({ signer: fresh, payerSigner: sneaky, provider, reader, bytecode, network: 'test', form: { name: 'Paid by Alice', health: '5', maxHit: '5', minRc: '0.1' } }), /changed the transaction|pays for it/);
    const silent = { getAddress: () => alice.getAddress(), signTransaction: async (tx) => tx };
    await assert.rejects(deployRaid({ signer: fresh, payerSigner: silent, provider, reader, bytecode, network: 'test', form: { name: 'Paid by Alice', health: '5', maxHit: '5', minRc: '0.1' } }), /did not add its own signature/);
    const done = await deployRaid({ signer: fresh, payerSigner: alice, provider, reader, bytecode, network: 'test', form: { name: 'Paid by Alice', health: '5', maxHit: '5', minRc: '0.1' } });
    assert.equal(done.raid, fresh.getAddress());
    t.diagnostic(`set-up usage: disk ${done.usage.disk}, network ${done.usage.network}, compute ${done.usage.compute}, code ${bytecode.length} bytes`);
    assert.equal(await koinOf(done.raid), 0n, 'no KOIN on the new contract');
    assert.equal(await koinOf(alice.getAddress()), before, 'Mana is not KOIN: the paying wallet keeps every KOIN');
    assert.equal(done.settings.health, 5n);
  });

  await t.test('make a raid: refused for mainnet, changed code and bad forms, then done from a new account', async () => {
    const form = { name: 'Bakery dragon', health: '5', maxHit: '5', minRc: '0.1' };
    await assert.rejects(deployRaid({ provider, reader, signer: raidKey, bytecode, network: 'mainnet', form }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deployRaid({ provider, reader, signer: raidKey, bytecode: changed, network: 'test', form }), /not a build published/);
    await assert.rejects(deployRaid({ provider, reader, signer: raidKey, bytecode, network: 'test', form: { ...form, maxHit: '6' } }), /Biggest hit/);
    await assert.rejects(deployRaid({ provider, reader, signer: raidKey, bytecode, network: 'test', form: { ...form, name: '' } }), /Name/);
    const steps = [];
    const d = await deployRaid({ provider, reader, signer: raidKey, bytecode, network: 'test', form, onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(d.raid, R);
    t.diagnostic(`make a raid used ${d.rcUsed} rc`);
    assert.deepEqual(d.settings, { name: 'Bakery dragon', template: 'koinos-tools-boss-raid/4', setupTransaction: utils.encodeBase64url(Buffer.from(d.transactionId.slice(2), 'hex')), setupHeight: BigInt(d.blockNumber), strikeBlocks: 40, health: 5n, maxHit: 5n, players: 0n, minRc: 10000000n });
    const r = await readRaid(reader, R);
    assert.equal(r.boss.round, 1n);
    assert.equal(r.boss.left, 5n);
    assert.equal(r.boss.hits, 0n);
    await assert.rejects(deployRaid({ provider, reader, signer: raidKey, bytecode, network: 'test', form }), /already has a contract/);
  });

  await t.test('set up runs once, only with the raid address\'s own signature, and refuses bad values', async () => {
    assert.match(await raw(alice, [await op(R, 'initialize', { name: 'Mine', health: '9', max_hit: '9', min_rc: '10000000' })]), /already set up/);
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const X = other.getAddress();
    const [upload] = await buildDeployOperations(X, bytecode, { name: 'x', health: '9', max_hit: '9', min_rc: '10000000' });
    assert.equal(await raw(other, [upload]), 'ok');
    const r = await readRaid(reader, X);
    assert.equal(r.ok, false);
    assert.match(r.reason, /never set up/);
    assert.match(await raw(alice, [await op(X, 'initialize', { name: 'Hijack', health: '9', max_hit: '9', min_rc: '10000000' })]), /own signature/);
    assert.match(await raw(alice, [await op(X, 'hit', { player: A })]), /not set up yet/);
    // sealed: after the upload the raid address can't send transactions on its own any more
    assert.match(await raw(other, [await op(X, 'initialize', { name: 'Late', health: '9', max_hit: '9', min_rc: '10000000' })]), /not authorized|authority/);
    for (const [bad, why] of [[{ health: '0' }, /health/], [{ health: '1000000000001' }, /health/], [{ max_hit: '0' }, /biggest hit/],
      [{ max_hit: '10' }, /biggest hit/], [{ min_rc: '999999' }, /smallest Mana limit/], [{ name: '' }, /name/], [{ name: 'x'.repeat(41) }, /name/], [{ name: 'café' }, /name/]]) {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      key.provider = provider;
      const args = { name: 'Bad', health: '9', max_hit: '9', min_rc: '10000000', ...bad };
      assert.match(await raw(key, await buildDeployOperations(key.getAddress(), bytecode, args)), why, JSON.stringify(bad));
    }
  });

  await t.test('a raid uploaded the unsealed way can\'t be set up, and the reader refuses it; the seal holds', async () => {
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const ops = await buildDeployOperations(other.getAddress(), bytecode, { name: 'Unsealed', health: '9', max_hit: '9', min_rc: '10000000' });
    for (const s of ['authorizes_call_contract', 'authorizes_transaction_application', 'authorizes_upload_contract']) {
      assert.match(await raw(other, [{ upload_contract: { ...ops[0].upload_contract, [s]: false } }, ops[1]]), /all three 'authorizes' options on/, s);
    }
    ops[0].upload_contract.authorizes_upload_contract = false;
    assert.equal(await raw(other, [ops[0]]), 'ok');
    const r = await readRaid(reader, other.getAddress());
    assert.equal(r.ok, false);
    assert.match(r.reason, /sealed way/);
    const upload = { upload_contract: { contract_id: R, bytecode: utils.encodeBase64url(bytecode), abi: JSON.stringify(BOSS_RAID_ABI) } };
    assert.notEqual(await raw(raidKey, [upload]), 'ok');
    const koin = new Contract({ id: info.koin.address, abi: utils.tokenAbi, provider });
    const out = (await koin.functions.transfer({ from: R, to: A, value: '1' }, { onlyOperation: true })).operation;
    assert.notEqual(await raw(raidKey, [out]), 'ok');
    assert.equal((await readRaid(reader, R)).ok, true);
  });

  await t.test('set up refuses an address that already holds records, in any space; on an empty one it passes the set-up check', async () => {
    const planter = utils.encodeBase64url(buildAttackContract('raw-planter'));
    const u64 = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(v)); return b; };
    const who = Buffer.from(utils.decodeBase58(alice.getAddress()));
    const num = (field, v) => Uint8Array.from([field << 3, v]);
    const start = async (records) => {
      const key = await chain.newAccount({ koin: '900', token: '0' });
      key.provider = provider;
      const id = key.getAddress();
      if (records.length) {
        const c = new Contract({ id, abi: RAW_PLANTER_ABI });
        const ops = [{ upload_contract: { contract_id: id, bytecode: planter, abi: '{}' } }];
        for (const [space, k, v] of records) ops.push((await c.functions.plant({ space, key: utils.encodeBase64url(k), value: utils.encodeBase64url(v) }, { onlyOperation: true })).operation);
        assert.equal(await raw(key, ops), 'ok');
      }
      return { id, status: await raw(key, await buildDeployOperations(id, bytecode, { name: 'Clean', health: '9', max_hit: '9', min_rc: '10000000' })) };
    };
    for (const [space, k, v] of [[1, new Uint8Array(0), num(3, 9)], [2, who, num(1, 9)], [3, u64(1), num(4, 9)], [4, Buffer.concat([u64(1), who]), num(2, 9)]]) {
      const r = await start([[space, k, v]]);
      assert.match(r.status, /already holds data from other code/, `space ${space}`);
      assert.equal((await readRaid(reader, r.id)).ok, false);
    }
    // settings left by other code: set-up says it is done, and the reader refuses it (no real set-up transaction)
    const fake = await start([[0, new Uint8Array(0), num(3, 9)]]);
    assert.match(fake.status, /already set up/);
    const clean = await start([]);
    assert.equal(clean.status, 'ok');
    const g = await readRaid(reader, clean.id);
    assert.equal(g.ok, true, g.reason);
    assert.ok(g.settings.setupHeight > 0n && g.settings.setupTransaction);
  });

  await t.test('a hit: aim then hit, signed by the player, once a day, damage from both block ids, never more than the health left', async () => {
    await assert.rejects(sendHit({ provider, reader, signer: alice, raid: R, network: 'mainnet' }), /not Koinos mainnet/);
    const steps = [];
    const r = await sendHit({ provider, reader, signer: alice, raid: R, network: 'test', onStep: (s) => steps.push(s) });
    t.diagnostic(`a hit used ${r.rcUsed} rc`);
    assert.deepEqual(steps.filter((s) => s === 'aim' || s === 'hit'), ['hit', 'aim'], 'two wallet requests, both before anything is sent');
    assert.ok(steps.indexOf('send') > steps.lastIndexOf('aim'), 'nothing leaves before the wallet signed both');
    assert.equal(r.hit.glancing, false, 'the hit followed its aim in time to keep its roll');
    assert.ok(r.aim?.transactionId);
    assert.ok(r.hit.damage >= 1n && r.hit.damage <= 5n);
    assert.equal(r.hit.round, 1n, 'the result comes from the hit event stored with its block');
    const rolledA = await rollDamage(r.hit.aimSeed + r.hit.seed, A, r.hit.day, 5n);
    assert.equal(r.hit.damage, rolledA);
    await assert.rejects(sendHit({ provider, reader, signer: alice, raid: R, network: 'test' }), /already used today's turn/);
    assert.match(await raw(alice, await buildAimOperations(R, A)), /already used today's turn/);
    assert.match(await raw(alice, await buildHitOperations(R, A)), /aim first/, 'the aim is used up by its hit');
    assert.match(await raw(alice, await buildHitOperations(R, B)), /must pay for their own hit/);
    assert.match(await raw(alice, await buildAimOperations(R, B)), /must pay for their own hit/);
    assert.match(await raw(alice, await buildHitOperations(R, R)), /player must be/);
    // the damage is exactly the rule, from the blocks the aim and the hit landed in
    const sent = await aimThenHit(bob, R);
    assert.equal(sent.status, 'ok');
    const { event, time } = await hitInBlock(sent);
    assert.equal(`0x${event.seed}`, sent.blockId, 'here the hit landed in the block right after its aim');
    assert.equal(`0x${event.aimSeed}`, sent.aim.blockId, 'the aim seed is the id of the block the aim landed in');
    assert.notEqual(event.seed, event.aimSeed);
    assert.equal(event.player, B);
    assert.equal(event.day, Math.floor(time / 86_400_000));
    const rolled = await rollDamage(event.aimSeed + event.seed, B, event.day, 5n);
    const before = 5n - r.hit.damage; // what alice left (if she did not slay it)
    assert.equal(event.damage, r.hit.slain ? rolled : (rolled < before ? rolled : before));
    const p = await readPlayer(reader, R, B);
    assert.equal(p.hits, 1n);
    assert.equal(p.damage, event.damage);
    assert.equal(p.bestHit, event.damage);
    assert.equal(p.aims, 1n);
    assert.equal(p.aimHeight, 0n, 'the hit closes the aim');
  });

  await t.test('AB-137: no hit without an aim, a hit only within the strike window after it; the aim uses up the day', async () => {
    const key = await chain.newAccount({ koin: '200', token: '0' });
    key.provider = provider;
    const K = key.getAddress();
    assert.match(await raw(key, await buildHitOperations(R, K)), /aim first/);
    const aim = await send(key, await buildAimOperations(R, K));
    assert.equal(aim.status, 'ok');
    const aimed = await readPlayer(reader, R, K);
    assert.ok(aimed.aimHeight > 0n);
    assert.equal(`0x${aimed.aimSeed}`, aim.blockId);
    assert.equal((await readRaid(reader, R)).settings.strikeBlocks, 40);
    // a hit that fails (here a Mana limit below the raid's smallest) leaves the aim waiting; nothing was rolled
    assert.match(await raw(key, await buildHitOperations(R, K), { rcLimit: '9999999' }), /Mana limit/);
    assert.equal((await readPlayer(reader, R, K)).aimHeight, aimed.aimHeight);
    // past the window: too late, and the turn is gone for today (a second aim is refused)
    await chain.advanceBlocks(41);
    assert.match(await raw(key, await buildHitOperations(R, K)), /too late/);
    assert.match(await raw(key, await buildAimOperations(R, K)), /already used today's turn/);
    await assert.rejects(sendHit({ provider, reader, signer: key, raid: R, network: 'test' }), /already used today's turn/);
    const p = await readPlayer(reader, R, K);
    assert.equal(p.hits, 0n);
    assert.equal(p.aims, 1n);
    // a player still counts once they have aimed
    assert.ok((await readRaid(reader, R)).settings.players >= 3n);
  });

  await t.test('one roll per aim, set by the block right after it: kept for two blocks, then a glancing blow; the aim\'s own block too', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const T = key.getAddress();
    await deployRaid({ provider, reader, signer: key, bytecode, network: 'test', form: { name: 'One roll', health: '1000000000000', maxHit: '1000', minRc: '0.1' } });
    for (const [i, gap] of [0, 1, 2, 5].entries()) {
      const sent = await aimThenHit(players[i], T, gap);
      assert.equal(sent.status, 'ok', `gap ${gap}`);
      const { event } = await hitInBlock(sent);
      assert.equal(event.glancing, gap > 1, `gap ${gap}`);
      if (event.glancing) {
        assert.equal(event.damage, 250n);
        assert.equal(event.damage, glancingDamage(1000n));
        assert.equal(event.seed, '');
      } else {
        // the block right after the aim, wherever the hit landed
        const aimBlock = (await provider.getBlocksById([sent.aim.blockId])).block_items[0];
        const next = (await provider.getBlocks(Number(aimBlock.block_height) + 1, 1))[0];
        assert.equal(`0x${event.seed}`, next.block_id, `gap ${gap}`);
        assert.equal(event.damage, await rollDamage(event.aimSeed + event.seed, event.player, event.day, 1000n));
      }
    }
    // checked by the node at the aim's own height (as when it is sent right behind the aim) it is a glancing blow, not refused
    await chain.pauseBlocks();
    const last = players[5];
    assert.equal((await inNextBlock(last, await buildAimOperations(T, last.getAddress()))).status, 'ok');
    const tx = new Transaction({ signer: last, provider, options: { rcLimit: '300000000' } });
    for (const o of await buildHitOperations(T, last.getAddress())) await tx.pushOperation(o);
    await tx.prepare();
    await last.signTransaction(tx.transaction);
    const { receipt } = await provider.sendTransaction(tx.transaction, false); // checked only, not sent
    const ev = decodeHitEvent(utils.decodeBase64url(receipt.events.find((e) => e.name === 'bossraid.hit_event').data));
    assert.equal(ev.glancing, true);
    assert.equal(ev.damage, 250n);
    chain.resumeBlocks();
  });

  await t.test('throwing away a low roll brings no new roll: a helper makes the hit fail, and only a glancing blow is left', async () => {
    const mk = async (koin) => { const k = await chain.newAccount({ koin, token: '0' }); k.provider = provider; return k; };
    const [raid, dodgerKey, helper] = [await mk('500'), await mk('100'), await mk('500')];
    const T = raid.getAddress();
    const D = dodgerKey.getAddress();
    await deployRaid({ provider, reader, signer: raid, bytecode, network: 'test', form: { name: 'Dodged', health: '1000000000000', maxHit: '1000', minRc: '1' } });
    assert.equal(await raw(dodgerKey, [{ upload_contract: { contract_id: D, bytecode: utils.encodeBase64url(buildDodger()), abi: '{}', authorizes_call_contract: true } }]), 'ok');
    const dodger = new Contract({ id: D, abi: DODGER_ABI, provider });
    const dop = async (fn, args) => (await dodger.functions[fn](args, { onlyOperation: true })).operation;
    let rc = 100000000; // each a little different, so a hit sent again is a new transaction
    const queue = async (signer, ops, also) => {
      rc += 1;
      const tx = new Transaction({ signer, provider, options: { rcLimit: String(rc) } });
      for (const o of ops) await tx.pushOperation(o);
      await tx.prepare();
      await signer.signTransaction(tx.transaction);
      if (also) await also.signTransaction(tx.transaction);
      await provider.sendTransaction(tx.transaction);
    };
    const victims = [];
    for (let i = 0; i < 4; i += 1) victims.push(await mk('200'));
    const amount = '19950000000'; // of 200 KOIN: too little Mana is left for a hit
    await chain.pauseBlocks();
    t.after(() => chain.resumeBlocks());
    for (const p of victims) {
      const P = p.getAddress();
      assert.equal((await inNextBlock(p, await buildAimOperations(T, P))).status, 'ok');
      const aim = await readPlayer(reader, T, P);
      // the helper first, then the hit, in the block that sets the roll
      const dodge = (atLeast) => dop('dodge', { koin: info.koin.address, player: P, amount, aim_seed: `0x${aim.aimSeed}`, day: String(aim.aimDay), max_hit: '1000', at_least: atLeast });
      await queue(helper, [await dodge('1001')], p); // no roll is high enough: every one is thrown away
      await queue(p, await buildHitOperations(T, P));
      await chain.advanceBlocks(1);
      assert.equal((await readPlayer(reader, T, P)).hits, 0n, 'the hit was left out of the block');
      await queue(helper, [await dop('give_back', { koin: info.koin.address, player: P, amount })]);
      await chain.advanceBlocks(2);
      await queue(p, await buildHitOperations(T, P));
      await chain.advanceBlocks(1);
      const after = await readPlayer(reader, T, P);
      assert.equal(after.hits, 1n);
      assert.equal(after.damage, 250n, 'a quarter of the biggest hit, never a new roll');
    }
    chain.resumeBlocks();
  });

  await t.test('slaying: the last hit is the slayer, a new boss appears, each boss keeps its top 10', async () => {
    // health 5: every hit does at least 1, so 12 hits finish at least two bosses
    for (const s of players.slice(2)) {
      const r = await sendHit({ provider, reader, signer: s, raid: R, network: 'test' });
      assert.ok(r.hit.damage >= 1n);
    }
    const raid = await readRaid(reader, R);
    assert.equal(raid.settings.players, 13n, '12 players plus the AB-137 test wallet');
    assert.ok(raid.boss.round >= 3n, `round ${raid.boss.round}`);
    let total = 0n;
    let slain = 0;
    for (let round = 1n; round < raid.boss.round; round += 1n) {
      const r = await readRound(reader, R, round);
      assert.ok(r.slayer, `boss ${round} has a slayer`);
      assert.ok(r.ended > 0);
      const sum = r.top.reduce((s, e) => s + e.damage, 0n);
      assert.equal(sum, 5n, `boss ${round}: all of its health, no more`);
      for (let i = 1; i < r.top.length; i += 1) assert.ok(r.top[i - 1].damage >= r.top[i].damage, 'most damage first');
      for (const e of r.top) assert.equal((await readDamage(reader, R, round, e.player)).damage, e.damage);
      total += sum;
      slain += 1;
    }
    const now = await readRound(reader, R, raid.boss.round);
    assert.equal(now.slayer, '');
    assert.equal(raid.boss.left, 5n - now.top.reduce((s, e) => s + e.damage, 0n));
    let slayers = 0;
    let damage = 0n;
    for (const s of players) {
      const p = await readPlayer(reader, R, s.getAddress());
      slayers += p.slain;
      damage += p.damage;
    }
    assert.equal(slayers, slain);
    assert.equal(damage, total + (5n - raid.boss.left));
  });

  await t.test('no contract can hit for a player (relay)', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const X = key.getAddress();
    const upload = { upload_contract: { contract_id: X, bytecode: utils.encodeBase64url(buildAttackContract('relay')), abi: JSON.stringify(RELAY_ABI) } };
    assert.equal(await raw(key, [upload]), 'ok');
    const relayed = async (inner) => (await new Contract({ id: X, abi: RELAY_ABI }).functions.relay({ target: R, entry: inner.call_contract.entry_point, args: inner.call_contract.args }, { onlyOperation: true })).operation;
    assert.equal(await raw(carol, [await relayed(await op(R, 'get_boss'))]), 'ok', 'the relay works for calls that need nobody\'s signature');
    const fresh = await chain.newAccount({ koin: '200', token: '0' });
    fresh.provider = provider;
    assert.match(await raw(fresh, [await relayed((await buildHitOperations(R, fresh.getAddress()))[0])]), /must call this directly/);
  });

  await t.test('nobody can undo a hit they don\'t like: a second operation, a smart wallet, someone else paying, all refused', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const W = key.getAddress();
    const fresh = await chain.newAccount({ koin: '200', token: '0' });
    fresh.provider = provider;
    const F = fresh.getAddress();
    // (a) the hit plus anything else in the same transaction (here a harmless read, which could be a contract that
    //     checks the roll and fails the transaction)
    assert.match(await raw(fresh, [...await buildHitOperations(R, F), await op(R, 'get_boss')]), /only operation/);
    assert.match(await raw(fresh, [await op(R, 'get_boss'), ...await buildHitOperations(R, F)]), /only operation/);
    // (c) someone else pays (a paying contract's authorize could check the roll)
    assert.match(await raw(fresh, await buildHitOperations(R, F), { payer: key }), /must pay for their own hit/);
    // a Mana limit below the raid's smallest (one that only the cheaper outcomes might fit in)
    assert.match(await raw(fresh, await buildHitOperations(R, F), { rcLimit: '9999999' }), /Mana limit of a hit must be at least 10000000/);
    // someone else as payee (the chain asks the payee's authority first, so a payee contract's code would run first):
    // even signed by that payee, refused
    assert.match(await raw(fresh, await buildHitOperations(R, F), { payee: W }), /not authorized/);
    assert.match(await raw(fresh, await buildHitOperations(R, F), { payee: W, also: key }), /nobody else may be the payee/);
    // (b) a smart wallet: an account with contract code
    const upload = { upload_contract: { contract_id: W, bytecode: utils.encodeBase64url(buildAttackContract('relay')), abi: JSON.stringify(RELAY_ABI) } };
    assert.equal(await raw(key, [upload]), 'ok');
    assert.match(await raw(key, await buildHitOperations(R, W)), /only a plain wallet/);
    await assert.rejects(sendHit({ provider, reader, signer: key, raid: R, network: 'test' }), /Only a plain wallet can hit/);
    // the same rules hold for the aim
    assert.match(await raw(fresh, [...await buildAimOperations(R, F), await op(R, 'get_boss')]), /only operation/);
    assert.match(await raw(fresh, await buildAimOperations(R, F), { payer: key }), /must pay for their own hit/);
    assert.match(await raw(key, await buildAimOperations(R, W)), /only a plain wallet/);
    // and the same fresh wallet, alone and paying for itself, aims and hits fine
    assert.equal((await aimThenHit(fresh, R)).status, 'ok');
    assert.equal((await readPlayer(reader, R, F)).hits, 1n);
  });

  await t.test('a full top 10: twelve wallets on a big boss, most damage first, ties keep the earlier', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const T = key.getAddress();
    await deployRaid({ provider, reader, signer: key, bytecode, network: 'test', form: { name: 'Big one', health: '1000000000000', maxHit: '3', minRc: '0.1' } });
    const hits = [];
    for (const s of players) {
      const r = await sendHit({ provider, reader, signer: s, raid: T, network: 'test' });
      hits.push({ player: s.getAddress(), damage: r.hit.damage });
    }
    // maxHit 3 among 12 wallets makes ties certain; a stable sort keeps the earlier hit first
    const want = [...hits].sort((x, y) => (x.damage === y.damage ? 0 : x.damage > y.damage ? -1 : 1)).slice(0, 10);
    const round = await readRound(reader, T, 1n);
    assert.deepEqual(round.top, want);
    for (const h of hits) assert.equal((await readDamage(reader, T, 1n, h.player)).damage, h.damage);
    assert.equal(round.slayer, '');
    assert.equal((await readRaid(reader, T)).boss.left, 1000000000000n - hits.reduce((s, h) => s + h.damage, 0n));
  });

  await t.test('a new day (TEST ONLY 4-second day): the same wallet hits again and its damage adds up', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const S = key.getAddress();
    const ops = await buildDeployOperations(S, buildShortDayRaid(), { name: 'Fast days', health: '1000000', max_hit: '100', min_rc: '10000000' });
    assert.equal(await raw(key, ops), 'ok');
    assert.equal((await readRaid(reader, S)).ok, false, 'the reader never accepts a test build');
    const day = async () => Math.floor(Number((await provider.getHeadInfo()).head_block_time) / SHORT_DAY_MS);
    const nextDay = async () => {
      const d = await day();
      while (await day() === d) await sleep(250);
    };
    let sum = 0n;
    for (let i = 0; i < 3; i += 1) {
      await nextDay();
      const sent = await aimThenHit(carol, S);
      assert.equal(sent.status, 'ok', `day ${i + 1}`);
      const { event } = await hitInBlock(sent);
      // the day is the aim's day (the hit may land just after midnight)
      assert.equal(event.damage, await rollDamage(event.aimSeed + event.seed, carol.getAddress(), event.day, 100n));
      sum += event.damage;
    }
    const p = await readPlayer(reader, S, carol.getAddress());
    assert.equal(p.hits, 3n);
    assert.equal(p.damage, sum);
    assert.equal((await readDamage(reader, S, 1n, carol.getAddress())).damage, sum);
    assert.deepEqual((await readRound(reader, S, 1n)).top.map((e) => [e.player, e.damage]), [[carol.getAddress(), sum]]);
  });

  await t.test('the hit follows its aim with a block every 3 seconds: also after a missed hit, with little Mana, and behind a slow node', async () => {
    const mk = async (koin) => { const k = await chain.newAccount({ koin, token: '0' }); k.provider = provider; return k; };
    const normal = await mk('500');
    const N = normal.getAddress();
    await deployRaid({ provider, reader, signer: normal, bytecode, network: 'test', form: { name: 'Slow blocks', health: '1000000000000', maxHit: '1000', minRc: '1' } });
    const [missed, low, enough, lagging, unsure, unread, blind, dropped, behind] = [await mk('200'), await mk('2'), await mk('2.2'), await mk('200'), await mk('200'), await mk('200'), await mk('200'), await mk('200'), await mk('200')];
    assert.equal((await send(missed, await buildAimOperations(N, missed.getAddress()))).status, 'ok');
    const old = await readPlayer(reader, N, missed.getAddress());
    await chain.advanceBlocks(45); // far past the window: that hit is lost, and its aim is still on record
    await chain.skipTime(86_400_000);
    await chain.pauseBlocks();
    let stop = false;
    const loop = (async () => { while (!stop) { await sleep(3000); await chain.advanceBlocks(1); } })();
    try {
      const turn = (signer, raidAddress, opts = {}) => {
        const steps = [];
        return sendHit({ provider, reader, signer, raid: raidAddress, network: 'test', waitMs: 30_000, onStep: (s) => steps.push(s), ...opts }).then((r) => ({ ...r, steps }), (e) => ({ error: e.message, shown: describeHitError(e, steps.at(-1)), steps }));
      };
      // too little Mana for both steps: said before the wallet is asked, and the turn is kept
      const poor = await turn(low, N);
      assert.match(poor.error, /needs 2\.1 .*Nothing was sent/);
      assert.ok(!poor.steps.includes('sign'));
      assert.equal((await readPlayer(reader, N, low.getAddress())).aims, 0n);
      const ok = await turn(enough, N);
      assert.equal(ok.error, undefined);
      assert.equal(ok.hit.glancing, false);
      // the node that takes the hit is behind: it refuses the hit twice, and the same signed hit is offered again
      let refused = 0;
      const ids = new Set();
      const slow = Object.create(provider);
      slow.sendTransaction = async (tx, ...rest) => {
        const isHit = tx.operations[0].call_contract.entry_point === BOSS_RAID_ABI.methods.hit.entry_point;
        if (isHit) ids.add(tx.id);
        if (isHit && refused < 2) { refused += 1; throw new Error('{"error":"aim first (step 1), then hit","code":1}'); }
        return provider.sendTransaction(tx, ...rest);
      };
      const late = await turn(lagging, N, { provider: slow });
      assert.equal(late.error, undefined);
      assert.equal(refused, 2);
      assert.equal(ids.size, 1, 'the same signed hit');
      assert.equal((await readPlayer(reader, N, lagging.getAddress())).hits, 1n);
      // the hit was sent, but nobody could say it landed: never told that it did not
      const silent = Object.create(provider);
      silent.sendTransaction = async (tx, ...rest) => {
        const sent = await provider.sendTransaction(tx, ...rest);
        if (tx.operations[0].call_contract.entry_point === BOSS_RAID_ABI.methods.hit.entry_point) sent.transaction.wait = async () => { throw new Error('no answer'); };
        return sent;
      };
      const maybe = await turn(unsure, N, { provider: silent });
      assert.match(maybe.error, /result is not confirmed/);
      assert.doesNotMatch(maybe.error, /the hit did not|Nothing was sent/);
      assert.equal(maybe.shown, maybe.error);
      // a hit that landed is never called failed, whatever goes silent afterwards
      const HIT = BOSS_RAID_ABI.methods.hit.entry_point;
      const isHit = (tx) => tx.operations[0].call_contract.entry_point === HIT;
      const landedHits = async (who) => (await readPlayer(reader, N, who.getAddress())).hits;
      const notConfirmed = /^(Your hit was sent, but the node did not confirm it\. It may have counted\.|It was sent \(transaction 0x[0-9a-f]+\), but the result is not confirmed)/;
      const neverFailed = /the hit did not|Nothing (new )?was sent|deal/;
      // the block's receipt reads once, then the node goes silent
      let hitId = '';
      let reads = 0;
      const halfRead = Object.create(provider);
      halfRead.sendTransaction = async (tx, ...rest) => { const out = await provider.sendTransaction(tx, ...rest); if (isHit(tx)) hitId = tx.id; return out; };
      halfRead.call = async (method, params) => {
        const res = await provider.call(method, params);
        const receipts = hitId && params?.return_receipt ? res.block_items?.[0]?.receipt?.transaction_receipts ?? [] : [];
        if (receipts.some((q) => q.id === hitId) && ++reads > 1) throw new Error('The node did not answer.');
        return res;
      };
      const half = await turn(unread, N, { provider: halfRead });
      // sending code that reads the receipt once has its answer already and is done; one that reads it again can't say
      assert.ok(reads >= 1);
      assert.equal(Boolean(half.error), reads > 1);
      if (half.error) assert.match(half.shown, notConfirmed);
      assert.doesNotMatch(half.shown ?? '', neverFailed);
      assert.equal(await landedHits(unread), 1n);
      // the raid can't be read back afterwards
      let confirming = false;
      const noRead = new Proxy(reader, { get: (o, k) => (typeof o[k] === 'function' ? (...a) => { if (confirming) throw new Error('The node did not answer.'); return o[k](...a); } : o[k]) });
      const dark = await turn(blind, N, { reader: noRead, onStep: (s) => { if (s === 'confirm') confirming = true; } });
      assert.match(dark.shown ?? dark.error, /^Your hit landed \(transaction 0x[0-9a-f]+\), but the boss could not be read/);
      assert.equal(await landedHits(blind), 1n);
      // the node takes the hit, then answers "deadline exceeded"
      const deadline = Object.create(provider);
      deadline.sendTransaction = async (tx, ...rest) => {
        const out = await provider.sendTransaction(tx, ...rest);
        if (isHit(tx)) throw new Error('{"error":"An internal server error has occurred","data":"rpc failed, context deadline exceeded"}');
        return out;
      };
      const quiet = await turn(dropped, N, { provider: deadline });
      assert.match(quiet.shown, notConfirmed);
      assert.doesNotMatch(quiet.shown, neverFailed);
      await sleep(7000);
      assert.equal(await landedHits(dropped), 1n);
      // the node stays behind: the whole sentence is shown
      const stuck = Object.create(provider);
      stuck.sendTransaction = async (tx, ...rest) => { if (isHit(tx)) throw new Error('{"error":"aim first","code":1,"logs":["transaction reverted: aim first"]}'); return provider.sendTransaction(tx, ...rest); };
      const cut = await turn(behind, N, { provider: stuck });
      assert.equal(cut.shown, 'Your aim landed, but the hit did not: the node had not caught up with your aim. Press Check before you sign again within 40 blocks for a glancing blow.');
      assert.equal(await landedHits(behind), 0n);
      // a missed hit's old aim is not taken for the new one
      const noes = [];
      const watched = Object.create(provider);
      watched.sendTransaction = async (...args) => { try { return await provider.sendTransaction(...args); } catch (e) { noes.push(e.message); throw e; } };
      const again = await turn(missed, N, { provider: watched });
      assert.deepEqual(noes, [], 'the hit waited for the new aim, so the node never had to refuse it');
      assert.equal(again.error, undefined);
      assert.equal(again.hit.glancing, false, 'the roll is kept');
      const p = await readPlayer(reader, N, missed.getAddress());
      assert.equal(p.aims, 2n);
      assert.equal(p.hits, 1n);
      assert.ok(old.aimHeight > 0n);
    } finally {
      stop = true;
      await loop;
      chain.resumeBlocks();
    }
  });

  await t.test('the page: find the boss, connect a stand-in Kondor, check, sign, and the boss changes', async () => {
    const { chromium } = await import('playwright');
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    t.after(async () => {
      await browser.close();
      server.close();
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const P = key.getAddress();
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // the page's "local test chain" is 127.0.0.1:8280; this test's chain is on its own port
    await page.route('http://127.0.0.1:8280/**', async (route) => {
      const res = await route.fetch({ url: chain.rpcUrl });
      await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
    });
    await page.exposeFunction('__testSign', async (address, txJson) => {
      if (address !== P) throw new Error(`no test key for ${address}`);
      return JSON.parse(JSON.stringify(await key.signTransaction(JSON.parse(txJson))));
    });
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = {
        getAccounts: async () => ${JSON.stringify([{ name: 'Test', address: P }])},
        getSigner: (address) => ({
          getAddress: () => address,
          signTransaction: async (tx, abis) => {
            if (!abis || !Object.keys(abis).length) throw new Error('no ABI given to the wallet');
            return window.__testSign(address, JSON.stringify(tx));
          },
        }),
      };`,
    }));
    const waitFor = (id, re) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout: 120_000 });
    const before = await readRaid(reader, R);
    await page.goto(`${base}/boss-raid/?steps=all&network=local&raid=${R}`);
    assert.equal(await page.locator('.tool-side h2').first().textContent(), 'What it is');
    // the practice boss needs no wallet and no chain: one hit takes health off and uses one of the three
    await page.click('#practice-hit');
    await waitFor('practice-left', /2 practice hits left today/);
    assert.match(await page.textContent('#practice-log'), /^Your last hits: [\d,]+ · best [\d,]+$/);
    assert.doesNotMatch(await page.textContent('#practice-health'), /20,000 of 20,000/);
    await page.waitForSelector('#boss:not([hidden])');
    assert.match(await page.textContent('#boss-title'), new RegExp(`Bakery dragon: boss ${before.boss.round}`));
    assert.match(await page.textContent('#boss-words'), new RegExp(`${before.boss.left} of 5 health left`));
    assert.match(await page.textContent('#boss-last'), /was slain by 1/);
    await page.click('#review');
    await waitFor('status', /Press Connect Kondor/);
    await page.click('#connect');
    await waitFor('wallet-status', /not hit this boss yet/);
    await page.click('#review');
    await page.waitForSelector('#review-box:not([hidden])');
    const lines = await page.textContent('#review-lines');
    assert.match(lines, /Local test chain/);
    assert.match(lines, new RegExp(`Kondor asks twice, as ${P}: first for the HIT on boss ${before.boss.round}, then for the AIM`));
    assert.match(lines, /No tokens move/);
    await page.click('#sign');
    await waitFor('status', /You hit boss \d+ for \d+|SLEW boss/);
    assert.match(await page.textContent('#status'), /Transaction 0x/);
    await waitFor('wallet-status', /You used today's turn/);
    const p = await readPlayer(reader, R, P);
    assert.equal(p.hits, 1n);
    assert.equal(p.aims, 1n);
    // a second hit today is stopped before Kondor opens
    await page.click('#review');
    await waitFor('status', /already used today's turn/);
    assert.ok(await page.locator('#review-box').isHidden());
    assert.deepEqual(errors, []);
    await page.close();
  });
});
