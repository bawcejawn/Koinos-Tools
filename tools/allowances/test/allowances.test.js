import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Contract, Serializer, Signer, utils } from 'koilib';
import { NodeError, SubmitUnknownError } from '../../koilib-fixes/src/index.js';
import {
  MAINNET_CHAIN_ID, MAX_REVOKES_IN_ONE_GO, MAX_REVOKES_PER_TX, UNLIMITED, assertNetwork, buildRevokeOperations, checkWallet, coverageGaps, describeError,
  findApprovedTokens, formatAmount, isAddress, listAllowances, readTokenInfo, revokeAllowances, revokeBatches, revokeInBatches, verifyTransaction,
} from '../src/allowances.js';
import { checkAccountAllowances, assertNoAllowances, checkSetupAccount } from '../src/sealed.js';

// Everything here runs against a fake node in memory. Keys are random, made at run time.
const newAddress = () => new Signer({ privateKey: randomBytes(32) }).getAddress();
const serializer = new Serializer(utils.tokenAbi.koilib_types ?? utils.tokenAbi.types);
const M = utils.tokenAbi.methods;
const ENTRY = Object.fromEntries(Object.entries(M).map(([name, m]) => [m.entry_point, name]));
const TEST_CHAIN_ID = utils.encodeBase64url(new Uint8Array([0x12, 0x20, ...new Array(32).fill(9)]));

// A fake node with KCS-4 tokens. tokens: { [address]: { symbol, allowances: { [owner]: { [spender]: value } }, noAllowances } }
function fakeNode({ tokens = {}, history = {}, chainId = TEST_CHAIN_ID, historyError, readError } = {}) {
  const calls = [];
  const node = {
    calls,
    sent: [],
    async getChainId() { return chainId; },
    async readContract({ contract_id: id, entry_point: entry, args }) {
      calls.push(['read', id, ENTRY[entry]]);
      if (readError) throw readError;
      const token = tokens[id];
      if (!token) throw new Error('contract does not exist');
      const name = ENTRY[entry];
      const encode = async (value, type) => ({ result: utils.encodeBase64url(await serializer.serialize(value, type)) });
      if (name === 'name') return encode({ value: token.name ?? 'Test' }, 'token.str');
      if (name === 'symbol') return encode({ value: token.symbol ?? 'TST' }, 'token.str');
      if (name === 'decimals') return encode({ value: token.decimals ?? 8 }, 'token.uint32');
      if (name === 'getAllowances') {
        if (token.noAllowances) throw new Error('unknown entry point');
        const a = await serializer.deserialize(args, 'token.get_allowances_args');
        const all = Object.entries(token.allowances?.[a.owner] ?? {}).sort(([x], [y]) => (x < y ? -1 : 1));
        const from = a.start ? all.findIndex(([s]) => s === a.start) + 1 : 0;
        const page = token.repeat ? all.slice(0, a.limit) : all.slice(from, from + a.limit);
        return encode({ owner: a.owner, allowances: page.map(([spender, value]) => ({ spender, value: String(value) })) }, 'token.get_allowances_return');
      }
      if (name === 'allowance') {
        const a = await serializer.deserialize(args, 'token.allowance_args');
        return encode({ value: String(token.allowances?.[a.owner]?.[a.spender] ?? 0) }, 'token.uint64');
      }
      throw new Error(`fake node: ${name} not handled`);
    },
    async call(method, params) {
      if (method === 'chain.read_contract') return node.readContract(params);
      if (method === 'account_history.get_account_history') {
        calls.push(['history', params]);
        if (historyError) throw historyError;
        // An entry is a list of events, or { id, events } for one with a transaction id.
        const all = (history[params.address] ?? []).map((e, i) => ({ seq_num: String(i), trx: { transaction: { id: Array.isArray(e) ? `0x${i}` : e.id }, receipt: { events: Array.isArray(e) ? e : e.events } } }));
        if (params.ascending) return { values: all.slice(Number(params.seq_num ?? 0), Number(params.seq_num ?? 0) + params.limit) };
        // Newest first, like the real service with ascending: false.
        const top = params.seq_num === undefined ? all.length - 1 : Number(params.seq_num);
        const values = [];
        for (let i = top; i >= 0 && values.length < params.limit; i--) values.push(all[i]);
        return { values };
      }
      if (method === 'mempool.get_reserved_account_rc') return {};
      throw new Error(`fake node: ${method} not handled`);
    },
  };
  return node;
}

async function approveEvent(token, owner, spender, value = '5') {
  const data = utils.encodeBase64url(await serializer.serialize({ owner, spender, value }, 'token.approve_args'));
  return { source: token, name: 'token.approve_event', data, impacted: [spender, owner] };
}

test('addresses: only valid Koinos addresses pass', () => {
  const a = newAddress();
  assert.equal(isAddress(a), true);
  // (The changed last letter must differ from the real one: a random address can end in x.)
  for (const bad of ['', 'abc', `${a.slice(0, -1)}${a.endsWith('x') ? 'y' : 'x'}`, a.replace(/.$/, (c) => (c === '1' ? '2' : '1')), '<img src=x>', null, 42, `${a} `]) {
    assert.equal(isAddress(bad), false, String(bad));
  }
});

test('amounts: formatted with the token decimals, and the maximum shown as Unlimited', () => {
  assert.equal(formatAmount(150000000n, 8), '1.5');
  assert.equal(formatAmount('1', 8), '0.00000001');
  assert.equal(formatAmount(7n, 0), '7');
  assert.equal(formatAmount(UNLIMITED, 8), 'Unlimited');
  assert.equal(formatAmount(UNLIMITED - 1n, 8), '184467440737.09551614');
  // Unknown decimals: shown as the raw whole number, never guessed.
  assert.equal(formatAmount(5n, null), '5');
});

