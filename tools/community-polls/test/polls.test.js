// Community polls library: forms, plain words and the checks before the wallet opens (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NEW_POLLS_ON_MAINNET, PAUSED_NOTE, RESULTS_NOTE, TEMPLATE_SHA256, checkPollAction, deployPoll, describeItem, describePoll, normalizeItem, normalizeSettings, normalizeUpgrade, provesSetup, readOpenForm, readSetupForm,
} from '../src/polls.js';

const OWNER = '1AYz8RCnoafLnifMjJbgNb2aeW5CbZj8Tp';
const OTHER = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const TOKEN = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';
const POLL = '1Mzp89UbKz4ymHTpg8Zy6nnECGnuSyXQ7e';
const poll = { address: POLL, settings: normalizeSettings({ name: 'Club', owner: OWNER, item_count: '2' }) };
const item = (over = {}) => normalizeItem({ id: '1', question: 'Next flavor?', up: '3', down: '1', voters: 4, locked: true, ...over });

test('normalize: chain values become numbers, bigints and plain fields', () => {
  assert.deepEqual(normalizeSettings({ name: 'A', owner: OWNER, item_count: '7' }), { name: 'A', owner: OWNER, pendingOwner: '', template: '', itemCount: 7n });
  const i = item({ mode: 1, token: TOKEN });
  assert.equal(i.id, 1n);
  assert.equal(i.up, 3n);
  assert.equal(i.mode, 1);
  assert.equal(i.locked, true);
  assert.deepEqual(normalizeUpgrade({}), { announcedAt: 0, allowedFrom: 0, allowedUntil: 0 });
});

test('setup form: name and owner', () => {
  assert.deepEqual(readSetupForm({ name: ' Club ', owner: OWNER }), { args: { name: 'Club', owner: OWNER }, problems: [] });
  assert.equal(readSetupForm({ name: '', owner: 'x' }).problems.length, 2);
  assert.equal(readSetupForm({ name: 'Café', owner: OWNER }).problems.length, 1, 'plain characters only');
});

test('open form: question, optional https link, one-wallet or token rule', () => {
  assert.deepEqual(readOpenForm({ question: 'Add a pool?', link: '', mode: '0', token: TOKEN }).args, { question: 'Add a pool?', link: '', mode: 0, token: '' }, 'a one-wallet question carries no token');
  assert.deepEqual(readOpenForm({ question: 'Q', link: 'https://x.org/a', mode: '1', token: TOKEN }).problems, []);
  assert.match(readOpenForm({ question: 'Q', mode: '1', token: 'nope' }).problems.join(), /Token/);
  assert.match(readOpenForm({ question: 'Q', link: 'http://x.org' }).problems.join(), /Link/);
  assert.match(readOpenForm({ question: 'Q', link: 'https://x.org/a b' }).problems.join(), /Link/);
  assert.match(readOpenForm({ question: 'x'.repeat(121) }).problems.join(), /Question/);
  assert.match(readOpenForm({ question: '🎉' }).problems.join(), /Question/);
  assert.match(readOpenForm({ question: 'Q', mode: '2' }).problems.join(), /how votes count/);
});

test('plain words: totals, rule, advisory note, and the upgrade warning', () => {
  const one = describeItem(item());
  assert.equal(one.title, 'Question 1: Next flavor?');
  assert.match(one.lines[0], /👍 3 \(75%\), 👎 1 \(25%\); 4 wallets voted/);
  assert.match(one.lines.join(' '), /One wallet, one vote/);
  assert.match(one.lines.join(' '), /fixed for good/);
  const weighted = describeItem(item({ mode: 1, token: TOKEN, up: '150000000', down: '0', locked: false }), { decimals: 8, symbol: 'TKN' });
  assert.match(weighted.lines[0], /👍 1\.5 TKN \(100%\)/);
  assert.match(weighted.lines.join(' '), /Advisory only: anyone can recount/);
  assert.match(weighted.lines.join(' '), /can count too much/);
  assert.match(weighted.lines.join(' '), /can still change its rule/);
  assert.equal(describeItem(item({ question: '<b>x</b>‮' })).title, 'Question 1: <b>x</b>?', 'odd characters are replaced; the page shows text only');

  const now = 1_000_000_000;
  const calm = describePoll(poll.settings, { announcedAt: 0, allowedUntil: 0 }, now);
  assert.equal(calm.upgradeOpen, false);
  assert.match(calm.lines.join(' '), /two keys/);
  const notice = describePoll(poll.settings, { announcedAt: now - 1000, allowedFrom: now + 3_600_000, allowedUntil: now + 7_200_000 }, now);
  assert.equal(notice.upgradeOpen, true, 'the warning shows during the notice (AB-034)');
  assert.match(notice.lines.join(' '), /can be uploaded from/);
  const open = describePoll(poll.settings, { announcedAt: now - 1000, allowedUntil: now + 3_600_000 }, now);
  assert.equal(open.upgradeOpen, true);
  assert.match(open.lines.join(' '), /WARNING: the owner announced new code/);
  assert.equal(describePoll(poll.settings, { announcedAt: now - 90_000_000, allowedUntil: now - 3_600_000 }, now).upgradeOpen, false, 'a closed window is no warning');
  assert.match(describePoll({ ...poll.settings, pendingOwner: OTHER }, null, now).lines.join(' '), /offered the owner role/);
});

const base = { network: 'test', poll, me: OWNER };

