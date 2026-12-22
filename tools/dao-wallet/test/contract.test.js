// The DAO wallet contract's generated files, fingerprint and the rules its code must keep.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { DAO_WALLET_ABI, ENTRY } from '../src/abi.js';
import { TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/dao-wallet.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/DaoWallet.ts');
const body = (fn) => {
  const at = Math.max(src.indexOf(`  ${fn}(args:`), src.indexOf(`  ${fn}():`), src.indexOf(`  ${fn}(p:`));
  assert.ok(at > 0, fn);
  return src.slice(at, src.indexOf('\n  }\n', at));
};

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/dao-wallet/contract)', async () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
  const hook = await import('../e2e/contracts/hook-token/messages.js');
  const at = new URL('../e2e/contracts/hook-token/', import.meta.url);
  for (const [file, text] of Object.entries(filesFor(hook))) assert.equal(readFileSync(new URL(file, at), 'utf8'), text, `hook-token ${file}`);
});

test('entry points are the first 4 bytes of sha256(method name)', () => {
  for (const [name, ep] of Object.entries(ENTRY)) {
    assert.equal(ep, Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16));
    assert.equal(DAO_WALLET_ABI.methods[name].entry_point, ep);
  }
  assert.match(src, /const BALANCE_OF: u32 = 0x5c721497;/);
  assert.match(src, /const TRANSFER: u32 = 0x27f576ca;/);
});

test('the page offers exactly the build the tests make', () => {
  assert.equal(read('wasm.sha256').trim(), TEMPLATE_SHA256);
  assert.equal(TEMPLATE_CODE[TEMPLATE_SHA256], TEMPLATE);
  assert.equal(Object.keys(TEMPLATE_CODE).length, 1);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
});

test('read-only methods are marked as reads', () => {
  for (const m of ['get_info', 'get_proposal', 'get_proposals', 'get_ballot', 'get_locked', 'get_spending']) assert.equal(DAO_WALLET_ABI.methods[m].read_only, true, m);
  for (const m of ['initialize', 'propose', 'vote', 'withdraw', 'pay']) assert.equal(DAO_WALLET_ABI.methods[m].read_only, false, m);
});

test('authorize lets only the contract itself act for its address; no owner, no upgrade, one DAO', () => {
  const auth = src.slice(src.indexOf('authorize(args: authority.authorize_arguments)'));
  assert.match(auth, /contract_call\) \{\s*const ok = args\.call != null && args\.call!\.caller\.length > 0 && Arrays\.equal\(args\.call!\.caller, this\.contractId\);/);
  assert.match(auth, /return new authority\.authorize_result\(false\);\s*\}/);
  assert.doesNotMatch(src, /announce_upgrade|set_owner|set_rules|pause\(|mint\(|create_dao/);
});

test('AB-125: initialize refuses an address holding data in any space, checks the switches, and nothing runs before it', () => {
  const b = body('initialize');
  const spaces = [...src.matchAll(/const ([A-Z]+)_SPACE_ID = (\d+);/g)].map((m) => m[1].toLowerCase());
  assert.deepEqual(spaces, ['settings', 'proposals', 'ballots', 'lock', 'setup', 'locked', 'spending']);
  for (const space of spaces) assert.match(b, new RegExp(`this\\.${space}\\.`), space);
  assert.match(b, /already holds data from other code/);
  assert.match(b, /authorizes_call_contract && meta!\.authorizes_transaction_application && meta!\.authorizes_upload_contract/);
  assert.match(body('_enter'), /setup\.get\(\)!\.setup_transaction\.length > 0, "this DAO wallet was never set up/);
});

test('the rules set-up allows, and the early attack notes (Dec 22) stay fixed', () => {
  const init = body('initialize');
  assert.match(init, /delay_hours >= 24 && args\.delay_hours <= 336/);
  assert.match(init, /cap_bps >= 1 && args\.cap_bps <= 10000/);
  assert.match(init, /month_cap_bps >= args\.cap_bps/);
  // 1: votes and the bond stay locked through the waiting time; a late flip moves the end
  const w = body('withdraw');
  assert.match(w, /now >= this\._waitEnds\(p, s\) \|\| \(!this\._passes\(p, s\) && b\.choice != NO\), "tokens stay locked until the waiting time/);
  assert.match(w, /now >= b\.locked_until/);
  assert.match(w, /now \+ LATE_MS < p\.end, "in the last hour of a vote/, 'strict: right after a late flip moved the end, still the last hour');
  assert.match(body('vote'), /b\.locked_until = until;/);
  assert.match(body('vote'), /if \(open\) this\._lateFlip\(p, before, this\._passes\(p, s\), now\);/);
  assert.match(src, /const MAX_EXTEND_MS: u64 = 72 \* HOUR_MS;/);
  // 2: during the waiting time only NO, on a proposal that would pass; pay checks the result again
  assert.match(body('vote'), /System\.require\(args\.choice == NO,/);
  assert.match(body('pay'), /this\._withResult\(p, s, now\)\.result == PASSED, "only a passed vote pays"/);
  // 5: a payment never touches locked vote tokens, also through a second address for the vote token
  const pay = body('pay');
  assert.match(pay, /after == held - p\.pay_amount/);
  assert.match(pay, /this\._balanceOf\(s\.token, this\.contractId\) >= this\._locked\(s\.token\)/);
  // 7: the 30-day cap is rolling, one record per day dated the end of that day (at most 31)
  assert.match(pay, /old\[i\]\.at \+ MONTH_MS > now/);
  assert.match(pay, /const day = \(now \/ DAY_MS\) \* DAY_MS \+ DAY_MS;/);
  assert.doesNotMatch(src, /MAX_PAYMENTS/);
  // independent review: a bond is required, and the vote token's address is checked
  assert.match(body('initialize'), /args\.proposal_threshold > 0/);
  assert.match(body('initialize'), /isCheckedAddress\(args\.token\)/);
  // 10, 11: a checked receiver; the threshold is locked as a bond
  assert.match(body('propose'), /isCheckedAddress\(args\.pay_to\)/);
  assert.match(body('propose'), /this\._pull\(s\.token, args\.proposer, s\.proposal_threshold\)/);
  // state is written before the token call in pay
  assert.ok(pay.indexOf('p.paid = true;') < pay.indexOf('this._send(token, this.contractId, p.pay_to, p.pay_amount);'));
});
