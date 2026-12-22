// Boss raid: reading a raid with fixed decoding, the damage rule, plain words, and every check made before a wallet opens.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { base58Decode, bytesField, bytesToBase64url, concatBytes, createReader, uint64Field } from '../../kit/src/chain-read.js';
import {
  TEMPLATE_SHA256, dayOf, decodeAimEvent, decodeBoss, decodeHitEvent, decodePlayer, decodeRound, describeHit, describePlayer, STRIKE_BLOCKS, glancingDamage, healthShare, plain,
  readDamage, readPlayer, readRaid, readRound, rollDamage, strikeWindow,
} from '../src/boss-raid.js';
import { checkHit, describeHitError, manaForTurn, readSetupForm, retryingProvider, turnProblem, wholeNumber } from '../src/send.js';
import { ENTRY } from '../src/abi.js';
import { SETUP_HEIGHT, SETUP_ID, setupBlocks, setupFields, standInBuild } from '../../kit/testing/setup-proof.js';

const R = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir'; // real address shapes, only as text
const A = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const B = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const ab = (a) => base58Decode(a);
standInBuild(mock, TEMPLATE_SHA256);
const setupTransaction = bytesToBase64url(Buffer.from(SETUP_ID.slice(2), 'hex'));
const str = (n, s) => bytesField(n, new TextEncoder().encode(s));

const settingsBytes = (o = {}) => concatBytes(str(1, o.name ?? 'Bakery dragon'), str(2, 'koinos-tools-boss-raid/3'), uint64Field(3, o.health ?? 1000), uint64Field(4, o.maxHit ?? 100), uint64Field(5, o.players ?? 3), uint64Field(6, o.minRc ?? 100000000), uint64Field(7, 40), o.setup === false ? new Uint8Array() : setupFields());
const bossBytes = (o = {}) => concatBytes(uint64Field(1, o.round ?? 2), uint64Field(2, o.health ?? 1000), uint64Field(3, o.left ?? 250), uint64Field(4, o.hits ?? 7), uint64Field(5, o.started ?? 1765000000000));
const entryBytes = (player, damage) => concatBytes(bytesField(1, ab(player)), uint64Field(2, damage));

