// First-come airdrops (build 2): the shrinking and share math the page shows must be exactly what the contract
// pays, add up exactly, and never pay a later claim more than an earlier one. Also the plan and plain words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Serializer, Signer } from 'koilib';
import { CLAIMS_ABI, ENTRY } from '../src/abi.js';
import {
  CLAIMS_SHA256, ClaimsError, FIRST_COME, MODES, OLD_BUILDS, buildOf, campaignFrom, checkFirstCome, describeClaim, describeExpiry,
  firstComeSchedule, floorSum, shrinkingFirstRange, percentToPpm, ppmToPercent, nextAmount, planFirstComeTransaction, shareAmount, shrinkingAmount, shrinkingCum,
} from '../src/claims.js';

const addr = () => new Signer({ privateKey: randomBytes(32) }).getAddress();
const CLAIMS = addr();
const TOKEN = addr();
const ME = addr();

// A small, repeatable random source, so a failure can be run again.
function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 2 ** 32;
  };
}

test('floorSum matches adding it up one by one', () => {
  const r = rng(7);
  for (let t = 0; t < 300; t++) {
    const n = BigInt(Math.floor(r() * 60));
    const m = BigInt(1 + Math.floor(r() * 1000));
    const a = BigInt(Math.floor(r() * 5000));
    const b = BigInt(Math.floor(r() * 5000));
    let want = 0n;
    for (let i = 0n; i < n; i++) want += (a * i + b) / m;
    assert.equal(floorSum(n, m, a, b), want, `n=${n} m=${m} a=${a} b=${b}`);
  }
});

function checkShrinking(total, first, n) {
  let sum = 0n;
  let prev = null;
  for (let k = 0; k < n; k++) {
    const a = shrinkingAmount(total, first, n, k);
    assert.ok(a > 0n, `claim ${k} gets something`);
    if (prev !== null) assert.ok(a <= prev, `claim ${k} (${a}) is not more than the one before (${prev})`);
    if (k === 0) assert.equal(a, BigInt(first), 'the first claim gets exactly the first amount');
    prev = a;
    sum += a;
    assert.equal(shrinkingCum(total, first, n, k + 1), sum, `cum(${k + 1})`);
  }
  assert.equal(sum, BigInt(total), 'every claim together is exactly the total');
}

test('shrinking: exact total, first amount first, never more than the claim before, last the least', () => {
  // Carl's example: 1,000,000 tokens, 100 to the first claim, 15,000 claims (whole tokens, no decimals).
  checkShrinking(1_000_000n, 100n, 15_000);
  assert.equal(shrinkingAmount(1_000_000n, 100n, 15_000, 1) < 100n || shrinkingAmount(1_000_000n, 100n, 15_000, 300) < 100n, true);
  const r = rng(42);
  for (let t = 0; t < 200; t++) {
    const n = 2 + Math.floor(r() * 300);
    const total = BigInt(n) * BigInt(1 + Math.floor(r() * 1e6));
    const even = (total + BigInt(n) - 1n) / BigInt(n); // the smallest allowed first claim
    const first = even + BigInt(Math.floor(r() * Number(even)));
    let ok = true;
    try {
      checkFirstCome({ mode: 'shrinking', total, firstAmount: first, maxClaims: n });
    } catch { ok = false; }
    if (ok) checkShrinking(total, first, n);
  }
  // Big numbers (8 decimals, 100,000 claims): still exact.
  const T = 1_000_000n * 10n ** 8n;
  const n = 100_000;
  assert.equal(shrinkingCum(T, 15n * 10n ** 8n, n, n), T);
  assert.ok(shrinkingAmount(T, 15n * 10n ** 8n, n, n - 1) > 0n);
  assert.ok(shrinkingAmount(T, 15n * 10n ** 8n, n, n - 1) <= shrinkingAmount(T, 15n * 10n ** 8n, n, n - 2));
});

