import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  ALTERNATES, SPEC_VERSION, announcementText, canonicalize, checkAnnouncement, checkIds, draw, hashEntries, officialRulesText, parseEntries, pickIndex,
  resultText, seedText, startHeight, streamWord,
} from '../src/draw.js';

// Published test vectors of the WinFairly v1 reference code (draw/test.js there): same inputs, same outputs.
const BLOCK_IDS = ['a', 'b', 'c', 'd', 'e'].map((c, i) => `0x1220${c.repeat(62)}0${i + 1}`);
const FIVE = ['erin', 'alice', 'dave', 'carol', 'bob'];
const FIVE_HASH = '772e62f2c1ae2609e508d7168a41ad1398189960ebee4991b9443f15fd4fda22';
const FIVE_SEED_HEX = 'e67776a6baeefda2fe9af69f5415d0adf678c41f9a9c9703777bc9bd699db644';
const THREE_HASH = '54e7fd617a3c08ae396cadd191b9e16db655b8c9e0832d35902f7d351b8cd191';
const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

test('the entry list is sorted, one per line, and fingerprinted like WinFairly v1', async () => {
  assert.equal(canonicalize(['carol', 'alice', 'bob']), 'alice\nbob\ncarol\n');
  assert.equal((await hashEntries(['alice', 'bob', 'carol'])).hashHex, THREE_HASH);
  assert.equal((await hashEntries(['carol', 'bob', 'alice'])).hashHex, THREE_HASH, 'order does not matter');
  assert.equal(sha('alice\nbob\ncarol\n'), THREE_HASH, 'checked by a second SHA-256');
  assert.equal((await hashEntries(FIVE)).hashHex, FIVE_HASH);
  // UTF-16 order: capitals before small letters, and "Alice" and "alice" are two entries
  assert.equal(canonicalize(['b', 'B', 'a', 'A']), 'A\nB\na\nb\n');
  assert.equal((await hashEntries(['é', 'z'])).hashHex, sha('z\né\n'));
});

test('bad lists are refused in plain words', () => {
  assert.throws(() => checkIds([]), /empty/);
  assert.throws(() => checkIds(['a', 'a']), /Duplicate entries: a/);
  assert.throws(() => checkIds(['a\nb']), /newline/);
  assert.throws(() => checkIds(['a\rb']), /newline/);
  assert.throws(() => checkIds(['ok', '']), /empty/);
  assert.throws(() => checkIds(['x'.repeat(201)]), /longer/);
  assert.throws(() => parseEntries('\n \n'), /empty/);
  assert.deepEqual(parseEntries('  alice \r\n\r\nbob\n\ncarol'), ['alice', 'bob', 'carol'], 'Windows line ends, blank lines and spaces');
  assert.throws(() => parseEntries('alice\nbob\nalice\n'), /each ticket its own name/);
});

test('the WinFairly v1 vectors: seeds, winners and alternates', async () => {
  const r = await draw({ ids: FIVE, blockIds: BLOCK_IDS });
  assert.equal(r.hashHex, FIVE_HASH);
  assert.equal(r.seedHex, FIVE_SEED_HEX);
  assert.equal(sha(seedText(FIVE_HASH, BLOCK_IDS)), FIVE_SEED_HEX);
  assert.deepEqual([r.winners, r.alternates], [['erin'], ['dave', 'carol']]);
  assert.equal(seedText(FIVE_HASH, BLOCK_IDS), `${SPEC_VERSION}\nentry_list_hash:${FIVE_HASH}\nblock_ids:\n${BLOCK_IDS.join('\n')}\n`);
  const cases = [
    [['only-one'], '6998f6640ab5045e4f409991f78095bff4a93ae569590d34961f3dcb88d02fb7', '007febf6498da01f3d86d604e98e136ca9e2e3587dc2f17b4f4af5ffa0f35695', ['only-one']],
    [['zeta', 'alpha'], 'daa047570b6bf12f5d81d0c6243be13ef91f29b53612002fdf0cb88b816306bd', '8455b3cef19681e1df3ad19401e1c55bb6c891af60626f7ee5b6323dbc2bae4d', ['zeta', 'alpha']],
    [['m', 'a', 'k'], '6614dd9c54fdb94637e3568e0738cc976fcebe65dc798d3ea8fb352df054410e', '8509a1abb7874cbc4ff280a64731ef9ae7dc89374517dbc358e6a3711c8affcd', ['k', 'a', 'm']],
  ];
  for (const [ids, hash, seed, picks] of cases) {
    const x = await draw({ ids, blockIds: BLOCK_IDS });
    assert.deepEqual([x.hashHex, x.seedHex, x.picks], [hash, seed, picks], ids.join());
  }
  assert.deepEqual((await draw({ ids: ['only-one'], blockIds: BLOCK_IDS })).alternates, []);
});