test('listAllowances reads every page, leaves out zero allowances, and stops on repeats', async () => {
  const owner = newAddress();
  const token = newAddress();
  const spenders = Array.from({ length: 7 }, newAddress);
  const allowances = Object.fromEntries(spenders.map((s, i) => [s, i])); // the first is 0
  const node = fakeNode({ tokens: { [token]: { allowances: { [owner]: allowances } } } });
  const result = await listAllowances(node, token, owner, { pageSize: 3 });
  assert.equal(result.supported, true);
  assert.equal(result.complete, true);
  assert.equal(result.allowances.length, 6);
  assert.ok(result.allowances.every((a) => a.value > 0n));
  assert.equal(node.calls.filter((c) => c[2] === 'getAllowances').length, 3);

  // A contract that keeps returning the same first page does not loop forever.
  const looping = fakeNode({ tokens: { [token]: { repeat: true, allowances: { [owner]: allowances } } } });
  const again = await listAllowances(looping, token, owner, { pageSize: 3, maxPages: 50 });
  const firstPage = Object.entries(allowances).sort(([x], [y]) => (x < y ? -1 : 1)).slice(0, 3);
  assert.equal(again.allowances.length, firstPage.filter(([, v]) => v > 0).length);
  assert.equal(looping.calls.length, 2);

  // Too many pages: says it is incomplete.
  const capped = await listAllowances(fakeNode({ tokens: { [token]: { allowances: { [owner]: allowances } } } }), token, owner, { pageSize: 2, maxPages: 2 });
  assert.equal(capped.complete, false);
});

test('listAllowances: a token without get_allowances is "not supported", a dead node is an error', async () => {
  const owner = newAddress();
  const token = newAddress();
  const plain = await listAllowances(fakeNode({ tokens: { [token]: { noAllowances: true } } }), token, owner);
  assert.equal(plain.supported, false);
  const down = fakeNode({ readError: new NodeError('node did not answer in time', { kind: 'timeout' }) });
  await assert.rejects(listAllowances(down, token, owner), NodeError);
  await assert.rejects(listAllowances(down, token, 'not-an-address'), /owner is not a valid Koinos address/);
});

test('an error that is not an answer from the node is reported, never read as "no allowances"', async () => {
  const owner = newAddress();
  const token = newAddress();
  for (const error of [new TypeError('fetch failed'), new NodeError('no answer', { kind: 'network' })]) {
    const node = fakeNode({ readError: error });
    await assert.rejects(listAllowances(node, token, owner), (e) => e === error);
    const result = await checkWallet(node, owner, { extraTokens: [token], limits: { retryWaitsMs: [] } });
    assert.equal(result.failed.length, 1);
    assert.equal(result.unsupported.length, 0);
  }
  // A node that answers "unknown method" for account history has none.
  const plainNode = fakeNode({ historyError: new Error('{"error":"unknown method","code":-32601}') });
  assert.equal((await findApprovedTokens(plainNode, owner)).available, false);
  // But a node that cannot be reached is an error, not "no history".
  await assert.rejects(findApprovedTokens(fakeNode({ historyError: new TypeError('fetch failed') }), owner), /fetch failed/);
});

test('readTokenInfo: odd or hostile token data is cut down, not trusted', async () => {
  const token = newAddress();
  const info = await readTokenInfo(fakeNode({ tokens: { [token]: { name: `<script>${'x'.repeat(500)}`, symbol: 'A'.repeat(40), decimals: 99 } } }), token);
  assert.equal(info.name.length, 64);
  assert.equal(info.symbol.length, 16);
  assert.equal(info.decimals, null);
});

test('findApprovedTokens: finds tokens the owner approved, newest first, page by page', async () => {
  const owner = newAddress();
  const [t1, t2, t3] = [newAddress(), newAddress(), newAddress()];
  const other = newAddress();
  const history = {
    [owner]: [
      [await approveEvent(t1, owner, newAddress())],
      [{ source: t2, name: 'token.transfer_event', data: '', impacted: [owner] }],
      // Someone else approved OUR owner as a spender: not an allowance the owner gave.
      [await approveEvent(t3, other, owner)],
      [await approveEvent(t2, owner, newAddress())],
      [{ source: 'junk<b>', name: 'token.approve_event', data: '', impacted: [owner] }],
    ],
  };
  const node = fakeNode({ history });
  const found = await findApprovedTokens(node, owner, { pageSize: 2 });
  assert.deepEqual(found.tokens.sort(), [t1, t2].sort());
  assert.equal(found.complete, true);
  assert.equal(found.available, true);
  assert.equal(found.scanned, 5);
  assert.deepEqual(node.calls.map((c) => c[1].seq_num), [undefined, '2', '0']);

  const capped = await findApprovedTokens(fakeNode({ history }), owner, { pageSize: 2, maxEntries: 3 });
  assert.equal(capped.complete, false);
  assert.equal(capped.scanned, 3);
});

test('findApprovedTokens with untilTransaction: oldest first, stops at the set-up, later activity changes nothing', async () => {
  const owner = newAddress();
  const [t1, t2] = [newAddress(), newAddress()];
  const dust = Array.from({ length: 50 }, () => [{ source: t2, name: 'token.transfer_event', data: '', impacted: [owner] }]);
  const history = { [owner]: [[await approveEvent(t1, owner, newAddress())], { id: '0xsetup', events: [] }, ...dust, [await approveEvent(t2, owner, newAddress())]] };
  const node = fakeNode({ history });
  const found = await findApprovedTokens(node, owner, { pageSize: 1, maxEntries: 5, untilTransaction: '0xsetup' });
  assert.deepEqual(found, { tokens: [t1], scanned: 2, complete: true, available: true });
  assert.deepEqual(node.calls.map((c) => [c[1].seq_num, c[1].ascending]), [['0', true], ['1', true]]);
  // Without the limit the newest-first scan of the same history is incomplete: that is what this avoids.
  assert.equal((await findApprovedTokens(fakeNode({ history }), owner, { pageSize: 10, maxEntries: 20 })).complete, false);
  // Never reaching the set-up transaction (wrong id, or capped first) is not complete.
  assert.equal((await findApprovedTokens(fakeNode({ history }), owner, { pageSize: 10, maxEntries: 100, untilTransaction: '0xother' })).complete, false);
  assert.equal((await findApprovedTokens(fakeNode({ history: { [owner]: [...dust, { id: '0xsetup', events: [] }] } }), owner, { pageSize: 10, maxEntries: 20, untilTransaction: '0xsetup' })).complete, false);
});

