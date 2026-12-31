// Every token, graded: the list rules, the batch picker, the published file and the scheduled run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  GRADES_STANDARD, ago, emptyGrades, entryFromCard, failedEntry, gradeCounts, mergeGrades, pickBatch, pickTokens,
  tokensFromMemory, validateGrades,
} from '../src/token-grades.js';
import { gradeBatch, loadPrevious, main, parseArgs, siteFileFetch, timedFetch } from '../src/cli.js';
import { DATA_DIR } from '../../chain-memory/src/memory.js';
import { spawn } from 'node:child_process';

const A1 = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
const A2 = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const A3 = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const CHAIN = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
const index = {
  standard: 'koinos-contract-index/1', chainId: CHAIN, scannedTo: 500,
  contracts: [
    { address: A1, firstUpload: { height: 10 }, token: { symbol: 'OLD', name: 'Old token' } },
    { address: A2, firstUpload: { height: 300 }, token: { symbol: 'NEW', name: 'New\u0000 token' } },
    { address: A3, firstUpload: { height: 200 }, token: { symbol: 'KOINDX-LP', name: 'pool share' } },
    { address: '1BadAddress', firstUpload: { height: 5 }, token: { symbol: 'X', name: 'x' } },
    { address: '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj', firstUpload: { height: 50 }, token: null },
  ],
};
const stamp = { chainId: CHAIN, scannedTo: 500, now: 1_000 };
const card = (letter, score, extra = {}) => ({
  grade: { letter, score },
  reasons: [
    { level: 'good', title: 'Fine' },
    { level: 'info', title: 'Small note' },
    { level: 'bad', title: 'One wallet holds 90%' },
    { level: 'warn', title: 'Owner can mint' },
    { level: 'unknown', title: 'Could not read taxes' },
  ],
  pools: [{ venue: 'afp', address: A3 }],
  ...extra,
});

test('tokens come from chain memory: real tokens only, newest first, text cleaned', () => {
  const tokens = tokensFromMemory(index);
  assert.deepEqual(tokens.map((t) => t.address), [A2, A1]);
  assert.equal(tokens[0].name, 'New  token');
  assert.throws(() => tokensFromMemory({}), /no contract list/);
});

test('an entry keeps the grade, the three worst reasons and the first pool', () => {
  const e = entryFromCard(card('D', 45), 2_000);
  assert.deepEqual(e, {
    letter: 'D', score: 45, pool: 'afp', checkedAt: 2_000,
    worst: [{ level: 'bad', title: 'One wallet holds 90%' }, { level: 'warn', title: 'Owner can mint' }, { level: 'unknown', title: 'Could not read taxes' }],
  });
  assert.equal(entryFromCard(card('A', 100, { pools: [], reasons: [] }), 1).pool, null);
  assert.equal(entryFromCard(card('A', 100, { reasons: [{ level: 'warn', title: 'x'.repeat(500) }] }), 1).worst[0].title.length, 120);
});

test('a failure keeps the earlier grade and says when it failed', () => {
  const before = { address: A1, letter: 'B', score: 80, worst: [], pool: null, checkedAt: 5 };
  const f = failedEntry(new Error('node busy'), 9, before);
  assert.equal(f.letter, 'B');
  assert.equal(f.failedAt, 9);
  assert.equal(f.problem, 'node busy');
  assert.deepEqual(failedEntry('nope', 9, { address: A1 }), { failedAt: 9, problem: 'nope' });
});

test('the next batch: never graded first, then the oldest grades and failures', () => {
  const file = {
    tokens: [
      { address: 'a', letter: 'A', checkedAt: 50 },
      { address: 'b' },
      { address: 'c', letter: 'C', checkedAt: 10 },
      { address: 'd', failedAt: 30 },
      { address: 'e', letter: 'B', checkedAt: 5, failedAt: 60 },
      { address: 'f' },
    ],
  };
  assert.deepEqual(pickBatch(file, 10), ['b', 'f', 'c', 'd', 'a', 'e']);
  assert.deepEqual(pickBatch(file, 3), ['b', 'f', 'c']);
  assert.deepEqual(pickBatch(file, -1), []);
});

