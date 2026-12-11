// The multisig's contract files: generated from one source, entry points right, build pinned, and the
// rules the page promises are in the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryPoint, filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, MULTISIG_ABI } from '../src/abi.js';
import { LIMITS, RETRY_MS, RUN_RC_LIMIT, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/multisig.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/Multisig.ts');
const body = (name) => src.slice(src.indexOf(`  ${name}(`), src.indexOf('\n  }\n', src.indexOf(`  ${name}(`)));

test('generated files are up to date (run: node scripts/contract-codegen.js tools/multisig/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points: one per method, plus authorize; replace_owner matches the contract\'s constant', () => {
  assert.equal(Object.keys(ENTRY).length, messages.METHODS.length);
  for (const [name] of messages.METHODS) assert.equal(MULTISIG_ABI.methods[name].entry_point, entryPoint(name), name);
  assert.match(read('assembly/index.ts'), /case 0x4a2dbd90: \{ \/\/ authorize/);
  assert.equal(new Set(Object.values(ENTRY)).size, messages.METHODS.length);
  assert.match(src, new RegExp(`REPLACE_OWNER_ENTRY: u32 = 0x${entryPoint('replace_owner').toString(16)};`));
});

test('the ABI marks reads read-only and uses only types it defines', () => {
  const types = MULTISIG_ABI.koilib_types.nested.multisig.nested;
  const reads = ['get_info', 'get_proposal', 'get_proposals'];
  for (const [name, m] of Object.entries(MULTISIG_ABI.methods)) {
    assert.ok(types[m.argument.split('.')[1]], `${name} argument`);
    assert.ok(types[m.return.split('.')[1]], `${name} return`);
    assert.equal(m.read_only, reads.includes(name), name);
  }
  assert.deepEqual(types.call.fields.contract_id.options, { '(btype)': 'ADDRESS' });
  assert.deepEqual(types.wallet_info.fields.owners.options, { '(btype)': 'ADDRESS' });
});

test('the build is pinned: wasm.sha256 is the newest published template', () => {
  const sha = read('wasm.sha256').trim();
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(TEMPLATE_SHA256, sha);
  assert.equal(TEMPLATE_CODE[sha], TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}"`));
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(pkg.devDependencies, { '@koinos/sdk-as': '1.5.1', assemblyscript: '0.27.29' });
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].name, pkg.name);
  assert.equal(read('.npmrc').trim(), 'ignore-scripts=true');
});