test('checkAccountAllowances: complete only when every part was read', async () => {
  const owner = newAddress();
  const [tok, odd, spender] = [newAddress(), newAddress(), newAddress()];
  const tokens = { [tok]: { allowances: { [owner]: { [spender]: 5 } } }, [odd]: { noAllowances: true } };
  const ok = await checkAccountAllowances(fakeNode({ tokens, history: { [owner]: [] } }), owner, { extraTokens: [tok] });
  assert.equal(ok.complete, true);
  assert.deepEqual(ok.rows.map((r) => [r.token.address, r.spender, r.value]), [[tok, spender, 5n]]);
  // No account history on the node.
  assert.equal((await checkAccountAllowances(fakeNode({ tokens, historyError: new Error('unknown method') }), owner, { extraTokens: [tok] })).complete, false);
  // History shows an approve on a token that can not list allowances.
  const unreadable = await checkAccountAllowances(fakeNode({ tokens, history: { [owner]: [[await approveEvent(odd, owner, spender)]] } }), owner);
  assert.equal(unreadable.complete, false);
  assert.deepEqual(unreadable.unreadable.map((t) => t.address), [odd]);
  // A node that fails while reading a token's allowances.
  assert.equal((await checkAccountAllowances(fakeNode({ tokens, history: { [owner]: [] }, readError: new TypeError('fetch failed') }), owner, { extraTokens: [tok], limits: { retryWaitsMs: [] } })).complete, false);
});

test('checkWallet: reads a busy node drops are asked again after a wait, so one dropped read does not stop a set-up', async () => {
  const owner = newAddress();
  const tok = newAddress();
  const node = fakeNode({ tokens: { [tok]: { allowances: { [owner]: {} } } }, history: { [owner]: [] } });
  const call = node.call;
  const read = node.readContract;
  let drops = 0;
  // The first history read and the first two token reads get no answer, like a public node in a burst.
  node.call = async (method, params) => {
    if (method === 'account_history.get_account_history' && drops === 0) { drops += 1; throw new TypeError('Failed to fetch'); }
    return call(method, params);
  };
  node.readContract = async (params) => {
    if (drops < 3) { drops += 1; throw new NodeError('timeout', { kind: 'timeout' }); }
    return read(params);
  };
  const r = await checkAccountAllowances(node, owner, { extraTokens: [tok], limits: { retryWaitsMs: [1, 1, 1] } });
  assert.equal(drops, 3);
  assert.equal(r.complete, true);
  assert.equal(r.failed.length, 0);
  // A node that never answers still ends as "could not check", after the waits.
  const dead = fakeNode({ tokens: {}, history: { [owner]: [] }, readError: new NodeError('timeout', { kind: 'timeout' }) });
  const reads = () => dead.calls.filter((c) => c[0] === 'read').length;
  const gone = await checkAccountAllowances(dead, owner, { extraTokens: [tok], limits: { retryWaitsMs: [1, 1] } });
  assert.equal(gone.complete, false);
  assert.equal(reads(), 3, 'one read and two more after the waits');
});

test('findApprovedTokens: a node without account history says so', async () => {
  const node = fakeNode({ historyError: new Error('unknown method: account_history.get_account_history') });
  const found = await findApprovedTokens(node, newAddress());
  assert.deepEqual(found, { tokens: [], scanned: 0, complete: false, available: false });
});

test('checkWallet: combines known, typed and discovered tokens, riskiest first', async () => {
  const owner = newAddress();
  const [koin, typed, found, plain, broken] = [newAddress(), newAddress(), newAddress(), newAddress(), newAddress()];
  const [s1, s2, s3] = [newAddress(), newAddress(), newAddress()];
  const tokens = {
    [koin]: { symbol: 'KOIN', allowances: { [owner]: { [s1]: 100 } } },
    [typed]: { symbol: 'TYP', allowances: { [owner]: { [s2]: 0 } } },
    [found]: { symbol: 'FND', allowances: { [owner]: { [s3]: UNLIMITED } } },
    [plain]: { symbol: 'OLD', noAllowances: true },
  };
  const history = { [owner]: [[await approveEvent(found, owner, s3)]] };
  const steps = [];
  const node = fakeNode({ tokens, history });
  const result = await checkWallet(node, owner, {
    knownTokens: [koin], extraTokens: [typed, plain, broken, koin, 'nonsense'], onProgress: (p) => steps.push(p.step),
  });
  assert.deepEqual(result.rows.map((r) => [r.token.symbol, r.spender, r.unlimited]), [['FND', s3, true], ['KOIN', s1, false]]);
  assert.deepEqual(result.checked.map((t) => t.symbol).sort(), ['FND', 'KOIN', 'TYP']);
  assert.deepEqual(result.unsupported.map((t) => t.symbol), ['OLD', null]); // null: no contract there at all
  assert.equal(result.failed.length, 0); // a missing contract reads as "not supported"
  // A token nobody approved on that cannot list allowances hides nothing; one this wallet approved on does.
  assert.equal(coverageGaps(result).any, false);
  const approved = coverageGaps({ ...result, history: { ...result.history, tokens: [result.unsupported[0].address] } });
  assert.deepEqual([approved.any, approved.retry, approved.unreadable.map((t) => t.symbol)], [true, false, ['OLD']]);
  for (const x of [{ history: { ...result.history, complete: false } }, { history: { ...result.history, available: false } }, { skipped: 1 }, { incomplete: ['x'] }, { failed: [{}] }]) {
    assert.equal(coverageGaps({ ...result, ...x }).any, true, JSON.stringify(x));
  }
  assert.equal(steps[0], 'history');
  assert.equal(steps.filter((s) => s === 'token').length, 5);
});