test('shrinking: the rules the contract enforces, in plain words', () => {
  const bad = (s, re) => assert.throws(() => checkFirstCome({ mode: 'shrinking', ...s }), (e) => e instanceof ClaimsError && re.test(e.message));
  bad({ total: 1000n, firstAmount: 10n, maxClaims: 1 }, /2 to 100,000/);
  bad({ total: 1000n, firstAmount: 10n, maxClaims: 100_001 }, /2 to 100,000/);
  bad({ total: 1000n, firstAmount: 0n, maxClaims: 10 }, /more than 0/);
  bad({ total: 1000n, firstAmount: 99n, maxClaims: 10 }, /too small/);
  bad({ total: 1000n, firstAmount: 200n, maxClaims: 10 }, /too big/);
  bad({ total: 0n, firstAmount: 1n, maxClaims: 10 }, /total/);
  bad({ total: 1000n, firstAmount: 100n, maxClaims: 10, eligibleToken: TOKEN }, /how many/);
  bad({ total: 1000n, firstAmount: 100n, maxClaims: 10, minHolding: 5n }, /needs a holders/);
  // Even split is allowed (every claim the same).
  const s = checkFirstCome({ mode: 'shrinking', total: 1000n, firstAmount: 100n, maxClaims: 10 });
  assert.equal(s.mode, MODES.shrinking);
  for (let k = 0; k < 10; k++) assert.equal(shrinkingAmount(1000n, 100n, 10, k), 100n);
  // Carl's numbers: 1,000,000 with 100 first needs about 10,000 to 19,990 claims (19,000 is fine).
  assert.throws(() => checkFirstCome({ mode: 'shrinking', total: 1_000_000n, firstAmount: 100n, maxClaims: 9_999 }), /too small/);
  checkFirstCome({ mode: 'shrinking', total: 1_000_000n, firstAmount: 100n, maxClaims: 19_000 });
  assert.throws(() => checkFirstCome({ mode: 'shrinking', total: 1_000_000n, firstAmount: 100n, maxClaims: 20_001 }), /too big/);
});

test('share: each claim gets its share of what is left, never more than the one before', () => {
  assert.equal(shareAmount(1_000_000n * 10n ** 8n, 10), 10n ** 9n, '0.001% of 1,000,000 is 10');
  const s = checkFirstCome({ mode: 'share', total: 1_000_000n, ratePpm: 10_000, maxClaims: 0 });
  const sched = firstComeSchedule(s, { points: 1000 });
  for (let i = 1; i < sched.points.length; i++) assert.ok(sched.points[i].amount <= sched.points[i - 1].amount);
  assert.equal(sched.first, 10_000n);
  assert.ok(sched.claims < FIRST_COME.maxClaims, 'it stops once a share would be 0');
  assert.ok(sched.left > 0n && sched.left < 100n, 'what is left is dust that rounds to 0');
  assert.ok(sched.half > 0 && sched.ninety > sched.half);
  // max_claims stops it early.
  const capped = firstComeSchedule(checkFirstCome({ mode: 'share', total: 1_000_000n, ratePpm: 10_000, maxClaims: 50 }));
  assert.equal(capped.claims, 50);
  const bad = (x, re) => assert.throws(() => checkFirstCome({ mode: 'share', total: 1_000_000n, ...x }), re);
  bad({ ratePpm: 0 }, /0\.0001% to 10%/);
  bad({ ratePpm: 100_001 }, /0\.0001% to 10%/);
  bad({ ratePpm: 1.5 }, /0\.0001% to 10%/);
  assert.throws(() => checkFirstCome({ mode: 'share', total: 10n, ratePpm: 10 }), /would get nothing/);
  assert.throws(() => checkFirstCome({ mode: 'what' , total: 10n }), /Pick how/);
});

test('the schedule for the page: first and last always shown, halfway point', () => {
  const s = checkFirstCome({ mode: 'shrinking', total: 1_000_000n, firstAmount: 100n, maxClaims: 15_000 });
  const r = firstComeSchedule(s, { points: 10 });
  assert.deepEqual(r.examples.map((p) => p.claim), [1, 2, 3, 10, 100, 1000, 7500, 15000], 'the table shows the first claims exactly');
  assert.ok(r.examples[1].amount <= r.examples[0].amount);
  // With 8 decimals (like most tokens) even the second claim gets less.
  const E8 = 10n ** 8n;
  const r8 = firstComeSchedule(checkFirstCome({ mode: 'shrinking', total: 1_000_000n * E8, firstAmount: 100n * E8, maxClaims: 15_000 }));
  assert.ok(r8.examples[1].amount < r8.examples[0].amount, 'even the second claim gets less');
  assert.equal(r.examples[1].given, 100n + r.examples[1].amount);
  assert.equal(r.points[0].claim, 1);
  assert.equal(r.points.at(-1).claim, 15_000);
  assert.equal(r.first, 100n);
  assert.equal(r.given, 1_000_000n);
  assert.equal(r.left, 0n);
  assert.ok(shrinkingCum(1_000_000n, 100n, 15_000, r.half) * 2n >= 1_000_000n);
  assert.ok(shrinkingCum(1_000_000n, 100n, 15_000, r.half - 1) * 2n < 1_000_000n);
});

