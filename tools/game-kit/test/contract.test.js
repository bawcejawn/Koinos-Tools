// The game kit contract's generated files, fingerprint and safety rules, read from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, GAME_KIT_ABI } from '../src/abi.js';
import { BOARD_SIZE, DAY_MS, MAX_BADGE, STREAK_MARKS, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/game-kit.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/GameKit.ts');
const body = (fn) => {
  const at = src.search(new RegExp(`\\n  ${fn}\\((args: [^)]*)?\\): `));
  assert.ok(at > 0, fn);
  return src.slice(at, src.indexOf('\n  }\n', at));
};
const WRITES = ['initialize', 'check_in', 'post_score', 'clear_score', 'define_badge', 'set_badge', 'propose_owner', 'accept_owner'];

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/game-kit/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points are the first 4 bytes of sha256(method name); reads are marked as reads', () => {
  for (const [name, ep] of Object.entries(ENTRY)) {
    assert.equal(ep, Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16));
    assert.equal(GAME_KIT_ABI.methods[name].entry_point, ep);
  }
  for (const m of ['get_settings', 'get_player', 'get_board', 'get_score', 'get_badges']) assert.equal(GAME_KIT_ABI.methods[m].read_only, true, m);
  for (const m of WRITES) assert.equal(GAME_KIT_ABI.methods[m].read_only, false, m);
});