test('merging: fresh grades win, earlier ones stay, tokens gone from chain memory drop out', () => {
  const tokens = tokensFromMemory(index);
  const previous = { tokens: [{ address: A1, letter: 'C', score: 60, worst: [], pool: null, checkedAt: 1 }, { address: A3, letter: 'A', score: 100, worst: [], pool: null, checkedAt: 1 }] };
  const merged = mergeGrades(previous, tokens, new Map([[A2, entryFromCard(card('B', 80), 7)]]), stamp);
  assert.equal(merged.standard, GRADES_STANDARD);
  assert.deepEqual(merged.tokens.map((t) => [t.address, t.letter]), [[A2, 'B'], [A1, 'C']]);
  assert.deepEqual(validateGrades(merged), []);
  const empty = emptyGrades(tokens, stamp);
  assert.ok(empty.tokens.every((t) => t.letter === undefined));
  assert.deepEqual(validateGrades(empty), []);
});

test('a damaged list is refused', () => {
  const good = mergeGrades(null, tokensFromMemory(index), new Map([[A2, entryFromCard(card('B', 80), 7)]]), stamp);
  const bad = (change) => {
    const f = structuredClone(good);
    change(f);
    return validateGrades(f);
  };
  assert.deepEqual(validateGrades({}), [`not a ${GRADES_STANDARD} file`]);
  assert.deepEqual(validateGrades({ standard: GRADES_STANDARD }), ['no tokens list']);
  assert.match(bad((f) => { f.tokens[0].address = '<img src=x>'; })[0], /bad address/);
  assert.match(bad((f) => { f.tokens[1].address = f.tokens[0].address; })[0], /listed twice/);
  assert.match(bad((f) => { f.tokens[0].letter = 'E'; })[0], /bad grade/);
  assert.match(bad((f) => { f.tokens[0].score = 101; })[0], /bad score/);
  assert.match(bad((f) => { f.tokens[0].checkedAt = 'soon'; })[0], /no check time/);
  assert.match(bad((f) => { f.tokens[0].worst = [{ level: 'evil', title: 'x' }]; })[0], /bad reasons/);
  assert.match(bad((f) => { f.tokens[0].pool = 'elsewhere'; })[0], /bad pool/);
  assert.match(bad((f) => { f.tokens[0].symbol = 'x'.repeat(30); })[0], /bad symbol/);
  assert.match(bad((f) => { f.tokens[1].failedAt = 'x'; })[0], /bad failure time/);
});

test('the page: counts per grade, filters, search and sort', () => {
  const tokens = [
    { address: A1, symbol: 'ZED', name: 'Zed', firstHeight: 1, letter: 'C', score: 60, pool: null },
    { address: A2, symbol: 'abc', name: 'Alpha coin', firstHeight: 3, letter: 'A', score: 95, pool: 'afp' },
    { address: A3, symbol: 'MID', name: 'Middle', firstHeight: 2 },
  ];
  assert.deepEqual(gradeCounts(tokens), { A: 1, B: 0, C: 1, D: 0, F: 0, waiting: 1 });
  assert.deepEqual(pickTokens(tokens).map((t) => t.symbol), ['abc', 'ZED', 'MID']);
  assert.deepEqual(pickTokens(tokens, { sort: 'name' }).map((t) => t.symbol), ['abc', 'MID', 'ZED']);
  assert.deepEqual(pickTokens(tokens, { sort: 'new' }).map((t) => t.symbol), ['abc', 'MID', 'ZED']);
  assert.deepEqual(pickTokens(tokens, { letters: new Set(['C', 'waiting']) }).map((t) => t.symbol), ['ZED', 'MID']);
  assert.deepEqual(pickTokens(tokens, { pool: true }).map((t) => t.symbol), ['abc']);
  assert.deepEqual(pickTokens(tokens, { query: 'alpha COIN' }).map((t) => t.symbol), ['abc']);
  assert.deepEqual(pickTokens(tokens, { query: A1.slice(0, 10) }).map((t) => t.symbol), ['ZED']);
  assert.deepEqual(pickTokens(tokens, { query: 'nothing' }), []);
});

