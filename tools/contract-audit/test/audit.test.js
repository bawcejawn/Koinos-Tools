import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { abiEntryPoints, abiMethods, auditFamily, ABI_DIR, SITE_FILE, buildAudit, laterFamily, loadLater, loadNotes, repowerFamily, stillLater, withLater } from '../src/audit.js';
import { describeFamily, familyOf, indexAudit, mintsByClaims, mintsOnce, neverUpgrades, noTaxes, validateAudit } from '../src/lookup.js';
import { FACTS, NO_AUTHORIZE, POWERS, levelOf, powersOf } from '../src/powers.js';
import { buildName, loadLists, namesFromLists } from '../src/names.js';
import { loadMemory } from '../../chain-memory/src/memory.js';
import { look } from '../../token-list/src/token-list.js';

const nm = (p) => readFileSync(new URL(`../../../node_modules/${p}`, import.meta.url));
const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
const audit = JSON.parse(readFileSync(SITE_FILE, 'utf8'));
const memory = loadMemory();
const TOKEN = nm('@koinosbox/contracts/assembly/token/release/token.wasm');
const SHA = 'a'.repeat(64);

test('powers: mint only counts for tokens; system contracts change only by governance', () => {
  const t = powersOf({ methods: ['mint', 'transfer'], isToken: true });
  assert.deepEqual(t.powers.map((p) => p.id), ['mint', 'key-upgrade']);
  assert.equal(levelOf(t), 'watch');
  const n = powersOf({ methods: ['mint'], isToken: false });
  assert.deepEqual(n.powers.map((p) => p.id), ['key-upgrade']);
  assert.equal(levelOf(n), 'note');
  const s = powersOf({ methods: ['mint'], isToken: true, system: true, switches: { authorizesCallContract: true } });
  assert.deepEqual(s.powers.map((p) => p.id), ['mint', 'system-upgrade']);
  const w = powersOf({ methods: [], switches: { authorizesUploadContract: true, authorizesCallContract: true }, upgraded: 2, members: 3 });
  assert.deepEqual(w.powers.map((p) => p.id), ['self-upgrade', 'smart-wallet', 'upgraded']);
  assert.equal(levelOf(w), 'note', 'deciding its own upgrades is how Koinos locks code too: worth knowing, not a warning');
  const pair = powersOf({ methods: ['mint', 'burn'], isToken: true, kind: 'pair' });
  assert.equal(levelOf(pair), 'note', 'a pool making shares is normal');
  assert.match(powersOf({ methods: ['mint'], isToken: true, kind: 'nft' }).powers[0].words, /NFTs/);
  assert.equal(levelOf({ powers: [], hidden: ['x'] }), 'watch');
  assert.equal(levelOf({ powers: [], unnamed: 2 }), 'watch', 'functions nobody can name are worth a look');
  assert.equal(levelOf({ powers: [], readable: false }), 'unknown', 'never "fine" when nothing could be read');
  assert.deepEqual(powersOf({ texts: ['owner has not authorized mint', 'not authorized by governance'] }).guards, ['owner', 'governance']);
  for (const p of POWERS) assert.ok(p.words.endsWith('.') && p.names.length, p.id);
});

test('ABI helpers read method names and any entry point numbers, and ignore junk', () => {
  const abi = JSON.stringify({ methods: { transfer: { 'entry-point': 0x27f576ca }, hook: { entry_point: '0x531d5d4e' }, 'bad name!': {} } });
  assert.deepEqual(abiMethods(abi), ['hook', 'transfer']);
  assert.deepEqual([...abiEntryPoints(abi)], [['transfer', 0x27f576ca], ['hook', 0x531d5d4e]]);
  assert.equal(abiMethods('not json'), null);
  assert.equal(abiMethods(null), null);
});

