// The DAO voting library: forms, plain words, building, and the checks before the wallet opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import {
  ENTRY, buildCreateOperations, buildDeployOperations, buildProposeOperations, buildVoteOperations, buildWithdrawOperations, checkDaoAction,
  describeProposal, describeSettings, normalizeProposal, normalizeSettings, percentToBps, readProposeForm, readSetupForm,
} from '../src/dao.js';

const A = '1K7BPMXh4syFdHfD7MFfTx2iFKjT7r7Tht';
const TKN = '1a4MainUA1QWR7UKvTcz39D2qpF9hfucp';
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const DAO = '1AtomicxFzn5XbFpSbsW2D1xj4Vo291vE2';
const meta = { address: TKN, symbol: 'TKN', name: 'My Token', decimals: 8, approve: true };
const NOW = 1_800_000_000_000;
const settings = normalizeSettings({ id: '7', name: 'Club', token: TKN, proposal_threshold: '100000000', quorum: '1000000000', min_days: 1, max_days: 14, pass_bps: 5000, template: 'koinos-tools-dao-voting/1', proposal_count: '1' });

test('passing share: percent to basis points, 50 to 100 only', () => {
  assert.equal(percentToBps('50'), 5000);
  assert.equal(percentToBps('66.67%'), 6667);
  assert.equal(percentToBps('100'), 10000);
  assert.throws(() => percentToBps('49.99'), /50 to 100/);
  assert.throws(() => percentToBps('100.01'), /50 to 100/);
  assert.throws(() => percentToBps('1e2'), /percent/);
  assert.throws(() => percentToBps('66.666'), /percent/);
});

test('set-up form: good input becomes the contract arguments', () => {
  const { args, problems } = readSetupForm({ name: ' Club ', token: TKN, threshold: '1', quorum: '10', minDays: '1', maxDays: '14', passPercent: '60' }, meta);
  assert.deepEqual(problems, []);
  assert.deepEqual(args, { name: 'Club', token: TKN, proposal_threshold: '100000000', quorum: '1000000000', min_days: 1, max_days: 14, pass_bps: 6000 });
  assert.equal(readSetupForm({ name: 'Club', token: TKN, threshold: '', quorum: '10', minDays: '3', maxDays: '3' }, meta).args.proposal_threshold, '0');
});

test('set-up form: every mistake is named before the wallet opens', () => {
  const bad = readSetupForm({ name: '', token: 'nope', quorum: '', minDays: '5', maxDays: '2', passPercent: '40' }, undefined).problems.join(' ');
  for (const w of ['Name', 'Token', 'Voting days', 'Passes when']) assert.match(bad, new RegExp(w));
  assert.match(readSetupForm({ name: 'X', token: TKN, quorum: '1' , minDays: '1', maxDays: '91' }, meta).problems.join(' '), /at most 90/);
  assert.match(readSetupForm({ name: 'X', token: TKN, quorum: '0', minDays: '1', maxDays: '2' }, meta).problems.join(' '), /Minimum turnout/);
  assert.match(readSetupForm({ name: 'X', token: TKN, quorum: '1', minDays: '1', maxDays: '2' }, undefined).problems.join(' '), /could not be read/);
  assert.match(readSetupForm({ name: 'Ünïcode', token: TKN, quorum: '1', minDays: '1', maxDays: '2' }, meta).problems.join(' '), /Name/);
});

test('propose form: title, link, days within the DAO rules, start delay', () => {
  const ok = readProposeForm({ proposer: A, title: 'Fund the website', link: 'https://example.org/plan', days: '7', startDelayHours: '' }, settings);
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.args, { dao: '7', proposer: A, title: 'Fund the website', link: 'https://example.org/plan', start_delay_hours: 0, days: 7 });
  const bad = readProposeForm({ title: '', link: 'http://x', days: '30', startDelayHours: '169' }, settings).problems.join(' ');
  for (const w of ['Title', 'Link', '1 to 14', 'Starts in']) assert.match(bad, new RegExp(w));
  assert.match(readProposeForm({ title: 'x', link: 'https://a b', days: '1' }, settings).problems.join(' '), /Link/);
  assert.match(readProposeForm({ title: 'x'.repeat(101), days: '1' }, settings).problems.join(' '), /Title/);
});

