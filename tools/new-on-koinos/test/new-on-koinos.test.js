// New on Koinos: the list builder, its check, what the page does with it, the command line, and the email alert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BLOCK_MS, FLAGS, NEW_STANDARD, buildNewList, byDay, countKinds, dayLabel, pickItems, plainText, timeKeeper, validateNewList,
} from '../src/new-on-koinos.js';
import { build, parseArgs, readSiteFiles, SITE_DIR } from '../src/cli.js';
import { DATA_DIR } from '../../chain-memory/src/memory.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CHAIN = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
const T0 = 1_796_000_000_000; // a block time
const at = (h) => T0 + h * BLOCK_MS;
const A = {
  token: '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9',
  copy: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK',
  pool: '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh',
  plain: '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj',
  named: '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL',
  old: '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ',
};
const MAKER = '1HGN9h47CzoFwU2bQZwe6BYoX4TM6pXc4b';
const BUSY = '19qj51eTbSFJYU7ZagudkpxPgNSzPMfdPX';
const sha = (n) => String(n).repeat(64).slice(0, 64);

function memory() {
  const contracts = [
    { address: A.old, firstUpload: { height: 10, tx: '0xold' }, uploads: 1, codeSha256: sha(1), token: null },
    { address: A.token, firstUpload: { height: 900_000, tx: '0xtok' }, uploads: 1, codeSha256: sha(2), token: { symbol: 'BUN<b>', name: 'Bun [token]' } },
    { address: A.copy, firstUpload: { height: 950_000, tx: '0xcopy' }, uploads: 1, codeSha256: sha(2), token: { symbol: 'ETH', name: 'Ether' } },
    { address: A.pool, firstUpload: { height: 960_000, tx: '0xpool' }, uploads: 1, codeSha256: sha(3), token: { symbol: 'KOINDX-LP', name: 'KoinDX LP' } },
    { address: A.plain, firstUpload: { height: 970_000, tx: '0xplain' }, uploads: 2, codeSha256: sha(4), token: null },
    { address: A.named, firstUpload: { height: 980_000, tx: '0xnamed' }, uploads: 1, codeSha256: sha(5), token: null },
  ];
  const uploads = [
    { contract: A.old, height: 10, tx: '0xold', payer: BUSY },
    ...Array.from({ length: 10 }, (_, i) => ({ contract: A.old, height: 20 + i, tx: `0xbusy${i}`, payer: BUSY })),
    { contract: A.token, height: 900_000, tx: '0xtok', payer: BUSY, time: at(900_000) },
    { contract: A.copy, height: 950_000, tx: '0xcopy', payer: MAKER, time: at(950_000) },
    { contract: A.pool, height: 960_000, tx: '0xpool', time: at(960_000) },
    { contract: A.plain, height: 970_000, tx: '0xplain' },
    { contract: A.named, height: 980_000, tx: '0xnamed', payer: BUSY, time: at(980_000) },
    { contract: A.plain, height: 990_000, tx: '0xplain2', time: at(990_000) },
  ];
  // Pretend every busy upload was a first upload of its own contract, so BUSY counts as a maker of 10+.
  for (let i = 0; i < 10; i += 1) contracts.push({ address: `1${'B'.repeat(25)}${'abcdefghij'[i]}x`, firstUpload: { height: 20 + i, tx: `0xbusy${i}` }, uploads: 1, codeSha256: sha(6), token: null });
  for (let i = 0; i < 10; i += 1) uploads[1 + i].contract = contracts[6 + i].address;
  return { index: { standard: 'koinos-contract-index/1', chainId: CHAIN, scannedTo: 1_000_000, generatedAt: new Date(at(1_000_000)).toISOString(), contracts }, uploads };
}

const sameNames = { names: [{ look: 'eth', tokens: [A.copy, A.old], verified: null, famous: 'Ether' }] };
const audit = { families: [{ codeSha256: sha(5), name: 'A Few Pools pool (same code as 2 other contracts)', confidence: 'known', methods: [] }] };
const grades = { tokens: [{ address: A.copy, letter: 'F' }, { address: A.token, letter: 'Z' }] };

test('text from the chain: printable, no markup characters, short', () => {
  assert.equal(plainText('Bun <b>[x]</b> `y` | *z* _q_ #1\\'), 'Bun b x /b y z q 1');
  assert.equal(plainText('a\u0000b\nc'), 'a b c');
  assert.equal(plainText('x'.repeat(200)).length, 80);
  assert.equal(plainText(null), '');
});

