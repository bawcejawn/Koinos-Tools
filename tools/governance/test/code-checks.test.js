// New code in proposals checked against public source: the shipped files, the rules, the words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Writer, fromBase58, toHex } from '../src/proto.js';
import { CODE_CHECKS_STANDARD, sourceLines, sourceStatus, validateCodeChecks, verifiedFromIndex } from '../src/code-checks.js';
import { CODE_LAUNCHER, sourceSentence, sourceSummary, describeOperation } from '../src/governance.js';
import { issueBody, loadSources, report } from '../src/cli.js';

const root = new URL('../../../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const FUND = '1A5BmMqV5jN5zBrdkhQumAfDZBzXLPBeN9';
const sha = (c) => c.repeat(64);
const id = (n) => `0x1220${n.toString(16).padStart(2, '0').repeat(32)}`;
const head = { height: 1_000_000, headTime: Date.UTC(2026, 11, 5) };

function launch(name, target) {
  const w = new Writer();
  w.bytes(1, new TextEncoder().encode(name));
  w.bytes(2, fromBase58(target));
  return { type: 'call_contract', contractId: CODE_LAUNCHER.address, entryPoint: CODE_LAUNCHER.uploadContract, args: toHex(w.finish()) };
}

test('the shipped code checks are valid, and every "running today" claim has a rebuilt verification record', () => {
  const checks = read('site/governance/code-checks.json');
  assert.deepEqual(validateCodeChecks(checks), []);
  assert.equal(checks.standard, CODE_CHECKS_STANDARD);
  const index = read('site/source-verification/records/index.json');
  const verified = verifiedFromIndex(index);
  // KOIN and the Fund: the public source rebuilds to the code mainnet ran before the vote of December 2026,
  // so "builds different code" is proven by a rebuild anyone can repeat.
  const watch = read('site/upgrade-transparency/watchlist.json');
  for (const [address, codeName] of [[KOIN, 'koin2'], [FUND, 'fund3']]) {
    const [, c] = Object.entries(checks.checks).find(([, x]) => x.codeName === codeName);
    assert.ok(verified[c.rebuilt], `${codeName}: rebuilt code has a verification record`);
    const record = read(`site/source-verification/records/${c.rebuilt}.json`);
    assert.equal(record.source.commit, checks.source.commit);
    assert.equal(record.build.workdir, c.workdir);
    assert.match(record.name, /until December 2026/);
    assert.equal(checks.checks[watch.contracts.find((w) => w.address === address).known.codeSha256].codeName, codeName, 'mainnet runs the voted code now');
  }
  // None of the proposal codes counts as public source: KOIN's has a record, but with a change nobody published.
  assert.equal(index.records.find((r) => r.name === 'KOIN system token').edited, true);
  for (const s of Object.keys(checks.checks)) assert.equal(verified[s], undefined);
  const sources = loadSources();
  assert.equal(Object.keys(sources.checks.checks).length, 5);
});

test('validateCodeChecks finds each kind of mistake', () => {
  const good = read('site/governance/code-checks.json');
  const first = (f) => Object.values(f.checks)[0];
  const cases = [
    [(f) => { f.standard = 'x'; }, /standard/],
    [(f) => { f.source.commit = 'main'; }, /source must be/],
    [(f) => { f.source.repo = 'https://evil.example/x'; }, /source must be/],
    [(f) => { f.checks.nothex = first(f); }, /key must be a code fingerprint/],
    [(f) => { first(f).result = 'verified'; }, /result must be/],
    [(f) => { first(f).workdir = '../x'; }, /workdir/],
    [(f) => { first(f).extraMessages = ['<script>']; }, /extraMessages/],
    [(f) => { const [k, v] = Object.entries(f.checks)[0]; v.rebuilt = k; }, /does match/],
    [(f) => { first(f).note = 'a `b`'; }, /note/],
  ];
  for (const [change, message] of cases) {
    const f = JSON.parse(JSON.stringify(good));
    change(f);
    assert.ok(validateCodeChecks(f).some((p) => message.test(p)), `${message}: ${validateCodeChecks(f).join(' | ')}`);
  }
});

test('plain words: verified, not in public source, not checked', () => {
  const checks = { standard: CODE_CHECKS_STANDARD, checked: '2026-12-05', source: { repo: 'https://github.com/koinos/koinos-contracts-as', commit: 'a'.repeat(40) }, checks: { [sha('b')]: { codeName: 'koin2', result: 'not-in-public-source', workdir: 'contracts/koin', rebuilt: sha('c'), extraMessages: ['claim must be called directly'] } } };
  const verified = { [sha('c')]: 'KOIN system token', [sha('d')]: 'New KOIN' };
  const sources = { checks, verified };
  assert.deepEqual(sourceStatus(sha('d'), sources), { status: 'verified', name: 'New KOIN' });
  assert.equal(sourceStatus(sha('e'), sources), null);
  assert.equal(sourceStatus('junk', sources), null);
  const lines = sourceLines(sourceStatus(sha('b'), sources), { verified });
  assert.match(lines[0], /^NOT found in public source\. The newest public source \(koinos\/koinos-contracts-as at aaaaaaa, contracts\/koin\) builds different code \(cccccccccccc…, which is the code of KOIN system token\)\./);
  assert.match(lines[1], /checks that source does not: "claim must be called directly"/);
  assert.match(sourceLines(sourceStatus(sha('d'), sources))[0], /Matches public source/);
  assert.deepEqual(sourceLines(null), ['Not checked against public source yet.']);

  const p = { id: id(1), status: 'pending', voteStartHeight: 1_100_000, voteTally: 0, voteThreshold: 241_920, fee: '1', operations: [launch('koin2', KOIN), launch('fund3', FUND), launch('x9', KOIN)] };
  const launched = { koin2: { size: 1, sha256: sha('b'), methods: null }, fund3: { size: 1, sha256: sha('d'), methods: null } };
  const sum = sourceSummary(p, { launched, sources });
  assert.deepEqual(sum, { total: 3, verified: 1, notFound: 1, unchecked: 1 });
  assert.match(sourceSentence(sum), /^1 of 3 new codes could NOT be rebuilt from the public source; 1 rebuild exactly from public source; 1 not checked yet\. Until the proposer publishes/);
  assert.equal(sourceSentence({ total: 2, verified: 2, notFound: 0, unchecked: 0 }), 'All 2 new codes rebuild exactly from public source.');
  assert.equal(sourceSentence({ total: 0, verified: 0, notFound: 0, unchecked: 0 }), null);
  assert.match(describeOperation(p.operations[0], { launched, sources }).details.join(' '), /NOT found in public source/);
  assert.doesNotMatch(describeOperation(p.operations[0], { launched }).details.join(' '), /public source/, 'no source data, no claim');

  const body = issueBody(p, { head, pageUrl: 'https://x.example/', launched, sources });
  assert.match(body, /\*\*Public source:\*\* 1 of 3 new codes could NOT be rebuilt/);
  assert.doesNotMatch(body, /<(?!!--)/);
  assert.match(report({ head, proposals: [p], url: 'https://n.example', launched, sources }), /Public source: 1 of 3/);
});