test('plain words: rules and a proposal at each stage', () => {
  const rules = describeSettings(settings, meta).join(' ');
  assert.match(rules, /DAO 7 "Club": votes count TKN tokens, locked while voting/);
  assert.match(rules, /at least 1 TKN/);
  assert.match(rules, /1 to 14 days/);
  assert.match(rules, /at least 10 TKN vote/);
  assert.match(rules, /more than 50% of yes \+ no/);
  assert.match(describeSettings({ ...settings, passBps: 10000 }, meta).join(' '), /only if some vote yes and nobody votes no/);
  const p = normalizeProposal({ id: '1', proposer: A, title: 'Fund <b>it</b>‮', link: 'https://x.org', start: String(NOW + 3_600_000), end: String(NOW + 90_000_000), yes: '600000000', no: '200000000', abstain: '0', voters: 2, result: 0 });
  const before = describeProposal(p, settings, meta, NOW);
  assert.match(before.status, /starts in 1 hour/);
  assert.match(before.lines.join(' '), /Yes 6 TKN \(75% of yes \+ no\), no 2 TKN, abstain 0 TKN; 2 voters/);
  assert.match(before.lines[0], /"Fund <b>it<\/b>\?"/, 'non-plain characters are replaced; the page escapes HTML');
  assert.match(describeProposal(p, settings, meta, NOW + 4_000_000).status, /open for/);
  assert.equal(describeProposal({ ...p, result: 'passed' }, settings, meta, NOW + 90_000_000 + 86_400_000).status, 'Passed.');
  assert.match(describeProposal({ ...p, result: 'passed' }, settings, meta, p.end + 1000).status, /^Passed\. Locked tokens come back from /);
  assert.match(describeProposal({ ...p, firstEnd: p.end - 3_600_000 }, settings, meta, p.end - 1000).status, /Voting got longer: a late vote changed the result/);
  assert.match(describeProposal({ ...p, result: 'turnout too low' }, settings, meta, NOW + 100_000_000).status, /not enough tokens/);
});

test('building: the shared contract is one upload with every switch on, then initialize; a DAO is one create_dao call', async () => {
  const ops = buildDeployOperations(DAO, new Uint8Array([0, 97, 115, 109]));
  assert.equal(ops.length, 2);
  assert.deepEqual(ops[1], { call_contract: { contract_id: DAO, entry_point: ENTRY.initialize, args: '' } });
  const up = ops[0].upload_contract;
  assert.equal(up.contract_id, DAO);
  assert.ok(up.authorizes_call_contract && up.authorizes_transaction_application && up.authorizes_upload_contract);
  const { args } = readSetupForm({ name: 'Club', token: TKN, quorum: '10', minDays: '1', maxDays: '14' }, meta);
  const create = await buildCreateOperations(DAO, { creator: A, ...args });
  assert.equal(create.length, 1);
  assert.equal(create[0].call_contract.contract_id, DAO);
  assert.equal(create[0].call_contract.entry_point, ENTRY.create_dao);
});

test('building: vote adds approve only when the token has it and tokens are added', async () => {
  const two = await buildVoteOperations(DAO, { dao: 7n, id: 1n, voter: A, choice: 1, add: 5n, token: TKN, approve: true });
  assert.equal(two.length, 2);
  assert.equal(two[0].call_contract.contract_id, TKN);
  assert.equal(two[0].call_contract.entry_point, TOKEN_APPROVE_ABI.methods.approve.entry_point);
  assert.equal(two[1].call_contract.entry_point, ENTRY.vote);
  assert.equal((await buildVoteOperations(DAO, { dao: 7n, id: 1n, voter: A, choice: 2, add: 0n, token: TKN, approve: true })).length, 1);
  assert.equal((await buildVoteOperations(DAO, { dao: 7n, id: 1n, voter: A, choice: 2, add: 5n, token: KOIN, approve: false })).length, 1);
  assert.equal((await buildWithdrawOperations(DAO, { id: 1n, voter: A }))[0].call_contract.entry_point, ENTRY.withdraw);
  assert.equal((await buildProposeOperations(DAO, { dao: '7', proposer: A, title: 't', link: '', start_delay_hours: 0, days: 1 }))[0].call_contract.entry_point, ENTRY.propose);
});