test('times: exact block times where kept, else estimated from the nearest exact one', () => {
  const { index, uploads } = memory();
  const when = timeKeeper(index, uploads);
  assert.deepEqual(when({ height: 900_000, time: at(900_000) }), { time: at(900_000), about: false });
  assert.deepEqual(when({ height: 970_000 }), { time: at(970_000), about: true });
  assert.deepEqual(when({ height: 1_000_000 }), { time: at(1_000_000), about: true });
  // No exact times at all: estimated from when the scan was made.
  const bare = timeKeeper(index, []);
  assert.equal(bare({ height: 999_000 }).time, at(999_000));
  assert.deepEqual(timeKeeper({ ...index, generatedAt: 'never' }, [])({ height: 1 }), { time: null, about: true });
});

test('the list: kinds, names, makers, grades and warning signs, newest first', () => {
  const { index, uploads } = memory();
  const labels = new Map([[A.named, { name: 'A Few Pools pool' }]]);
  const file = buildNewList({ index, uploads, labels, audit, sameNames, grades, days: 30 });
  assert.equal(file.standard, NEW_STANDARD);
  assert.equal(file.asOf, at(1_000_000));
  assert.deepEqual(validateNewList(file), []);
  const by = (a, kind) => file.items.find((x) => x.address === a && (!kind || x.kind === kind));
  assert.deepEqual(file.items.map((x) => [x.kind, x.address]), [
    ['upgrade', A.plain], ['contract', A.named], ['contract', A.plain], ['pool', A.pool], ['token', A.copy], ['token', A.token],
  ]);
  assert.equal(by(A.token).title, 'Bun token (BUN b)');
  assert.equal(by(A.token).symbol, 'BUN b');
  assert.equal(by(A.token).grade, undefined, 'a grade that is not A to F is left out');
  assert.deepEqual(by(A.token).flags, ['busy-maker']);
  assert.equal(by(A.token).makerMade, 13);
  assert.deepEqual(by(A.copy).flags, ['copied-name', 'famous-name', 'new-maker']);
  assert.equal(by(A.copy).grade, 'F');
  assert.equal(by(A.pool).title, 'A KoinDX pool share');
  assert.equal(by(A.pool).maker, undefined);
  assert.equal(by(A.named).title, 'A Few Pools pool');
  assert.deepEqual(by(A.named).flags, ['busy-maker']);
  assert.equal(by(A.plain, 'contract').title, 'A contract with code nobody else runs');
  assert.deepEqual(by(A.plain, 'contract').flags, ['new-code']);
  assert.ok(by(A.plain, 'contract').about, 'no block time kept: estimated');
  assert.deepEqual(by(A.plain, 'upgrade').flags, [], 'an upgrade is not flagged for new code');
  assert.equal(by(A.plain, 'upgrade').uploads, 2);
  // The audit names a family when no list names the contract.
  const unnamed = buildNewList({ index, uploads, audit, days: 30 });
  assert.equal(unnamed.items.find((x) => x.address === A.named).title, 'A Few Pools pool');
  // A shorter window and a cap.
  const day = buildNewList({ index, uploads, days: 1 });
  assert.deepEqual(day.items.map((x) => x.address), [A.plain, A.named]);
  assert.equal(buildNewList({ index, uploads, max: 2 }).items.length, 2);
});

test('a damaged list is refused', () => {
  const { index, uploads } = memory();
  const good = buildNewList({ index, uploads, audit, sameNames, grades });
  const bad = (change) => {
    const f = structuredClone(good);
    change(f);
    return validateNewList(f).join(' ');
  };
  assert.match(validateNewList({}).join(), /not a koinos-new-on-chain\/1 file/);
  assert.match(bad((f) => { f.items = 'x'; }), /no items list/);
  assert.match(bad((f) => { f.asOf = 0; }), /no time/);
  assert.match(bad((f) => { f.items[0].kind = 'rug'; }), /bad kind/);
  assert.match(bad((f) => { f.items[0].address = '<img>'; }), /bad address/);
  assert.match(bad((f) => { f.items[0].time = 'today'; }), /bad time/);
  assert.match(bad((f) => { f.items[0].title = '<script>'; }), /bad title/);
  assert.match(bad((f) => { f.items[0].symbol = 'x'.repeat(30); }), /bad symbol/);
  assert.match(bad((f) => { f.items[0].grade = 'E'; }), /bad grade/);
  assert.match(bad((f) => { f.items[0].maker = 'me'; f.items[0].makerMade = 1; }), /bad maker/);
  assert.match(bad((f) => { f.items[0].flags = ['scary']; }), /bad flags/);
});