function fakeFetch({ code = TEMPLATE_SHA256, switches = [1, 1, 1], answers = {}, setup = {} } = {}, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    let result;
    if (method === 'chain.invoke_system_call') {
      if (!code) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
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
      result = setupBlocks(R, ENTRY.initialize, setup);
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}
const reader = (opts, calls) => createReader({ fetch: fakeFetch(opts, calls), retries: 0 });
const good = { answers: { [ENTRY.get_settings]: settingsBytes(), [ENTRY.get_boss]: bossBytes() } };

test('decoding: settings, boss, player, round and hit event, field by field', async () => {
  const r = await readRaid(reader(good), R);
  assert.equal(r.ok, true);
  assert.deepEqual(r.settings, { name: 'Bakery dragon', template: 'koinos-tools-boss-raid/3', health: 1000n, maxHit: 100n, players: 3n, minRc: 100000000n, strikeBlocks: 40, setupTransaction, setupHeight: BigInt(SETUP_HEIGHT) });
  assert.deepEqual(r.boss, { round: 2n, health: 1000n, left: 250n, hits: 7n, started: 1765000000000 });
  assert.deepEqual(decodeBoss(new Uint8Array()), { round: 0n, health: 0n, left: 0n, hits: 0n, started: 0 });
  assert.deepEqual(decodePlayer(concatBytes(uint64Field(1, 4), uint64Field(2, 321), uint64Field(3, 20431), uint64Field(4, 1), uint64Field(5, 99))),
    { hits: 4n, damage: 321n, lastDay: 20431, slain: 1, bestHit: 99n, aimHeight: 0n, aimDay: 0, aimSeed: '', aims: 0n });
  const aimSeedBytes = Uint8Array.from([0x12, 0x20, ...Array(32).fill(9)]);
  assert.deepEqual(decodePlayer(concatBytes(uint64Field(3, 20431), uint64Field(6, 500), uint64Field(7, 20431), bytesField(8, aimSeedBytes), uint64Field(9, 2))),
    { hits: 0n, damage: 0n, lastDay: 20431, slain: 0, bestHit: 0n, aimHeight: 500n, aimDay: 20431, aimSeed: `1220${'09'.repeat(32)}`, aims: 2n });
  assert.deepEqual(decodeAimEvent(concatBytes(bytesField(1, ab(A)), uint64Field(2, 20431), uint64Field(3, 500), bytesField(4, aimSeedBytes))),
    { player: A, day: 20431, height: 500n, seed: `1220${'09'.repeat(32)}` });
  const round = decodeRound(concatBytes(uint64Field(1, 1), bytesField(2, ab(B)), uint64Field(3, 5), uint64Field(4, 9), bytesField(5, entryBytes(A, 600)), bytesField(5, entryBytes(B, 400))));
  assert.deepEqual(round, { round: 1n, slayer: B, ended: 5, hits: 9n, top: [{ player: A, damage: 600n }, { player: B, damage: 400n }] });
  assert.equal(decodeRound(new Uint8Array()).slayer, '');
  const seed = Uint8Array.from([0x12, 0x20, ...Array(32).fill(7)]);
  const ev = decodeHitEvent(concatBytes(bytesField(1, ab(A)), uint64Field(2, 3), uint64Field(3, 20431), uint64Field(4, 42), uint64Field(5, 8), uint64Field(6, 1), bytesField(7, seed), bytesField(8, aimSeedBytes)));
  assert.deepEqual(ev, { player: A, round: 3n, day: 20431, damage: 42n, left: 8n, slain: true, seed: `1220${'07'.repeat(32)}`, aimSeed: `1220${'09'.repeat(32)}`, glancing: false });
  assert.equal(decodeHitEvent(uint64Field(9, 1)).glancing, true);
  assert.throws(() => decodeRound(bytesField(2, new Uint8Array(5))), /cannot read/);
});

test('reads send the right arguments: player, round, round + player', async () => {
  const calls = [];
  const rd = reader({ answers: { [ENTRY.get_player]: concatBytes(uint64Field(1, 1)), [ENTRY.get_round]: concatBytes(uint64Field(4, 2)), [ENTRY.get_damage]: entryBytes(A, 9) } }, calls);
  assert.equal((await readPlayer(rd, R, A)).hits, 1n);
  assert.equal((await readRound(rd, R, 5n)).round, 5n);
  assert.deepEqual(await readDamage(rd, R, 5n, A), { player: A, damage: 9n });
  const reads = calls.filter((c) => c.method === 'chain.read_contract');
  assert.deepEqual(reads.map((c) => c.params.entry_point), [ENTRY.get_player, ENTRY.get_round, ENTRY.get_damage]);
  assert.ok(reads.every((c) => c.params.contract_id === R));
  await assert.rejects(readPlayer(rd, R, '1nope'), /address/i);
});

test('readRaid refuses: no contract, other code, unsealed, never set up', async () => {
  assert.match((await readRaid(reader({ code: null }), R)).reason, /No contract/);
  assert.match((await readRaid(reader({ ...good, code: 'ab'.repeat(32) }), R)).reason, /not a boss raid build/);
  assert.match((await readRaid(reader({ ...good, switches: [1, 0, 1] }), R)).reason, /sealed way/);
  assert.match((await readRaid(reader({ answers: {} }), R)).reason, /never set up/);
  await assert.rejects(readRaid(reader(good), 'nope'), /address/i);
});

test('readRaid refuses a contract whose set-up is not a clean one on the chain', async () => {
  for (const [setup, why] of [[{ reverted: true }, /reverted/], [{ upload: { authorizes_upload_contract: false } }, /switch off/], [{ bytecode: new Uint8Array([1]) }, /not a Koinos Tools build/], [{ id: `0x1220${'cd'.repeat(32)}` }, /not found/]]) {
    const r = await readRaid(reader({ ...good, setup }), R);
    assert.equal(r.ok, false);
    assert.match(r.reason, why);
    assert.match(r.reason, /Don't trust this raid/);
  }
  const r = await readRaid(reader({ ...good, setup: null }), R);
  assert.equal(r.ok, false);
  assert.equal(r.unread, true, 'no answer is not a pass');
  // a contract that saved no set-up transaction
  assert.match((await readRaid(reader({ answers: { ...good.answers, [ENTRY.get_settings]: settingsBytes({ setup: false }) } }), R)).reason, /does not say how it was set up/);
});

test('the damage rule matches sha256(block id ++ wallet ++ day) in plain Node.js, and stays 1 to maxHit', async () => {
  const seed = `1220${'ab'.repeat(32)}`;
  const day = 20431;
  const dayBytes = Buffer.alloc(8);
  dayBytes.writeBigUInt64BE(BigInt(day));
  const digest = createHash('sha256').update(Buffer.concat([Buffer.from(seed, 'hex'), Buffer.from(ab(A)), dayBytes])).digest();
  const want = (digest.readBigUInt64BE(0) % 100n) + 1n;
  assert.equal(await rollDamage(seed, A, day, 100n), want);
  assert.equal(await rollDamage(`0x${seed}`, A, day, 100n), want);
  assert.equal(await rollDamage(seed, A, day, 1n), 1n);
  const seen = new Set();
  for (let d = 0; d < 200; d += 1) {
    const v = await rollDamage(seed, B, d, 6n);
    assert.ok(v >= 1n && v <= 6n);
    seen.add(v);
  }
  assert.equal(seen.size, 6, 'every value comes up');
  assert.notEqual(await rollDamage(seed, A, day + 1, 1000000n), await rollDamage(seed, A, day, 1000000n));
  await assert.rejects(rollDamage('xyz', A, day, 10n), /hex/);
  await assert.rejects(rollDamage(seed, A, day, 0n), /at least 1/);
});

test('plain words: health share, a player\'s day, a hit', () => {
  assert.equal(healthShare({ health: 1000n, left: 250n }), 25);
  assert.equal(healthShare({ health: 3n, left: 1n }), 33.3);
  assert.equal(healthShare({ health: 0n, left: 0n }), 0);
  const today = dayOf(Date.UTC(2026, 11, 9, 12));
  assert.match(describePlayer({ hits: 0n, damage: 0n, lastDay: 0, slain: 0, aims: 0n }, today).says, /not hit this boss yet/);
  const hitToday = describePlayer({ hits: 3n, damage: 90n, lastDay: today, slain: 2, aims: 3n, aimHeight: 0n, aimSeed: '' }, today, 900);
  assert.equal(hitToday.canAim, false);
  assert.equal(hitToday.canHit, false);
  assert.match(hitToday.says, /come back tomorrow/i);
  assert.match(hitToday.says, /2 bosses/);
  assert.doesNotMatch(hitToday.says, /lost/);
  const ready = describePlayer({ hits: 1n, damage: 9n, lastDay: today - 3, slain: 0, aims: 1n }, today);
  assert.equal(ready.canAim, true);
  assert.match(ready.says, /1 hit so far, 9 damage/);
  // AB-137: an aim waits for its hit for 40 blocks; after that today's turn is lost
  const aimed = { hits: 1n, damage: 9n, lastDay: today, slain: 0, aims: 2n, aimHeight: 500n, aimDay: today, aimSeed: '1220ab' };
  const waiting = describePlayer(aimed, today, 510);
  assert.equal(waiting.canHit, true);
  assert.equal(waiting.canAim, false);
  assert.match(waiting.says, /Hit now: about 30 blocks left/);
  assert.deepEqual(strikeWindow(aimed, 539), { open: true, blocksLeft: 1 });
  assert.deepEqual(strikeWindow(aimed, 540), { open: false, blocksLeft: 0 });
  const missed = describePlayer(aimed, today, 541);
  assert.equal(missed.canHit, false);
  assert.match(missed.says, /not followed by a hit in time, so today's turn was lost/);
  assert.equal(describePlayer(aimed, today + 1, 9000).canAim, true);
  assert.match(describeHit({ round: 2n, damage: 40n, left: 10n, slain: false }), /hit boss 2 for 40\. It has 10 health left/);
  assert.equal(describeHit({ round: 2n, damage: 40n, left: null, slain: false }), 'You hit boss 2 for 40.');
  assert.match(describeHit({ round: 2n, damage: 10n, left: 0n, slain: true }), /SLEW boss 2/);
  assert.match(describeHit({ round: 2n, damage: 25n, left: null, slain: false, glancing: true }), /for 25 \(a glancing blow/);
  assert.deepEqual([1000n, 7n, 3n, 1n].map(glancingDamage), [250n, 1n, 1n, 1n]);
  assert.equal(describeHit({ round: null, damage: 3n, left: null, slain: false }), 'You hit the boss for 3.');
  assert.equal(plain('a‮b<img>', 5), 'a?b<i');
});

test('checks before the wallet opens', () => {
  const raid = { address: R, boss: { left: 10n }, strikeBlocks: 40 };
  const today = 20431;
  assert.equal(checkHit({ raid, me: A, player: { hits: 0n, aims: 0n }, today }), 'aim');
  assert.equal(checkHit({ raid, me: A, player: { hits: 2n, aims: 2n, lastDay: today - 1 }, today }), 'aim');
  assert.throws(() => checkHit({ raid, me: A, player: { hits: 2n, aims: 2n, lastDay: today }, today }), /already used today's turn.*Nothing was sent/);
  // AB-137: an aim used today's turn; only its hit is next, and only inside the window
  const aimed = { hits: 0n, aims: 1n, lastDay: today, aimHeight: 100n, aimSeed: '1220ab' };
  assert.equal(checkHit({ raid, me: A, player: aimed, today, height: 120 }), 'hit');
  assert.throws(() => checkHit({ raid, me: A, player: aimed, today, height: 140 }), /already used today's turn/);
  assert.throws(() => checkHit({ raid, me: '', player: null, today }), /Connect a wallet/);
  assert.throws(() => checkHit({ raid, me: R, player: null, today }), /raid itself/);
  assert.throws(() => checkHit({ raid, me: A, player: null, today, meHasCode: true }), /Only a plain wallet/);
  assert.throws(() => checkHit({ raid: { address: R, boss: { left: 0n } }, me: A, player: null, today }), /no boss/);
});

test('throwing away low rolls: with one roll per aim the best a cheat can average is a hair above fair, not almost the most', () => {
  const M = 1000;
  const fair = (M + 1) / 2;
  let sum = 0;
  for (let roll = 1; roll <= M; roll += 1) sum += Math.max(roll, Number(glancingDamage(M)));
  assert.ok(sum / M < fair * 1.07, String(sum / M));
  // build /3: a new roll in each of the 40 blocks (best stopping): almost the biggest hit every day
  let best = fair;
  for (let i = 1; i < STRIKE_BLOCKS; i += 1) { let t = 0; for (let roll = 1; roll <= M; roll += 1) t += Math.max(roll, best); best = t / M; }
  assert.ok(best > 940, String(best));
});

test('Mana for a turn: both limits are held at once, so twice the raid\'s smallest and a little; one for a hit alone', () => {
  assert.equal(manaForTurn(100_000_000n, 'aim'), 210_000_000n);
  assert.equal(manaForTurn(100_000_000n, 'hit'), 100_000_000n);
});

test('a hit refused because the node has not seen the aim is offered again; any other no is final', async () => {
  let calls = 0;
  const p = retryingProvider({ sendTransaction: async () => { calls += 1; if (calls < 3) throw new Error('aim first (step 1), then hit'); return 'sent'; } }, { pauseMs: 1 });
  assert.equal(await p.sendTransaction({}), 'sent');
  assert.equal(calls, 3);
  for (const [why, times] of [['not authorized', 1], ['request timed out', 1], ['too late: the hit had to land', 4]]) {
    calls = 0;
    await assert.rejects(retryingProvider({ sendTransaction: async () => { calls += 1; throw new Error(why); } }, { tries: 4, pauseMs: 1 }).sendTransaction({}), new RegExp(why));
    assert.equal(calls, times, why);
  }
});

test('the make-a-raid form', () => {
  assert.deepEqual(readSetupForm({ name: ' Dragon ', health: '1000000', maxHit: '10000' }), { args: { name: 'Dragon', health: '1000000', max_hit: '10000', min_rc: '100000000' }, problems: [] });
  assert.equal(readSetupForm({ name: 'x', health: '5', maxHit: '5', minRc: '0.5' }).args.min_rc, '50000000');
  assert.equal(readSetupForm({ name: 'x', health: '5', maxHit: '5', minRc: '0.01' }).problems.length, 0);
  for (const bad of ['0', '0.009', '101', 'lots', '1,5']) assert.match(readSetupForm({ name: 'x', health: '5', maxHit: '5', minRc: bad }).problems.join(), /Smallest Mana limit/, bad);
  assert.equal(readSetupForm({ name: '', health: '5', maxHit: '5' }).problems.length, 1);
  assert.match(readSetupForm({ name: 'x', health: '0', maxHit: '1' }).problems.join(), /Health/);
  assert.match(readSetupForm({ name: 'x', health: '1000000000001', maxHit: '1' }).problems.join(), /Health/);
  assert.match(readSetupForm({ name: 'x', health: '5', maxHit: '6' }).problems.join(), /Biggest hit/);
  assert.match(readSetupForm({ name: 'x', health: '5', maxHit: '0' }).problems.join(), /Biggest hit/);
  assert.match(readSetupForm({ name: 'café', health: '5', maxHit: '1' }).problems.join(), /Name/);
  assert.equal(wholeNumber('12'), 12n);
  for (const bad of ['', '-1', '1.5', '1e3', '12345678901234', null]) assert.equal(wholeNumber(bad), null, String(bad));
});

test('a turn that stops: "the hit did not" only when the chain refused it', () => {
  const hit = (e, step, aimed = true) => turnProblem(e, { phase: 'hit', step, aimed, strikeBlocks: 40 });
  const aim = (e, step) => turnProblem(e, { phase: 'aim', step });
  const down = new Error('The Koinos node x did not answer within 10 s.');
  const late = new Error('{"error":"An internal server error has occurred","data":"rpc failed, context deadline exceeded"}');
  const unconfirmed = Object.assign(new Error('It was sent (transaction 0x1220), but the result is not confirmed.'), { unconfirmed: true });
  const reverted = Object.assign(new Error('It failed on chain, so nothing changed (the Mana it used is still spent): out of rc'), { revertedInBlock: true });
  // nobody could say: it may have counted, with an aim of this turn or an older one
  for (const [e, step] of [[down, 'wait'], [late, 'send'], [late, 'wait']]) {
    for (const aimed of [true, false]) assert.match(hit(e, step, aimed), /^Your hit was sent, but .*It may have counted\./);
  }
  assert.equal(hit(unconfirmed, 'wait'), null, 'it says so itself');
  assert.equal(describeHitError(unconfirmed, 'wait'), unconfirmed.message);
  // refused: said in whole sentences, and never "Nothing was sent" once the aim is on chain
  assert.match(hit(reverted, 'wait'), /^Your aim landed, but the hit did not: It failed on chain.*out of rc\. Press Check before you sign again within 40 blocks/);
  assert.equal(hit(reverted, 'wait', false), null);
  const behind = hit(new Error('{"error":"aim first","code":1,"logs":["transaction reverted: aim first"]}'), 'send');
  assert.equal(behind, 'Your aim landed, but the hit did not: the node had not caught up with your aim. Press Check before you sign again within 40 blocks for a glancing blow.');
  assert.doesNotMatch(hit(new Error('{"error":"a hit must be the only operation","code":1,"logs":["transaction reverted: a hit must be the only operation"]}'), 'send'), /Nothing was sent|["}\]]/);
  // the aim itself: the hit never went out
  for (const [e, step] of [[down, 'wait'], [late, 'send'], [unconfirmed, 'wait']]) assert.match(aim(e, step), /^Your aim was sent, .*so the hit was not sent\./);
  assert.equal(aim(reverted, 'wait'), null);
  // nothing was handed to the node yet: the usual words
  for (const step of ['', 'estimate', 'sign']) {
    assert.equal(hit(down, step), null);
    assert.equal(aim(down, step), null);
  }
});
