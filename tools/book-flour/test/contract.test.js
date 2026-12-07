// FLOUR's contract files: generated from one source, entry points right, build pinned, the reward token's reader
// accepts it, and the rules Carl was promised are in the code (2% taxes into the FLOUR/BUN pool, shares locked).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryPoint, filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, FLOUR_TOKEN_ABI } from '../src/abi.js';
import {
  BOOK_FLOUR, MAINNET_BUN, MAINNET_POOL, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256, buildOwnerCall, buildRun, checkFlourSettings,
  matchesFlourSettings, normalizeTax, taxOf, verifyFlourSetupTransaction,
} from '../src/flour.js';
import { BOOK_TOKENS, READABLE_CODE, TEMPLATE_CODE as REWARD_CODE, normalizeInfo, checkSettings } from '../../book-rewards/src/rewards.js';
import { ENTRY as REWARD_ENTRY, REWARD_TOKEN_ABI } from '../../book-rewards/src/abi.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/FlourToken.ts');
const body = (name) => src.slice(src.indexOf(`  ${name}(`), src.indexOf('\n  }\n', src.indexOf(`  ${name}(`)));
const A = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const B = '1GvkYr4weD2gDPuqFqXL6EFXXGibzwBuU5';
const C = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir';
const D = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';

test('generated files are up to date (run: node scripts/contract-codegen.js tools/book-flour/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points: one per method, plus authorize; KCS-4 and the reward token\'s calls keep their numbers', () => {
  assert.equal(Object.keys(ENTRY).length, messages.METHODS.length);
  for (const [name] of messages.METHODS) assert.equal(FLOUR_TOKEN_ABI.methods[name].entry_point, entryPoint(name), name);
  assert.match(read('assembly/index.ts'), /case 0x4a2dbd90: \{ \/\/ authorize/);
  for (const name of ['transfer', 'balance_of', 'approve', 'claim', 'has_claimed', 'get_reward_info', 'initialize', 'total_supply']) {
    assert.equal(ENTRY[name], REWARD_ENTRY[name], name);
  }
  // The sponsor and the book read FLOUR with the reward token's ABI: the shared messages are the same.
  const types = (abi) => abi.koilib_types.nested.token.nested;
  for (const m of ['reward_info', 'drop', 'claim_args', 'boole', 'uint64', 'transfer_args', 'approve_args', 'balance_of_args']) {
    assert.deepEqual(types(FLOUR_TOKEN_ABI)[m], types(REWARD_TOKEN_ABI)[m], m);
  }
});

test('the build is pinned, and the reward token\'s reader accepts FLOUR (only for reading, never set-up)', () => {
  const sha = read('wasm.sha256').trim();
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(TEMPLATE_SHA256, sha);
  assert.equal(TEMPLATE_CODE[sha], TEMPLATE);
  assert.equal(READABLE_CODE[sha], TEMPLATE);
  assert.equal(REWARD_CODE[sha], undefined, 'the reward token set-up never uploads FLOUR');
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}"`));
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(pkg.devDependencies, { '@koinos/sdk-as': '1.5.1', assemblyscript: '0.27.29' });
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].name, pkg.name);
  assert.equal(read('.npmrc').trim(), 'ignore-scripts=true');
});

