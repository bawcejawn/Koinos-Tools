// The gift contract's generated files, fingerprint and safety switches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, GIFTS_ABI } from '../src/abi.js';
import { DEPLOYMENTS, DOMAIN, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/gifts.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/Gifts.ts');
const body = (fn) => src.slice(src.indexOf(`  ${fn}(args:`), src.indexOf('\n  }\n', src.indexOf(`  ${fn}(args:`)));

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/gift-links/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points are the first 4 bytes of sha256(method name); the token calls are KCS-4', () => {
  for (const [name, ep] of Object.entries(ENTRY)) {
    assert.equal(ep, Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16));
    assert.equal(GIFTS_ABI.methods[name].entry_point, ep);
  }
  assert.match(src, /const BALANCE_OF: u32 = 0x5c721497;/);
  assert.match(src, /const TRANSFER: u32 = 0x27f576ca;/);
});

test('the page offers exactly the build CI makes', () => {
  assert.equal(read('wasm.sha256').trim(), TEMPLATE_SHA256);
  assert.equal(TEMPLATE_CODE[TEMPLATE_SHA256], TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
  assert.match(src, new RegExp(`const DOMAIN = "${DOMAIN}";`), 'the page signs the same text the contract checks');
});

test('read-only methods are marked so wallets and explorers treat them as reads', () => {
  for (const m of ['get_info', 'get_gift', 'get_gifts', 'get_account_gifts']) assert.equal(GIFTS_ABI.methods[m].read_only, true, m);
  for (const m of ['create', 'claim', 'take_back']) assert.equal(GIFTS_ABI.methods[m].read_only, false, m);
});

test('authorize lets only the contract itself act for its address, and never allows new code', () => {
  const auth = src.slice(src.indexOf('authorize(args: authority.authorize_arguments)'));
  assert.match(auth, /contract_call\) \{\s*const ok = args\.call != null && args\.call!\.caller\.length > 0 && Arrays\.equal\(args\.call!\.caller, this\.contractId\);/);
  assert.match(auth, /return new authority\.authorize_result\(false\);\s*\}\s*\}\s*$/);
  assert.doesNotMatch(src, /announce_upgrade|set_owner|pause\(|mint\(/);
});

test('every change takes the reentrancy lock before calling a token, and marks the gift closed first', () => {
  for (const fn of ['create', 'claim', 'take_back']) {
    const b = body(fn);
    const lock = b.indexOf('this._enter();');
    assert.ok(lock > 0, fn);
    for (const call of ['this._pull(', 'this._push(', 'this._send(']) {
      const at = b.indexOf(call);
      if (at >= 0) assert.ok(at > lock, `${fn}: ${call} before the lock`);
    }
    assert.ok(b.indexOf('this._exit();') > b.lastIndexOf('this._p'), `${fn}: unlock after the token calls`);
    if (fn !== 'create') assert.ok(b.indexOf('this.gifts.put(') < b.indexOf('this._push('), `${fn}: state saved before tokens move`);
  }
});

test('a claim needs the gift key\'s signature over the wallet, this chain and this contract; tokens go only to that wallet', () => {
  const claim = body('claim');
  assert.match(claim, /this\._signedBy\(args\.signature, this\._claimDigest\(g\.id, args\.to\), g\.claim_key\)/);
  assert.match(src, /_signedBy\(signature: Uint8Array, digest: Uint8Array, key: Uint8Array\): bool \{\s*if \(signature\.length != 65\) return false;\s*const pub = System\.recoverPublicKey\(signature, digest\);\s*return pub != null && Arrays\.equal\(Crypto\.addressFromPublicKey\(pub!\), key\);/);
  assert.match(claim, /this\._push\(g\.token, args\.to, g\.amount\)/);
  const digest = src.slice(src.indexOf('_claimDigest(id: u64'), src.indexOf('_createDigest('));
  for (const part of ['domain', 'chain', 'this.contractId', 'idKey(id)', 'to']) assert.match(digest, new RegExp(`msg\\.set\\(${part.replace(/[.()]/g, '\\$&')}, at\\)`), part);
  assert.match(digest, /System\.getChainId\(\)/);
  assert.match(body('take_back'), /this\._push\(g\.token, g\.giver, g\.amount\)/);
});

test('a gift key must sign the gift put on it, and opens one gift ever', () => {
  const create = body('create');
  assert.match(create, /this\.keys\.get\(args\.claim_key\)!\.value == 0, "this gift key was already used/);
  assert.match(create, /this\._signedBy\(args\.key_proof, this\._createDigest\(args\.giver, args\.token, args\.amount, args\.expires\), args\.claim_key\)/);
  assert.ok(create.indexOf('this._signedBy(') < create.indexOf('this._pull('));
  assert.match(create, /this\.keys\.put\(g\.claim_key, used\)/);
  assert.match(src, /const CREATE_DOMAIN = "koinos-tools-gift\/1 create";/);
});

test('actions for a person accept only a direct call or the person\'s own smart wallet, never another contract', () => {
  assert.match(src, /_requireAuthority\(account: Uint8Array, who: string\): void \{\s*const caller = System\.getCaller\(\)\.caller;\s*System\.require\(caller\.length == 0 \|\| Arrays\.equal\(caller, account\),/);
  assert.doesNotMatch(src.replace(/_requireAuthority\(account[\s\S]*?\n {2}\}\n/, ''), /System\.checkAuthority\(/, 'every authority check goes through _requireAuthority');
});

test('no mainnet gift contract is pinned until Carl sets one up', () => {
  assert.ok(DEPLOYMENTS.mainnet === null || /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(DEPLOYMENTS.mainnet));
});