test('checkWallet askEach: a token that cannot list is asked about each past spender, and what it says can be cancelled', async () => {
  const [owner, token, s1, s2, s3] = Array.from({ length: 5 }, newAddress);
  const history = { [owner]: [[await approveEvent(token, owner, s1)], [await approveEvent(token, owner, s2), await approveEvent(token, s3, owner)]] };
  const tokens = { [token]: { symbol: 'UP', noAllowances: true, allowances: { [owner]: { [s1]: UNLIMITED, [s2]: 0 } } } };
  const node = fakeNode({ tokens, history });
  const r = await checkWallet(node, owner, { askEach: true });
  assert.deepEqual(r.rows.map((x) => [x.token.symbol, x.spender, x.unlimited]), [['UP', s1, true]]);
  assert.equal(r.checked[0].asked, true);
  assert.equal(coverageGaps(r).any, false);
  assert.equal(node.calls.filter((c) => c[2] === 'allowance').length, 2, 'an approval given TO this wallet is not asked about');
  // The checks for sealed contracts do not use it: such a token is still refused there.
  assert.equal(coverageGaps(await checkWallet(fakeNode({ tokens, history }), owner)).unreadable.length, 1);
  assert.equal((await checkAccountAllowances(fakeNode({ tokens, history }), owner)).complete, false);
});

test('checkWallet askEach: anything not fully answered stays a gap, never "nothing to do"', async () => {
  const [owner, token, s1, s2] = Array.from({ length: 4 }, newAddress);
  const event = await approveEvent(token, owner, s1);
  const make = (events, over = {}) => fakeNode({ tokens: { [token]: { symbol: 'UP', noAllowances: true, allowances: { [owner]: { [s1]: 0 } }, ...over } }, history: { [owner]: [events] } });
  // An approval in the history that can't be read: a spender may be missing.
  const unread = await checkWallet(make([event, { ...event, data: '!!' }]), owner, { askEach: true });
  assert.equal(coverageGaps(unread).unreadable.length, 1);
  // The token refuses the question.
  const refuses = make([event]);
  const read = refuses.readContract;
  refuses.readContract = async (op) => { if (ENTRY[op.entry_point] === 'allowance') throw new Error('unknown entry point'); return read(op); };
  assert.equal(coverageGaps(await checkWallet(refuses, owner, { askEach: true })).unreadable.length, 1);
  // The node does not answer it: a failed check, to try again.
  const silent = make([event]);
  silent.readContract = async (op) => { if (ENTRY[op.entry_point] === 'allowance') throw new NodeError('timeout', { kind: 'timeout' }); return read.call(silent, op); };
  const lost = await checkWallet(silent, owner, { askEach: true, limits: { retryWaitsMs: [] } });
  assert.deepEqual([lost.failed.length, coverageGaps(lost).retry], [1, true]);
  // More spenders than are asked: what was found is shown, and the token stays a gap.
  const many = make([event, await approveEvent(token, owner, s2)], { allowances: { [owner]: { [s1]: 7, [s2]: 7 } } });
  const cut = await checkWallet(many, owner, { askEach: true, limits: { askedSpenders: 1 } });
  assert.deepEqual([cut.rows.length, coverageGaps(cut).unreadable.length], [1, 1]);
});

test('checkWallet askEach: one lost or garbled answer never hides the spending rights that were read (review M2, L3)', async () => {
  const [owner, token, s1, s2, s3] = Array.from({ length: 5 }, newAddress);
  const events = await Promise.all([s1, s2, s3].map((s) => approveEvent(token, owner, s)));
  const run = async (reply) => {
    const node = fakeNode({ tokens: { [token]: { symbol: 'UP', noAllowances: true, allowances: { [owner]: { [s1]: UNLIMITED, [s2]: 9, [s3]: '9007199254740993' } } } }, history: { [owner]: [events] } });
    const real = node.readContract;
    node.readContract = async (op) => (ENTRY[op.entry_point] === 'allowance' && (await serializer.deserialize(op.args, 'token.allowance_args')).spender === s2 ? reply() : real(op));
    const r = await checkWallet(node, owner, { askEach: true, limits: { retryWaitsMs: [] } });
    assert.deepEqual(r.rows.map((x) => [x.spender, x.value]).sort(), [[s1, UNLIMITED], [s3, 9007199254740993n]].sort(), 'the others can be cancelled, exact to the last digit');
    assert.equal(coverageGaps(r).any, true);
    assert.equal(r.checked.length, 0, 'not counted as checked');
    return coverageGaps(r);
  };
  assert.equal((await run(() => { throw new NodeError('no answer', { kind: 'network' }); })).retry, true);
  for (const bytes of [[0x0a, 0x00], [0x08], [0x0a, 0x01, 0x35], [0x10, 0x01]]) {
    const gaps = await run(() => ({ result: utils.encodeBase64url(Uint8Array.from(bytes)) }));
    assert.deepEqual([gaps.retry, gaps.unreadable.length], [false, 1], `${bytes}: the token's own answer, so trying again would not help`);
  }
});

