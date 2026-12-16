// AB-110 (A Few Pools audit, 2026-12-15; same root cause as AB-148): a lock in a block that is not final can still be
// undone. A first claim (it shows the secret) and the taker's lock wait until the lock they rely on is in a final
// block; a refund waits until its deadline is in a final block; the lock is read again right before a claim is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { NOT_FINAL, REFUND_NOT_FINAL, bothFinal, finalityProblem, refundTimeProblem } from '../src/finality.js';
import { evmFinalNow, evmRefundProblem } from '../src/evm.js';
import { koinosFinalNow } from '../src/koinos.js';
import { CHAINS } from '../src/chains.js';

const NOW = Date.UTC(2026, 11, 16, 12);
const HOUR = 3_600_000;

test('the rule: made strictly before the newest final block; a refund once the deadline is final', () => {
  assert.equal(finalityProblem({ createdAt: NOW - 1000 }, NOW), '');
  assert.equal(finalityProblem({ createdAt: NOW }, NOW), NOT_FINAL, 'a block in the same second can still be later');
  assert.equal(finalityProblem({ createdAt: NOW + 1000 }, NOW), NOT_FINAL);
  for (const bad of [undefined, null, NaN, 0]) assert.equal(finalityProblem({ createdAt: NOW - 1000 }, bad), NOT_FINAL, String(bad));
  assert.equal(finalityProblem({ createdAt: 0 }, NOW), NOT_FINAL, 'a lock with no time');
  assert.equal(finalityProblem(null, NOW), NOT_FINAL);
  assert.equal(refundTimeProblem({ deadline: NOW }, NOW), '');
  assert.equal(refundTimeProblem({ deadline: NOW + 1 }, NOW), REFUND_NOT_FINAL);
  assert.equal(refundTimeProblem({ deadline: NOW }, undefined), REFUND_NOT_FINAL);
  assert.equal(bothFinal(10, 5), 5);
  assert.equal(bothFinal(10, undefined), 10);
});

// ---------- EVM ----------
const reply = (x) => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, ...x }) });
async function withFetch(fn, handler) {
  const saved = globalThis.fetch;
  globalThis.fetch = async (u, init) => handler(String(u), JSON.parse(init.body));
  try { return await fn(); } finally { globalThis.fetch = saved; }
}

test('EVM: the final time is the node\'s \'finalized\' block; a node that can\'t say is refused in plain words', async () => {
  const seen = [];
  const t = await withFetch(() => evmFinalNow('http://x'), (_u, b) => { seen.push(b.params); return reply({ result: { timestamp: `0x${(NOW / 1000).toString(16)}` } }); });
  assert.equal(t, NOW);
  assert.deepEqual(seen[0], ['finalized', false]);
  await assert.rejects(withFetch(() => evmFinalNow('http://x'), () => reply({ error: { message: 'unknown block tag' } })), /did not say which of its blocks are final/);
  await assert.rejects(withFetch(() => evmFinalNow('http://x'), () => reply({ result: null })), /did not say which of its blocks are final/);
  await assert.rejects(withFetch(() => evmFinalNow('http://x'), () => reply({ result: { timestamp: '12' } })), /did not say which of its blocks are final/);
  await assert.rejects(withFetch(() => evmFinalNow('http://x'), () => { throw new Error('down'); }), /Could not reach the node/);
});

const HTLC = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const MAKER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SENDER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const addr = (a) => word(`0x${a.slice(2)}`);
const lockWords = ({ amount = 5, created = (NOW - HOUR) / 1000, deadline = (NOW + 24 * HOUR) / 1000, hashlock }) => `0x${[addr(SENDER), addr(MAKER), word(0), word(amount), hashlock, word(deadline), word(created), word(0), word(1), '00'.repeat(32), word(0)].join('')}`;

test('EVM refund: open only once the deadline is in a final block', async () => {
  const hashlock = '11'.repeat(32);
  const node = (finalTs, state = 1) => (_u, b) => {
    if (b.method === 'eth_call') return reply({ result: lockWords({ hashlock, deadline: NOW / 1000 }).replace(new RegExp(`${word(1)}${'00'.repeat(32)}`), `${word(state)}${'00'.repeat(32)}`) });
    if (b.method === 'eth_getBlockByNumber') return reply({ result: { timestamp: `0x${(finalTs / 1000).toString(16)}` } });
    throw new Error(b.method);
  };
  assert.equal(await withFetch(() => evmRefundProblem('http://x', HTLC, 1n), node(NOW)), '');
  assert.equal(await withFetch(() => evmRefundProblem('http://x', HTLC, 1n), node(NOW - 1000)), REFUND_NOT_FINAL);
  assert.match(await withFetch(() => evmRefundProblem('http://x', HTLC, 1n), node(NOW, 3)), /already closed/);
});

