// The tax splitter: generated files up to date, the calls it makes use the right entry points, the build is pinned,
// the form is checked like the contract checks it, and a run transaction is refused unless it is exactly one run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryPoint, filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../splitter-contract/messages.js';
import {
  KINDS, SPLITTER_CODE, SPLITTER_ENTRY, SPLITTER_SHA256, SPLITTER_TEMPLATE, TAX_SPLITTER_ABI, buildSplitArgs, describeParts, nextRunMs,
  normalizeSplitter, percentToBps, verifyRunTransaction,
} from '../src/splitter.js';
import { ENTRY as LOCK_ENTRY } from '../../token-lock/src/abi.js';
import { ENTRY as TOKEN_ENTRY } from '../src/abi.js';

const here = new URL('../splitter-contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/TaxSplitter.ts');
const A = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const B = '1GvkYr4weD2gDPuqFqXL6EFXXGibzwBuU5';
const L = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir';
const T = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';

test('generated files are up to date (run: node scripts/contract-codegen.js tools/token-launch/splitter-contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('the token and token lock calls it makes use their real entry points', () => {
  const want = {
    BALANCE_OF_ENTRY: TOKEN_ENTRY.balance_of, TRANSFER_ENTRY: TOKEN_ENTRY.transfer, BURN_ENTRY: TOKEN_ENTRY.burn, APPROVE_ENTRY: TOKEN_ENTRY.approve,
    GET_POOL_ENTRY: LOCK_ENTRY.get_pool, FUND_POOL_ENTRY: LOCK_ENTRY.fund_pool,
  };
  for (const [name, id] of Object.entries(want)) {
    const m = src.match(new RegExp(`const ${name}: u32 = (0x[0-9a-f]{8});`));
    assert.ok(m, name);
    assert.equal(Number(m[1]), id, name);
  }
  assert.equal(entryPoint('get_pool'), LOCK_ENTRY.get_pool);
  assert.equal(SPLITTER_ENTRY.run, entryPoint('run'));
  assert.equal(Object.keys(SPLITTER_ENTRY).length, messages.METHODS.length);
  assert.equal(TAX_SPLITTER_ABI.methods.get_info.read_only, true);
  assert.equal(TAX_SPLITTER_ABI.methods.run.read_only, false);
});

