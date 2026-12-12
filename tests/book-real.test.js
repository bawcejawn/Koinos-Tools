// Real claims from the picture book (site/book/real.js): built-in ABIs match the contracts, every book
// airdrop maps to a real drop, the transaction check refuses anything but the one sponsored claim, and a
// whole claim runs against a pretend node (the real thing runs on a local chain in tools/book-sponsor's e2e,
// on both a reward token and the real FLOUR contract).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as koilib from 'koilib';
import { AIRDROPS } from '../site/book/ledger.js';
import {
  CLAIM_ENTRY, MAINNET, MAX_RC, SPONSOR_ABI, pickRcLimit, TOKEN_ABI, checkClaim, coins, realClaim, realDrop, realStatus, retry,
} from '../site/book/real.js';
import { BOOK_TOKENS } from '../tools/book-rewards/src/rewards.js';
import { BOOK_FLOUR, MAINNET_BUN, MAINNET_POOL } from '../tools/book-flour/src/flour.js';

// A test sponsor (the address of the first mainnet sponsor; real claims are off in the book until a sponsor that
// allows enough Mana is named in MAINNET).
const NET = { ...MAINNET, sponsor: '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir', minRc: 0n };
const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const BUN_ABI = json('../tools/book-rewards/contract/reward-token-abi.json');
const FLOUR_ABI = json('../tools/book-flour/contract/flour-token-abi.json');
const SPONSOR_FULL = json('../tools/book-sponsor/contract/book-sponsor-abi.json');

function sameAsGenerated(mini, full, pkg) {
  for (const [name, m] of Object.entries(mini.methods)) {
    const f = full.methods[name];
    assert.ok(f, `${name} exists`);
    assert.equal(m.entry_point, f.entry_point, `${name} entry point`);
    assert.equal(m.argument, f.argument, `${name} argument`);
    assert.equal(m.return, f.return, `${name} return`);
    assert.equal(m.read_only, f.read_only, `${name} read only`);
  }
  for (const [type, t] of Object.entries(mini.koilib_types.nested[pkg].nested)) {
    assert.deepEqual(t, full.koilib_types.nested[pkg].nested[type], `${pkg}.${type}`);
  }
}

test('the built-in ABIs are the contracts\' own (BUN, FLOUR, sponsor)', () => {
  sameAsGenerated(TOKEN_ABI, BUN_ABI, 'token');
  sameAsGenerated(TOKEN_ABI, FLOUR_ABI, 'token');
  sameAsGenerated(SPONSOR_ABI, SPONSOR_FULL, 'sponsor');
  assert.equal(CLAIM_ENTRY, 0xdd1b3c31);
});

test('mainnet addresses are the ones Carl set up (2026-12-07)', () => {
  assert.equal(MAINNET.tokens.BUN, MAINNET_BUN);
  assert.equal(MAINNET.tokens.FLOUR, '13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb');
  assert.equal(MAINNET.nodeUrl, 'https://api.koinos.io');
  assert.notEqual(NET.sponsor, MAINNET_POOL);
  // The second sponsor (Carl, 2026-12-08); never the first, which allows at most 1 KOIN (a claim needs ~1.6).
  assert.equal(MAINNET.sponsor, '1NxhsR51TNxSWQdADJMZNPWqo5VBReDDJY');
  assert.notEqual(MAINNET.sponsor, '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir');
  assert.ok(realDrop(AIRDROPS.welcome), 'real claims are on');
  assert.equal(realDrop(AIRDROPS.welcome, { ...MAINNET, sponsor: null }), null, 'no sponsor: no real claim button');
  assert.ok(MAINNET.minRc >= 200_000_000n && MAINNET.minRc <= MAX_RC);
  assert.ok(Object.isFrozen(MAINNET) && Object.isFrozen(MAINNET.tokens));
});

