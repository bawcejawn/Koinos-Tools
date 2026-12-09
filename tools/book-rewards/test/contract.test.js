// The reward token's contract files: generated from one source, entry points right, build pinned, and the
// rules the book promises are in the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryPoint, filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, REWARD_TOKEN_ABI } from '../src/abi.js';
import { BOOK_TOKENS, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256, checkSettings, matchesSettings, normalizeInfo } from '../src/rewards.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/RewardToken.ts');
const body = (name) => src.slice(src.indexOf(`  ${name}(`), src.indexOf('\n  }\n', src.indexOf(`  ${name}(`)));

test('generated files are up to date (run: node scripts/contract-codegen.js tools/book-rewards/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points: one per method, plus authorize; KCS-4 names match the standard numbers', () => {
  assert.equal(Object.keys(ENTRY).length, messages.METHODS.length);
  for (const [name] of messages.METHODS) assert.equal(REWARD_TOKEN_ABI.methods[name].entry_point, entryPoint(name), name);
  assert.match(read('assembly/index.ts'), /case 0x4a2dbd90: \{ \/\/ authorize/);
  assert.equal(ENTRY.transfer, 0x27f576ca);
  assert.equal(ENTRY.balance_of, 0x5c721497);
  assert.equal(ENTRY.approve, 0x74e21680);
});

test('the build is pinned: wasm.sha256 is the newest published template', () => {
  const sha = read('wasm.sha256').trim();
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(TEMPLATE_SHA256, sha);
  assert.equal(TEMPLATE_CODE[sha], TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}"`));
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(pkg.devDependencies, { '@koinos/sdk-as': '1.5.1', assemblyscript: '0.27.29' });
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].name, pkg.name);
  assert.equal(read('.npmrc').trim(), 'ignore-scripts=true');
});

