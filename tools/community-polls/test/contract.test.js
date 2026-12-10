// The community polls contract's generated files, fingerprint and safety rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, POLLS_ABI } from '../src/abi.js';
import { TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/polls.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/Polls.ts');
const body = (fn) => {
  const at = src.search(new RegExp(`\\n  ${fn}\\((args: [^)]*)?\\): `));
  assert.ok(at > 0, fn);
  return src.slice(at, src.indexOf('\n  }\n', at));
};

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/community-polls/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points are the first 4 bytes of sha256(method name)', () => {
  for (const [name, ep] of Object.entries(ENTRY)) {
    assert.equal(ep, Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16));
    assert.equal(POLLS_ABI.methods[name].entry_point, ep);
  }
  assert.match(src, /const BALANCE_OF: u32 = 0x5c721497;/);
});

test('the page offers exactly the build CI makes', () => {
  assert.equal(read('wasm.sha256').trim(), TEMPLATE_SHA256);
  assert.equal(TEMPLATE_CODE[TEMPLATE_SHA256], TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
});

test('read-only methods are marked as reads', () => {
  for (const m of ['get_settings', 'get_item', 'get_items', 'get_vote', 'get_upgrade']) assert.equal(POLLS_ABI.methods[m].read_only, true, m);
  for (const m of ['initialize', 'open_item', 'set_rule', 'vote', 'recount', 'propose_owner', 'accept_owner', 'announce_upgrade', 'cancel_upgrade']) {
    assert.equal(POLLS_ABI.methods[m].read_only, false, m);
  }
});

test('the contract never moves tokens: the only token call is balance_of', () => {
  assert.doesNotMatch(src, /TRANSFER|0x27f576ca|transfer_args/);
  assert.equal([...src.matchAll(/System\.call\(/g)].length, 1);
  assert.match(src, /System\.call\(token, BALANCE_OF,/);
});

test('initialize runs once and needs the poll address\'s own signature', () => {
  const b = body('initialize');
  assert.match(b, /s\.owner\.length == 0, "already set up"/);
  assert.match(b, /this\._signedByContractKey\(\)/);
  assert.match(b, /!Arrays\.equal\(args\.owner, this\.contractId\)/);
});

test('owner actions go through _requireOwner; the offered wallet signs accept_owner', () => {
  for (const fn of ['open_item', 'set_rule', 'propose_owner', 'announce_upgrade', 'cancel_upgrade']) assert.match(body(fn), /this\._requireOwner\(\)/, fn);
  assert.match(body('accept_owner'), /this\._requireAuthority\(s\.pending_owner, "offered owner"\)/);
  assert.match(body('vote'), /this\._requireAuthority\(args\.voter, "voter"\)/);
});

test('a direct call or the account\'s own smart wallet only, never another contract', () => {
  assert.match(src, /_requireAuthority\(account: Uint8Array, who: string\): void \{\s*const caller = System\.getCaller\(\)\.caller;\s*System\.require\(caller\.length == 0 \|\| Arrays\.equal\(caller, account\),/);
  assert.doesNotMatch(src.replace(/_requireAuthority\(account[\s\S]*?\n {2}\}\n/, ''), /System\.checkAuthority\(/, 'every authority check goes through _requireAuthority');
});

test('every change takes the reentrancy lock first and unlocks after the token call', () => {
  for (const fn of ['initialize', 'open_item', 'set_rule', 'vote', 'recount', 'propose_owner', 'accept_owner', 'announce_upgrade', 'cancel_upgrade']) {
    const b = body(fn);
    const lock = b.indexOf('this._enter();');
    assert.ok(lock > 0 && lock < 120, `${fn}: lock is the first step`);
    for (const call of ['this._balanceOf(', 'this._checkRule(', 'this._requireAuthority(', 'this._requireOwner(']) {
      const at = b.indexOf(call);
      if (at >= 0) assert.ok(at > lock, `${fn}: ${call} before the lock`);
    }
    const last = Math.max(b.lastIndexOf('this._balanceOf('), b.lastIndexOf('this._checkRule('));
    assert.ok(b.lastIndexOf('this._exit();') > last, `${fn}: unlock after the token call`);
  }
});

test('a question\'s rule locks at its first vote and only changes before it', () => {
  assert.match(body('set_rule'), /System\.require\(!it\.locked,/);
  assert.match(src, /if \(was\.value == NONE && choice != NONE\) \{ it\.voters \+= 1; it\.locked = true; \}/);
  assert.match(body('recount'), /it\.mode == TOKEN_BALANCE/);
});

test('authorize: no calls or transactions as the poll; an upload only in the window, paid by the owner, signed by the poll key, once', () => {
  const auth = src.slice(src.indexOf('authorize(args: authority.authorize_arguments)'), src.indexOf('_signedByContractKey(): bool'));
  assert.match(auth, /\{\s*\/\/[^\n]*\n\s*if \(System\.getCaller\(\)\.caller_privilege != chain\.privilege\.kernel_mode\) return new authority\.authorize_result\(false\);\s*if \(args\.type == authority\.authorization_type\.contract_upload\) \{/, 'only the chain may ask');
  assert.match(auth, /if \(a == 0 \|\| now < a \+ UPGRADE_NOTICE_MS \|\| now > a \+ UPGRADE_NOTICE_MS \+ UPGRADE_WINDOW_MS\) return new authority\.authorize_result\(false\);/);
  assert.match(src, /const UPGRADE_NOTICE_MS: u64 = 24 \* 3600 \* 1000;/, 'AB-034: 24 hours of notice before any upload');
  assert.match(auth, /getTransactionField\("header\.payer"\)/);
  assert.match(auth, /!Arrays\.equal\(payer\.bytes_value, s\.owner\)/);
  assert.match(auth, /if \(!this\._signedByContractKey\(\)\) return new authority\.authorize_result\(false\);\s*this\._setUpgrade\(0,/);
  assert.match(auth, /return new authority\.authorize_result\(true\);\s*\}\s*return new authority\.authorize_result\(false\);\s*\}/);
  assert.match(src, /const UPGRADE_WINDOW_MS: u64 = 24 \* 3600 \* 1000;/);
  // a new owner starts with no announced upgrade
  assert.match(body('accept_owner'), /if \(hadUpgrade\) this\._setUpgrade\(0,/);
});