test('checkWallet askEach: an empty list that does not say whose it is proves nothing (review M5)', async () => {
  const [owner, token, s1] = Array.from({ length: 3 }, newAddress);
  const node = fakeNode({ tokens: { [token]: { symbol: 'UP', allowances: { [owner]: { [s1]: 7 } } } }, history: { [owner]: [[await approveEvent(token, owner, s1)]] } });
  const real = node.readContract;
  node.readContract = async (op) => (ENTRY[op.entry_point] === 'getAllowances' ? { result: '' } : real(op));
  const r = await checkWallet(node, owner, { askEach: true });
  assert.deepEqual(r.rows.map((x) => [x.spender, x.value]), [[s1, 7n]]);
  assert.equal(r.checked[0].asked, true);
});

test('checkWallet: a dead node shows as failed tokens, and history trouble does not stop the check', async () => {
  const owner = newAddress();
  const token = newAddress();
  const down = fakeNode({ readError: new NodeError('the node did not answer in time', { kind: 'timeout' }), historyError: new NodeError('x', { kind: 'network' }) });
  const result = await checkWallet(down, owner, { extraTokens: [token], limits: { retryWaitsMs: [] } });
  assert.equal(result.rows.length, 0);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].address, token);
  assert.match(result.history.error, /x|node/); // shown as "could not read the history", not "no history"
});

test('checkWallet: KOIN or VHP saying "no get_allowances" is a failure, not "cannot list"', async () => {
  const owner = newAddress();
  const koin = newAddress();
  const result = await checkWallet(fakeNode({ tokens: { [koin]: { noAllowances: true } } }), owner, { knownTokens: [koin] });
  assert.equal(result.unsupported.length, 0);
  assert.equal(result.failed.length, 1);
});

test('findApprovedTokens: a failure part way keeps the tokens found so far', async () => {
  const owner = newAddress();
  const t1 = newAddress();
  const node = fakeNode({ history: { [owner]: [[], [], [await approveEvent(t1, owner, newAddress())]] } });
  const call = node.call;
  let n = 0;
  node.call = async (method, params) => {
    if (method === 'account_history.get_account_history' && ++n === 2) throw new NodeError('timeout', { kind: 'timeout' });
    return call(method, params);
  };
  const found = await findApprovedTokens(node, owner, { pageSize: 1 });
  assert.deepEqual(found.tokens, [t1]);
  assert.equal(found.complete, false);
  assert.ok(found.error);
});

test('assertNetwork: mainnet must be mainnet, a test chain must not be', async () => {
  await assertNetwork(fakeNode({ chainId: MAINNET_CHAIN_ID }), 'mainnet');
  await assertNetwork(fakeNode(), 'test');
  await assert.rejects(assertNetwork(fakeNode(), 'mainnet'), /not Koinos mainnet/);
  await assert.rejects(assertNetwork(fakeNode({ chainId: MAINNET_CHAIN_ID }), 'test'), /MAINNET/);
  await assert.rejects(assertNetwork(fakeNode(), 'other'), /network must be/);
});

test('buildRevokeOperations: approve(owner, spender, 0) for each item, checked', async () => {
  const owner = newAddress();
  const items = [{ token: newAddress(), spender: newAddress() }, { token: newAddress(), spender: newAddress() }];
  const ops = await buildRevokeOperations(owner, items);
  assert.equal(ops.length, 2);
  for (const [i, op] of ops.entries()) {
    assert.equal(op.call_contract.contract_id, items[i].token);
    assert.equal(op.call_contract.entry_point, M.approve.entry_point);
    const args = await serializer.deserialize(op.call_contract.args, 'token.approve_args');
    assert.deepEqual({ owner: args.owner, spender: args.spender, value: String(args.value ?? '0') }, { owner, spender: items[i].spender, value: '0' });
  }
  await assert.rejects(buildRevokeOperations(owner, []), /at least one/);
  await assert.rejects(buildRevokeOperations(owner, [items[0], items[0]]), /listed twice/);
  await assert.rejects(buildRevokeOperations(owner, [{ token: 'x', spender: items[0].spender }]), /token is not a valid/);
  await assert.rejects(buildRevokeOperations('x', items), /owner is not a valid/);
  const many = Array.from({ length: MAX_REVOKES_PER_TX + 1 }, () => ({ token: newAddress(), spender: newAddress() }));
  await assert.rejects(buildRevokeOperations(owner, many), /at most 10/);
});

test('verifyTransaction refuses anything but the cancels that were built', async () => {
  const owner = newAddress();
  const items = [{ token: newAddress(), spender: newAddress() }];
  const good = { header: { payer: owner }, operations: await buildRevokeOperations(owner, items) };
  await verifyTransaction(good, owner, items);

  const variants = {
    'another payer': { ...good, header: { payer: newAddress() } },
    'another payee': { ...good, header: { payer: owner, payee: newAddress() } },
    'extra op': { ...good, operations: [...good.operations, ...good.operations] },
    'other token': { ...good, operations: [{ call_contract: { ...good.operations[0].call_contract, contract_id: newAddress() } }] },
    transfer: { ...good, operations: [{ call_contract: { ...good.operations[0].call_contract, entry_point: M.transfer.entry_point } }] },
    'upload': { ...good, operations: [{ upload_contract: {} }] },
  };
  for (const [what, tx] of Object.entries(variants)) {
    await assert.rejects(verifyTransaction(tx, owner, items), /Nothing was sent/, what);
  }
  const nonZero = await new Contract({ id: items[0].token, abi: utils.tokenAbi }).functions.approve({ owner, spender: items[0].spender, value: '1' }, { onlyOperation: true });
  await assert.rejects(verifyTransaction({ header: { payer: owner }, operations: [nonZero.operation] }, owner, items), /not set the allowance to 0/);
  const otherSpender = await new Contract({ id: items[0].token, abi: utils.tokenAbi }).functions.approve({ owner, spender: newAddress(), value: '0' }, { onlyOperation: true });
  await assert.rejects(verifyTransaction({ header: { payer: owner }, operations: [otherSpender.operation] }, owner, items), /not set the allowance to 0/);
});

