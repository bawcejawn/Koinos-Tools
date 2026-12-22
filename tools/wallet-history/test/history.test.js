// Wallet history: real mainnet history (captured read-only on 2026-12-05) and made-up cases, with a
// pretend node. No network, no keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { addr } from '../../wallet-scanner/test/fake-node.js';
import {
  KOIN, VHP, UNLIMITED, addTimes, csvCell, decodeTokenEvent, describe, happened, loadAbiNames, loadHistory, makeContext,
  nameOf, readEntry, readHistoryPage, toCsv,
} from '../src/history.js';

const root = new URL('../../../', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const fx = json('tools/wallet-history/test/fixtures/mainnet-2026-12-05.json');
const files = {
  tokenList: json('site/token-list/mainnet.json'),
  sourceIndex: json('site/source-verification/records/index.json'),
  watchlist: json('site/upgrade-transparency/watchlist.json'),
};
const registry = json('site/abi-registry/registry.json');
const abis = Object.fromEntries(registry.abis.map((a) => [a.id, json(`site/abi-registry/${a.file}`)]));

const ok = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
const nodeError = (message) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { message } }) });

// A pretend node that answers from the mainnet fixture.
function fixtureNode({ history = fx.history, calls = [] } = {}) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    if (method === 'account_history.get_account_history') {
      const from = params.seq_num === undefined ? Infinity : Number(params.seq_num);
      return ok({ values: history.values.filter((v) => Number(v.seq_num) <= from).slice(0, params.limit) });
    }
    if (method === 'transaction_store.get_transactions_by_id') return ok(fx.transactions);
    if (method === 'block_store.get_blocks_by_id') return ok({ block_items: fx.blocks.block_items.filter((b) => params.block_ids.includes(b.block_id)) });
    return nodeError('not in the fixture');
  };
}

const ctxFor = (extra = {}) => makeContext({ files, registry, abis, ...extra });
const words = async (entry, owner, ctx = ctxFor()) => describe(readEntry(entry), owner, ctx);

// ---- real mainnet history ----

test('mainnet: a multi-hop swap with Mana paid by a free Mana service', async () => {
  const w = await words(fx.history.values[0], fx.owner);
  assert.equal(w.title, 'Swapped 0.00001523 vUSDC for 0.00001526 vUSDT on KoinDX swap (periphery)');
  assert.equal(w.level, 'ok');
  assert.equal(w.paidBy, '162GhJwsciDiKsgwzj2t6VoFHt3RMzGKdG');
  assert.equal(w.mana, null, 'the wallet did not pay Mana');
  assert.ok(w.lines.includes('Mana was paid by 162Gh…GKdG, not by you.'));
  assert.ok(w.lines.includes('Allowed KoinDX swap (periphery) to spend 0.00001523 vUSDC.'));
  assert.deepEqual(w.moves.map((m) => [m.direction, m.token.symbol, m.amount]), [['out', 'vUSDC', 1523n], ['in', 'vUSDT', 1526n]]);
  assert.deepEqual(w.tags, ['swap', 'approval', 'gave-approval']);
});

test('mainnet: a swap the wallet paid Mana for', async () => {
  const w = await words(fx.history.values[1], fx.owner);
  assert.equal(w.title, 'Swapped 0.00072419 vETH for 1.36634882 vUSDC on KoinDX swap (periphery)');
  assert.equal(w.mana, '2.3206107');
  assert.equal(w.paidBy, null);
});

test('mainnet: a trade in a loop (same token in and out) says what it netted', async () => {
  const w = await words(fx.history.values[2], fx.owner);
  assert.match(w.title, /^Traded 3\.11136401 \S+ in a loop on KoinDX swap \(periphery\) and gained 0\.00902459 \S+$/);
});

test('mainnet: a block made by a producer: KOIN earned, VHP used', async () => {
  const w = await words(fx.producer.history.values[0], fx.producer.owner);
  assert.equal(w.title, 'Made block 41658967: earned 4.25949469 KOIN, used 4.09904687 VHP');
  assert.deepEqual(w.tags, ['block']);
});