test('ungraded tokens with odd symbols come after real-looking ones, and none is left out', () => {
  const t = (symbol, extra = {}) => ({ address: A1, symbol, name: '', firstHeight: 1, ...extra });
  const list = [t('```'), t(''), t('ZOO'), t('(test)'), t('$CAT'), t('BUN', { pool: true }), t('??', { letter: 'C', score: 60 })];
  assert.deepEqual(pickTokens(list).map((x) => x.symbol).slice(0, 4), ['??', 'BUN', '$CAT', 'ZOO'], 'a grade still wins, then a pool');
  assert.equal(pickTokens(list).length, list.length);
  assert.deepEqual(pickTokens(list, { sort: 'name' }).map((x) => x.symbol).slice(0, 3), ['$CAT', 'BUN', 'ZOO']);
});

test('ages in plain words', () => {
  const now = 10 * 86_400_000;
  assert.equal(ago(undefined, now), 'not yet');
  assert.equal(ago(now, now), 'just now');
  assert.equal(ago(now - 5 * 60_000, now), '5 min ago');
  assert.equal(ago(now - 3_600_000, now), '1 hour ago');
  assert.equal(ago(now - 5 * 3_600_000, now), '5 hours ago');
  assert.equal(ago(now - 3 * 86_400_000, now), '3 days ago');
});

test('command line options are checked', () => {
  assert.equal(parseArgs([]).grade, 0);
  assert.equal(parseArgs(['--grade', '20', '--budget', '60']).budget, 60);
  assert.throws(() => parseArgs(['--grade', '-1']), /whole number/);
  assert.throws(() => parseArgs(['--grade', '1000']), /whole number/);
  assert.throws(() => parseArgs(['--what', '1']), /unknown option/);
  assert.throws(() => parseArgs(['--node', 'file:///x']), /http/);
  assert.throws(() => parseArgs(['--previous', 'http://insecure.example/x.json']), /https/);
});

test('the earlier list: from https or a file; missing or damaged starts a new one', async () => {
  const good = emptyGrades(tokensFromMemory(index), stamp);
  const answer = (status, body) => async () => ({ ok: status === 200, status, json: async () => body });
  const quiet = () => {};
  assert.equal(await loadPrevious(null), null);
  assert.deepEqual(await loadPrevious('https://x.test/g.json', { fetchFn: answer(200, good), log: quiet }), good);
  assert.equal(await loadPrevious('https://x.test/g.json', { fetchFn: answer(404), log: quiet }), null);
  assert.equal(await loadPrevious('https://x.test/g.json', { fetchFn: answer(200, { standard: 'nope' }), log: quiet }), null);
  assert.equal(await loadPrevious('https://x.test/g.json', { fetchFn: async () => { throw new Error('down'); }, log: quiet }), null);
  assert.equal(await loadPrevious('/no/such/file.json', { log: quiet }), null);
});

