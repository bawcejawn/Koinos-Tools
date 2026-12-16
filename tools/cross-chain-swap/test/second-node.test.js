// AB-148: a first claim and the taker's lock read the other lock on a second node first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { CHAINS } from '../src/chains.js';
import { SECOND_RPC, confirmLockOnSecondNode, lockDifferences, secondNodeProblem } from '../src/second-node.js';
import { claimSwap } from '../src/claim.js';

const KOINOS_MAIN = CHAINS['koinos-mainnet'];
const KOINOS_TEST = CHAINS['koinos-local'];
const BASE = CHAINS['evm-8453'];

test('every mainnet chain has a second node on another site', () => {
  for (const c of Object.values(CHAINS).filter((x) => x.network === 'mainnet')) {
    assert.ok(SECOND_RPC[c.key], `${c.key} has no second node`);
    assert.equal(secondNodeProblem(c, c.rpc, SECOND_RPC[c.key]), '', c.key);
  }
});

test('a second node: required on a mainnet, another https site; optional on a test network', () => {
  assert.match(secondNodeProblem(BASE, BASE.rpc, ''), /second node .* is needed/);
  assert.match(secondNodeProblem(BASE, BASE.rpc, `${BASE.rpc}/other`), /another site/);
  assert.match(secondNodeProblem(BASE, BASE.rpc, 'http://base-rpc.publicnode.com'), /https/);
  assert.match(secondNodeProblem(BASE, BASE.rpc, 'not a url'), /not a web address/);
  assert.equal(secondNodeProblem(KOINOS_TEST, KOINOS_TEST.rpc, ''), '');
  assert.match(secondNodeProblem(KOINOS_TEST, 'http://127.0.0.1:8280', 'http://127.0.0.1:8280'), /another site/);
  assert.equal(secondNodeProblem(KOINOS_TEST, 'http://127.0.0.1:8280', 'http://127.0.0.1:8281'), '');
});

const LOCK = { id: 3n, sender: '0xAa', receiver: '0xBb', token: '0x00', amount: 10n ** 18n, hashlock: 'ab'.repeat(32), deadline: 5_000_000, state: 1, fee: 0n };

test('lockDifferences names every field that differs, EVM addresses without case', () => {
  assert.deepEqual(lockDifferences(LOCK, { ...LOCK, sender: '0xaa' }), []);
  assert.deepEqual(lockDifferences(LOCK, { ...LOCK, amount: 1n }), ['amount']);
  assert.deepEqual(lockDifferences(LOCK, { ...LOCK, receiver: '0xcc', deadline: 1, state: 2 }), ['receiver', 'deadline', 'state']);
  // review M1: the time a lock was made is compared too, so a first node can't make a fresh lock look final (AB-110)
  assert.deepEqual(lockDifferences({ ...LOCK, createdAt: 1 }, { ...LOCK, createdAt: 9_000 }), ['createdAt']);
  assert.deepEqual(lockDifferences(LOCK, null), ['lock']);
});

test('confirmLockOnSecondNode: stops on a difference or no answer, returns the later time', async () => {
  const base = { chain: BASE, firstUrl: BASE.rpc, secondUrl: SECOND_RPC['evm-8453'], lock: LOCK, now: 1000 };
  assert.equal(await confirmLockOnSecondNode({ ...base, readSecond: async () => ({ ...LOCK }), nowSecond: async () => 2000 }), 2000);
  assert.equal(await confirmLockOnSecondNode({ ...base, readSecond: async () => ({ ...LOCK }), nowSecond: async () => 500 }), 1000);
  await assert.rejects(confirmLockOnSecondNode({ ...base, readSecond: async () => ({ ...LOCK, amount: 1n }), nowSecond: async () => 1 }), /reads this lock differently \(amount\).*Nothing was sent/);
  await assert.rejects(confirmLockOnSecondNode({ ...base, readSecond: async () => { throw new Error('down'); }, nowSecond: async () => 1 }), /did not answer.*Nothing was sent/);
  await assert.rejects(confirmLockOnSecondNode({ ...base, secondUrl: '', readSecond: async () => LOCK, nowSecond: async () => 1 }), /is needed.*Nothing was sent/);
  // a test network without a second node: the first read stands
  assert.equal(await confirmLockOnSecondNode({ ...base, chain: KOINOS_TEST, secondUrl: '', readSecond: () => assert.fail('not read'), nowSecond: () => 0 }), 1000);
});