test('mainnet: the same transaction from a pool\'s side is not "you"', async () => {
  // The first pool in the route received vUSDC and paid KOIN: from its side, it swapped too, but it
  // did not send the transaction, so it is not called a swap by "you".
  const w = await words(fx.history.values[0], '19ygpmxRiM9zU7yiVc9wnbtHEK4Aa6s2gL');
  assert.match(w.title, /^Sent .*KOIN/);
  assert.ok(w.lines.some((l) => /You did not send this transaction/.test(l)));
});

test('pages: newest first, then older ones from "next", and a short page ends it', async () => {
  const calls = [];
  const fetchFn = fixtureNode({ calls });
  const one = await readHistoryPage('http://node', fx.owner, { limit: 2, fetchFn });
  assert.deepEqual(one.items.map((i) => i.seq), [26130n, 26129n]);
  assert.equal(one.next, 26128n);
  const two = await readHistoryPage('http://node', fx.owner, { limit: 2, before: one.next, fetchFn });
  assert.deepEqual(two.items.map((i) => i.seq), [26119n]);
  assert.equal(two.next, null);
  assert.equal(calls[1].params.seq_num, '26128');
  assert.equal(calls[0].params.ascending, false);
  assert.ok(calls.every((c) => c.method === 'account_history.get_account_history'));
});

test('pages: the page size is capped, and a bad address is refused before any read', async () => {
  const calls = [];
  await readHistoryPage('http://node', fx.owner, { limit: 100000, fetchFn: fixtureNode({ calls }) });
  assert.equal(calls[0].params.limit, 100);
  await assert.rejects(readHistoryPage('http://node', '1N55NkbDiovpuZobzVa7ww6CtaWSjfdM8X', { fetchFn: fixtureNode({ calls }) }), /not a Koinos address/);
  assert.equal(calls.length, 1);
});

test('a node without account history gets a plain message', async () => {
  const fetchFn = async () => nodeError('unknown method account_history.get_account_history');
  await assert.rejects(readHistoryPage('http://node', fx.owner, { fetchFn }), /does not keep account history/);
});

test('a busy or rate-limited node, and any error on an older page, are shown in the node\'s own words', async () => {
  const busy = async () => nodeError('too many requests, slow down');
  await assert.rejects(readHistoryPage('http://node', fx.owner, { fetchFn: busy }), (e) => /too many requests/.test(e.message) && !/does not keep/.test(e.message));
  const other = async () => nodeError('internal error: no such microservice');
  await assert.rejects(readHistoryPage('http://node', fx.owner, { fetchFn: other }), /does not keep account history/, 'other first-page errors still mean no history');
  const missing = async () => nodeError('unknown method account_history.get_account_history');
  await assert.rejects(readHistoryPage('http://node', fx.owner, { before: 40n, fetchFn: missing }), (e) => !/does not keep/.test(e.message));
});

test('times: two batched reads, and the block the node has is used when a transaction lists two', async () => {
  const calls = [];
  const page = await readHistoryPage('http://node', fx.owner, { fetchFn: fixtureNode({ calls }) });
  await addTimes('http://node', page.items, { fetchFn: fixtureNode({ calls }) });
  assert.deepEqual(page.items.map((i) => i.time), [1796441856530, 1796441612510, 1796438985340]);
  assert.deepEqual(page.items.map((i) => i.height), [41645727n, 41645637n, 41644792n]);
  assert.equal(calls.filter((c) => c.method === 'transaction_store.get_transactions_by_id').length, 1);
  assert.equal(calls.filter((c) => c.method === 'block_store.get_blocks_by_id').length, 1);
  assert.equal(calls.find((c) => c.method === 'block_store.get_blocks_by_id').params.block_ids.length, 5);
});

test('times: a node that cannot say leaves times unknown, and the history still shows', async () => {
  const base = fixtureNode();
  const fetchFn = async (url, init) => (JSON.parse(init.body).method.startsWith('account_history') ? base(url, init) : { ok: false, status: 500, json: async () => ({}) });
  const page = await loadHistory('http://node', fx.owner, ctxFor(), { fetchFn });
  assert.equal(page.items.length, 3);
  assert.ok(page.items.every((i) => !i.time && i.words.title));
});