test('the page: time windows, kinds, warning signs, counts and day groups', () => {
  const { index, uploads } = memory();
  const file = buildNewList({ index, uploads, audit, sameNames, grades });
  assert.equal(pickItems(file, { hours: 24 }).length, 2);
  assert.equal(pickItems(file, { hours: 720 }).length, 6);
  assert.deepEqual(pickItems(file, { hours: 720, kind: 'token' }).map((x) => x.address), [A.copy, A.token]);
  assert.deepEqual(pickItems(file, { hours: 720, warnings: true }).map((x) => x.address), [A.named, A.plain, A.pool, A.copy, A.token]);
  assert.deepEqual(countKinds(pickItems(file, { hours: 720 })), { token: 2, contract: 2, pool: 1, upgrade: 1, warnings: 5 });
  const now = Date.UTC(2026, 11, 7, 12);
  assert.equal(dayLabel(now - 3_600_000, now, { timeZone: 'UTC' }), 'Today');
  assert.equal(dayLabel(now - 86_400_000, now, { timeZone: 'UTC' }), 'Yesterday');
  assert.equal(dayLabel(now - 3 * 86_400_000, now, { timeZone: 'UTC' }), 'Friday, Dec 4');
  const groups = byDay([{ time: now }, { time: now - 1000 }, { time: now - 86_400_000 }], now, { timeZone: 'UTC' });
  assert.deepEqual(groups.map((g) => [g.day, g.items.length]), [['Today', 2], ['Yesterday', 1]]);
  for (const f of Object.values(FLAGS)) assert.ok(f.length < 70, f);
});

test('command line: options, site files read from disk, the repo copy is up to date', () => {
  assert.equal(parseArgs([]).memory, DATA_DIR);
  assert.throws(() => parseArgs(['--what', 'x']), /unknown option/);
  const dir = mkdtempSync(join(tmpdir(), 'new-site-'));
  try {
    const { files, notes } = readSiteFiles(dir);
    assert.ok(Object.values(files).every((f) => f === null));
    assert.equal(notes.length, 5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const { file } = build({ memory: DATA_DIR, site: SITE_DIR });
  const repo = JSON.parse(readFileSync(join(ROOT, 'site/new-on-koinos/new.json'), 'utf8'));
  assert.deepEqual(repo, file, 'run npm run new-on-koinos');
  assert.deepEqual(validateNewList(repo), []);
});

// The email alert on the page, run for real where bash and jq exist (Linux CI): it must pick the right items and
// write a plain issue body.
const tools = ['bash', 'jq'].every((t) => spawnSync(t, ['--version']).status === 0);
test('the email alert on the page picks the last day and writes a plain issue', { skip: !tools && 'needs bash and jq' }, () => {
  const html = readFileSync(join(ROOT, 'site/new-on-koinos/index.html'), 'utf8');
  const unescape = (s) => s.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
  const yaml = unescape(html.match(/<pre id="alert-recipe">([\s\S]*?)<\/pre>/)[1]);
  assert.match(yaml, /permissions:\n {2}issues: write/);
  assert.doesNotMatch(yaml, /uses:/, 'no third-party action');
  const lines = yaml.split('run: |\n')[1].split('\n');
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  const run = lines.map((l) => l.slice(indent)).join('\n');
  const { index, uploads } = memory();
  const list = buildNewList({ index, uploads, audit, sameNames, grades });
  const dir = mkdtempSync(join(tmpdir(), 'new-alert-'));
  try {
    writeFileSync(join(dir, 'list.json'), JSON.stringify(list));
    const script = run
      .replace(/curl -fsS \S+ -o new\.json/, 'cp list.json new.json')
      .replace('$(date +%s) * 1000', `${Math.floor(list.asOf / 1000)} * 1000`)
      .replace('gh issue create', 'echo gh issue create');
    assert.notEqual(script, run);
    const go = (warnings) => spawnSync('bash', ['-e', '-c', script], { cwd: dir, encoding: 'utf8', env: { ...process.env, ONLY_WARNINGS: warnings, GITHUB_REPOSITORY: 'me/alerts' } });
    const all = go('no');
    assert.equal(all.status, 0, all.stderr);
    assert.match(all.stdout, /gh issue create --repo me\/alerts --title New on Koinos: 2 in the last day --body-file body.md/);
    const body = readFileSync(join(dir, 'body.md'), 'utf8').replace(/\r\n/g, '\n'); // jq on Windows writes CRLF; the alert runs on Linux
    assert.match(body, new RegExp(`^- upgrade: A contract with code nobody else runs \\(${A.plain}\\)\n- contract: A Few Pools pool \\(${A.named}\\)\n`));
    assert.match(body, /Details: https:\/\/bawcejawn\.github\.io\/Koinos-Tools\/new-on-koinos\//);
    const risky = go('yes');
    assert.match(risky.stdout, /New on Koinos: 1 in the last day/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
