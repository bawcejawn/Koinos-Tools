// The Locks line of the report card: credit only for tokens a confirmed token lock still holds locked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holderReasons, reportCard } from '../src/report.js';
import { LOCK_ENTRY, lockedAt } from '../src/locks.js';
import { ENTRY } from '../../token-lock/src/abi.js';
import { TEMPLATE_CODE } from '../../token-lock/src/builds.js';
import { fakeFetch } from './fake-node.js';
import { LOCKER, LOCK_SHA, UP, VENUES, WALLETS, mainnetState, pretendLock, siteFiles } from './fixtures.js';

const E8 = 100000000n;
const M = 1_000_000n * E8;
const line = (card) => card.reasons.find((r) => r.id === 'locks');
const kind = (card) => card.holders.find((h) => h.address === LOCKER)?.kind;
// UP's card with 10% of the supply on LOCKER, after `change(state)`.
async function card(change = () => {}, extra = {}) {
  const state = await mainnetState();
  change(state);
  return reportCard({ url: 'https://api.koinos.io', token: UP, files: siteFiles(), venues: VENUES, fetchFn: fakeFetch(state), ...extra });
}

test('the entry points are the token lock contract\'s own', () => {
  for (const [name, id] of Object.entries(LOCK_ENTRY)) assert.equal(id, ENTRY[name], name);
});

test('a confirmed lock earns the green line', async () => {
  const c = await card();
  assert.equal(line(c).level, 'good');
  assert.match(line(c).title, /10% of the supply is in a token lock/);
  assert.equal(kind(c), 'lock');
});

