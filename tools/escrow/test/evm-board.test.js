// A Few Pools' EVM offer board library (src/evm-board.js): the accepted build, the post it builds (with the stackable
// fee), decoding listings, and the board order. The contract itself runs in e2e/evm-board.e2e.js on a local chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BOARD_DEPLOYMENTS, BOARD_RUNTIME, BOARD_SEL, boardDeployData, boardFeeToPay, boardIsOpen, buildEvmBoardCancel, buildEvmBoardPrune, buildEvmPost, checkEvmBoard, rankBoard, readEvmListing, readEvmMyListings, readEvmOpenListings, readEvmReplies,
} from '../src/evm-board.js';
import { selector } from '../../cross-chain-swap/src/evm.js';

const BOARD = '0x1111111111111111111111111111111111111111';
const ESC = '0x2222222222222222222222222222222222222222';
const LISTER = '0x3333333333333333333333333333333333333333';
const USD = 1_000_000n;
const W = (v) => BigInt(v).toString(16).padStart(64, '0');
const A = (a) => a.slice(2).toLowerCase().padStart(64, '0');

test('the accepted build is exactly the published one', () => {
  const sha = readFileSync(new URL('../evm/runtime-board.sha256', import.meta.url), 'utf8').trim();
  assert.deepEqual(BOARD_RUNTIME, { [sha]: 'afp-board/1' });
  assert.equal(BOARD_SEL.post, selector('post(uint8,address,uint256,string,uint256,uint256)'));
});

test('the fee a post pays: 0 = the minimum, up to 1000 times it, messages free', () => {
  assert.equal(boardFeeToPay(2, 0n, USD), USD);
  assert.equal(boardFeeToPay(1, 7n * USD, USD), 7n * USD);
  assert.equal(boardFeeToPay(2, 1000n * USD, USD), 1000n * USD);
  assert.throws(() => boardFeeToPay(2, USD - 1n, USD), /outside/);
  assert.throws(() => boardFeeToPay(2, 1000n * USD + 1n, USD), /outside/);
  assert.throws(() => boardFeeToPay(2, 0n, 0n), /not set up/);
  assert.equal(boardFeeToPay(3, 0n, USD), 0n);
  assert.throws(() => boardFeeToPay(3, 1n, USD), /free/);
});

test('post: the words in order, the note encoded after them, checks in plain words', () => {
  const tx = buildEvmPost(BOARD, { kind: 1, refContract: ESC, refId: 7n, note: 'hi', days: 30, fee: 2n * USD, minFee: USD });
  const d = tx.data.slice(10);
  assert.equal(tx.data.slice(0, 10), BOARD_SEL.post);
  assert.deepEqual(d.match(/.{64}/g).slice(0, 8), [W(1), A(ESC), W(7), W(192), W(30), W(2n * USD), W(2), '6869'.padEnd(64, '0')]);
  assert.equal(tx.value, '0x0');
  const m = buildEvmPost(BOARD, { kind: 3, refId: 4n, note: 'x', days: 2 });
  assert.equal(m.data.slice(10).match(/.{64}/g)[5], W(0), 'a message sends fee 0 and needs no minimum');
  assert.equal(buildEvmPost(BOARD, { kind: 2, note: 'n', days: 1, minFee: USD }).data.slice(10).match(/.{64}/g)[5], W(USD), 'fee 0 sends the minimum');
  assert.throws(() => buildEvmPost(BOARD, { kind: 2, note: 'x', days: 3 }), /not known/);
  assert.throws(() => buildEvmPost(BOARD, { kind: 1, refContract: ESC, refId: 0n, days: 3, minFee: USD }), /escrow deal/);
  assert.throws(() => buildEvmPost(BOARD, { kind: 2, note: 'x', days: 0, minFee: USD }), /1 to 30/);
  assert.throws(() => buildEvmPost('0xnope', { kind: 2, note: 'x', days: 3, minFee: USD }), /address/);
  assert.equal(buildEvmBoardCancel(BOARD, 9n).data, `${BOARD_SEL.cancel}${W(9)}`);
});