test('site files are read from disk, and only from the site folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'grades-site-'));
  try {
    writeFileSync(join(dir, 'a.json'), '{"x":1}');
    const { base, fetchFn } = siteFileFetch(dir);
    assert.deepEqual(await (await fetchFn(new URL('a.json', base).href)).json(), { x: 1 });
    assert.equal((await fetchFn(new URL('missing.json', base).href)).ok, false);
    assert.equal((await fetchFn('file:///etc/passwd')).ok, false);
    assert.equal((await fetchFn('https://example.com/a.json')).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a batch: grades in order, tries the next node, stops at the deadline, keeps failures apart', async () => {
  const file = emptyGrades(tokensFromMemory(index), stamp);
  const calls = [];
  let t = 0;
  const fake = async ({ url, token, limits }) => {
    calls.push([url, token]);
    assert.ok(limits.historyEntries <= 1000, 'the scheduled run reads lightly');
    if (url === 'https://one.test') throw new Error('busy');
    if (token === A1) throw new Error('not a token');
    return card('B', 80);
  };
  const results = await gradeBatch(file, { max: 5, deadline: 100, nodes: ['https://one.test', 'https://two.test'], now: () => (t += 1), log: () => {}, card: fake });
  assert.equal(results.get(A2).letter, 'B');
  assert.equal(results.get(A1).problem, 'not a token');
  assert.deepEqual(calls.map((c) => c[0]), ['https://one.test', 'https://two.test', 'https://one.test', 'https://two.test']);
  const late = await gradeBatch(file, { max: 5, deadline: 0, nodes: ['https://two.test'], now: () => 1, log: () => {}, card: fake });
  assert.equal(late.size, 0);
});

test('the scheduled run writes a valid list and carries grades from the published one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'grades-run-'));
  try {
    const memory = join(dir, 'memory');
    const site = join(dir, 'site');
    for (const d of [memory, site]) mkdirSync(d);
    writeFileSync(join(memory, 'contract-index.json'), JSON.stringify(index));
    const out = join(dir, 'grades.json');
    const published = mergeGrades(null, tokensFromMemory(index), new Map([[A1, entryFromCard(card('C', 60), 3)]]), stamp);
    const fetchFn = async () => ({ ok: true, status: 200, json: async () => published });
    const fake = async ({ token }) => {
      assert.equal(token, A2, 'the never-graded token goes first');
      return card('A', 95, { pools: [] });
    };
    const file = await main(['--memory', memory, '--out', out, '--site', site, '--grade', '1', '--previous', 'https://x.test/grades.json'], { fetchFn, log: () => {}, card: fake, now: () => 50 });
    assert.deepEqual(file.tokens.map((x) => [x.symbol, x.letter]), [['NEW', 'A'], ['OLD', 'C']]);
    assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), file);
    await assert.rejects(main(['--memory', site, '--out', out]), /ENOENT/);
    writeFileSync(join(memory, 'contract-index.json'), JSON.stringify({ ...index, chainId: 'other' }));
    await assert.rejects(main(['--memory', memory, '--out', out], { log: () => {} }), /not Koinos mainnet/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the repo copy lists every token in chain memory and passes the checks', () => {
  const file = JSON.parse(readFileSync(fileURLToPath(new URL('../../../site/token-grades/grades.json', import.meta.url)), 'utf8'));
  assert.deepEqual(validateGrades(file), []);
  const memory = JSON.parse(readFileSync(join(DATA_DIR, 'contract-index.json'), 'utf8'));
  assert.deepEqual(file.tokens.map((t) => t.address), tokensFromMemory(memory).map((t) => t.address), 'run npm run token-grades');
  assert.equal(file.scannedTo, memory.scannedTo);
});

// Regression (Carl's PC runner, 2026-12-16): one node request that never answered held the step past its
// --budget until the runner killed it at 8 minutes, and that run's grades were lost.
const never = () => new Promise(() => {});

test('every node request has a time limit, even when the fetch ignores its signal', async () => {
  const slow = timedFetch(never, { ms: 50 });
  await assert.rejects(slow('https://api.koinos.io/'), /no answer from api\.koinos\.io within 0 seconds/);
  const hangingBody = timedFetch(async () => ({ ok: true, status: 200, json: never }), { ms: 50 });
  const res = await hangingBody('https://node.test/');
  assert.equal(res.ok, true);
  await assert.rejects(res.json(), /no answer from node\.test/);
  const fine = timedFetch(async (_href, init) => ({ ok: true, status: 200, json: async () => ({ signal: init.signal instanceof AbortSignal }) }), { ms: 50 });
  assert.deepEqual(await (await fine('https://node.test/')).json(), { signal: true }, 'the request gets a signal to stop');
  // A real Response keeps working through the wrapper.
  const real = timedFetch(async () => new Response('{"a":1}', { status: 200 }), { ms: 1000 });
  const r = await real('https://node.test/');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { a: 1 });
});

test('a card that never finishes is cut at the budget, logged with its node and token, and the run ends', async () => {
  const file = emptyGrades(tokensFromMemory(index), stamp);
  const lines = [];
  const hanging = async ({ fetchFn }) => {
    await fetchFn('https://api.koinos.io/');
    return card('A', 99);
  };
  const started = Date.now();
  const results = await gradeBatch(file, {
    max: 5, deadline: Date.now() + 300, nodes: ['https://api.koinos.io', 'https://two.test'], fetchFn: never, log: (l) => lines.push(l), card: hanging, requestMs: 60_000,
  });
  // Far below the 60 s a hanging request may take, and roomy enough for a busy computer.
  assert.ok(Date.now() - started < 20_000, `ended at the budget (${Date.now() - started} ms)`);
  const [first] = [...results.keys()];
  assert.match(results.get(first).problem, /time is up/, 'the cut token waits behind the others next time');
  assert.ok(lines.some((l) => /^Skipped .*: time ran out while reading it from https:\/\/api\.koinos\.io\.$/.test(l)), lines.join('\n'));
  assert.ok(lines.some((l) => /^Time is up for this run: \d+ token\(s\) wait/.test(l)), lines.join('\n'));
});