test('every book airdrop is a real drop of its coin, with the same amount', () => {
  const drops = { BUN: BOOK_TOKENS.BUN.drops, FLOUR: BOOK_FLOUR.drops };
  for (const [id, a] of Object.entries(AIRDROPS)) {
    const d = realDrop(a, NET);
    assert.ok(d, `${id} has a real version`);
    const real = drops[a.token].find((x) => x.id === d.drop);
    assert.ok(real, `${id}: drop ${d.drop} is set up on ${a.token}`);
    assert.equal(BigInt(real.amount), a.amount * 10n ** 8n, `${id}: same amount as on chain`);
    if (a.onlyHolders) assert.equal(a.onlyHolders, a.token, `${id}: holders of the same coin`);
    if (a.onlyHolders) assert.ok(BigInt(real.needs_balance ?? 0) > 0n, `${id}: chain also asks for a balance`);
  }
  const pairs = Object.values(AIRDROPS).map((a) => `${a.token}:${a.drop}`);
  assert.equal(new Set(pairs).size, pairs.length, 'no real drop is used twice');
  assert.equal(realDrop({ token: 'KOIN', drop: 'welcome', amount: 1n }, NET), null);
  assert.equal(realDrop({ token: 'BUN', drop: 'Bad Drop', amount: 1n }, NET), null);
});

test('coins() shows satoshi as coins; retry tries again only on network trouble', async () => {
  assert.equal(coins(10_000_000_000n), '100');
  assert.equal(coins(150_000_000n), '1.5');
  assert.equal(coins(1n), '0.00000001');
  let n = 0;
  assert.equal(await retry(async () => { if (++n < 3) throw new Error('Failed to fetch'); return 'ok'; }, { waitMs: 1 }), 'ok');
  n = 0;
  await assert.rejects(retry(async () => { n++; throw new Error('reverted'); }, { waitMs: 1 }), /reverted/);
  assert.equal(n, 1);
});

// ---- a pretend node ----
const reader = koilib.Signer.fromSeed('book real claims test reader');
const READER = reader.getAddress();
const wallet = { address: READER, wif: reader.getPrivateKey('wif') };
const tokenSer = new koilib.Serializer(TOKEN_ABI.koilib_types);
const sponsorSer = new koilib.Serializer(SPONSOR_ABI.koilib_types);
const b64 = (bytes) => koilib.utils.encodeBase64url(bytes);

// Mainnet's resource prices, read 2026-12-08.
const MAINNET_LIMITS = { resource_limit_data: { disk_storage_cost: '61374', network_bandwidth_cost: '9287', compute_bandwidth_cost: '48' } };
const WANT_RC = ((220n * 61374n + 360n * 9287n + 3_300_000n * 48n) * 3n + 1n) / 2n;

function pretendNode({ claimed = false, would = true, info = {}, revert = false, limits = MAINNET_LIMITS } = {}) {
  const sent = [];
  const node = {
    sent,
    async call(method) {
      if (method === 'chain.get_resource_limits') return limits;
      throw new Error(`unexpected call ${method}`);
    },
    async readContract({ contract_id, entry_point }) {
      if (entry_point === TOKEN_ABI.methods.has_claimed.entry_point) return { result: b64(await tokenSer.serialize({ value: claimed }, 'token.boole')) };
      if (entry_point === TOKEN_ABI.methods.balance_of.entry_point) return { result: b64(await tokenSer.serialize({ value: claimed ? '10000000000' : '0' }, 'token.uint64')) };
      if (entry_point === SPONSOR_ABI.methods.would_sponsor.entry_point) return { result: b64(await sponsorSer.serialize({ value: would }, 'sponsor.boole')) };
      if (entry_point === SPONSOR_ABI.methods.get_sponsor_info.entry_point) {
        return { result: b64(await sponsorSer.serialize({ template: 'koinos-tools-book-sponsor/1', min_rc: '250000000', max_rc: '400000000', tokens: [MAINNET.tokens.BUN, MAINNET.tokens.FLOUR], ...info }, 'sponsor.sponsor_info')) };
      }
      throw new Error(`unexpected read ${contract_id} ${entry_point}`);
    },
    async getNextNonce() { return 'KAE='; },
    async getChainId() { throw new Error('the chain id is built in'); },
    async sendTransaction(tx) {
      sent.push(structuredClone(tx));
      return { receipt: { id: tx.id, reverted: revert, logs: revert ? ['nope'] : [], rc_used: '2500000' }, transaction: { ...tx, wait: async () => { if (node.slow) throw new Error('timeout'); return { blockNumber: 1 }; } } };
    },
  };
  return node;
}
const welcome = AIRDROPS.welcome;

