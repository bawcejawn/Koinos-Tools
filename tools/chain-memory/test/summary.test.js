import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, familyMap, knownLabels, whoMade, latestUploads, lookup, mostUpgraded, newContractsOverTime, parseUploads, summarize, topFamilies } from '../src/summary.js';
import { loadMemory } from '../src/memory.js';

const { index, uploads } = loadMemory();
const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
const labels = knownLabels({ known: read('site/known-contracts/mainnet.json'), tokenList: read('site/token-list/mainnet.json') });
const LIVE_KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const AFP_POOLS = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';

test('parseUploads keeps each line once, oldest first, and skips blank lines', () => {
  const a = '{"contract":"1A","height":5,"tx":"0x1"}';
  const b = '{"contract":"1B","height":2,"tx":"0x2"}';
  assert.deepEqual(parseUploads(`${a}\n\n${b}\n${a}\n`).map((u) => u.height), [2, 5]);
});

test('labels come from our own checked files; the known contracts list wins over the token list', () => {
  assert.match(labels.get(LIVE_KOIN).name, /Koin \(KOIN\), verified token/);
  assert.equal(labels.get(AFP_POOLS)?.source, 'known-contracts');
  const fake = { address: '1Fake', token: { symbol: 'BTC', name: 'Bitcoin', decimals: 8 } };
  assert.match(describe(fake, labels), /calls itself Bitcoin \(BTC\), not on our verified list/);
  assert.match(describe({ address: '1x', token: { symbol: 'KOINDX-LP', name: 'x', decimals: 8 } }), /KoinDX pool share/);
  assert.equal(describe({ address: '1y', token: null }), 'A contract we have no name for yet');
});

test('a blank fingerprint does not crash the lists and is not treated as the same code', () => {
  const koin = index.contracts.find((c) => c.address === LIVE_KOIN);
  const blank = (address) => ({ ...koin, address, codeSha256: null, token: null, uploads: 1 });
  const tiny = { ...index, contracts: [koin, blank('1BlankAaaaaaaaaaaaaaaaaaaaaaaaaa'), blank('1BlankBbbbbbbbbbbbbbbbbbbbbbbbbb'), { ...koin, address: '1BlankCccccccccccccccccccccccccc', codeSha256: '' }] };
  const top = topFamilies(tiny, labels, 10);
  assert.equal(top.length, 1);
  assert.equal(top[0].codeSha256, koin.codeSha256);
  assert.equal(top[0].count, 1);
  assert.equal(familyMap(tiny).has(null), false);
  const facts = summarize(tiny, []);
  assert.equal(facts.missingFingerprints, 3);
  assert.equal(facts.codeFamilies, 1);
  const missed = lookup(tiny, [], '1BlankAaaaaaaaaaaaaaaaaaaaaaaaaa', labels);
  assert.equal(missed.codeKnown, false);
  assert.equal(missed.familySize, 0);
  assert.deepEqual(missed.sameCode, []);
  assert.equal(lookup(index, uploads, LIVE_KOIN, labels).codeKnown, true);
  assert.equal(summarize(index, uploads).missingFingerprints, 0);
});

test('top families are sorted biggest first and show their token symbols', () => {
  const top = topFamilies(index, labels, 4);
  assert.deepEqual(top.map((f) => f.count), [653, 211, 204, 186]);
  assert.ok(top[0].symbols.includes('KOINDX-LP'));
  for (const f of top) assert.match(f.codeSha256, /^[0-9a-f]{64}$/);
});

test('most upgraded and newest uploads', () => {
  const most = mostUpgraded(index, 3);
  assert.equal(most[0].uploads, 135);
  assert.ok(most[1].uploads <= most[0].uploads && most[2].uploads <= most[1].uploads);
  const latest = latestUploads(uploads, 5);
  assert.equal(latest.length, 5);
  assert.ok(latest[0].height >= latest[4].height);
  assert.ok(latest[0].height <= index.scannedTo);
});

test('lookup: a contract, its history, its code family and same-name tokens; null for anything else', () => {
  const koin = lookup(index, uploads, LIVE_KOIN, labels);
  assert.match(koin.what, /verified token/);
  assert.equal(koin.history.length, koin.contract.uploads);
  assert.equal(koin.upgrades, koin.contract.uploads - 1);
  assert.ok(koin.sharedSymbol.includes('15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL'), 'the old genesis KOIN shares the name');
  const lp = index.contracts.find((c) => c.token?.symbol === 'KOINDX-LP');
  const pair = lookup(index, uploads, lp.address, labels);
  assert.ok(pair.familySize > 1 && pair.sameCode.length === 5);
  assert.deepEqual(pair.sharedSymbol, [], 'pool shares all share one symbol by design: not flagged');
  assert.equal(lookup(index, uploads, '1BoatSLRHtKNngkdXEeobR76b53LETtpyT', labels), null);
});

