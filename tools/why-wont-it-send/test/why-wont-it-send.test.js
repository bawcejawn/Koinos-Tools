// Why won't it send?: reading the state (read calls only) and every verdict.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReader } from '../../kit/src/chain-read.js';
import { encodeNonce } from '../../fast-tx-research/src/back-to-back.js';
import { readSendState, diagnose, decodeNonce, sendCostFrom, msUntil, koinText, FALLBACK_SEND_RC, PENDING_LIMIT } from '../src/why-wont-it-send.js';

const ME = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc'; // a real address shape, only as text
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const u64 = (n) => Buffer.from([0x08, ...varint(BigInt(n))]).toString('base64url');
function varint(v) {
  const out = [];
  do { let b = Number(v & 0x7fn); v >>= 7n; if (v) b |= 0x80; out.push(b); } while (v);
  return out;
}

function fakeFetch(answers, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    const a = answers[method];
    const result = typeof a === 'function' ? a(params) : a;
    if (result === undefined) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'unknown method' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}
const node = ({ koin = 1_000_000_000n, rc = 1_000_000_000n, nonce = 5, pending = null, reserved = '0', mempool = true } = {}) => ({
  'chain.read_contract': (p) => (p.contract_id === KOIN ? { result: u64(koin) } : undefined),
  'chain.get_account_rc': { rc: String(rc) },
  'chain.get_account_nonce': { nonce: encodeNonce(nonce) },
  ...(mempool ? {
    'mempool.get_reserved_account_rc': { rc: reserved },
    'mempool.get_pending_nonce': pending === null ? {} : { nonce: encodeNonce(pending) },
  } : {}),
});

test('decodeNonce: koilib\'s encoding, none, and refusals', () => {
  for (const n of [0, 1, 127, 128, 300, 2 ** 40]) assert.equal(decodeNonce(encodeNonce(n)), BigInt(n));
  assert.equal(decodeNonce(undefined), null);
  assert.equal(decodeNonce(''), null);
  assert.throws(() => decodeNonce('CAE='), /nonce this page does not understand/);
  assert.throws(() => decodeNonce('KA'), /nonce/);
  assert.throws(() => decodeNonce('not base64!'), /nonce/);
});

test('readSendState: reads balance, Mana, nonces and held Mana with read calls only', async () => {
  const calls = [];
  const s = await readSendState(createReader({ fetch: fakeFetch(node({ pending: 7, reserved: '3000000' }), calls) }), ME);
  assert.deepEqual(s, { address: ME, koin: 1_000_000_000n, mana: 1_000_000_000n, reserved: 3_000_000n, chainNonce: 5n, pendingNonce: 7n, mempool: true });
  assert.deepEqual([...new Set(calls.map((c) => c.method))].sort(),
    ['chain.get_account_nonce', 'chain.get_account_rc', 'chain.read_contract', 'mempool.get_pending_nonce', 'mempool.get_reserved_account_rc']);
  assert.equal(calls.find((c) => c.method === 'mempool.get_pending_nonce').params.payee, ME);
});

test('readSendState: a node without mempool answers still gives the Mana; a typo sends nothing', async () => {
  const s = await readSendState(createReader({ fetch: fakeFetch(node({ mempool: false })) }), ME);
  assert.equal(s.mempool, false);
  assert.equal(s.pendingNonce, null);
  assert.equal(diagnose(s).findings.some((f) => f.id === 'no-mempool'), true);
  const calls = [];
  await assert.rejects(readSendState(createReader({ fetch: fakeFetch({}, calls) }), `${ME.slice(0, -1)}J`), /typo/);
  assert.equal(calls.length, 0);
});

const base = { koin: 1_000_000_000n, mana: 1_000_000_000n, reserved: 0n, chainNonce: 5n, pendingNonce: null, mempool: true };

test('diagnose: clear when nothing waits and there is Mana', () => {
  const d = diagnose(base);
  assert.equal(d.verdict, 'ok');
  assert.match(d.title, /Clear/);
  assert.deepEqual(d.findings.map((f) => f.id), ['clear']);
  assert.equal(d.canSend, 1_000_000_000n);
  assert.equal(diagnose({ ...base, pendingNonce: 5n }).verdict, 'ok', 'pending equal to chain = nothing waiting');
});