test('revokeAllowances refuses before signing when the wallet or network is wrong', async () => {
  const owner = newAddress();
  const items = [{ token: newAddress(), spender: newAddress() }];
  let signed = 0;
  const signer = (address) => ({ getAddress: () => address, signTransaction: async (tx) => { signed += 1; return tx; } });
  await assert.rejects(revokeAllowances({ provider: fakeNode(), signer: signer(newAddress()), owner, items, network: 'test' }), /not the wallet/);
  await assert.rejects(revokeAllowances({ provider: fakeNode({ chainId: MAINNET_CHAIN_ID }), signer: signer(owner), owner, items, network: 'test' }), /MAINNET/);
  await assert.rejects(revokeAllowances({ provider: fakeNode(), signer: signer(owner), owner, items, network: 'mainnet' }), /not Koinos mainnet/);
  await assert.rejects(revokeAllowances({ provider: fakeNode(), signer: undefined, owner, items, network: 'test' }), /signer are required/);
  assert.equal(signed, 0);
});

test('revokeAllowances refuses a wallet that signs something else', async () => {
  const owner = newAddress();
  const items = [{ token: newAddress(), spender: newAddress() }];
  const node = fakeNode();
  Object.assign(node, {
    async getAccountRc() { return '100000000000'; },
    async getNextNonce() { return 'KAE='; },
    async sendTransaction(tx, broadcast) {
      node.sent.push(broadcast);
      return { receipt: { rc_used: '1400000', reverted: false }, transaction: tx };
    },
  });
  // A "wallet" that swaps in a transfer when asked to sign for real.
  let calls = 0;
  const evil = {
    getAddress: () => owner,
    async signTransaction(tx) {
      calls += 1;
      if (calls === 2) tx.operations = [{ call_contract: { ...tx.operations[0].call_contract, entry_point: M.transfer.entry_point } }];
      tx.signatures = ['AAAA'];
      return tx;
    },
  };
  await assert.rejects(revokeAllowances({ provider: node, signer: evil, owner, items, network: 'test' }), /not the cancel that was built/);
  assert.deepEqual(node.sent, [false]); // only the dry run reached the node, never a broadcast
});

test('describeError: a wallet "no" only while the wallet is asked; safety stops and "maybe sent" are never reworded', () => {
  const wallet = (m) => Object.assign(new Error(m), { fromWallet: true });
  assert.equal(describeError(wallet('Transaction rejected by user'), 'sign'), 'You said no in Kondor. Nothing was sent.');
  assert.equal(describeError(wallet('request denied'), 'estimate'), 'You said no in Kondor. Nothing was sent.');
  // The same words from the node (not the wallet) are not a wallet "no".
  assert.notEqual(describeError(new Error('permission denied'), 'estimate'), 'You said no in Kondor. Nothing was sent.');
  // After sending: never "nothing was sent".
  const late = describeError(new NodeError('The Koinos node did not answer within 10 seconds.', { kind: 'timeout' }), 'wait');
  assert.match(late, /was sent/);
  assert.doesNotMatch(late, /Nothing/);
  const maybe = new SubmitUnknownError('The node closed the connection; the transaction may have gone through. Check 0x12', { id: '0x12' });
  assert.match(describeError(maybe, 'send'), /may have gone through/);
  assert.match(describeError(new Error('The transaction is not the cancel that was built (x). Nothing was sent.'), 'sign'), /^Stopped for your safety/);
  assert.match(describeError(new Error('connection closed'), 'sign'), /connection closed/);
});

// A fake node that accepts transactions, for the happy path and the chain id checks.
function sendingNode(options) {
  const node = fakeNode(options);
  node.sent = [];
  Object.assign(node, {
    async getAccountRc() { return '100000000000'; },
    async getNextNonce() { return 'KAE='; },
    async getHeadInfo() { return { head_topology: { id: '0xhead', height: '7' } }; },
    // Its block keeps what was sent.
    async call() { return { block_items: [{ receipt: { transaction_receipts: node.sent.map(({ id }) => ({ id, reverted: false })) } }] }; },
    async sendTransaction(tx, broadcast) {
      node.sent.push({ id: tx.id, broadcast, rcLimit: tx.header.rc_limit, chainId: tx.header.chain_id, signatures: tx.signatures.length });
      return { receipt: { rc_used: '1400000', reverted: false }, transaction: { ...tx, wait: async () => ({ blockNumber: 7 }) } };
    },
  });
  return node;
}

test('revokeAllowances: dry run with broadcast false, then the real one with a small Mana limit', async () => {
  const owner = new Signer({ privateKey: randomBytes(32) });
  const token = newAddress();
  const spender = newAddress();
  const node = sendingNode({ tokens: { [token]: { allowances: {} } } });
  owner.provider = node;
  const steps = [];
  const result = await revokeAllowances({ provider: node, signer: owner, owner: owner.getAddress(), items: [{ token, spender }], network: 'test', onStep: (s) => steps.push(s) });
  assert.deepEqual(node.sent.map((x) => x.broadcast), [false, true]);
  assert.equal(node.sent[0].rcLimit, '100000000000'); // the dry run may use all Mana; it is not kept
  assert.ok(BigInt(node.sent[1].rcLimit) < 2_000_000n, `real limit ${node.sent[1].rcLimit}`);
  assert.ok(node.sent.every((x) => x.chainId === TEST_CHAIN_ID && x.signatures === 1));
  assert.deepEqual(steps, ['estimate', 'sign', 'send', 'wait', 'confirm']);
  assert.deepEqual(result.confirmed.map((c) => c.value), [0n]);
  assert.equal(result.blockNumber, 7);
});

