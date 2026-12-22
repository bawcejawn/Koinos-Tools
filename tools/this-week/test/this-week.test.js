// This week on Koinos: every rule of the build step and of what the page shows, including the failure cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base58Decode, bytesToBase64url } from '../../kit/src/chain-read.js';
import {
  CHUNK, DAY, FUND, KOIN, NAMESERVICE, EP, addSnapshot, emptyState, foldBlocks, fundPlan, koindxPairsFrom, labelOf, prune,
  readFund, replacedBy, summarizeWeek, updateWeek, validateWeek, varints, voteUrl, weeklyPairs,
} from '../src/this-week.js';
import { loadPrevious, readKoindx, run, snapshotDue } from '../src/cli.js';

const A = '1GJxaZw2BPU7NhB7fuVGKfQxaQ3tkhVKb8';
const B = '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s';
const C = '1CcbVwFrj4X7zTgKdNLYRgi8Vt7BtcrJJa';
const P1 = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
const P2 = '1HGN9h47CzoFwU2bQZwe6BYoX4TM6pXc4b';
const T0 = Date.parse('2026-12-01T00:00:00Z');

// ---- tiny protobuf writer for pretend node answers ----
const vint = (n) => { const o = []; let v = BigInt(n); do { let b = Number(v & 127n); v >>= 7n; if (v) b |= 128; o.push(b); } while (v); return o; };
const fv = (f, n) => [...vint((f << 3) | 0), ...vint(n)];
const fb = (f, bytes) => [...vint((f << 3) | 2), ...vint(bytes.length), ...bytes];
const str = (s) => [...new TextEncoder().encode(s)];
const result = (arr) => ({ result: bytesToBase64url(Uint8Array.from(arr)) });

function block(h, ts, txs) {
  return { block_height: String(h), block: { header: { height: String(h), timestamp: String(ts) }, transactions: txs } };
}
const call = (payer, contract, id = `0x${payer.slice(1, 9)}${contract.slice(1, 9)}`) => ({ id, header: { payer }, operations: [{ call_contract: { contract_id: contract } }] });

test('foldBlocks: counts transactions, wallets and calls per UTC day, and moves the cursor', () => {
  const s = emptyState();
  foldBlocks(s, [
    block(10, T0 + 1000, [call(P1, A), call(P2, A), call(P1, B)]),
    block(11, T0 + DAY + 5, [call(P1, A), { id: 'x', header: { payer: 'not an address' }, operations: [{ call_contract: { contract_id: 'bad' } }] }]),
    { block_height: '12', block: { header: { height: '12' } } }, // no timestamp: skipped
  ]);
  assert.equal(s.cursor, 11);
  assert.equal(s.cursorAt, new Date(T0 + DAY + 5).toISOString());
  assert.deepEqual(s.days['2026-12-01'], { blocks: 1, tx: 3, calls: { [A]: 2, [B]: 1 }, payers: [P1, P2] });
  assert.deepEqual(s.days['2026-12-02'], { blocks: 1, tx: 2, calls: { [A]: 1 }, payers: [P1] });
});

test('foldBlocks: system changes are kept once each, with a checked target', () => {
  const s = emptyState();
  const tx = { id: '0xab', header: { payer: P1 }, operations: [{ set_system_contract: { contract_id: A, system_contract: true } }, { set_system_call: { call_id: 5, target: { system_call_bundle: { contract_id: '<b>x</b>' } } } }] };
  foldBlocks(s, [block(20, T0, [tx])]);
  foldBlocks(s, [block(20, T0, [tx])]); // the same block again
  assert.equal(s.system.length, 2);
  assert.deepEqual(s.system[0], { at: new Date(T0).toISOString(), h: 20, tx: '0xab', op: 'set_system_contract', target: A, on: true });
  assert.equal(s.system[1].target, null, 'a target that is not an address is dropped');
});