test('checks: only the owner asks questions, changes rules, hands over and announces upgrades', () => {
  for (const action of ['open', 'propose_owner', 'announce_upgrade', 'cancel_upgrade']) {
    assert.equal(checkPollAction({ ...base, action }), 0);
    assert.throws(() => checkPollAction({ ...base, action, me: OTHER }), /Only the poll's owner/);
  }
  assert.throws(() => checkPollAction({ ...base, action: 'rule', me: OTHER, item: item({ locked: false }) }), /Only the poll's owner/);
  assert.throws(() => checkPollAction({ ...base, action: 'accept_owner', me: OTHER }), /not offered to this wallet/);
  assert.equal(checkPollAction({ ...base, action: 'accept_owner', me: OTHER, poll: { ...poll, settings: { ...poll.settings, pendingOwner: OTHER } } }), 0);
  assert.throws(() => checkPollAction({ ...base, action: 'steal' }), /Unknown action/);
});

test('checks: a rule changes only before the first vote', () => {
  assert.equal(checkPollAction({ ...base, action: 'rule', item: item({ locked: false }) }), 0);
  assert.throws(() => checkPollAction({ ...base, action: 'rule', item: item() }), /already voted/);
});

test('checks: votes', () => {
  const v = (over) => checkPollAction({ ...base, me: OTHER, action: 'vote', item: item(), vote: { choice: 'none', weight: 0n }, ...over });
  assert.equal(v({ choice: 'up' }), 1);
  assert.equal(v({ choice: 'down' }), 2);
  assert.throws(() => v({ choice: 'maybe' }), /Pick thumbs up/);
  assert.throws(() => v({ choice: 'none' }), /no vote on this question to take back/);
  assert.equal(v({ choice: 'none', vote: { choice: 'up', weight: 1n } }), 0);
  assert.throws(() => v({ choice: 'up', vote: { choice: 'up', weight: 1n } }), /already voted thumbs up/);
  assert.equal(v({ choice: 'up', vote: { choice: 'up', weight: 5n }, item: item({ mode: 1, token: TOKEN }) }), 1, 'a token vote may be counted again');
  assert.throws(() => v({ choice: 'up', item: normalizeItem({}) }), /No question/);
  assert.throws(() => v({ choice: 'up', expect: { question: 'Other?' } }), /not the one you were shown/);
  assert.throws(() => v({ choice: 'up', expect: { mode: 1 } }), /rule changed/);
  // the owner switched the token before the first vote: the voter's tick box was for another token
  assert.throws(() => v({ choice: 'up', item: item({ mode: 1, token: TOKEN }), expect: { mode: 1, token: OTHER } }), /rule changed/);
  assert.equal(v({ choice: 'up', item: item({ mode: 1, token: TOKEN }), expect: { mode: 1, token: TOKEN } }), 1);
  assert.throws(() => v({ choice: 'up', expect: { poll: OTHER } }), /not the one you were shown/);
  assert.throws(() => v({ choice: 'up', expect: { owner: OTHER } }), /owner changed/);
});

test('checks: recounts only on token questions, for a wallet that voted', () => {
  const r = (over) => checkPollAction({ ...base, me: OTHER, action: 'recount', item: item({ mode: 1, token: TOKEN }), vote: { choice: 'up', weight: 1n }, ...over });
  assert.equal(r({}), 0);
  assert.throws(() => r({ item: item() }), /Only token-weighted/);
  assert.throws(() => r({ vote: { choice: 'none', weight: 0n } }), /no vote/);
});

test('checks: on mainnet a token off the verified list needs the risk box', () => {
  const v = (over) => checkPollAction({ ...base, network: 'mainnet', me: OTHER, action: 'vote', choice: 'up', item: item({ mode: 1, token: TOKEN }), vote: { choice: 'none' }, token: TOKEN, ...over });
  assert.throws(() => v({}), /Nothing was sent/);
  assert.equal(v({ allowUnverified: true }), 1);
  assert.equal(v({ verified: [TOKEN] }), 1);
  assert.equal(checkPollAction({ ...base, network: 'mainnet', action: 'open', token: '' }), 0, 'a one-wallet question runs no token code');
});

test('a poll whose set-up is not proven says so, and new polls on mainnet are paused while the newest build can\'t prove it', async () => {
  const calm = { announcedAt: 0, allowedUntil: 0 };
  assert.equal(describePoll(poll.settings, calm, 1).lines[0], RESULTS_NOTE);
  assert.ok(!describePoll(poll.settings, calm, 1, true).lines.includes(RESULTS_NOTE));
  assert.match(RESULTS_NOTE, /only as honest as whoever made it/);
  assert.equal(provesSetup('bc3ed99e6ed6f556aa962814537f2911816e0e8d80af73985c3c9181b06fcbd0'), false);
  assert.equal(provesSetup('00'.repeat(32)), false, 'unknown code never counts');
  assert.equal(NEW_POLLS_ON_MAINNET, provesSetup(TEMPLATE_SHA256));
  if (NEW_POLLS_ON_MAINNET) return;
  // refused before the node or the wallet is asked anything
  const never = async () => { throw new Error('asked'); };
  await assert.rejects(deployPoll({ provider: { getChainId: never }, nodeUrl: 'http://x', signer: { getAddress: () => OTHER, signTransaction: never }, bytecode: new Uint8Array(4), network: 'mainnet', form: { name: 'A', owner: OWNER } }),
    (e) => e.message === `${PAUSED_NOTE} Nothing was sent.`);
});