test('a real claim: one sponsored claim, signed only by the reader, sponsor\'s min Mana', async () => {
  const node = pretendNode();
  const steps = [];
  const r = await realClaim({ koilib, net: NET, provider: node, wallet, airdrop: welcome, onStep: (s) => steps.push(s) });
  assert.equal(r.already, false);
  assert.equal(node.sent.length, 1);
  const tx = node.sent[0];
  assert.equal(r.transactionId, tx.id);
  assert.equal(tx.header.payer, NET.sponsor);
  assert.equal(tx.header.payee, READER);
  assert.equal(tx.header.rc_limit, String(WANT_RC), '1.5 x the costliest claim at today\'s prices');
  assert.ok(WANT_RC > 250_000_000n && WANT_RC < 400_000_000n);
  assert.equal(tx.header.chain_id, MAINNET.chainId);
  assert.equal(tx.signatures.length, 1);
  assert.equal(tx.operations[0].call_contract.contract_id, MAINNET.tokens[welcome.token]);
  await checkClaim(koilib, tx, { net: NET, token: MAINNET.tokens[welcome.token], account: READER, drop: 'welcome', rcLimit: WANT_RC, signed: true });
  assert.deepEqual(steps, ['Asking Koinos…', 'Sending…', 'Sent. Waiting for the next block…']);
  assert.ok(!JSON.stringify(tx).includes(wallet.wif), 'the key is never in what is sent');
});

test('a claim that was sent but is slow to land says so, not an error', async () => {
  const node = pretendNode();
  node.slow = true;
  const r = await realClaim({ koilib, net: NET, provider: node, wallet, airdrop: welcome });
  assert.equal(r.pending, true);
  assert.equal(r.rcUsed, '2500000');
  assert.equal(node.sent.length, 1);
});

test('the Mana limit follows the price of Mana: never below the sponsor\'s min, never sent above its max', async () => {
  const lim = (c) => ({ resource_limit_data: { disk_storage_cost: '61374', network_bandwidth_cost: '9287', compute_bandwidth_cost: String(c) } });
  assert.equal(pickRcLimit(lim(1), { minRc: 250_000_000n, maxRc: 400_000_000n }), 250_000_000n, 'cheap Mana: the sponsor\'s min');
  assert.equal(pickRcLimit(lim(48), { minRc: 250_000_000n, maxRc: 400_000_000n }), WANT_RC);
  assert.equal(pickRcLimit(lim(80), { minRc: 250_000_000n, maxRc: 400_000_000n }), 400_000_000n, 'dear Mana: up to the max');
  assert.throws(() => pickRcLimit(lim(120), { minRc: 250_000_000n, maxRc: 400_000_000n }), /very expensive/);
  assert.throws(() => pickRcLimit({}, { minRc: 1n, maxRc: 2n }), /price of Mana/);
  for (const bad of ['1.5', 'abc', 1.5, '-3', null]) assert.throws(() => pickRcLimit(lim(bad), { minRc: 1n, maxRc: 400_000_000n }), /price of Mana/, String(bad));
  assert.equal(pickRcLimit(lim(48).resource_limit_data, { minRc: 250_000_000n, maxRc: 400_000_000n }), WANT_RC, 'the bare form too');
  // a sponsor whose max is above MAX_RC is held to MAX_RC, and the claim still checks out
  const dear = pretendNode({ limits: lim(80), info: { max_rc: '900000000' } });
  await realClaim({ koilib, net: NET, provider: dear, wallet, airdrop: welcome });
  assert.equal(dear.sent[0].header.rc_limit, String(MAX_RC));
  // the price can't be read: nothing is sent
  const deaf = pretendNode();
  deaf.call = async () => { throw new Error('reverted'); };
  await assert.rejects(realClaim({ koilib, net: NET, provider: deaf, wallet, airdrop: welcome }), /reverted/);
  assert.equal(deaf.sent.length, 0);
  const node = pretendNode({ limits: lim(120) });
  await assert.rejects(realClaim({ koilib, net: NET, provider: node, wallet, airdrop: welcome }), /very expensive/);
  assert.equal(node.sent.length, 0);
});