test('prune: old days and events go, only the busiest 100 contracts a day stay, labels expire, 10 snapshots kept', () => {
  const s = emptyState();
  const now = T0 + 20 * DAY;
  s.days['2026-12-01'] = { blocks: 1, tx: 1, calls: {}, payers: [] };
  const calls = {};
  for (let i = 0; i < 150; i += 1) calls[`1${String(i).padStart(30, 'A')}`] = i;
  s.days['2026-12-20'] = { blocks: 1, tx: 1, calls, payers: [] };
  s.system = [{ at: new Date(T0 - 40 * DAY).toISOString() }, { at: new Date(now).toISOString() }];
  s.labels = { [A]: { l: 'x', at: new Date(now - 31 * DAY).toISOString() }, [B]: { l: 'y', at: new Date(now).toISOString() } };
  s.koindx = Array.from({ length: 14 }, (_, i) => ({ at: new Date(T0 + i * DAY).toISOString(), pairs: [] }));
  prune(s, now);
  assert.deepEqual(Object.keys(s.days), ['2026-12-20']);
  assert.equal(Object.keys(s.days['2026-12-20'].calls).length, 100);
  assert.ok(!Object.values(s.days['2026-12-20'].calls).includes(0), 'the quietest were dropped');
  assert.equal(s.system.length, 1);
  assert.deepEqual(Object.keys(s.labels), [B]);
  assert.equal(s.koindx.length, 10);
  assert.equal(s.koindx[0].at, new Date(T0 + 4 * DAY).toISOString());
});

test('KoinDX snapshots: one a day at most, only checked fields kept', () => {
  const s = emptyState();
  const pairs = koindxPairsFrom([
    { id: A, token0: { id: KOIN, symbol: 'koin' }, token1: { id: B, symbol: 'VHP<script>' }, reserveUSD: '100.5', volumeUSD: '2000', txCount: '7' },
    { id: 'not an address', token0: {}, token1: {} },
  ]);
  assert.equal(pairs[0].s0, 'KOIN');
  assert.ok(addSnapshot(s, pairs, T0));
  assert.deepEqual(s.koindx[0].pairs, [{ id: A, t0: KOIN, t1: B, s0: 'KOIN', s1: 'VHP<script>', usd: 100.5, vol: 2000, tx: 7 }]);
  assert.equal(addSnapshot(s, pairs, T0 + 3600e3), false, 'not again within 20 hours');
  assert.ok(addSnapshot(s, pairs, T0 + 21 * 3600e3));
  assert.equal(addSnapshot(emptyState(), [], T0), false, 'an empty list is never saved');
});

test('weeklyPairs: the change against the snapshot nearest a week back; trade counts never all-time', () => {
  const snap = (d, pairs) => ({ at: new Date(T0 + d * DAY).toISOString(), pairs });
  const hist = [
    snap(0, [{ id: A, vol: 100, tx: null, s0: 'KOIN', s1: 'VHP' }, { id: B, vol: 50, tx: 10, s0: 'KOIN', s1: 'vUSDT' }]),
    snap(1, [{ id: A, vol: 120, tx: 500, s0: 'KOIN', s1: 'VHP' }, { id: B, vol: 60, tx: 12, s0: 'KOIN', s1: 'vUSDT' }]),
    snap(8, [{ id: A, vol: 400, tx: 520, usd: 9, s0: 'KOIN', s1: 'VHP' }, { id: B, vol: 60, tx: 12, s0: 'KOIN', s1: 'vUSDT' }, { id: C, vol: 5, tx: 1 }]),
  ];
  const w = weeklyPairs(hist, T0 + 8 * DAY);
  assert.equal(w.from, hist[1].at, 'the snapshot 7 days before the last');
  assert.deepEqual(w.rows, [{ id: A, name: 'KOIN/VHP', t0: undefined, t1: undefined, vol: 280, tx: 20, usd: 9 }]);
  assert.equal(w.vol, 280);
  assert.equal(w.stale, false);
  assert.equal(weeklyPairs(hist.slice(0, 1), T0), null, 'one snapshot is not a week');
  assert.equal(weeklyPairs(hist, T0 + 12 * DAY).stale, true);
  // the base trade count comes from a snapshot that has one, never from "nothing"
  const w2 = weeklyPairs([snap(0, [{ id: A, vol: 1, tx: null }]), snap(7, [{ id: A, vol: 2, tx: 794209 }])], T0 + 7 * DAY);
  assert.equal(w2.rows[0].tx, 0);
});