test('the published fingerprint must match: a swapped or edited list is refused', async () => {
  assert.equal((await draw({ ids: [...FIVE].reverse(), blockIds: BLOCK_IDS, publishedHash: FIVE_HASH })).winners[0], 'erin');
  assert.equal((await draw({ ids: FIVE, blockIds: BLOCK_IDS, publishedHash: FIVE_HASH.toUpperCase() })).winners[0], 'erin');
  await assert.rejects(draw({ ids: [...FIVE.slice(1), 'erin2'], blockIds: BLOCK_IDS, publishedHash: FIVE_HASH }), /does not match/);
  await assert.rejects(draw({ ids: FIVE, blockIds: BLOCK_IDS.slice(0, 4) }), /exactly 5/);
  await assert.rejects(draw({ ids: FIVE, blockIds: [...BLOCK_IDS, BLOCK_IDS[0]] }), /exactly 5/);
  await assert.rejects(draw({ ids: FIVE, blockIds: ['nope', ...BLOCK_IDS.slice(1)] }), /0x/);
  await assert.rejects(draw({ ids: FIVE, blockIds: BLOCK_IDS, winners: 0 }), /1 to 100/);
  await assert.rejects(draw({ ids: FIVE, blockIds: BLOCK_IDS, winners: 101 }), /1 to 100/);
});

test('more winners go on along the same stream: the first pick is still the WinFairly winner', async () => {
  const ids = Array.from({ length: 50 }, (_, i) => `entry-${i}`);
  const one = await draw({ ids, blockIds: BLOCK_IDS });
  const five = await draw({ ids, blockIds: BLOCK_IDS, winners: 5 });
  assert.equal(five.winners[0], one.winners[0]);
  assert.deepEqual(five.picks.slice(0, 3), one.picks);
  assert.equal(five.winners.length, 5);
  assert.equal(five.alternates.length, ALTERNATES);
  assert.equal(new Set(five.picks).size, 7, 'all different');
  // fewer entries than winners + alternates: everyone is picked once
  const few = await draw({ ids: ['a', 'b', 'c', 'd'], blockIds: BLOCK_IDS, winners: 3 });
  assert.deepEqual([few.winners.length, few.alternates.length, new Set(few.picks).size], [3, 1, 4]);
});

test('no modulo bias: numbers in the leftover top slice are thrown away', async () => {
  // n = 3: limit = floor(2^32 / 3) * 3 = 4294967295, so only 4294967295 (2^32 - 1) is thrown away
  const words = [2 ** 32 - 1, 2 ** 32 - 1, 7];
  const fake = async (_seed, c) => words[c];
  assert.deepEqual(await pickIndex(new Uint8Array(32), 3, 0, fake), { index: 1, next: 3 });
  // n = 2^31 + 1: limit = 2^31 + 1, so most of the top half is thrown away
  const big = 2 ** 31 + 1;
  const words2 = [2 ** 31 + 1, 2 ** 32 - 2, 5];
  assert.deepEqual(await pickIndex(new Uint8Array(32), big, 0, async (_s, c) => words2[c]), { index: 5, next: 3 });
  assert.deepEqual(await pickIndex(new Uint8Array(32), 1, 4, async () => 123), { index: 0, next: 5 });
  await assert.rejects(pickIndex(new Uint8Array(32), 0, 0), /Bad pool/);
});

test('the number stream is SHA-256(prefix || seed || counter big-endian)', async () => {
  const seed = new Uint8Array(32).fill(7);
  for (const c of [0, 1, 258, 0xffffffff]) {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(c);
    const want = createHash('sha256').update(Buffer.concat([Buffer.from(`${SPEC_VERSION} stream\n`), Buffer.from(seed), counter])).digest().readUInt32BE(0);
    assert.equal(await streamWord(seed, c), want, String(c));
  }
});