// ---- made-up cases ----

const ME = addr('me');
const FRIEND = addr('friend');
const STRANGER = addr('stranger');
const ODD_TOKEN = addr('odd-token');
const ev = (source, name, fields) => ({ source, name, data: bytesToBase64url(encodeMessage(fields)), impacted: [ME] });
const A = (a) => base58Decode(a);
const transfer = (token, from, to, value) => ev(token, 'token.transfer_event', [[1, A(from)], [2, A(to)], [3, BigInt(value)]]);
const entry = ({ seq = 5, payer = ME, payee, events = [], operations = [{ call_contract: { contract_id: KOIN, entry_point: 0x27f576ca, args: '' } }], reverted = false, rcUsed = '100000000' } = {}) => ({
  seq_num: String(seq),
  trx: {
    transaction: { id: `0x1220${'ab'.repeat(32)}`, header: { payer, ...(payee ? { payee } : {}) }, operations },
    receipt: { reverted, rc_used: rcUsed, events },
  },
});

test('sent and received, with the names from the person\'s own address book', async () => {
  const ctx = ctxFor({ book: [{ address: FRIEND, label: 'Mom' }, { address: 'not an address', label: 'x' }, { address: STRANGER, label: '   ' }] });
  const sent = await words(entry({ events: [transfer(KOIN, ME, FRIEND, 250000000)] }), ME, ctx);
  assert.equal(sent.title, `Sent 2.5 KOIN to Mom (${FRIEND.slice(0, 5)}…${FRIEND.slice(-4)})`);
  assert.equal(sent.mana, '1');
  assert.equal(sent.level, 'ok');
  const got = await words(entry({ payer: FRIEND, events: [transfer(KOIN, FRIEND, ME, 1)] }), ME, ctx);
  assert.equal(got.title, `Received 0.00000001 KOIN from Mom (${FRIEND.slice(0, 5)}…${FRIEND.slice(-4)})`);
  assert.equal(got.mana, null);
  assert.equal(ctx.labels.size, 1);
  assert.equal(nameOf(ctx, STRANGER, ME), `${STRANGER.slice(0, 5)}…${STRANGER.slice(-4)}`);
  assert.equal(nameOf(ctx, ME, ME), 'you');
});

test('a token that copies a real one is red, and an unasked-for unverified token is flagged', async () => {
  const fake = files.tokenList.lookalikes[0];
  const w = await words(entry({ payer: STRANGER, events: [transfer(fake.address, STRANGER, ME, 100)] }), ME);
  assert.equal(w.level, 'danger');
  assert.ok(w.lines.some((l) => /is a copy, not the real/.test(l)), w.lines.join(' | '));
  const unreviewed = files.tokenList.tokens.find((t) => t.tier === 'unreviewed');
  const u = await words(entry({ payer: STRANGER, events: [transfer(unreviewed.address, STRANGER, ME, 100)] }), ME);
  assert.equal(u.level, 'info');
  assert.ok(u.lines.some((l) => /often bait/.test(l)));
});

test('a token not on the list is named from the chain when a node is given, and left unnamed offline', async () => {
  const offline = await words(entry({ payer: STRANGER, events: [transfer(ODD_TOKEN, STRANGER, ME, 5)] }), ME);
  assert.match(offline.title, /^Received 5 units of tokens from /);
  const chainFetch = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method !== 'chain.read_contract') return nodeError('no');
    const answers = { 0xb76a7ca1: [[1, new TextEncoder().encode('ODD=1+1')]], 0x82a3537f: [[1, new TextEncoder().encode('Odd')]], 0xee80fd2f: [[1, 2n]] };
    return ok({ result: bytesToBase64url(encodeMessage(answers[params.entry_point])) });
  };
  const ctx = ctxFor({ chain: { url: 'http://node', fetchFn: chainFetch } });
  const online = await words(entry({ payer: STRANGER, events: [transfer(ODD_TOKEN, STRANGER, ME, 5)] }), ME, ctx);
  assert.match(online.title, /^Received 0\.05 ODD=1\+1 from /);
});