test('fundPlan: most votes first, each its ask until the budget runs out', () => {
  const at = T0 + 10 * DAY;
  const run = { start: T0, end: T0 + 30 * DAY };
  const list = [
    { id: 1, votes: 10, koinMonth: 60, ...run },
    { id: 2, votes: 8, koinMonth: 60, ...run },
    { id: 3, votes: 6, koinMonth: 60, ...run },
    { id: 4, votes: 0, koinMonth: 10, ...run },
    { id: 5, votes: 9, koinMonth: 10, toFund: true, ...run },
    { id: 6, votes: 99, koinMonth: 10, start: at + DAY, end: at + 9 * DAY },
  ];
  const p = fundPlan({ at, budget: 100 }, list);
  assert.deepEqual(p.by[1], { rank: 1, gets: 60, kind: 'full' });
  assert.deepEqual(p.by[5], { rank: 2, gets: 10, kind: 'fund' });
  assert.deepEqual(p.by[2], { rank: 3, gets: 30, kind: 'partial' });
  assert.deepEqual(p.by[3], { rank: 4, gets: 0, kind: 'out' });
  assert.deepEqual(p.by[4], { rank: 5, gets: 0, kind: 'novotes' });
  assert.equal(p.by[6], undefined, 'not running on payout day');
  assert.equal(fundPlan({ at, budget: null }, list), null);
  assert.equal(fundPlan(null, list), null);
});

test('replacedBy and voteUrl', () => {
  const list = [{ id: 9, desc: '' }, { id: 12, desc: 'This replaces #9 (typo)' }];
  assert.equal(replacedBy(list, 9), 12);
  assert.equal(replacedBy(list, 12), null);
  assert.equal(voteUrl({ id: 12 }), 'https://kfs.koinscan.com/projects/12');
  for (const id of [0, -1, 1.5, '12', '12/../x', null]) assert.equal(voteUrl({ id }), null, String(id));
});

test('labelOf: our checked names plain, self-chosen names in quotes', () => {
  const data = { labels: { [A]: { l: 'Fogata pool', kind: 'known' }, [B]: { l: 'KOIN', kind: 'token' }, [C]: { l: 'koinos', kind: 'name' } } };
  assert.equal(labelOf(data, A), 'Fogata pool');
  assert.equal(labelOf(data, B), '"KOIN" token');
  assert.equal(labelOf(data, C), '"koinos" (name service)');
  assert.equal(labelOf(data, P1), '');
  assert.equal(labelOf(data, '__proto__'), '');
});

test('summarizeWeek: the 7 UTC days up to the last block, busiest first, fund sorted by votes', () => {
  const s = emptyState();
  for (let d = 0; d < 9; d += 1) foldBlocks(s, [block(100 + d, T0 + d * DAY + 60e3, [call(d % 2 ? P1 : P2, A), call(P1, d === 8 ? C : B)])]);
  s.system.push({ at: new Date(T0 + 7 * DAY).toISOString(), op: 'set_system_contract', target: A, on: false }, { at: new Date(T0).toISOString(), op: 'set_system_call', target: B });
  s.labels[A] = { l: 'Pool', kind: 'known', at: new Date(T0).toISOString() };
  s.fund = { projects: [
    { id: 1, title: 'Low', votes: 5, status: 'active', firstSeen: null },
    { id: 2, title: 'High', votes: 50, status: 'upcoming', firstSeen: new Date(T0 + 5 * DAY).toISOString() },
    { id: 3, title: 'Done', votes: 99, status: 'past' },
  ], payout: null };
  const w = summarizeWeek(s, T0 + 8 * DAY + 120e3);
  assert.equal(w.from, '2026-12-03');
  assert.equal(w.tx, 14);
  assert.equal(w.wallets, 2);
  assert.deepEqual(w.busiest.map((r) => [r.id, r.n, r.label]), [[A, 7], [B, 6], [C, 1]].map(([id, n]) => [id, n, id === A ? 'Pool' : '']));
  assert.deepEqual(w.system.map((e) => e.target), [A], 'only system changes inside the window');
  assert.deepEqual(w.fund.map((p) => [p.id, p.isNew]), [[2, true], [1, false]]);
  assert.equal(w.payout, null);
  assert.equal(w.koindx, null);
  assert.equal(summarizeWeek(emptyState(), T0), null);
  assert.equal(summarizeWeek(null, T0), null);
});

