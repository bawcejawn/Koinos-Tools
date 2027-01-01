// The boss raid contract's generated files, fingerprint and safety rules, read from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, BOSS_RAID_ABI } from '../src/abi.js';
import { DAY_MS, GLANCE, MAX_HEALTH, MIN_RC_FLOOR, STRIKE_BLOCKS, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256, TOP_SIZE } from '../src/boss-raid.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/BossRaid.ts');
const body = (fn) => {
  const at = src.search(new RegExp(`\\n  ${fn}\\((args: [^)]*)?\\): `));
  assert.ok(at > 0, fn);
  return src.slice(at, src.indexOf('\n  }\n', at));
};
const WRITES = ['initialize', 'aim', 'hit'];

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/boss-raid/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points are the first 4 bytes of sha256(method name); reads are marked as reads', () => {
  for (const [name, ep] of Object.entries(ENTRY)) {
    assert.equal(ep, Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16));
    assert.equal(BOSS_RAID_ABI.methods[name].entry_point, ep);
  }
  for (const m of ['get_settings', 'get_boss', 'get_player', 'get_round', 'get_damage']) assert.equal(BOSS_RAID_ABI.methods[m].read_only, true, m);
  for (const m of WRITES) assert.equal(BOSS_RAID_ABI.methods[m].read_only, false, m);
  assert.deepEqual(Object.keys(ENTRY).sort(), ['aim', 'get_boss', 'get_damage', 'get_player', 'get_round', 'get_settings', 'hit', 'initialize']);
});

