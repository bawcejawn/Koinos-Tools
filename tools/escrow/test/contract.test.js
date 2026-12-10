// The escrow contract's generated files, fingerprint and safety switches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { entryPoint, filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, ESCROW_ABI } from '../src/abi.js';
import { DEPLOYMENTS, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/escrow.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/escrow/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points are the first 4 bytes of sha256(method name)', () => {
  assert.equal(entryPoint('balance_of'), 0x5c721497);
  assert.equal(entryPoint('transfer'), 0x27f576ca);
  for (const [name, ep] of Object.entries(ENTRY)) {
    assert.equal(ep, Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16));
    assert.equal(ESCROW_ABI.methods[name].entry_point, ep);
  }
  const src = read('assembly/Escrow.ts');
  assert.match(src, /const BALANCE_OF: u32 = 0x5c721497;/);
  assert.match(src, /const TRANSFER: u32 = 0x27f576ca;/);
});

test('the page offers exactly the build CI makes', () => {
  assert.equal(read('wasm.sha256').trim(), TEMPLATE_SHA256);
  assert.equal(TEMPLATE_CODE[TEMPLATE_SHA256], TEMPLATE);
  assert.match(read('assembly/Escrow.ts'), new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
});

test('read-only methods are marked so wallets and explorers treat them as reads', () => {
  for (const m of ['get_info', 'get_deal', 'get_deals', 'get_account_deals']) assert.equal(ESCROW_ABI.methods[m].read_only, true, m);
  for (const m of ['create', 'take', 'cancel']) assert.equal(ESCROW_ABI.methods[m].read_only, false, m);
});

test('authorize lets only the contract itself act for its address, and never allows new code', () => {
  const src = read('assembly/Escrow.ts');
  const auth = src.slice(src.indexOf('authorize(args: authority.authorize_arguments)'));
  assert.match(auth, /contract_call\) \{\s*const ok = args\.call != null && args\.call!\.caller\.length > 0 && Arrays\.equal\(args\.call!\.caller, this\.contractId\);/);
  assert.match(auth, /return new authority\.authorize_result\(false\);\s*\}\s*\}\s*$/);
  assert.doesNotMatch(src, /announce_upgrade|set_owner|pause\(|mint\(/);
});

test('every change takes the reentrancy lock before calling a token', () => {
  const src = read('assembly/Escrow.ts');
  for (const fn of ['create', 'take', 'cancel']) {
    const body = src.slice(src.indexOf(`  ${fn}(args:`), src.indexOf('\n  }\n', src.indexOf(`  ${fn}(args:`)));
    const lock = body.indexOf('this._enter();');
    assert.ok(lock > 0, fn);
    for (const call of ['this._pull(', 'this._push(', 'this._send(']) {
      const at = body.indexOf(call);
      if (at >= 0) assert.ok(at > lock, `${fn}: ${call} before the lock`);
    }
    assert.ok(body.indexOf('this._exit();') > body.lastIndexOf('this._p'), `${fn}: unlock after the token calls`);
  }
});

test('the live mainnet escrow is pinned (uploaded by Carl 2026-12-06, code 00792685...8ad3)', () => {
  assert.equal(DEPLOYMENTS.mainnet, '1JdWbd5SrK4rkmqNABubLr4q8JPbpq5vhJ');
  assert.ok(TEMPLATE_CODE['00792685493a145c3cf2b9362105662f1a64f1a96c417ec0de7599c1f5938ad3']);
});

test('the TEST-ONLY attack contracts are generated from their messages.js and never shipped', async () => {
  const { BUILT_CODE, TOOL_SOURCES } = await import('../../../scripts/build-site.js');
  for (const name of ['reenter-wallet', 'fee-token', 'relay', 'freeze-token', 'sender-tax-token', 'ignore-fail', 'later-tax-token']) {
    const m = await import(`../e2e/contracts/${name}/messages.js`);
    const dir = new URL(`../e2e/contracts/${name}/`, import.meta.url);
    for (const [file, text] of Object.entries(filesFor(m))) assert.equal(readFileSync(new URL(file, dir), 'utf8'), text, `${name}/${file}`);
    assert.match(readFileSync(new URL('messages.js', dir), 'utf8'), /TEST ONLY/);
  }
  assert.ok(!TOOL_SOURCES.some((d) => d.includes('e2e')));
  assert.ok(!BUILT_CODE.some(([from]) => from.includes('test-contracts')));
});

test('actions for a person accept only a direct call or the person\'s own smart wallet, never another contract', () => {
  const src = read('assembly/Escrow.ts');
  assert.match(src, /_requireAuthority\(account: Uint8Array, who: string\): void \{\s*const caller = System\.getCaller\(\)\.caller;\s*System\.require\(caller\.length == 0 \|\| Arrays\.equal\(caller, account\),/);
  assert.doesNotMatch(src.replace(/_requireAuthority\(account[\s\S]*?\n {2}\}\n/, ''), /System\.checkAuthority\(/, 'every authority check goes through _requireAuthority');
});

test('the page code checks allowances: none on a set-up account, none on the escrow for tokens going in', () => {
  const lib = readFileSync(new URL('../src/escrow.js', import.meta.url), 'utf8');
  assert.match(lib, /await checkSetupAccount\(provider, escrow, \{ network \}\);\s*const operations = clone\(buildDeployOperations/);
  assert.ok(lib.indexOf('await assertNoAllowances(provider, escrow, deposits') < lib.indexOf('const sent = await signAndSend({ provider, signer, chainId, network, payer: me'));
});