test('revokeAllowances: a node that changes its chain id after the check gets nothing signed for real', async () => {
  const owner = new Signer({ privateKey: randomBytes(32) });
  const token = newAddress();
  const node = sendingNode({ tokens: { [token]: {} } });
  let asked = 0;
  node.getChainId = async () => (++asked === 1 ? TEST_CHAIN_ID : MAINNET_CHAIN_ID);
  let signs = 0;
  const signer = { getAddress: () => owner.getAddress(), signTransaction: async (tx) => { signs += 1; return owner.signTransaction(tx); } };
  const result = await revokeAllowances({ provider: node, signer, owner: owner.getAddress(), items: [{ token, spender: newAddress() }], network: 'test' }).catch((e) => e);
  // The chain id from the check is written into the transaction: koilib never asks again.
  assert.equal(asked, 1);
  assert.ok(!(result instanceof Error), String(result?.message));
  assert.ok(node.sent.every((x) => x.chainId === TEST_CHAIN_ID));
  assert.equal(signs, 2);
});

test('verifyTransaction: missing payer, other chain, and wallet-changed header fields are refused', async () => {
  const owner = newAddress();
  const items = [{ token: newAddress(), spender: newAddress() }];
  const operations = await buildRevokeOperations(owner, items);
  const header = { payer: owner, chain_id: TEST_CHAIN_ID, rc_limit: '1500000', nonce: 'KAE=', operation_merkle_root: 'abc' };
  await verifyTransaction({ header, operations }, owner, items, { chainId: TEST_CHAIN_ID, network: 'test', operations, header });
  const bad = {
    'no payer': [{ ...header, payer: undefined }, {}],
    'other chain': [{ ...header, chain_id: 'other' }, { chainId: TEST_CHAIN_ID }],
    mainnet: [{ ...header, chain_id: MAINNET_CHAIN_ID }, { network: 'test' }],
    'rc limit raised': [{ ...header, rc_limit: '100000000000' }, { header }],
    'nonce changed': [{ ...header, nonce: 'KAI=' }, { header }],
  };
  for (const [what, [h, expect]] of Object.entries(bad)) {
    await assert.rejects(verifyTransaction({ header: h, operations }, owner, items, expect), /Nothing was sent/, what);
  }
  // A wallet may hand back the same operation with keys in another order or the entry point as text.
  const c = operations[0].call_contract;
  const reordered = [{ call_contract: { args: c.args, entry_point: String(c.entry_point), contract_id: c.contract_id } }];
  await verifyTransaction({ header, operations: reordered }, owner, items, { operations });
  const extraField = [{ call_contract: { ...operations[0].call_contract, args: `${operations[0].call_contract.args}` } }];
  extraField[0].call_contract.extra = 1;
  await assert.rejects(verifyTransaction({ header, operations: extraField }, owner, items, { operations }), /was changed/);
});

test('revokeAllowances: a wallet that raises the Mana limit or changes the id is refused before sending', async () => {
  for (const change of [(tx) => { tx.header.rc_limit = '100000000000'; }, (tx) => { tx.id = '0x1220' + '00'.repeat(32); }]) {
    const owner = new Signer({ privateKey: randomBytes(32) });
    const token = newAddress();
    const node = sendingNode({ tokens: { [token]: {} } });
    let n = 0;
    const signer = {
      getAddress: () => owner.getAddress(),
      async signTransaction(tx) {
        n += 1;
        const signed = await owner.signTransaction(JSON.parse(JSON.stringify(tx)));
        if (n === 2) change(signed);
        return signed;
      },
    };
    await assert.rejects(revokeAllowances({ provider: node, signer, owner: owner.getAddress(), items: [{ token, spender: newAddress() }], network: 'test' }), /Nothing was sent/);
    assert.deepEqual(node.sent.map((x) => x.broadcast), [false]);
  }
});

// ---- item 72: revoke many at once ----

test('revokeBatches: transactions of at most 10, in order; refuses empty, repeats and more than 100', () => {
  const owner = newAddress();
  const token = newAddress();
  const items = Array.from({ length: 23 }, () => ({ token, spender: newAddress() }));
  const batches = revokeBatches(owner, items);
  assert.deepEqual(batches.map((b) => b.length), [10, 10, 3]);
  assert.deepEqual(batches.flat(), items);
  assert.deepEqual(revokeBatches(owner, items.slice(0, 10)).map((b) => b.length), [10]);
  assert.throws(() => revokeBatches(owner, []), /at least one/);
  assert.throws(() => revokeBatches(owner, [items[0], items[0]]), /listed twice/);
  const many = Array.from({ length: MAX_REVOKES_IN_ONE_GO + 1 }, () => ({ token, spender: newAddress() }));
  assert.throws(() => revokeBatches(owner, many), /at most 100/);
  assert.equal(revokeBatches(owner, many.slice(0, MAX_REVOKES_IN_ONE_GO)).length, MAX_REVOKES_IN_ONE_GO / MAX_REVOKES_PER_TX);
  assert.throws(() => revokeBatches(owner, [{ token, spender: 'nope' }]), /spender/);
  assert.throws(() => revokeBatches('nope', items), /owner/);
  assert.throws(() => revokeBatches(owner, items, { size: 11 }), /1 to 10/);
});