test('allowances: unlimited is a warning, a set amount to an unknown spender is info, 0 is a cancel', async () => {
  const approve = (value) => ev(KOIN, 'token.approve_event', [[1, A(ME)], [2, A(STRANGER)], [3, value]]);
  const unlimited = await words(entry({ events: [approve(UNLIMITED)] }), ME);
  assert.equal(unlimited.title, `Allowed ${STRANGER.slice(0, 5)}…${STRANGER.slice(-4)} to spend all of your KOIN (no limit)`);
  assert.equal(unlimited.level, 'warning');
  const some = await words(entry({ events: [approve(100000000n)] }), ME);
  assert.equal(some.level, 'info');
  const cancel = await words(entry({ events: [approve(0n)] }), ME);
  assert.match(cancel.title, /^Cancelled the allowance .* had on your KOIN$/);
  assert.equal(cancel.level, 'ok');
  assert.deepEqual(cancel.tags, ['approval']);
});

test('someone spending the wallet\'s tokens with an allowance is pointed out', async () => {
  const w = await words(entry({ payer: STRANGER, events: [transfer(KOIN, ME, STRANGER, 100000000)] }), ME);
  assert.equal(w.level, 'warning');
  assert.ok(w.lines.some((l) => /You did not send this transaction/.test(l)));
});

test('a trade that moves the same token more than once is added up: split routes, change handed back, loops', async () => {
  const UP = files.tokenList.tokens.find((t) => t.symbol === 'UP').address;
  const split = await words(entry({ events: [transfer(KOIN, ME, FRIEND, 600000000), transfer(KOIN, ME, STRANGER, 400000000), transfer(UP, FRIEND, ME, 100000000), transfer(UP, STRANGER, ME, 50000000)] }), ME);
  assert.match(split.title, /^Swapped 10 KOIN for 1\.5 UP/);
  assert.equal(split.moves.length, 4, 'every move is still listed');
  const change = await words(entry({ events: [transfer(KOIN, ME, FRIEND, 1000000000), transfer(KOIN, FRIEND, ME, 100000000), transfer(UP, FRIEND, ME, 100000000)] }), ME);
  assert.match(change.title, /^Swapped 9 KOIN for 1 UP/);
  const loop = await words(entry({ events: [transfer(KOIN, ME, FRIEND, 300000000), transfer(KOIN, ME, STRANGER, 200000000), transfer(KOIN, FRIEND, ME, 510000000)] }), ME);
  assert.match(loop.title, /^Traded 5 KOIN in a loop.* and gained 0\.1 KOIN$/);
  const even = await words(entry({ events: [transfer(KOIN, ME, FRIEND, 5), transfer(KOIN, FRIEND, ME, 5)] }), ME);
  assert.match(even.title, /in a loop.* and ended even$/);
});

test('a trade made for the wallet by someone else (an allowance) tells both halves', async () => {
  const UP = files.tokenList.tokens.find((t) => t.symbol === 'UP').address;
  const w = await words(entry({ payer: STRANGER, events: [transfer(KOIN, ME, FRIEND, 1000000000), transfer(UP, FRIEND, ME, 100000000)] }), ME);
  assert.match(w.title, /^Sent 10 KOIN to .* and received 1 UP$/);
  assert.ok(w.tags.includes('exchange'));
  assert.ok(w.lines.some((l) => /You did not send this transaction/.test(l)));
});

test('burning KOIN for VHP, failed transactions, uploads, calls and mentions', async () => {
  const burn = await words(entry({ events: [ev(KOIN, 'token.burn_event', [[1, A(ME)], [2, 1000000000n]]), ev(VHP, 'token.mint_event', [[1, A(ME)], [2, 1000000000n]])] }), ME);
  assert.equal(burn.title, 'Burned 10 KOIN for 10 VHP (for block production)');
  const failed = await words(entry({ reverted: true }), ME);
  assert.equal(failed.title, 'A transaction you sent failed');
  assert.equal(failed.level, 'warning');
  assert.ok(failed.failed);
  assert.ok(failed.lines.some((l) => /still used 1 Mana/.test(l)));
  assert.ok(failed.lines.includes('It tried to call transfer on KOIN token.'), failed.lines.join(' | '));
  const upload = await words(entry({ operations: [{ upload_contract: { contract_id: ME, bytecode: '' } }] }), ME);
  assert.equal(upload.title, 'Put contract code on this account');
  const call = await words(entry({ operations: [{ call_contract: { contract_id: STRANGER, entry_point: 1, args: '' } }] }), ME);
  assert.equal(call.title, `Used ${STRANGER.slice(0, 5)}…${STRANGER.slice(-4)}`);
  const mention = await words(entry({ payer: STRANGER, operations: [] }), ME);
  assert.match(mention.title, /^Named in a transaction by /);
  const unknown = await describe(readEntry({ seq_num: '1' }), ME, ctxFor());
  assert.equal(unknown.title, 'Something we cannot read');
});