test('a family: functions the ABI leaves out are hidden; a self-approving contract\'s other compares are checks, but watch powers stay hidden', async () => {
  const contracts = [{ address: '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz', uploads: 1, token: { symbol: 'TT' } }];
  const names = new Map(['transfer', 'mint', 'balance_of', 'decimals', 'authorize', 'approve'].map((n) => [n, []]));
  const fetched = { abi: JSON.stringify({ methods: { transfer: {}, balance_of: {}, decimals: {} } }) };
  const f = await auditFamily({ codeSha256: SHA, contracts, fetched, wasm: TOKEN, names });
  assert.deepEqual(f.hidden, ['approve', 'mint']);
  assert.equal(f.level, 'watch');
  assert.equal(f.kind, 'token');
  assert.equal(f.confidence, 'likely');
  assert.ok(f.powers.some((p) => p.id === 'mint'));
  const g = await auditFamily({ codeSha256: SHA, contracts, fetched: { ...fetched, authorizesCallContract: true }, wasm: TOKEN, names });
  assert.deepEqual(g.hidden, ['mint'], 'mint is never explained away as a check');
  assert.deepEqual(g.checks, ['approve']);
  assert.ok(!g.methods.includes('approve'), 'checks are not counted as functions or powers');
  const unread = await auditFamily({ codeSha256: SHA, contracts, names, note: { name: 'Named', kind: 'token', source: { name: 's', url: 'https://example.org' } } });
  assert.equal(unread.codeRead, false);
  assert.equal(unread.confidence, 'known');
  assert.equal(describeFamily(unread).level, 'unknown');
});

test('a name found by address on a shared code reads "Same code as ..."', async () => {
  const contracts = [{ address: '1a', uploads: 1 }, { address: '1b', uploads: 1 }];
  const f = await auditFamily({ codeSha256: SHA, contracts, names: [], note: { byAddress: '1a', name: 'KCT token', kind: 'token' } });
  assert.equal(f.name, 'Same code as KCT token (2 contracts)');
  assert.equal(f.byAddress, undefined);
});

test('published build names skip generic file names', () => {
  assert.equal(buildName({ source: 'github', where: 'o/r', version: 'abc', file: 'contracts/prebuilt/token/contract.wasm' }), 'token (o/r)');
  assert.equal(buildName({ source: 'npm', where: '@veive-io/account-as', version: '2.0.0', file: 'dist/release/Account.wasm' }), 'Account 2.0.0 (@veive-io/account-as)');
});

test('names come from our own lists first: notes, verified source, templates, then lists by address', () => {
  const names = namesFromLists({ index: memory.index, lists: loadLists(), notes: new Map(), builds: [] });
  const koin = memory.index.contracts.find((c) => c.address === '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK').codeSha256;
  assert.equal(names.get(koin).name, 'KOIN system token (until December 2026)');
  assert.equal(names.get(koin).kind, 'system', 'the watch list fills in the kind the source record left out');
  const kc = read('site/token-list/mainnet.json').codeTemplates.find((t) => t.name === 'KoinCity token template');
  assert.equal(names.get(kc.codeSha256).name, 'KoinCity token template');
});

test('the saved code audit is valid, and covers every contract in chain memory exactly once', () => {
  assert.deepEqual(validateAudit(audit), []);
  assert.equal(audit.chainId, memory.index.chainId);
  assert.equal(audit.scannedTo, memory.index.scannedTo);
  const index = indexAudit(audit);
  // Contracts newer than the last whole-chain read are added by hand from code we built (data/later.json).
  const later = stillLater(loadLater(), memory.index);
  // One upgraded since (seenAt) has left the family of its old code.
  const moved = new Map(later.flatMap((f) => f.addresses.map((a) => [a, f.codeSha256])));
  const still = memory.index.contracts.filter((c) => !moved.has(c.address));
  assert.equal(index.byAddress.size, still.length + moved.size);
  for (const c of memory.index.contracts) assert.equal(index.byAddress.get(c.address).codeSha256, moved.get(c.address) ?? c.codeSha256, c.address);
  assert.equal(audit.families.length, new Set(still.map((c) => c.codeSha256)).size + later.length);
  for (const f of later) assert.deepEqual(index.bySha.get(f.codeSha256)?.addresses, f.addresses, f.name);
  for (const f of audit.families) {
    if (f.abi) assert.ok(existsSync(join(ABI_DIR, '..', f.abi)), f.abi);
    if (f.confidence === 'known') assert.ok(f.source?.length, `${f.name}: a known name needs a source`);
  }
  // Most codes have been read (a few uploads the public node could not give are named from our lists).
  assert.ok(audit.families.filter((f) => f.codeRead).length >= 300);
});