test('claimSwap: a first claim on a mainnet without a second node stops before any read', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => assert.fail('nothing may be read');
  try {
    await assert.rejects(claimSwap({ chain: BASE, contract: '0x5fbdb2315678afecb367f032d93f642f64180aa3', id: 1n, secret: 'aa', offer: {}, url: BASE.rpc, wallet: {}, from: '0x1' }), /second node .* is needed.*Nothing was sent/);
    const koinos = { sendKoinosAction: () => assert.fail('the wallet path may not start') };
    await assert.rejects(claimSwap({ chain: KOINOS_MAIN, contract: '1', id: 1n, secret: 'aa', offer: {}, provider: {}, nodeUrl: KOINOS_MAIN.rpc, signer: {}, koinos }), /second node .* is needed/);
    await assert.rejects(claimSwap({ chain: KOINOS_MAIN, contract: '1', id: 1n, secret: 'aa', offer: {}, provider: {}, nodeUrl: KOINOS_MAIN.rpc, signer: {}, koinos, secondNodeUrl: KOINOS_MAIN.rpc }), /another site/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// The Koinos claim: sendKoinosAction runs `check` just before signing; a stand-in runs it like the real one does.
function koinosStandIn({ first, second, chainIds = ['a', 'a'], finals = [900, 900] }) {
  const calls = { sent: 0 };
  const provider = { getChainId: async () => chainIds[0] };
  const secondProvider = { getChainId: async () => chainIds[1] };
  const koinos = {
    readKoinosLock: async ({ provider: p }) => (p === secondProvider ? second : first),
    chainNow: async () => 1_000,
    // AB-110: each node's last final block time
    koinosFinalNow: async (p) => (p === secondProvider ? finals[1] : finals[0]),
    async sendKoinosAction({ check, onStep }) {
      await check(first, 1_000);
      onStep('sign');
      calls.sent += 1;
      return { transactionId: '0x1', lock: first };
    },
  };
  return { calls, provider, secondProvider, koinos };
}

test('claimSwap (Koinos): a first claim stops when the second node disagrees, and goes ahead when it agrees', async () => {
  const secret = randomBytes(32).toString('hex');
  const hashlock = createHash('sha256').update(Buffer.from(secret, 'hex')).digest('hex');
  const lock = { id: 2n, sender: '1Sender', receiver: '1Maker', token: '1Token', amount: 100n, hashlock, deadline: 100 * 3600_000, state: 1, createdAt: 500 };
  const offer = { want: { chain: 'koinos-local', contract: '1Htlc', token: '1Token', amount: '100' }, makerReceive: '1Maker', hashlock, makerDeadline: 200 * 3600_000 };
  const args = { chain: KOINOS_TEST, contract: '1Htlc', id: 2n, secret, offer, nodeUrl: 'http://127.0.0.1:8280', secondNodeUrl: 'http://127.0.0.1:8281', signer: {} };
  // the second node says the lock holds 1 unit: stop before the wallet signs
  let s = koinosStandIn({ first: lock, second: { ...lock, amount: 1n } });
  await assert.rejects(claimSwap({ ...args, ...s }), /reads this lock differently \(amount\)/);
  assert.equal(s.calls.sent, 0);
  // the second node is on another chain
  s = koinosStandIn({ first: lock, second: lock, chainIds: ['a', 'b'] });
  await assert.rejects(claimSwap({ ...args, ...s }), /another chain/);
  assert.equal(s.calls.sent, 0);
  // both agree: the claim goes ahead (checkTakerLock's own checks still run)
  s = koinosStandIn({ first: lock, second: { ...lock } });
  const r = await claimSwap({ ...args, ...s });
  assert.equal(s.calls.sent, 1);
  assert.equal(r.payout, 'paid');
  // a claim with the secret already public (the taker's, or a retry) needs no second node
  s = koinosStandIn({ first: lock, second: { ...lock, amount: 1n } });
  await claimSwap({ ...args, ...s, offer: undefined, secretPublic: true, secondNodeUrl: undefined, secondProvider: undefined });
  assert.equal(s.calls.sent, 1);
  // AB-110: a first claim waits until the lock is in a final block on BOTH nodes (the secret is not shown before)
  for (const finals of [[500, 900], [900, 500], [100, 100]]) {
    s = koinosStandIn({ first: lock, second: { ...lock }, finals });
    await assert.rejects(claimSwap({ ...args, ...s }), /not in a final block yet.*Nothing was sent/, String(finals));
    assert.equal(s.calls.sent, 0);
  }
  // a public secret needs no final block (the coins must be claimed before the deadline)
  s = koinosStandIn({ first: lock, second: { ...lock }, finals: [100, 100] });
  await claimSwap({ ...args, ...s, offer: undefined, secretPublic: true, secondNodeUrl: undefined, secondProvider: undefined });
  assert.equal(s.calls.sent, 1);
});

test('review of AB-148: the maker\'s claim (offer passed) checks the second node and the terms even when the secret may be public', async () => {
  const secret = randomBytes(32).toString('hex');
  const hashlock = createHash('sha256').update(Buffer.from(secret, 'hex')).digest('hex');
  const lock = { id: 2n, sender: '1Sender', receiver: '1Maker', token: '1Token', amount: 100n, hashlock, deadline: 100 * 3600_000, state: 1, createdAt: 500 };
  const offer = { want: { chain: 'koinos-local', contract: '1Htlc', token: '1Token', amount: '100' }, makerReceive: '1Maker', hashlock };
  const args = { chain: KOINOS_TEST, contract: '1Htlc', id: 2n, secret, offer, secretPublic: true, nodeUrl: 'http://127.0.0.1:8280', secondNodeUrl: 'http://127.0.0.1:8281', signer: {} };
  // a faked "your lock was claimed" (secretPublic) and a second node that disagrees: stopped
  let s = koinosStandIn({ first: lock, second: { ...lock, amount: 1n } });
  await assert.rejects(claimSwap({ ...args, ...s }), /reads this lock differently \(amount\)/);
  assert.equal(s.calls.sent, 0);
  // both nodes lie the same way about a 1-unit lock: the offer's terms still stop it
  const tiny = { ...lock, amount: 1n };
  s = koinosStandIn({ first: tiny, second: { ...tiny } });
  await assert.rejects(claimSwap({ ...args, ...s }), /another amount/);
  assert.equal(s.calls.sent, 0);
  // on a mainnet the maker's retry also needs the second node
  await assert.rejects(claimSwap({ ...args, chain: KOINOS_MAIN, nodeUrl: KOINOS_MAIN.rpc, secondNodeUrl: undefined, ...koinosStandIn({ first: lock, second: lock }) }), /second node .* is needed/);
});