test('new contracts over time: every contract in one bucket, buckets cover block 1 to the end', () => {
  const b = newContractsOverTime(index, 20);
  assert.equal(b.length, 20);
  assert.equal(b[0].from, 1);
  assert.equal(b.at(-1).to, index.scannedTo);
  assert.equal(b.reduce((s, x) => s + x.count, 0), index.contracts.length);
  assert.ok(b.some((x) => x.count === 0), 'the quiet months show as empty bars');
  assert.deepEqual(newContractsOverTime({ scannedTo: 10, contracts: [{ firstUpload: { height: 10 } }, { firstUpload: { height: 1 } }] }, 2).map((x) => x.count), [1, 1]);
});

test('whoMade: the paying wallet and everything else it uploaded or paid for, oldest first', () => {
  const [a, b, c, d] = index.contracts.filter((x) => x.uploads === 1 && x.address !== LIVE_KOIN).slice(10, 14);
  const payer = '1PayerWa11etAddress3333333333333';
  const at = (x) => uploads.find((u) => u.contract === x.address);
  // a and c paid by the same wallet; b paid for itself; d uploaded by a's own key paying.
  const withPayers = uploads.map((u) => {
    if (u.contract === a.address || u.contract === c.address) return { ...u, payer };
    if (u.contract === b.address) return { ...u, payer: b.address };
    if (u.contract === d.address) return { ...u, payer: a.address };
    return u;
  });
  const r = whoMade(index, withPayers, a.address, labels);
  assert.equal(r.payer, payer);
  assert.equal(r.selfPaid, false);
  assert.deepEqual(r.first, { height: at(a).height, tx: at(a).tx });
  assert.deepEqual(r.others.map((o) => o.address).sort(), [c.address, d.address].sort());
  assert.equal(r.others.find((o) => o.address === c.address).how, 'paid');
  assert.ok(r.others.every((o, i) => i === 0 || r.others[i - 1].firstHeight <= o.firstHeight));
  const self = whoMade(index, withPayers, b.address, labels);
  assert.equal(self.selfPaid, true);
  assert.equal(self.total, 0);
  const unknown = whoMade(index, uploads, a.address, labels);
  assert.equal(unknown.payerKnown, false);
  assert.equal(whoMade(index, uploads, '1NotInTheMemory22222222222222222'), null);
  // A busy paying wallet: only the first `limit` are listed, the total is kept.
  const busy = uploads.map((u) => ({ ...u, payer }));
  const many = whoMade(index, busy, a.address, labels, 5);
  assert.equal(many.others.length, 5);
  assert.ok(many.total > 1000);
});

test('items 58, 59: the contract audit names families and lists their functions', async () => {
  const { auditFamilies, namedFamilies } = await import('../src/summary.js');
  const audit = read('site/known-contracts/code-audit.json');
  const families = auditFamilies(audit);
  const named = namedFamilies(index, families);
  assert.equal(named.total, 329);
  assert.equal(named.known + named.likely + named.unknown, 329);
  // Codes put on chain after this scan (contract-audit's later.json) are in the audit but not in the chain memory yet.
  const scanned = new Set(index.contracts.map((c) => c.codeSha256));
  assert.equal(named.known, audit.families.filter((f) => f.confidence === 'known' && scanned.has(f.codeSha256)).length);
  // Our own lists win over an audit name; audit "known" names label their addresses.
  const withAudit = knownLabels({ known: read('site/known-contracts/mainnet.json'), tokenList: read('site/token-list/mainnet.json'), audit });
  assert.match(withAudit.get(LIVE_KOIN).name, /verified token/);
  const veive = audit.families.find((f) => f.name === 'Veive smart account 1.1.1');
  assert.equal(withAudit.get(veive.addresses[5]).source, 'code-audit');
  assert.ok(!audit.families.filter((f) => f.confidence !== 'known').some((f) => withAudit.get(f.addresses[0])?.source === 'code-audit'), 'likely names never become labels');
  // A lookup carries its family; an ABI path that is not abis/<sha>.json is dropped.
  const found = lookup(index, uploads, veive.addresses[0], withAudit, families);
  assert.equal(found.family.name, veive.name);
  assert.ok(found.family.methods.length > 0);
  const bad = auditFamilies({ families: [{ ...veive, abi: '../../etc/passwd' }] });
  assert.equal(bad.get(veive.codeSha256).abi, null);
  assert.equal(topFamilies(index, withAudit, 1, families)[0].family.confidence, 'likely', 'the biggest family is the KoinDX pool shares, named from their functions');
});

test('how long ago a block was made, in words, never without "about"', async () => {
  const { blockAge } = await import('../src/summary.js');
  const index = { scannedTo: 10_000_000, generatedAt: '2026-12-06T00:00:00Z' };
  const now = Date.parse('2026-12-06T00:00:00Z');
  const back = (days) => 10_000_000 - days * 28_800;
  assert.equal(blockAge(index, back(0), now), 'about a day');
  assert.equal(blockAge(index, back(30), now), 'about 30 days');
  assert.equal(blockAge(index, back(300), now), 'about 10 months');
  assert.equal(blockAge({ ...index, scannedTo: 40_000_000 }, 40_000_000 - 913 * 28_800, now), 'about 2.5 years');
  assert.equal(blockAge(index, back(30), now + 10 * 86_400_000), 'about 40 days', 'counts on from the day it was read');
  assert.equal(blockAge({ scannedTo: 5 }, 1, now), '');
  assert.equal(blockAge(index, 10_000_001, now), '');
});