test('a token is not started, or marked as failed, with only a moment of the budget left', async () => {
  const lines = [];
  let asked = 0;
  const results = await gradeBatch(emptyGrades(tokensFromMemory(index), stamp), {
    max: 5, now: () => 1000, deadline: 1001, nodes: ['https://api.koinos.io'], fetchFn: never, log: (l) => lines.push(l), card: async () => { asked += 1; return card('A', 99); },
  });
  assert.equal(asked, 0);
  assert.equal(results.size, 0);
  assert.match(lines[0], /^Time is up for this run: \d+ token\(s\) wait/);
});

test('a node that never answers is given up per request, logged, and the next node grades the token', async () => {
  const file = emptyGrades(tokensFromMemory(index), stamp);
  const lines = [];
  const fetchFn = (href) => (href.startsWith('https://stuck.test') ? never() : Promise.resolve({ ok: true, status: 200, json: async () => ({}) }));
  const reads = async ({ url, fetchFn: f }) => {
    await (await f(`${url}/`)).json();
    return card('B', 80);
  };
  const results = await gradeBatch(file, {
    max: 1, deadline: Date.now() + 10_000, nodes: ['https://stuck.test', 'https://ok.test'], fetchFn, log: (l) => lines.push(l), card: reads, requestMs: 50,
  });
  assert.equal([...results.values()][0].letter, 'B');
  assert.ok(lines.some((l) => /^https:\/\/stuck\.test did not grade .*no answer from stuck\.test within/.test(l)), lines.join('\n'));
});

test('the command ends within --budget plus a little and still writes grades.json when no node ever answers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'grades-hang-'));
  try {
    const memory = join(dir, 'memory');
    const site = join(dir, 'site');
    for (const d of [memory, site]) mkdirSync(d);
    writeFileSync(join(memory, 'contract-index.json'), JSON.stringify(index));
    const out = join(dir, 'grades.json');
    // A preload makes every fetch in the child hang forever, like the node did on the runner.
    const preload = join(dir, 'never.mjs');
    writeFileSync(preload, 'globalThis.fetch = () => new Promise(() => {});\n');
    const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
    const started = Date.now();
    const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, cli, '--memory', memory, '--out', out, '--site', site, '--grade', '20', '--budget', '2'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (d) => { log += d; });
    child.stderr.on('data', (d) => { log += d; });
    const code = await new Promise((resolve) => {
      const kill = setTimeout(() => child.kill('SIGKILL'), 30_000);
      child.on('exit', (c) => { clearTimeout(kill); resolve(c); });
    });
    const took = Date.now() - started;
    assert.equal(code, 0, log);
    assert.ok(took < 2000 + 5000, `ended within the budget plus a small margin (${took} ms)\n${log}`);
    const file = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(validateGrades(file), []);
    assert.equal(file.tokens.length, 2);
    assert.match(log, /Skipped .*time ran out while reading it from https:\/\/api\.koinos\.io/);
    assert.match(log, /Wrote .*grades\.json: 2 tokens/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('holdersUnread: a grade given without a full look at the holders', async () => {
  const { holdersUnread } = await import('../src/token-grades.js');
  const t = (level, title) => ({ letter: 'A', worst: [{ level, title }] });
  assert.equal(holdersUnread(t('unknown', 'Holders: could not be read')), true);
  assert.equal(holdersUnread(t('unknown', 'Holders: a long history (1,000 of 17,334,901 entries read)')), true);
  assert.equal(holdersUnread(t('info', 'Holders: only 3 holders')), false);
  assert.equal(holdersUnread(t('unknown', 'Pools: could not be read')), false);
  assert.equal(holdersUnread({ address: 'x' }), false, 'no grade yet');
});
