// The claims contract's files: generated from one source, entry points right, build pinned, rules in the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryPoint, filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';

const { METHODS } = messages;
import { CLAIMS_ABI, ENTRY } from '../src/abi.js';
import { CLAIMS_SHA256, LIMITS, TEMPLATE } from '../src/claims.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/AirdropClaims.ts');

test('generated files are up to date (run: node scripts/contract-codegen.js tools/airdrop-claims/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points: sha256 of the name; the chain calls authorize; KCS-4 calls use the standard ids', () => {
  for (const [name] of METHODS) assert.equal(ENTRY[name], entryPoint(name), name);
  assert.equal(entryPoint('authorize'), 0x4a2dbd90);
  assert.match(read('assembly/index.ts'), /case 0x4a2dbd90: \{ \/\/ authorize/);
  assert.match(src, /const BALANCE_OF: u32 = 0x5c721497;/);
  assert.match(src, /const TRANSFER: u32 = 0x27f576ca;/);
  assert.match(src, /const BURN: u32 = 0x859facc5;/);
  assert.equal(entryPoint('balance_of'), 0x5c721497);
  assert.equal(entryPoint('transfer'), 0x27f576ca);
  assert.equal(entryPoint('burn'), 0x859facc5);
});

test('the ABI marks reads read-only and uses only types it defines', () => {
  const types = CLAIMS_ABI.koilib_types.nested.claims.nested;
  for (const [name, m] of Object.entries(CLAIMS_ABI.methods)) {
    assert.ok(types[m.argument.split('.')[1]], `${name} argument`);
    assert.ok(types[m.return.split('.')[1]], `${name} return`);
    assert.equal(m.read_only, name.startsWith('get_'), name);
  }
  assert.deepEqual(types.recipient.fields.address.options, { '(btype)': 'ADDRESS' });
  assert.deepEqual(types.recipient.fields.amount.options, { jstype: 'JS_STRING' });
});

test('the build is pinned and the page offers exactly that build', () => {
  const sha = read('wasm.sha256').trim();
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(CLAIMS_SHA256, sha);
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(pkg.devDependencies, { '@koinos/sdk-as': '1.5.1', assemblyscript: '0.27.29' });
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.packages[''].name, pkg.name);
  assert.equal(read('.npmrc').trim(), 'ignore-scripts=true');
});

