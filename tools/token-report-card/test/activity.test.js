// Dead or alive (item 67): when a token was last used, with a pretend node. No network, no keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVITY, activityReason, readTokenActivity } from '../src/activity.js';
import { reportCard } from '../src/report.js';
import { fakeFetch, transfer } from './fake-node.js';
import { KOIN, UP, WALLETS, mainnetState, siteFiles } from './fixtures.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const opts = (state) => ({ fetchFn: fakeFetch(state), retries: 0, now: NOW });

test('readTokenActivity: the newest uses and their times, read only', async () => {
  const history = Array.from({ length: 5 }, (_, i) => transfer(i, UP, WALLETS[0]));
  const state = { tokens: { [UP]: { history } }, usedAt: { 0: NOW - 300 * DAY, 1: NOW - 40 * DAY, 2: NOW - 20 * DAY, 3: NOW - 3 * DAY, 4: NOW - 2 * DAY } };
  assert.deepEqual(await readTokenActivity('https://node', UP, opts(state)), { entries: 5, last: NOW - 2 * DAY, recent: 3, more: false });
  const reads = state.calls.map((c) => c.method);
  assert.deepEqual(reads, ['account_history.get_account_history', 'transaction_store.get_transactions_by_id', 'block_store.get_blocks_by_id']);
  assert.equal(state.calls[0].params.limit, ACTIVITY.sample);

  // Every entry read is recent: there may be more ("+").
  const busy = { tokens: { [UP]: { history: Array.from({ length: ACTIVITY.sample + 5 }, (_, i) => transfer(i, UP, WALLETS[0])) } } };
  const b = await readTokenActivity('https://node', UP, { ...opts(busy), now: Date.now() });
  assert.equal(b.entries, ACTIVITY.sample);
  assert.equal(b.more, true);

  assert.deepEqual(await readTokenActivity('https://node', UP, opts({ tokens: { [UP]: { history: [] } } })), { entries: 0, last: null, recent: 0, more: false });
  assert.ok((await readTokenActivity('https://node', UP, opts({ tokens: { [UP]: { history: null } } }))).error, 'no history service: an error, never "fine"');
});

test('activityReason: alive, quiet, looks abandoned, never used; a failed read costs nothing', () => {
  const summary = { complete: true, holderCount: 42 };
  const alive = activityReason({ entries: 50, last: NOW - 3 * DAY, recent: 50, more: true }, summary, { now: NOW });
  assert.deepEqual(alive, { id: 'activity', level: 'good', title: 'Activity: alive (last used 3 days ago, 2026-12-07)', detail: '50+ uses in the last 30 days. 42 accounts still hold it.' });
  const quiet = activityReason({ entries: 7, last: NOW - 200 * DAY, recent: 0, more: false }, summary, { now: NOW });
  assert.equal(quiet.level, 'ok');
  assert.match(quiet.title, /^Activity: quiet \(last used about 7 months ago/);
  const dead = activityReason({ entries: 7, last: NOW - 800 * DAY, recent: 0, more: false }, { complete: false }, { now: NOW });
  assert.equal(dead.level, 'warn');
  assert.match(dead.title, /^Activity: looks abandoned \(last used about 2 years ago, 2024-\d\d-\d\d\)$/);
  assert.doesNotMatch(dead.detail, /still hold/, 'holders only from a full read');
  assert.equal(activityReason({ entries: 0, last: null, recent: 0 }, { complete: true, holderCount: 1 }).detail, 'Nobody has moved this token yet. 1 account still holds it.');
  assert.equal(activityReason({ error: 'busy' }).level, 'unknown');
  assert.equal(activityReason(null).level, 'unknown');
  assert.equal(activityReason({ entries: 3, last: null, recent: 0 }).level, 'unknown');
  const today = activityReason({ entries: 1, last: NOW - 3600_000, recent: 1, more: false }, null, { now: NOW });
  assert.equal(today.detail, '1 use in the last 30 days.');
  assert.match(today.title, /last used today/);
});

test('report card: an abandoned token loses points and gets a fair way back; KOIN is always alive', async () => {
  const state = await mainnetState();
  const seqs = (state.tokens[UP].history ?? []).map((e) => Number(e.seq_num));
  state.usedAt = Object.fromEntries(seqs.map((s) => [s, Date.now() - 500 * DAY]));
  const card = await reportCard({ url: 'https://api.koinos.io', token: UP, files: siteFiles(), fetchFn: fakeFetch(state) });
  const r = card.reasons.find((x) => x.id === 'activity');
  assert.equal(r.level, 'warn');
  assert.match(r.title, /looks abandoned/);
  assert.ok(card.improve.some((x) => x.id === 'activity' && /airdrop-claims\/$/.test(x.href)));

  const koin = await reportCard({ url: 'https://api.koinos.io', token: KOIN, files: siteFiles(), fetchFn: fakeFetch(await mainnetState()) });
  assert.deepEqual(koin.reasons.find((x) => x.id === 'activity'), { id: 'activity', level: 'good', title: 'Activity: part of Koinos itself', detail: 'A system token is used in every block.' });
});