test('the kit accepts exactly the build CI makes, and its numbers match the contract', () => {
  assert.equal(read('wasm.sha256').trim(), TEMPLATE_SHA256);
  assert.equal(TEMPLATE_CODE[TEMPLATE_SHA256], TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
  assert.match(src, new RegExp(`const DAY_MS: u64 = ${DAY_MS};`));
  assert.match(src, new RegExp(`const BOARD_SIZE: i32 = ${BOARD_SIZE};`));
  assert.match(src, new RegExp(`const MAX_BADGE: u32 = ${MAX_BADGE};`));
  assert.match(src, new RegExp(`const STREAK_MARKS: u32\\[\\] = \\[${STREAK_MARKS.join(', ')}\\];`));
  assert.match(src, new RegExp(`const STREAK_BADGES: u32 = ${STREAK_MARKS.length};`));
});

test('no tokens, no other contracts: the game never calls out', () => {
  assert.doesNotMatch(src, /System\.call\(|TRANSFER|transfer_args|balance_of/);
});

test('sealed: authorize always says no, whoever asks', () => {
  const auth = body('authorize');
  assert.match(auth, /\{\s*return new authority\.authorize_result\(false\);\s*$/);
  assert.doesNotMatch(src, /authorize_result\(true\)/);
});

test('initialize runs once and needs the game address\'s own signature', () => {
  const b = body('initialize');
  assert.match(b, /s\.owner\.length == 0, "already set up"/);
  assert.match(b, /this\._signedByContractKey\(\)/);
  assert.match(b, /!Arrays\.equal\(args\.owner, this\.contractId\)/);
});

test('who signs what: the player checks in; scores by the player or, in owner_scores games, the owner; badges and hand-over by the owner', () => {
  assert.match(body('check_in'), /this\._requireAuthority\(args\.player, "player"\)/);
  assert.match(body('post_score'), /if \(this\._ready\(\)\.owner_scores\) this\._requireOwner\(\);\s*else this\._requireAuthority\(args\.player, "player"\);/);
  for (const fn of ['clear_score', 'define_badge', 'set_badge', 'propose_owner']) assert.match(body(fn), /this\._requireOwner\(\)/, fn);
  assert.match(body('accept_owner'), /this\._requireAuthority\(offered, "offered owner"\)/);
  assert.match(src, /_requireAuthority\(account: Uint8Array, who: string\): void \{\s*const caller = System\.getCaller\(\)\.caller;\s*System\.require\(caller\.length == 0 \|\| Arrays\.equal\(caller, account\),/);
  assert.doesNotMatch(src.replace(/_requireAuthority\(account[\s\S]*?\n {2}\}\n/, ''), /System\.checkAuthority\(/, 'every authority check goes through _requireAuthority');
});

test('no stored lock: who signed is checked before the player data is read, and every check comes before the first write', () => {
  assert.doesNotMatch(src, /_enter\(|_exit\(|LOCK_SPACE_ID/);
  for (const fn of WRITES) {
    const b = body(fn);
    const firstWrite = Math.min(...['.put(', '.remove('].map((w) => b.indexOf(w)).filter((x) => x >= 0));
    assert.ok(Number.isFinite(firstWrite), `${fn}: writes`);
    assert.ok(b.lastIndexOf('System.require(') < firstWrite, `${fn}: a check after a write`);
    for (const late of ['this._requireAuthority(', 'this._requireOwner(', 'this._signedByContractKey(', 'this._now(', 'makeEntry(']) {
      const at = b.lastIndexOf(late);
      if (at >= 0) assert.ok(at < firstWrite, `${fn}: ${late} after a write`);
    }
    const auth = Math.max(b.indexOf('this._requireAuthority('), b.indexOf('this._requireOwner('), b.indexOf('this._signedByContractKey('));
    for (const read of ['this.players.get(', 'this.scores.get(', 'this.boards.get(', 'this.badges.get(']) {
      const at = b.indexOf(read);
      if (at >= 0) assert.ok(at > auth, `${fn}: ${read} before the signature check`);
    }
  }
  // the owner check reads the settings again after the owner's wallet ran
  assert.match(src, /_requireOwner\(\): gamekit\.settings \{\s*this\._requireAuthority\(this\._ready\(\)\.owner, "owner"\);\s*return this\._ready\(\);/);
  assert.match(body('accept_owner'), /System\.require\(Arrays\.equal\(s\.pending_owner, offered\), "the owner offer changed/);
});

test('check-ins: once per UTC day, streak only for the very next day, badges kept', () => {
  const b = body('check_in');
  assert.match(b, /const day = this\._now\(\) \/ DAY_MS;/);
  assert.match(b, /System\.require\(day > p\.last_day, "already checked in today/);
  assert.match(b, /p\.streak = p\.checkins > 0 && day == p\.last_day \+ 1 \? p\.streak \+ 1 : 1;/);
  assert.match(b, /if \(p\.streak >= STREAK_MARKS\[id - 1\]\) p\.badges \|= bit\(id\);/);
  assert.doesNotMatch(b, /p\.badges &=|p\.badges = /, 'a check-in never takes a badge away');
});

test('scores: only higher than the best; owner badges 5 to 63 only, named first', () => {
  assert.match(body('post_score'), /System\.require\(args\.score > best\.score, /);
  assert.match(body('post_score'), /System\.require\(args\.score > 0,/);
  assert.match(body('post_score'), /System\.require\(s\.max_score == 0 \|\| args\.score <= s\.max_score,/);
  assert.match(body('clear_score'), /this\.scores\.remove\(key\);/);
  assert.match(body('define_badge'), /System\.event\("gamekit\.badge_defined_event"/);
  for (const fn of ['define_badge', 'set_badge']) assert.match(body(fn), /args\.id > STREAK_BADGES && args\.id <= MAX_BADGE/, fn);
  assert.match(body('set_badge'), /this\.badges\.get\(badgeKey\(args\.id\)\)!\.id == args\.id, "name this badge first/);
});

test('the top 10 in plain JavaScript: the same steps as the contract give the board the e2e expects', () => {
  // mirrors post_score's list building, to pin its rules: best first, ties keep the earlier, a wallet once, 10 at most
  const post = (list, player, score) => {
    const kept = list.filter((e) => e.player !== player);
    let pos = kept.findIndex((e) => e.score < score);
    if (pos < 0) pos = kept.length;
    const top = [];
    for (let i = 0; i < kept.length && top.length < BOARD_SIZE; i += 1) {
      if (i === pos) top.push({ player, score });
      if (top.length < BOARD_SIZE) top.push(kept[i]);
    }
    if (pos === kept.length && top.length < BOARD_SIZE) top.push({ player, score });
    return top;
  };
  let b = [];
  for (let i = 1; i <= 11; i += 1) b = post(b, `p${i}`, i * 10);
  b = post(b, 'a', 50);
  b = post(b, 'a', 55);
  assert.deepEqual(b.map((e) => e.score), [110, 100, 90, 80, 70, 60, 55, 50, 40, 30]);
  b = post(b, 'p3', 110);
  assert.deepEqual(b.map((e) => `${e.player}:${e.score}`).slice(0, 2), ['p11:110', 'p3:110']);
  assert.equal(b.length, 10);
  assert.ok(src.includes('if (i == pos) top.push(entry);') && src.includes('if (pos == kept.length && top.length < BOARD_SIZE) top.push(entry);'));
});

test('AB-138: a clear refills the top 10 from a sorted index of every best score', () => {
  assert.match(src, /const RANKS_SPACE_ID = 5;/);
  assert.match(src, /k\.set\(boardKey\(u64\.MAX_VALUE - e\.score\), 8\);\s*k\.set\(boardKey\(e\.at\), 16\);\s*k\.set\(e\.player, 24\);/);
  const post = body('post_score');
  assert.match(post, /if \(best\.score > 0\) this\.ranks\.remove\(rankKey\(args\.board, best\)\);\s*this\.ranks\.put\(rankKey\(args\.board, entry\)/);
  const clear = body('clear_score');
  assert.match(clear, /this\.ranks\.remove\(rankKey\(args\.board, old\)\);/);
  assert.match(clear, /while \(b\.entries\.length < BOARD_SIZE\) \{\s*const next = this\.ranks\.getNext\(at\);\s*if \(next == null \|\| !Arrays\.equal\(next\.key!\.subarray\(0, 8\), bk\)\) break;/);
});

test('set up only from a clean start: every record space is checked empty, all three switches on, and the transaction is saved', () => {
  const clean = src.slice(src.indexOf('  _requireCleanStart('), src.indexOf('\n  }\n', src.indexOf('  _requireCleanStart(')));
  const maps = [...src.matchAll(/^ {2}(\w+): Storage\.Map</gm)].map((m) => m[1]);
  assert.equal(maps.length, 5);
  for (const m of maps) assert.ok(clean.includes(`this.${m}.getNext(empty) == null`), m);
  for (const s of ['call_contract', 'transaction_application', 'upload_contract']) assert.ok(clean.includes(`meta!.authorizes_${s}`), s);
  const b = body('initialize');
  assert.match(b, /this\._requireCleanStart\(\);/);
  assert.match(b, /n\.setup_transaction = System\.getTransactionField\("id"\)!\.bytes_value;\s*n\.setup_height = this\._height\(\);\s*this\.settings\.put\(n\);/);
  assert.match(b, /const n = new \w+\.settings\(\);/, 'starts from new settings');
  for (const old of ['6ba86057fc60659d77c018d352a8799083c382e6dc4855aa351b691688e0e2b7', 'a2b539e87e41e359dd349179879cc7813db53ad1bfd71ac7b047c04ac9150189']) assert.ok(!TEMPLATE_CODE[old], 'the /1 builds are not accepted');
});
