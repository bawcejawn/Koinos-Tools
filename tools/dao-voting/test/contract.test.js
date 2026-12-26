// The DAO voting contract's generated files, fingerprint and safety switches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { DAO_VOTING_ABI, ENTRY } from '../src/abi.js';
import { TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/dao.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/DaoVoting.ts');
const body = (fn) => {
  const at = Math.max(src.indexOf(`  ${fn}(args:`), src.indexOf(`  ${fn}():`));
  assert.ok(at > 0, fn);
  return src.slice(at, src.indexOf('\n  }\n', at));
};

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/dao-voting/contract)', async () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
  // and the TEST ONLY evil token of the end-to-end test
  const evil = await import('../e2e/contracts/evil-token/messages.js');
  const at = new URL('../e2e/contracts/evil-token/', import.meta.url);
  for (const [file, text] of Object.entries(filesFor(evil))) assert.equal(readFileSync(new URL(file, at), 'utf8'), text, `evil-token ${file}`);
});

test('entry points are the first 4 bytes of sha256(method name)', () => {
  for (const [name, ep] of Object.entries(ENTRY)) {
    assert.equal(ep, Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16));
    assert.equal(DAO_VOTING_ABI.methods[name].entry_point, ep);
  }
  assert.match(src, /const BALANCE_OF: u32 = 0x5c721497;/);
  assert.match(src, /const TRANSFER: u32 = 0x27f576ca;/);
});

test('the page offers exactly the build CI makes', () => {
  assert.equal(read('wasm.sha256').trim(), TEMPLATE_SHA256);
  assert.equal(TEMPLATE_CODE[TEMPLATE_SHA256], TEMPLATE);
  // only one accepted build: an extra one could slip in with CI still green (audit AB-010)
  assert.equal(Object.keys(TEMPLATE_CODE).length, 1);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
});

test('read-only methods are marked as reads', () => {
  for (const m of ['get_info', 'get_dao', 'get_daos', 'get_proposal', 'get_proposals', 'get_ballot']) assert.equal(DAO_VOTING_ABI.methods[m].read_only, true, m);
  for (const m of ['create_dao', 'propose', 'vote', 'withdraw']) assert.equal(DAO_VOTING_ABI.methods[m].read_only, false, m);
});

