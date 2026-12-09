// The multisig's contract files: generated from one source, entry points right, build pinned, and the
// rules the page promises are in the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryPoint, filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, MULTISIG_ABI } from '../src/abi.js';
import { LIMITS, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/multisig.js';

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
  // Sealed: authorize allows only the wallet's own calls once set up.
  assert.match(src, /if \(i\.template\.length == 0\) return new authority\.authorize_result\(isSignedBy\(this\.contractId\)\);/);
  assert.match(src, /return new authority\.authorize_result\(Arrays\.equal\(args\.call!\.caller, this\.contractId\) && this\.held\(\)\);\n\s+\}\n\s+return new authority\.authorize_result\(false\);/);
  assert.match(src, /meta!\.authorizes_call_contract && meta!\.authorizes_transaction_application && meta!\.authorizes_upload_contract/);
  // 2 of 3, fixed.
  assert.match(src, /export const OWNERS: i32 = 3;/);
  assert.match(src, /export const THRESHOLD: u32 = 2;/);
  // Calls run in exactly one place: approve, under the lock; the proposal is marked done only after every call
  // worked, and a failed call reverts (audit AB-029: never System.fail, which a calling contract could ignore).
  assert.equal([...src.matchAll(/System\.call\(/g)].length, 1);
  const approve = body('approve');
  assert.ok(approve.indexOf('p.status = DONE') > approve.indexOf('System.revert(`call '), 'marked done after the calls worked');
  assert.ok(approve.indexOf('this.enter()') < approve.indexOf('System.call('), 'the lock is held while the calls run');
  assert.match(approve, /this\.countApprovals\(i, p\) >= THRESHOLD/);
  // Every method that changes anything checks the owner's authority and takes the guard.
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
  // The wallet's own history shows its proposals.
  assert.match(src, /\[owner, this\.contractId\]/);
});

test('AB-032: a proposal can never move an owner\'s own coins; AB-036: authorize only while a proposal runs', async () => {
  const { createHash } = await import('node:crypto');
  const entry = (n) => Number.parseInt(createHash('sha256').update(n).digest('hex').slice(0, 8), 16);
  for (const [name, c] of [['transfer', 'TRANSFER_ENTRY'], ['approve', 'APPROVE_ENTRY'], ['burn', 'BURN_ENTRY'], ['transfer_from', 'TRANSFER_FROM_ENTRY'], ['set_approval_for_all', 'APPROVAL_FOR_ALL_ENTRY']]) {
    const m = src.match(new RegExp(`const ${c}: u32 = (0x[0-9a-f]{8});`));
    assert.ok(m, c);
    assert.equal(Number(m[1]), entry(name), name);
  }
  const check = src.slice(src.indexOf('function checkCall('), src.indexOf('\n}\n', src.indexOf('function checkCall(')));
  assert.match(check, /System\.require\(fromIsSelfOnly\(c\.args, self\)/, 'token calls name this wallet as from/owner');
  // Every field is read: a repeated field 1 (a decoder keeps the LAST copy) or a padded tag is refused (review of AB-032).
  const only = src.slice(src.indexOf('function fromIsSelfOnly('), src.indexOf('\n}\n', src.indexOf('function fromIsSelfOnly(')));
  assert.match(only, /seen\.has\(field\)\) return false/);
  assert.match(only, /len != 25 \|\| !Arrays\.equal\(args\.slice\(start, start \+ 25\), self\)/);
  assert.match(only, /return from;/);
  const varint = src.slice(src.indexOf('function readVarint('), src.indexOf('\n}\n', src.indexOf('function readVarint(')));
  assert.match(varint, /x == 0 && p - start > 1\) return false/, 'shortest form only');
  assert.match(check, /!containsBytes\(c\.args, owners\[k\]\)/, 'other calls name no owner');
  const propose = src.slice(src.indexOf('  propose(args'), src.indexOf('\n  }\n', src.indexOf('  propose(args')));
  assert.match(propose, /checkCall\(this\.contractId, i\.owners, c\);/);
  const approve = src.slice(src.indexOf('  approve(args'), src.indexOf('\n  }\n', src.indexOf('  approve(args')));
  assert.ok(approve.indexOf('checkCall(this.contractId, i.owners, c);') > 0);
  assert.ok(approve.indexOf('checkCall(this.contractId, i.owners, c);') < approve.indexOf('System.call('), 'checked again right before each call runs');
});