test('every entry is about equally likely to win (2,000 draws)', async () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const wins = Object.fromEntries(ids.map((id) => [id, 0]));
  for (let i = 0; i < 2000; i += 1) {
    const blockIds = BLOCK_IDS.map((b, j) => (j === 0 ? `0x1220${i.toString(16).padStart(64, '0')}` : b));
    wins[(await draw({ ids, blockIds })).winners[0]] += 1;
  }
  for (const id of ids) assert.ok(wins[id] > 320 && wins[id] < 480, `${id}: ${wins[id]}`);
});

test('the start block, the announcement and the result text', () => {
  assert.equal(startHeight(1000), 1200);
  assert.equal(startHeight('5'), 205);
  assert.throws(() => startHeight(-1), /Bad/);
  assert.deepEqual(checkAnnouncement({ hash: FIVE_HASH, start: '1200', winners: '2' }), { hash: FIVE_HASH, start: 1200, winners: 2 });
  assert.throws(() => checkAnnouncement({ hash: 'abc', start: 1200, winners: 1 }), /64 characters/);
  assert.throws(() => checkAnnouncement({ hash: FIVE_HASH, start: 'x', winners: 1 }), /start block/);
  assert.throws(() => checkAnnouncement({ hash: FIVE_HASH, start: 1200, winners: 0 }), /Winners/);
  const text = announcementText({ hash: FIVE_HASH, start: 1200, winners: 2, entries: 5, networkLabel: 'Koinos mainnet', link: 'https://x/raffle/?hash=1', startTime: 1000 });
  assert.match(text, /Entries: 5/);
  assert.match(text, new RegExp(FIVE_HASH));
  assert.match(text, /Winners: 2, plus 2 alternates/);
  assert.match(text, /5 blocks from height 1200 \(about Thu, 01 Jan 1970/);
});

test('free-entry rules refuse a paid giveaway and ride along in the post', () => {
  const fields = { prize: '3 stickers', host: 'Sam', who: 'Anyone. One entry each.', how: 'Reply with your @name.', free: true };
  const rules = officialRulesText(fields);
  assert.match(rules, /Entry is free/);
  assert.match(rules, /No purchase necessary/);
  assert.match(rules, /Prize: 3 stickers/);
  assert.match(rules, /not legal advice/);
  assert.throws(() => officialRulesText({ ...fields, free: false }), /Entry is free/);
  assert.throws(() => officialRulesText({ ...fields, prize: '' }), /Prize/);
  assert.throws(() => officialRulesText({ ...fields, how: 'https://pay.example/buy' }), /web links/);
  assert.throws(() => officialRulesText({ ...fields, host: 'x'.repeat(161) }), /under 160/);
  const post = announcementText({ hash: FIVE_HASH, start: 1200, winners: 1, entries: 5, networkLabel: 'Koinos mainnet', link: 'https://x/raffle/', rules });
  assert.match(post, /Entry list fingerprint/);
  assert.match(post, /Official rules/);
  assert.match(post, /Prize: 3 stickers/);
  const plain = announcementText({ hash: FIVE_HASH, start: 1200, winners: 1, entries: 5, networkLabel: 'Koinos mainnet', link: 'https://x/raffle/' });
  assert.doesNotMatch(plain, /Official rules/);
});

test('result text lists blocks, seed, winners and alternates', async () => {
  const r = await draw({ ids: FIVE, blockIds: BLOCK_IDS, winners: 2 });
  const text = resultText(r, { start: 10, heights: [10, 11, 12, 13, 14], networkLabel: 'the local test chain' });
  assert.match(text, /10: 0x1220a/);
  assert.match(text, /14: 0x1220e/);
  assert.match(text, /Winner 1: erin\nWinner 2: dave\nAlternate 1: carol\nAlternate 2: /);
  const one = await draw({ ids: FIVE, blockIds: BLOCK_IDS });
  assert.match(resultText(one, { start: 10, heights: [10, 11, 12, 13, 14], networkLabel: 'x' }), /Winner: erin\nAlternate 1: dave/);
});
