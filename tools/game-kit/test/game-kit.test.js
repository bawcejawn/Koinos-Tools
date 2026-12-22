// Game kit: reading a game with fixed decoding, plain words, and every check made before a wallet opens.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { base58Decode, bytesField, bytesToBase64url, concatBytes, createReader, uint64Field } from '../../kit/src/chain-read.js';
import {
  TEMPLATE_SHA256, badgeIds, dayOf, decodeBoard, decodePlayer, decodeSettings, describePlayer, plain, readBadges, readBoard, readGame,
  readPlayer, scoreRule, weekBoard,
} from '../src/game-kit.js';
import { checkGameAction, readSetupForm, wholeNumber } from '../src/send.js';
import { ENTRY } from '../src/abi.js';
import { SETUP_HEIGHT, SETUP_ID, setupBlocks, setupFields, standInBuild } from '../../kit/testing/setup-proof.js';

const G = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir'; // real address shapes, only as text
const O = '17Ufp79MpoKSppwg6aieg119jQdTSnCgPY';
const A = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const B = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const ab = (a) => base58Decode(a);
standInBuild(mock, TEMPLATE_SHA256);
const setupTransaction = bytesToBase64url(Buffer.from(SETUP_ID.slice(2), 'hex'));
const str = (n, s) => bytesField(n, new TextEncoder().encode(s));
const boolField = (n, v) => uint64Field(n, v ? 1 : 0);

const settingsBytes = (o = {}) => concatBytes(str(1, o.name ?? 'Bakery dash'), bytesField(2, ab(o.owner ?? O)), str(4, 'koinos-tools-game-kit/2'), boolField(5, o.ownerScores ?? false), uint64Field(6, o.players ?? 3), uint64Field(7, o.maxScore ?? 1000), o.setup === false ? new Uint8Array() : setupFields());
const playerBytes = (p) => concatBytes(uint64Field(1, p.checkins), uint64Field(2, p.streak), uint64Field(3, p.best), uint64Field(4, p.last), uint64Field(5, p.first), uint64Field(6, p.badges));
const entryBytes = (player, score, at) => concatBytes(bytesField(1, ab(player)), uint64Field(2, score), uint64Field(3, at));

function fakeFetch({ code = TEMPLATE_SHA256, switches = [1, 1, 1], answers = {}, setup = {} } = {}, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    let result;
    if (method === 'chain.invoke_system_call') {
      const hash = Uint8Array.from([0x12, 0x20, ...Buffer.from(code, 'hex')]);
      const meta = concatBytes(bytesField(1, hash), ...switches.map((s, i) => uint64Field(3 + i, s)));
      result = { value: bytesToBase64url(bytesField(1, meta)) };
    } else if (method === 'chain.read_contract') {
      const a = answers[params.entry_point];
      result = { result: bytesToBase64url(typeof a === 'function' ? a(params) : a ?? new Uint8Array()) };
    }
    if (method === 'chain.get_head_info') result = { head_topology: { id: '0x1220ff', height: '100' }, head_block_time: '1765000000000' };
    if (method === 'block_store.get_blocks_by_height') {
      if (!setup) return new Response('busy', { status: 503 });
      result = setupBlocks(G, ENTRY.initialize, setup);
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}
const reader = (opts, calls) => createReader({ fetch: fakeFetch(opts, calls), retries: 0 });

test('readGame: a published, sealed, set-up game reads back; anything else says why', async () => {
  const calls = [];
  const ok = await readGame(reader({ answers: { [ENTRY.get_settings]: settingsBytes() } }, calls), G);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.settings, { name: 'Bakery dash', owner: O, pendingOwner: '', template: 'koinos-tools-game-kit/2', ownerScores: false, players: 3n, maxScore: 1000n, setupTransaction, setupHeight: BigInt(SETUP_HEIGHT) });
  assert.ok(calls.every((c) => ['chain.invoke_system_call', 'chain.read_contract', 'chain.get_head_info', 'block_store.get_blocks_by_height'].includes(c.method)));
  assert.match((await readGame(reader({ code: 'ab'.repeat(32) }), G)).reason, /not a game kit build/);
  assert.match((await readGame(reader({ switches: [1, 1, 0], answers: { [ENTRY.get_settings]: settingsBytes() } }), G)).reason, /sealed way/);
  assert.match((await readGame(reader({ answers: { [ENTRY.get_settings]: new Uint8Array() } }), G)).reason, /never set up/);
  await assert.rejects(readGame(reader({}), 'hello'), /not a Koinos address/);
});

