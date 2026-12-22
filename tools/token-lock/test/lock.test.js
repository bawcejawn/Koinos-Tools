// The token lock's page code without a chain: every action is built exactly, checked before it opens the
// wallet, and what the wallet signs must be exactly what was built.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Signer } from 'koilib';
import { ENTRY } from '../src/abi.js';
import {
  checkSetupProof, MAINNET_CHAIN_ID, TEMPLATE_SHA256, SCALE, bonusPerDay, buildAction, describePoolOptions, buildSetupOperations, describeLock, normalizeLock, normalizePool, parseDate, rewardsPerDay,
  verifyActionTransaction, verifySetupTransaction, twoSigner, depositStyle, depositStyleFor, TEMPLATE, TEMPLATE_V1,
} from '../src/lock.js';

const addr = () => new Signer({ privateKey: crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
const LOCKER = addr();
const WALLET = addr();
const OTHER = addr();
const TOKEN = addr();
const NOW = Date.parse('2026-12-05T12:00:00Z');
const tok = { symbol: 'TKN', decimals: 8 };
const ctx = (extra = {}) => ({ locker: LOCKER, wallet: WALLET, nowMs: NOW, token: tok, depositStyle: 'approve', ...extra });
const iso = (ms) => new Date(ms).toISOString();
const DAY = 86_400_000;
const header = { chain_id: 'test-chain', payer: WALLET, rc_limit: '100', nonce: 'x', operation_merkle_root: 'y' };

test('lock tokens: an approve for the token lock, then create_lock, in one transaction (template /3 takes the tokens itself)', async () => {
  const b = await buildAction('create_lock', { token: TOKEN, amount: '12.5', end: iso(NOW + 30 * DAY), mode: 'once', title: 'Team' }, ctx());
  assert.equal(b.operations.length, 2);
  const [t, c] = b.operations.map((o) => o.call_contract);
  assert.equal(t.contract_id, TOKEN);
  assert.equal(t.entry_point, 0x74e21680);
  assert.equal(c.contract_id, LOCKER);
  assert.equal(c.entry_point, ENTRY.create_lock);
  assert.deepEqual(b.deposit, { token: TOKEN, amount: 1_250_000_000n, style: 'approve' });
  assert.match(b.lines.join(' '), /12\.5 TKN/);
  assert.match(b.lines.join(' '), /Only your wallet can receive it/);
  verifyActionTransaction({ header, operations: JSON.parse(JSON.stringify(b.operations)) }, { wallet: WALLET, locker: LOCKER, operations: JSON.parse(JSON.stringify(b.operations)), deposit: b.deposit });
});

test('deposit styles (AB-030): /3 approve or nothing, older builds a transfer; never built without knowing which', async () => {
  assert.equal(depositStyleFor(TEMPLATE), 'pull');
  assert.equal(depositStyleFor('koinos-tools-token-lock/2'), 'transfer');
  assert.equal(depositStyleFor(TEMPLATE_V1), 'transfer');
  assert.equal(depositStyleFor(''), 'transfer');
  assert.equal(await depositStyle(TEMPLATE, TOKEN, async () => true), 'approve');
  assert.equal(await depositStyle(TEMPLATE, TOKEN, async () => false), 'pull');
  assert.equal(await depositStyle('koinos-tools-token-lock/2', TOKEN, async () => { throw new Error('not asked'); }), 'transfer');
  const params = { token: TOKEN, amount: '1', end: iso(NOW + DAY), mode: 'once' };
  const old = await buildAction('create_lock', params, ctx({ depositStyle: 'transfer' }));
  assert.equal(old.operations[0].call_contract.entry_point, 0x27f576ca);
  assert.equal(old.deposit.style, 'transfer');
  const pull = await buildAction('create_lock', params, ctx({ depositStyle: 'pull' }));
  assert.deepEqual(pull.operations.map((o) => o.call_contract.entry_point), [ENTRY.create_lock]);
  const ops = JSON.parse(JSON.stringify(pull.operations));
  verifyActionTransaction({ header, operations: ops }, { wallet: WALLET, locker: LOCKER, operations: ops, deposit: pull.deposit });
  await assert.rejects(buildAction('create_lock', params, ctx({ depositStyle: undefined })), /not known yet how this token lock takes tokens/);
  // A transfer can't stand in for the approve the action was built with.
  const appr = await buildAction('create_lock', params, ctx());
  const swapped = [old.operations[0], appr.operations[1]].map((o) => JSON.parse(JSON.stringify(o)));
  assert.throws(() => verifyActionTransaction({ header, operations: swapped }, { wallet: WALLET, locker: LOCKER, operations: swapped, deposit: appr.deposit }), /not the token approve/);
});

test('lock form mistakes are caught before the wallet opens', async () => {
  const base = { token: TOKEN, amount: '1', end: iso(NOW + DAY), mode: 'once' };
  await assert.rejects(buildAction('create_lock', { ...base, end: iso(NOW - 1000) }, ctx()), /must be in the future/);
  await assert.rejects(buildAction('create_lock', { ...base, end: iso(NOW + 101 * 365 * DAY) }, ctx()), /at most 100 years/);
  await assert.rejects(buildAction('create_lock', { ...base, amount: '0' }, ctx()), /more than 0/);
  await assert.rejects(buildAction('create_lock', { ...base, amount: '1.123456789' }, ctx()), /./);
  await assert.rejects(buildAction('create_lock', { ...base, token: 'nope' }, ctx()), /Token: paste a Koinos address/);
  await assert.rejects(buildAction('create_lock', { ...base, beneficiary: LOCKER }, ctx()), /not the token lock itself/);
  await assert.rejects(buildAction('create_lock', { ...base, title: 'é' }, ctx()), /plain letters/);
  await assert.rejects(buildAction('create_lock', { ...base, mode: 'vesting', start: iso(NOW + 2 * DAY) }, ctx()), /before the end date/);
  await assert.rejects(buildAction('create_lock', { ...base, mode: 'vesting', cliff: iso(NOW + 2 * DAY) }, ctx()), /between the start and the end/);
  await assert.rejects(buildAction('create_lock', { ...base, mode: 'vesting', start: iso(NOW - DAY) }, ctx()), /can not be in the past/);
  await assert.rejects(buildAction('create_lock', base, ctx({ wallet: '' })), /Connect your wallet/);
  await assert.rejects(buildAction('nope', {}, ctx()), /Unknown action/);
});

test('vesting: start, cliff and end are sent as given; all-at-once sends cliff = end', async () => {
  const end = NOW + 90 * DAY;
  const v = await buildAction('create_lock', { token: TOKEN, amount: '1', mode: 'vesting', start: iso(NOW + DAY), cliff: iso(NOW + 10 * DAY), end: iso(end), beneficiary: OTHER }, ctx());
  const args = v.operations[1].call_contract.args;
  assert.ok(typeof args === 'string' && args.length > 0);
  assert.match(v.lines.join(' '), /bit by bit/);
  assert.match(v.lines.join(' '), new RegExp(`Only ${OTHER} can receive it`));
  const once = await buildAction('create_lock', { token: TOKEN, amount: '1', mode: 'once', end: iso(end) }, ctx());
  assert.match(once.lines.join(' '), /all unlocks on/);
});

test('lock actions: only the lock\'s wallet can hand over or extend; extend only later and only all-at-once', async () => {
  const lock = normalizeLock({ id: '3', token: TOKEN, beneficiary: WALLET, amount: '100', claimed: '0', start_ms: String(NOW), cliff_ms: String(NOW + DAY), end_ms: String(NOW + DAY), claimable: '0' });
  await assert.rejects(buildAction('claim_lock', {}, ctx({ lock })), /Nothing has unlocked yet/);
  const claim = await buildAction('claim_lock', {}, ctx({ lock: { ...lock, claimable: 5n } }));
  assert.equal(claim.operations.length, 1);
  assert.equal(claim.operations[0].call_contract.entry_point, ENTRY.claim_lock);
  await assert.rejects(buildAction('set_beneficiary', { beneficiary: OTHER }, ctx({ lock: { ...lock, beneficiary: OTHER } })), /Only the lock's wallet/);
  const hand = await buildAction('set_beneficiary', { beneficiary: OTHER }, ctx({ lock }));
  assert.equal(hand.oneWay, true);
  await assert.rejects(buildAction('extend_lock', { end: iso(NOW) }, ctx({ lock })), /later than the current one/);
  await assert.rejects(buildAction('extend_lock', { end: iso(NOW + 2 * DAY) }, ctx({ lock: { ...lock, cliffMs: lock.startMs } })), /all at once/);
  const ext = await buildAction('extend_lock', { end: iso(NOW + 2 * DAY) }, ctx({ lock }));
  assert.equal(ext.oneWay, true);
});

test('pool actions: deposits for stake and rewards; only the admin adds rewards; unstake collects rewards too', async () => {
  const pool = normalizePool({ id: '1', admin: WALLET, stake_token: TOKEN, reward_token: OTHER, period_end_ms: '0' });
  const stake = await buildAction('stake', { amount: '5' }, ctx({ pool }));
  assert.deepEqual(stake.deposit, { token: TOKEN, amount: 500_000_000n, style: 'approve' });
  const fund = await buildAction('fund_pool', { amount: '100', days: '30' }, ctx({ pool }));
  assert.deepEqual(fund.deposit, { token: OTHER, amount: 10_000_000_000n, style: 'approve' });
  await assert.rejects(buildAction('fund_pool', { amount: '100', days: '30' }, ctx({ pool: { ...pool, admin: OTHER } })), /Only the pool's admin/);
  await assert.rejects(buildAction('fund_pool', { amount: '100', days: '0.0001' }, ctx({ pool })), /1 minute/);
  await assert.rejects(buildAction('fund_pool', { amount: '100', days: '2000' }, ctx({ pool })), /5 years/);
  await assert.rejects(buildAction('unstake', { amount: '6' }, ctx({ pool, stake: { staked: 500_000_000n, earned: 0n } })), /more than your wallet has staked/);
  // Rewards are never bundled with taking a stake back: a broken reward token can not trap a stake.
  const un = await buildAction('unstake', { amount: '5' }, ctx({ pool, stake: { staked: 500_000_000n, earned: 7n } }));
  assert.deepEqual(un.operations.map((o) => o.call_contract.entry_point), [ENTRY.unstake]);
  assert.match(un.lines.join(' '), /Collect rewards/);
  assert.equal(un.deposit, undefined);
  await assert.rejects(buildAction('claim_rewards', {}, ctx({ pool, stake: { staked: 1n, earned: 0n } })), /No rewards/);
  const create = await buildAction('create_pool', { stakeToken: TOKEN, rewardToken: OTHER, title: 'Pool' }, ctx());
  assert.equal(create.operations[0].call_contract.entry_point, ENTRY.create_pool);
});

test('what the wallet signs must be exactly what was built', async () => {
  const b = await buildAction('stake', { amount: '5' }, ctx({ pool: normalizePool({ id: '1', admin: WALLET, stake_token: TOKEN, reward_token: OTHER }) }));
  const ops = JSON.parse(JSON.stringify(b.operations));
  const target = { wallet: WALLET, locker: LOCKER, operations: ops, deposit: b.deposit };
  const check = (tx, expect = {}) => verifyActionTransaction(tx, target, expect);
  check({ header, operations: ops });
  assert.throws(() => check({ header: { ...header, payer: OTHER }, operations: ops }), /another account pays/);
  assert.throws(() => check({ header: { ...header, chain_id: MAINNET_CHAIN_ID }, operations: ops }, { network: 'test' }), /for mainnet/);
  const moved = JSON.parse(JSON.stringify(ops));
  moved[0].call_contract.contract_id = OTHER;
  assert.throws(() => check({ header, operations: moved }), /not the token approve/);
  const other = JSON.parse(JSON.stringify(ops));
  other[1].call_contract.contract_id = OTHER;
  assert.throws(() => check({ header, operations: other }), /calls another contract/);
  const changed = JSON.parse(JSON.stringify(ops));
  changed[1].call_contract.args = `${changed[1].call_contract.args}A`;
  assert.throws(() => check({ header, operations: changed }), /operations were changed/);
  assert.throws(() => check({ header, operations: [ops[1]] }), /different number/);
  assert.throws(() => check({ header, operations: ops }, { header: { ...header, rc_limit: '999' } }), /changed its rc_limit/);
});

test('set up: upload with all three safety switches on, then initialize, paid by the new account', async () => {
  const bytecode = new Uint8Array([0, 97, 115, 109]);
  const ops = JSON.parse(JSON.stringify(await buildSetupOperations({ locker: LOCKER, bytecode, name: 'Locks' })));
  const up = ops[0].upload_contract;
  assert.equal(up.contract_id, LOCKER);
  assert.equal(up.authorizes_call_contract && up.authorizes_transaction_application && up.authorizes_upload_contract, true);
  assert.equal(ops[1].call_contract.entry_point, ENTRY.initialize);
  const h = { ...header, payer: LOCKER };
  verifySetupTransaction({ header: h, operations: ops }, { locker: LOCKER, operations: ops });
  const off = JSON.parse(JSON.stringify(ops));
  off[0].upload_contract.authorizes_call_contract = false;
  assert.throws(() => verifySetupTransaction({ header: h, operations: off }, { locker: LOCKER, operations: ops }), /safety switch is off/);
  await assert.rejects(buildSetupOperations({ locker: LOCKER, bytecode, name: '' }), /Name/);
});

test('set up paid by another wallet: the new account is the payee, both sign, nothing else may change', async () => {
  const bytecode = new Uint8Array([0, 97, 115, 109]);
  const ops = JSON.parse(JSON.stringify(await buildSetupOperations({ locker: LOCKER, bytecode, name: 'Locks' })));
  const target = { locker: LOCKER, payer: WALLET, operations: ops };
  verifySetupTransaction({ header: { ...header, payer: WALLET, payee: LOCKER }, operations: ops }, target);
  assert.throws(() => verifySetupTransaction({ header: { ...header, payer: WALLET }, operations: ops }, target), /new account is not its payee/);
  assert.throws(() => verifySetupTransaction({ header: { ...header, payer: WALLET, payee: OTHER }, operations: ops }, target), /another account is its payee/);
  assert.throws(() => verifySetupTransaction({ header: { ...header, payer: OTHER, payee: LOCKER }, operations: ops }, target), /another account pays/);
  // The old way still works: the new account pays, no payee needed.
  verifySetupTransaction({ header: { ...header, payer: LOCKER }, operations: ops }, { locker: LOCKER, operations: ops });

  const tx = { id: '0xaa', header: { ...header, payer: WALLET, payee: LOCKER }, operations: ops, signatures: [] };
  const signs = (who, change = (t) => t) => ({ getAddress: () => who, signTransaction: async (t) => change({ ...t, signatures: [...(t.signatures ?? []), `sig-${who}`] }) });
  const both = await twoSigner(signs(LOCKER), signs(WALLET)).signTransaction(tx);
  assert.deepEqual(both.signatures, [`sig-${LOCKER}`, `sig-${WALLET}`]);
  assert.equal(twoSigner(signs(LOCKER), signs(WALLET)).getAddress(), WALLET);
  const bumpRc = (t) => ({ ...t, id: '0xbb', header: { ...t.header, rc_limit: '999' } });
  await assert.rejects(twoSigner(signs(LOCKER), signs(WALLET, bumpRc)).signTransaction(tx), /changed the transaction after the new account signed/);
  // Same bytes written another way (base64 padding) is not a change.
  const padded = (t) => ({ ...t, header: { ...t.header, nonce: `${t.header.nonce}=` } });
  assert.equal((await twoSigner(signs(LOCKER), signs(WALLET, padded)).signTransaction(tx)).signatures.length, 2);
  const dropFirst = (t) => ({ ...t, signatures: t.signatures.slice(1) });
  await assert.rejects(twoSigner(signs(LOCKER), signs(WALLET, dropFirst)).signTransaction(tx), /did not add its own signature/);
  const none = { getAddress: () => LOCKER, signTransaction: async (t) => t };
  await assert.rejects(twoSigner(none, signs(WALLET)).signTransaction(tx), /new account did not sign/);
});

test('plain words for locks and reward rates', () => {
  const l = normalizeLock({ amount: '100', claimed: '0', start_ms: '1000', cliff_ms: '1000', end_ms: '5000' });
  assert.deepEqual(describeLock(l, 2000), { kind: 'vesting', status: 'unlocking', left: 100n });
  assert.equal(describeLock({ ...l, cliffMs: 5000n }, 2000).status, 'locked');
  assert.equal(describeLock({ ...l, cliffMs: 5000n }, 2000).kind, 'all at once');
  assert.equal(describeLock(l, 6000).status, 'fully unlocked');
  assert.equal(describeLock({ ...l, claimed: 100n }, 6000).status, 'fully claimed');
  const p = normalizePool({ rate_hi: '0', rate_lo: String((1000n * SCALE) / 86_400_000n) });
  assert.equal(rewardsPerDay(p), 1000n);
  // 3,000 tokens over 30 days reads as 100 a day, not 99.99999999
  assert.equal(rewardsPerDay({ rate: (300_000_000_000n * SCALE) / (30n * 86_400_000n) }), 10_000_000_000n);
  assert.equal(normalizePool({ rate_hi: '1', rate_lo: '0' }).rate, 1n << 64n);
  assert.throws(() => parseDate('', 'Unlock date'), /Unlock date: pick a date/);
});

test('the set-up proof: only a real, clean set-up transaction of this address with this code counts', async () => {
  const { utils } = await import('koilib');
  const { createHash } = await import('node:crypto');
  const { readFileSync, existsSync } = await import('node:fs');
  // Any bytes whose SHA-256 is a published build: use the real build when it is there, else stand in the hash.
  const wasmUrl = new URL('../contract/build/token-lock.wasm', import.meta.url);
  const code = existsSync(wasmUrl) ? readFileSync(wasmUrl) : null;
  if (code) assert.equal(createHash('sha256').update(code).digest('hex'), TEMPLATE_SHA256);
  const id = `0x1220${'ab'.repeat(32)}`;
  const info = { setupTransaction: utils.encodeBase64url(Buffer.from(id.slice(2), 'hex')), setupHeight: 10n };
  const upload = (over = {}) => ({ upload_contract: { contract_id: LOCKER, bytecode: utils.encodeBase64url(code ?? new Uint8Array([1])), authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true, ...over } });
  const init = (over = {}) => ({ call_contract: { contract_id: LOCKER, entry_point: ENTRY.initialize, args: '', ...over } });
  const provider = (ops, receipt = { id }) => ({
    getHeadInfo: async () => ({ head_topology: { id: 'h' } }),
    call: async (method, params) => {
      assert.equal(method, 'block_store.get_blocks_by_height');
      assert.equal(params.ancestor_start_height, 10);
      return { block_items: [{ block: { transactions: [{ id, operations: ops }] }, receipt: { transaction_receipts: [receipt] } }] };
    },
  });
  if (code) assert.deepEqual(await checkSetupProof(provider([upload(), init()]), LOCKER, info), { ok: true });
  assert.match((await checkSetupProof(provider([upload(), init()], { id, reverted: true }), LOCKER, info)).reason, /reverted/);
  assert.match((await checkSetupProof(provider([upload({ contract_id: OTHER }), init()]), LOCKER, info)).reason, /another address/);
  assert.match((await checkSetupProof(provider([upload({ authorizes_call_contract: false }), init()]), LOCKER, info)).reason, /switch off/);
  assert.match((await checkSetupProof(provider([upload({ bytecode: utils.encodeBase64url(new Uint8Array([9])) }), init()]), LOCKER, info)).reason, /not a Koinos Tools build/);
  assert.match((await checkSetupProof(provider([upload()]), LOCKER, info)).reason, /upload followed by initialize/);
  assert.match((await checkSetupProof(provider([upload(), init({ entry_point: 1 })]), LOCKER, info)).reason, /another address/);
  assert.match((await checkSetupProof(provider([]), LOCKER, { ...info, setupTransaction: utils.encodeBase64url(new Uint8Array([1, 2])) })).reason, /not found/);
  assert.match((await checkSetupProof(provider([]), LOCKER, { setupTransaction: '', setupHeight: 0n })).reason, /does not say/);
});

test('rewardLine says the real end date: it only ever moves later, like the contract', async () => {
  const { rewardLine } = await import('../src/lock.js');
  const day = 86_400_000;
  const now = 1_800_000_000_000;
  const fresh = rewardLine('10 X', 30, 0, now, 30 * day);
  assert.match(fresh, /over 30 day\(s\)/);
  assert.match(fresh, new RegExp(new Date(now + 30 * day).toLocaleString().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const longer = rewardLine('10 X', 30, now + 60 * day, now, 30 * day);
  assert.match(longer, /never moves earlier/);
  assert.match(longer, new RegExp(new Date(now + 60 * day).toLocaleString().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const shorter = rewardLine('10 X', 30, now + 5 * day, now, 30 * day);
  assert.match(shorter, /Together with the rewards still unpaid/);
  assert.doesNotMatch(shorter, /never moves earlier/);
  assert.doesNotMatch(longer + fresh + shorter, /start again over this new time/);
});

const BONUS = addr();
const decode = async (op) => {
  const { Contract } = await import('koilib');
  const { TOKEN_LOCK_ABI } = await import('../src/abi.js');
  const c = new Contract({ id: LOCKER, abi: TOKEN_LOCK_ABI });
  return c.decodeOperation(op);
};

test('create_pool: every option becomes an exact argument and is said in plain words', async () => {
  const built = await buildAction('create_pool', {
    stakeToken: TOKEN, rewardToken: OTHER, title: 'Options', startDays: '7', schedule: 'decaying', decaySteps: '3', lockDays: '30', earlyExit: true,
    minStake: '10', maxPerWallet: '1000', maxTotal: '50000', bonusToken: BONUS,
  }, ctx());
  const { args } = await decode(built.operations[0]);
  assert.equal(args.start_ms, String(NOW + 7 * DAY - 3_600_000));
  assert.equal(args.schedule, 1);
  assert.equal(args.decay_steps, 3);
  assert.equal(args.lock_ms, String(30 * DAY));
  assert.equal(args.early_exit, true);
  assert.equal(args.min_stake, '1000000000');
  assert.equal(args.max_per_wallet, '100000000000');
  assert.equal(args.max_total, '5000000000000');
  assert.equal(args.bonus_token, BONUS);
  const text = built.lines.join(' ');
  assert.match(text, /Rewards start/);
  assert.match(text, /Decaying: .*halves 3 times/);
  assert.match(text, /locked for 30 days.*Leaving earlier is allowed, but gives up all unclaimed rewards/);
  assert.match(text, /at least 10 TKN per wallet, at most 1,000 TKN per wallet, at most 50,000 TKN in all\. The admin can only loosen them/);
  assert.match(text, /Bonus token/);
  assert.match(text, /fixed for good/);
  // Defaults: everything off.
  const plain = await decode((await buildAction('create_pool', { stakeToken: TOKEN, rewardToken: OTHER, title: '' }, ctx())).operations[0]);
  assert.deepEqual([plain.args.start_ms, plain.args.schedule ?? 0, plain.args.decay_steps ?? 0, plain.args.lock_ms, plain.args.early_exit ?? false, plain.args.bonus_token ?? ''], ['0', 0, 0, '0', false, '']);
  // Early exit without a lock time means nothing: it is off.
  const noLock = await decode((await buildAction('create_pool', { stakeToken: TOKEN, rewardToken: OTHER, earlyExit: true }, ctx())).operations[0]);
  assert.equal(noLock.args.early_exit ?? false, false);
});

test('create_pool: options outside the limits are refused in plain words', async () => {
  const base = { stakeToken: TOKEN, rewardToken: OTHER };
  const cases = [
    [{ startDays: '366' }, /Start in/], [{ lockDays: '366' }, /Lock time/], [{ schedule: 'decaying', decaySteps: '1' }, /Halvings/],
    [{ schedule: 'decaying', decaySteps: '9' }, /Halvings/], [{ minStake: '10', maxPerWallet: '5' }, /at least the minimum/],
    [{ maxPerWallet: '10', maxTotal: '5' }, /Most in all/], [{ bonusToken: OTHER }, /differ from the reward token/], [{ bonusToken: 'x' }, /Bonus token/],
    [{ minStake: '1.123456789' }, /Minimum stake/],
  ];
  for (const [change, why] of cases) await assert.rejects(buildAction('create_pool', { ...base, ...change }, ctx()), why, JSON.stringify(change));
});

test('pool options: lock time, early exit, decaying funding, bonus and limits that only loosen', async () => {
  const pool = normalizePool({ id: '2', admin: WALLET, stake_token: TOKEN, reward_token: OTHER, lock_ms: String(30 * DAY), min_stake: '100', max_per_wallet: '1000', max_total: '0', bonus_token: BONUS });
  const locked = { staked: 500n, earned: 9n, unlockMs: BigInt(NOW + DAY), bonusEarned: 3n };
  // A hard lock: no early way out, rewards can be collected.
  await assert.rejects(buildAction('unstake', { amount: '0.00000001' }, ctx({ pool, stake: locked })), /locked until/);
  assert.ok(await buildAction('claim_rewards', {}, ctx({ pool, stake: locked })));
  const stakeLines = (await buildAction('stake', { amount: '0.000001' }, ctx({ pool }))).lines.join(' ');
  assert.match(stakeLines, /locked until about .*nobody can take it out sooner/);
  // Early exit: leaving is a one-way step that gives up rewards; claims wait for the lock time.
  const early = { ...pool, earlyExit: true };
  const leave = await buildAction('unstake', { amount: '0.00000001' }, ctx({ pool: early, stake: locked }));
  assert.equal(leave.oneWay, true);
  assert.match(leave.lines.join(' '), /ALL your unclaimed rewards in this pool go to the others/);
  // The contract refuses an early exit unless the call itself accepts the forfeit: only the warned path sets it.
  assert.equal((await decode(leave.operations[0])).args.accept_forfeit, true);
  await assert.rejects(buildAction('claim_rewards', {}, ctx({ pool: early, stake: locked })), /once your lock time is over/);
  await assert.rejects(buildAction('claim_bonus', {}, ctx({ pool: early, stake: locked })), /once your lock time is over/);
  const after = { ...locked, unlockMs: BigInt(NOW - 1) };
  const normal = await buildAction('unstake', { amount: '0.00000001' }, ctx({ pool: early, stake: after }));
  assert.equal(normal.oneWay, undefined);
  assert.ok(!(await decode(normal.operations[0])).args.accept_forfeit, 'no forfeit without the warning');
  assert.equal((await buildAction('claim_bonus', {}, ctx({ pool: early, stake: after }))).operations[0].call_contract.entry_point, ENTRY.claim_bonus);
  // Bonus funding: a deposit of the bonus token; only the admin; only pools with a bonus token.
  const fb = await buildAction('fund_bonus', { amount: '1', days: '10' }, ctx({ pool }));
  assert.deepEqual(fb.deposit, { token: BONUS, amount: 100_000_000n, style: 'approve' });
  assert.match(fb.lines.join(' '), /bonus rewards/);
  await assert.rejects(buildAction('fund_bonus', { amount: '1', days: '10' }, ctx({ pool: { ...pool, bonusToken: '' } })), /no bonus token/);
  await assert.rejects(buildAction('fund_bonus', { amount: '1', days: '10' }, ctx({ pool: { ...pool, admin: OTHER } })), /admin/);
  // A decaying pool takes new rewards only once its payout has ended.
  const decaying = { ...pool, decaying: true, decaySteps: 4, periodEndMs: BigInt(NOW + DAY) };
  await assert.rejects(buildAction('fund_pool', { amount: '1', days: '10' }, ctx({ pool: decaying })), /only after its payout ends/);
  assert.match((await buildAction('fund_pool', { amount: '1', days: '10' }, ctx({ pool: { ...decaying, periodEndMs: 0n } }))).lines.join(' '), /halving 4 times/);
  // Limits only loosen.
  await assert.rejects(buildAction('loosen_pool_limits', { minStake: '0.00000101' }, ctx({ pool })), /only go down/);
  await assert.rejects(buildAction('loosen_pool_limits', { maxPerWallet: '0.00000999' }, ctx({ pool })), /only go up/);
  await assert.rejects(buildAction('loosen_pool_limits', { maxTotal: '1' }, ctx({ pool })), /only go up/, 'no limit can not become a limit');
  const loose = await buildAction('loosen_pool_limits', { minStake: '0', maxPerWallet: '0' }, ctx({ pool }));
  assert.equal(loose.oneWay, true);
  const { args } = await decode(loose.operations[0]);
  assert.deepEqual([args.min_stake, args.max_per_wallet, args.max_total], ['0', '0', '0']);
});

test('describePoolOptions and bonusPerDay', () => {
  const pool = normalizePool({ id: '3', start_ms: String(NOW + DAY), schedule: 1, decay_steps: 5, lock_ms: String(DAY / 2), bonus_token: BONUS, bonus_rate_lo: String(SCALE) });
  const o = describePoolOptions(pool, NOW);
  assert.deepEqual(o.map((x) => x.key), ['start', 'schedule', 'lock', 'limits', 'bonus', 'admin']);
  assert.match(o[2].value, /12 hours/);
  assert.match(o[5].value, /never take rewards or stakes/);
  assert.equal(bonusPerDay(pool), 86_400_000n);
  const old = describePoolOptions(normalizePool({ id: '4' }), NOW).map((x) => x.key);
  assert.deepEqual(old, ['schedule', 'lock', 'limits', 'admin'], 'a pool from an older build reads as even, no lock, no limits');
});

test('Kondor writes the signed set-up its own way: our operations go out when the signed id is ours; anything else is refused before any dry run', async () => {
  const { Transaction, Signer: S } = await import('koilib');
  const { checkedSigner, keepOwnOperations, checkWalletRc, b64, checkHeader, refuser } = await import('../src/lock.js');
  const key = new S({ privateKey: crypto.getRandomValues(new Uint8Array(32)) });
  const me = key.getAddress();
  const ops = JSON.parse(JSON.stringify(await buildSetupOperations({ locker: me, bytecode: new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]), name: 'Lock' })));
  const built = await Transaction.prepareTransaction({ header: { chain_id: MAINNET_CHAIN_ID, rc_limit: '1000', nonce: 'KAE=', payer: me }, operations: JSON.parse(JSON.stringify(ops)) });
  const pad = (v) => `${v.replace(/-/g, '+').replace(/_/g, '/')}${'='.repeat((4 - (v.length % 4)) % 4)}`;
  const u = ops[0].upload_contract;
  const rewrite = (o) => [
    { upload_contract: { authorizes_upload_contract: true, abi: u.abi, bytecode: pad(u.bytecode), contract_id: me, authorizes_transaction_application: true, authorizes_call_contract: true } },
    { call_contract: { args: pad(o[1].call_contract.args), entry_point: o[1].call_contract.entry_point, contract_id: o[1].call_contract.contract_id } },
  ];
  const signedByKey = await key.signTransaction(JSON.parse(JSON.stringify(built)));
  const kondorCopy = { ...signedByKey, header: { ...signedByKey.header, chain_id: pad(signedByKey.header.chain_id) }, operations: rewrite(ops) };
  // keepOwnOperations: our operations when the id is ours
  assert.deepEqual((await keepOwnOperations(kondorCopy, ops)).operations, ops);
  // ... and the wallet's own copy when it signed something else (another id)
  const otherOps = JSON.parse(JSON.stringify(ops));
  otherOps[0].upload_contract.authorizes_upload_contract = false;
  const other = await key.signTransaction(await Transaction.prepareTransaction({ header: { chain_id: MAINNET_CHAIN_ID, rc_limit: '1000', nonce: 'KAE=', payer: me }, operations: otherOps }));
  assert.equal((await keepOwnOperations(other, ops)).operations, other.operations);
  assert.equal((await keepOwnOperations({ ...kondorCopy, id: undefined }, ops)).id, undefined);
  // checkedSigner: Kondor's copy passes and comes back written our way; the check sees exactly what was built
  const seen = [];
  const verify = (tx) => {
    seen.push(tx);
    verifySetupTransaction(tx, { locker: me, operations: ops }, { network: 'mainnet', chainId: MAINNET_CHAIN_ID });
  };
  const good = checkedSigner({ getAddress: () => me, signTransaction: async () => kondorCopy }, verify);
  const out = await good.signTransaction(JSON.parse(JSON.stringify(built)));
  assert.deepEqual(out.operations, ops);
  assert.equal(out.header.chain_id, built.header.chain_id, 'the header is written our way (the node reads base64url)');
  assert.deepEqual(out.signatures, signedByKey.signatures);
  // a wallet that signed other operations is refused inside the signer, before the copy can go to a dry run
  const bad = checkedSigner({ getAddress: () => me, signTransaction: async () => other }, verify);
  await assert.rejects(bad.signTransaction(JSON.parse(JSON.stringify(built))), /not the one that was built/);
  // header fields: the same bytes written another way pass, other bytes do not
  const h = built.header;
  checkHeader({ ...h, chain_id: pad(h.chain_id), nonce: 'KAE' }, me, { chainId: MAINNET_CHAIN_ID, network: 'mainnet', header: h }, refuser);
  assert.throws(() => checkHeader({ ...h, nonce: 'KAI' }, me, { header: h }, refuser), /changed its nonce/);
  assert.throws(() => checkHeader({ ...h, chain_id: pad(h.chain_id) }, me, { network: 'test' }, refuser), /it is for mainnet/);
  assert.equal(b64('a+b/c=='), 'a-b_c');
  // a Mana limit the wallet sets: a whole number above 0, at most what the payer has
  assert.equal(checkWalletRc('500', 1000n), 500n);
  for (const no of ['1001', '0', '-1', '1e3', '', 'x', '1.5']) assert.throws(() => checkWalletRc(no, 1000n), /Mana limit/, no);
});

test('the shared signing code refuses a wallet copy with changed operations before any dry run (source)', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/lock.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function checkedSigner'), src.indexOf('export async function signAndSend'));
  assert.doesNotMatch(body, /catch/, 'checkedSigner never swallows a failed check');
});

test('tokenHasApprove: only the token refusing means "no approve"; a busy or unreachable node is an error, never a guess', async () => {
  const { tokenHasApprove } = await import('../src/lock.js');
  const T = addr();
  const answering = (fn) => ({ readContract: fn });
  assert.equal(await tokenHasApprove(answering(async () => ({ result: '' })), T), true);
  assert.equal(await tokenHasApprove(answering(async () => { throw new Error('unknown entry point'); }), T), false);
  for (const e of [new TypeError('Failed to fetch'), new Error('fetch failed'), new Error('request timed out'), new Error('HTTP 429 Too Many Requests'), new Error('connect ECONNREFUSED 127.0.0.1:8080')]) {
    await assert.rejects(tokenHasApprove(answering(async () => { throw e; }), T), /node did not answer\). Nothing was sent/, e.message);
  }
});

test('AB-133: a beneficiary with a one-letter typo is refused by its checksum', async () => {
  const typo = (a) => a.slice(0, -1) + (a.endsWith('z') ? 'y' : 'z'); // one wrong letter: the checksum no longer matches
  const base = { token: TOKEN, amount: '1', end: iso(NOW + DAY), mode: 'once' };
  await assert.rejects(buildAction('create_lock', { ...base, beneficiary: typo(OTHER) }, ctx()), /typo|checksum/);
});