test('nextAmount follows a campaign as it is claimed', () => {
  const c = campaignFrom({ id: '1', mode: 1, total: '1000', first_amount: '150', max_claims: 10, claims: 0, claimed: '0', status: 1 });
  let left = 1000n;
  for (let k = 0; k < 10; k++) {
    const a = nextAmount(c);
    assert.equal(a, shrinkingAmount(1000n, 150n, 10, k));
    c.claims += 1;
    c.claimed += a;
    left -= a;
  }
  assert.equal(left, 0n);
  assert.equal(nextAmount(c), 0n);
  assert.equal(describeClaim({ campaign: c, amount: 0n, claimed: false }, 0).state, 'all-taken');
  assert.equal(describeExpiry(c, 0).kind, 'all-taken');
  const sh = campaignFrom({ id: '2', mode: 2, total: '1000', rate_ppm: 100000, max_claims: 2, claims: 2, claimed: '190', status: 1 });
  assert.equal(nextAmount(sh), 0n);
  assert.equal(describeExpiry(sh, 0).kind, 'ended', 'leftover can only be burned');
  const open = campaignFrom({ id: '3', mode: 2, total: '1000', rate_ppm: 100000, status: 1 });
  assert.equal(nextAmount(open), 100n);
  assert.match(describeExpiry(open, 0).text, /until every claim is taken/);
  assert.equal(campaignFrom({ id: '4', status: 1 }).mode, 'list');
});

test('a first-come airdrop is one transaction: approve, create with its rules (it pulls the total), approve 0, open', async () => {
  const p = await planFirstComeTransaction({ contract: CLAIMS, token: TOKEN, creator: ME, nextId: 9n, title: 'BUN drop', mode: 'shrinking', total: 1_000_000n, firstAmount: 100n, maxClaims: 15_000, eligibleToken: TOKEN, minHolding: 1n, approve: true });
  assert.equal(p.transactions.length, 1);
  const [approve, create, reset, open] = p.transactions[0];
  assert.equal(approve.call_contract.contract_id, TOKEN);
  assert.equal(reset.call_contract.contract_id, TOKEN);
  assert.equal(reset.call_contract.entry_point, 0x74e21680, 'any unspent allowance goes back to 0 (audit 2026-12-19)');
  assert.equal(approve.call_contract.entry_point, 0x74e21680);
  const ser = new Serializer(CLAIMS_ABI.koilib_types);
  assert.equal(create.call_contract.entry_point, ENTRY.create);
  const a = await ser.deserialize(create.call_contract.args, 'claims.create_args');
  assert.equal(a.mode, 1);
  assert.equal(a.first_amount, '100');
  assert.equal(a.max_claims, 15000);
  assert.equal(a.expected_id, '9');
  assert.equal(a.eligible_token, TOKEN);
  assert.equal(a.min_holding, '1');
  assert.equal(open.call_contract.entry_point, ENTRY.open);
  const share = await planFirstComeTransaction({ contract: CLAIMS, token: TOKEN, creator: ME, nextId: 1n, mode: 'share', total: 10n ** 14n, ratePpm: 10 });
  assert.equal(share.transactions[0].length, 2, 'no approve asked: create and open only');
  const b = await ser.deserialize(share.transactions[0][0].call_contract.args, 'claims.create_args');
  assert.equal(b.mode, 2);
  assert.equal(b.rate_ppm, 10);
  assert.equal(b.eligible_token ?? '', '');
  await assert.rejects(planFirstComeTransaction({ contract: CLAIMS, token: TOKEN, creator: ME, nextId: 0n, mode: 'share', total: 10n ** 14n, ratePpm: 10 }), /next airdrop number/);
  await assert.rejects(planFirstComeTransaction({ contract: CLAIMS, token: TOKEN, creator: ME, nextId: 1n, mode: 'share', total: 10n ** 14n, ratePpm: 10, eligibleToken: CLAIMS, minHolding: 1n }), /must not be the claims contract/);
});