test('validateWeek catches damaged files', () => {
  assert.deepEqual(validateWeek(emptyState()), []);
  assert.ok(validateWeek(null).length);
  assert.ok(validateWeek({ ...emptyState(), standard: 'x' }).length);
  assert.ok(validateWeek({ ...emptyState(), days: { 'not a day': { tx: 1, payers: [], calls: {} } } }).length);
  assert.ok(validateWeek({ ...emptyState(), days: { '2026-12-01': { tx: 'x' } } }).length);
  assert.ok(validateWeek({ ...emptyState(), koindx: null }).length);
});

// ---- the build step against a pretend node ----
function pretendNode({ lib = 1000, fail = () => false, projects = [], names = {}, hole = null, total = null, packed = false } = {}) {
  const calls = [];
  const rpc = async (method, params) => {
    calls.push({ method, params });
    if (method === 'chain.get_head_info') return { last_irreversible_block: String(lib), head_topology: { id: '0xhead' } };
    if (method === 'block_store.get_blocks_by_height') {
      if (fail(params)) throw new Error('The node said: An internal server error has occurred');
      const items = [];
      for (let h = params.ancestor_start_height; h < params.ancestor_start_height + params.num_blocks && h <= lib; h += 1) if (h !== hole) items.push(block(h, T0 + h * 3000, [call(P1, A)]));
      return { block_items: items };
    }
    if (method === 'chain.read_contract') {
      if (params.contract_id === FUND && params.entry_point === EP.fundVars) {
        const times = [T0 - 10 * DAY, T0 + 40 * DAY];
        const f5 = packed ? fb(5, times.flatMap((t) => vint(t))) : times.flatMap((t) => fv(5, t));
        return result([...fv(2, total ?? projects.length), ...f5, ...fv(6, 100e8)]);
      }
      if (params.contract_id === FUND && params.entry_point === EP.fundProject) {
        const raw = Uint8Array.from(Buffer.from(params.args, 'base64url'));
        let id = 0; for (let i = raw.length - 1; i >= 1; i -= 1) id = id * 128 + (raw[i] & 127);
        const p = projects[id - 1] || { title: `#${id}`, raw: 0 };
        return result([...fv(1, id), ...fb(3, [...base58Decode(p.to || P1)]), ...fb(4, str(p.title)), ...fb(5, str('desc')), ...fv(6, 50e8), ...fv(7, T0), ...fv(8, T0 + 90 * DAY), ...fv(9, 1), ...fv(10, p.raw)]);
      }
      if (params.contract_id === KOIN && params.entry_point === EP.balanceOf) return result(fv(1, 300e8));
      if (params.contract_id === NAMESERVICE) {
        const id = Object.keys(names).find((k) => params.args === bytesToBase64url(Uint8Array.from([0x0a, 25, ...base58Decode(k)])));
        return id ? result(fb(1, fb(1, str(names[id])))) : {};
      }
      if (params.entry_point === EP.symbol && params.contract_id === B) return result(fb(1, str('KOIN')));
      throw new Error('no such method');
    }
    throw new Error(`unexpected ${method}`);
  };
  return { rpc, calls };
}

test('updateWeek: reads from the last cursor to the irreversible block, in batches, read calls only', async () => {
  const { rpc, calls } = pretendNode({ lib: 2500 });
  const s = { ...emptyState(), cursor: 100, cursorAt: new Date(T0).toISOString() };
  const out = await updateWeek({ rpc, state: s, now: T0 + 3000 * 2500, budgetMs: 60e3 });
  assert.equal(out.cursor, 2500);
  const reads = calls.filter((c) => c.method === 'block_store.get_blocks_by_height');
  assert.deepEqual(reads.map((c) => c.params.ancestor_start_height), [101, 101 + CHUNK, 101 + 2 * CHUNK]);
  for (const c of calls) assert.ok(['chain.get_head_info', 'block_store.get_blocks_by_height', 'chain.read_contract'].includes(c.method), c.method);
});

test('updateWeek: a node that fails a big batch is asked for smaller ones', async () => {
  const { rpc, calls } = pretendNode({ lib: 1300, fail: (p) => p.num_blocks > 250 });
  const out = await updateWeek({ rpc, state: { ...emptyState(), cursor: 1 }, now: T0 + 3000 * 1300, budgetMs: 60e3 });
  assert.equal(out.cursor, 1300);
  assert.deepEqual(calls.filter((c) => c.method === 'block_store.get_blocks_by_height').map((c) => c.params.num_blocks).slice(0, 4), [1000, 500, 250, 250]);
});