test('token events: the "_event" ending and the prefix do not matter; anything else is not a token move', () => {
  const data = bytesToBase64url(encodeMessage([[1, A(ME)], [2, A(FRIEND)], [3, 7n]]));
  for (const name of ['token.transfer_event', 'token.transfer', 'koinos.contracts.token.transfer_event', 'mytoken.transfer_event']) {
    assert.deepEqual(decodeTokenEvent(name, data), { kind: 'transfer', from: ME, to: FRIEND, value: 7n }, name);
  }
  assert.equal(decodeTokenEvent('core.swap_event', data), null);
  assert.equal(decodeTokenEvent('nft.transfer_event', bytesToBase64url(encodeMessage([[1, A(ME)], [2, A(FRIEND)], [3, new Uint8Array([1, 2])]]))), null, 'an NFT id is not an amount');
  assert.equal(decodeTokenEvent('token.transfer_event', '!!!'), null);
  assert.equal(decodeTokenEvent('token.transfer_event', bytesToBase64url(encodeMessage([[1, new Uint8Array(3)], [2, A(FRIEND)], [3, 1n]]))), null);
});

test('readEntry keeps only what it needs and caps hostile sizes', () => {
  const many = entry({ events: Array.from({ length: 500 }, () => transfer(KOIN, ME, FRIEND, 1)), operations: Array.from({ length: 80 }, () => ({ call_contract: { contract_id: KOIN, entry_point: 1 } })) });
  const item = readEntry(many);
  assert.equal(item.events.length, 200);
  assert.equal(item.operations.length, 50);
  assert.equal(readEntry({ seq_num: '-5', trx: { transaction: { id: '<b>', header: { payer: 'x' } } } }).id, null);
});

test('function names come only from the checked ABI registry', async () => {
  const fetchFn = async (url) => {
    const path = new URL(url).pathname.replace(/^\/x\//, '');
    return { ok: true, status: 200, json: async () => json(`site/${path}`) };
  };
  const loaded = await loadAbiNames('http://site/x/', { fetchFn });
  assert.deepEqual(loaded.notes, []);
  assert.ok(loaded.abis.koin && !loaded.abis['price-feed'], 'only ABIs the registry uses for a contract');
  const damaged = await loadAbiNames('http://site/x/', { fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ standard: 'nope' }) }) });
  assert.equal(damaged.registry, null);
  const missing = await loadAbiNames('http://site/x/', { fetchFn: async () => ({ ok: false, status: 404 }) });
  assert.match(missing.notes[0], /HTTP 404/);
  const ctx = makeContext({ files, registry: { ...registry, chainId: 'another chain' }, abis });
  assert.equal(ctx.methods.size, 0, 'a registry for another chain is not used');
});