test('a first-come claim carries the least amount the person accepted', async () => {
  const { claimOperation } = await import('../src/claims.js');
  const ser = new Serializer(CLAIMS_ABI.koilib_types);
  const op = await claimOperation(CLAIMS, 5n, ME, 123n);
  const a = await ser.deserialize(op.call_contract.args, 'claims.claim_args');
  assert.deepEqual([a.id, a.address, a.min_amount], ['5', ME, '123']);
  const list = await ser.deserialize((await claimOperation(CLAIMS, 5n, ME)).call_contract.args, 'claims.claim_args');
  assert.equal(list.min_amount ?? '0', '0');
});

test('builds: the current one; builds 0 to 2 (they counted tokens already there as a deposit, AB-012), 3 (no set-up proof, AB-125), 4 (sealed, never deployed: replaced by the upgrade rule) and 5 (no busy lock, audit 2026-12-21) refused', () => {
  assert.equal(buildOf(CLAIMS_SHA256).build, 6);
  assert.equal(buildOf('0ddf78d0ed7b6b9bac032af016e267438991dcbe9abbb0b4eefa12929f71a3cf').usable, false);
  assert.equal(buildOf(CLAIMS_SHA256).upgradeRule, true);
  assert.equal(buildOf('91d5389a4ce9d6130504a16cad7fbdb5e62e134bba13a11cde3c71eb2c85d125').usable, false);
  assert.deepEqual(buildOf('97dda127b1b46c1913b07512519d8388c24bdf13b0859b5e6f0c51a674d1ee98'), { build: 3, template: 'koinos-tools-airdrop-claims/3', usable: false, firstCome: true });
  assert.equal(buildOf(CLAIMS_SHA256).firstCome, true);
  assert.equal(buildOf('e6ca7a496128a0ab69e7699b814067a029f7debf14d12971d99b1d9cd0dc9a8d').usable, false);
  const one = buildOf('cd206f85c6d68ae236a4cf61905ac14309c5920495022a5b4f3f97e38cf48b90');
  assert.equal(one.usable, false);
  assert.equal(one.firstCome, false);
  assert.equal(buildOf('60e2eea02823fc7d8441adef08108901013652e43ad599c0d57608c82e49494e').usable, false);
  assert.equal(buildOf('00'.repeat(32)), null);
  assert.ok(!(CLAIMS_SHA256 in OLD_BUILDS));
});

test('percent <-> millionths', () => {
  assert.equal(percentToPpm('0.001'), 10);
  assert.equal(percentToPpm('0.001%'), 10);
  assert.equal(percentToPpm('1'), 10000);
  assert.equal(percentToPpm('10'), 100000);
  assert.equal(percentToPpm('0.0001'), 1);
  assert.throws(() => percentToPpm('0.00001'), /4 digits/);
  assert.throws(() => percentToPpm('-1'), /percent/);
  assert.throws(() => percentToPpm('1e3'), /percent/);
  assert.equal(ppmToPercent(10), '0.001%');
  assert.equal(ppmToPercent(100000), '10%');
  assert.equal(ppmToPercent(12345), '1.2345%');
});

test('the first-claim range the page suggests is exactly what the contract accepts', () => {
  const r = shrinkingFirstRange(1_000_000n, 15_000);
  assert.equal(r.min, 67n);
  checkFirstCome({ mode: 'shrinking', total: 1_000_000n, firstAmount: r.min, maxClaims: 15_000 });
  checkFirstCome({ mode: 'shrinking', total: 1_000_000n, firstAmount: r.max, maxClaims: 15_000 });
  assert.throws(() => checkFirstCome({ mode: 'shrinking', total: 1_000_000n, firstAmount: r.min - 1n, maxClaims: 15_000 }), /too small/);
  assert.throws(() => checkFirstCome({ mode: 'shrinking', total: 1_000_000n, firstAmount: r.max + 1n, maxClaims: 15_000 }), /too big/);
  assert.equal(shrinkingFirstRange(5n, 10), null, 'fewer units than claims');
  assert.equal(shrinkingFirstRange(10n, 1), null);
});