test('readGame refuses a contract whose set-up is not a clean one on the chain', async () => {
  for (const [setup, why] of [[{ reverted: true }, /reverted/], [{ upload: { authorizes_upload_contract: false } }, /switch off/], [{ bytecode: new Uint8Array([1]) }, /not a Koinos Tools build/], [{ id: `0x1220${'cd'.repeat(32)}` }, /not found/]]) {
    const r = await readGame(reader({ answers: { [ENTRY.get_settings]: settingsBytes() }, setup }), G);
    assert.equal(r.ok, false);
    assert.match(r.reason, why);
    assert.match(r.reason, /Don't trust this game/);
  }
  const r = await readGame(reader({ answers: { [ENTRY.get_settings]: settingsBytes() }, setup: null }), G);
  assert.equal(r.ok, false);
  assert.equal(r.unread, true, 'no answer is not a pass');
  // a contract that saved no set-up transaction
  assert.match((await readGame(reader({ answers: { ...{}, [ENTRY.get_settings]: settingsBytes({ setup: false }) } }), G)).reason, /does not say how it was set up/);
});

test('players, boards and badges decode with fixed code', async () => {
  const r = reader({ answers: {
    [ENTRY.get_player]: playerBytes({ checkins: 9, streak: 7, best: 8, last: 20430, first: 20400, badges: (1n << 1n) | (1n << 2n) | (1n << 63n) }),
    [ENTRY.get_board]: concatBytes(uint64Field(1, 5), bytesField(2, entryBytes(A, 120, 1000)), bytesField(2, entryBytes(B, 90, 2000))),
    [ENTRY.get_badges]: concatBytes(bytesField(1, concatBytes(uint64Field(1, 1), str(2, '3-day streak'))), bytesField(1, concatBytes(uint64Field(1, 5), str(2, 'Baker')))),
  } });
  const p = await readPlayer(r, G, A);
  assert.deepEqual(p, { checkins: 9n, streak: 7, bestStreak: 8, lastDay: 20430, firstDay: 20400, badges: (1n << 1n) | (1n << 2n) | (1n << 63n) });
  assert.deepEqual(badgeIds(p.badges), [1, 2, 63]);
  const b = await readBoard(r, G, 5n);
  assert.deepEqual(b, { board: 5n, entries: [{ player: A, score: 120n, at: 1000 }, { player: B, score: 90n, at: 2000 }] });
  assert.deepEqual(await readBadges(r, G), [{ id: 1, name: '3-day streak' }, { id: 5, name: 'Baker' }]);
  assert.deepEqual(decodePlayer(new Uint8Array()), { checkins: 0n, streak: 0, bestStreak: 0, lastDay: 0, firstDay: 0, badges: 0n });
  assert.deepEqual(decodeBoard(new Uint8Array()), { board: 0n, entries: [] });
  assert.throws(() => decodeSettings(bytesField(2, Uint8Array.from([0, 1, 2]))), /address/);
});

test('days, week boards and safe text', () => {
  assert.equal(dayOf(0), 0);
  assert.equal(dayOf(86_400_000 * 20430 + 5), 20430);
  assert.equal(weekBoard(0), 0n);
  assert.equal(weekBoard(7 * 86_400_000), 1n);
  assert.equal(plain('a<b>é‮', 10), 'a<b>??');
});

test('describePlayer: today, tomorrow and a broken streak in plain words', () => {
  const fresh = { checkins: 0n, streak: 0, bestStreak: 0, lastDay: 0, firstDay: 0, badges: 0n };
  assert.deepEqual(describePlayer(fresh, 100), { canCheckIn: true, streakAlive: false, says: 'Never checked in here. The first check-in starts a 1-day streak.' });
  const p = { ...fresh, checkins: 5n, streak: 5, bestStreak: 5, lastDay: 100 };
  let d = describePlayer(p, 100);
  assert.equal(d.canCheckIn, false);
  assert.match(d.says, /Checked in today: 5-day streak.*make it 6\. 2 more days in a row for the 7-day badge\./);
  d = describePlayer(p, 101);
  assert.equal(d.canCheckIn, true);
  assert.match(d.says, /keep the 5-day streak going/);
  d = describePlayer(p, 103);
  assert.equal(d.streakAlive, false);
  assert.match(d.says, /streak ended/);
  assert.doesNotMatch(describePlayer({ ...p, streak: 150 }, 101).says, /badge/);
  assert.match(scoreRule({ ownerScores: true, maxScore: 0n }), /Only the game's owner/);
  assert.match(scoreRule({ ownerScores: false, maxScore: 0n }), /just for fun/);
  assert.match(scoreRule({ ownerScores: false, maxScore: 9000n }), /Highest score: 9000\./);
});

test('forms and numbers', () => {
  assert.deepEqual(readSetupForm({ name: ' Dash ', owner: O, ownerScores: 1 }), { args: { name: 'Dash', owner: O, owner_scores: true, max_score: '0' }, problems: [] });
  assert.equal(readSetupForm({ name: 'Dash', owner: O, maxScore: '5000' }).args.max_score, '5000');
  assert.match(readSetupForm({ name: 'Dash', owner: O, maxScore: '-1' }).problems.join(' '), /Highest score/);
  assert.equal(readSetupForm({ name: 'café', owner: 'x' }).problems.length, 2);
  assert.equal(wholeNumber('18446744073709551615'), 2n ** 64n - 1n);
  for (const bad of ['18446744073709551616', '-1', '1.5', '', '1e3', null]) assert.equal(wholeNumber(bad), null, String(bad));
});

test('checkGameAction: every refusal before the wallet opens', () => {
  const game = { address: G, settings: { owner: O, pendingOwner: '', ownerScores: false, maxScore: 1000n } };
  const base = { game, today: 100 };
  const no = (x, re) => assert.throws(() => checkGameAction({ ...base, ...x }), (e) => re.test(e.message) && /Nothing was sent\.$/.test(e.message));
  // check-in
  checkGameAction({ ...base, action: 'check_in', me: A, player: { checkins: 0n, lastDay: 0 } });
  checkGameAction({ ...base, action: 'check_in', me: A, player: { checkins: 2n, lastDay: 99 } });
  no({ action: 'check_in', me: A, player: { checkins: 2n, lastDay: 100 } }, /Already checked in today/);
  no({ action: 'hack', me: A }, /Unknown action/);
  // scores
  const score = (me, args, best = null, g = game) => checkGameAction({ ...base, game: g, action: 'post_score', me, args, best });
  score(A, { player: A, board: 1n, score: 5n }, { score: 4n });
  no({ action: 'post_score', me: A, args: { player: A, board: 1n, score: 4n }, best: { score: 4n } }, /Not higher than this wallet's best on board 1 \(4\)/);
  no({ action: 'post_score', me: A, args: { player: A, board: 1n, score: 0n } }, /above 0/);
  no({ action: 'post_score', me: A, args: { player: A, board: null, score: 1n } }, /Board/);
  no({ action: 'post_score', me: A, args: { player: B, board: 1n, score: 1n } }, /each player posts their own/);
  no({ action: 'post_score', me: A, args: { player: G, board: 1n, score: 1n } }, /game itself/);
  no({ action: 'post_score', me: A, args: { player: 'x', board: 1n, score: 1n } }, /Player/);
  no({ action: 'post_score', me: A, args: { player: A, board: 1n, score: 1001n } }, /highest score \(1000\)/);
  // taking a score off a board
  checkGameAction({ ...base, action: 'clear_score', me: O, args: { player: A, board: 1n }, best: { score: 5n } });
  no({ action: 'clear_score', me: A, args: { player: A, board: 1n }, best: { score: 5n } }, /Only the game's owner/);
  no({ action: 'clear_score', me: O, args: { player: A, board: 1n }, best: { score: 0n } }, /no score on board 1/);
  no({ action: 'clear_score', me: O, args: { player: G, board: 1n }, best: { score: 5n } }, /Player/);
  const owned = { address: G, settings: { owner: O, pendingOwner: '', ownerScores: true, maxScore: 0n } };
  score(O, { player: A, board: 1n, score: 5n }, null, owned);
  assert.throws(() => score(A, { player: A, board: 1n, score: 5n }, null, owned), /only the owner posts scores/);
  // badges
  no({ action: 'define_badge', me: A, args: { id: 5, name: 'x' } }, /Only the game's owner/);
  for (const id of [0, 4, 64, 5.5, 'x']) no({ action: 'define_badge', me: O, args: { id, name: 'x' } }, /5 to 63/);
  no({ action: 'define_badge', me: O, args: { id: 5, name: '' } }, /Badge name/);
  checkGameAction({ ...base, action: 'define_badge', me: O, args: { id: 63, name: 'Top' } });
  const badges = [{ id: 1, name: '3-day streak' }, { id: 5, name: 'Baker' }];
  checkGameAction({ ...base, action: 'set_badge', me: O, args: { player: A, id: 5, on: true }, badges, player: { badges: 0n } });
  no({ action: 'set_badge', me: O, args: { player: A, id: 6, on: true }, badges, player: { badges: 0n } }, /Name this badge first/);
  no({ action: 'set_badge', me: O, args: { player: A, id: 5, on: true }, badges, player: { badges: 1n << 5n } }, /already has/);
  no({ action: 'set_badge', me: O, args: { player: A, id: 5, on: false }, badges, player: { badges: 0n } }, /does not have/);
  no({ action: 'set_badge', me: O, args: { player: G, id: 5, on: true }, badges }, /Player/);
  // owner role
  no({ action: 'propose_owner', me: A, args: { value: B } }, /Only the game's owner/);
  no({ action: 'propose_owner', me: O, args: { value: G } }, /another Koinos address/);
  checkGameAction({ ...base, action: 'propose_owner', me: O, args: { value: '' } });
  no({ action: 'accept_owner', me: A }, /not offered/);
});
