// DAO wallet: the rules the page and the contract share, with no network: stages, caps, forms, checks before sending.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  blockKeyState,
  DAY_MS, HOUR_MS, MAINNET_READY, MONTH_MS, capProblem, checkAction, describeProposal, describeRules, isCheckedAddress, largestPayment, passes,
  percentToBps, readProposeForm, readSetupForm, stage, checkWalletAllowances, paymentTokenProblem, shareWords,
} from '../src/dao-wallet.js';

const E8 = 10n ** 8n;
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape (the KOIN contract), only as text
const TYPO = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkL';
const ME = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const meta = { decimals: 8, symbol: 'TKN', approve: false };
const info = {
  name: 'Club', token: KOIN, proposalThreshold: 10n * E8, quorum: 100n * E8, minDays: 1, maxDays: 14, passBps: 5000, delayHours: 24,
  payWindowDays: 2, capBps: 2500, monthCapBps: 5000, proposalCount: 1n,
};
const T0 = Date.UTC(2027, 0, 1);
const proposal = (over = {}) => ({
  id: 1n, proposer: ME, title: 'Pay', link: '', start: T0, end: T0 + DAY_MS, firstEnd: T0 + DAY_MS, yes: 150n * E8, no: 20n * E8, abstain: 0n, voters: 2,
  result: 'voting', payToken: KOIN, payTo: ME, payAmount: 200n * E8, paid: false, paidAt: 0, bond: 10n * E8, ...over,
});

test('mainnet stays off until the audits pass', () => {
  assert.equal(MAINNET_READY, false);
  assert.throws(() => checkAction({ action: 'propose', network: 'mainnet', info }), /not open on Koinos mainnet yet/);
});

test('passing: quorum, then yes more than pass_bps of yes + no (the contract\'s math)', () => {
  assert.equal(passes(proposal(), info), true);
  assert.equal(passes(proposal({ yes: 50n * E8, no: 40n * E8 }), info), false, 'turnout too low');
  assert.equal(passes(proposal({ yes: 60n * E8, no: 60n * E8 }), info), false, 'a tie is not more than half');
  assert.equal(passes(proposal({ yes: 1n, no: 0n, abstain: 100n * E8 }), { ...info, passBps: 10000 }), true);
  assert.equal(passes(proposal({ yes: 100n * E8, no: 1n }), { ...info, passBps: 10000 }), false);
});

test('stages: voting, waiting (NO only), payable, expired, paid, rejected, low turnout', () => {
  const p = proposal();
  assert.equal(stage(p, info, T0 - 1), 'not started');
  assert.equal(stage(p, info, T0 + 1), 'voting');
  assert.equal(stage(p, info, T0 + DAY_MS), 'waiting');
  assert.equal(stage(p, info, T0 + DAY_MS + 24 * HOUR_MS), 'payable');
  assert.equal(stage(p, info, T0 + DAY_MS + 24 * HOUR_MS + 2 * DAY_MS), 'expired');
  assert.equal(stage(proposal({ paid: true }), info, T0 + 5 * DAY_MS), 'paid');
  assert.equal(stage(proposal({ no: 200n * E8 }), info, T0 + 2 * DAY_MS), 'rejected');
  assert.equal(stage(proposal({ yes: 1n * E8, no: 0n }), info, T0 + 2 * DAY_MS), 'turnout too low');
});

test('caps: one payment, and any 30 days counted against the treasury plus those payments', () => {
  const now = T0;
  assert.equal(capProblem({ amount: 250n, treasury: 1000n, payments: [], info, now }), null, 'exactly 25% fits');
  assert.match(capProblem({ amount: 251n, treasury: 1000n, payments: [], info, now }), /at most 25%/);
  assert.match(capProblem({ amount: 1001n, treasury: 1000n, payments: [], info, now }), /does not hold that much/);
  // after 200 + 200 paid, the treasury is 600: 100 more is exactly 50% of (600 + 400), 150 more would be 55%
  const paid = [{ at: now - DAY_MS, amount: 200n }, { at: now - DAY_MS, amount: 200n }];
  assert.equal(capProblem({ amount: 100n, treasury: 600n, payments: paid, info, now }), null);
  assert.match(capProblem({ amount: 150n, treasury: 600n, payments: paid, info, now }), /in 30 days/);
  // a payment counts for exactly 30 days (rolling, not calendar months)
  const old = [{ at: now - MONTH_MS, amount: 400n }];
  assert.equal(capProblem({ amount: 150n, treasury: 600n, payments: old, info, now }), null);
  assert.equal(largestPayment({ treasury: 1000n, payments: [], info, now }), 250n);
  assert.equal(largestPayment({ treasury: 600n, payments: paid, info, now }), 100n);
});

