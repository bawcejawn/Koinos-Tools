// The egg hunt contract's generated files, fingerprint and safety rules, read from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, EGG_HUNT_ABI } from '../src/abi.js';
import { MAX_FINDS, MAX_RATE_PPM, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/egg-hunt.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/EggHunt.ts');
const body = (fn) => {
  const at = src.search(new RegExp(`\\n  ${fn}\\(([a-z]+: [^)]*)?\\): `));
  assert.ok(at > 0, fn);
  return src.slice(at, src.indexOf('\n  }\n', at));
};
const OWNER = ['add_egg', 'set_egg', 'fund', 'unfund', 'withdraw', 'propose_owner'];
const WRITES = ['initialize', ...OWNER, 'find', 'accept_owner'];

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/egg-hunt/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points are the first 4 bytes of sha256(method name); reads are marked as reads', () => {
  for (const [name, ep] of Object.entries(ENTRY)) {
    assert.equal(ep, Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16));
    assert.equal(EGG_HUNT_ABI.methods[name].entry_point, ep);
  }
  for (const m of ['get_settings', 'get_egg', 'get_eggs', 'get_find', 'get_token']) assert.equal(EGG_HUNT_ABI.methods[m].read_only, true, m);
  for (const m of WRITES) assert.equal(EGG_HUNT_ABI.methods[m].read_only, false, m);
});

test('the tool accepts exactly the build CI makes, and its limits match the contract', () => {
  assert.equal(read('wasm.sha256').trim(), TEMPLATE_SHA256);
  assert.equal(TEMPLATE_CODE[TEMPLATE_SHA256], TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
  assert.match(src, new RegExp(`const MAX_RATE_PPM: u32 = ${MAX_RATE_PPM};`));
  assert.match(src, new RegExp(`const MAX_FINDS: u32 = ${MAX_FINDS};`));
});

test('sealed: authorize says yes only to a call this contract\'s own code makes', () => {
  const auth = body('authorize');
  assert.match(auth, /new authority\.authorize_result\(false\)/);
  assert.match(auth, /args\.type == authority\.authorization_type\.contract_call && args\.call != null/);
  assert.match(auth, /r\.value = Arrays\.equal\(args\.call!\.caller, this\.contractId\);/);
});

test('every owner action checks the owner signed, directly, before anything else', () => {
  for (const fn of OWNER) assert.match(body(fn), /^\s*\n?\s*const s = this\._requireOwner\(\);/m, fn);
  assert.match(body('_requireAuthority'), /caller\.length == 0 \|\| Arrays\.equal\(caller, account\)/);
  assert.match(body('_requireOwner'), /this\._sealed\(\)/);
});

test('a find: direct, signed and paid by the finder, once, state written before the token call, books checked after', () => {
  const f = body('find');
  assert.match(f, /caller\.length == 0/);
  assert.match(f, /checkAuthority\(authority\.authorization_type\.contract_call, args\.finder\)/);
  assert.match(f, /header\.payer/);
  assert.match(f, /!this\.finds\.has\(k\)/);
  assert.match(f, /r >= args\.min_amount/);
  assert.ok(f.indexOf('this.finds.put(k, got)') < f.indexOf('transfer(e.token'), 'state first');
  assert.ok(f.indexOf('this._setOwed(e.token, owed - r)') < f.indexOf('transfer(e.token'), 'books first');
  assert.ok(f.indexOf('this._checkBooks(e.token)') > f.indexOf('transfer(e.token'), 'books checked after');
});

test('tokens leave only in find and withdraw, and withdraw only what no egg holds, only to the owner', () => {
  const calls = [...src.matchAll(/\btransfer\(([^)]*)\)/g)].map((m) => m[1]).filter((a) => !a.includes(':'));
  assert.deepEqual(calls.sort(), ['args.token, this.contractId, s.owner, args.amount', 'e.token, this.contractId, args.finder, r']);
  assert.match(body('withdraw'), /args\.amount <= before - owed/);
  assert.match(body('withdraw'), /this\._checkBooks\(args\.token\)/);
  assert.match(body('fund'), /args\.amount <= balance - owed/);
  // exactly the amount leaves the basket: a token that takes extra never eats free tokens or another egg's
  assert.match(body('withdraw'), /after == before - args\.amount/);
  assert.match(body('find'), /after == before - r/);
  assert.match(body('withdraw'), /meta!\.hash\.length > 0/);
});

test('initialize runs once and needs the basket address\'s own signature', () => {
  const b = body('initialize');
  assert.match(b, /s\.owner\.length == 0, "already set up"/);
  assert.match(b, /this\._signedByContractKey\(\)/);
  assert.match(b, /!Arrays\.equal\(args\.owner, this\.contractId\)/);
});
