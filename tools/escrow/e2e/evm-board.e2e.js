// A Few Pools' EVM offer board (tools/escrow/evm/OfferBoard.sol, afp-board/1) on a local Hardhat chain. TEST ONLY.
// Every rule, the stackable fee, the library (build, read, rank) against the real contract, gas under the limits,
// and a seeded random run that checks the board against a model after every step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BOARD_SOL, ESCROW_SOL, compile } from '../../cross-chain-swap/evm/build.js';
import { NATIVE, readEvmBalance, selector } from '../../cross-chain-swap/src/evm.js';
import { buildEvmTestContracts } from '../../cross-chain-swap/e2e/build-test-contracts.js';
import { reverted, startEvmChain } from '../../cross-chain-swap/e2e/evm-chain.js';
import { buildEvmCancel, buildEvmMake, escrowDeployData } from '../src/evm-escrow.js';
import { BOARD_GAS, BOARD_KIND, BOARD_SEL, boardDeployData, boardFeeToPay, buildEvmBoardCancel, buildEvmBoardPrune, buildEvmPost, checkEvmBoard, checkEvmListing, rankBoard, readEvmListing, readEvmMyListings, readEvmOpenListings, readEvmReplies } from '../src/evm-board.js';

const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const addrWord = (a) => a.slice(2).toLowerCase().padStart(64, '0');
const USD = 1_000_000n; // USDC has 6 decimals: the minimum listing fee is $1

function rng(seed) {
  let s = BigInt(seed) || 1n;
  return (n) => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return Number((s >> 33n) % BigInt(n));
  };
}