test('revokeInBatches: one revokeAllowances per batch, one after another, every option passed on', async () => {
  const owner = newAddress();
  const token = newAddress();
  const items = Array.from({ length: 21 }, () => ({ token, spender: newAddress() }));
  const calls = [];
  const events = [];
  const revoke = async (opts) => {
    calls.push(opts);
    return { transactionId: `tx${calls.length}`, blockNumber: calls.length, confirmed: opts.items.map((i) => ({ ...i, value: 0n })) };
  };
  const out = await revokeInBatches({
    provider: 'P', signer: 'S', owner, items, network: 'test', onStep: 'STEP', revoke,
    onBatch: (w) => events.push(['batch', w.batch, w.of, w.items.length]),
    onDone: (r, w) => events.push(['done', r.transactionId, w.batch]),
  });
  assert.equal(out.batches, 3);
  assert.equal(out.confirmed.length, 21);
  assert.deepEqual(calls.map((c) => c.items.length), [10, 10, 1]);
  for (const c of calls) {
    assert.equal(c.provider, 'P');
    assert.equal(c.signer, 'S');
    assert.equal(c.owner, owner);
    assert.equal(c.network, 'test');
    assert.equal(c.onStep, 'STEP');
    assert.equal(c.onBatch, undefined, 'its own callbacks are not passed to each transaction');
  }
  assert.deepEqual(events, [['batch', 1, 3, 10], ['done', 'tx1', 1], ['batch', 2, 3, 10], ['done', 'tx2', 2], ['batch', 3, 3, 1], ['done', 'tx3', 3]]);
});

test('revokeInBatches: stops at the first batch that fails (or the person says no); earlier batches stay done', async () => {
  const owner = newAddress();
  const token = newAddress();
  const items = Array.from({ length: 25 }, () => ({ token, spender: newAddress() }));
  let n = 0;
  const revoke = async (opts) => {
    n += 1;
    if (n === 2) throw new Error('The person said no in the wallet.');
    return { confirmed: opts.items.map((i) => ({ ...i, value: 0n })) };
  };
  const done = [];
  await assert.rejects(revokeInBatches({ owner, items, revoke, onDone: (r) => done.push(r) }), (e) => {
    assert.match(e.message, /said no/);
    assert.equal(e.batch, 2);
    assert.equal(e.of, 3);
    assert.equal(e.results.length, 1);
    return true;
  });
  assert.equal(n, 2, 'the third batch is never tried');
  assert.equal(done.length, 1);
  // A bad list is refused before anything is asked.
  n = 0;
  await assert.rejects(revokeInBatches({ owner, items: [items[0], items[0]], revoke }), /listed twice/);
  assert.equal(n, 0);
});

test('revokeInBatches with the real revokeAllowances: a wrong signer is refused before anything is sent', async () => {
  const owner = newAddress();
  const token = newAddress();
  const items = Array.from({ length: 12 }, () => ({ token, spender: newAddress() }));
  const node = fakeNode();
  const signer = new Signer({ privateKey: randomBytes(32) });
  await assert.rejects(revokeInBatches({ provider: node, signer, owner, items, network: 'test' }), (e) => /not the wallet/.test(e.message) && e.batch === 1);
  assert.deepEqual(node.sent, []);
});

test('revokeInBatches (review): a problem in the page\'s own onDone never turns a landed batch into a failure', async () => {
  const owner = newAddress();
  const token = newAddress();
  const items = Array.from({ length: 15 }, () => ({ token, spender: newAddress() }));
  let n = 0;
  const revoke = async (opts) => { n += 1; return { confirmed: opts.items.map((i) => ({ ...i, value: 0n })) }; };
  const out = await revokeInBatches({ owner, items, revoke, onDone: () => { throw new Error('render broke'); } });
  assert.equal(n, 2);
  assert.equal(out.confirmed.length, 15);
});

test('allowance page (review): each batch starts its step afresh, and a batch that may have landed is never called "not sent"', () => {
  const app = readFileSync(new URL('../../../site/allowances/app.js', import.meta.url), 'utf8');
  assert.match(app, /onBatch: \(w\) => \{ where = w; step = 'start'; \}/);
  assert.match(app, /const maybeSent = Boolean\(error\?\.unconfirmed\) \|\| step === 'confirm';/);
  assert.match(app, /pick\.disabled = state\.busy \|\| !canRevoke\(\);/);
  assert.match(app, /button\.disabled = state\.busy \|\| !canRevoke\(\);/);
});

test('a garbled or nameless list is never "no allowances": not on the page, not before a set-up (review N1, N2, N5)', async () => {
  const [owner, token, s1] = Array.from({ length: 3 }, newAddress);
  const event = await approveEvent(token, owner, s1);
  const make = (reply, events = []) => {
    const node = fakeNode({ tokens: { [token]: { symbol: 'UP' } }, history: { [owner]: events } });
    const real = node.readContract;
    node.readContract = async (op) => {
      if (ENTRY[op.entry_point] === 'getAllowances') return { result: utils.encodeBase64url(Uint8Array.from(reply)) };
      if (ENTRY[op.entry_point] === 'allowance') throw new Error('unknown entry point');
      return real(op);
    };
    return node;
  };
  const deps = { readNonce: async () => 0 };
  for (const [what, reply] of [['cut off', [0x12, 0x05, 0x01]], ['no owner', []]]) {
    const typed = await checkWallet(make(reply), owner, { extraTokens: [token], askEach: true });
    assert.deepEqual([typed.checked.length, coverageGaps(typed).any], [0, true], what);
    // An approval in the history that can't be read: nobody to ask about, so still a gap.
    const unread = await checkWallet(make(reply, [[{ ...event, data: '!!' }]]), owner, { askEach: true });
    assert.deepEqual([unread.checked.length, coverageGaps(unread).any], [0, true], what);
    await assert.rejects(checkSetupAccount(make(reply), owner, { tokens: [token], deps }), /Could not check every allowance/, what);
    await assert.rejects(assertNoAllowances(make(reply), owner, [token]), /Could not read the allowances/, what);
  }
  // A clear, empty answer passes all of them.
  const clear = () => fakeNode({ tokens: { [token]: { symbol: 'UP' } }, history: { [owner]: [] } });
  assert.equal(coverageGaps(await checkWallet(clear(), owner, { extraTokens: [token], askEach: true })).any, false);
  await checkSetupAccount(clear(), owner, { tokens: [token], deps });
  await assertNoAllowances(clear(), owner, [token]);
});