test('spreadsheet: one row per token move, and nothing can become a formula', async () => {
  const fake = { symbol: '=HYPERLINK("http://x")', decimals: 0, address: ODD_TOKEN };
  const items = [
    { id: '0x1220aa', time: Date.UTC(2026, 11, 5), words: { title: 'Swapped', mana: '1', failed: false, moves: [{ direction: 'out', token: fake, amount: 5n, other: FRIEND }, { direction: 'in', token: { symbol: 'KOIN', decimals: 8, address: KOIN }, amount: 150000000n, other: null }] } },
    { kind: 'block', height: 9n, words: { title: '@cmd, "quoted"', moves: [], failed: true } },
  ];
  const lines = toCsv(items).split('\r\n');
  assert.equal(lines[0], 'date,what happened,direction,amount,token,token address,other address,mana used,failed,transaction');
  assert.equal(lines[1], `2026-12-05T00:00:00.000Z,Swapped,out,-5,"'=HYPERLINK(""http://x"")",${ODD_TOKEN},${FRIEND},1,,0x1220aa`);
  assert.equal(lines[2], `2026-12-05T00:00:00.000Z,Swapped,in,1.5,KOIN,${KOIN},,1,,0x1220aa`);
  assert.equal(lines[3], `,"'@cmd, ""quoted""",,,,,,,yes,block 9`);
  for (const bad of ['=1+1', '+1', '-1+1', '-', '@x', '\t=1', '\r=1']) assert.match(csvCell(bad), /^"?'/, JSON.stringify(bad));
  for (const number of ['-2', '-0.5', '12']) assert.equal(csvCell(number), number);
});

test('money put into or taken out of a pool is said as a pool move, not "Sent" (walk-through, 2026-12-16)', async () => {
  const POOL = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
  const afp = (account, added) => ev(POOL, 'pool.liquidity_event', [[1, A(account)], [2, A(KOIN)], [3, A(ODD_TOKEN)], [4, 100000000n], [5, 7n], [6, 9n], [7, added ? 1n : 0n]]);
  const put = await words(entry({ events: [transfer(KOIN, ME, POOL, 100000000), transfer(ODD_TOKEN, ME, POOL, 7), afp(ME, true)] }), ME);
  assert.match(put.title, /^Put 1 KOIN and .* into a pool/);
  assert.ok(put.tags.includes('liquidity') && put.tags.includes('liquidity-in'));
  assert.ok(!put.tags.includes('sent'));
  const out = await words(entry({ events: [transfer(KOIN, POOL, ME, 100000000), afp(ME, false)] }), ME);
  assert.match(out.title, /^Took 1 KOIN out of a pool/);
  assert.ok(out.tags.includes('liquidity-out'));
  // someone else's pool event in the same transaction does not make my send a pool move
  const other = await words(entry({ events: [transfer(KOIN, ME, POOL, 100000000), afp(FRIEND, true)] }), ME);
  assert.match(other.title, /^Sent 1 KOIN/);
  // KoinDX: LP tokens minted to me, both tokens sent
  const LP = addr('lp-pair');
  const kdx = await words(entry({ events: [transfer(KOIN, ME, LP, 100000000), ev(LP, 'core.mint_event', [[1, A(ME)], [2, 1n], [3, 1n]]), ev(LP, 'token.mint_event', [[1, A(ME)], [2, 5n]])] }), ME);
  assert.match(kdx.title, /^Put 1 KOIN into a pool .*got .* back as pool shares/);
  const kout = await words(entry({ events: [transfer(LP, ME, LP, 5), ev(LP, 'core.burn_event', [[1, A(LP)], [2, A(ME)], [3, 1n], [4, 1n]]), transfer(KOIN, LP, ME, 100000000)] }), ME);
  assert.match(kout.title, /^Took 1 KOIN out of a pool/);
  // Any contract can name an event "core.mint_event": a token doing that in a plain swap stays a swap
  const ODD = addr('odd-pool-like');
  const swap = await words(entry({ events: [transfer(KOIN, ME, LP, 100000000), transfer(ODD_TOKEN, LP, ME, 7), ev(ODD_TOKEN, 'core.burn_event', [[1, A(LP)], [2, A(ME)]]), ev(ODD, 'core.mint_event', [[1, A(ME)]])] }), ME);
  assert.match(swap.title, /^Swapped /);
  // A pool event from a contract that is not A Few Pools' pool, or with no "added" field, is ignored
  const fakeAfp = await words(entry({ events: [transfer(KOIN, ME, ODD, 100000000), ev(ODD, 'pool.liquidity_event', [[1, A(ME)], [7, 1n]])] }), ME);
  assert.match(fakeAfp.title, /^Sent 1 KOIN/);
  const noFlag = await words(entry({ events: [transfer(KOIN, ME, POOL, 100000000), ev(POOL, 'pool.liquidity_event', [[1, A(ME)]])] }), ME);
  assert.match(noFlag.title, /^Sent 1 KOIN/);
});

test('a payment and a swap in one transaction stay two things', async () => {
  const LP = addr('pair');
  const NEXT = addr('next-pair');
  const pay = (to, value) => ({ call_contract: { contract_id: KOIN, entry_point: 0x27f576ca, args: bytesToBase64url(encodeMessage([[1, A(ME)], [2, A(to)], [3, BigInt(value)]])) } });
  const router = { call_contract: { contract_id: addr('router'), entry_point: 7, args: '' } };
  const both = await words(entry({ operations: [pay(FRIEND, 1000000000), router], events: [transfer(KOIN, ME, FRIEND, 1000000000), transfer(KOIN, ME, LP, 500000000), transfer(ODD_TOKEN, LP, ME, 7)] }), ME);
  assert.match(both.title, /^Swapped 5 KOIN for .*, and sent 10 KOIN to /);
  assert.deepEqual(both.moves.map((m) => Boolean(m.payment)), [true, false, false]);
  // Coins sent straight to a pool that passes them on are the swap's price, not a payment.
  const hop = await words(entry({ operations: [pay(LP, 500000000), router], events: [transfer(KOIN, ME, LP, 500000000), transfer(ODD_TOKEN, LP, NEXT, 9), transfer(ODD_TOKEN, NEXT, ME, 7)] }), ME);
  assert.ok(hop.moves.every((m) => !m.payment));
  // Paying a seller and getting the goods from a market contract is one purchase.
  const buy = await words(entry({ operations: [pay(FRIEND, 500000000), router], events: [transfer(KOIN, ME, FRIEND, 500000000), transfer(ODD_TOKEN, STRANGER, ME, 7)] }), ME);
  assert.match(buy.title, /^Swapped 5 KOIN for /);
  assert.ok(buy.moves.every((m) => !m.payment));
});

test('what happened, in a sentence: every entry counted once, and never more claimed than was read', () => {
  const w = (tags, ways = [], failed = false) => ({ tags, failed, moves: ways.map((direction) => ({ direction })) });
  assert.equal(happened([w(['received'], ['in']), w(['sent'], ['out']), w(['approval', 'gave-approval'])], { all: true }),
    '1 payment in, 1 payment out. 1 entry gave an app the right to spend tokens: check it on Approvals.');
  assert.equal(happened([w(['swap'], ['in', 'out']), w(['block'], ['in']), w(['block'], ['in']), w(['call'])]),
    'In the newest 4 entries: 1 swap, 2 blocks made, 1 other action.', 'a swap is not also a payment in and out');
  assert.equal(happened([w(['liquidity', 'liquidity-in'], ['in', 'out']), w(['burn'], ['in', 'out'])], { all: true }), '1 pool move, 1 burn for VHP.');
  assert.equal(happened([w(['sent', 'by-others'], ['out'])], { all: true }),
    '1 entry moved coins out without this wallet sending it: look at it below.', 'never "no coins sent" beside coins that left');
  assert.match(happened([w(['received'], ['in']), w(['sent', 'by-others'], ['out'])], { all: true }), /^1 entry moved coins out .* below\. 1 payment in\.$/, 'and it comes first');
  assert.equal(happened([w(['sent', 'token-burn'], ['out'])], { all: true }), '1 token burn.');
  assert.equal(happened([w(['approval'])], { all: true }), 'No coins sent, received or swapped.', 'cancelling a right is not giving one');
  assert.match(happened([w(['sent', 'approval', 'gave-approval'], ['out'], true)], { all: true }), /1 transaction failed \(Mana may still have been used\)\.$/);
  // Junk is left out of the words but counted as read, and a part of the history always says so.
  assert.equal(happened([w(['sent'], ['out'])], { read: 25 }), 'In the newest 25 entries: 1 payment out.');
  assert.equal(happened([], { read: 25 }), 'In the newest 25 entries: Only junk tokens sent to this wallet.');
  assert.match(happened([w(['approval', 'gave-approval'])], { read: 25 }), /^In the newest 25 entries: /);
  assert.equal(happened([], { all: true }), '');
});
