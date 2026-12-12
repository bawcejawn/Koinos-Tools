// The swap contracts: generated files, fingerprints, and the safety rules written into their code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { entryPoint, filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, HTLC_ABI } from '../src/abi.js';
import { TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/koinos.js';
import { CREATION_CODE, RUNTIME_CODE } from '../src/evm.js';
import { DEPLOYMENTS } from '../src/chains.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const as = read('contract/assembly/Htlc.ts');
const code = (src) => src.replace(/\/\/.*$/gm, '');
const sol = read('evm/HtlcSwap.sol');

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/cross-chain-swap/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(`contract/${file}`), text, file);
});

test('entry points are the first 4 bytes of sha256(method name)', () => {
  for (const [name, ep] of Object.entries(ENTRY)) {
    assert.equal(ep, Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16));
    assert.equal(HTLC_ABI.methods[name].entry_point, ep);
    assert.equal(entryPoint(name), ep);
  }
  assert.match(as, /const BALANCE_OF: u32 = 0x5c721497;/);
  assert.match(as, /const TRANSFER: u32 = 0x27f576ca;/);
});

test('hashlock and secret are shown as hex, not base64', () => {
  assert.equal(HTLC_ABI.koilib_types.nested.htlc.nested.lock_args.fields.hashlock.options['(btype)'], 'HEX');
  assert.equal(HTLC_ABI.koilib_types.nested.htlc.nested.claim_args.fields.secret.options['(btype)'], 'HEX');
  assert.match(read('contract/htlc.proto'), /bytes secret = 2 \[\(koinos\.btype\) = HEX\];/);
});

test('the pages accept exactly the builds CI makes (Koinos wasm and EVM runtime code)', () => {
  assert.equal(read('contract/wasm.sha256').trim(), TEMPLATE_SHA256);
  assert.equal(TEMPLATE_CODE[TEMPLATE_SHA256], TEMPLATE);
  assert.match(as, new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
  const runtime = read('evm/runtime.sha256').trim();
  assert.equal(RUNTIME_CODE[runtime], 'koinos-tools-htlc/4');
  assert.match(sol, new RegExp(`TEMPLATE = "${RUNTIME_CODE[runtime]}";`));
  // A Few Pools' fee version (evm/HtlcSwapFee.sol): its own fingerprint file
  const feeRuntime = read('evm/runtime-fee.sha256').trim();
  assert.equal(RUNTIME_CODE[feeRuntime], 'afp-htlc-fee/3');
  assert.match(read('evm/HtlcSwapFee.sol'), new RegExp(`TEMPLATE = "${RUNTIME_CODE[feeRuntime]}";`));
  assert.deepEqual(Object.keys(RUNTIME_CODE).sort(), [runtime, feeRuntime].sort(), 'no other build accepted');
  // AB-151: the creation code a page may deploy is pinned too (evm/creation.sha256, checked by the build)
  assert.deepEqual(CREATION_CODE, { [read('evm/creation.sha256').trim()]: RUNTIME_CODE[runtime] });
});

test('read-only methods are marked so', () => {
  for (const m of ['get_info', 'get_lock']) assert.equal(HTLC_ABI.methods[m].read_only, true, m);
  for (const m of ['lock', 'claim', 'refund']) assert.equal(HTLC_ABI.methods[m].read_only, false, m);
});

test('Koinos: authorize lets only the contract itself move its tokens, and never allows new code', () => {
  const auth = as.slice(as.indexOf('authorize(args: authority.authorize_arguments)'));
  assert.match(auth, /contract_call\) \{\s*const ok = args\.call != null && args\.call!\.caller\.length > 0 && Arrays\.equal\(args\.call!\.caller, this\.contractId\);/);
  assert.match(auth, /return new authority\.authorize_result\(false\);\s*\}\s*\}\s*$/);
  assert.doesNotMatch(code(as), /announce_upgrade|set_owner|pause\(|mint\(|upload_contract\(/);
});

test('Koinos: every change takes the busy flag first, and claim checks the full SHA-256 multihash', () => {
  for (const fn of ['lock', 'claim', 'refund']) {
    const start = as.indexOf(`  ${fn}(args:`);
    const body = as.slice(start, as.indexOf('\n  }\n', start));
    assert.match(body, /^ {2}\w+\(args: [^)]+\): htlc\.lock \{\n {4}this\._enter\(\);/, `${fn}: _enter() is the first line`);
    for (const c of ['this._pull(', 'this._push(']) {
      if (body.includes(c)) assert.ok(body.indexOf(c) < body.indexOf('this._exit();'), `${fn}: ${c} before unlock`);
    }
  }
  assert.match(as, /digest\.length == 34 && digest\[0\] == 0x12 && digest\[1\] == 0x20/);
  assert.match(as, /Arrays\.equal\(digest\.slice\(2\), l\.hashlock\)/);
  assert.match(as, /const MIN_MS: u64 = 3600 \* 1000;/);
});

test('EVM: no owner, every change guarded, exact amounts, safe token calls', () => {
  assert.doesNotMatch(code(sol), /onlyOwner|Ownable|selfdestruct|delegatecall|upgrade|admin/i);
  for (const fn of ['lock', 'claim', 'refund']) assert.match(sol, new RegExp(`function ${fn}\\([^)]*\\) external (payable )?once`), fn);
  assert.match(sol, /require\(got == amount,/);
  assert.match(sol, /ret\.length == 0 \|\| abi\.decode\(ret, \(bool\)\)/);
  assert.match(sol, /sha256\(abi\.encodePacked\(secret\)\) == l\.hashlock/);
  assert.match(sol, /pragma solidity 0\.8\.28;/);
});

test('no swap contract is pinned on any chain until Carl deploys one (test networks only)', () => {
  assert.deepEqual(Object.keys(DEPLOYMENTS), []);
});

test('Koinos: lock accepts only a direct call or the sender\'s own smart wallet, never another contract', () => {
  const at = as.indexOf('System.checkAuthority(authority.authorization_type.contract_call, args.sender)');
  const before = as.slice(as.lastIndexOf('lock(args: htlc.lock_args)', at), at);
  assert.match(before, /const caller = System\.getCaller\(\)\.caller;\s*System\.require\(caller\.length == 0 \|\| Arrays\.equal\(caller, args\.sender\),/);
  const lib = read('src/koinos.js');
  assert.match(lib, /await checkSetupAccount\(provider, htlc, \{ network \}\);/);
  assert.match(lib, /await assertNoAllowances\(provider, htlc, \[args\.token\]/);
});