test('the build is pinned and the rules promised are in the code', () => {
  const sha = read('wasm.sha256').trim();
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(SPLITTER_SHA256, sha);
  assert.equal(SPLITTER_CODE[sha], SPLITTER_TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${SPLITTER_TEMPLATE}"`));
  assert.match(src, /MIN_GAP_MS: u64 = 3600 \* 1000/);
  assert.match(src, /MAX_PARTS: i32 = 5/);
  assert.match(src, /total == 10000/);
  // After set-up, nothing in its name except its own calls; before, only its own key (the set-up transaction).
  const auth = src.slice(src.indexOf('  authorize('), src.indexOf('  get_info('));
  assert.match(auth, /isSignedBy\(this\.contractId\)/);
  assert.match(auth, /Arrays\.equal\(args\.call!\.caller, this\.contractId\)/);
  assert.match(auth, /return new authority\.authorize_result\(false\);\s*}\s*$/);
  // The approve for the staking pool is taken back after the pool took its share, and the run must empty the balance.
  assert.match(src, /this\.approve\(token, part\.to, 0\);/);
  assert.match(src, /this\.balance\(i\.token\) == 0/);
  // A send part must be a plain wallet; a staking part's pool is checked at set-up; a running payout is never sped up.
  assert.match(src, /isAddress\(p\.to\) && !isContract\(p\.to\)/);
  assert.match(src, /a staking part's pool must pay its rewards in this token/);
  assert.doesNotMatch(src, /left >= MIN_REWARD_MS/, 'a payout in its last minute is no reason to wait: with nobody staking it never ends');
  assert.match(src, /duration >= MIN_REWARD_MS/);
  assert.ok(Object.keys(SPLITTER_CODE).some((k) => k.startsWith('d39acf27')), 'the build before is still known');
  assert.match(src, /duration = extra >= room \? duration : left \+ extra\.toU64\(\);/);
});

test('percent shares are exact hundredths of a percent', () => {
  assert.equal(percentToBps('45'), 4500);
  assert.equal(percentToBps('12.5'), 1250);
  assert.equal(percentToBps('0.01'), 1);
  assert.equal(percentToBps('100'), 10000);
  for (const bad of ['', '0', '0.001', '101', '-5', '1e2', '45%', '1.234']) assert.throws(() => percentToBps(bad), /percent|share/i, bad);
});

test('the form is checked like the contract checks it', () => {
  const ok = buildSplitArgs({
    name: 'Ember tax', token: T,
    parts: [{ kind: 'stake', to: L, poolId: '3', days: '30', percent: '55' }, { kind: 'send', to: A, percent: '45' }],
  });
  assert.deepEqual(ok, {
    name: 'Ember tax', token: T,
    parts: [
      { kind: KINDS.stake, to: L, pool_id: '3', duration_ms: String(30 * 86_400_000), bps: 5500 },
      { kind: KINDS.send, to: A, pool_id: '0', duration_ms: '0', bps: 4500 },
    ],
  });
  const burn = buildSplitArgs({ name: 'x', token: T, parts: [{ kind: 'burn', percent: '100' }] });
  assert.deepEqual(burn.parts, [{ kind: KINDS.burn, pool_id: '0', duration_ms: '0', bps: 10000 }]);
  const bad = (form, re) => assert.throws(() => buildSplitArgs(form), re);
  bad({ name: '', token: T, parts: [{ kind: 'burn', percent: '100' }] }, /Name/);
  bad({ name: 'x', token: 'nope', parts: [{ kind: 'burn', percent: '100' }] }, /Token/);
  bad({ name: 'x', token: T, parts: [] }, /1 to 5/);
  bad({ name: 'x', token: T, parts: Array(6).fill({ kind: 'burn', percent: '10' }) }, /1 to 5/);
  bad({ name: 'x', token: T, parts: [{ kind: 'burn', percent: '99' }] }, /add up to 99%/);
  bad({ name: 'x', token: T, parts: [{ kind: 'send', to: T, percent: '100' }] }, /not the token/);
  bad({ name: 'x', token: T, parts: [{ kind: 'send', to: 'x', percent: '100' }] }, /wallet/);
  bad({ name: 'x', token: T, parts: [{ kind: 'stake', to: L, poolId: 'a', days: '30', percent: '100' }] }, /pool's number/);
  bad({ name: 'x', token: T, parts: [{ kind: 'stake', to: L, poolId: '1', days: '0', percent: '100' }] }, /1 minute to 5 years/);
  bad({ name: 'x', token: T, parts: [{ kind: 'stake', to: L, poolId: '1', days: '2000', percent: '100' }] }, /1 minute to 5 years/);
  bad({ name: 'x', token: T, parts: [{ kind: 'mint', percent: '100' }] }, /send, staking pool or burn/);
});

test('parts and the next run in plain words', () => {
  const info = normalizeSplitter({
    template: SPLITTER_TEMPLATE, name: 'Ember tax', token: T, runs: '2', last_run_ms: '1000', min_gap_ms: '3600000',
    parts: [{ kind: 2, to: L, pool_id: '3', duration_ms: String(30 * 86_400_000), bps: 5500 }, { kind: 1, to: A, bps: 4000 }, { kind: 3, bps: 500 }],
  });
  assert.deepEqual(describeParts(info.parts), [
    '55%: rewards for staking pool #3 (token lock 1PZcw7…3Lir), paid out over 30 days (less if a payout is already running)',
    '40%: sent to 1AzD8a…6Anc',
    '5%: burned',
  ]);
  assert.match(describeParts(info.parts, { full: true })[1], new RegExp(`sent to ${A}$`), 'whole addresses in the check box');
  assert.equal(nextRunMs(info), 3_601_000n);
  assert.equal(nextRunMs({ ...info, runs: 0n }), 0n);
});

test('a run transaction must be exactly one run of this splitter, paid by the wallet', () => {
  const op = { call_contract: { contract_id: L, entry_point: SPLITTER_ENTRY.run, args: '' } };
  const tx = (ops, payer = A) => ({ header: { payer }, operations: ops });
  verifyRunTransaction(tx([op]), { wallet: A, splitter: L });
  const refused = (t, re) => assert.throws(() => verifyRunTransaction(t, { wallet: A, splitter: L }), re);
  refused(tx([op], B), /another account pays/);
  refused(tx([op, op]), /exactly one operation/);
  refused(tx([{ call_contract: { ...op.call_contract, contract_id: B } }]), /not the splitter's run/);
  refused(tx([{ call_contract: { ...op.call_contract, entry_point: SPLITTER_ENTRY.initialize } }]), /not the splitter's run/);
  refused(tx([{ call_contract: { ...op.call_contract, args: 'AA' } }]), /arguments/);
  refused(tx([{ upload_contract: { contract_id: L } }]), /not a contract call/);
});


test('the page keeps mainnet set-up off until the audit', () => {
  const page = readFileSync(new URL('../../../site/token-launch/split.js', import.meta.url), 'utf8');
  assert.match(page, /const MAINNET_SETUP_READY = false;/);
  assert.match(page, /net\.network === 'mainnet' && !MAINNET_SETUP_READY/);
});

test('the page: every box of a tax part has a visible name', () => {
  const page = readFileSync(new URL('../../../site/token-launch/split.js', import.meta.url), 'utf8');
  for (const name of ['What this part does', 'Wallet', 'Pool number', 'Paid out over (days)', 'Share in %']) assert.ok(page.includes(`field('${name}'`), name);
});