test('updateWeek: a node that keeps failing stops the read but keeps what was read', async () => {
  const { rpc } = pretendNode({ lib: 3000, fail: (p) => p.ancestor_start_height > 1000 });
  const logs = [];
  const out = await updateWeek({ rpc, state: { ...emptyState(), cursor: 1 }, now: T0 + 3000 * 3000, budgetMs: 60e3, log: (l) => logs.push(l) });
  assert.equal(out.cursor, 1001);
  assert.ok(logs.some((l) => /block read stopped/.test(l)));
});

test('updateWeek: a first run, or a gap longer than 9 days, starts a fresh 7 days', async () => {
  const lib = 300000;
  const fresh = lib - 7 * 28800;
  for (const state of [emptyState(), { ...emptyState(), cursor: 5, labels: { [A]: { l: 'kept', kind: 'name', at: new Date(T0).toISOString() } } }]) {
    const { rpc, calls } = pretendNode({ lib, fail: () => true });
    const out = await updateWeek({ rpc, state, now: T0, budgetMs: 60e3 });
    assert.equal(calls.find((c) => c.method === 'block_store.get_blocks_by_height').params.ancestor_start_height, fresh);
    assert.equal(out.cursor, 0, 'the old cursor is dropped');
    if (state.cursor) assert.equal(out.labels[A].l, 'kept', 'names survive the fresh start');
  }
});

test('updateWeek: fund votes in KOIN (raw / 1e8 / 20), names from our list first, self-chosen ones kept apart', async () => {
  const { rpc } = pretendNode({ lib: 50, projects: [{ title: 'Dev work', raw: 40e8 * 20 }, { title: 'Save', raw: 0, to: FUND }], names: { [A]: 'pool' } });
  const known = { [C]: 'Checked contract' };
  const s = { ...emptyState(), cursor: 1 };
  s.days['2026-12-01'] = { blocks: 1, tx: 1, calls: { [B]: 3, [C]: 2 }, payers: [] };
  s.labels[P2] = { l: 'Old known', kind: 'known', at: new Date(T0).toISOString() };
  const out = await updateWeek({ rpc, state: s, known, now: T0 + DAY, budgetMs: 60e3 });
  assert.deepEqual(out.fund.projects.map((p) => [p.title, p.votes, p.koinMonth, p.status, p.toFund]), [['Dev work', 40, 50, 'active', false], ['Save', 0, 50, 'active', true]]);
  assert.equal(out.fund.projects[0].firstSeen, null, 'first read ever: nothing is new');
  assert.equal(out.labels[A].kind, 'name');
  assert.equal(out.labels[B].kind, 'token');
  assert.equal(out.labels[C].kind, 'known');
  assert.equal(out.labels[P2], undefined, 'a name taken off our lists is forgotten');
  assert.equal(labelOf(out, B), '"KOIN" token', 'a contract calling itself KOIN never looks like the real one');
});

test('readFund: a proposal first seen after the first read is marked new', async () => {
  const { rpc } = pretendNode({ projects: [{ title: 'a', raw: 0 }, { title: 'b', raw: 0 }] });
  const prev = { projects: [{ id: 1, firstSeen: null }] };
  const f = await readFund(rpc, prev, T0);
  assert.deepEqual(f.projects.map((p) => p.firstSeen), [null, new Date(T0).toISOString()]);
  assert.equal(f.payout.at, T0 + 40 * DAY);
});

// ---- the command line's helpers ----
test('loadPrevious: missing starts new, damaged starts new, good is kept', async () => {
  const logs = [];
  const log = (l) => logs.push(l);
  const res = (status, body) => async () => ({ status, ok: status === 200, json: async () => body });
  assert.deepEqual(await loadPrevious('https://x.test/week.json', { fetchImpl: res(404), log }), emptyState());
  assert.deepEqual(await loadPrevious('https://x.test/week.json', { fetchImpl: res(200, { standard: 'evil' }), log }), emptyState());
  const good = { ...emptyState(), cursor: 7 };
  assert.equal((await loadPrevious('https://x.test/week.json', { fetchImpl: res(200, good), log })).cursor, 7);
  assert.deepEqual(await loadPrevious('https://x.test/week.json', { fetchImpl: async () => { throw new Error('down'); }, log, waitMs: 1 }), emptyState());
});