test('EVM claim: a first claim waits for a final lock on both nodes, and the lock is read again right before sending', async (t) => {
  const build = new URL('../evm/build/HtlcSwap.json', import.meta.url);
  if (!existsSync(build)) { t.skip('build the EVM contract first (npm run build:htlc-evm)'); return; }
  const runtime = JSON.parse(readFileSync(build, 'utf8')).runtime;
  const { claimSwap } = await import('../src/claim.js');
  const { createHash, randomBytes } = await import('node:crypto');
  const secret = randomBytes(32).toString('hex');
  const hashlock = createHash('sha256').update(Buffer.from(secret, 'hex')).digest('hex');
  const chain = CHAINS['evm-31337'];
  const offer = { hashlock, makerReceive: MAKER, makerDeadline: NOW + 48 * HOUR, want: { chain: 'evm-31337', contract: HTLC, token: '0x0000000000000000000000000000000000000000', amount: '5' } };
  // finals: { first, second } final block time per node (ms); reads: lock answers in order (the last repeats)
  const run = async ({ finals = { first: NOW - 60_000, second: NOW - 60_000 }, reads = [{}], second = 'http://localhost:9' } = {}) => {
    const asked = [];
    let n = 0;
    const wallet = { request: async ({ method }) => { asked.push(method); throw new Error('WALLET'); } };
    const err = await withFetch(() => claimSwap({ chain, contract: HTLC, id: 1n, secret, offer, url: 'http://127.0.0.1:9', secondUrl: second, wallet, from: MAKER }).then(() => null, (e) => e), (u, b) => {
      const which = u.includes('localhost') ? 'second' : 'first';
      if (b.method === 'eth_chainId') return reply({ result: '0x7a69' });
      if (b.method === 'eth_getCode') return reply({ result: runtime });
      if (b.method === 'eth_getBlockByNumber') return reply({ result: { timestamp: `0x${((b.params[0] === 'finalized' ? finals[which] : NOW) / 1000).toString(16)}` } });
      if (b.method === 'eth_call' && b.params[0].from) return reply({ result: `0x${word(1)}` });
      if (b.method === 'eth_call') {
        const r = which === 'first' ? reads[Math.min(n++, reads.length - 1)] : reads[0];
        return reply({ result: lockWords({ hashlock, ...r }) });
      }
      throw new Error(`unexpected ${b.method}`);
    });
    return { err, asked };
  };
  // final everywhere: it goes on to the wallet
  const ok = await run();
  assert.match(String(ok.err?.message), /WALLET/, String(ok.err?.message));
  // the lock is newer than the first node's (or the second node's) newest final block: stopped before the wallet
  for (const finals of [{ first: NOW - 2 * HOUR, second: NOW - 60_000 }, { first: NOW - 60_000, second: NOW - 2 * HOUR }, { first: NOW - HOUR, second: NOW - HOUR }]) {
    const r = await run({ finals });
    assert.match(r.err.message, /not in a final block yet.*Nothing was sent/, JSON.stringify(finals));
    assert.ok(!r.asked.includes('eth_sendTransaction'));
  }
  // the lock changed between the check and the send (read again last): stopped
  const changed = await run({ reads: [{}, { amount: 4 }] });
  assert.match(changed.err.message, /changed while it was checked \(amount\).*Nothing was sent/);
  assert.ok(!changed.asked.includes('eth_sendTransaction'));
});

// ---------- Koinos ----------
test('Koinos: the final time is the last irreversible block\'s; none yet reads as 0; a node that can\'t say is refused', async () => {
  const p = (lib, ts) => ({ getHeadInfo: async () => ({ last_irreversible_block: lib }), getBlock: async (h) => { assert.equal(h, Number(lib)); return { block: { header: { timestamp: ts } } }; } });
  assert.equal(await koinosFinalNow(p('120', String(NOW))), NOW);
  assert.equal(await koinosFinalNow({ getHeadInfo: async () => ({}) }), 0);
  await assert.rejects(koinosFinalNow(p('x', String(NOW))), /did not say which of its blocks are final/);
  await assert.rejects(koinosFinalNow(p('120', 'soon')), /did not say when its last final block/);
  await assert.rejects(koinosFinalNow(p('120', undefined)), /did not say when its last final block/);
});