test('EVM offer board (afp-board/1) on a local chain', { timeout: 10 * 60_000 }, async (t) => {
  const evm = await startEvmChain({ port: 18657 });
  t.after(() => evm.stop());
  const built = compile('OfferBoard', BOARD_SOL);
  assert.equal(createHash('sha256').update(Buffer.from(built.runtime.slice(2), 'hex')).digest('hex'),
    readFileSync(new URL('../evm/runtime-board.sha256', import.meta.url), 'utf8').trim(), 'tests run the published build');
  const T = buildEvmTestContracts();
  const [D, A, B, C, FEE] = evm.accounts.map((a) => a.toLowerCase());
  const deploy = async (code) => (await evm.deploy(D, code)).toLowerCase();
  const USDC = await deploy(`${T.FreezableToken}`);
  const USDT = await deploy(T.NoReturnToken);
  const ESCROW = USDT; // any contract stands in for the escrow a listing points to
  const BOARD = await deploy(boardDeployData(built.bytecode, { feeTo: FEE, feeToken: USDC, minFee: USD }));
  const bal = (who) => readEvmBalance(evm.url, USDC, who);
  const now = async () => Number(BigInt((await evm.raw('eth_getBlockByNumber', ['latest', false])).timestamp)) * 1000;
  const fund = async (who, amount, spender = BOARD) => {
    await evm.send(D, { to: USDC, data: `${selector('mint(address,uint256)')}${addrWord(who)}${word(amount)}` });
    await evm.send(who, { to: USDC, data: `${selector('approve(address,uint256)')}${addrWord(spender)}${word(amount)}` });
  };
  const post = async (from, args, { fundIt = true, gas } = {}) => {
    const tx = buildEvmPost(BOARD, { minFee: USD, days: 7, ...args });
    if (fundIt) await fund(from, boardFeeToPay(args.kind, args.fee ?? 0n, USD));
    return evm.send(from, gas ? { ...tx, gas } : tx);
  };
  const count = async () => BigInt(await evm.raw('eth_call', [{ to: BOARD, data: selector('listingCount()') }, 'latest']));

  await t.test('settings are fixed at deploy and checked by the library; bad deploys are refused', async () => {
    const c = await checkEvmBoard(evm.url, BOARD, { feeTo: FEE, feeToken: USDC, minFee: USD, expectChainId: 31337 });
    assert.equal(c.ok, true, c.reason);
    assert.equal(c.template, 'afp-board/1');
    const want = { feeTo: FEE, feeToken: USDC, minFee: USD, expectChainId: 31337 };
    assert.equal((await checkEvmBoard(evm.url, BOARD, { ...want, expectChainId: undefined })).ok, false, 'the page did not say its chain (AB-150)');
    assert.equal((await checkEvmBoard(evm.url, BOARD, { ...want, expectChainId: 8453 })).ok, false, 'a Base page on a node of another chain (AB-150)');
    assert.equal((await checkEvmBoard(evm.url, BOARD, { ...want, feeTo: A })).ok, false, 'another fee wallet');
    assert.equal((await checkEvmBoard(evm.url, BOARD, { ...want, feeToken: USDT })).ok, false, 'another fee token');
    assert.equal((await checkEvmBoard(evm.url, BOARD, { ...want, minFee: 2n * USD })).ok, false, 'another minimum');
    assert.equal((await checkEvmBoard(evm.url, BOARD, {})).ok, false, 'no settings given: refused');
    assert.equal((await checkEvmBoard(evm.url, USDC, want)).ok, false, 'not the board');
    const enc = (to, token, min) => `${built.bytecode}${addrWord(to)}${addrWord(token)}${word(min)}`;
    assert.notEqual(await reverted(evm.deploy(D, enc(NATIVE, USDC, USD))), 'ok', 'no fee wallet');
    assert.notEqual(await reverted(evm.deploy(D, enc(FEE, A, USD))), 'ok', 'fee token not a contract');
    assert.notEqual(await reverted(evm.deploy(D, enc(FEE, USDC, 0n))), 'ok', 'zero minimum');
    assert.notEqual(await reverted(evm.deploy(D, enc(FEE, USDC, 2n ** 255n))), 'ok', 'a minimum that would overflow the cap');
  });

  await t.test('stackable fee: 0 = $1, more is paid and kept, exactly to the fee wallet; outside $1..$1000 refused', async () => {
    const f0 = await bal(FEE);
    await post(A, { kind: BOARD_KIND.crossChain, note: 'give 1 ETH on base, want 3000 USDC' });
    assert.equal(await bal(FEE) - f0, USD);
    await post(B, { kind: BOARD_KIND.crossChain, note: 'offer b', fee: 3n * USD });
    assert.equal(await bal(FEE) - f0, 4n * USD);
    await post(C, { kind: BOARD_KIND.escrow, refContract: ESCROW, refId: 1n, fee: 1000n * USD });
    assert.equal(await bal(FEE) - f0, 1004n * USD);
    assert.equal(await bal(BOARD), 0n, 'the board never holds tokens');
    assert.equal((await readEvmListing(evm.url, BOARD, 2n)).paid, 3n * USD);
    assert.throws(() => boardFeeToPay(1, USD - 1n, USD), /outside/);
    assert.throws(() => boardFeeToPay(1, 1000n * USD + 1n, USD), /outside/);
    // straight to the contract, past the library's checks
    const raw = (fee) => `${selector('post(uint8,address,uint256,string,uint256,uint256)')}${word(2)}${word(0)}${word(0)}${word(192)}${word(7)}${word(fee)}${word(1)}${'61'.padEnd(64, '0')}`;
    await fund(A, 2000n * USD);
    assert.match(await reverted(evm.send(A, { to: BOARD, data: raw(USD - 1n), gas: BOARD_GAS.post })), /reverted/);
    assert.match(await reverted(evm.send(A, { to: BOARD, data: raw(1000n * USD + 1n), gas: BOARD_GAS.post })), /reverted/);
    assert.equal(await reverted(evm.send(A, { to: BOARD, data: raw(2n * USD), gas: BOARD_GAS.post })), 'ok');
    await fund(A, 0n); // reset the allowance
    // no allowance or no money: nothing is listed
    const before = await count();
    assert.notEqual(await reverted(post(B, { kind: BOARD_KIND.crossChain, note: 'x' }, { fundIt: false })), 'ok');
    assert.equal(await count(), before);
  });

  await t.test('messages are free and must answer an open listing; a paid message is refused', async () => {
    const f0 = await bal(FEE);
    assert.equal(await reverted(post(B, { kind: BOARD_KIND.message, refId: 1n, note: 'link' })), 'ok');
    assert.equal(await bal(FEE), f0);
    assert.throws(() => buildEvmPost(BOARD, { kind: 3, refId: 1n, note: 'x', days: 2, fee: 1n }), /free/);
    const paidMsg = `${selector('post(uint8,address,uint256,string,uint256,uint256)')}${word(3)}${word(0)}${word(1)}${word(192)}${word(2)}${word(USD)}${word(1)}${'61'.padEnd(64, '0')}`;
    await fund(B, USD);
    assert.notEqual(await reverted(evm.send(B, { to: BOARD, data: paidMsg, gas: BOARD_GAS.post })), 'ok');
    assert.notEqual(await reverted(post(B, { kind: BOARD_KIND.message, refId: 999n, note: 'x' })), 'ok', 'no listing 999');
  });

  await t.test('rules: days, note size, kinds, refs, 10 open per wallet, a deal listed once, only the lister cancels', async () => {
    assert.throws(() => buildEvmPost(BOARD, { kind: 2, note: 'x', days: 31, minFee: USD }), /1 to 30 days/);
    assert.throws(() => buildEvmPost(BOARD, { kind: 2, note: 'x'.repeat(1001), days: 3, minFee: USD }), /too long/);
    assert.throws(() => buildEvmPost(BOARD, { kind: 2, note: '', days: 3, minFee: USD }), /needs its offer/);
    assert.throws(() => buildEvmPost(BOARD, { kind: 1, refContract: ESCROW, refId: 0n, days: 3, minFee: USD }), /not an escrow deal/);
    assert.throws(() => buildEvmPost(BOARD, { kind: 4, note: 'x', days: 3, minFee: USD }), /Unknown/);
    assert.throws(() => buildEvmPost(BOARD, { kind: 2, note: 'x', days: 3 }), /not known/);
    assert.notEqual(await reverted(post(A, { kind: 1, refContract: A, refId: 1n })), 'ok', 'an escrow that is not a contract');
    assert.equal(await reverted(post(A, { kind: 2, note: 'é'.repeat(500) })), 'ok', '1000 bytes is fine');
    // C has 1 open (deal 1); fill up to 10
    for (let i = 2; i <= 10; i++) await post(C, { kind: 1, refContract: ESCROW, refId: BigInt(i) });
    assert.notEqual(await reverted(post(C, { kind: 1, refContract: ESCROW, refId: 11n })), 'ok', 'an 11th');
    const mine = await readEvmMyListings(evm.url, BOARD, C);
    assert.equal(mine.length, 10);
    assert.notEqual(await reverted(evm.send(A, buildEvmBoardCancel(BOARD, mine[0].id))), 'ok', 'A cancels C\'s');
    assert.equal(await reverted(evm.send(C, buildEvmBoardCancel(BOARD, mine[0].id))), 'ok');
    assert.notEqual(await reverted(evm.send(C, buildEvmBoardCancel(BOARD, mine[0].id))), 'ok', 'twice');
    assert.notEqual(await reverted(evm.send(C, buildEvmBoardCancel(BOARD, 9999n))), 'ok', 'no such listing');
    assert.notEqual(await reverted(post(C, { kind: 1, refContract: ESCROW, refId: 2n })), 'ok', 'deal 2 is listed already');
    assert.equal(await reverted(post(C, { kind: 1, refContract: ESCROW, refId: mine[0].refId })), 'ok', 'the cancelled deal can be listed again');
    await evm.later(8 * 86400); // every 7-day listing expires
    assert.equal((await readEvmMyListings(evm.url, BOARD, C)).length, 0);
    assert.equal(await reverted(post(C, { kind: 1, refContract: ESCROW, refId: 2n })), 'ok', 'expired ones free their slots');
    assert.notEqual(await reverted(post(A, { kind: 3, refId: 1n, note: 'late' })), 'ok', 'a message to an expired listing');
  });

  await t.test('the contract itself refuses what the library would never send (raw transactions)', async () => {
    const str = (text) => { const h = Buffer.from(text).toString('hex'); return `${word(h.length / 2)}${h.padEnd(Math.ceil(h.length / 64) * 64, '0')}`; };
    const rawPost = (kind, ref, refId, note, days, fee) => `${BOARD_SEL.post}${word(kind)}${addrWord(ref)}${word(refId)}${word(192)}${word(days)}${word(fee)}${str(note)}`;
    await fund(B, 10n * USD);
    await post(A, { kind: 2, note: 'target' });
    const target = await count();
    const ok = (data) => reverted(evm.send(B, { to: BOARD, data, gas: BOARD_GAS.post }));
    const refused = async (data, why) => assert.notEqual(await ok(data), 'ok', why);
    await refused(rawPost(2, NATIVE, 0, 'x'.repeat(1001), 7, USD), 'note over 1000 bytes');
    await refused(rawPost(2, NATIVE, 0, 'x', 0, USD), '0 days');
    await refused(rawPost(2, NATIVE, 0, 'x', 31, USD), '31 days');
    await refused(rawPost(0, NATIVE, 0, 'x', 7, USD), 'kind 0');
    await refused(rawPost(4, NATIVE, 0, 'x', 7, USD), 'kind 4');
    await refused(rawPost(2, ESCROW, 0, 'x', 7, USD), 'a cross-chain offer with a refContract');
    await refused(rawPost(2, NATIVE, 3, 'x', 7, USD), 'a cross-chain offer with a refId');
    await refused(rawPost(2, NATIVE, 0, '', 7, USD), 'a cross-chain offer with no terms');
    await refused(rawPost(1, BOARD, 1, '', 7, USD), 'an escrow deal on the board itself');
    await refused(rawPost(1, ESCROW, 0, '', 7, USD), 'deal number 0');
    await refused(rawPost(3, ESCROW, target, 'x', 2, 0), 'a message with a refContract');
    await refused(rawPost(3, NATIVE, target, '', 2, 0), 'an empty message');
    await refused(rawPost(3, NATIVE, 0, 'x', 2, 0), 'a message that answers nothing (refId 0)');
    const f0 = await bal(FEE);
    assert.equal(await ok(rawPost(2, NATIVE, 0, 'fee 0', 7, 0)), 'ok', 'a paid post sending fee 0...');
    assert.equal(await bal(FEE) - f0, USD, '...pays the minimum');
    assert.equal((await readEvmListing(evm.url, BOARD, await count())).paid, USD);
    assert.equal(await reverted(evm.send(A, buildEvmBoardCancel(BOARD, target))), 'ok');
    await refused(rawPost(3, NATIVE, target, 'x', 2, 0), 'a message to a cancelled listing');
    assert.equal(await ok(rawPost(2, NATIVE, 0, 'x'.repeat(1000), 7, USD)), 'ok', 'and the same post within the rules goes through');
  });

  // the ids in an open list, read raw from the contract
  const openIds = async (data) => {
    const h = (await evm.raw('eth_call', [{ to: BOARD, data }, 'latest'])).slice(2);
    const n = Number(BigInt(`0x${h.slice(64, 128)}`));
    const ids = [];
    for (let i = 0; i < n; i++) { const off = Number(BigInt(`0x${h.slice(128 + 64 * i, 192 + 64 * i)}`)); ids.push(BigInt(`0x${h.slice(128 + 2 * off, 192 + 2 * off)}`)); }
    return ids;
  };
  const openCount = async () => BigInt(await evm.raw('eth_call', [{ to: BOARD, data: BOARD_SEL.openCount }, 'latest']));

  await t.test('AB-104: free messages never mix with paid listings; cancelled ones leave at once; at most 3 per wallet on one listing', async () => {
    await post(B, { kind: 2, note: 'paid and old', fee: 2n * USD });
    const paid = await count();
    const spammers = evm.accounts.slice(5, 20).map((a) => a.toLowerCase()); // 15 wallets, 3 messages each
    for (let i = 0; i < 45; i++) {
      const who = spammers[i % spammers.length];
      await post(who, { kind: 3, refId: paid, note: `spam ${i}`, days: 1 });
      if (i % 3 === 0) await evm.send(who, buildEvmBoardCancel(BOARD, await count())); // cancelled at once
    }
    assert.match(await reverted(post(spammers[1], { kind: 3, refId: paid, note: 'a fourth', days: 1 })), /at most 3 open messages/);
    const nowMs = await now();
    const open = await readEvmOpenListings(evm.url, BOARD, { nowMs, pages: 1 });
    assert.ok(open.some((l) => l.id === paid), 'the paid listing is on the first page');
    assert.ok(open.every((l) => l.kind !== 3), 'no messages among the listings');
    const replies = await readEvmReplies(evm.url, BOARD, paid, { nowMs });
    assert.equal(replies.length, 30, 'the 30 messages not cancelled');
    assert.equal(replies[0].note, 'spam 44', 'newest first');
    assert.equal(BigInt(await evm.raw('eth_call', [{ to: BOARD, data: `${BOARD_SEL.openReplyCount}${word(paid)}` }, 'latest'])), 30n, 'cancelled messages left the list');
  });

  await t.test('expired messages leave their listing\'s list as new messages come (each message sweeps 3 earlier ones)', async () => {
    await post(C, { kind: 2, note: 'answer me', days: 30 });
    const target = await count();
    const senders = evm.accounts.slice(5, 8).map((a) => a.toLowerCase());
    for (let i = 0; i < 9; i++) await post(senders[i % 3], { kind: 3, refId: target, note: `old ${i}`, days: 1 });
    const replyCount = async () => BigInt(await evm.raw('eth_call', [{ to: BOARD, data: `${BOARD_SEL.openReplyCount}${word(target)}` }, 'latest']));
    assert.equal(await replyCount(), 9n);
    await evm.later(2 * 86400);
    // each new message checks 3 entries of the list (open ones are stepped over): within 6 new messages every expired
    // one is gone, with nobody calling prune
    const fresh = evm.accounts.slice(8, 14).map((a) => a.toLowerCase());
    let sent = 0;
    while (sent < 6 && await replyCount() !== BigInt(sent)) await post(fresh[sent], { kind: 3, refId: target, note: `new ${sent++}`, days: 2 });
    assert.equal(await replyCount(), BigInt(sent), `the 9 expired messages were swept out by ${sent} new ones`);
    assert.ok(sent >= 3 && sent <= 6);
    const r = await readEvmReplies(evm.url, BOARD, target, { nowMs: await now(), details: true });
    assert.equal(r.list.length, sent);
    assert.ok(r.list.every((l) => l.note.startsWith('new')));
    assert.equal(r.complete, true);
  });

  await t.test('AB-103: cancelled or expired paid spam can never push open listings out of view', async () => {
    await post(C, { kind: 2, note: 'the real offer', fee: USD });
    const real = await count();
    const spammers = evm.accounts.slice(5, 20).map((a) => a.toLowerCase());
    const before = await openCount();
    for (let i = 0; i < 60; i++) {
      const who = spammers[i % spammers.length];
      await post(who, { kind: 2, note: `spam ${i}`, days: 1 });
      await evm.send(who, buildEvmBoardCancel(BOARD, await count()));
    }
    assert.equal(await openCount(), before, 'every cancelled listing left the open list');
    const nowMs = await now();
    const first = await readEvmOpenListings(evm.url, BOARD, { nowMs, pages: 1 });
    assert.ok(first.some((l) => l.id === real), 'the real offer is still on the first page');
    // expired ones: they leave when anyone prunes them (or a post sweeps past them)
    for (let i = 0; i < 5; i++) await post(spammers[i], { kind: 2, note: `short ${i}`, days: 1 });
    await evm.later(2 * 86400);
    const r = await readEvmOpenListings(evm.url, BOARD, { nowMs: await now(), details: true });
    assert.ok(r.stale.length >= 5, 'the expired ones are reported for prune');
    const n = await openCount();
    await evm.send(D, buildEvmBoardPrune(BOARD, r.stale.slice(0, 50)));
    assert.equal(await openCount(), n - BigInt(Math.min(r.stale.length, 50)), 'prune took exactly the closed ones out');
    // prune leaves open ones alone
    const keep = await openCount();
    const live = (await readEvmOpenListings(evm.url, BOARD, { nowMs: await now() })).map((l) => l.id);
    if (live.length) {
      await evm.send(D, buildEvmBoardPrune(BOARD, live.slice(0, 50)));
      assert.equal(await openCount(), keep);
    }
  });

  await t.test('paging the open list: skip into it, past the end, limit 0, at most 50', async () => {
    const total = await openCount();
    const page = (skip, limit) => openIds(`${BOARD_SEL.getOpenListings}${word(skip)}${word(limit)}`);
    const all = await page(0, 50);
    assert.equal(BigInt(all.length), total < 50n ? total : 50n);
    assert.deepEqual(await page(3, 4), all.slice(3, 7), 'skip 3, take 4');
    assert.deepEqual(await page(Number(total), 10), [], 'skip to the end');
    assert.deepEqual(await page(Number(total) + 5, 10), [], 'skip past the end');
    assert.deepEqual(await page(0, 0), [], 'limit 0');
    await assert.rejects(evm.raw('eth_call', [{ to: BOARD, data: `${BOARD_SEL.getOpenListings}${word(0)}${word(51)}` }, 'latest']), /at most 50/);
  });

  await t.test('the library reads and ranks: highest paid first, equal ones oldest first; notes come back as text', async () => {
    const ids = [];
    for (const [who, fee, note] of [[A, USD, 'one'], [B, 2n * USD, 'two'], [A, USD, '<b>three</b>'], [B, 5n * USD, 'four']]) {
      await post(who, { kind: 2, note, fee });
      ids.push(await count());
    }
    const open = await readEvmOpenListings(evm.url, BOARD, { kind: 2, nowMs: await now() });
    const ranked = rankBoard(open).filter((l) => ids.includes(l.id)).map((l) => l.note);
    assert.deepEqual(ranked, ['four', 'two', 'one', '<b>three</b>']);
    const l = await readEvmListing(evm.url, BOARD, ids[2]);
    assert.equal(l.lister.toLowerCase(), A);
    assert.equal(l.refContract, '');
    assert.equal(await readEvmListing(evm.url, BOARD, 99999n), null);
  });

  // each worst case is sent with only 70% of the library's gas limit and must still go through (gas before storage
  // refunds is what a limit has to cover, so this proves the margin; the rest is room for a token proxy like USDC)
  const at70 = (limit) => `0x${((BigInt(limit) * 7n) / 10n).toString(16)}`;
  const under = async (sending, what) => assert.equal(await reverted(sending), 'ok', `${what} within 70% of its gas limit`);

  await t.test('gas: prune of 50 closed listings stays well under its limit', async () => {
    const wallets = evm.accounts.slice(5, 15).map((a) => a.toLowerCase());
    const ids = [];
    for (let i = 0; i < 50; i++) {
      await post(wallets[i % 10], { kind: 2, note: `old ${i}`, days: 1 });
      ids.push(await count());
    }
    await evm.later(2 * 86400);
    const n = await openCount();
    await under(evm.send(D, { ...buildEvmBoardPrune(BOARD, ids), gas: at70(BOARD_GAS.prune) }), 'prune of 50');
    assert.equal(await openCount(), n - 50n, 'all 50 left the open list');
  });

  await t.test('gas: cancel with nine expired entries to clean up stays well under its limit', async () => {
    const W = evm.accounts[19].toLowerCase();
    await post(A, { kind: 2, note: 'target', days: 7 });
    const target = await count();
    for (let i = 0; i < 6; i++) await post(W, { kind: 2, note: 'x', days: 1 });
    for (let i = 0; i < 3; i++) await post(W, { kind: 3, refId: target, note: 'm', days: 1 });
    await post(W, { kind: 2, note: 'keep', days: 7 });
    const keep = await count();
    await evm.later(2 * 86400);
    await under(evm.send(W, { ...buildEvmBoardCancel(BOARD, keep), gas: at70(BOARD_GAS.cancel) }), 'cancel');
    assert.equal((await readEvmMyListings(evm.url, BOARD, W)).length, 0);
  });

  await t.test('gas: a full-size post with ten old messages to clean and three listings swept stays well under its limit', async () => {
    await evm.later(31 * 86400); // everything on the board so far has expired, so the sweep below drops all 3 it checks
    const W = evm.accounts[18].toLowerCase();
    const targets = [];
    for (let i = 0; i < 10; i++) { await post(evm.accounts[6 + i].toLowerCase(), { kind: 2, note: `target ${i}`, days: 1 }); targets.push(await count()); }
    // W's 10 old entries are messages on 10 separate lists (the costliest clean-up, and out of the sweep's reach)
    for (let i = 0; i < 10; i++) await post(W, { kind: 3, refId: targets[i], note: 'm'.repeat(1000), days: 1 });
    assert.equal((await readEvmMyListings(evm.url, BOARD, W)).length, 10);
    await evm.later(2 * 86400);
    const before = await openCount();
    assert.ok(before >= 3n);
    await under(post(W, { kind: 2, note: 'é'.repeat(500), fee: 999n * USD }, { gas: at70(BOARD_GAS.post) }), 'post');
    assert.equal((await readEvmMyListings(evm.url, BOARD, W)).length, 1, 'all 10 old messages were cleaned up');
    assert.equal(await openCount(), before - 3n + 1n, '3 expired listings were swept, 1 new');
    for (const id of targets) assert.equal(BigInt(await evm.raw('eth_call', [{ to: BOARD, data: `${BOARD_SEL.openReplyCount}${word(id)}` }, 'latest'])), 0n, `message list of ${id} is empty`);
  });

  await t.test('AB-109: a deal listing counts only when its lister is the deal\'s maker and the deal is open', async () => {
    const esc = compile('EscrowFee', ESCROW_SOL);
    const E = await deploy(escrowDeployData(esc.bytecode, FEE));
    const deal = async (days) => {
      await evm.send(D, { to: USDC, data: `${selector('mint(address,uint256)')}${addrWord(B)}${word(5n * USD)}` });
      await evm.send(B, { to: USDC, data: `${selector('approve(address,uint256)')}${addrWord(E)}${word(5n * USD)}` });
      const t0 = await now();
      await evm.send(B, buildEvmMake(E, { sellToken: USDC, sellAmount: 5n * USD, wantToken: NATIVE, wantAmount: 10n ** 15n, taker: null, deadlineMs: t0 + days * 86400_000, nowMs: t0, template: 'afp-escrow-fee/3' }));
      return BigInt(await evm.raw('eth_call', [{ to: E, data: selector('dealCount()') }, 'latest']));
    };
    const id = await deal(3);
    await post(B, { kind: 1, refContract: E, refId: id });
    const byMaker = await readEvmListing(evm.url, BOARD, await count());
    await post(C, { kind: 1, refContract: E, refId: id });
    const byOther = await readEvmListing(evm.url, BOARD, await count());
    const opts = { feeTo: FEE, expectChainId: 31337, nowMs: await now() };
    const good = await checkEvmListing(evm.url, byMaker, opts);
    assert.equal(good.ok, true, good.reason);
    assert.match((await checkEvmListing(evm.url, byOther, opts)).reason, /not posted by the deal's maker/);
    assert.match((await checkEvmListing(evm.url, byMaker, { ...opts, feeTo: A })).reason, /does not check out/, 'an escrow that pays another fee wallet');
    const fake = { ...byMaker, refContract: USDT };
    assert.match((await checkEvmListing(evm.url, fake, opts)).reason, /does not check out/, 'not the escrow code');
    assert.match((await checkEvmListing(evm.url, byMaker, { ...opts, nowMs: opts.nowMs + 4 * 86400_000 })).reason, /no longer open/, 'past its deadline');
    await evm.send(B, buildEvmCancel(E, id));
    assert.match((await checkEvmListing(evm.url, byMaker, { ...opts, nowMs: await now() })).reason, /no longer open/, 'cancelled');
    await assert.rejects(checkEvmListing(evm.url, byMaker, { feeTo: FEE }), /chain time/);
  });

  await t.test('random run: the board matches a model after every step', async () => {
    const seed = Number(process.env.FUZZ_SEED ?? 20261208);
    const steps = Number(process.env.FUZZ_STEPS ?? 150);
    const r = rng(seed);
    const who = [A, B, C];
    const model = new Map(); // id -> { lister, kind, ref, refId, expiresMs, cancelled, paid }
    // the model starts from every listing and message on the board so far
    for (let id = 1n; id <= await count(); id++) {
      const l = await readEvmListing(evm.url, BOARD, id);
      model.set(id, { lister: l.lister.toLowerCase(), kind: l.kind, ref: l.refContract.toLowerCase(), refId: l.refId, expiresMs: l.expiresMs, cancelled: l.cancelled, paid: l.paid });
    }
    const openOf = (a, t) => [...model.values()].filter((m) => m.lister === a && !m.cancelled && t < m.expiresMs);
    let fees = await bal(FEE);
    for (let step = 0; step < steps; step++) {
      // each transaction lands in its own block at least 1 second after the latest: judge open/closed at that time
      let t = (await now()) + 1000;
      const roll = r(10);
      const me = who[r(3)];
      if (roll < 6) {
        const kind = 1 + r(3);
        const fee = r(4) === 0 ? 0n : USD + BigInt(r(5000)) * 10_000n;
        const refId = kind === 1 ? BigInt(1 + r(5)) : kind === 3 ? BigInt(r(Number(await count()) + 2)) : 0n;
        const days = 1 + r(5);
        await fund(me, kind === 3 ? 0n : boardFeeToPay(kind, fee, USD)); // fund first: these blocks move the clock
        t = (await now()) + 1000;
        const target = model.get(refId);
        let ok = openOf(me, t).length < 10;
        if (kind === 1) ok &&= !openOf(me, t).some((m) => m.kind === 1 && m.ref === ESCROW && m.refId === refId);
        if (kind === 3) ok &&= Boolean(target) && !target.cancelled && t < target.expiresMs && openOf(me, t).filter((m) => m.kind === 3 && m.refId === refId).length < 3;
        const args = { kind, refContract: kind === 1 ? ESCROW : NATIVE, refId, note: kind === 1 ? '' : `n${step}`, days, fee: kind === 3 ? 0n : fee };
        const res = await reverted(post(me, args, { fundIt: false }));
        assert.equal(res === 'ok', ok, `step ${step} (seed ${seed}): post ${JSON.stringify({ kind, refId: String(refId) })} -> ${res}`);
        if (ok) {
          const id = await count();
          const l = await readEvmListing(evm.url, BOARD, id);
          const pay = kind === 3 ? 0n : boardFeeToPay(kind, fee, USD);
          assert.equal(l.paid, pay, `step ${step}: paid`);
          fees += pay;
          model.set(id, { lister: me, kind, ref: kind === 1 ? ESCROW : '', refId, expiresMs: l.expiresMs, cancelled: false, paid: pay });
        }
      } else if (roll < 8 && model.size) {
        const ids = [...model.keys()];
        const id = ids[r(ids.length)];
        const m = model.get(id);
        const ok = !m.cancelled && m.lister === me;
        const res = await reverted(evm.send(me, buildEvmBoardCancel(BOARD, id)));
        assert.equal(res === 'ok', ok, `step ${step} (seed ${seed}): cancel ${id} -> ${res}`);
        if (ok) m.cancelled = true;
      } else {
        await evm.later(r(3) * 86400 + r(3600));
      }
      assert.equal(await bal(FEE), fees, `step ${step}: fee wallet got exactly the fees`);
      assert.equal(await bal(BOARD), 0n);
      if (step % 10 === 0) {
        const t2 = await now();
        for (const a of who) assert.equal((await readEvmMyListings(evm.url, BOARD, a)).length, openOf(a, t2).length, `step ${step}: open listings of ${a}`);
        // the open list holds every open paid listing and nothing cancelled (expired ones may wait for a sweep)
        const readAll = async (countData, pageData) => {
          const n = BigInt(await evm.raw('eth_call', [{ to: BOARD, data: countData }, 'latest']));
          const ids = [];
          for (let skip = 0n; skip < n; skip += 50n) ids.push(...await openIds(pageData(skip)));
          assert.equal(BigInt(ids.length), n, `step ${step}: the count matches the entries`);
          assert.equal(new Set(ids).size, ids.length, `step ${step}: no entry twice in a list`);
          return new Set(ids);
        };
        const inList = await readAll(BOARD_SEL.openCount, (skip) => `${BOARD_SEL.getOpenListings}${word(skip)}${word(50)}`);
        for (const [id, m] of model) {
          if (m.kind !== 3 && !m.cancelled && t2 < m.expiresMs) assert.ok(inList.has(id), `step ${step}: open listing ${id} is in the open list`);
          if (m.cancelled || m.kind === 3) assert.ok(!inList.has(id), `step ${step}: ${id} is not in the open list`);
        }
        // each entry's message list: every open message that answers it, nothing cancelled, nothing else
        for (const ref of model.keys()) {
          const replies = await readAll(`${BOARD_SEL.openReplyCount}${word(ref)}`, (skip) => `${BOARD_SEL.getOpenReplies}${word(ref)}${word(skip)}${word(50)}`);
          for (const [id, m] of model) {
            const answers = m.kind === 3 && m.refId === ref;
            if (answers && !m.cancelled && t2 < m.expiresMs) assert.ok(replies.has(id), `step ${step}: open message ${id} is on ${ref}`);
            if (!answers || m.cancelled) assert.ok(!replies.has(id), `step ${step}: ${id} is not on ${ref}`);
          }
        }
      }
    }
  });
});
