// Random-action ("fuzz") test of the FEE version of the EVM swap contract (HtlcSwapFee.sol, afp-htlc-fee/2) on a
// local Hardhat chain. TEST ONLY. Same as evm-fuzz.e2e.js, plus: every lock has a random fee (sometimes over the 0.15%
// limit, which must be refused), a claim pays amount - fee to the receiver and the fee to the fee wallet (each may
// wait on its own), payOutFee retries a waiting fee, the fee wallet can be frozen, and a refund never pays a fee.
// Thousands of random locks, claims (right and wrong secrets), refunds, payOuts, clock jumps, freezes and pauses,
// from several accounts, with the chain's own coin and three kinds of token. After every step it checks:
//  - the contract did exactly what a simple model of the rules says (succeed or refuse),
//  - the contract holds exactly the coins of its open locks and waiting payments, for every token (no coin is
//    ever stuck, lost or taken),
//  - every lock reads back as the model says, and a token only ever moves to the lock's own sender or receiver.
// Seeded, so a failure can be replayed: FUZZ_SEED=<n> FUZZ_STEPS=<n> npm run test:evm-fuzz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { compile } from '../evm/build.js';
import { NATIVE, buildEvmClaim, buildEvmPayOut, buildEvmRefund, readEvmBalance, selector } from '../src/evm.js';
import { buildEvmTestContracts } from './build-test-contracts.js';
import { startEvmChain } from './evm-chain.js';

const SEED = Number(process.env.FUZZ_SEED ?? 20261208);
const STEPS = Number(process.env.FUZZ_STEPS ?? 3000);
const HOUR = 3600;
const DAY = 24 * HOUR;
const GAS = '0x7a1200'; // a fixed limit: a refused call is mined and fails, so the clock stays exact

// small seeded random numbers (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n) => Math.floor(next() * n), pick: (list) => list[Math.floor(next() * list.length)], chance: (p) => next() < p };
}

const hex32 = (bytes) => Buffer.from(bytes).toString('hex');
const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const addrWord = (a) => a.slice(2).toLowerCase().padStart(64, '0');