test('readKoindx reads every page; run() keeps the week when KoinDX is down', async () => {
  const pages = [];
  const page = (n) => Array.from({ length: n }, () => ({ id: A, token0: { id: KOIN, symbol: 'koin' }, token1: { id: B, symbol: 'VHP' }, volumeUSD: '1', txCount: '1' }));
  const fetchImpl = async (url) => { pages.push(url); const p = Number(new URL(url).searchParams.get('page')); return { ok: true, json: async () => ({ result: page(p === 1 ? 100 : 3) }) }; };
  assert.equal((await readKoindx(fetchImpl)).length, 103);
  assert.equal(pages.length, 2);
  const { rpc } = pretendNode({ lib: 20 });
  const logs = [];
  const out = await run({ previous: { ...emptyState(), cursor: 1 }, rpc, known: {}, fetchImpl: async () => ({ ok: false, status: 503 }), now: T0, budgetMs: 30e3, log: (l) => logs.push(l) });
  assert.equal(out.cursor, 20);
  assert.equal(out.koindx.length, 0);
  assert.ok(logs.some((l) => /KoinDX could not be read/.test(l)));
});

test('updateWeek: a node answer with a missing block never moves the cursor past the hole', async () => {
  const { rpc } = pretendNode({ lib: 500, hole: 300 });
  const out = await updateWeek({ rpc, state: { ...emptyState(), cursor: 100 }, now: T0 + 3000 * 500, budgetMs: 2000 });
  assert.ok(out.cursor < 300, `stopped before the hole (at ${out.cursor})`);
  assert.equal(out.cursor, 299);
});

test('readFund: the newest 100 proposals, and payout dates sent packed or one by one', async () => {
  const { rpc, calls } = pretendNode({ total: 130 });
  const f = await readFund(rpc, null, T0);
  assert.equal(f.projects.length, 100);
  assert.equal(f.projects[0].id, 31);
  assert.equal(f.projects.at(-1).id, 130);
  assert.ok(!calls.some((c) => c.params?.entry_point === EP.fundProject && Buffer.from(c.params.args, 'base64url')[1] === 1), 'proposal 1 is not read');
  for (const packed of [false, true]) {
    const { rpc: r2 } = pretendNode({ projects: [{ title: 'a', raw: 0 }], packed });
    assert.equal((await readFund(r2, null, T0)).payout.at, T0 + 40 * DAY, `packed: ${packed}`);
  }
  assert.deepEqual(varints([5n, Uint8Array.from([1, 0x80, 0x01])]), [5, 1, 128]);
});

test('validateWeek: hostile or odd files are refused, so neither the build nor the page uses them', () => {
  const ok = emptyState();
  ok.cursorAt = new Date(T0).toISOString();
  ok.days['2026-12-01'] = { blocks: 1, tx: 1, calls: { [A]: 2 }, payers: [P1] };
  assert.deepEqual(validateWeek(ok), []);
  const bad = (change) => { const f = structuredClone(ok); change(f); return validateWeek(f); };
  const cases = {
    'prototype key in calls': (f) => { f.days['2026-12-01'].calls = JSON.parse('{"__proto__": 5}'); },
    'constructor key in calls': (f) => { f.days['2026-12-01'].calls = { constructor: 5 }; },
    'a count that is not a number': (f) => { f.days['2026-12-01'].calls[A] = '9'; },
    'a payer that is not an address': (f) => { f.days['2026-12-01'].payers = ['<b>']; },
    'cursorAt not a string': (f) => { f.cursorAt = 5; },
    'a null KoinDX pair': (f) => { f.koindx = [{ at: f.cursorAt, pairs: [null] }]; },
    'a KoinDX pair with a non-string id': (f) => { f.koindx = [{ at: f.cursorAt, pairs: [{ id: 5, s0: 'a', s1: 'b', vol: 1, usd: 1, tx: 1 }] }]; },
    'too many snapshots': (f) => { f.koindx = Array.from({ length: 50 }, () => ({ at: f.cursorAt, pairs: [] })); },
    'a label for a non-address': (f) => { f.labels = { toString: { l: 'x', kind: 'name' } }; },
    'a label that is not text': (f) => { f.labels = { [A]: { l: 5, kind: 'name' } }; },
    'a system change with a bad target': (f) => { f.system = [{ at: f.cursorAt, op: 'x', target: 'javascript:1' }]; },
    'a fund proposal with a text id': (f) => { f.fund = { projects: [{ id: '1', title: '', desc: '', votes: 1, koinMonth: 1, start: 1, end: 2, status: 'active' }] }; },
    'a fund payout with a text date': (f) => { f.fund = { projects: [], payout: { at: 'soon', budget: 1 } }; },
    'too many days': (f) => { for (let i = 10; i < 30; i += 1) f.days[`2026-11-${i}`] = { blocks: 0, tx: 0, calls: {}, payers: [] }; },
  };
  for (const [name, change] of Object.entries(cases)) assert.ok(bad(change).length, name);
});