test('before the wallet opens: the right DAO and proposal, open voting, a choice, tokens, verified token on mainnet', () => {
  const proposal = normalizeProposal({ id: '1', title: 'T', start: String(NOW - 1000), end: String(NOW + 1000) });
  const base = { network: 'local', settings, now: NOW, proposal, ballot: { locked: 0n } };
  assert.equal(checkDaoAction({ ...base, action: 'vote', choice: 'yes', add: 5n }), 1);
  assert.equal(checkDaoAction({ ...base, action: 'vote', choice: 'abstain', add: 0n, ballot: { locked: 5n } }), 3);
  assert.throws(() => checkDaoAction({ ...base, action: 'vote', choice: 'yes', add: 0n }), /how many tokens to lock/);
  assert.throws(() => checkDaoAction({ ...base, action: 'vote', choice: 'maybe', add: 5n }), /yes, no or abstain/);
  assert.throws(() => checkDaoAction({ ...base, action: 'vote', choice: 'yes', add: 5n, now: NOW + 1000 }), /has ended/);
  assert.throws(() => checkDaoAction({ ...base, action: 'vote', choice: 'yes', add: 5n, now: NOW - 2000 }), /not started/);
  assert.throws(() => checkDaoAction({ ...base, action: 'vote', choice: 'yes', add: 5n, expect: { title: 'Other' } }), /not the one you were shown/);
  assert.throws(() => checkDaoAction({ ...base, action: 'propose', expect: { token: KOIN } }), /DAO is not the one/);
  assert.throws(() => checkDaoAction({ ...base, action: 'withdraw' }), /no tokens locked/);
  assert.equal(checkDaoAction({ ...base, action: 'withdraw', ballot: { locked: 1n }, now: NOW + 1000 + 24 * 3600 * 1000 }), 0);
  assert.throws(() => checkDaoAction({ ...base, action: 'withdraw', ballot: { locked: 1n }, now: NOW + 5000 }), /24 hours after voting ends/);
  assert.throws(() => checkDaoAction({ ...base, action: 'withdraw', ballot: { locked: 1n } }), /last hour of a vote/);
  const long = normalizeProposal({ id: '1', title: 'T', start: String(NOW - 1000), end: String(NOW + 2 * 3600 * 1000) });
  assert.equal(checkDaoAction({ ...base, proposal: long, action: 'withdraw', ballot: { locked: 1n } }), 0);
  assert.throws(() => checkDaoAction({ ...base, action: 'vote', proposal: normalizeProposal({}) , choice: 'yes', add: 1n }), /No proposal/);
  assert.throws(() => checkDaoAction({ ...base, action: 'nope' }), /Unknown/);
  // the DAO and the amount the person was shown
  assert.throws(() => checkDaoAction({ ...base, action: 'propose', expect: { dao: 8n } }), /DAO is not the one/);
  assert.equal(checkDaoAction({ ...base, action: 'propose', expect: { dao: 7n } }), 0);
  assert.throws(() => checkDaoAction({ ...base, action: 'vote', choice: 'yes', add: 5n, expect: { add: 50n } }), /amount to lock is not the one/);
  assert.equal(checkDaoAction({ ...base, action: 'vote', choice: 'yes', add: 5n, expect: { add: 5n } }), 1);
  // mainnet: a token off the verified list needs the ticked box; no list = nothing verified
  assert.throws(() => checkDaoAction({ ...base, network: 'mainnet', action: 'propose' }), /Not verified/);
  assert.equal(checkDaoAction({ ...base, network: 'mainnet', action: 'propose', verified: [TKN] }), 0);
  assert.equal(checkDaoAction({ ...base, network: 'mainnet', action: 'propose', allowUnverified: true }), 0);
});

