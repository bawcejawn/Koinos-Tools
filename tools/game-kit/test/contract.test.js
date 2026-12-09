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
const WRITES = ['initialize', 'check_in', 'post_score', 'define_badge', 'set_badge', 'propose_owner', 'accept_owner'];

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
  assert.match(body('post_score'), /if \(s\.owner_scores\) this\._requireOwner\(\);\s*else this\._requireAuthority\(args\.player, "player"\);/);
  for (const fn of ['define_badge', 'set_badge', 'propose_owner']) assert.match(body(fn), /this\._requireOwner\(\)/, fn);
  assert.match(body('accept_owner'), /this\._requireAuthority\(s\.pending_owner, "offered owner"\)/);
  assert.match(src, /_requireAuthority\(account: Uint8Array, who: string\): void \{\s*const caller = System\.getCaller\(\)\.caller;\s*System\.require\(caller\.length == 0 \|\| Arrays\.equal\(caller, account\),/);
  assert.doesNotMatch(src.replace(/_requireAuthority\(account[\s\S]*?\n {2}\}\n/, ''), /System\.checkAuthority\(/, 'every authority check goes through _requireAuthority');
});

test('every change takes the lock first (a smart wallet\'s authorize can\'t call back in) and unlocks before its event', () => {
  for (const fn of WRITES) {
    const b = body(fn);
    const lock = b.indexOf('this._enter();');
    assert.ok(lock > 0 && lock < 120, `${fn}: lock is the first step`);
    for (const call of ['this._requireAuthority(', 'this._requireOwner(', 'this._ready(']) {
      const at = b.indexOf(call);
      if (at >= 0) assert.ok(at > lock, `${fn}: ${call} before the lock`);
    }
    assert.ok(b.indexOf('this._exit();') > 0, `${fn}: unlocks`);
  }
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
