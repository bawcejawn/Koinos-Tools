// The Big Dig token on a real local chain in Docker: set-up, the release curve over 25 years, lists of finds signed by
// 3 of 5 checkers, claims, spending, and every attack we could think of. Never touches mainnet.
// Run it with: npm run test:dig-game   (needs Docker; builds the contract first)
// Keys: every account is made at random when the test runs, memory only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain } from '../../local-chain/src/index.js';
import { DIG_TOKEN_ABI } from '../src/abi.js';
import { balanceOf, burnOperation, claimOperation, commitOperation, deployOperations, lastLocked, op, postOperation, readToken } from '../src/chain.js';
import { SUPPLY, allowedAfter } from '../src/curve.js';
import { buildTree, changeText, postText, signedBy, spendText } from '../src/finds.js';

const YEAR = 365 * 86_400_000;
const bytecode = readFileSync(new URL('../contract/build/dig-token.wasm', import.meta.url));

test('the token on a local chain', { timeout: 15 * 60_000 }, async (t) => {
  assert.equal(createHash('sha256').update(bytecode).digest('hex'), readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim());
  const runDir = mkdtempSync(join(tmpdir(), 'dig-token-'));
  const chain = new LocalChain({ runDir, project: 'koinos-tools-dig-token-test', rpcPort: 8632, timeOffsetMs: -30 * YEAR });
  t.after(async () => { await chain.stop().catch(() => {}); rmSync(runDir, { recursive: true, force: true }); });
  await chain.start();
  const { provider } = chain;
  const chainId = await provider.getChainId();
  const account = async (koin = '2000') => { const a = await chain.newAccount({ koin, token: '0' }); a.provider = provider; return a; };
  const raw = async (signers, operations, header = {}) => {
    const list = [signers].flat();
    try {
      const payer = list[0].getAddress();
      let tx = await Transaction.prepareTransaction({ header: { payer, rc_limit: '2000000000', ...header }, operations: await Promise.all(operations) }, provider, payer);
      for (const s of list) tx = await s.signTransaction(tx);
      const { receipt } = await provider.sendTransaction(tx);
      if (receipt?.reverted) return `reverted: ${(receipt.logs ?? []).join('; ')}`;
      await provider.wait(tx.id, 'byBlock', 60_000);
      return 'ok';
    } catch (e) { return String(e.message); }
  };
  const key = await account();
  const T = key.getAddress();
  const [game, alice, bob, eve] = await Promise.all([account(), account(), account(), account()]);
  const [A, B, E] = [alice, bob, eve].map((s) => s.getAddress());
  const checkers = Array.from({ length: 5 }, () => new Signer({ privateKey: randomBytes(32) }));
  const names = checkers.map((c) => c.getAddress());
  const setup = { name: 'Big Dig test', symbol: 'DIGT', checkers: names, threshold: 3 };
  const where = (post, contract = T, id = chainId) => ({ chainId: id, contract, post });
  const sign = (text, who = checkers.slice(0, 3)) => Promise.all(who.map((c) => c.signHash(text)));
  const post = async (n, tree, who, w = where(n)) => raw(game, [postOperation(T, { post: n, ...tree }, await sign(postText(w, tree), who))]);
  const state = () => readToken(provider, T);

  await t.test('set-up: refused with bad checkers, without the key, or with a safety switch off; then sealed', async () => {
    for (const [bad, why] of [
      [{ checkers: [], threshold: 1 }, /1 to 9 checkers/], [{ threshold: 2 }, /more than half/], [{ threshold: 6 }, /more than half/],
      [{ checkers: [names[0], names[0], names[1]], threshold: 2 }, /listed twice/], [{ name: '' }, /name/], [{ symbol: 'x'.repeat(11) }, /symbol/],
    ]) {
      const k = await account();
      assert.match(await raw(k, await deployOperations(k.getAddress(), bytecode, { ...setup, ...bad })), why, JSON.stringify(bad));
    }
    const open = await account();
    const ops = await deployOperations(open.getAddress(), bytecode, setup);
    ops[0].upload_contract.authorizes_upload_contract = false;
    assert.match(await raw(open, ops), /all three/);
    const bare = await account();
    assert.equal(await raw(bare, [(await deployOperations(bare.getAddress(), bytecode, setup))[0]]), 'ok');
    assert.match(await raw(eve, [op(bare.getAddress(), 'initialize', setup)]), /own signature/);
    assert.match(await raw(eve, [op(bare.getAddress(), 'burn', { from: E, value: '1' })]), /not set up/);

    assert.equal(await raw(key, await deployOperations(T, bytecode, setup)), 'ok');
    assert.match(await raw(eve, [op(T, 'initialize', setup)]), /already set up/);
    assert.match(await raw(key, await deployOperations(T, bytecode, setup)), /authoriz/);
    assert.match(await raw(eve, [(await deployOperations(T, bytecode, setup))[0]]), /authoriz/);
    const s = await state();
    assert.deepEqual([s.name, s.symbol, s.checkers, s.threshold, s.posts, s.found], ['Big Dig test', 'DIGT', names, 3, 0, 0n]);
  });

  await t.test('there is no way to send, sell or approve: no such call exists', async () => {
    for (const fn of ['transfer', 'approve', 'mint']) {
      const c = new Contract({ id: T, abi: utils.tokenAbi, provider });
      if (!c.functions[fn]) continue;
      const args = fn === 'transfer' ? { from: A, to: B, value: '1' } : fn === 'mint' ? { to: A, value: '1' } : { owner: A, spender: B, value: '1' };
      const { operation } = await c.functions[fn](args, { onlyOperation: true });
      assert.notEqual(await raw(alice, [operation]), 'ok', fn);
    }
    for (const m of Object.keys(DIG_TOKEN_ABI.methods)) assert.doesNotMatch(m, /transfer|approve|allow|mint|owner$/);
  });

  await t.test('lists: 3 of 5 checkers, in order, never above the curve, never replayed', async () => {
    await chain.skipTime(30 * 86_400_000);
    const tree = buildTree(T, new Map([[A, 5_000_000_000n], [B, 7n], [E, 100n]]));
    assert.match(await post(1, tree, checkers.slice(0, 2)), /signed by 2 checkers, 3 needed/);
    assert.match(await post(1, tree, [checkers[0], checkers[0], checkers[0]]), /signed by 1 checkers/);
    assert.match(await post(1, tree, [checkers[0], checkers[1], new Signer({ privateKey: randomBytes(32) })]), /signed by 2/);
    assert.match(await post(1, tree, checkers.slice(0, 3), where(1, B)), /signed by 0/);
    assert.match(await post(1, tree, checkers.slice(0, 3), where(1, T, utils.encodeBase64url(Buffer.concat([Buffer.from([18, 32]), randomBytes(32)])))), /signed by 0/);
    assert.match(await post(1, tree, checkers.slice(0, 3), where(2)), /signed by 0/);
    assert.match(await post(2, tree), /next list is number 1/);
    const over = { root: tree.root, total: (await state()).allowed + 10_000_000_000_000n };
    assert.match(await post(1, over, checkers), /above the release curve/, 'even when all five sign');
    assert.equal(await post(1, tree), 'ok');
    assert.match(await post(1, tree), /next list is number 2/);
    assert.match(await post(2, { root: tree.root, total: tree.total - 1n }), /never go down/);
    assert.equal((await state()).found, 5_000_000_107n);
  });

  await t.test('claims: only the listed amount, only to that player, once; anyone may send it', async () => {
    const tree = buildTree(T, new Map([[A, 5_000_000_000n], [B, 7n], [E, 100n]]));
    const a = tree.proofOf(A);
    assert.match(await raw(eve, [claimOperation(T, E, a)]), /not in the newest list/);
    assert.match(await raw(eve, [claimOperation(T, E, { found: 101n, proof: tree.proofOf(E).proof })]), /not in the newest list/);
    assert.match(await raw(eve, [claimOperation(T, E, { found: 100n, proof: '' })]), /not in the newest list/);
    assert.match(await raw(eve, [claimOperation(T, E, { found: 100n, proof: 'ab' })]), /bad proof/);
    assert.equal(await raw(game, [claimOperation(T, A, a)]), 'ok');
    assert.deepEqual(await balanceOf(provider, T, A), { balance: 5_000_000_000n, moved: 5_000_000_000n, spends: 0, last: { units: '0', item: 0 } });
    assert.match(await raw(game, [claimOperation(T, A, a)]), /nothing new/);
    // the next list holds running totals: only the difference is new, and an old proof no longer works
    const next = buildTree(T, new Map([[A, 5_000_000_050n], [B, 7n], [E, 100n]]));
    assert.equal(await post(2, next), 'ok');
    assert.match(await raw(game, [claimOperation(T, B, tree.proofOf(B))]), /not in the newest list/);
    assert.equal(await raw(eve, [claimOperation(T, A, next.proofOf(A)), claimOperation(T, B, next.proofOf(B))]), 'ok');
    assert.equal((await balanceOf(provider, T, A)).balance, 5_000_000_050n);
    assert.equal((await balanceOf(provider, T, B)).balance, 7n);
  });

  await t.test('a list whose lines add up to more than its total still can\'t mint more than the total', async () => {
    const lie = buildTree(T, new Map([[E, 900_000_000_000n], [A, 5_000_000_050n]]));
    const s = await state();
    assert.equal(await post(3, { root: lie.root, total: s.found + 10n }), 'ok');
    assert.match(await raw(eve, [claimOperation(T, E, lie.proofOf(E))]), /more than was found/);
    const honest = buildTree(T, new Map([[A, 5_000_000_050n], [B, 7n], [E, 110n]]));
    assert.equal(await post(4, honest), 'ok');
    assert.equal(await raw(eve, [claimOperation(T, E, honest.proofOf(E))]), 'ok');
  });

  await t.test('spending burns for good, only by the player', async () => {
    const now = Number((await provider.getHeadInfo()).head_block_time);
    const spend = async (o = {}, signer = alice, at = {}) => {
      const v = { from: A, units: 50n, item: 1, spend: 1, until: now + 600_000, ...o };
      return { ...v, signature: await signer.signHash(spendText({ chainId, contract: T, ...at }, v)) };
    };
    const burn = (v) => raw(game, [burnOperation(T, v)]);
    const good = await spend();
    assert.match(await burn(await spend({}, eve)), /not signed by the player/);
    for (const change of [{ units: 51n }, { item: 2 }, { from: B }, { signature: new Uint8Array(65) }, { signature: good.signature.slice(0, 64) }]) assert.match(await burn({ ...good, ...change }), /not signed by the player|recover|signature/, JSON.stringify(Object.keys(change)));
    assert.match(await burn(await spend({}, alice, { contract: B })), /not signed by the player/, 'signed for another token');
    assert.match(await burn(await spend({}, alice, { chainId: utils.encodeBase64url(randomBytes(34)) })), /not signed by the player/, 'signed for another chain');
    assert.match(await burn(await spend({ spend: 2 })), /next spend is number 1/);
    assert.match(await burn(await spend({ units: 5_000_000_051n })), /not enough/);
    assert.match(await burn(await spend({ units: 0n })), /more than 0/);
    assert.match(await burn(await spend({ until: now - 60_000 })), /too old/);
    // the twin of a good signature (n - s): the chain takes some and refuses most; whichever, the two together work once
    const twin = Buffer.from(good.signature);
    const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    twin.write((N - BigInt(`0x${twin.subarray(33).toString('hex')}`)).toString(16).padStart(64, '0'), 33, 'hex');
    twin[0] = twin[0] === 31 ? 32 : 31;
    assert.equal(signedBy(A, spendText({ chainId, contract: T }, good), twin), false);
    const first = await burn({ ...good, signature: twin });
    if (first !== 'ok') {
      assert.match(first, /canonical/);
      assert.equal(await burn(good), 'ok', 'anyone may send it and pay');
    }
    assert.match(await burn(good), /next spend is number 2/, 'once');
    assert.deepEqual((await balanceOf(provider, T, A)).last, { units: '50', item: 1 });
    const s = await state();
    assert.deepEqual([(await balanceOf(provider, T, A)).balance, s.burned], [5_000_000_000n, 50n]);
    // spent tokens can't be moved to the wallet a second time
    const list = buildTree(T, new Map([[A, 5_000_000_050n], [B, 7n], [E, 110n]]));
    assert.match(await raw(game, [claimOperation(T, A, list.proofOf(A))]), /nothing new/);
  });

  await t.test('checkers replace a lost key together; the old set stops counting', async () => {
    const fresh = Array.from({ length: 3 }, () => new Signer({ privateKey: randomBytes(32) }));
    const change = { checkers: fresh.map((c) => c.getAddress()), threshold: 2 };
    const send = async (sigs, c = change) => raw(eve, [op(T, 'change_checkers', { post: '5', ...c, signatures: sigs.map((s) => ({ value: utils.encodeBase64url(s) })) })]);
    const text = changeText(where(5), change);
    assert.match(await send(await sign(text, checkers.slice(0, 2))), /3 needed/);
    assert.match(await send(await sign(text), { ...change, checkers: [E, names[0], names[1]] }), /3 needed/);
    assert.equal(await send(await sign(text)), 'ok');
    const list = buildTree(T, new Map([[A, 5_000_000_060n], [B, 7n], [E, 110n]]));
    assert.match(await post(6, list, checkers), /signed by 0/);
    assert.equal(await post(6, list, fresh.slice(1)), 'ok');
  });

  await t.test('a round is locked once, in order, only by the wallet itself', async () => {
    const root = 'ab'.repeat(32);
    assert.match(await raw(eve, [commitOperation(T, game.getAddress(), 1, root)]), /must call|not signed|authoriz/);
    assert.match(await raw(game, [commitOperation(T, game.getAddress(), 2, root)]), /next round is number 1/);
    assert.match(await raw(game, [commitOperation(T, game.getAddress(), 1, 'abcd')]), /32 bytes/);
    assert.equal(await raw(game, [commitOperation(T, game.getAddress(), 1, root)]), 'ok');
    assert.match(await raw(game, [commitOperation(T, game.getAddress(), 1, 'cd'.repeat(32))]), /next round is number 2/);
    assert.equal(await raw(eve, [commitOperation(T, E, 1, 'cd'.repeat(32))]), 'ok', 'another wallet has its own numbers');
    const c = await lastLocked(provider, T, game.getAddress());
    assert.deepEqual([c.round, c.root], [1, root]);
  });

  await t.test('the curve on the chain is the curve in the game, over 29 years, and stays under a billion', async () => {
    let last = 0n;
    for (let i = 0; i < 40; i += 1) {
      await chain.skipTime(Math.floor(29 * YEAR / 41) + i);
      await chain.pauseBlocks();
      const s = await state();
      const { head_block_time: at } = await provider.getHeadInfo();
      chain.resumeBlocks();
      assert.equal(s.allowed, allowedAfter(Number(at) - s.startMs), `step ${i}`);
      assert.ok(s.allowed > last && s.allowed < SUPPLY);
      last = s.allowed;
    }
    assert.ok(last > (SUPPLY * 97n) / 100n);
  });
});