test('authorize lets only the contract itself act for its address; no owner, no upgrade', () => {
  const auth = src.slice(src.indexOf('authorize(args: authority.authorize_arguments)'));
  assert.match(auth, /contract_call\) \{\s*const ok = args\.call != null && args\.call!\.caller\.length > 0 && Arrays\.equal\(args\.call!\.caller, this\.contractId\);/);
  assert.match(auth, /return new authority\.authorize_result\(false\);\s*\}/);
  assert.doesNotMatch(src, /announce_upgrade|set_owner|set_settings|pause\(|mint\(/);
});

test('one shared contract: anyone makes a DAO (signed by its creator, who gets no powers); every key holds the DAO number', () => {
  const b = body('create_dao');
  assert.match(b, /this\._requireAuthority\(args\.creator, "creator"\)/);
  assert.match(b, /n\.id = i\.dao_count \+ 1;/);
  // no key powers; initialize only checks the address started empty and records the set-up (AB-125)
  assert.doesNotMatch(src, /_signedByContractKey|requireAuthority\([^)]*this\.contractId/);
  // nothing reads a proposal or ballot without its DAO number in the key, and a proposal must belong to its DAO
  assert.doesNotMatch(src, /this\.(proposals|ballots)\.(get|put)\(idKey\(/);
  assert.match(src, /p\.id == id && p\.dao == d, "no proposal with that number in this DAO"/);
  for (const fn of ['propose', 'vote', 'withdraw']) assert.match(body(fn), /const s = this\._dao\(args\.dao\);/, fn);
  // the creator can't change anything later: no method takes a DAO's rules after create_dao
  assert.doesNotMatch(src, /set_dao|update_dao|change_rules/);
});

test('AB-125: initialize refuses an address holding data in any space, and nothing runs before it', () => {
  const b = body('initialize');
  for (const space of ['setup', 'daos', 'proposals', 'ballots', 'lock']) assert.match(b, new RegExp(`this\\.${space}\\.`), space);
  assert.match(b, /dao_count == 0/);
  assert.match(b, /already holds data from other code/);
  assert.match(b, /authorizes_call_contract && meta!\.authorizes_transaction_application && meta!\.authorizes_upload_contract/);
  assert.match(body('_enter'), /setup\.get\(\)!\.setup_transaction\.length > 0, "this DAO contract was never set up/);
  // every space id the contract uses is checked
  const spaces = [...src.matchAll(/const ([A-Z_]+)_SPACE_ID = (\d+);/g)].map((m) => m[1]);
  assert.deepEqual(spaces, ['INFO', 'DAOS', 'PROPOSALS', 'BALLOTS', 'LOCK', 'SETUP']);
});

test('every change takes the reentrancy lock first and unlocks after the token calls', () => {
  for (const fn of ['create_dao', 'propose', 'vote', 'withdraw']) {
    const b = body(fn);
    const lock = b.indexOf('this._enter();');
    assert.ok(lock > 0 && lock < b.indexOf('\n', b.indexOf('{')) + 30, `${fn}: lock is the first step`);
    for (const call of ['this._pull(', 'this._push(', 'this._send(', 'this._balanceOf(', 'this._requireAuthority(']) {
      const at = b.indexOf(call);
      if (at >= 0) assert.ok(at > lock, `${fn}: ${call} before the lock`);
    }
    const lastCall = Math.max(b.lastIndexOf('this._pull('), b.lastIndexOf('this._push('), b.lastIndexOf('this._balanceOf('));
    assert.ok(b.lastIndexOf('this._exit();') > lastCall, `${fn}: unlock after the token calls`);
  }
});

test('a vote counts only after its tokens arrived; a withdraw clears the ballot before tokens leave', () => {
  const v = body('vote');
  assert.ok(v.indexOf('this._pull(') > 0 && v.indexOf('this._pull(') < v.indexOf('this._tally('), 'vote: pull before counting');
  assert.ok(v.indexOf('this._requireAuthority(args.voter') < v.indexOf('this._pull('), 'vote: voter signed before tokens move');
  const w = body('withdraw');
  assert.ok(w.lastIndexOf('this.ballots.put(') > 0 && w.indexOf('this._push(') > w.lastIndexOf('this.ballots.put('), 'withdraw: ballot cleared before push');
  // before the end only the voter may withdraw, and the vote goes too
  assert.match(src, /if \(s\.pass_bps >= 10000\) return p\.yes > 0 && p\.no == 0;/, '100% means nobody voted no');
  assert.match(body('withdraw'), /if \(now < p\.end\) \{(\s*\/\/[^\n]*\n)+\s*System\.require\(now \+ LATE_MS < p\.end, [^\n]*\n\s*this\._requireAuthority\(args\.voter, "voter"\);\s*this\._untally/);
});

test('the book and the polls page say when locked votes come back: a day after the end, like the contract', () => {
  const page = (path) => readFileSync(new URL(`../../../site/${path}`, import.meta.url), 'utf8');
  assert.match(page('book/actions.js'), /back a day after the vote ends/);
  assert.match(page('community-polls/index.html'), /locked until a day after the vote ends/);
});

test('late votes: a change of result in the last hour adds an hour (at most 72), then is refused; tokens stay 24 hours', () => {
  const v = body('vote');
  assert.ok(v.indexOf('const before = this._passes(p, s)') > 0 && v.indexOf('const before') < v.indexOf('this._tally('), 'result read before the vote');
  assert.ok(v.indexOf('this._lateChange(p, before, this._passes(p, s), now)') > v.indexOf('this._tally('), 'late change checked after counting');
  assert.ok(v.indexOf('this._lateChange(') < v.indexOf('this.proposals.put('), 'before the proposal is saved');
  assert.match(src, /const LATE_MS: u64 = HOUR_MS;/);
  assert.match(src, /const MAX_EXTEND_MS: u64 = 72 \* HOUR_MS;/);
  assert.match(src, /const HOLD_MS: u64 = DAY_MS;/);
  const late = src.slice(src.indexOf('  _lateChange(p: dao.proposal'), src.indexOf('  _event('));
  assert.match(late, /if \(to > most\) \{\s*System\.require\(before, "voting is closing: a vote that makes it pass this late is refused[^"]*"\);\s*to = most;\s*\}/);
  assert.match(body('propose'), /p\.first_end = p\.end;/);
  assert.match(body('withdraw'), /else System\.require\(now >= p\.end \+ HOLD_MS, "votes stay locked for 24 hours after voting ends"\);/);
});

test('actions for a person accept only a direct call or the person\'s own smart wallet, never another contract', () => {
  const src = readFileSync(new URL('../contract/assembly/DaoVoting.ts', import.meta.url), 'utf8');
  assert.match(src, /_requireAuthority\(account: Uint8Array, who: string\): void \{\s*const caller = System\.getCaller\(\)\.caller;\s*System\.require\(caller\.length == 0 \|\| Arrays\.equal\(caller, account\),/);
  assert.doesNotMatch(src.replace(/_requireAuthority\(account[\s\S]*?\n {2}\}\n/, ''), /System\.checkAuthority\(/, 'every authority check goes through _requireAuthority');
});

test('the page code refuses set-up accounts that sent anything, and deposits into an address with allowances', () => {
  const lib = readFileSync(new URL('../src/dao.js', import.meta.url), 'utf8');
  assert.match(lib, /await checkSetupAccount\(provider, /);
  assert.match(lib, /await assertNoAllowances\(provider, /);
});

test('the busy lock holds the transaction id, and nothing ends in a catchable failure (audit AB-001)', () => {
  // Koinos keeps a called contract's writes when it ends in a failure its caller ignores
  // (tools/local-chain/e2e/ignored-failure.e2e.js), so a plain flag could freeze every DAO forever.
  assert.match(src, /lock: Storage\.Obj<dao\.busy_lock>/);
  assert.match(src, /function txId\(\): Uint8Array \{\s*const v = System\.getTransactionField\("id"\);/);
  assert.match(src, /System\.require\(!Arrays\.equal\(this\.lock\.get\(\)!\.transaction, id\), "busy: try again"\)/);
  assert.doesNotMatch(src, /this\.lock\.get\(\)!\.value/);
  assert.doesNotMatch(src, /System\.fail\(/);
  assert.match(read('messages.js'), /busy_lock: \[\[1, 'transaction', 'bytes'\]\]/);
});