test('the set-up form: every rule in range, and the rules in plain words', () => {
  const form = { name: 'Club', token: KOIN, threshold: '10', quorum: '100', minDays: '1', maxDays: '14', passPercent: '50', delayHours: '24', payWindowDays: '2', capPercent: '25', monthCapPercent: '50' };
  const { args, problems } = readSetupForm(form, meta);
  assert.deepEqual(problems, []);
  assert.deepEqual(args, { name: 'Club', token: KOIN, proposal_threshold: String(10n * E8), quorum: String(100n * E8), min_days: 1, max_days: 14, pass_bps: 5000, delay_hours: 24, pay_window_days: 2, cap_bps: 2500, month_cap_bps: 5000 });
  for (const [over, re] of [
    [{ delayHours: '23' }, /24 to 336/], [{ payWindowDays: '31' }, /1 to 30 days/], [{ capPercent: '0' }, /One payment/], [{ monthCapPercent: '20' }, /can't be less/],
    [{ passPercent: '40' }, /Passes when/], [{ minDays: '5', maxDays: '2' }, /Voting days/], [{ name: 'Café' }, /Name/],
  ]) assert.match(readSetupForm({ ...form, ...over }, meta).problems.join(' '), re, JSON.stringify(over));
  assert.match(readSetupForm(form, undefined).problems.join(' '), /could not be read as a token/);
  assert.match(readSetupForm({ ...form, threshold: '0' }, meta).problems.join(' '), /Bond to ask for a payment:.*more than 0/);
  assert.match(readSetupForm({ ...form, quorum: '0' }, meta).problems.join(' '), /Minimum turnout:.*more than 0/);
  const lines = describeRules({ ...info, name: 'A "quoted" club' }, meta).join(' ');
  assert.match(lines, /lock 10 TKN as a bond/);
  assert.match(lines, /waits 24 hours before it can be paid \(holders can still vote no then; such a vote stays locked 24 hours\)/);
  assert.match(lines, /in the last hour of any vote they can't be taken back/);
  assert.match(lines, /at most 25% of the treasury/);
  assert.match(lines, /smaller and smaller payments/);
  assert.match(lines, /mint/);
  assert.doesNotMatch(lines, /"quoted"/, 'a quote in a name can\'t close the quotes around it');
});

test('the propose form: a checked receiver, a real token, an amount above 0', () => {
  const form = { title: 'Pay the artist', link: '', days: '3', payToken: KOIN, payTo: ME, amount: '200' };
  const { args, problems } = readProposeForm({ ...form, proposer: ME }, info, meta, 'contract');
  assert.deepEqual(problems, []);
  assert.equal(args.pay_amount, String(200n * E8));
  assert.match(readProposeForm({ ...form, payTo: TYPO }, info, meta).problems.join(' '), /typo/);
  assert.match(readProposeForm({ ...form, amount: '0' }, info, meta).problems.join(' '), /more than 0/);
  assert.match(readProposeForm({ ...form, days: '15' }, info, meta).problems.join(' '), /1 to 14/);
  assert.match(readProposeForm({ ...form, payTo: 'contract' }, info, meta, 'contract').problems.join(' '), /Pay to/);
  assert.match(readProposeForm({ ...form, link: 'http://x' }, info, meta).problems.join(' '), /https/);
  assert.equal(isCheckedAddress(KOIN), true);
  assert.equal(isCheckedAddress(TYPO), false);
});

test('checks before the wallet opens: vote, withdraw and pay at each stage', () => {
  const base = { network: 'test', info, me: ME };
  const p = proposal();
  const ballot = { choice: 'yes', locked: 5n * E8, weight: 5n * E8 };
  // voting: any choice; waiting: only no
  assert.equal(checkAction({ ...base, action: 'vote', proposal: p, ballot, now: T0 + 1, choice: 'abstain', add: 0n }), 3);
  assert.throws(() => checkAction({ ...base, action: 'vote', proposal: p, ballot, now: T0 + DAY_MS + 1, choice: 'yes', add: E8 }), /only vote no/);
  assert.equal(checkAction({ ...base, action: 'vote', proposal: p, ballot, now: T0 + DAY_MS + 1, choice: 'no', add: E8 }), 2);
  assert.throws(() => checkAction({ ...base, action: 'vote', proposal: p, ballot: null, now: T0 + 1, choice: 'yes', add: 0n }), /how many tokens to lock/);
  // withdraw: before the end, or after the waiting time (with the bond for the proposer)
  assert.equal(checkAction({ ...base, action: 'withdraw', proposal: p, ballot, now: T0 + 1 }), 0);
  assert.throws(() => checkAction({ ...base, action: 'withdraw', proposal: p, ballot, now: T0 + DAY_MS - 1 }), /last hour of a vote/);
  assert.throws(() => checkAction({ ...base, action: 'withdraw', proposal: p, ballot, now: T0 + DAY_MS + 1 }), /stay locked for/);
  // a vote that can no longer pass frees tokens at the end; a NO cast in the waiting time keeps its own time
  assert.equal(checkAction({ ...base, action: 'withdraw', proposal: proposal({ no: 200n * E8 }), ballot, now: T0 + DAY_MS + 1 }), 0);
  assert.throws(() => checkAction({ ...base, action: 'withdraw', proposal: proposal({ no: 200n * E8 }), ballot: { ...ballot, choice: 'no' }, now: T0 + DAY_MS + 1 }), /stay locked for/, 'NO votes wait for the waiting time');
  assert.throws(() => checkAction({ ...base, action: 'withdraw', proposal: p, ballot, now: T0 + DAY_MS - HOUR_MS }), /last hour of a vote/, 'exactly an hour before the end counts as the last hour');
  assert.throws(() => checkAction({ ...base, action: 'withdraw', proposal: proposal({ no: 200n * E8 }), ballot: { ...ballot, lockedUntil: T0 + 3 * DAY_MS }, now: T0 + 2 * DAY_MS }), /stay locked for/);
  assert.equal(checkAction({ ...base, action: 'withdraw', proposal: p, ballot: { locked: 0n }, now: T0 + 3 * DAY_MS }), 0, 'the bond alone');
  assert.throws(() => checkAction({ ...base, me: KOIN, action: 'withdraw', proposal: p, ballot: { locked: 0n }, now: T0 + 3 * DAY_MS }), /no tokens locked/);
  // pay
  const payable = T0 + DAY_MS + 24 * HOUR_MS + 1;
  assert.equal(checkAction({ ...base, action: 'pay', proposal: p, now: payable, treasury: 1000n * E8, payments: [] }), 0);
  assert.throws(() => checkAction({ ...base, action: 'pay', proposal: p, now: T0 + DAY_MS + 1, treasury: 1000n * E8, payments: [] }), /waiting time is not over/);
  assert.throws(() => checkAction({ ...base, action: 'pay', proposal: p, now: payable, treasury: 700n * E8, payments: [] }), /at most 25%/);
  assert.throws(() => checkAction({ ...base, action: 'pay', proposal: proposal({ paid: true }), now: payable, treasury: 1000n * E8, payments: [] }), /already paid/);
  assert.throws(() => checkAction({ ...base, action: 'pay', proposal: p, now: payable + 3 * DAY_MS, treasury: 1000n * E8, payments: [] }), /time to pay this vote has ended/);
  // what the person was shown
  assert.throws(() => checkAction({ ...base, action: 'pay', proposal: p, now: payable, treasury: 1000n * E8, payments: [], expect: { payTo: KOIN, payAmount: p.payAmount, payToken: KOIN } }), /not the one you were shown/);
});

test('a proposal in plain words: the payment, the stage, a late flip', () => {
  const p = proposal({ title: 'Pay 1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS now', end: T0 + DAY_MS + HOUR_MS });
  const w = describeProposal(p, info, meta, meta, T0 + DAY_MS + HOUR_MS + 1);
  assert.equal(w.stage, 'waiting');
  assert.match(w.status, /Holders can still vote no/);
  assert.ok(w.lines.some((l) => l === `Pays 200 TKN (token ${KOIN}) to ${ME}.`), 'the token\'s address shows next to its symbol');
  assert.ok(w.lines.some((l) => /made longer/.test(l)));
  assert.ok(w.lines[0].includes('1NsQ…1eQS'), 'an address in a title is shortened');
});

test('a DAO wallet\'s address is checked for token permissions it gave before set-up', async () => {
  const calls = [];
  const fake = async (provider, address, options) => { calls.push({ address, ...options }); return { rows: [], complete: true }; };
  const info = { token: '1Pjm5QqWyY2vZNCyHkcQTiNb9vzVxfvW3g', setupTransaction: 'EiAB' };
  const pay = '1NHqVRL3V4Bfpw6FjNWHHr9t7Ks2xjsP8j';
  await checkWalletAllowances({ provider: {}, address: '1Wallet', info, network: 'mainnet', extraTokens: [pay, pay, 'junk'], deps: { checkAccountAllowances: fake } });
  assert.equal(calls[0].network, 'mainnet');
  assert.deepEqual(calls[0].extraTokens, [info.token, pay], 'the vote token and each payment token, once; nothing that is not an address');
  assert.equal(calls[0].untilTransaction, '0x122001', 'only the history before the set-up matters');
  assert.equal(await paymentTokenProblem({ provider: {}, address: '1W', token: pay, deps: { assertNoAllowances: async () => {} } }), '');
  assert.equal(await paymentTokenProblem({ provider: {}, address: '1W', token: pay, deps: { assertNoAllowances: async () => { throw new Error('It gave X permission. Nothing was sent.'); } } }), 'It gave X permission.');
});

test('the rules say what the contract can not promise and when a late flip is final', () => {
  const lines = describeRules({ name: 'Club', token: '1T', proposalThreshold: 1n, quorum: 10n, minDays: 1, maxDays: 7, passBps: 5000, delayHours: 48, payWindowDays: 7, capBps: 2500, monthCapBps: 5000 }, { symbol: 'TKN', decimals: 0 });
  assert.ok(lines.some((l) => /at most 72 hours in all\. In the last hour before that limit a vote can still stop a payment from passing, but not make it pass/.test(l)));
  assert.ok(lines.some((l) => /gave no token permission before it was set up/.test(l)));
  assert.ok(!lines.some((l) => /move the tokens any other way/.test(l)));
});

test('the set-up review puts the bond and the turnout next to the whole supply', () => {
  const [a, b] = shareWords({ bond: 10n, quorum: 250n, supply: 1000n, symbol: 'TKN' });
  assert.match(a, /bond is 1% and the turnout needed is 25% of all TKN/);
  assert.match(b, /more than the turnout can pass a vote alone/);
  assert.match(shareWords({ bond: 1n, quorum: 1n, supply: null })[0], /does not say how many/);
});

test('blockKeyState: a block-producing key on mainnet only, and an unclear answer said as unknown', async () => {
  const deps = (v) => ({ hasBlockKey: async () => { if (v instanceof Error) throw v; return v; } });
  assert.equal(await blockKeyState({ address: 'x', network: 'mainnet', deps: deps(true) }), 'found');
  assert.equal(await blockKeyState({ address: 'x', network: 'mainnet', deps: deps(false) }), 'none');
  assert.equal(await blockKeyState({ address: 'x', network: 'mainnet', deps: deps(new Error('busy')) }), 'unknown');
  assert.equal(await blockKeyState({ address: 'x', network: 'test', deps: deps(true) }), '');
});

test('the set-up refuses an account with a block-producing key, and the page warns about one', async () => {
  const src = await (await import('node:fs/promises')).readFile(new URL('../src/dao-wallet.js', import.meta.url), 'utf8');
  const i = src.indexOf('export async function deployDaoWallet(');
  const body = src.slice(i, src.indexOf('\n}\n', i));
  assert.match(body, /assertNoBlockKey\(provider, contract, \{ network, unclearIsFine: true \}\)/);
  assert.ok(body.indexOf('assertNoBlockKey') < body.indexOf('sendSetup('), 'checked before anything is sent');
  const page = await (await import('node:fs/promises')).readFile(new URL('../../../site/dao-wallet/app.js', import.meta.url), 'utf8');
  assert.match(page, /blockKeyState\(/);
  assert.match(page, /block-producing key/);
  assert.match(page, /after: 'its KOIN then belongs to the DAO wallet/);
});