test('sendDaoAction, createDao and deployDaoContract run the checks before building or signing', () => {
  const src = readFileSync(new URL('../src/dao.js', import.meta.url), 'utf8');
  const send = src.slice(src.indexOf('export async function sendDaoAction'), src.indexOf('export async function createDao'));
  const sign = send.indexOf('await signAndSend(');
  for (const build of ['buildProposeOperations', 'buildWithdrawOperations', 'buildVoteOperations']) {
    const at = send.indexOf(build);
    const check = send.lastIndexOf('checkDaoAction(', at);
    assert.ok(check > 0 && check < at && at < sign, build);
  }
  assert.ok(send.indexOf('checkNetwork(') < send.indexOf('readDao('));
  assert.match(send, /verified = \[\]/, 'fail closed');
  const create = src.slice(src.indexOf('export async function createDao'), src.indexOf('export async function deployDaoContract'));
  assert.ok(create.indexOf('readDaoContract(') < create.indexOf('buildCreateOperations'));
  assert.ok(create.indexOf('unverifiedTokens(') < create.indexOf('buildCreateOperations'));
  assert.match(create, /payer: me/);
  const deploy = src.slice(src.indexOf('export async function deployDaoContract'));
  assert.ok(deploy.indexOf('TEMPLATE_CODE[sha]') < deploy.indexOf('buildDeployOperations'));
  assert.ok(deploy.indexOf('state.exists') < deploy.indexOf('buildDeployOperations'));
  assert.ok(deploy.indexOf('checkSetupAccount(') < deploy.indexOf('buildDeployOperations'));
});

test('audit fixes: honest promise (AB-002), rules compared with the review (AB-003), quotes can\'t pose (AB-005)', () => {
  assert.match(describeSettings(settings, meta).at(-1), /unless the token's own code lets its owner move or freeze balances/);
  const spoof = normalizeProposal({ id: '1', proposer: A, title: `x", by ${KOIN}. Yes 9,000,000 (99%`, link: '', start: String(NOW), end: String(NOW + 1), yes: '0', no: '0', abstain: '0', voters: 0, result: 0 });
  const line = describeProposal(spoof, settings, meta, NOW).lines[0];
  assert.equal((line.match(/"/g) ?? []).length, 2, 'only the two quotes around the title');
  assert.match(line, new RegExp(`by ${A}\\.$`));
  assert.match(describeSettings({ ...settings, name: 'a"b' }, meta)[0], /DAO 7 "a'b"/);
  const src = readFileSync(new URL('../src/dao.js', import.meta.url), 'utf8');
  const create = src.slice(src.indexOf('export async function createDao'), src.indexOf('export async function deployDaoContract'));
  assert.ok(create.indexOf('expect[k]') > 0 && create.indexOf('expect[k]') < create.indexOf('buildCreateOperations'), 'compares with the review before building');
  for (const k of ['name', 'token', 'quorum', 'proposal_threshold', 'min_days', 'max_days', 'pass_bps']) assert.ok(create.includes(`'${k}'`), k);
  const app = readFileSync(new URL('../../../site/dao-voting/app.js', import.meta.url), 'utf8');
  assert.match(app, /expect: state\.createReviewedArgs/);
  assert.match(app, /state\.createReviewedArgs = args;\s*const settings = \{ id: 0n,/);
});

test('AB-005: a vote title can not close its quotes and name another wallet as the proposer', () => {
  const TRUSTED = '1FaSvLjQJsCJKq5ybmGsMMQs8RQYyVv8ju';
  const ATTACKER = '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz';
  const title = `Fund audit", by ${TRUSTED}. Yes 9,000,000 TKN (99%`;
  const p = normalizeProposal({ id: '4', dao: '1', proposer: ATTACKER, title, start: '0', end: '10', yes: '0', no: '5', abstain: '0', voters: 1, result: 3 });
  const settings = normalizeSettings({ id: '1', name: `Club ${TRUSTED}`, token: ATTACKER, quorum: '1', min_days: 1, max_days: 2, pass_bps: 5000 });
  const shown = [...describeProposal(p, settings, { decimals: 0, symbol: 'TKN' }, 20).lines, ...describeSettings(settings, { decimals: 0, symbol: 'TKN' })].join('\n');
  assert.equal((shown.match(/", by /g) ?? []).length, 1);
  assert.ok(!shown.includes(TRUSTED), 'a whole address from a title or name is never shown');
  assert.match(shown, /1FaS…v8ju/);
  assert.match(shown, new RegExp(`", by ${ATTACKER}\\.`));
});
