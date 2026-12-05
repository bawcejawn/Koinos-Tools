// The fair sale contract's generated files, fingerprint and safety switches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { FAIR_SALE_ABI, ENTRY } from '../src/abi.js';
import { TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/sale.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/FairSale.ts');
const body = (fn) => {
  const at = src.indexOf(`  ${fn}(args:`);
  assert.ok(at > 0, fn);
  return src.slice(at, src.indexOf('\n  }\n', at));
};

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/fair-sale/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points are the first 4 bytes of sha256(method name)', () => {
  for (const [name, ep] of Object.entries(ENTRY)) {
    assert.equal(ep, Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16));
    assert.equal(FAIR_SALE_ABI.methods[name].entry_point, ep);
  }
  assert.match(src, /const BALANCE_OF: u32 = 0x5c721497;/);
  assert.match(src, /const TRANSFER: u32 = 0x27f576ca;/);
});

test('the page offers exactly the build CI makes', () => {
  assert.equal(read('wasm.sha256').trim(), TEMPLATE_SHA256);
  assert.equal(TEMPLATE_CODE[TEMPLATE_SHA256], TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
});

test('read-only methods are marked as reads', () => {
  for (const m of ['get_info', 'quote_buy', 'quote_sell', 'get_bought']) assert.equal(FAIR_SALE_ABI.methods[m].read_only, true, m);
  for (const m of ['initialize', 'fund', 'buy', 'sell', 'finish']) assert.equal(FAIR_SALE_ABI.methods[m].read_only, false, m);
  assert.match(src, /const DECIMALS: u32 = 0xee80fd2f;/);
});

test('authorize lets only the contract itself act for its address; no owner, no upgrade', () => {
  const auth = src.slice(src.indexOf('authorize(args: authority.authorize_arguments)'));
  assert.match(auth, /contract_call\) \{\s*const ok = args\.call != null && args\.call!\.caller\.length > 0 && Arrays\.equal\(args\.call!\.caller, this\.contractId\);/);
  assert.match(auth, /return new authority\.authorize_result\(false\);\s*\}/);
  assert.doesNotMatch(src, /announce_upgrade|set_owner|set_info|pause\(|mint\(|withdraw\(/);
});

test('initialize runs once and needs the sale address\'s own signature', () => {
  const b = body('initialize');
  assert.match(b, /old\.template\.length == 0, "already set up"/);
  assert.match(b, /this\._signedByContractKey\(\)/);
  assert.match(b, /s\.raise_if_sold_out = this\._span\(s, 0, s\.supply\);/, 'the whole curve is checked to fit in u64');
});

test('every change takes the reentrancy lock first and unlocks after the token calls', () => {
  const fns = { initialize: 'initialize(args:', fund: 'fund():', buy: 'buy(args:', sell: 'sell(args:', finish: 'finish():' };
  for (const [fn, head] of Object.entries(fns)) {
    const at = src.indexOf(`  ${head}`);
    assert.ok(at > 0, fn);
    const b = src.slice(at, src.indexOf('\n  }\n', at));
    const lock = b.indexOf('this._enter();');
    assert.ok(lock > 0 && lock < 80, `${fn}: lock is the first step`);
    for (const call of ['this._pull(', 'this._push(', 'this._send(', 'this._balanceOf(', 'this._requireAuthority(', 'this._decimals(']) {
      const i = b.indexOf(call);
      if (i >= 0) assert.ok(i > lock, `${fn}: ${call} before the lock`);
    }
    const last = Math.max(b.lastIndexOf('this._pull('), b.lastIndexOf('this._push('), b.lastIndexOf('this._balanceOf('));
    assert.ok(b.lastIndexOf('this._exit();') > last, `${fn}: unlock after the token calls`);
  }
});

test('money in before tokens out: buy and sell take what they are owed first', () => {
  for (const [fn, inCall, outCall] of [['buy', 'this._pull(s.pay_token', 'this._push(s.sale_token'], ['sell', 'this._pull(s.sale_token', 'this._push(s.pay_token']]) {
    const b = body(fn);
    assert.ok(b.indexOf('this._requireAuthority(') < b.indexOf(inCall), `${fn}: signed first`);
    assert.ok(b.indexOf(inCall) < b.indexOf('this.info.put(') && b.indexOf('this.info.put(') < b.indexOf(outCall), `${fn}: in, record, out`);
  }
  assert.match(body('buy'), /cost <= args\.max_cost/);
  assert.match(body('sell'), /refund >= args\.min_refund/);
  assert.match(body('sell'), /refund <= s\.reserve/);
  // only what this wallet bought here can be sold back (outside tokens can't take buyers' money)
  assert.match(body('sell'), /args\.amount <= mine\.value, "only tokens this wallet bought here/);
  assert.ok(body('sell').indexOf('this.bought.get(args.seller)') < body('sell').indexOf('this._pull('));
  assert.match(body('buy'), /mine\.value \+= args\.amount;\s*this\.bought\.put\(args\.buyer, mine\);/);
  assert.match(body('sell'), /mine\.value -= args\.amount;\s*this\.bought\.put\(args\.seller, mine\);/);
  assert.match(src, /this\._now\(\) >= s\.end, "the sale has not ended yet"/, 'the creator gets nothing before the end');
});

test('the contract builds with the pinned as-bignum (u128) from its lock file', () => {
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.packages['node_modules/as-bignum'].version, '0.2.40');
  assert.match(src, /import \{ u128 \} from "as-bignum\/assembly";/);
});

test('actions for a person accept only a direct call or the person\'s own smart wallet, never another contract', () => {
  const src = readFileSync(new URL('../contract/assembly/FairSale.ts', import.meta.url), 'utf8');
  assert.match(src, /_requireAuthority\(account: Uint8Array, who: string\): void \{\s*const caller = System\.getCaller\(\)\.caller;\s*System\.require\(caller\.length == 0 \|\| Arrays\.equal\(caller, account\),/);
  assert.doesNotMatch(src.replace(/_requireAuthority\(account[\s\S]*?\n {2}\}\n/, ''), /System\.checkAuthority\(/, 'every authority check goes through _requireAuthority');
});

test('the page code refuses set-up accounts that sent anything, and deposits into an address with allowances', () => {
  const lib = readFileSync(new URL('../src/sale.js', import.meta.url), 'utf8');
  assert.match(lib, /await checkSetupAccount\(provider, /);
  assert.match(lib, /await assertNoAllowances\(provider, /);
});