test('the code keeps the promises the page makes', () => {
  // Sealed: authorize allows only the wallet's own calls while a proposal runs, and paying for one run.
  assert.match(src, /if \(i\.template\.length == 0\) return new authority\.authorize_result\(isSignedBy\(this\.contractId\)\);/);
  assert.match(src, /return new authority\.authorize_result\(Arrays\.equal\(args\.call!\.caller, this\.contractId\) && this\.held\(\)\);\n\s+\}\n\s+\/\/ Paying for one run of a ready proposal \(see paysForRun\)\.\n\s+if \(args\.type == authority\.authorization_type\.transaction_application\) return new authority\.authorize_result\(this\.paysForRun\(i\)\);\n\s+return new authority\.authorize_result\(false\);/);
  assert.match(src, /meta!\.authorizes_call_contract && meta!\.authorizes_transaction_application && meta!\.authorizes_upload_contract/);
  // 2 of 3, fixed.
  assert.match(src, /export const OWNERS: i32 = 3;/);
  assert.match(src, /export const THRESHOLD: u32 = 2;/);
  // Calls run in exactly one place: execute, under the lock; the proposal is marked done only after every call
  // worked, and a failed call reverts (audit AB-029: never System.fail, which a calling contract could ignore).
  assert.equal([...src.matchAll(/System\.call\(/g)].length, 1);
  const run = body('execute');
  assert.ok(run.indexOf('p.status = DONE') > run.indexOf('System.revert(`call '), 'marked done after the calls worked');
  assert.ok(run.indexOf('this.enter()') < run.indexOf('System.call('), 'the lock is held while the calls run');
  assert.match(run, /this\.leave\(\);\n\s+return /);
  assert.doesNotMatch(body('approve'), /System\.call\(/, 'approving never runs anything');
  // Every owner method checks the owner's authority and takes the guard.
  for (const name of ['propose', 'approve', 'revoke', 'cancel']) {
    const b = body(name);
    assert.match(b, /this\.ready\(\);\n\s+this\.enter\(\);\n\s+this\.requireOwner\(i, args\.(proposer|owner)\);/, `${name} checks owner and guard`);
    assert.match(b, /this\.leave\(\);\n\s+return /, `${name} drops the guard`);
  }
  assert.match(body('requireOwner'), /System\.requireAuthority\(authority\.authorization_type\.contract_call, owner\);/);
  // Never through another contract: a plain wallet's signature authorizes every contract in its transaction.
  assert.match(body('requireOwner'), /caller\.length == 0 \|\| Arrays\.equal\(caller, owner\), "owners must call the wallet directly/);
  // Only the wallet itself swaps owners, and only while a proposal runs; it may call itself for nothing else.
  assert.match(body('replace_owner'), /Arrays\.equal\(caller\.caller, this\.contractId\) && this\.held\(\)/);
  assert.match(body('propose'), /c\.entry_point == REPLACE_OWNER_ENTRY, "the wallet can only call itself to swap an owner"/);
  // A clean start.
  assert.match(src, /already holds data from other code/);
  assert.match(src, /n\.setup_transaction = System\.getTransactionField\("id"\)!\.bytes_value;/);
  // Limits match the page.
  assert.match(src, /MIN_LIFE_MS: u64 = 60 \* 1000/);
  assert.equal(LIMITS.minLifeMs, 60_000);
  assert.match(src, /MAX_LIFE_MS: u64 = 30 \* 24 \* 3600 \* 1000/);
  assert.equal(LIMITS.maxLifeMs, 30 * 86_400_000);
  assert.match(src, /MAX_CALLS: u32 = 5;/);
  assert.equal(LIMITS.maxCalls, 5);
  assert.match(src, /MAX_ARGS_BYTES: i32 = 4096;/);
  assert.equal(LIMITS.maxArgsBytes, 4096);
  assert.match(src, /MAX_TOTAL_ARGS_BYTES: i32 = 4096;/);
  assert.equal(LIMITS.maxTotalArgsBytes, 4096);
  assert.match(body('propose'), /total <= MAX_TOTAL_ARGS_BYTES/);
  assert.match(src, /RUN_RC_LIMIT: u64 = 1_000_000_000;/);
  assert.equal(RUN_RC_LIMIT, 1_000_000_000n);
  assert.match(src, /RETRY_MS: u64 = 2 \* 60 \* 1000;/);
  assert.equal(RETRY_MS, 120_000);
  // The wallet's own history shows its proposals.
  assert.match(src, /\[owner, this\.contractId\]/);
});

test('AB-121: approve carries the hash of the exact calls; AB-032: a run is paid by the wallet and signed by no owner', async () => {
  const { createHash } = await import('node:crypto');
  const entry = (n) => Number.parseInt(createHash('sha256').update(n).digest('hex').slice(0, 8), 16);
  assert.equal(Number(src.match(/const EXECUTE_ENTRY: u32 = (0x[0-9a-f]{8});/)[1]), entry('execute'));
  assert.equal(ENTRY.execute, entry('execute'));
  const approve = body('approve');
  assert.match(approve, /System\.require\(Arrays\.equal\(args\.calls_hash, callsHash\(p\.calls\)\),/);
  assert.ok(approve.indexOf('callsHash(p.calls)') < approve.indexOf('p.approvals.push'), 'checked before the approval counts');
  assert.match(src, /l\.calls = calls;\n\s+return sha256\(Protobuf\.encode\(l, multisig\.call_list\.encode\)\);/);
  const run = body('execute');
  for (const must of ['System.getCaller().caller.length == 0', 'Arrays.equal(payer!.bytes_value, this.contractId)',
    'indexOf(i.owners, who[k]) < 0 && !Arrays.equal(who[k], this.contractId)', 'System.require(why.length == 0, why);']) {
    assert.ok(run.includes(must), must);
    assert.ok(run.indexOf(must) < run.indexOf('System.call('), `${must} before any call runs`);
  }
  const pays = body('paysForRun');
  for (const must of ['System.getCaller().caller.length != 0) return false', '!Arrays.equal(payer.bytes_value, this.contractId)) return false',
    'rc.uint64_value > RUN_RC_LIMIT) return false', 'ops.length != 1 || ops[0].call_contract == null) return false',
    'c.entry_point != EXECUTE_ENTRY) return false', 'if (who.length == 0) return false',
    'indexOf(i.owners, who[k]) >= 0 || Arrays.equal(who[k], this.contractId)) return false',
    'this.whyNotRunnable(i, p).length > 0) return false', 'now < p!.last_try_ms + RETRY_MS) return false']) {
    assert.ok(pays.includes(must), must);
  }
  assert.ok(pays.indexOf('p!.last_try_ms = now;') > pays.indexOf('RETRY_MS) return false'), 'a try is noted only once every check passed');
  const why = body('whyNotRunnable');
  for (const must of ['p.status != WAITING', 'this.now() > p.expires_ms', 'p.owners_version != i.owners_version', 'this.countApprovals(i, p) < THRESHOLD']) assert.ok(why.includes(must), must);
});
