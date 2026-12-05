// Alert issues: opened once, never the same thing twice, closed when all is clear.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyToIssues, findingsMarkdown, github, keyMarker, keysIn, watchMarker } from '../src/github.js';
import { main, settingsFromEnv } from '../src/run.js';
import { KOIN } from '../src/recipes.js';
import { both, fakeChain, fakeGitHub, randomAddress, transferEvent, txId } from './fakes.js';

const ENV = { GITHUB_TOKEN: 'test-run-token', GITHUB_REPOSITORY: 'me/alerts', GITHUB_API_URL: 'https://api.github.com' };
const NOW = Date.UTC(2026, 11, 5, 12);

test('markers: keys are found again, bad keys refused, links only to known sites', () => {
  assert.deepEqual(keysIn(`a ${keyMarker('0xab:1')} b ${keyMarker('low')}`), ['0xab:1', 'low']);
  assert.throws(() => keyMarker('x --> <script>'), /bad alert key/);
  assert.notEqual(watchMarker('a'), watchMarker('b'));
  const md = findingsMarkdown([{ key: 'k', title: 'T', lines: ['l'], link: 'https://evil.example/x' }, { key: 'j', title: 'U', lines: [], link: 'https://koinosscan.com/tx/0x1' }]);
  assert.doesNotMatch(md, /evil/);
  assert.match(md, /\[Details\]\(https:\/\/koinosscan\.com\/tx\/0x1\)/);
});

test('github(): needs a token and a repository; the token goes only in the auth header', async () => {
  assert.throws(() => github({ token: '', repo: 'me/alerts' }), /issues: write/);
  assert.throws(() => github({ token: 't', repo: '' }), /GITHUB_REPOSITORY/);
  const gh = fakeGitHub({ failWith: 403 });
  const api = github({ token: 'secret-run-token', repo: 'me/alerts', fetchFn: gh.fetchFn });
  await assert.rejects(api.botIssues(), (e) => /403.*issues: write/.test(e.message) && !e.message.includes('secret-run-token'));
  assert.equal(gh.requests[0].headers.authorization, 'Bearer secret-run-token');
  assert.ok(!gh.requests[0].path.includes('secret'));
});