test('diagnose: a waiting send says there is no cancel and to wait; held Mana too', () => {
  const d = diagnose({ ...base, pendingNonce: 7n, reserved: 3_000_000n });
  assert.equal(d.verdict, 'waiting');
  assert.equal(d.waiting, 2);
  assert.match(d.findings[0].title, /2 sends are waiting/);
  assert.match(d.findings[0].says, /no cancel button.*about 2 minutes/);
  assert.ok(d.findings.some((f) => f.id === 'held' && /60 blocks/.test(f.says)));
  assert.equal(diagnose({ ...base, reserved: 1n }).verdict, 'waiting', 'held Mana alone: wait');
  const full = diagnose({ ...base, pendingNonce: 5n + BigInt(PENDING_LIMIT) });
  assert.ok(full.findings.some((f) => f.id === 'limit'));
});

test('diagnose: no KOIN, low Mana with the time it takes, KOIN busy as Mana', () => {
  const none = diagnose({ ...base, koin: 0n, mana: 0n });
  assert.equal(none.verdict, 'blocked');
  assert.ok(none.findings.some((f) => f.id === 'no-koin'));

  const low = diagnose({ ...base, mana: 1_000_000n }, { sendCost: 3_000_000n });
  assert.equal(low.verdict, 'blocked');
  const f = low.findings.find((x) => x.id === 'low-mana');
  assert.match(f.says, /up to 0\.03 KOIN of Mana, and this address has 0\.01 free\. It refills by itself in about \d+ minutes/);
  assert.equal(low.canSend, 1_000_000n);
  assert.ok(low.findings.some((x) => x.id === 'koin-as-mana'));

  const fallback = diagnose({ ...base, mana: 1_000_000n });
  assert.equal(fallback.sendCost, FALLBACK_SEND_RC);
});

test('sendCostFrom: the measured KOIN send (90% mark), else null', () => {
  assert.equal(sendCostFrom({ costs: [{ kind: 'koin-transfer', median: 100, high: 250 }] }), 250n);
  assert.equal(sendCostFrom({ costs: [{ kind: 'koin-transfer', median: 100, high: null }] }), 100n);
  for (const bad of [null, {}, { costs: 'x' }, { costs: [{ kind: 'koin-transfer', high: -1 }] }, { costs: [{ kind: 'approve', high: 9 }] }]) assert.equal(sendCostFrom(bad), null);
});

test('msUntil and koinText', () => {
  const g = { max: 1_000_000_000n, now: 0n, reserved: 0n, available: 0n };
  const ms = msUntil(g, 1_000_000_000n / 5n); // a fifth of the KOIN: one day of the 5-day refill
  assert.ok(Math.abs(ms - 86_400_000) < 2000, String(ms));
  assert.equal(msUntil({ ...g, available: 10n }, 5n), 0);
  assert.equal(msUntil({ max: 0n, now: 0n, reserved: 0n, available: 0n }, 1n), Infinity);
  assert.equal(koinText(123_456_789n), '1.2345');
  assert.equal(koinText(100_000_000n), '1');
  assert.equal(koinText(0n), '0');
});

test('AB-131: without an answer about waiting sends there is no "clear", only a warning to check first', () => {
  const KOIN = 10_00000000n;
  const d = diagnose({ koin: KOIN, mana: KOIN, reserved: 0n, chainNonce: 5n, pendingNonce: null, mempool: false });
  assert.equal(d.verdict, 'unknown');
  assert.match(d.title, /could not be checked/);
  assert.ok(!d.findings.some((f) => f.id === 'clear'));
  assert.equal(d.findings.find((f) => f.id === 'no-mempool').level, 'warn');
  // still blocked when there is no Mana, whatever the mempool says
  assert.equal(diagnose({ koin: 0n, mana: 0n, reserved: 0n, chainNonce: 0n, pendingNonce: null, mempool: false }).verdict, 'blocked');
  assert.equal(diagnose({ koin: KOIN, mana: KOIN, reserved: 0n, chainNonce: 5n, pendingNonce: 5n, mempool: true }).verdict, 'ok');
});
