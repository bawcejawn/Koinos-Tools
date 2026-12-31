// The token lock's contract files: generated from one source, entry points right, build pinned, and the
// rules the page promises are in the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryPoint, filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, TOKEN_LOCK_ABI } from '../src/abi.js';
import { LIMITS, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256, TEMPLATE_V1 } from '../src/lock.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/TokenLock.ts');

test('generated files are up to date (run: node scripts/contract-codegen.js tools/token-lock/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points: one per method, plus authorize where the chain calls it', () => {
  assert.equal(Object.keys(ENTRY).length, messages.METHODS.length);
  for (const [name] of messages.METHODS) assert.equal(TOKEN_LOCK_ABI.methods[name].entry_point, entryPoint(name), name);
  assert.equal(entryPoint('authorize'), 0x4a2dbd90);
  assert.match(read('assembly/index.ts'), /case 0x4a2dbd90: \{ \/\/ authorize/);
  assert.equal(new Set(Object.values(ENTRY)).size, messages.METHODS.length, 'no two methods share an entry point');
});

test('the ABI marks reads read-only and uses only types it defines', () => {
  const types = TOKEN_LOCK_ABI.koilib_types.nested.token_lock.nested;
  const reads = ['get_info', 'get_lock', 'get_locks', 'get_locks_by_token', 'get_locks_by_beneficiary', 'get_pool', 'get_pools', 'get_stake', 'held'];
  for (const [name, m] of Object.entries(TOKEN_LOCK_ABI.methods)) {
    assert.ok(types[m.argument.split('.')[1]], `${name} argument`);
    assert.ok(types[m.return.split('.')[1]], `${name} return`);
    assert.equal(m.read_only, reads.includes(name), name);
  }
  assert.deepEqual(types.lock.fields.beneficiary.options, { '(btype)': 'ADDRESS' });
  assert.deepEqual(types.lock.fields.amount.options, { jstype: 'JS_STRING' });
});

test('older builds stay recognized; the first build is still listed', () => {
  assert.equal(TEMPLATE_CODE.ce22fdddf6fa4e9fff919ab156a143f73f8753e70bd0e4257134b84a415d4610, TEMPLATE_V1);
  assert.equal(TEMPLATE_CODE['8a2f7ef11dccf7e6cf6af75b7dd071e03dd669aba921c45ebcc3e0a93b63f9f6'], TEMPLATE_V1);
  assert.notEqual(TEMPLATE_SHA256, 'ce22fdddf6fa4e9fff919ab156a143f73f8753e70bd0e4257134b84a415d4610');
});

test('rewards per staked unit go through the one helper that is right at every total', () => {
  assert.match(src, /total == TWO_63/);
  assert.equal([...src.matchAll(/perStaked\(/g)].length, 3, 'the helper, the main reward and the bonus');
  assert.equal(TEMPLATE_CODE[Object.keys(TEMPLATE_CODE).find((k) => k.startsWith('6198abf0'))], TEMPLATE, 'the build before is still known');
});

test('the build is pinned: wasm.sha256 is the newest published template', () => {
  const sha = read('wasm.sha256').trim();
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(TEMPLATE_SHA256, sha);
  assert.equal(TEMPLATE_CODE[sha], TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}"`));
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(pkg.devDependencies, { '@koinos/sdk-as': '1.5.1', assemblyscript: '0.27.29' });
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.packages[''].name, pkg.name);
  assert.equal(read('.npmrc').trim(), 'ignore-scripts=true');
});

test('the code keeps the promises the page makes', () => {
  // No owner: no method changes rules, and authorize refuses everything once set up, except own calls.
  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /owner/i);
  assert.match(src, /if \(i\.template\.length == 0\) return new authority\.authorize_result\(isSignedBy\(this\.contractId\)\);/);
  assert.match(src, /return new authority\.authorize_result\(Arrays\.equal\(args\.call!\.caller, this\.contractId\)\);\n\s+\}\n\s+return new authority\.authorize_result\(false\);/);
  assert.match(src, /meta!\.authorizes_call_contract && meta!\.authorizes_transaction_application && meta!\.authorizes_upload_contract/);
  // Tokens move only in payOut (out, to a lock's wallet or a staker) and takeDeposit (in, from the wallet that
  // called, measured: AB-030).
  assert.equal([...src.matchAll(/this\.tokenSend\(/g)].length, 2, 'payOut and takeDeposit');
  assert.equal([...src.matchAll(/System\.call\(tokenId, TRANSFER_ENTRY/g)].length, 1, 'one place moves tokens, and it reverts on failure');
  assert.match(src, /if \(res\.code != 0\) System\.revert\(refused\);/);
  const take = src.slice(src.indexOf('  takeDeposit('), src.indexOf('\n  }\n', src.indexOf('  takeDeposit(')));
  assert.match(take, /this\.tokenSend\(tokenId, from, this\.contractId, amount,/);
  assert.match(take, /after >= before && after - before == amount/);
  assert.doesNotMatch(take, /balance - held >= amount/, 'tokens already here are never booked');
  assert.equal([...src.matchAll(/this\.payOut\(/g)].length, 3, 'claim_lock, unstake, claimOf (rewards and bonus)');
  // No re-entry: every method that changes anything takes the guard first and drops it last.
  for (const name of ['create_lock', 'claim_lock', 'set_beneficiary', 'extend_lock', 'create_pool', 'fund_pool', 'fund_bonus', 'set_pool_admin', 'loosen_pool_limits', 'stake', 'unstake', 'claimOf']) {
    const body = src.slice(src.indexOf(`  ${name}(args`), src.indexOf('\n  }\n', src.indexOf(`  ${name}(args`)));
    assert.match(body, /this\.ready\(\);\n\s+this\.enter\(\);/, `${name} takes the guard`);
    assert.match(body, /this\.leave\(\);\n\s+return /, `${name} drops the guard`);
  }
  // Actions in a person's name only from the wallet itself, never through another contract the wallet
  // signed a transaction for.
  assert.match(src, /System\.require\(caller\.length == 0 \|\| Arrays\.equal\(caller, account\)/);
  for (const [name, who] of [['set_beneficiary', 'l.beneficiary'], ['extend_lock', 'l.beneficiary'], ['set_pool_admin', 'p.admin'], ['fund_bonus', 'p.admin'], ['loosen_pool_limits', 'p.admin']]) {
    const body = src.slice(src.indexOf(`  ${name}(args`), src.indexOf('\n  }\n', src.indexOf(`  ${name}(args`)));
    assert.ok(body.includes(`this.requireDirect(${who});`), `${name} requires a direct call`);
    assert.doesNotMatch(body, /System\.requireAuthority/, `${name} uses requireDirect only`);
  }
  // Every check in a person's name goes through requireDirect: the only other authority check is the
  // token lock's own (initialize).
  const checks = [...src.matchAll(/System\.requireAuthority\(authority\.authorization_type\.contract_call, ([\w.]+)\)/g)].map((m) => m[1]);
  assert.deepEqual(checks.sort(), ['account', 'this.contractId']);
  for (const who of ['args.creator', 'args.admin', 'p.admin', 'args.staker']) assert.ok(src.includes(`this.requireDirect(${who});`), who);
  // The stake comes from the staker's own wallet, so only the staker may stake (also: a stake restarts the
  // lock, so tiny stakes in someone's name could otherwise keep them locked forever).
  const stakeBody = src.slice(src.indexOf('  stake(args'), src.indexOf('\n  }\n', src.indexOf('  stake(args')));
  assert.match(stakeBody, /\n    this\.requireDirect\(args\.staker\);/);
  // An early exit gives up rewards only when the call says so.
  assert.match(src, /System\.require\(args\.accept_forfeit, /);
  // A clean start: initialize refuses an address with data from earlier code, and saves its proof.
  assert.match(src, /already holds data from other code/);
  assert.match(src, /n\.setup_transaction = System\.getTransactionField\("id"\)!\.bytes_value;/);
  // A payout counts only when the balance really fell by the amount.
  assert.match(src, /before - after == amount/);
  // New rewards never slow a running payout; vesting can not start in the past.
  assert.match(src, /rate >= oldRate/);
  assert.match(src, /the start date can not be in the past/);
  // Unstake never depends on the reward token.
  const unstake = src.slice(src.indexOf('  unstake('), src.indexOf('  claimOf('));
  assert.doesNotMatch(unstake, /reward_token|bonus_token/);
  // Pool options (template /2): fixed at creation; the admin can only loosen the limits.
  assert.match(src, /"the minimum stake can only go down"/);
  assert.match(src, /"the most per wallet can only go up or be removed"/);
  assert.match(src, /"the most in all can only go up or be removed"/);
  assert.match(src, /MAX_STAKE_LOCK_MS: u64 = 365 \* 24 \* 3600 \* 1000/);
  assert.match(src, /MAX_START_DELAY_MS: u64 = 365 \* 24 \* 3600 \* 1000/);
  assert.match(src, /MAX_DECAY_STEPS: u32 = 8;/);
  assert.equal(LIMITS.maxStakeLockMs, 365 * 24 * 3600 * 1000);
  assert.equal(LIMITS.maxDecaySteps, 8);
  // A locked stake leaves early only in an early-exit pool, and then gives its unclaimed rewards back.
  assert.match(unstake, /System\.require\(p\.early_exit, "these staked tokens are locked until/);
  assert.match(unstake, /this\.giveBack\(p, owed, false, now\);/);
  // Rewards given back count against the same cap as funded ones (no counter can overflow).
  assert.match(src, /const room = U64\.MAX_VALUE - funded - recycled - waiting;/);
  // In an early-exit pool rewards wait for the lock time.
  assert.match(src, /!p\.early_exit \|\| now >= s\.unlock_ms/);
  // No pool option method can set or move anything the options fixed.
  for (const field of ['lock_ms', 'early_exit', 'schedule', 'decay_steps', 'start_ms', 'bonus_token']) {
    const sets = [...src.matchAll(new RegExp(`p\\.${field} = `, 'g'))].length;
    assert.equal(sets, 1, `${field} is set once, in create_pool`);
  }
  // Limits match the page.
  assert.match(src, new RegExp(`MAX_LOCK_MS: u64 = 100 \\* 365 \\* 24 \\* 3600 \\* 1000`));
  assert.equal(LIMITS.maxLockMs, 100 * 365 * 24 * 3600 * 1000);
  assert.match(src, /MIN_REWARD_MS: u64 = 60 \* 1000/);
  assert.equal(LIMITS.minRewardMs, 60_000);
  assert.match(src, /MAX_REWARD_MS: u64 = 5 \* 365 \* 24 \* 3600 \* 1000/);
  assert.equal(LIMITS.maxRewardMs, 5 * 365 * 24 * 3600 * 1000);
});