test('the contract says the rules the page promises', () => {
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
  assert.match(src, new RegExp(`export const MAX_PER_CALL: u32 = ${LIMITS.perCall};`));
  assert.match(src, new RegExp(`export const MIN_EXPIRY_MS: u64 = ${LIMITS.minExpiryMs};`));
  assert.match(src, new RegExp(`export const MAX_EXPIRY_MS: u64 = ${LIMITS.maxExpiryMs};`));
  assert.match(src, new RegExp(`export const MAX_TITLE: i32 = ${LIMITS.title};`));
  // authorize: no to everything but a call this contract itself made, and new code only by the upgrade rule.
  const auth = src.slice(src.indexOf('authorize(args'));
  assert.match(auth, /r\.value = false;/);
  assert.match(auth, /authorization_type\.contract_call && args\.call != null/);
  assert.match(auth, /Arrays\.equal\(args\.call!\.caller, this\.contractId\)/);
  assert.match(auth, /authorization_type\.contract_upload\) r\.value = this\.upgrade\.allowsUpload\(\);/, 'new code only by the upgrade rule');
  assert.doesNotMatch(auth, /transaction_application/, 'transactions paid as this contract must stay refused');
  // create refuses to work unless all three switches are on.
  assert.match(src, /authorizes_upload_contract && meta!\.authorizes_call_contract && meta!\.authorizes_transaction_application/);
  // The only token moves: cancel (to the creator), claim (to the listed address), burn_expired.
  assert.equal((src.match(/transferOut\(c\.token/g) ?? []).length, 2);
  assert.equal((src.match(/burnOwn\(c\.token/g) ?? []).length, 1);
  // What is owed never goes below 0; balance_of runs before what is owed is read; create checks its number.
  assert.match(src, /System\.require\(o >= v,/);
  assert.ok(src.indexOf('const held = balanceOf(') < src.indexOf('const owed = this.owe(args.token)'));
  assert.match(src, /args\.expected_id == this\.state\.get\(\)!\.value \+ 1/);
  assert.match(src, /c\.expires == 0 \|\| c\.expires >= now\(\) \+ MIN_EXPIRY_MS/);
  // State is written before each token call.
  for (const fn of ['cancel', 'claim', 'burn_expired']) {
    const body = src.slice(src.indexOf(`  ${fn}(args`), src.indexOf('\n  }\n', src.indexOf(`  ${fn}(args`)));
    const call = Math.max(body.indexOf('transferOut('), body.indexOf('burnOwn('));
    assert.ok(body.indexOf('this.save(c)') < call && body.indexOf('this.release(') < call, `${fn}: state before the token call`);
  }
});

test('the page asks for the same number of entries per read as the contract allows', async () => {
  const src = readFileSync(new URL('../contract/assembly/AirdropClaims.ts', import.meta.url), 'utf8');
  const { MAX_SCAN } = await import('../src/claims.js');
  assert.equal(Number(/export const MAX_SCAN: u32 = (\d+);/.exec(src)[1]), MAX_SCAN);
});

test('creator-only actions need the creator to call directly, not only to have signed', () => {
  const src = readFileSync(new URL('../contract/assembly/AirdropClaims.ts', import.meta.url), 'utf8');
  // A plain wallet's signature authorizes every contract in its transaction: checkAccountAuthority alone
  // would let a dApp the creator signs for change their draft.
  // Two places: requireCreator, and a first-come claim (the claiming wallet itself, also directly).
  assert.equal((src.match(/System\.checkAccountAuthority\(/g) ?? []).length, 2, 'only inside requireCreator and the first-come claim');
  const claim = /\n  claim\(args[\s\S]*?\n  \}/.exec(src)[0];
  const direct = claim.indexOf('System.require(caller.length == 0,');
  assert.ok(direct > 0 && direct < claim.indexOf('System.checkAccountAuthority(args.address)'), 'first-come claim: direct call checked first');
  assert.ok(claim.indexOf('!this.entries.has(k)') > 0, 'first-come claim: once per wallet');
  assert.match(claim, /Arrays\.equal\(payer!\.bytes_value, args\.address\)/, 'first-come claim: the wallet pays for its own claim');
  assert.match(claim, /!Arrays\.equal\(txId\(\), c\.opened_tx\)/, 'first-come claim: not in the transaction that opened it');
  assert.match(claim, /amount >= args\.min_amount/, 'first-come claim: the least the person accepted');
  const helper = /requireCreator\(creator: Uint8Array, message: string\): void \{([\s\S]*?)\n  \}/.exec(src)[1];
  assert.match(helper, /System\.getCaller\(\)\.caller/);
  assert.match(helper, /caller\.length == 0 \|\| Arrays\.equal\(caller, creator\)/);
  for (const method of ['create', 'add_recipients', 'open', 'cancel']) {
    const body = new RegExp(`\\n  ${method}\\(args[\\s\\S]*?\\n  \\}`).exec(src)[0];
    assert.match(body, /this\.requireCreator\(/, method);
  }
});

test('first-come rules the page promises are in the contract', async () => {
  const { FIRST_COME } = await import('../src/claims.js');
  assert.match(src, new RegExp(`export const MAX_CLAIMS: u32 = ${FIRST_COME.maxClaims};`));
  assert.match(src, new RegExp(`export const MAX_RATE_PPM: u32 = ${FIRST_COME.maxRatePpm};`));
  assert.match(src, /const PPM: u64 = 1000000;/);
  // A first-come airdrop has no list; leftovers only burn once no claim is left (never back to the creator).
  assert.match(src, /System\.require\(c\.mode == LIST, "a first-come airdrop has no list"\);/);
  assert.match(src, /System\.require\(finished\(c\), "this airdrop has not ended yet"\);/);
  // The holders' token is asked before anything is written, and the airdrop is read again afterwards.
  const claim = /\n  claim\(args[\s\S]*?\n  \}/.exec(src)[0];
  assert.ok(claim.indexOf('balanceOf(c.eligible_token') < claim.indexOf('this.entries.put(k, e)'));
  assert.ok(claim.indexOf('const again = this.mustGet(args.id)') > claim.indexOf('balanceOf(c.eligible_token'));
});

test('AB-125: initialize refuses an address holding data in any space, and nothing changes before it', () => {
  const at = src.indexOf('  initialize(args: claims.initialize_args): claims.empty_object {');
  assert.ok(at > 0);
  const init = src.slice(at, src.indexOf('\n  }\n', at));
  for (const space of ['setup', 'state', 'campaigns', 'entries', 'locked', 'lock']) assert.match(init, new RegExp(`this\\.${space}\\.`), space);
  assert.match(init, /already holds data from other code/);
  assert.match(init, /this\.codeLocked\(\)/);
  assert.match(init, /this\.upgrade\.init\(args\.upgrader\);/, 'the upgrade wallet (or none: sealed) is set once, at set up');
  const spaces = [...src.matchAll(/const ([A-Z_]+)_SPACE_ID = (\d+);/g)].map((m) => m[1]);
  assert.deepEqual(spaces, ['STATE', 'CAMPAIGNS', 'CLAIMS', 'LOCKED', 'SETUP', 'LOCK']);
  for (const fn of ['create(args', 'add_recipients(args', 'open(args', 'cancel(args', 'claim(args', 'burn_expired(args']) {
    const i = src.indexOf(`  ${fn}`);
    // build 6 (audit 2026-12-21): the busy lock comes first, before any read or authority check; _enter checks the set-up
    assert.equal(src.slice(i).split('\n')[1].trim(), 'this._enter();', fn);
  }
  assert.match(src.slice(src.indexOf('  _enter(): void {'), src.indexOf('  _exit(): void {')), /this\.mustBeSetUp\(\);/);
  // the creator's authority is checked before the airdrop is read for use, so the copy used is the one after the check
  for (const fn of ['add_recipients(args', 'open(args', 'cancel(args']) {
    const body = src.slice(src.indexOf(`  ${fn}`), src.indexOf('\n  }\n', src.indexOf(`  ${fn}`)));
    assert.ok(body.indexOf('this.requireCreator(') < body.indexOf('const c = this.mustGet(args.id);'), fn);
  }
});
