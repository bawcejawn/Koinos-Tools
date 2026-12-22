// New on Koinos: the list builder, its check, what the page does with it, the command line, and the email alert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldUpgrades, warningsOf,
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
  assert.equal(by(A.plain, 'contract').title, 'Unnamed contract: we don\'t know what it does yet');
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
  assert.deepEqual(pickItems(file, { hours: 720, warnings: true }).map((x) => x.address), [A.plain, A.pool, A.copy]);
  assert.deepEqual(countKinds(pickItems(file, { hours: 720 })), { token: 2, contract: 2, pool: 1, upgrade: 1, warnings: 3 });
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

// The old email alert ran on a timer in the person's own GitHub account. GitHub does not allow that kind of job
// (Carl's account was closed for it, 2026-12-10), so the page offers no such recipe, only the RSS feed.
test('many uploads of one contract on one day are one card; other days, contracts and kinds stay', () => {
  const day = new Date(2026, 11, 6, 12).getTime();
  const up = (address, time, uploads) => ({ kind: 'upgrade', address, time, uploads });
  const list = [up('a', day, 9), up('a', day - 1000, 9), up('b', day - 2000, 2), up('a', day - 3000, 9), up('a', day - 86_400_000, 9), { kind: 'token', address: 'a', time: day - 86_400_000 }];
  const out = foldUpgrades(list);
  assert.deepEqual(out.map((x) => [x.kind, x.address, x.more ?? 0]), [['upgrade', 'a', 2], ['upgrade', 'b', 0], ['upgrade', 'a', 0], ['token', 'a', 0]]);
  assert.equal(list[0].more, undefined, 'the file\'s own items are not changed');
});

test('the page offers no GitHub timer recipe, only the RSS feed (2026-12-10)', () => {
  const html = readFileSync(join(ROOT, 'site/new-on-koinos/index.html'), 'utf8');
  assert.doesNotMatch(html, /alert-recipe|\.github\/workflows|cron:|schedule:/);
  assert.match(html, /There are no email alerts/);
  assert.match(html, /<a href="feed\.xml">the RSS feed<\/a>/);
});

test('two contracts whose code could not be read are not "the same code"', () => {
  const { index, uploads } = memory();
  const blank = { ...index, contracts: index.contracts.map((c) => ({ ...c, codeSha256: null })) };
  const file = buildNewList({ index: blank, uploads, days: 30 });
  assert.deepEqual(validateNewList(file), []);
  assert.ok(file.items.length > 1);
  assert.ok(file.items.every((i) => i.sameCode === 0 && !i.flags.includes('new-code')));
  assert.ok(file.items.some((i) => i.title === 'Unnamed contract (code not read yet)'));
});

test('a maker with many contracts is a fact, not a warning; the same thing made again that day is one card', () => {
  const now = Date.UTC(2026, 11, 22, 12);
  const x = (address, over = {}) => ({ kind: 'contract', address, time: now, title: 'Veive smart account 2.0.0', maker: 'M', makerMade: 41, code: '0123456789abcdef', flags: ['busy-maker'], ...over });
  assert.deepEqual(warningsOf(x('a')), []);
  const file = { asOf: now, items: [x('a'), x('b'), x('c', { flags: ['busy-maker', 'new-code'] }), x('d', { maker: 'N' }), x('e', { time: now - 86_400_000 })] };
  assert.deepEqual(pickItems(file, { warnings: true }).map((i) => i.address), ['c']);
  const cards = foldUpgrades(file.items);
  assert.deepEqual(cards.map((i) => [i.address, i.also]), [['a', ['b']], ['c', undefined], ['d', undefined], ['e', undefined]], 'a warning keeps its own card');
  assert.equal(countKinds(cards).warnings, 1);
  const odd = (address, over) => x(address, { title: 'Unnamed contract', flags: ['new-code'], ...over });
  assert.equal(foldUpgrades([odd('f', { code: 'aaaaaaaaaaaaaaaa' }), odd('g', { code: 'bbbbbbbbbbbbbbbb' })]).length, 2, 'two unknown programs with one title are two cards, each with its warning');
  assert.equal(foldUpgrades([odd('f', { code: undefined }), odd('g', { code: undefined })]).length, 2, 'code unknown (an older list): never folded');
  assert.equal(file.items[0].also, undefined, 'the list itself is not changed');
});