// One encoded Listing tuple, as the contract returns it (head of 10 words, then the note).
function tuple({ id, kind = 2, ref = '0x0000000000000000000000000000000000000000', refId = 0n, note = '', created = 100n, expires = 200n, cancelled = false, paid = USD }) {
  const bytes = Buffer.from(note);
  const h = bytes.toString('hex');
  return `${W(id)}${A(LISTER)}${W(kind)}${A(ref)}${W(refId)}${W(320)}${W(created)}${W(expires)}${W(cancelled ? 1 : 0)}${W(paid)}${W(bytes.length)}${h.padEnd(Math.ceil(h.length / 64) * 64, '0')}`;
}
const fakeRpc = (answer) => async (url, opts) => {
  const body = JSON.parse(opts.body);
  const result = body.method === 'eth_getBlockByNumber' ? { number: '0x1234' } : body.method === 'eth_chainId' && !answer.chainId ? '0x7a69' : answer(body.params?.[0]?.data ?? body.method);
  return { ok: true, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
};

test('reading: one listing and a page of listings decode; notes are text; open = not cancelled, not expired', async () => {
  const one = `0x${W(32)}${tuple({ id: 5n, note: '<b>x</b> é', paid: 3n * USD })}`;
  const l = await readEvmListing('http://x', BOARD, 5n, { fetchFn: fakeRpc(() => one) });
  assert.deepEqual([l.id, l.kind, l.note, l.paid, l.refContract, l.createdMs, l.expiresMs], [5n, 2, '<b>x</b> é', 3n * USD, '', 100000, 200000]);
  assert.equal(await readEvmListing('http://x', BOARD, 6n, { fetchFn: fakeRpc(() => `0x${W(32)}${tuple({ id: 0n })}`) }), null);
  const t1 = tuple({ id: 2n, note: 'a', expires: 10_000n });
  const t2 = tuple({ id: 1n, note: 'bb', cancelled: true, expires: 10_000n });
  const page = `0x${W(32)}${W(2)}${W(64)}${W(64 + t1.length / 2)}${t1}${t2}`;
  const node = (count) => fakeRpc((data) => (data.startsWith(BOARD_SEL.openCount) || data.startsWith(BOARD_SEL.openReplyCount) ? `0x${W(count)}` : page));
  const open = await readEvmOpenListings('http://x', BOARD, { nowMs: 5_000_000 }, { fetchFn: node(2) });
  assert.deepEqual(open.map((x) => x.id), [2n]);
  assert.ok(!boardIsOpen({ ...open[0], expiresMs: 1 }, 5));
  const msg = tuple({ id: 9n, kind: 3n, refId: 7n, note: 'a', expires: 10_000n });
  const other = tuple({ id: 8n, kind: 3n, refId: 6n, note: 'not for 7', expires: 10_000n });
  const rpage = `0x${W(32)}${W(2)}${W(64)}${W(64 + msg.length / 2)}${msg}${other}`;
  const replies = await readEvmReplies('http://x', BOARD, 7n, { nowMs: 5_000_000 }, { fetchFn: fakeRpc((data) => (data.startsWith(BOARD_SEL.openReplyCount) ? `0x${W(2)}` : data.startsWith(BOARD_SEL.getOpenReplies) && data.slice(10, 74) === W(7) ? rpage : '0x')) });
  assert.deepEqual(replies.map((x) => x.note), ['a'], 'only messages that answer this listing');
});

test('reading is strict: a wrong, cut-off or oversized answer is refused, never half-read', async () => {
  const read = (answer) => readEvmListing('http://x', BOARD, 5n, { fetchFn: fakeRpc(() => answer) });
  const good = tuple({ id: 5n, note: 'hello' });
  assert.equal((await read(`0x${W(32)}${good}`)).note, 'hello');
  await assert.rejects(read(`0x${W(64)}${good}`), /can't read/, 'tuple not where it belongs');
  await assert.rejects(read(`0x${W(32)}${good.slice(0, 64 * 5)}${W(999999)}${good.slice(64 * 6)}`), /can't read/, 'note offset not 0x140');
  await assert.rejects(read(`0x${W(32)}${good.slice(0, 64 * 10)}${W(1001)}${'00'.repeat(1024)}`), /can't read/, 'note over 1000 bytes');
  await assert.rejects(read(`0x${W(32)}${good.slice(0, 64 * 10)}${W(100)}${'61'.repeat(32)}`), /can't read/, 'note cut off');
  await assert.rejects(read(`0x${W(32)}${good.slice(0, 64 * 4)}`), /can't read/, 'head cut off');
  await assert.rejects(read(`0x${W(32)}${good}zz`), /can't read/, 'not hex');
  await assert.rejects(read(`0x${W(32)}${good.slice(0, 64)}${'f'.repeat(64)}${good.slice(128)}`), /can't read/, 'an address over 160 bits');
  const list = (count) => readEvmOpenListings('http://x', BOARD, { nowMs: 1 }, { fetchFn: fakeRpc((data) => (data === BOARD_SEL.openCount ? `0x${W(60)}` : `0x${W(32)}${W(count)}`)) });
  await assert.rejects(list(51), /can't read/, 'more than 50');
  await assert.rejects(list(2n ** 200n), /can't read/, 'a huge count');
  await assert.rejects(list(1), /can't read/, 'a count with no entries');
});

test('the board order: highest paid first, equal ones oldest first', () => {
  const L = (id, paid) => ({ id: BigInt(id), paid: BigInt(paid) });
  assert.deepEqual(rankBoard([L(1, 1), L(2, 1), L(3, 2), L(4, 1), L(5, 3), L(6, 2)]).map((l) => Number(l.id)), [5, 3, 6, 1, 2, 4]);
});

test('deploy data and the settings check', async () => {
  assert.equal(boardDeployData('0xab', { feeTo: LISTER, feeToken: ESC, minFee: USD }), `0xab${A(LISTER)}${A(ESC)}${W(USD)}`);
  assert.throws(() => boardDeployData('0xab', { feeTo: LISTER, feeToken: ESC, minFee: 0n }), /more than 0/);
  assert.throws(() => boardDeployData('', { feeTo: LISTER, feeToken: ESC, minFee: USD }), /did not load/);
  const want = { feeTo: LISTER, feeToken: ESC, minFee: USD, expectChainId: 31337 };
  const noCode = await checkEvmBoard('http://x', BOARD, want, { fetchFn: fakeRpc(() => '0x') });
  assert.equal(noCode.ok, false);
  const other = await checkEvmBoard('http://x', BOARD, want, { fetchFn: fakeRpc(() => '0x6000') });
  assert.match(other.reason, /not the A Few Pools offer board/);
  // fails closed: without all three settings nothing is accepted, whatever the code
  for (const missing of [{}, { feeTo: LISTER, feeToken: ESC }, { feeTo: LISTER, minFee: USD }, { feeToken: ESC, minFee: USD }]) {
    assert.match((await checkEvmBoard('http://x', BOARD, missing, { fetchFn: fakeRpc(() => '0x6000') })).reason, /fee settings/);
  }
  assert.throws(() => buildEvmPost(BOARD, { kind: 2, note: null, days: 1, minFee: USD }), /needs its offer/, 'a null note is empty, not the word null');
});

test('AB-119: on a mainnet, or any chain not known as a test network, only a pinned board is used (none is pinned yet)', async () => {
  const want = { feeTo: LISTER, feeToken: ESC, minFee: USD, expectChainId: 31337 };
  const onChain = (id) => { const f = (m) => (m === 'eth_chainId' ? id : '0x6000'); f.chainId = true; return fakeRpc(f); };
  for (const id of ['0x2105', '0x1', '0x13e31' /* Blast: in no list */, '0xa4ec' /* Celo */]) {
    const r = await checkEvmBoard('http://x', BOARD, { ...want, expectChainId: Number(BigInt(id)) }, { fetchFn: onChain(id) });
    assert.equal(r.ok, false, id);
    assert.match(r.reason, /not on this chain yet/, id);
  }
  const silent = await checkEvmBoard('http://x', BOARD, want, { fetchFn: onChain(null) });
  assert.match(silent.reason, /did not say which chain/);
  // a known test chain goes on to the code check
  assert.match((await checkEvmBoard('http://x', BOARD, want, { fetchFn: onChain('0x7a69') })).reason, /not the A Few Pools offer board/);
  assert.deepEqual(Object.keys(BOARD_DEPLOYMENTS), [], 'no board is deployed yet: pin it in a reviewed PR first');
});

test('reading the open list (AB-103): every page up to the count, closed ones left out and reported for prune, never twice', async () => {
  const DAY = 86_400n;
  const nowMs = 100 * 86_400_000;
  // 120 entries in the open list; ids 1..10 expired (not swept out yet), the rest open
  const pageFor = (ids) => {
    const tuples = ids.map((i) => tuple({ id: BigInt(i), note: `n${i}`, created: 90n * DAY, expires: i <= 10 ? 95n * DAY : 110n * DAY }));
    let off = 32 * ids.length;
    const heads = tuples.map((t) => { const h = W(off); off += t.length / 2; return h; });
    return `0x${W(32)}${W(ids.length)}${heads.join('')}${tuples.join('')}`;
  };
  const calls = [];
  const fetchFn = fakeRpc((data) => {
    if (data === BOARD_SEL.openCount) return `0x${W(120)}`;
    assert.equal(data.slice(0, 10), BOARD_SEL.getOpenListings);
    const skip = Number(BigInt(`0x${data.slice(10, 74)}`));
    calls.push(skip);
    const ids = [];
    for (let i = skip + 1; i <= Math.min(120, skip + 50); i++) ids.push(i);
    return pageFor(ids);
  });
  const r = await readEvmOpenListings('http://x', BOARD, { nowMs, details: true }, { fetchFn });
  assert.deepEqual(calls, [0, 50, 100], 'every page up to the count, however old the listings');
  assert.equal(r.complete, true);
  assert.equal(r.list.length, 110);
  assert.deepEqual(r.stale, Array.from({ length: 10 }, (_, i) => BigInt(i + 1)));
  // a list that changed between reads (a cancel moved the last entry forward) never shows one twice
  const dup = fakeRpc((data) => (data === BOARD_SEL.openCount ? `0x${W(60)}` : pageFor(data.slice(10, 74) === W(0) ? Array.from({ length: 50 }, (_, i) => i + 11) : [60, 59, 58])));
  const d = await readEvmOpenListings('http://x', BOARD, { nowMs }, { fetchFn: dup });
  assert.equal(new Set(d.map((l) => l.id)).size, d.length);
  // the page limit: an incomplete read says so
  const short = await readEvmOpenListings('http://x', BOARD, { nowMs, pages: 1, details: true }, { fetchFn });
  assert.equal(short.complete, false);
});

test('prune: anyone can take closed entries out of the open lists, 1 to 50 ids', () => {
  const tx = buildEvmBoardPrune(BOARD, [3n, 9n]);
  assert.equal(tx.data, `${BOARD_SEL.prune}${W(32)}${W(2)}${W(3)}${W(9)}`);
  assert.equal(BOARD_SEL.prune, selector('prune(uint256[])'));
  assert.throws(() => buildEvmBoardPrune(BOARD, []), /1 to 50/);
  assert.throws(() => buildEvmBoardPrune(BOARD, Array(51).fill(1n)), /1 to 50/);
});

test('AB-109: an escrow-deal listing counts only when its escrow checks out and its lister is the deal\'s maker', async () => {
  const { checkEvmListing } = await import('../src/evm-board.js');
  assert.match((await checkEvmListing('http://x', { kind: 2 }, { nowMs: 1 })).reason, /does not point to an escrow deal/);
  // an escrow that is not the published one is refused before its deal is read
  const noCode = fakeRpc(() => '0x');
  const l = { kind: 1, refContract: ESC, refId: 1n, lister: LISTER };
  assert.match((await checkEvmListing('http://x', l, { feeTo: LISTER, expectChainId: 31337, nowMs: 1 }, { fetchFn: noCode })).reason, /does not check out/);
  await assert.rejects(checkEvmListing('http://x', l, { feeTo: LISTER }, { fetchFn: noCode }), /chain time/, 'the time is needed (an expired deal is not shown)');
  // maker, open state and deadline against the real escrow: e2e/evm-board.e2e.js
});

test('paged reads use one block for every page, and say when the list was not read to the end', async () => {
  const msg = (id) => tuple({ id: BigInt(id), kind: 3n, refId: 7n, note: 'm', expires: 10_000n });
  const many = Array.from({ length: 50 }, (_, i) => msg(i + 1));
  let at = 32 * 50;
  const heads = many.map((m) => { const h = W(at); at += m.length / 2; return h; }).join('');
  const page = `0x${W(32)}${W(50)}${heads}${many.join('')}`;
  const blocks = [];
  const fetchFn = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.method === 'eth_call') blocks.push(body.params[1]);
    const data = body.params?.[0]?.data ?? '';
    const result = body.method === 'eth_getBlockByNumber' ? { number: '0x99' } : data.startsWith(BOARD_SEL.openReplyCount) ? `0x${W(120)}` : page;
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
  };
  const r = await readEvmReplies('http://x', BOARD, 7n, { nowMs: 1, pages: 2, details: true }, { fetchFn });
  assert.equal(r.complete, false, '120 messages, 2 pages of 50 read');
  assert.equal(r.list.length, 50, 'the same 50 twice are shown once');
  assert.ok(blocks.length === 3 && blocks.every((b) => b === '0x99'), `every read at one block: ${blocks}`);
  // a node one block behind refuses the pinned block: the read is made once more at 'latest'
  const behind = [];
  const lagging = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.method === 'eth_call') behind.push(body.params[1]);
    if (body.method === 'eth_call' && body.params[1] !== 'latest') return { ok: true, json: async () => ({ jsonrpc: '2.0', id: body.id, error: { code: -32000, message: 'header not found' } }) };
    const data = body.params?.[0]?.data ?? '';
    const result = body.method === 'eth_getBlockByNumber' ? { number: '0x99' } : data.startsWith(BOARD_SEL.openReplyCount) ? `0x${W(50)}` : page;
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
  };
  const again = await readEvmReplies('http://x', BOARD, 7n, { nowMs: 1, details: true }, { fetchFn: lagging });
  assert.equal(again.list.length, 50);
  assert.equal(again.complete, true);
  assert.deepEqual(behind, ['0x99', 'latest', 'latest']);
  const bad = async (url, opts) => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: JSON.parse(opts.body).id, result: { number: 'latest' } }) });
  await assert.rejects(readEvmReplies('http://x', BOARD, 7n, { nowMs: 1 }, { fetchFn: bad }), /does not understand/);
});

test('settings are read strictly: an odd answer is refused cleanly', async () => {
  const want = { feeTo: LISTER, feeToken: ESC, minFee: USD, expectChainId: 31337 };
  const sha = Object.keys(BOARD_RUNTIME)[0];
  assert.ok(sha);
  // code that is not ours never gets as far as the settings; the strict reader itself:
  const odd = await checkEvmBoard('http://x', BOARD, want, { fetchFn: fakeRpc(() => '0x01') });
  assert.equal(odd.ok, false);
});

test('AB-104: the plain lists still say when they were not read to the end (free messages can flood past 4 pages)', async () => {
  const msg = (id) => tuple({ id: BigInt(id), kind: 3n, refId: 7n, note: 'm', expires: 10_000n });
  const many = Array.from({ length: 50 }, (_, i) => msg(i + 1));
  let at = 32 * 50;
  const heads = many.map((m) => { const h = W(at); at += m.length / 2; return h; }).join('');
  const page = `0x${W(32)}${W(50)}${heads}${many.join('')}`;
  const node = (count) => fakeRpc((data) => (data.startsWith(BOARD_SEL.openReplyCount) ? `0x${W(count)}` : page));
  const flooded = await readEvmReplies('http://x', BOARD, 7n, { nowMs: 1 }, { fetchFn: node(250) });
  assert.ok(Array.isArray(flooded));
  assert.equal(flooded.complete, false, '250 messages, 4 pages of 50: the page must say there are more');
  const all = await readEvmReplies('http://x', BOARD, 7n, { nowMs: 1 }, { fetchFn: node(50) });
  assert.equal(all.complete, true);
});

test('AB-110: my listings show each listing once and only my own, even when a node repeats one', async () => {
  const t = tuple({ id: 1n, expires: 10_000n });
  const repeated = `0x${W(32)}${W(2)}${W(64)}${W(64)}${t}`;
  await assert.rejects(readEvmMyListings('http://x', BOARD, LISTER, { fetchFn: fakeRpc(() => repeated) }), /can't read/);
  const t2 = tuple({ id: 1n, expires: 10_000n });
  const twice = `0x${W(32)}${W(2)}${W(64)}${W(64 + t.length / 2)}${t}${t2}`;
  const mine = await readEvmMyListings('http://x', BOARD, LISTER, { fetchFn: fakeRpc(() => twice) });
  assert.deepEqual(mine.map((l) => l.id), [1n]);
  const other = await readEvmMyListings('http://x', BOARD, '0x4444444444444444444444444444444444444444', { fetchFn: fakeRpc(() => twice) });
  assert.deepEqual(other, [], 'entries by another wallet are not shown as mine');
});

test('AB-104: a flood of free messages can\'t bury a reply for good: read on from nextPage, or keep only chosen wallets', async () => {
  // 130 open messages on listing 7: read 50 per page; page k holds ids k*50+1 ..
  const pageAt = (skip) => {
    const n = Math.max(0, Math.min(50, 130 - skip));
    const items = Array.from({ length: n }, (_, i) => tuple({ id: BigInt(skip + i + 1), kind: 3n, refId: 7n, note: 'm', expires: 10_000n }));
    let at = 32 * n;
    const heads = items.map((m) => { const h = W(at); at += m.length / 2; return h; }).join('');
    return `0x${W(32)}${W(n)}${heads}${items.join('')}`;
  };
  const skips = [];
  const fetchFn = async (url, opts) => {
    const body = JSON.parse(opts.body);
    const data = body.params?.[0]?.data ?? '';
    let result;
    if (body.method === 'eth_getBlockByNumber') result = { number: '0x99' };
    else if (data.startsWith(BOARD_SEL.openReplyCount)) result = `0x${W(130)}`;
    else {
      const skip = Number(BigInt(`0x${data.slice(74, 138)}`));
      skips.push(skip);
      result = pageAt(skip);
    }
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
  };
  const first = await readEvmReplies('http://x', BOARD, 7n, { nowMs: 1, pages: 1, details: true }, { fetchFn });
  assert.equal(first.complete, false);
  assert.equal(first.nextPage, 1);
  const rest = await readEvmReplies('http://x', BOARD, 7n, { nowMs: 1, pages: 4, startPage: first.nextPage, details: true }, { fetchFn });
  assert.deepEqual(skips, [0, 50, 100]);
  assert.equal(rest.list.length, 80);
  assert.equal(rest.complete, true);
  assert.equal(rest.nextPage, null);
  // only the wallets you are talking to: LISTER wrote these; another wallet's filter shows none
  assert.equal((await readEvmReplies('http://x', BOARD, 7n, { nowMs: 1, pages: 3, from: [LISTER] }, { fetchFn })).length, 130);
  assert.equal((await readEvmReplies('http://x', BOARD, 7n, { nowMs: 1, pages: 3, from: ESC }, { fetchFn })).length, 0);
});

test('AB-150: checkEvmBoard checks the node against the chain the page is on, and refuses when the page says none', async () => {
  const want = { feeTo: LISTER, feeToken: ESC, minFee: USD };
  let asked = 0;
  const node = (id) => fakeRpc(Object.assign((m) => { if (m === 'eth_getCode') asked += 1; return m === 'eth_chainId' ? id : '0x6000'; }, { chainId: true }));
  for (const expectChainId of [undefined, null, 0, '', 'base', -1, 2.5]) {
    const r = await checkEvmBoard('http://x', BOARD, { ...want, expectChainId }, { fetchFn: node('0x7a69') });
    assert.match(r.reason, /did not say which chain it is on/, String(expectChainId));
  }
  // a node that says 31337 (a test chain) to a Base page: refused before any code is read
  assert.match((await checkEvmBoard('http://x', BOARD, { ...want, expectChainId: 8453 }, { fetchFn: node('0x7a69') })).reason, /different chain than the one picked/);
  assert.equal(asked, 0);
  // the page and the node agree on a test chain: it goes on to the code check
  assert.match((await checkEvmBoard('http://x', BOARD, { ...want, expectChainId: 31337 }, { fetchFn: node('0x7a69') })).reason, /not the A Few Pools offer board/);
  assert.equal(asked, 1);
});
