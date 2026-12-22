// The game kit on a real local chain in Docker: made and used through the same code apps use (set up, check-ins,
// scores and the top 10, badges, owner hand-over), every refusal the contract promises, streaks over real "days"
// (with a TEST ONLY build whose day is 4 seconds), attacks, and the seal.
// Never touches mainnet. Not part of "npm test". Run it with:
//   npm run test:game-kit   (needs Docker; builds the contract first)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { createReader } from '../../kit/src/chain-read.js';
import { RELAY_ABI } from '../../escrow/e2e/contracts/relay/abi.js';
import { RAW_PLANTER_ABI } from '../../escrow/e2e/contracts/raw-planter/abi.js';
import { GAME_KIT_ABI } from '../src/abi.js';
import { SHORT_DAY_MS, buildAttackContract, buildShortDayGame } from './build-test-contracts.js';
import { TEMPLATE_SHA256, badgeIds, readBadges, readBoard, readGame, readPlayer, readScore } from '../src/game-kit.js';
import {
  buildCheckInOperations, buildClearScoreOperations, buildDefineBadgeOperations, buildDeployOperations, buildScoreOperations, buildSetBadgeOperations,
  deployGame, sendGameAction,
} from '../src/send.js';

const PROJECT = 'koinos-tools-game-kit-test';
const RPC_PORT = 8620;
const WASM = new URL('../contract/build/game-kit.wasm', import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('game kit on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:game-kit-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the kit accepts', () => {
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim());
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'game-kit-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const reader = createReader({ network: 'local', nodes: [chain.rpcUrl] });

  const gameKey = await chain.newAccount({ koin: '500', token: '0' });
  const G = gameKey.getAddress();
  const owner = await chain.newAccount({ koin: '1000', token: '0' });
  const players = [];
  for (let i = 0; i < 12; i += 1) players.push(await chain.newAccount({ koin: '200', token: '0' }));
  const [alice, bob, carol] = players;
  const O = owner.getAddress();
  const A = alice.getAddress();
  const B = bob.getAddress();
  for (const s of [gameKey, owner, ...players]) s.provider = provider;

  const gameC = (address) => new Contract({ id: address, abi: GAME_KIT_ABI, provider });
  const op = async (address, fn, args = {}) => (await gameC(address).functions[fn](args, { onlyOperation: true })).operation;
  // Sends raw operations (for what the kit itself would never build). Resolves with 'ok' or the revert text.
  const raw = async (signer, ops, { payer } = {}) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '300000000', ...(payer ? { payer } : {}) } });
    for (const o of ops) await tx.pushOperation(o);
    try {
      await tx.prepare();
      await signer.signTransaction(tx.transaction);
      const r = await provider.sendTransaction(tx.transaction);
      if (r?.receipt?.reverted) return `reverted: ${(r.receipt.logs ?? []).join('; ')}`;
      await provider.wait(tx.transaction.id, 'byBlock', 60_000);
      return 'ok';
    } catch (e) {
      return String(e.message);
    }
  };
  const act = (signer, action, args = {}, game = G) => sendGameAction({ provider, reader, signer, game, network: 'test', action, args });

  await t.test('set up paid by another wallet: the new account needs no KOIN and none is stranded', async () => {
    const fresh = await chain.newAccount({ koin: '0', token: '0' });
    fresh.provider = provider;
    const koinOf = async (a) => BigInt((await new Contract({ id: info.koin.address, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: a })).result?.value ?? '0');
    const before = await koinOf(alice.getAddress());
    // Without a paying wallet, an account with no KOIN can't set anything up: nothing is sent.
    await assert.rejects(deployGame({ signer: fresh, provider, reader, bytecode, network: 'test', form: { name: 'Paid by Alice', owner: alice.getAddress() } }), /Mana/i);
    // A second signature that swaps the payer, or that is missing, is refused.
    const sneaky = { getAddress: () => alice.getAddress(), signTransaction: async (tx) => bob.signTransaction({ ...tx, header: { ...tx.header, payer: bob.getAddress() } }) };
    await assert.rejects(deployGame({ signer: fresh, payerSigner: sneaky, provider, reader, bytecode, network: 'test', form: { name: 'Paid by Alice', owner: alice.getAddress() } }), /changed the transaction|pays for it/);
    const silent = { getAddress: () => alice.getAddress(), signTransaction: async (tx) => tx };
    await assert.rejects(deployGame({ signer: fresh, payerSigner: silent, provider, reader, bytecode, network: 'test', form: { name: 'Paid by Alice', owner: alice.getAddress() } }), /did not add its own signature/);
    const done = await deployGame({ signer: fresh, payerSigner: alice, provider, reader, bytecode, network: 'test', form: { name: 'Paid by Alice', owner: alice.getAddress() } });
    assert.equal(done.game, fresh.getAddress());
    t.diagnostic(`set-up usage: disk ${done.usage.disk}, network ${done.usage.network}, compute ${done.usage.compute}, code ${bytecode.length} bytes`);
    assert.equal(await koinOf(done.game), 0n, 'no KOIN on the new contract');
    assert.equal(await koinOf(alice.getAddress()), before, 'Mana is not KOIN: the paying wallet keeps every KOIN');
    assert.equal(done.settings.owner, alice.getAddress());
  });

  await t.test('make a game: refused for mainnet, changed code and bad forms, then done from a new account', async () => {
    const form = { name: 'Bakery dash', owner: O };
    await assert.rejects(deployGame({ provider, reader, signer: gameKey, bytecode, network: 'mainnet', form }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deployGame({ provider, reader, signer: gameKey, bytecode: changed, network: 'test', form }), /not a build published/);
    await assert.rejects(deployGame({ provider, reader, signer: gameKey, bytecode, network: 'test', form: { ...form, owner: G } }), /not the new game account/);
    await assert.rejects(deployGame({ provider, reader, signer: gameKey, bytecode, network: 'test', form: { ...form, name: '' } }), /Name/);
    const steps = [];
    const d = await deployGame({ provider, reader, signer: gameKey, bytecode, network: 'test', form, onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(d.game, G);
    t.diagnostic(`make a game used ${d.rcUsed} rc`);
    assert.deepEqual(d.settings, { name: 'Bakery dash', owner: O, pendingOwner: '', template: 'koinos-tools-game-kit/2', setupTransaction: utils.encodeBase64url(Buffer.from(d.transactionId.slice(2), 'hex')), setupHeight: BigInt(d.blockNumber), ownerScores: false, players: 0n, maxScore: 0n });
    await assert.rejects(deployGame({ provider, reader, signer: gameKey, bytecode, network: 'test', form }), /already has a contract/);
  });

  await t.test('set up runs once, only with the game address\'s own signature, and refuses bad values', async () => {
    assert.match(await raw(alice, [await op(G, 'initialize', { name: 'Mine', owner: A, owner_scores: false })]), /already set up/);
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const X = other.getAddress();
    const [upload] = await buildDeployOperations(X, bytecode, { name: 'x', owner: O, owner_scores: false });
    assert.equal(await raw(other, [upload]), 'ok');
    const r = await readGame(reader, X);
    assert.equal(r.ok, false);
    assert.match(r.reason, /never set up/);
    assert.match(await raw(alice, [await op(X, 'initialize', { name: 'Hijack', owner: A, owner_scores: false })]), /own signature/);
    // sealed: after the upload the game address can't send transactions on its own any more
    assert.match(await raw(other, [await op(X, 'initialize', { name: 'Late', owner: O, owner_scores: false })]), /not authorized|authority/);
    for (const [bad, why] of [[{ owner: null }, /not the game itself/], [{ name: '' }, /name/], [{ name: 'x'.repeat(41) }, /name/], [{ name: 'café' }, /name/]]) {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      key.provider = provider;
      const args = { name: 'Bad', owner: O, owner_scores: false, ...bad };
      if (args.owner === null) args.owner = key.getAddress();
      assert.match(await raw(key, await buildDeployOperations(key.getAddress(), bytecode, args)), why, JSON.stringify(bad));
    }
  });

  await t.test('a game uploaded the unsealed way can\'t be set up, and the reader refuses it', async () => {
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const ops = await buildDeployOperations(other.getAddress(), bytecode, { name: 'Unsealed', owner: O, owner_scores: false });
    for (const s of ['authorizes_call_contract', 'authorizes_transaction_application', 'authorizes_upload_contract']) {
      assert.match(await raw(other, [{ upload_contract: { ...ops[0].upload_contract, [s]: false } }, ops[1]]), /all three 'authorizes' options on/, s);
    }
    ops[0].upload_contract.authorizes_upload_contract = false;
    assert.equal(await raw(other, [ops[0]]), 'ok');
    const r = await readGame(reader, other.getAddress());
    assert.equal(r.ok, false);
    assert.match(r.reason, /sealed way/);
  });

  await t.test('the seal: nobody can upload new code, not even with the game key and the owner paying', async () => {
    const upload = { upload_contract: { contract_id: G, bytecode: utils.encodeBase64url(bytecode), abi: JSON.stringify(GAME_KIT_ABI) } };
    assert.notEqual(await raw(gameKey, [upload]), 'ok');
    const tx = new Transaction({ signer: owner, provider, options: { rcLimit: '300000000', payer: O } });
    await tx.pushOperation(upload);
    await tx.prepare();
    await owner.signTransaction(tx.transaction);
    await gameKey.signTransaction(tx.transaction);
    await assert.rejects(provider.sendTransaction(tx.transaction), /authoriz|authority/);
    assert.equal((await readGame(reader, G)).ok, true);
    // nor move KOIN out of the game account: its key no longer speaks for it
    const koin = new Contract({ id: info.koin.address, abi: utils.tokenAbi, provider });
    const out = (await koin.functions.transfer({ from: G, to: O, value: '1' }, { onlyOperation: true })).operation;
    assert.notEqual(await raw(gameKey, [out]), 'ok');
    assert.ok(BigInt((await koin.functions.balanceOf({ owner: G })).result?.value ?? '0') > 0n, 'the game account still holds its KOIN');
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
      return { id, status: await raw(key, await buildDeployOperations(id, bytecode, { name: 'Clean', owner: O, owner_scores: false })) };
    };
    for (const [space, k, v] of [[1, who, num(1, 9)], [2, Uint8Array.from([5]), num(1, 5)], [3, Buffer.concat([u64(7), who]), num(2, 9)], [4, u64(7), num(1, 7)], [5, Buffer.concat([u64(7), u64(1), u64(1), who]), num(1, 1)]]) {
      const r = await start([[space, k, v]]);
      assert.match(r.status, /already holds data from other code/, `space ${space}`);
      assert.equal((await readGame(reader, r.id)).ok, false);
    }
    // settings left by other code: set-up says it is done, and the reader refuses it (no real set-up transaction)
    const fake = await start([[0, new Uint8Array(0), Uint8Array.from([18, 25, ...who])]]);
    assert.match(fake.status, /already set up/);
    const clean = await start([]);
    assert.equal(clean.status, 'ok');
    const g = await readGame(reader, clean.id);
    assert.equal(g.ok, true, g.reason);
    assert.ok(g.settings.setupHeight > 0n && g.settings.setupTransaction);
  });

  await t.test('check-ins: once a day, signed by the player; the first one counts a new player', async () => {
    const r = await act(alice, 'check_in');
    t.diagnostic(`check in used ${r.rcUsed} rc`);
    assert.equal(r.result.checkins, 1n);
    assert.equal(r.result.streak, 1);
    assert.equal(r.result.bestStreak, 1);
    assert.equal(r.result.firstDay, r.result.lastDay);
    await assert.rejects(act(alice, 'check_in'), /Already checked in today/);
    assert.match(await raw(alice, await buildCheckInOperations(G, A)), /already checked in today/);
    assert.match(await raw(alice, await buildCheckInOperations(G, B)), /not signed by the player/);
    assert.match(await raw(alice, await buildCheckInOperations(G, G)), /player must be/);
    await act(bob, 'check_in');
    assert.equal((await readGame(reader, G)).settings.players, 2n);
    assert.equal((await readPlayer(reader, G, carol.getAddress())).checkins, 0n);
  });

  await t.test('self-posted scores: higher than your best only, and the top 10 keeps the best, ties by time', async () => {
    const board = 7n;
    const r = await act(alice, 'post_score', { board, score: 50 });
    t.diagnostic(`post a score used ${r.rcUsed} rc`);
    assert.equal(r.result.score, 50n);
    await assert.rejects(act(alice, 'post_score', { board, score: 50 }), /Not higher than this wallet's best/);
    assert.match(await raw(alice, await buildScoreOperations(G, { board, player: A, score: 40 })), /not higher than this wallet's best/);
    assert.match(await raw(alice, await buildScoreOperations(G, { board, player: A, score: 0 })), /more than 0/);
    assert.match(await raw(alice, await buildScoreOperations(G, { board, player: B, score: 999 })), /not signed by the player/);
    await assert.rejects(act(alice, 'post_score', { board, score: 60, player: B }), /each player posts their own/);
    // 12 players: scores 10, 20 ... 120 (alice already has 50 and posts 55): only the best 10 stay, best first
    for (let i = 1; i < players.length; i += 1) await act(players[i], 'post_score', { board, score: i * 10 });
    await act(alice, 'post_score', { board, score: 55 });
    let b = await readBoard(reader, G, board);
    assert.equal(b.board, board);
    assert.equal(b.entries.length, 10);
    assert.deepEqual(b.entries.map((e) => e.score), [110n, 100n, 90n, 80n, 70n, 60n, 55n, 50n, 40n, 30n]);
    assert.equal(b.entries[6].player, A);
    // a tie keeps the earlier score first; a wallet is never listed twice
    const P3 = players[3].getAddress(); // has 30
    await act(players[3], 'post_score', { board, score: 110 });
    b = await readBoard(reader, G, board);
    assert.deepEqual(b.entries.map((e) => e.score), [110n, 110n, 100n, 90n, 80n, 70n, 60n, 55n, 50n, 40n]);
    assert.equal(b.entries[1].player, P3);
    assert.equal(new Set(b.entries.map((e) => e.player)).size, 10);
    // a score below the top 10 is kept as the wallet's best but not listed
    const P1 = players[1].getAddress(); // 10, dropped off
    await act(players[1], 'post_score', { board, score: 20 });
    assert.equal((await readScore(reader, G, board, P1)).score, 20n);
    assert.ok(!(await readBoard(reader, G, board)).entries.some((e) => e.player === P1));
    // boards are separate, and the largest number works
    const max = 2n ** 64n - 1n;
    await act(bob, 'post_score', { board: max, score: max });
    assert.deepEqual((await readBoard(reader, G, max)).entries.map((e) => [e.player, e.score]), [[B, max]]);
    assert.deepEqual((await readBoard(reader, G, 8n)).entries, []);
  });

  await t.test('the owner takes a score off a board; the wallet can post again from zero', async () => {
    const board = 7n;
    const P11 = players[11].getAddress(); // 110, first place
    await assert.rejects(act(alice, 'clear_score', { board, player: P11 }), /Only the game's owner/);
    assert.match(await raw(alice, await buildClearScoreOperations(G, { board, player: P11 })), /not signed by the owner/);
    const r = await act(owner, 'clear_score', { board, player: P11 });
    t.diagnostic(`clear a score used ${r.rcUsed} rc`);
    assert.ok(!r.result.entries.some((e) => e.player === P11));
    // AB-138: the top 10 is refilled from the remaining best scores, in order: P2's 20 came before P1's 20
    assert.deepEqual(r.result.entries.map((e) => e.score), [110n, 100n, 90n, 80n, 70n, 60n, 55n, 50n, 40n, 20n]);
    assert.equal(r.result.entries[9].player, players[2].getAddress());
    assert.deepEqual(await readBoard(reader, G, board), r.result);
    assert.equal((await readScore(reader, G, board, P11)).score, 0n);
    await assert.rejects(act(owner, 'clear_score', { board, player: P11 }), /no score on board 7/);
    assert.match(await raw(owner, await buildClearScoreOperations(G, { board, player: P11 })), /no score on this board/);
    await act(players[11], 'post_score', { board, score: 5 });
    assert.equal((await readScore(reader, G, board, P11)).score, 5n);
    assert.ok(!(await readBoard(reader, G, board)).entries.some((e) => e.player === P11), '5 is below the top 10');
    // a later, higher score still goes in its place, and a second clear refills from the right one again
    await act(players[11], 'post_score', { board, score: 45 });
    assert.deepEqual((await readBoard(reader, G, board)).entries.map((e) => e.score), [110n, 100n, 90n, 80n, 70n, 60n, 55n, 50n, 45n, 40n]);
    const r2 = await act(owner, 'clear_score', { board, player: players[10].getAddress() });
    assert.deepEqual(r2.result.entries.map((e) => [e.player, e.score]).slice(-2), [[players[4].getAddress(), 40n], [players[2].getAddress(), 20n]]);
  });

  await t.test('badges: the owner names 5 to 63 and gives or takes them; streak badges are never given by hand', async () => {
    await assert.rejects(act(alice, 'define_badge', { id: 5, name: 'Baker' }), /Only the game's owner/);
    assert.match(await raw(alice, await buildDefineBadgeOperations(G, { id: 5, name: 'Baker' })), /not signed by the owner/);
    await act(owner, 'define_badge', { id: 5, name: 'Baker' });
    await act(owner, 'define_badge', { id: 63, name: 'Last one' });
    for (const [id, name, why] of [[4, 'x', /5 to 63/], [64, 'x', /5 to 63/], [6, '', /badge name/], [6, 'y'.repeat(31), /badge name/]]) {
      assert.match(await raw(owner, await buildDefineBadgeOperations(G, { id, name })), why, `${id} ${name}`);
    }
    const all = await readBadges(reader, G);
    assert.deepEqual(all.map((x) => x.id), [1, 2, 3, 4, 5, 63]);
    assert.equal(all[0].name, '3-day streak');
    assert.equal(all[3].name, '100-day streak');
    let r = await act(owner, 'set_badge', { player: A, id: 5, on: true });
    assert.deepEqual(badgeIds(r.result.badges), [5]);
    r = await act(owner, 'set_badge', { player: A, id: 63, on: true });
    assert.deepEqual(badgeIds(r.result.badges), [5, 63]);
    await assert.rejects(act(owner, 'set_badge', { player: A, id: 5, on: true }), /already has/);
    await assert.rejects(act(owner, 'set_badge', { player: A, id: 6, on: true }), /Name this badge first/);
    assert.match(await raw(owner, await buildSetBadgeOperations(G, { player: A, id: 6, on: true })), /name this badge first/);
    assert.match(await raw(owner, await buildSetBadgeOperations(G, { player: A, id: 1, on: true })), /streak badges are earned/);
    assert.match(await raw(owner, await buildSetBadgeOperations(G, { player: B, id: 5, on: false })), /does not have/);
    assert.match(await raw(alice, await buildSetBadgeOperations(G, { player: A, id: 63, on: false })), /not signed by the owner/);
    r = await act(owner, 'set_badge', { player: A, id: 5, on: false });
    assert.deepEqual(badgeIds(r.result.badges), [63]);
    // badges given to a wallet that never checked in don't count it as a player
    await act(owner, 'set_badge', { player: carol.getAddress(), id: 5, on: true });
    assert.equal((await readGame(reader, G)).settings.players, 2n);
    assert.equal((await readPlayer(reader, G, carol.getAddress())).checkins, 0n);
  });

  await t.test('no contract can act for a player or the owner (relay)', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const R = key.getAddress();
    const upload = { upload_contract: { contract_id: R, bytecode: utils.encodeBase64url(buildAttackContract('relay')), abi: JSON.stringify(RELAY_ABI) } };
    assert.equal(await raw(key, [upload]), 'ok');
    const relayed = async (inner) => (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: G, entry: inner.call_contract.entry_point, args: inner.call_contract.args }, { onlyOperation: true })).operation;
    assert.equal(await raw(alice, [await relayed(await op(G, 'get_settings'))]), 'ok', 'the relay works for calls that need nobody\'s signature');
    assert.match(await raw(carol, [await relayed((await buildCheckInOperations(G, carol.getAddress()))[0])]), /must call this directly/);
    assert.match(await raw(carol, [await relayed((await buildScoreOperations(G, { board: 1n, player: carol.getAddress(), score: 5n }))[0])]), /must call this directly/);
    assert.match(await raw(owner, [await relayed((await buildDefineBadgeOperations(G, { id: 9, name: 'Relay' }))[0])]), /must call this directly/);
  });

  await t.test('owner hand-over, then owner-posted scores in a second game', async () => {
    await assert.rejects(act(alice, 'propose_owner', { value: A }), /Only the game's owner/);
    await act(owner, 'propose_owner', { value: B });
    await assert.rejects(act(alice, 'accept_owner'), /not offered to this wallet/);
    assert.match(await raw(alice, [await op(G, 'accept_owner')]), /not signed by the offered owner/);
    const r = await act(bob, 'accept_owner');
    assert.equal(r.result.owner, B);
    assert.equal(r.result.pendingOwner, '');
    assert.match(await raw(owner, await buildDefineBadgeOperations(G, { id: 7, name: 'Old owner' })), /not signed by the owner/);
    await act(bob, 'define_badge', { id: 7, name: 'New owner' });
    assert.match(await raw(bob, [await op(G, 'propose_owner', { value: G })]), /not the game itself/);

    const key2 = await chain.newAccount({ koin: '500', token: '0' });
    key2.provider = provider;
    const G2 = key2.getAddress();
    await deployGame({ provider, reader, signer: key2, bytecode, network: 'test', form: { name: 'Checked scores', owner: O, ownerScores: true, maxScore: '100' } });
    assert.equal((await readGame(reader, G2)).settings.ownerScores, true);
    assert.equal((await readGame(reader, G2)).settings.maxScore, 100n);
    await assert.rejects(act(owner, 'post_score', { board: 1, score: 101, player: A }, G2), /highest score \(100\)/);
    assert.match(await raw(owner, await buildScoreOperations(G2, { board: 1n, player: A, score: 101n })), /above this game's highest score/);
    await assert.rejects(act(alice, 'post_score', { board: 1, score: 5 }, G2), /only the owner posts scores/);
    assert.match(await raw(alice, await buildScoreOperations(G2, { board: 1n, player: A, score: 5n })), /not signed by the owner/);
    await act(owner, 'post_score', { board: 1, score: 5, player: A }, G2);
    assert.deepEqual((await readBoard(reader, G2, 1n)).entries.map((e) => [e.player, e.score]), [[A, 5n]]);
    assert.match(await raw(owner, await buildScoreOperations(G2, { board: 1n, player: G2, score: 5n })), /player must be/);
  });

  await t.test('streaks over real days (TEST ONLY 4-second day): grow, earn 3- and 7-day badges, break, best kept', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const S = key.getAddress();
    const ops = await buildDeployOperations(S, buildShortDayGame(), { name: 'Fast days', owner: O, owner_scores: false });
    assert.equal(await raw(key, ops), 'ok');
    assert.equal((await readGame(reader, S)).ok, false, 'the reader never accepts a test build');
    const day = async () => {
      const head = await provider.getHeadInfo();
      return Math.floor(Number(head.head_block_time) / SHORT_DAY_MS);
    };
    // waits for the start of the next short day, so each check-in lands on a new day and none is skipped
    const nextDay = async () => {
      const d = await day();
      while (await day() === d) await sleep(250);
    };
    const checkIn = async () => raw(carol, await buildCheckInOperations(S, carol.getAddress()));
    const me = carol.getAddress();
    let streak = 0;
    let last = -10;
    for (let i = 0; i < 7; i += 1) {
      await nextDay();
      assert.equal(await checkIn(), 'ok', `day ${i + 1}`);
      const p = await readPlayer(reader, S, me);
      // the day the block landed on decides: the next day grows the streak, a later one (a slow block) restarts it
      streak = p.lastDay === last + 1 ? streak + 1 : 1;
      last = p.lastDay;
      assert.equal(p.streak, streak, `day ${i + 1}`);
      assert.equal(badgeIds(p.badges).includes(1), p.bestStreak >= 3);
      assert.equal(badgeIds(p.badges).includes(2), p.bestStreak >= 7);
    }
    const p = await readPlayer(reader, S, me);
    t.diagnostic(`short-day streak reached ${p.streak}, best ${p.bestStreak}, badges ${badgeIds(p.badges)}`);
    assert.ok(p.bestStreak >= 3, 'the streak grew over several days');
    assert.ok(badgeIds(p.badges).includes(1), '3-day streak badge');
    // miss a day: the streak starts again at 1, the best and the badges stay
    await nextDay();
    await nextDay();
    await sleep(200);
    assert.equal(await checkIn(), 'ok');
    const after = await readPlayer(reader, S, me);
    assert.equal(after.streak, 1);
    assert.equal(after.bestStreak, p.bestStreak);
    assert.equal(after.badges, p.badges);
    assert.equal(after.checkins, p.checkins + 1n);
  });
});