test('KoinDX is asked once a day at most, within its own time limit', async () => {
  const s = emptyState();
  assert.equal(snapshotDue(s, T0), true);
  addSnapshot(s, [{ id: A, s0: 'KOIN', s1: 'VHP', vol: 1, usd: 1, tx: 1 }], T0);
  assert.equal(snapshotDue(s, T0 + 3600e3), false);
  assert.equal(snapshotDue(s, T0 + 20 * 3600e3), true);
  const { rpc } = pretendNode({ lib: 20 });
  let asked = 0;
  await run({ previous: { ...s, cursor: 1 }, rpc, known: {}, fetchImpl: async () => { asked += 1; return { ok: true, json: async () => ({ result: [] }) }; }, now: T0 + 3600e3, budgetMs: 10e3, log: () => {} });
  assert.equal(asked, 0, 'not due: KoinDX is not asked');
  // the timer keeps the test process alive; the time limit must stop it long before it fires
  const slow = (url, { signal }) => new Promise((_, reject) => { const t = setTimeout(() => reject(new Error('never stopped')), 5000); signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); }); });
  const t = Date.now();
  await assert.rejects(readKoindx(slow, 50), /aborted/);
  assert.ok(Date.now() - t < 2000, 'the time limit stops a KoinDX that never answers');
});

test('KoinDX tile never shows "?": plain words for no reading, one reading, a late reading (walk-through, 2026-12-16)', async () => {
  const { koindxWait } = await import('../src/this-week.js');
  const at = Date.parse('2026-12-15T06:00:00Z');
  assert.match(koindxWait([], at).short, /Not read yet/);
  const one = [{ at: new Date(at).toISOString(), pairs: [] }];
  assert.equal(koindxWait(one, at + 3600e3).short, 'Tomorrow');
  assert.match(koindxWait(one, at + 3600e3).text, /2026-12-16 02:00 UTC/);
  assert.equal(koindxWait(one, at + 3 * 86400e3).short, 'Not read lately');
  assert.equal(koindxWait([...one, { at: new Date(at + 86400e3).toISOString(), pairs: [] }], at), null);
  const page = (await import('node:fs')).readFileSync(new URL('../../../site/this-week/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /value: [^\n]*'\?'/, 'no "?" tile values on the page');
});

test('a KoinDX pair is verified by what its contract holds, never by the names KoinDX shows', async () => {
  const { verifiedPair } = await import('../src/this-week.js');
  const UP = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';
  const FAKE = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
  const verified = new Map([[KOIN, 'KOIN'], [UP, 'UP']]);
  const row = (over = {}) => ({ id: A, name: 'KOIN/UP', t0: '', t1: UP, ...over });
  assert.deepEqual(verifiedPair(row(), verified, { [A]: [UP, KOIN] }), ['KOIN', 'UP'], 'KOIN first, although KoinDX gave it no address');
  assert.equal(verifiedPair(row(), verified, { [A]: [KOIN, FAKE] }), null, 'the contract holds another token than KoinDX says');
  assert.equal(verifiedPair(row(), verified, {}), null, 'a pair we do not know, with no address for KOIN');
  assert.deepEqual(verifiedPair(row({ t0: KOIN }), verified, {}), ['KOIN', 'UP'], 'a new pair with both addresses');
  assert.equal(verifiedPair(row({ t0: UP, t1: UP }), verified, null), null);
  assert.equal(verifiedPair(row(), null, { [A]: [UP, KOIN] }), null, 'no token list: no button');
});