test('EVM swap contract with fee: random actions keep every rule and every coin', { timeout: 15 * 60_000 }, async (t) => {
  const r = rng(SEED);
  t.diagnostic(`seed ${SEED}, ${STEPS} steps (replay: FUZZ_SEED=${SEED} FUZZ_STEPS=${STEPS})`);
  const evm = await startEvmChain({ port: 19545 + (SEED % 1000) });
  t.after(() => evm.stop());
  const built = compile('HtlcSwapFee');
  assert.equal(createHash('sha256').update(Buffer.from(built.runtime.slice(2), 'hex')).digest('hex'),
    readFileSync(new URL('../evm/runtime-fee.sha256', import.meta.url), 'utf8').trim(), 'the fuzz test must run the published build');
  const T = buildEvmTestContracts();
  const [deployer, ...people] = evm.accounts;
  const users = people.slice(0, 4).map((a) => a.toLowerCase());
  const FEE = people[5].toLowerCase(); // the fee wallet: never locks, claims or refunds

  // the clock: every transaction gets the next exact block time, so "before / at the deadline" is known
  let now = Number(BigInt((await evm.raw('eth_getBlockByNumber', ['latest', false])).timestamp)) + 10;
  const tx = async (from, call) => {
    now += 1;
    await evm.raw('evm_setNextBlockTimestamp', [now]);
    try {
      await evm.send(from, { ...call, gas: GAS });
      return true;
    } catch (e) {
      if (e.message !== 'reverted' && !/VM Exception|reverted/.test(e.message)) throw e;
      // Hardhat mines a refused call (with a fixed gas limit); if it did not, use up the set time anyway
      const latest = Number(BigInt((await evm.raw('eth_getBlockByNumber', ['latest', false])).timestamp));
      if (latest < now) await evm.raw('evm_mine');
      return false;
    }
  };

  // a fee contract needs a fee wallet: deploying without one is refused
  assert.equal(await tx(deployer, { data: `${built.bytecode}${'0'.repeat(64)}` }), false, 'no fee wallet: refused');
  const E = (await evm.deploy(deployer, `${built.bytecode}${addrWord(FEE)}`)).toLowerCase();
  assert.equal(`0x${(await evm.raw('eth_call', [{ to: E, data: selector('feeTo()') }, 'latest'])).slice(-40)}`, FEE);
  const LOCK_SEL = selector('lock(address,address,uint256,bytes32,uint64,uint256)');
  const lockCall = ({ receiver, token, amount, hashlock, deadline, fee }) => ({
    to: E, data: `${LOCK_SEL}${addrWord(receiver)}${addrWord(token)}${word(amount)}${hashlock}${word(deadline)}${word(fee)}`,
    value: token === NATIVE ? `0x${amount.toString(16)}` : '0x0',
  });
  const PAYFEE_SEL = selector('payOutFee(uint256)');
  // getLock(id) -> the Lock struct as 13 words (sender receiver token amount hashlock deadline createdAt closedAt state secret payout fee feePayout)
  const readLock = async (id) => {
    const out = (await evm.raw('eth_call', [{ to: E, data: `${selector('getLock(uint256)')}${word(id)}` }, 'latest'])).slice(2);
    const w = (i) => out.slice(64 * i, 64 * (i + 1));
    return { sender: `0x${w(0).slice(24)}`, receiver: `0x${w(1).slice(24)}`, amount: BigInt(`0x${w(3)}`), state: Number(BigInt(`0x${w(8)}`)),
      secret: BigInt(`0x${w(9)}`) === 0n ? '' : w(9), payout: Number(BigInt(`0x${w(10)}`)), fee: BigInt(`0x${w(11)}`), feePayout: Number(BigInt(`0x${w(12)}`)) };
  };
  const enc = (s, d) => `${'40'.padStart(64, '0')}${d.toString(16).padStart(64, '0')}${s.length.toString(16).padStart(64, '0')}${Buffer.from(s).toString('hex').padEnd(64, '0')}`;
  const PLAIN = (await evm.deploy(deployer, `${T.TestToken}${enc('TKN', 18)}`)).toLowerCase();
  const NORET = (await evm.deploy(deployer, T.NoReturnToken)).toLowerCase();
  const FREEZE = (await evm.deploy(deployer, T.FreezableToken)).toLowerCase();
  const tokens = [NATIVE, PLAIN, NORET, FREEZE];
  // deploys mine their own blocks: take the clock up to the chain's again
  now = Math.max(now, Number(BigInt((await evm.raw('eth_getBlockByNumber', ['latest', false])).timestamp))) + 10;
  const MINT = 10n ** 30n;
  for (const tok of [PLAIN, NORET, FREEZE]) {
    for (const u of users) {
      assert.ok(await tx(deployer, { to: tok, data: `${selector('mint(address,uint256)')}${addrWord(u)}${word(MINT)}` }));
      assert.ok(await tx(u, { to: tok, data: `${selector('approve(address,uint256)')}${addrWord(E)}${word(2n ** 256n - 1n)}` }));
    }
  }

  // the model
  const frozen = new Set();
  let paused = false;
  const locks = []; // index = id - 1
  const held = Object.fromEntries(tokens.map((k) => [k, 0n])); // what the contract must hold, per token
  const userBal = {}; // token balances of users and the fee wallet (tokens only; the coin also pays gas)
  for (const tok of [PLAIN, NORET, FREEZE]) for (const u of users) userBal[`${tok}|${u}`] = MINT;
  for (const tok of [PLAIN, NORET, FREEZE]) userBal[`${tok}|${FEE}`] = 0n;
  let feeCoin = 0n; // the chain's own coin the fee wallet got (it sends no transactions, so its balance is exact)
  const feeCoinStart = BigInt(await evm.raw('eth_getBalance', [FEE, 'latest']));
  // would a payment of this token from the contract to `to` go through right now?
  const pays = (tok, to) => tok !== FREEZE || (!paused && !frozen.has(to) && !frozen.has(E));
  const move = (tok, who, delta) => {
    if (tok !== NATIVE) userBal[`${tok}|${who}`] += delta;
    else if (who === FEE) feeCoin += delta;
  };

  const counts = {};
  const did = (name, ok) => { counts[`${name} ${ok ? 'ok' : 'refused'}`] = (counts[`${name} ${ok ? 'ok' : 'refused'}`] ?? 0) + 1; };

  for (let step = 0; step < STEPS; step += 1) {
    const roll = r.next();
    const where = `step ${step} (seed ${SEED})`;
    if (roll < 0.30) {
      // lock: mostly valid, sometimes a bad amount, receiver or deadline
      const sender = r.pick(users);
      let receiver = r.pick(users);
      if (r.chance(0.08)) receiver = sender;
      if (r.chance(0.03)) receiver = '0x0000000000000000000000000000000000000000';
      if (r.chance(0.03)) receiver = E;
      if (r.chance(0.03)) receiver = FEE;
      const token = r.chance(0.4) ? FREEZE : r.pick(tokens);
      const amount = r.chance(0.05) ? 0n : BigInt(1 + r.int(1_000_000)) * 10n ** BigInt(r.int(12));
      const secret = new Uint8Array(32).map(() => r.int(256));
      const hashlock = createHash('sha256').update(secret).digest('hex');
      const at = now + 1; // the block time the lock will get
      const span = r.chance(0.8) ? r.pick([HOUR, HOUR + 1 + r.int(DAY), 30 * DAY, HOUR + r.int(3 * DAY)]) : r.pick([HOUR - 1, 30 * DAY + 1, r.int(HOUR), 30 * DAY + 1 + r.int(DAY)]);
      const deadline = at + span;
      const maxFee = (amount * 15n) / 10000n;
      const fee = r.chance(0.06) ? maxFee + 1n + BigInt(r.int(5)) : r.chance(0.2) ? 0n : r.chance(0.5) ? maxFee : (maxFee * BigInt(r.int(1000))) / 1000n;
      const call = lockCall({ receiver, token, amount, hashlock, deadline, fee });
      if (r.chance(0.04) && token === NATIVE) call.value = `0x${(amount + 1n).toString(16)}`; // wrong coin amount
      if (r.chance(0.04) && token !== NATIVE) call.value = '0x1'; // coins sent with a token lock
      const pullOk = token !== FREEZE || (!paused && !frozen.has(sender) && !frozen.has(E));
      const expect = receiver !== '0x0000000000000000000000000000000000000000' && receiver !== sender && receiver !== E && receiver !== FEE
        && amount > 0n && fee <= maxFee && span >= HOUR && span <= 30 * DAY
        && (token === NATIVE ? BigInt(call.value) === amount : call.value === '0x0' && pullOk);
      const ok = await tx(sender, call);
      did('lock', ok);
      assert.equal(ok, expect, `${where}: lock ${JSON.stringify({ token, amount: String(amount), fee: String(fee), span, receiver, value: call.value, paused, frozenSender: frozen.has(sender) })}`);
      if (ok) {
        locks.push({ id: locks.length + 1, sender, receiver, token, amount, fee, hashlock, secret: hex32(secret), deadline, state: 1, payout: 0, feePayout: 0 });
        held[token] += amount;
        move(token, sender, -amount);
      }
    } else if (roll < 0.55 && locks.length) {
      // claim with the right secret, a wrong one, or a made-up lock number
      const open = locks.filter((x) => x.state === 1);
      const l = r.chance(0.05) ? null : open.length && r.chance(0.7) ? r.pick(open) : r.pick(locks);
      const id = l ? l.id : locks.length + 1 + r.int(5);
      const right = l && r.chance(0.8);
      const secret = right ? l.secret : hex32(new Uint8Array(32).map(() => r.int(256)));
      const caller = r.pick(users);
      const at = now + 1;
      const expect = Boolean(l && right && l.state === 1 && at < l.deadline);
      const ok = await tx(caller, buildEvmClaim(E, id, secret));
      did('claim', ok);
      assert.equal(ok, expect, `${where}: claim lock ${id} right=${right} state=${l?.state} at=${at} deadline=${l?.deadline}`);
      if (ok) {
        l.state = 2;
        if (pays(l.token, l.receiver)) {
          l.payout = 1;
          held[l.token] -= l.amount - l.fee;
          move(l.token, l.receiver, l.amount - l.fee);
        } else {
          l.payout = 2;
          did('claim waits', true);
        }
        if (l.fee > 0n) {
          if (pays(l.token, FEE)) {
            l.feePayout = 1;
            held[l.token] -= l.fee;
            move(l.token, FEE, l.fee);
            did('fee paid', true);
          } else {
            l.feePayout = 2;
            did('fee waits', true);
          }
        }
      }
    } else if (roll < 0.70 && locks.length) {
      const open = locks.filter((x) => x.state === 1);
      const l = open.length && r.chance(0.6) ? r.pick(open) : r.pick(locks);
      const at = now + 1;
      if (r.chance(0.35)) {
        // refundTo (AB-115): the sender only, from the deadline on, to another wallet (sometimes a bad one)
        const caller = r.chance(0.7) ? l.sender : r.pick(users);
        const to = r.chance(0.1) ? r.pick([E, NATIVE]) : r.pick(users);
        const expect = caller === l.sender && l.state === 1 && at >= l.deadline && to !== E && to !== NATIVE && pays(l.token, to);
        const ok = await tx(caller, { to: E, data: `${selector('refundTo(uint256,address)')}${word(l.id)}${addrWord(to)}`, value: '0x0' });
        did('refundTo', ok);
        assert.equal(ok, expect, `${where}: refundTo lock ${l.id} by ${caller} to ${to} state=${l.state} at=${at} deadline=${l.deadline}`);
        if (ok) {
          l.state = 3;
          held[l.token] -= l.amount;
          move(l.token, to, l.amount);
        }
      } else {
        const expect = l.state === 1 && at >= l.deadline && pays(l.token, l.sender);
        const ok = await tx(r.pick(users), buildEvmRefund(E, l.id));
        did('refund', ok);
        assert.equal(ok, expect, `${where}: refund lock ${l.id} state=${l.state} at=${at} deadline=${l.deadline}`);
        if (ok) {
          l.state = 3;
          held[l.token] -= l.amount;
          move(l.token, l.sender, l.amount);
        }
      }
    } else if (roll < 0.78 && locks.length) {
      const waiting = locks.filter((x) => x.payout === 2);
      const l = waiting.length && r.chance(0.8) ? r.pick(waiting) : r.pick(locks);
      const expect = l.state === 2 && l.payout === 2 && pays(l.token, l.receiver);
      const ok = await tx(r.pick(users), buildEvmPayOut(E, l.id));
      did('payOut', ok);
      assert.equal(ok, expect, `${where}: payOut lock ${l.id} state=${l.state} payout=${l.payout}`);
      if (ok) {
        l.payout = 1;
        held[l.token] -= l.amount - l.fee;
        move(l.token, l.receiver, l.amount - l.fee);
      }
    } else if (roll < 0.81 && locks.length) {
      const waiting = locks.filter((x) => x.feePayout === 2);
      const l = waiting.length && r.chance(0.8) ? r.pick(waiting) : r.pick(locks);
      const expect = l.state === 2 && l.feePayout === 2 && pays(l.token, FEE);
      const ok = await tx(r.pick(users), { to: E, data: `${PAYFEE_SEL}${word(l.id)}`, value: '0x0' });
      did('payOutFee', ok);
      assert.equal(ok, expect, `${where}: payOutFee lock ${l.id} state=${l.state} feePayout=${l.feePayout}`);
      if (ok) {
        l.feePayout = 1;
        held[l.token] -= l.fee;
        move(l.token, FEE, l.fee);
      }
    } else if (roll < 0.85) {
      // the token issuer freezes or unfreezes someone (sometimes the swap contract itself), or pauses everything
      const waiting = locks.filter((x) => x.payout === 2 || x.feePayout === 2);
      const blocked = waiting.length && r.chance(0.5) ? [r.pick(waiting).receiver, FEE, E].filter((a) => frozen.has(a)) : [];
      if (waiting.length && paused && r.chance(0.5)) {
        paused = false;
        assert.ok(await tx(deployer, { to: FREEZE, data: `${selector('pause(bool)')}${word(0)}` }));
      } else if (blocked.length) {
        // the issuer lifts a freeze that holds a waiting payment (so payOut gets tried after a freeze ends)
        const who = blocked[0];
        assert.ok(await tx(deployer, { to: FREEZE, data: `${selector('freeze(address,bool)')}${addrWord(who)}${word(0)}` }));
        frozen.delete(who);
      } else if (r.chance(0.25)) {
        paused = !paused;
        assert.ok(await tx(deployer, { to: FREEZE, data: `${selector('pause(bool)')}${word(paused ? 1 : 0)}` }));
      } else {
        const who = r.chance(0.15) ? E : r.chance(0.2) ? FEE : r.pick(users);
        const on = !frozen.has(who);
        assert.ok(await tx(deployer, { to: FREEZE, data: `${selector('freeze(address,bool)')}${addrWord(who)}${word(on ? 1 : 0)}` }));
        if (on) frozen.add(who); else frozen.delete(who);
      }
      did('freeze/pause', true);
    } else {
      // time passes: a little, around an hour, or days
      now += r.pick([1, 59, HOUR, HOUR + r.int(HOUR), r.int(3 * DAY), 31 * DAY]);
      await evm.raw('evm_setNextBlockTimestamp', [now]);
      await evm.raw('evm_mine');
      did('time', true);
    }

    // invariants, every step: the contract holds exactly what the model says, per token
    for (const tok of tokens) {
      assert.equal(await readEvmBalance(evm.url, tok, E), held[tok], `${where}: the contract holds the wrong amount of ${tok}`);
    }
    // every 25 steps (and at the end): every lock and every user token balance
    if (step % 25 === 24 || step === STEPS - 1) {
      assert.equal(BigInt(await evm.raw('eth_call', [{ to: E, data: selector('lockCount()') }, 'latest'])), BigInt(locks.length));
      for (const l of locks) {
        const got = await readLock(l.id);
        assert.equal(got.state, l.state, `${where}: lock ${l.id} state`);
        assert.equal(got.payout, l.payout, `${where}: lock ${l.id} payout`);
        assert.equal(got.fee, l.fee, `${where}: lock ${l.id} fee`);
        assert.equal(got.feePayout, l.feePayout, `${where}: lock ${l.id} fee payout`);
        assert.equal(got.amount, l.amount);
        assert.equal(got.sender.toLowerCase(), l.sender);
        assert.equal(got.receiver.toLowerCase(), l.receiver);
        assert.equal(got.secret, l.state === 2 ? l.secret : '', `${where}: lock ${l.id} secret is public only after a claim`);
      }
      for (const tok of [PLAIN, NORET, FREEZE]) {
        for (const u of [...users, FEE]) assert.equal(await readEvmBalance(evm.url, tok, u), userBal[`${tok}|${u}`], `${where}: ${u} balance of ${tok}`);
      }
      assert.equal(BigInt(await evm.raw('eth_getBalance', [FEE, 'latest'])), feeCoinStart + feeCoin, `${where}: the fee wallet's coins`);
    }
  }
  t.diagnostic(`locks made: ${locks.length}; ${JSON.stringify(counts)}`);
  // the run must have reached the interesting cases, or it proves little
  for (const k of ['lock ok', 'lock refused', 'claim ok', 'claim refused', 'refund ok', 'refund refused', 'refundTo ok', 'refundTo refused', 'payOut ok', 'fee paid ok', 'fee waits ok', 'payOutFee ok', 'payOutFee refused']) {
    assert.ok(counts[k] > 0, `the random run never reached "${k}": change the seed or add steps`);
  }
  assert.ok(locks.some((l) => l.payout === 2 || counts['payOut ok']), 'a waiting payment was reached');
});