test('the reader accepts exactly the build CI makes, and its numbers match the contract', () => {
  assert.equal(read('wasm.sha256').trim(), TEMPLATE_SHA256);
  assert.equal(TEMPLATE_CODE[TEMPLATE_SHA256], TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
  assert.match(src, new RegExp(`const DAY_MS: u64 = ${DAY_MS};`));
  assert.match(src, new RegExp(`const TOP_SIZE: i32 = ${TOP_SIZE};`));
  assert.match(src, new RegExp(`const MAX_HEALTH: u64 = ${MAX_HEALTH};`));
  assert.match(src, new RegExp(`const MIN_RC_FLOOR: u64 = ${MIN_RC_FLOOR};`));
  assert.match(src, new RegExp(`export const STRIKE_BLOCKS: u64 = ${STRIKE_BLOCKS};`));
  assert.match(src, new RegExp(`export const GLANCE: u64 = ${GLANCE};`));
  assert.ok(!TEMPLATE_CODE['07ddb24b12e94a647d6c1e3d8af474b1eb68620d4b22ef507b432942066f095b'], 'build /3 (a new roll in every block) is not accepted');
  assert.ok(!TEMPLATE_CODE['9c9f7d271bb5510d0d1634d2299fe167a3cd647c4c0908ebdcf28e5d28801752'], 'the one-step build /1 (AB-137) is not accepted');
});

test('no tokens, no other contracts, no owner: the raid never calls out and nobody can change it', () => {
  assert.doesNotMatch(src, /System\.call\(|TRANSFER|transfer_args|balance_of/);
  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /owner/i);
});

test('sealed: authorize always says no, whoever asks', () => {
  assert.match(body('authorize'), /\{\s*return new authority\.authorize_result\(false\);\s*$/);
  assert.doesNotMatch(src, /authorize_result\(true\)/);
});

test('initialize runs once, needs the raid address\'s own signature, and checks its numbers', () => {
  const b = body('initialize');
  assert.match(b, /System\.require\(s\.health == 0, "already set up"\)/);
  assert.match(b, /this\._signedByContractKey\(\)/);
  assert.match(b, /args\.health > 0 && args\.health <= MAX_HEALTH/);
  assert.match(b, /args\.max_hit > 0 && args\.max_hit <= args\.health/);
  assert.match(b, /args\.min_rc >= MIN_RC_FLOOR/);
  assert.match(b, /n\.min_rc = args\.min_rc;/);
});

test('a hit: signed by the player directly, once per UTC day, every check before the first write', () => {
  const b = body('hit');
  const a = body('aim');
  const plainHit = src.slice(src.indexOf('  _requirePlainHit('), src.indexOf('\n  }\n', src.indexOf('  _requirePlainHit(')));
  // nothing the player controls may run while the hit can still be undone (review finding 1)
  assert.match(plainHit, /System\.getCaller\(\)\.caller\.length == 0, "the player must call this directly/);
  assert.match(plainHit, /meta == null \|\| meta!\.hash\.length == 0, "only a plain wallet can hit/);
  assert.match(plainHit, /Arrays\.equal\(payer!\.bytes_value, player\), "the player must pay for their own hit"/);
  assert.match(plainHit, /list\.values\.length == 1, "a hit must be the only operation/);
  assert.match(plainHit, /payee == null \|\| payee!\.bytes_value\.length == 0 \|\| Arrays\.equal\(payee!\.bytes_value, player\)/);
  assert.match(plainHit, /rc!\.uint64_value >= minRc/);
  assert.match(b, /this\._requirePlainHit\(args\.player, first\.min_rc\);/);
  assert.match(a, /this\._requirePlainHit\(args\.player, first\.min_rc\);/);
  assert.ok(plainHit.indexOf('System.checkAuthority(') > plainHit.indexOf('getContractMetadata('), 'a wallet\'s code is ruled out before its authority is checked');
  assert.equal((src.match(/System\.checkAuthority\(/g) ?? []).length, 1);
  // AB-137: the aim uses up the day's turn (and rolls nothing); the hit needs an aim, and lands within the window after it
  assert.match(a, /const day = this\._now\(\) \/ DAY_MS;/);
  assert.match(a, /System\.require\(isNew \|\| day > p\.last_day, "already used today's turn/);
  assert.match(a, /p\.last_day = day;/);
  assert.doesNotMatch(a, /rollDamage\(/);
  assert.match(b, /System\.require\(p\.aim_height > 0 && p\.aim_seed\.length > 0, "aim first/);
  assert.match(b, /System\.require\(height >= p\.aim_height, "the hit can't come before its aim"\)/);
  assert.match(b, /System\.require\(height <= p\.aim_height \+ STRIKE_BLOCKS, "too late/);
  assert.match(b, /const day = p\.aim_day;/);
  assert.doesNotMatch(b, /last_day/);
  assert.match(b, /p\.aim_height = 0;[\s\S]*p\.aim_seed = new Uint8Array\(0\);/);
  assert.match(b, /if \(dmg > b\.left\) dmg = b\.left;/);
  assert.match(b, /const slain = dmg == b\.left;/);
  for (const fn of WRITES) {
    const w = body(fn);
    const firstWrite = w.indexOf('.put(');
    assert.ok(firstWrite > 0, fn);
    assert.ok(w.lastIndexOf('System.require(') < firstWrite, `${fn}: a check after a write`);
    for (const late of ['this._requirePlainHit(', 'this._signedByContractKey(', 'this._now(', 'rollDamage(']) {
      const at = w.lastIndexOf(late);
      if (at >= 0) assert.ok(at < firstWrite, `${fn}: ${late} after a write`);
    }
  }
  for (const w of [a, b]) {
    const auth = w.indexOf('this._requirePlainHit(');
    for (const r of ['this.players.get(', 'this.boss.get(', 'this.rounds.get(', 'this.damages.get(']) assert.ok(w.indexOf(r) < 0 || w.indexOf(r) > auth, `${r} before the signature check`);
  }
  assert.doesNotMatch(src, /_enter\(|_exit\(|LOCK_SPACE_ID/);
});

test('the damage: from the aim\'s and the hit\'s block ids, the wallet and the day, 1 to max_hit, checked multihash', () => {
  assert.match(src, /const digest = System\.hash\(Crypto\.multicodec\.sha2_256, msg\)!;/);
  assert.match(src, /digest\.length == 34 && digest\[0\] == 0x12 && digest\[1\] == 0x20/);
  assert.match(src, /return \(n % maxHit\) \+ 1;/);
  assert.match(src, /const id = System\.getHeadInfo\(\)\.head_topology!\.id;/);
  assert.match(body('hit'), /both\.set\(aimSeed, 0\);\s*both\.set\(seed, aimSeed\.length\);\s*dmg = rollDamage\(both, args\.player, day, s\.max_hit\);/);
  // one roll per aim: only the block right after the aim sets it, never the block the hit happens to land in
  assert.match(body('hit'), /const seed = this\._idOf\(p\.aim_height \+ 1\);/);
  assert.doesNotMatch(body('hit'), /_blockId\(/);
  const idOf = src.slice(src.indexOf('  _idOf('), src.indexOf('\n  }\n', src.indexOf('  _idOf(')));
  assert.match(idOf, /if \(top\.height == height\) return top\.id;\s*if \(top\.height == height \+ 1\) return top\.previous;\s*return new Uint8Array\(0\);/);
  assert.match(body('hit'), /const glancing = seed\.length == 0;[\s\S]*if \(glancing\) \{\s*dmg = s\.max_hit \/ GLANCE;\s*if \(dmg == 0\) dmg = 1;/);
  assert.match(body('aim'), /p\.aim_seed = seed;/);
});

test('the top 10 in plain JavaScript: the same steps as the contract, most damage first, ties keep the earlier', () => {
  const add = (list, player, total) => {
    const kept = list.filter((e) => e.player !== player);
    let pos = kept.findIndex((e) => e.damage < total);
    if (pos < 0) pos = kept.length;
    const top = [];
    for (let i = 0; i < kept.length && top.length < TOP_SIZE; i += 1) {
      if (i === pos) top.push({ player, damage: total });
      if (top.length < TOP_SIZE) top.push(kept[i]);
    }
    if (pos === kept.length && top.length < TOP_SIZE) top.push({ player, damage: total });
    return top;
  };
  let t = [];
  for (let i = 1; i <= 11; i += 1) t = add(t, `p${i}`, i * 10);
  assert.deepEqual(t.map((e) => e.damage), [110, 100, 90, 80, 70, 60, 50, 40, 30, 20]);
  t = add(t, 'p3', 110);
  assert.deepEqual(t.map((e) => `${e.player}:${e.damage}`).slice(0, 2), ['p11:110', 'p3:110']);
  assert.equal(new Set(t.map((e) => e.player)).size, t.length);
  assert.ok(src.includes('if (i == pos) top.push(makeEntry(args.player, total));'));
  assert.ok(src.includes('if (pos == kept.length && top.length < TOP_SIZE) top.push(makeEntry(args.player, total));'));
});

test('set up only from a clean start: every record space is checked empty, all three switches on, and the transaction is saved', () => {
  const clean = src.slice(src.indexOf('  _requireCleanStart('), src.indexOf('\n  }\n', src.indexOf('  _requireCleanStart(')));
  const maps = [...src.matchAll(/^ {2}(\w+): Storage\.Map</gm)].map((m) => m[1]);
  assert.equal(maps.length, 3);
  for (const m of maps) assert.ok(clean.includes(`this.${m}.getNext(empty) == null`), m);
  for (const s of ['call_contract', 'transaction_application', 'upload_contract']) assert.ok(clean.includes(`meta!.authorizes_${s}`), s);
  const b = body('initialize');
  assert.match(b, /this\._requireCleanStart\(\);/);
  assert.match(b, /n\.setup_transaction = System\.getTransactionField\("id"\)!\.bytes_value;\s*n\.setup_height = this\._height\(\);\s*this\.settings\.put\(n\);/);
  assert.match(b, /const n = new \w+\.settings\(\);/, 'starts from new settings');
  assert.match(clean, /this\.boss\.get\(\)!\.round == 0/);
  assert.match(b, /const b = new bossraid\.boss\(\);/);
  assert.ok(!TEMPLATE_CODE['459b218f34921d207f236714e1503964ebbc9906bc77443cf7919a0687d6e0b1'], 'build /2 is not accepted');
});