test('the code keeps the promises: coins only from claims, once per wallet, sealed, no owner', () => {
  // Only one place makes coins: claim. mint always fails.
  assert.equal([...src.matchAll(/supply\.value \+= /g)].length, 1);
  assert.match(body('claim'), /supply\.value \+= d\.amount;/);
  assert.match(body('mint'), /System\.fail\("nobody can mint this token/);
  assert.ok(!messages.MESSAGES.reward_info.some(([, n]) => /owner|admin|minter/.test(n)), 'no owner, admin or minter');
  assert.doesNotMatch(src, /requireOwner|set_|minter/, 'no owner actions');
  // Claim: own wallet, signed, once, limits.
  const c = body('claim');
  assert.match(c, /caller\.length == 0 \|\| Arrays\.equal\(caller, args\.account\), "claim from your own wallet/);
  assert.match(c, /System\.requireAuthority\(authority\.authorization_type\.contract_call, args\.account\);/);
  assert.match(c, /!this\.claimed\.get\(key\)!\.value, "this wallet already claimed this airdrop"/);
  assert.ok(c.indexOf('this.claimed.put(key, yes())') < c.indexOf('this.credit('), 'marked claimed before coins are made');
  assert.match(c, /d\.max_claims == 0 \|\| d\.claims < d\.max_claims/);
  // Sealed after set up; clean start.
  assert.match(src, /if \(i\.template\.length == 0\) return new authority\.authorize_result\(isSignedBy\(this\.contractId\)\);\n\s+return new authority\.authorize_result\(false\);/);
  assert.match(src, /meta!\.authorizes_call_contract && meta!\.authorizes_transaction_application && meta!\.authorizes_upload_contract/);
  assert.match(src, /already holds data from other code/);
  assert.match(src, /n\.setup_transaction = System\.getTransactionField\("id"\)!\.bytes_value;/);
  assert.match(src, /export const MAX_DROPS: i32 = 10;/);
  // The token never calls other contracts.
  assert.doesNotMatch(src, /System\.call\(/);
});

test('the book\'s tokens: BUN and FLOUR airdrops, much less FLOUR than BUN, all valid', () => {
  const bun = checkSettings(BOOK_TOKENS.BUN);
  const flour = checkSettings(BOOK_TOKENS.FLOUR);
  assert.deepEqual(bun.drops.map((d) => d.id).slice(0, 2), ['welcome', 'holders']);
  assert.ok(bun.drops.find((d) => d.id === 'holders').needs_balance > 0n, 'holders airdrop needs BUN');
  const total = (s) => s.drops.reduce((t, d) => t + d.amount, 0n);
  assert.ok(total(flour) * 5n <= total(bun), 'much less FLOUR than BUN per reader');
  for (const s of [bun, flour]) assert.equal(s.decimals, 8);
});

test('settings: only whole numbers, in plain words; decimals must be a number', () => {
  const base = { name: 'Bun Coin', symbol: 'BUN', decimals: 8 };
  for (const amount of ['1.5', 'abc', 1.5, true, null, -1n, '-1', '']) {
    assert.throws(() => checkSettings({ ...base, drops: [{ id: 'a', amount }] }), /whole number|more than 0|below 0/, String(amount));
  }
  for (const decimals of [null, '', '8', 8.5, 19, -1]) {
    assert.throws(() => checkSettings({ ...base, decimals, drops: [{ id: 'a', amount: 1n }] }), /Decimals/, String(decimals));
  }
  assert.throws(() => checkSettings({ ...base, drops: [{ id: 'a', amount: 1n, max_claims: 2n ** 64n }] }), /too big/);
  assert.equal(checkSettings({ ...base, drops: [{ id: 'a', amount: '100' }] }).drops[0].amount, 100n);
  assert.throws(() => checkSettings(), /Name/);
});

test('read-back check compares every setting', () => {
  const want = checkSettings(BOOK_TOKENS.BUN);
  const chain = (over = {}, drop = {}) => normalizeInfo({
    template: TEMPLATE, name: 'Bun Coin', symbol: 'BUN', decimals: 8,
    drops: want.drops.map((d, i) => ({ id: d.id, amount: String(d.amount), needs_balance: String(d.needs_balance), max_claims: String(d.max_claims), claims: '0', ...(i === 1 ? drop : {}) })),
    ...over,
  });
  assert.equal(matchesSettings(chain(), want), true);
  assert.equal(matchesSettings(chain({ name: 'Bun' }), want), false);
  assert.equal(matchesSettings(chain({ decimals: 6 }), want), false);
  assert.equal(matchesSettings(chain({}, { amount: '1' }), want), false);
  assert.equal(matchesSettings(chain({}, { needs_balance: '0' }), want), false);
  assert.equal(matchesSettings(chain({}, { max_claims: '9' }), want), false);
  assert.equal(matchesSettings(chain({}, { id: 'other' }), want), false);
  assert.equal(matchesSettings(chain({ drops: [] }), want), false);
});

test('KCS-4 writes refuse zero values and sends to the token itself; pre-load check covers the empty key', () => {
  assert.match(body('transfer'), /args\.value > 0/);
  assert.match(body('transfer'), /args\.to, this\.contractId/);
  assert.match(body('burn'), /args\.value > 0/);
  for (const space of ['balances', 'allowances', 'claimed']) assert.match(body('initialize'), new RegExp(`this\\.${space}\\.get\\(new Uint8Array\\(0\\)\\)`));
});

test('every airdrop the book offers is on the real token, with the same amount (airdrops are fixed forever)', async () => {
  // Carl, 2026-12-07: FLOUR (tools/book-flour, taxed) is the plentiful coin and gets the big airdrops; the book
  // story hands out three 10 BUN airdrops; BUN's 20, 30 and 50 hide on the tools site (eggs); BUN's welcome stays
  // unused. Each book airdrop names its id on the real token (`drop`).
  const { AIRDROPS } = await import('../../../site/book/ledger.js');
  const { BOOK_FLOUR } = await import('../../book-flour/src/flour.js');
  const onChain = { BUN: checkSettings(BOOK_TOKENS.BUN), FLOUR: checkSettings(BOOK_FLOUR) };
  const E8 = 10n ** 8n;
  const used = new Set();
  const total = { BUN: 0n, FLOUR: 0n };
  for (const [id, a] of Object.entries(AIRDROPS)) {
    const drop = onChain[a.token].drops.find((d) => d.id === a.drop);
    assert.ok(drop, `${a.token} has no airdrop "${a.drop}" for the book's "${id}"`);
    assert.equal(drop.amount, a.amount * E8, id);
    assert.equal(drop.needs_balance > 0n, Boolean(a.onlyHolders), id);
    assert.ok(!used.has(`${a.token}|${a.drop}`), `two book airdrops use ${a.token} ${a.drop}`);
    used.add(`${a.token}|${a.drop}`);
    if (!a.egg) total[a.token] += a.amount;
  }
  for (const d of onChain.FLOUR.drops) assert.ok(used.has(`FLOUR|${d.id}`), `FLOUR airdrop ${d.id} is not in the book`);
  for (const d of onChain.BUN.drops) assert.equal(used.has(`BUN|${d.id}`), d.id !== 'welcome', `BUN airdrop ${d.id}`);
  assert.deepEqual(total, { BUN: 30n, FLOUR: 230n }, 'the story: 230 FLOUR, 30 BUN');
});

test('claiming with your own wallet (book set-up step 6): exactly one claim on this token, for and paid by that wallet', async () => {
  const { buildClaim, verifyClaimTransaction, claimWithWallet } = await import('../src/rewards.js');
  const A = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
  const B = '13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb';
  const C = '17Ufp79MpoKSppwg6aieg119jQdTSnCgPY';
  const chainId = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
  const operations = JSON.parse(JSON.stringify([await buildClaim({ token: A, account: C, drop: 'welcome' })]));
  const tx = { header: { payer: C, chain_id: chainId }, operations: JSON.parse(JSON.stringify(operations)) };
  const want = { account: C, token: A, operations };
  verifyClaimTransaction(tx, want, { chainId, network: 'mainnet' });
  const bad = (change, why) => {
    const t = JSON.parse(JSON.stringify(tx));
    change(t);
    assert.throws(() => verifyClaimTransaction(t, want, { chainId, network: 'mainnet' }), why);
  };
  bad((t) => { t.header.payer = B; }, /another account pays/);
  bad((t) => { t.header.payee = B; }, /payee/);
  bad((t) => { t.operations.push(t.operations[0]); }, /exactly one/);
  bad((t) => { t.operations[0].call_contract.contract_id = B; }, /not a claim/);
  bad((t) => { t.operations[0].call_contract.entry_point = ENTRY.transfer; }, /not a claim/);
  for (const other of [await buildClaim({ token: A, account: B, drop: 'welcome' }), await buildClaim({ token: A, account: C, drop: 'holders' })]) {
    bad((t) => { t.operations[0] = JSON.parse(JSON.stringify(other)); }, /changed/);
  }
  assert.throws(() => verifyClaimTransaction(tx, want, { chainId: 'AAAA', network: 'test' }), /another chain|mainnet/);
  await assert.rejects(claimWithWallet({}), /required/);
  // on mainnet only the book's real coins, never a look-alike from the same template; nothing is read or signed first
  const { MAINNET_BOOK_TOKENS } = await import('../src/rewards.js');
  const { MAINNET_BUN, MAINNET_FLOUR } = await import('../../book-flour/src/flour.js');
  assert.deepEqual(MAINNET_BOOK_TOKENS, { BUN: MAINNET_BUN, FLOUR: MAINNET_FLOUR });
  let signed = false;
  const provider = { getChainId: async () => chainId };
  const signer = { getAddress: () => C, signTransaction: async () => { signed = true; } };
  await assert.rejects(claimWithWallet({ provider, nodeUrl: 'http://127.0.0.1:1', signer, token: C, drop: 'welcome', network: 'mainnet' }), /only the book's real BUN and FLOUR.*Nothing was sent/);
  assert.equal(signed, false);
});