test('a sponsor that allows too little Mana for a claim is refused before anything is sent', async () => {
  const node = pretendNode();
  await assert.rejects(realClaim({ koilib, net: { ...NET, minRc: 300_000_000n }, provider: node, wallet, airdrop: welcome }), /too little Mana/);
  assert.equal(node.sent.length, 0);
});

test('a real claim refuses before signing when it should not go', async () => {
  let node = pretendNode({ claimed: true });
  assert.deepEqual(await realClaim({ koilib, net: NET, provider: node, wallet, airdrop: welcome }), { already: true, transactionId: null });
  assert.equal(node.sent.length, 0);
  node = pretendNode({ would: false });
  await assert.rejects(realClaim({ koilib, net: NET, provider: node, wallet, airdrop: welcome }), /can't pay/);
  await assert.rejects(realClaim({ koilib, net: NET, provider: node, wallet, airdrop: AIRDROPS.holders }), /need real FLOUR/);
  for (const info of [{ min_rc: '0' }, { min_rc: String(MAX_RC + 1n), max_rc: String(MAX_RC * 2n) }, { min_rc: '300000000', max_rc: '260000000' }, { tokens: [MAINNET.tokens.BUN] }]) {
    node = pretendNode({ info });
    await assert.rejects(realClaim({ koilib, net: NET, provider: node, wallet, airdrop: welcome }), /Nothing was sent/);
    assert.equal(node.sent.length, 0);
  }
  await assert.rejects(realClaim({ koilib, net: NET, provider: pretendNode(), wallet: { ...wallet, address: NET.sponsor }, airdrop: welcome }), /does not match/);
  await assert.rejects(realClaim({ koilib, net: NET, provider: pretendNode(), wallet, airdrop: { token: 'KOIN', drop: 'x', amount: 1n } }), /practice only/);
  await assert.rejects(realClaim({ koilib, net: NET, provider: pretendNode({ revert: true }), wallet, airdrop: welcome }), /refused it: nope/);
});

test('realStatus reads claimed, sponsor and balance', async () => {
  assert.deepEqual(await realStatus({ koilib, net: NET, provider: pretendNode({ claimed: true }), account: READER, airdrop: welcome }), { claimed: true, wouldPay: false, balance: 10_000_000_000n });
  assert.deepEqual(await realStatus({ koilib, net: NET, provider: pretendNode(), account: READER, airdrop: welcome }), { claimed: false, wouldPay: true, balance: 0n });
  await assert.rejects(realStatus({ koilib, net: NET, provider: pretendNode(), account: 'nope', airdrop: welcome }), /does not look right/);
});

test('checkClaim refuses anything but the one claim', async () => {
  const token = MAINNET.tokens.FLOUR;
  const { operation } = await new koilib.Contract({ id: token, abi: TOKEN_ABI }).functions.claim({ account: READER, drop: 'welcome' }, { onlyOperation: true });
  const good = { header: { payer: NET.sponsor, payee: READER, chain_id: MAINNET.chainId, rc_limit: '10000000' }, operations: [operation], signatures: ['x'] };
  const expect = { net: NET, token, account: READER, drop: 'welcome', rcLimit: 10_000_000n, signed: true };
  await checkClaim(koilib, good, expect);
  const bad = async (change, why) => {
    const tx = structuredClone(good);
    change(tx);
    await assert.rejects(checkClaim(koilib, tx, expect), why);
  };
  await bad((t) => { t.header.payer = READER; }, /other than the book sponsor/);
  await bad((t) => { t.header.payee = NET.sponsor; }, /another wallet/);
  await bad((t) => { t.header.chain_id = 'x'; }, /another chain/);
  await bad((t) => { t.header.rc_limit = '99999999'; }, /Mana limit/);
  await bad((t) => { t.operations.push(t.operations[0]); }, /exactly one/);
  await bad((t) => { t.operations[0].call_contract.contract_id = MAINNET.tokens.BUN; }, /not a claim on this coin/);
  await bad((t) => { t.operations[0].call_contract.entry_point = 1; }, /not a claim/);
  await bad((t) => { t.signatures.push('y'); }, /only your signature/);
  const other = (await new koilib.Contract({ id: token, abi: TOKEN_ABI }).functions.claim({ account: NET.sponsor, drop: 'welcome' }, { onlyOperation: true })).operation;
  await bad((t) => { t.operations[0] = structuredClone(other); }, /claims something else/);
  await assert.rejects(checkClaim(koilib, { ...good, header: { ...good.header, rc_limit: String(MAX_RC + 1n) } }, { ...expect, rcLimit: MAX_RC + 1n }), /Mana limit/);
});

test('the book page loads real.js only through actions.js, and nothing else reads the guest key for the network', () => {
  const real = readFileSync(new URL('../site/book/real.js', import.meta.url), 'utf8');
  assert.doesNotMatch(real, /localStorage|sessionStorage|fetch\(|XMLHttpRequest|import\(/);
  assert.match(real, /new koilib\.Provider\(\[net\.nodeUrl\]\)/);
  const html = readFileSync(new URL('../site/book/index.html', import.meta.url), 'utf8');
  assert.match(html, /connect-src 'self' https:\/\/api\.koinos\.io;/);
});

test('the wallet bar reads the real BUN and FLOUR of the guest wallet (read only), and nothing when real claims are off', async () => {
  const { realBalances } = await import('../site/book/real.js');
  const asked = [];
  const stub = {
    Contract: class {
      constructor({ id, abi }) { this.id = id; assert.equal(abi, TOKEN_ABI, 'built-in ABI only'); }
      get functions() {
        return { balance_of: async ({ owner }) => { asked.push([this.id, owner]); return { result: { value: this.id === MAINNET.tokens.BUN ? '1000000000' : '23000000000' } }; } };
      }
    },
  };
  const account = '17Ufp79MpoKSppwg6aieg119jQdTSnCgPY';
  assert.deepEqual(await realBalances({ koilib: stub, provider: {}, account }), { BUN: 10n * 10n ** 8n, FLOUR: 230n * 10n ** 8n });
  assert.deepEqual(asked, [[MAINNET.tokens.BUN, account], [MAINNET.tokens.FLOUR, account]]);
  assert.equal(await realBalances({ koilib: stub, provider: {}, net: { ...MAINNET, sponsor: null }, account }), null);
  assert.equal(await realBalances({ koilib: stub, provider: {}, account: 'nope' }), null);
  const book = readFileSync(new URL('../site/book/book.js', import.meta.url), 'utf8');
  assert.match(book, /⛓️ Real on Koinos \(demo coins\):/);
  assert.doesNotMatch(book, /'🧪 Practice mode'/, 'the badge says the story steps are practice, not the whole book');
});