test('a condition opens one issue, stays quiet while it lasts, notes a change, and closes when clear', async () => {
  const gh = fakeGitHub();
  const api = github({ token: 't', repo: 'me/alerts', fetchFn: gh.fetchFn });
  const watch = { id: 'w1', name: 'My bot', settingsText: 'Recipe: x' };
  const low = { kind: 'condition', findings: [{ key: 'low', title: 'Balance is low', lines: ['a'] }], summary: 'low' };
  assert.match(await applyToIssues(api, low, watch), /Opened/);
  assert.match(await applyToIssues(api, low, watch), /Still the same/);
  assert.equal(gh.issues.length, 1);
  assert.equal(gh.issues[0].title, 'Koinos alert: My bot');
  assert.match(gh.issues[0].body, new RegExp(watchMarker('w1')));
  const changed = { kind: 'condition', findings: [{ key: 'code:ff', title: 'Other code', lines: [] }], summary: '' };
  assert.match(await applyToIssues(api, changed, watch), /Added to issue #1/);
  assert.match(await applyToIssues(api, { kind: 'condition', findings: [], summary: 'fine' }, watch), /closed issue #1/);
  assert.equal(gh.issues[0].state, 'closed');
  assert.match(await applyToIssues(api, { kind: 'condition', findings: [], summary: 'fine' }, watch), /^All clear\.$/);
  // It comes back: a new issue.
  await applyToIssues(api, low, watch);
  assert.equal(gh.issues.length, 2);
  // Another watch has its own issue.
  await applyToIssues(api, low, { ...watch, id: 'w2' });
  assert.equal(gh.issues.length, 3);
});

test('events are reported once, even across closed issues, oldest first, 20 per message', async () => {
  const gh = fakeGitHub();
  const api = github({ token: 't', repo: 'me/alerts', fetchFn: gh.fetchFn });
  const watch = { id: 'e', name: 'w', settingsText: '' };
  const ev = (keys) => ({ kind: 'events', findings: keys.map((k) => ({ key: k, title: `T ${k}`, lines: [] })), summary: '' });
  assert.equal(await applyToIssues(api, ev([]), watch), 'Nothing new.');
  await applyToIssues(api, ev(['b', 'a']), watch); // newest first, as the recipes give them
  assert.ok(gh.issues[0].body.indexOf('T a') < gh.issues[0].body.indexOf('T b'));
  assert.equal(await applyToIssues(api, ev(['b', 'a']), watch), 'Nothing new (already reported).');
  await applyToIssues(api, ev(['c', 'b']), watch);
  assert.equal(gh.issues[0].commentList.length, 1);
  assert.doesNotMatch(gh.issues[0].commentList[0].body, /T b/);
  gh.issues[0].state = 'closed'; // you closed it after reading
  assert.equal(await applyToIssues(api, ev(['c', 'b', 'a']), watch), 'Nothing new (already reported).');
  const many = Array.from({ length: 45 }, (_, i) => `k${i}`);
  assert.match(await applyToIssues(api, ev(many), watch), /Reported 45 new in issue #2/);
  assert.equal(gh.issues[1].commentList.length, 2); // 20 in the issue, then 20 and 5
});

test('the action end to end: settings from the environment, a real recipe, an issue', async (t) => {
  const me = randomAddress();
  const from = randomAddress();
  const id = txId();
  const chain = fakeChain({ tokens: { [KOIN]: { symbol: 'KOIN', decimals: 8 } }, history: { [me]: [{ id, time: NOW - 60_000, events: [transferEvent(KOIN, from, me, 100000000n)] }] } });
  const gh = fakeGitHub();
  const dir = mkdtempSync(join(tmpdir(), 'alert-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const summary = join(dir, 'summary.md');
  const raw = settingsFromEnv({ KA_RECIPE: 'transfers', KA_ADDRESS: me, KA_DIRECTION: 'in', KA_NAME: '@everyone <b>', KA_ALERT: 'issue' });
  const lines = [];
  const env = { ...ENV, GITHUB_STEP_SUMMARY: summary, GITHUB_SERVER_URL: 'https://github.com', GITHUB_RUN_ID: '42' };
  const r = await main({ raw, env, log: (l) => lines.push(l), fetchFn: both(chain, gh), now: NOW });
  assert.equal(r.failed, false);
  assert.equal(gh.issues.length, 1);
  assert.equal(gh.issues[0].title, 'Koinos alert: everyone b');
  assert.match(gh.issues[0].body, /Received 1 KOIN/);
  assert.match(gh.issues[0].body, /\[This check\]\(https:\/\/github\.com\/me\/alerts\/actions\/runs\/42\)/);
  assert.match(readFileSync(summary, 'utf8'), /Opened an alert issue|Reported 1 new/);
  assert.ok(!lines.join('\n').includes('test-run-token'));
  // Again: nothing new.
  await main({ raw, env, log: () => {}, fetchFn: both(chain, gh), now: NOW });
  assert.equal(gh.issues.length, 1);
  assert.equal(gh.issues[0].commentList.length, 0);
  // "fail" mode fails the run when something is found; "print" never touches GitHub.
  const failed = await main({ raw: { ...raw, alert: 'fail' }, env: {}, log: () => {}, fetchFn: both(chain, gh), now: NOW });
  assert.equal(failed.failed, true);
  const before = gh.requests.length;
  await main({ raw: { ...raw, alert: 'print' }, env: {}, log: () => {}, fetchFn: both(chain, gh), now: NOW });
  assert.equal(gh.requests.length, before);
  await assert.rejects(main({ raw: { ...raw, alert: 'email' }, env: {} }), /alert must be/);
});