const DOUBTFUL = [
  (s) => { s.code[LOCKER] = { sha: LOCK_SHA, upload: true }; },
  (s) => { s.locks[LOCKER].setupId = ''; },
  (s) => { s.locks[LOCKER].setup = null; },
  (s) => { s.locks[LOCKER].setup.operations.push({}); },
  (s) => { s.locks[LOCKER].setup.operations[0].upload_contract.bytecode = 'AAAA'; },
  (s) => { s.tokens[UP].allowances = { [LOCKER]: [[WALLETS[7], 5n]] }; },
];
for (const [i, change] of DOUBTFUL.entries()) {
  test(`an unconfirmed lock gets no credit, says so plainly, and counts as one holder (case ${i + 1})`, async () => {
    const c = await card(change);
    assert.equal(line(c).level, 'warn');
    assert.match(line(c).title, /10% of the supply is in a token lock we can't confirm/);
    assert.match(line(c).detail, /do not rely on these tokens being locked/);
    assert.equal(kind(c), 'contract');
    assert.match(c.reasons.find((r) => r.id === 'holders').detail, new RegExp(`largest, besides pools and long locks, is ${LOCKER}, a contract, with 10%`));
  });
}

test('the published builds are checked the same way', async () => {
  const c = await card((s) => { s.code[LOCKER] = { sha: Object.keys(TEMPLATE_CODE).at(-1), sealed: true }; }, { venues: undefined });
  assert.equal(line(c).level, 'warn');
  assert.equal(kind(c), 'contract');
});

test('a check that could not be made gives no credit, and is not called a failed one', async () => {
  for (const change of [(s) => { s.tokens[UP].noAllowances = true; }, (s) => { s.tokens[UP].namelessAllowances = true; }, (s) => { s.brokenBlocks = true; }]) {
    const state = await mainnetState();
    change(state);
    const real = fakeFetch(state);
    const fetchFn = async (url, init) => (state.brokenBlocks && JSON.parse(init.body).method === 'block_store.get_blocks_by_height'
      ? new Response('busy', { status: 500 }) : real(url, init));
    const c = await reportCard({ url: 'https://api.koinos.io', token: UP, files: siteFiles(), venues: VENUES, fetchFn });
    assert.equal(line(c).level, 'unknown');
    assert.match(line(c).title, /could not be checked/);
    assert.equal(kind(c), 'contract');
  }
});

const DAY = 86_400_000n;
const now = () => BigInt(Date.now());
const holders = (c) => c.reasons.find((r) => r.id === 'holders');
const dated = (ms) => new Date(Number(ms)).toISOString().slice(0, 10);

test('only what stays locked counts; everything else on the contract is one holder\'s', async () => {
  // 10M on it: 4M locked for a year, 2M already open, 1M staked, 3M in no record.
  const end = now() + 365n * DAY;
  let c = await card((s) => { s.locks[LOCKER] = pretendLock(LOCKER, [{ amount: 4n * M, end }, { amount: 3n * M, claimed: 1n * M, end: now() - DAY }], 7n * M); });
  assert.equal(line(c).level, 'good');
  assert.match(line(c).title, /Locks: 4\.0% of the supply/);
  assert.ok(line(c).detail.startsWith('4,000,000 UP'));
  assert.ok(line(c).detail.includes(`The last of it unlocks on ${dated(end)}.`));
  assert.match(holders(c).detail, new RegExp(`is ${LOCKER}, a contract, with 6\\.0%`));
  // Nothing locked at all.
  c = await card((s) => { s.locks[LOCKER] = pretendLock(LOCKER, [], 0n); });
  assert.equal(line(c).level, 'ok');
  assert.equal(kind(c), 'contract');
  // Only staking pools: named as staking, and still that contract's share.
  c = await card((s) => { s.locks[LOCKER] = pretendLock(LOCKER, [], 10n * M); });
  assert.equal(line(c).level, 'ok');
  assert.equal(kind(c), 'staking');
  assert.match(holders(c).detail, new RegExp(`is ${LOCKER}, a contract, with 10%`));
  // A lock that says more than it has counts for what is there.
  c = await card((s) => { s.locks[LOCKER] = pretendLock(LOCKER, [{ amount: 90n * M }]); });
  assert.match(line(c).title, /Locks: 10% of the supply/);
});

test('a lock that opens within 30 days earns no green line, and says when', async () => {
  const end = now() + 29n * DAY;
  let c = await card((s) => { s.locks[LOCKER] = pretendLock(LOCKER, [{ amount: 10n * M, end }]); });
  assert.equal(line(c).level, 'info');
  assert.match(line(c).title, /10% of the supply is in a token lock that opens within 30 days/);
  assert.ok(line(c).detail.includes(`The last of it unlocks on ${dated(end)}.`));
  assert.match(holders(c).detail, new RegExp(`is ${LOCKER}, a contract, with 10%`));
  // Next to a longer one: only the longer one counts, and the rest is said.
  const far = now() + 31n * DAY;
  c = await card((s) => { s.locks[LOCKER] = pretendLock(LOCKER, [{ amount: 9n * M, end }, { amount: 1n * M, end: far }]); });
  assert.match(line(c).title, /Locks: 1\.0% of the supply/);
  assert.match(line(c).detail, /9,000,000 UP more can leave within 30 days/);
  assert.ok(line(c).detail.includes(`unlocks on ${dated(far)}`));
  // Two long locks: both ends of the range are shown.
  c = await card((s) => { s.locks[LOCKER] = pretendLock(LOCKER, [{ amount: 9n * M, end: far }, { amount: 1n * M, end: far + 900n * DAY }]); });
  assert.ok(line(c).detail.includes(`The first of these locks ends on ${dated(far)}, the last on ${dated(far + 900n * DAY)}.`));
});

test('a lock that opens bit by bit counts for what is still locked 30 days from now', async () => {
  // 100 days long, half way: 30 days from now 20% of it is still locked.
  const at = now();
  const c = await card((s) => { s.locks[LOCKER] = pretendLock(LOCKER, [{ amount: 10n * M, start: at - 50n * DAY, cliff: at - 50n * DAY, end: at + 50n * DAY }]); });
  assert.match(line(c).title, /Locks: 2\.0% of the supply/);
  assert.match(line(c).detail, /(2,999,9\d\d|3,000,000)[\d.,]* UP more can leave within 30 days/);
});

test('lockedAt follows the contract: nothing before the cliff, then evenly, all at the end', () => {
  const l = { amount: 1000n, claimed: 0n, startMs: 100n, cliffMs: 300n, endMs: 1100n };
  for (const [at, left] of [[50n, 1000n], [299n, 1000n], [300n, 800n], [600n, 500n], [1099n, 1n], [1100n, 0n], [5000n, 0n]]) assert.equal(lockedAt(l, at), left, String(at));
  assert.equal(lockedAt({ ...l, claimed: 400n }, 300n), 600n);
  assert.equal(lockedAt({ ...l, cliffMs: 1100n }, 1099n), 1000n);
});

test('a node that is behind can not make a lock look longer; one that gives no time is an unread check', async () => {
  const end = now() + 10n * DAY;
  const change = (headTime) => (s) => { s.headTime = headTime; s.locks[LOCKER] = pretendLock(LOCKER, [{ amount: 10n * M, end }]); };
  assert.equal(line(await card(change(1))).level, 'info');
  assert.equal(line(await card(change(0))).level, 'unknown');
});

test('more locks than one page are all added up', async () => {
  const c = await card((s) => { s.locks[LOCKER] = pretendLock(LOCKER, Array.from({ length: 120 }, () => ({ amount: M / 20n }))); });
  assert.match(line(c).title, /Locks: 6\.0% of the supply/);
});

test('a big unconfirmed lock shows in the "one contract holds" warning; a clean one beside it keeps its words', () => {
  const summary = { totalSupply: '1000', complete: true, holderCount: 30, historyRead: 30, historyTotal: 30, holders: [{ address: 'a', balance: '600' }, { address: 'b', balance: '100' }] };
  const [holders, locks] = holderReasons(summary, { a: 'contract', b: 'lock' }, { decimals: 0, symbol: 'T' }, null, { a: { ok: false, unread: false, locked: 0n, loose: 600n }, b: { ok: true, locked: 100n, loose: 0n, firstEndMs: 1n, lastEndMs: 1n } });
  assert.match(holders.title, /one contract holds 60%/);
  assert.equal(locks.level, 'warn');
  assert.match(locks.detail, /Besides that, 100 T sit in Koinos Tools token locks/);
});