test('validateAudit catches damaged files', () => {
  const ok = structuredClone(audit);
  assert.deepEqual(validateAudit(ok), []);
  const bad = structuredClone(audit);
  bad.families[0].kind = 'rocket';
  bad.families[1].addresses.push(bad.families[0].addresses[0]);
  bad.families[2].source = [{ url: 'javascript:alert(1)' }];
  bad.families[3].methods = ['<img src=x>'];
  const p = validateAudit(bad).join('\n');
  assert.match(p, /unknown kind/);
  assert.match(p, /members and addresses differ/);
  assert.match(p, /not https/);
  assert.match(p, /bad methods/);
  assert.deepEqual(validateAudit({ standard: 'x' }), ['wrong standard', 'no families']);
});

test('hand-written notes name real families and link to their source', () => {
  const notes = read('tools/contract-audit/data/notes.json').families;
  const shas = new Set([...memory.index.contracts, ...loadLater()].map((c) => c.codeSha256));
  for (const [sha, n] of Object.entries(notes)) {
    assert.ok(shas.has(sha), `${sha} is not in chain memory or later.json`);
    assert.match(n.source.url, /^https:\/\//);
    assert.ok(n.name.length <= 60 && n.summary.length <= 300);
  }
});

test('lookups: by address, by fingerprint read now, and plain lines', () => {
  const index = indexAudit(audit);
  const live = familyOf(index, { address: '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz' });
  assert.equal(live.name, 'Koinos Nicknames');
  assert.equal(familyOf(index, { address: '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz', codeSha256: SHA }), null, 'new code: no stale answer');
  const d = describeFamily(live);
  assert.ok(d.lines[0].startsWith('Koinos Nicknames'));
  assert.ok(d.lines.some((l) => /owner/i.test(l)));
});

test('feeds the token list: every token whose name reads like a verified token is listed or a known look-alike', () => {
  const list = read('site/token-list/mainnet.json');
  const listed = new Set([...list.tokens.map((t) => t.address), ...list.lookalikes.map((l) => l.address)]);
  const verified = new Map(list.tokens.filter((t) => (t.chain ?? 'koinos') === 'koinos' && (t.tier ?? 'verified') === 'verified').map((t) => [look(t.symbol), t]));
  const missing = memory.index.contracts.filter((c) => c.token && c.token.symbol !== 'KOINDX-LP' && verified.has(look(c.token.symbol)) && !listed.has(c.address));
  assert.deepEqual(missing.map((c) => `${c.address} ${c.token.symbol}`), []);
});

test('feeds the ABI registry: every function a registry ABI lists is one the code really answers', () => {
  const registry = read('site/abi-registry/registry.json');
  const index = indexAudit(audit);
  let checked = 0;
  for (const c of registry.contracts) {
    const f = familyOf(index, { address: c.address });
    if (!f?.codeRead) continue;
    const abi = read(`site/abi-registry/abis/${c.abi}.json`);
    assert.deepEqual(Object.keys(abi.methods).filter((m) => !f.methods.includes(m)), [], c.name);
    checked += 1;
  }
  assert.ok(checked >= 5);
});

test('buildAudit without code still names every family and stays valid', async () => {
  const a = await buildAudit({ memory, later: [], date: '2026-01-01' });
  assert.deepEqual(validateAudit(a), []);
  assert.ok(a.families.every((f) => f.codeRead === false));
});

test('review: an ABI may only give entry point numbers for its own code', async () => {
  // A poisoned ABI elsewhere says mint = transfer's number. Only that family's own ABI may do that.
  const contracts = [{ address: '1a', uploads: 1, token: { symbol: 'TT' } }];
  const names = new Map(['transfer', 'balance_of', 'decimals', 'pause'].map((n) => [n, []]));
  const plain = await auditFamily({ codeSha256: SHA, contracts, fetched: { abi: '{"methods":{"transfer":{}}}' }, wasm: TOKEN, names });
  assert.ok(!plain.methods.includes('pause'));
  const own = await auditFamily({ codeSha256: SHA, contracts, fetched: { abi: JSON.stringify({ methods: { pause: { 'entry-point': 0x27f576ca } } }) }, wasm: TOKEN, names });
  assert.ok(own.methods.includes('pause'), 'its own ABI is believed for its own code');
  const a = await buildAudit({ memory, later: [], date: '2026-01-01' });
  assert.ok(a.families.every((f) => !f.codeRead));
});

test('review: powers listed in the ABI count even when the reader misses them; no readable function means unknown', async () => {
  const contracts = [{ address: '1a', uploads: 1 }];
  const f = await auditFamily({ codeSha256: SHA, contracts, fetched: { abi: JSON.stringify({ methods: { transfer: {}, pause: {} } }) }, wasm: TOKEN, names: ['transfer', 'pause', 'balance_of'] });
  assert.ok(f.powers.some((p) => p.id === 'pause'));
  assert.equal(f.level, 'watch');
  const empty = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
  const u = await auditFamily({ codeSha256: SHA, contracts, fetched: { abi: '{"methods":{"get_page":{}}}' }, wasm: empty, names: ['get_page'] });
  assert.equal(u.level, 'unknown');
  assert.match(describeFamily(u).lines.join(' '), /could not read which functions/);
  const broken = await auditFamily({ codeSha256: SHA, contracts, fetched: { abi: null }, wasm: Buffer.from('nope'), names: [] });
  assert.equal(broken.codeRead, false, 'a code that cannot be parsed is skipped, not fatal');
});

test('review: a token that only calls itself KOINDX-LP is not a pool share', async () => {
  const contracts = [{ address: '1a', uploads: 1, token: { symbol: 'KOINDX-LP' } }];
  const f = await auditFamily({ codeSha256: SHA, contracts, fetched: { abi: null }, wasm: TOKEN, names: ['transfer', 'balance_of', 'decimals', 'mint'] });
  assert.equal(f.kind, 'token');
  assert.equal(f.powers.find((p) => p.id === 'mint').level, 'watch');
  const real = audit.families.find((x) => x.codeSha256.startsWith('a3ca71ad'));
  assert.equal(real.kind, 'pair');
});

test('review: a name a list gave an address never fits a copy of that code elsewhere', async () => {
  const { trustedName } = await import('../src/lookup.js');
  const fam = { confidence: 'known', namedBy: 'address', name: 'vUSDT token', addresses: ['12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh'] };
  assert.equal(trustedName(fam, '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh'), 'vUSDT token');
  assert.equal(trustedName(fam, '1CopyCopyCopyCopyCopyCopyCopyCopy'), null);
  assert.equal(trustedName({ ...fam, namedBy: 'code' }, '1CopyCopyCopyCopyCopyCopyCopyCopy'), 'vUSDT token');
  assert.equal(trustedName({ ...fam, confidence: 'likely', namedBy: 'code' }, 'x'), null);
  const usdt = audit.families.find((f) => f.addresses.includes('12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh'));
  assert.equal(usdt.namedBy, 'address');
});

test('review: a build in any GitHub repo is only "same code as", never a known name; npm and trusted owners are', () => {
  const idx = { contracts: [{ address: '1a', codeSha256: SHA }] };
  const lists = { sourceIndex: { records: [] }, watchlist: { contracts: [] }, knownContracts: { contracts: [] }, tokenList: { tokens: [], codeTemplates: [] } };
  const anyRepo = namesFromLists({ index: idx, lists, builds: [{ codeSha256: SHA, source: 'github', where: 'stranger/koinos-safe-token', version: 'v1', file: 'Official.wasm', url: 'https://github.com/x' }] });
  assert.equal(anyRepo.get(SHA).confidence, 'likely');
  assert.match(anyRepo.get(SHA).name, /^Same code as a build in stranger\/koinos-safe-token/);
  const core = namesFromLists({ index: idx, lists, builds: [{ codeSha256: SHA, source: 'github', where: 'koinos/koinos-contracts-as', version: 'abc', file: 'koin.wasm', url: 'https://github.com/x' }] });
  assert.equal(core.get(SHA).confidence, undefined, 'known');
});

// Carl, 2026-12-10: KoinCity tokens were sealed at launch. Read by hand from UP's wasm (docs/research/koincity-token-template.md).
const KOINCITY = 'ad3776a10baeca82b244292daef4217fc09071e1faa920838f1d979c9ea223dc';

test('no authorize function: when the chain must ask the code before an upload and the code has none, nobody can replace it', () => {
  const sw = { authorizesUploadContract: true, authorizesCallContract: true };
  const sealed = powersOf({ methods: ['transfer', 'balance_of'], answered: ['transfer', 'balance_of'], switches: sw });
  assert.deepEqual(sealed.powers.map((p) => p.id), ['no-upgrade', 'smart-wallet']);
  assert.equal(sealed.powers[0].words, NO_AUTHORIZE);
  const decides = powersOf({ methods: ['transfer', 'authorize'], answered: ['transfer', 'authorize'], switches: sw });
  assert.equal(decides.powers[0].id, 'self-upgrade', 'an authorize function can say yes');
  assert.equal(powersOf({ methods: [], answered: [], switches: sw }).powers[0].id, 'self-upgrade', 'nothing read is not "no authorize"');
  assert.equal(powersOf({ methods: ['transfer'], switches: sw }).powers[0].id, 'self-upgrade', 'without the code\'s own list, no claim');
  assert.equal(powersOf({ methods: ['transfer'], answered: ['transfer'], switches: {} }).powers[0].id, 'key-upgrade', 'switch off: its key decides');
});

test('hand-checked facts: a mint that works once is a note, not a warning; details set once', () => {
  const facts = { mint: 'once', info: 'once', taxes: 'none', upgrade: 'never' };
  const r = powersOf({ methods: ['mint', 'set_info', 'transfer'], answered: ['mint', 'set_info', 'transfer', 'authorize'], isToken: true, switches: { authorizesUploadContract: true }, facts });
  assert.deepEqual(r.powers.map((p) => [p.id, p.level]), [['mint', 'note'], ['metadata', 'note'], ['no-upgrade', 'note']]);
  assert.match(r.powers[0].words, /once, at launch/);
  assert.equal(levelOf(r), 'note');
  for (const [k, v] of Object.entries(facts)) assert.ok(FACTS[k].includes(v), k);
});

test('the KoinCity token template (UP and 200+ tokens): sealed, minted once, no tax, in the notes and the audit file', () => {
  const note = loadNotes().get(KOINCITY);
  assert.deepEqual(note.facts, { mint: 'once', info: 'once', taxes: 'none', upgrade: 'never' });
  assert.match(note.source.url, /docs\/research\/koincity-token-template\.md$/);
  assert.ok(existsSync(new URL('../../../docs/research/koincity-token-template.md', import.meta.url)), 'the proof is in the repo');
  const f = audit.families.find((x) => x.codeSha256 === KOINCITY);
  assert.ok(f.members >= 200);
  assert.ok(mintsOnce(f) && noTaxes(f) && neverUpgrades(f));
  assert.equal(f.level, 'note');
  assert.ok(!f.powers.some((p) => p.id === 'self-upgrade'));
  assert.ok(!f.methods.includes('authorize'), 'its code answers no authorize');
  assert.equal(f.upgraded, 0, 'and none of its contracts was ever upgraded');
  assert.ok(describeFamily(f).lines.includes(NO_AUTHORIZE));
});

test('repower: the file is what the power rules make from what each family holds (run `npm run contract-audit -- repower`)', () => {
  const notes = namesFromLists({ index: memory.index, lists: loadLists(), notes: loadNotes(), builds: [] });
  for (const f of audit.families) {
    const again = repowerFamily(f, notes.get(f.codeSha256) ?? null);
    assert.deepEqual(again.powers, f.powers, f.name);
    assert.equal(again.level, f.level, f.name);
  }
  // Every family that must ask its own code before an upload and answers no authorize says so.
  for (const f of audit.families.filter((x) => x.codeRead && x.switches?.authorizesUploadContract && x.methods?.length && !x.methods.includes('authorize'))) {
    assert.ok(neverUpgrades(f), f.name);
  }
  const bad = structuredClone(audit);
  bad.families[0].facts = { mint: 'twice' };
  assert.match(validateAudit(bad).join('\n'), /bad facts/);
});

test('BUN and FLOUR: sealed, and coins only from airdrop claims (read by hand, same fingerprint when built)', () => {
  const index = indexAudit(audit);
  for (const symbol of ['BUN', 'FLOUR']) {
    const f = loadLater().find((x) => x.symbols.includes(symbol));
    const shown = index.bySha.get(f.codeSha256);
    assert.ok(neverUpgrades(shown) && mintsByClaims(shown), symbol);
    assert.equal(shown.level, 'note');
    assert.match(shown.powers.find((p) => p.id === 'mint').words, /Nobody can mint at will/);
    assert.match(shown.powers.find((p) => p.id === 'no-upgrade').words, /always says no/);
    assert.equal(noTaxes(shown), symbol === 'BUN', 'FLOUR takes a tax');
  }
});

test('a later family leaves once chain memory holds its code or its address', () => {
  const later = loadLater();
  const [a, b] = later;
  assert.equal(stillLater(later, { contracts: [] }).length, later.length);
  assert.deepEqual(stillLater([a, b], { contracts: [{ address: 'x', codeSha256: a.codeSha256 }] }), [b]);
  assert.deepEqual(stillLater([a, b], { contracts: [{ address: b.addresses[0], codeSha256: 'other' }] }), [a]);
});

test('an upgrade read after the last whole-chain read moves the address to its new code, until memory catches up', async () => {
  const up = { codeSha256: 'b'.repeat(64), addresses: ['x'], members: 1, seenAt: 100 };
  const old = { codeSha256: 'a'.repeat(64), addresses: ['x', 'y'], members: 2 };
  const known = (scannedTo) => ({ scannedTo, contracts: [{ address: 'x', codeSha256: old.codeSha256 }] });
  assert.deepEqual(stillLater([up], known(99)), [up]);
  assert.deepEqual(stillLater([up], known(100)), [], 'memory has read that block: its own record wins');
  assert.deepEqual(withLater([old], [up]).map((f) => [f.codeSha256[0], f.addresses, f.members]), [['a', ['y'], 1], ['b', ['x'], 1]]);
  assert.deepEqual(withLater([{ ...old, addresses: ['x'], members: 1 }], [up]), [up], 'code nobody runs any more leaves');
  // add asks for the block, so an upgrade is never mixed up with an old read.
  const wasm = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
  const sha = createHash('sha256').update(wasm).digest('hex');
  const args = { wasm, abi: '{}', tokenList: { tokens: [] }, note: null, memory: known(99),
    sourceIndex: { records: [{ codeSha256: sha, deployments: [{ network: 'mainnet', address: 'x' }] }] },
    watchlist: { contracts: [{ address: 'x', known: { codeSha256: sha, flags: {} } }] } };
  await assert.rejects(laterFamily(args), /--at <block>/);
  await assert.rejects(laterFamily({ ...args, seenAt: 99 }), /--at <block>/);
  assert.equal((await laterFamily({ ...args, seenAt: 100 })).seenAt, 100);
});

test('add refuses code without a source record, and an address the watch list does not hold with that code', async () => {
  const wasm = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
  const sha = createHash('sha256').update(wasm).digest('hex');
  const base = { wasm, abi: '{}', tokenList: { tokens: [] }, note: null };
  await assert.rejects(laterFamily({ ...base, sourceIndex: { records: [] }, watchlist: { contracts: [] } }), /no source verification record/);
  const sourceIndex = { records: [{ codeSha256: sha, deployments: [{ network: 'mainnet', address: '1abc' }] }] };
  await assert.rejects(laterFamily({ ...base, sourceIndex, watchlist: { contracts: [] } }), /watch list/);
  await assert.rejects(laterFamily({ ...base, sourceIndex, watchlist: { contracts: [{ address: '1abc', known: { codeSha256: 'f'.repeat(64) } }] } }), /watch list/);
});

test('contracts whose fingerprint could not be read are in no family, and never stop the audit', async () => {
  const blank = { ...memory, index: { ...memory.index, contracts: memory.index.contracts.map((c, i) => (i % 3 ? c : { ...c, codeSha256: null })) } };
  const a = await buildAudit({ memory: blank, later: [], date: '2026-01-01' });
  assert.ok(a.families.length > 0 && a.families.every((f) => /^[0-9a-f]{64}$/.test(f.codeSha256)));
});