test('the code keeps the promises: coins only from claims; taxes only down, at most 10%; shares locked', () => {
  assert.equal([...src.matchAll(/supply\.value \+= /g)].length, 1);
  assert.match(body('claim'), /supply\.value \+= d\.amount;/);
  assert.match(body('mint'), /System\.fail\("nobody can mint this token/);
  assert.match(src, /export const MAX_TAX_BPS: u32 = 1000;/);
  assert.match(body('set_taxes'), /args\.buy_tax_bps <= t\.buy_tax_bps && args\.sell_tax_bps <= t\.sell_tax_bps, "taxes can only go down/);
  // The only outside calls: the pool's get_pool, swap and add_liquidity; the pair's balance_of and approve.
  assert.deepEqual([...src.matchAll(/const (AFP_\w+|TOKEN_\w+): u32 = (0x[0-9a-f]+);/g)].map((m) => [m[1], m[2]]), [
    ['AFP_GET_POOL', '0x5c137711'], ['AFP_SWAP', '0xda47c2f4'], ['AFP_ADD_LIQUIDITY', '0x070659cd'], ['TOKEN_APPROVE', '0x74e21680'], ['TOKEN_BALANCE_OF', '0x5c721497'],
  ]);
  assert.doesNotMatch(src, /remove_liquidity|exit_liquidity|claim_balance|TOKEN_TRANSFER/, 'nothing ever takes the pool shares out');
  assert.match(body('run'), /add\.shares_to = this\.contractId;/);
  // authorize: before set-up the address's own key; after, only the call being made right now, from the token.
  const auth = body('authorize');
  assert.match(auth, /if \(i\.template\.length == 0\) return new authority\.authorize_result\(isSignedBy\(this\.contractId\)\);/);
  assert.match(auth, /Arrays\.equal\(c\.contract_id, a\.token_a\) && c\.entry_point == entry && Arrays\.equal\(c\.caller, this\.contractId\)/);
  assert.match(body('callOut'), /this\.acting\.put\(a\);\n\s+const r = System\.call\(contract, entry, args\);\n\s+this\.acting\.remove\(\);/);
  // The token's own coins move only through the allowance a run gives the pool.
  assert.match(body('checkAuthority'), /if \(Arrays\.equal\(account, this\.contractId\)\) return false;/);
  assert.match(body('approve'), /the token's own coins can not be approved/);
  assert.match(body('burn'), /the token's own coins can not be burned/);
  // Owner: signed, from its own transaction; marks contracts only.
  assert.match(body('onlyOwner'), /caller\.length == 0 \|\| Arrays\.equal\(caller, t\.owner\), "call from the owner's own wallet"/);
  assert.match(body('mark_pool'), /only a contract \(a pool\) can be marked/);
  // A run's price check: at most 1% under the pool's own price, less its fee; at most max_run_bps of the pool.
  assert.match(body('run'), /const minOut = mulDiv\(quote, 99, 100\);/);
  assert.match(src, /export const MAX_RUN_BPS: u32 = 50;/);
});

test('the book\'s FLOUR: 2% buy and sell tax, the bigger airdrops, valid', () => {
  const s = checkFlourSettings({ ...BOOK_FLOUR, owner: D, pool: MAINNET_POOL, pair: MAINNET_BUN }, { wallet: B });
  assert.deepEqual([s.buyTaxBps, s.sellTaxBps], [200, 200]);
  const total = (x) => x.drops.reduce((t, d) => t + d.amount, 0n);
  assert.equal(total(s), total(checkSettings(BOOK_TOKENS.BUN)), 'FLOUR is now the plentiful coin: the airdrops BUN has');
  assert.equal(MAINNET_BUN, A);
  assert.throws(() => checkFlourSettings({ ...BOOK_FLOUR, owner: D, pool: MAINNET_POOL, pair: MAINNET_BUN, sellTaxBps: 2.5 }), /whole number/);
  assert.throws(() => checkFlourSettings({ ...BOOK_FLOUR, owner: B, pool: MAINNET_POOL, pair: MAINNET_BUN }, { wallet: B }), /not be the new token account/);
  assert.throws(() => checkFlourSettings({ ...BOOK_FLOUR, owner: D, pool: A, pair: A }), /different/);
});

test('taxOf rounds up like the contract (splitting a trade never skips the tax)', () => {
  assert.equal(taxOf(10000n, 200), 200n);
  assert.equal(taxOf(1n, 200), 1n);
  assert.equal(taxOf(0n, 200), 0n);
  assert.equal(taxOf(10001n, 200), 201n);
  assert.equal(taxOf(2n ** 64n - 1n, 1000), (((2n ** 64n - 1n) * 1000n) + 9999n) / 10000n);
});

test('read-back check compares every tax setting', () => {
  const want = checkFlourSettings({ ...BOOK_FLOUR, owner: D, pool: MAINNET_POOL, pair: MAINNET_BUN });
  const info = normalizeInfo({
    template: TEMPLATE, name: 'Flour', symbol: 'FLOUR', decimals: 8,
    drops: want.drops.map((d) => ({ id: d.id, amount: String(d.amount), needs_balance: String(d.needs_balance), max_claims: String(d.max_claims), claims: '0' })),
  });
  const tax = (over = {}) => normalizeTax({ owner: D, pool: MAINNET_POOL, pair: MAINNET_BUN, buy_tax_bps: 200, sell_tax_bps: 200, marked: [MAINNET_POOL], ...over });
  assert.equal(matchesFlourSettings({ info, tax: tax() }, want), true);
  assert.equal(matchesFlourSettings({ info, tax: tax({ owner: C }) }, want), false);
  assert.equal(matchesFlourSettings({ info, tax: tax({ sell_tax_bps: 300 }) }, want), false);
  assert.equal(matchesFlourSettings({ info, tax: tax({ pair: C }) }, want), false);
  assert.equal(matchesFlourSettings({ info, tax: tax({ marked: [] }) }, want), false);
  assert.equal(matchesFlourSettings({ info }, want), false);
});

test('the set-up check refuses changed or unsafe transactions', () => {
  const ops = [{ upload_contract: { contract_id: B, bytecode: 'AA', abi: '', authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } }, { call_contract: { contract_id: B, entry_point: ENTRY.initialize, args: 'AA' } }];
  const header = { payer: B, chain_id: 'x', rc_limit: '1', nonce: 'x', operation_merkle_root: 'x' };
  const off = structuredClone(ops);
  off[0].upload_contract.authorizes_upload_contract = false;
  assert.throws(() => verifyFlourSetupTransaction({ header, operations: off }, { wallet: B, operations: off }), /safety switch/);
  const changed = structuredClone(ops);
  changed[1].call_contract.args = 'AB';
  assert.throws(() => verifyFlourSetupTransaction({ header, operations: changed }, { wallet: B, operations: ops }), /changed/);
  assert.throws(() => verifyFlourSetupTransaction({ header, operations: [ops[0]] }, { wallet: B, operations: ops }), /two operations/);
});

test('run and owner calls are built for the right entry points, with checked input', async () => {
  assert.equal((await buildRun({ token: B })).call_contract.entry_point, ENTRY.run);
  assert.equal((await buildOwnerCall({ token: B, action: 'set_taxes', args: { buyTaxBps: 100, sellTaxBps: 100 } })).call_contract.entry_point, ENTRY.set_taxes);
  assert.equal((await buildOwnerCall({ token: B, action: 'mark_pool', args: { pool: A, marked: true } })).call_contract.entry_point, ENTRY.mark_pool);
  assert.equal((await buildOwnerCall({ token: B, action: 'set_owner', args: { owner: '' } })).call_contract.entry_point, ENTRY.set_owner);
  await assert.rejects(buildOwnerCall({ token: B, action: 'set_taxes', args: { buyTaxBps: 2000, sellTaxBps: 0 } }), /0 to 1000/);
  await assert.rejects(buildOwnerCall({ token: B, action: 'drain', args: {} }), /Unknown/);
  await assert.rejects(buildRun({ token: 'nope' }), /not a Koinos address/);
});
