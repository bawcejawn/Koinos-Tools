// The book sponsor's contract files: generated from one source, entry points right, build pinned, and the
// rules it promises are in the code; settings and transaction checks in plain words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryPoint, filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import * as rewardMessages from '../../book-rewards/contract/messages.js';
import { ENTRY as REWARD_ENTRY } from '../../book-rewards/src/abi.js';
import { ENTRY, BOOK_SPONSOR_ABI } from '../src/abi.js';
import {
  CLAIM_ENTRY, MAINNET_KOIN, MAINNET_MIN_RC, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256, buildWithdraw, checkSettings, matchesSettings, normalizeInfo,
  verifySponsoredClaim, verifyWithdrawTransaction,
} from '../src/sponsor.js';
import { MAINNET as BOOK_MAINNET } from '../../../site/book/real.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/BookSponsor.ts');
const body = (name) => src.slice(src.indexOf(`  ${name}(`), src.indexOf('\n  }\n', src.indexOf(`  ${name}(`)));
const A = '1AYz8RCnoafLnifMjJbgNb2aeW5CbZj8Tp';
const B = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const C = '1Mzp89UVcFPh9UaQ1WTzRuvzBZBd1vJ8bn';
const D = '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ';

test('generated files are up to date (run: node scripts/contract-codegen.js tools/book-sponsor/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points: one per method, plus authorize; the token and KOIN numbers it calls are right', () => {
  assert.equal(Object.keys(ENTRY).length, messages.METHODS.length);
  for (const [name] of messages.METHODS) assert.equal(BOOK_SPONSOR_ABI.methods[name].entry_point, entryPoint(name), name);
  assert.match(read('assembly/index.ts'), /case 0x4a2dbd90: \{ \/\/ authorize/);
  const hex = (n) => `0x${n.toString(16).padStart(8, '0')}`;
  assert.match(src, new RegExp(`const CLAIM: u32 = ${hex(REWARD_ENTRY.claim)};`));
  assert.match(src, new RegExp(`const HAS_CLAIMED: u32 = ${hex(REWARD_ENTRY.has_claimed)};`));
  assert.match(src, new RegExp(`const GET_REWARD_INFO: u32 = ${hex(REWARD_ENTRY.get_reward_info)};`));
  assert.match(src, new RegExp(`const BALANCE_OF: u32 = ${hex(REWARD_ENTRY.balance_of)};`));
  assert.match(src, /const TRANSFER: u32 = 0x27f576ca;/);
  assert.match(src, new RegExp(`const TOTAL_SUPPLY: u32 = ${hex(REWARD_ENTRY.total_supply)};`));
  assert.equal(CLAIM_ENTRY, REWARD_ENTRY.claim);
});

test('the reward token messages it reads have the same fields as the reward token', () => {
  for (const name of ['claim_args', 'boole', 'uint64', 'balance_of_args', 'drop', 'reward_info', 'transfer_args']) {
    assert.deepEqual(messages.MESSAGES[name], rewardMessages.MESSAGES[name], name);
  }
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

test('the code keeps the promises: pays only for one claim by the payee, that will work, within the Mana limits', () => {
  const p = body('paysFor');
  assert.match(p, /Arrays\.equal\(h\.payer, this\.contractId\)/);
  assert.match(p, /isAddress\(h\.payee\)/);
  assert.match(p, /h\.rc_limit < i\.min_rc \|\| h\.rc_limit > i\.max_rc/);
  assert.match(p, /tx\.operations\.length != 1/);
  assert.match(p, /call\.entry_point != CLAIM \|\| !hasAddress\(i\.tokens, call\.contract_id\)/);
  assert.match(p, /Arrays\.equal\(c\.account, h\.payee\)/);
  assert.match(p, /tx\.signatures\.length != 1 \|\| !isSignedBy\(h\.payee\)/);
  assert.match(p, /!this\.isPlainWallet\(h\.payee\)/);
  assert.match(p, /hasAddress\(i\.tokens, h\.payee\)/);
  assert.match(p, /Protobuf\.encode\(c, sponsor\.claim_args\.encode\), call\.args/);
  assert.match(body('initialize'), /this\.isSealedContract\(t\)/);
  assert.match(p, /return this\.claimWillWork\(/);
  // Stress test findings: only the reader's next nonce (no queue of copies in the mempool), and no claim that
  // would overflow the token's supply.
  assert.match(p, /nonceValue\(h\.nonce\) != nonceValue\(System\.getAccountNonce\(h\.payee\)\) \+ 1/);
  assert.match(body('claimWillWork'), /> u64\.MAX_VALUE - d\.amount\) return false/);
  // Independent review: nothing padded (nonce, unknown fields) that the chain would charge to the sponsor.
  assert.match(p, /!canonicalNonce\(h\.nonce\)/);
  assert.match(p, /if \(!transactionIsExact\(tx\)\) return false;/);
  const a = body('authorize');
  assert.match(a, /transaction_application\) return new authority\.authorize_result\(this\.paysFor\(i\)\)/);
  assert.match(a, /Arrays\.equal\(args\.call!\.caller, this\.contractId\)/);
  assert.match(a, /\n    return new authority\.authorize_result\(false\);$/);
  // The rules can never change after set up: the only write after it is nothing (withdraw moves KOIN only).
  assert.equal([...src.matchAll(/this\.info\.put\(/g)].length, 1);
  assert.match(body('initialize'), /this\.info\.put\(n\)/);
  // Withdraw: the owner, from the owner's own wallet.
  const w = body('withdraw');
  assert.match(w, /caller\.length == 0 \|\| Arrays\.equal\(caller, i\.owner\)/);
  assert.match(w, /System\.requireAuthority\(authority\.authorization_type\.contract_call, i\.owner\)/);
  assert.match(w, /args\.value > 0/);
  // Sealed, clean start.
  assert.match(src, /meta!\.authorizes_call_contract && meta!\.authorizes_transaction_application && meta!\.authorizes_upload_contract/);
  assert.match(src, /n\.setup_transaction = System\.getTransactionField\("id"\)!\.bytes_value;/);
});

test('settings: in plain words', () => {
  const good = { koin: MAINNET_KOIN, owner: A, tokens: [B, C], min_rc: 7_000_000n, max_rc: '20000000' };
  const s = checkSettings(good, { sponsor: D });
  assert.equal(s.max_rc, 20_000_000n);
  assert.throws(() => checkSettings({ ...good, koin: 'x' }), /KOIN/);
  assert.throws(() => checkSettings({ ...good, owner: D }, { sponsor: D }), /your own wallet/);
  assert.throws(() => checkSettings({ ...good, tokens: [B, D] }, { sponsor: D }), /reward tokens only/);
  assert.throws(() => checkSettings({ ...good, tokens: Array(11).fill(B) }), /1 to 10/);
  assert.throws(() => checkSettings({ ...good, min_rc: 1.5 }), /whole number/);
  assert.throws(() => checkSettings({ ...good, min_rc: '-1' }), /whole number/);
  assert.throws(() => checkSettings({ ...good, min_rc: 0n }), /Mana limits/);
  assert.throws(() => checkSettings({ ...good, min_rc: 6_999_999n }), /at least 7000000/);
  assert.throws(() => checkSettings({ ...good, owner: MAINNET_KOIN }), /not the KOIN contract/);
  assert.throws(() => checkSettings({ ...good, tokens: [B, A] }), /reward tokens only/);
  assert.throws(() => checkSettings(), /KOIN/);
  const info = normalizeInfo({ template: TEMPLATE, koin: MAINNET_KOIN, owner: A, tokens: [B, C], min_rc: '7000000', max_rc: '20000000' });
  assert.equal(matchesSettings(info, s), true);
  assert.equal(matchesSettings({ ...info, tokens: [C, B] }, s), false);
  assert.equal(matchesSettings({ ...info, maxRc: 1n }, s), false);
  assert.equal(matchesSettings({ ...info, owner: B }, s), false);
});

test('mainnet sponsors must allow a real claim\'s Mana (about 1.6 KOIN, 2026-12-08); the book asks for the same', () => {
  const good = { koin: MAINNET_KOIN, owner: A, tokens: [B, C], min_rc: MAINNET_MIN_RC, max_rc: 400_000_000n };
  assert.equal(MAINNET_MIN_RC, 250_000_000n);
  assert.equal(BOOK_MAINNET.minRc, MAINNET_MIN_RC);
  assert.equal(checkSettings(good, { sponsor: D, network: 'mainnet' }).min_rc, MAINNET_MIN_RC);
  assert.throws(() => checkSettings({ ...good, min_rc: 100_000_000n }, { sponsor: D, network: 'mainnet' }), /2\.5 KOIN/);
  assert.doesNotThrow(() => checkSettings({ ...good, min_rc: 20_000_000n }, { sponsor: D, network: 'test' }), 'test chains keep their own prices');
});

test('taking KOIN out: exactly one withdraw on this sponsor, paid by the owner', async () => {
  const operations = JSON.parse(JSON.stringify([await buildWithdraw({ sponsor: D, to: A, value: 5n })]));
  const chainId = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
  const tx = { header: { payer: A, chain_id: chainId }, operations: JSON.parse(JSON.stringify(operations)) };
  const want = { owner: A, sponsor: D, operations };
  verifyWithdrawTransaction(tx, want, { chainId, network: 'mainnet' });
  const bad = (change, why) => {
    const t = JSON.parse(JSON.stringify(tx));
    change(t);
    assert.throws(() => verifyWithdrawTransaction(t, want, { chainId, network: 'mainnet' }), why);
  };
  bad((t) => { t.header.payer = B; }, /another account pays/);
  bad((t) => { t.operations.push(t.operations[0]); }, /exactly one/);
  bad((t) => { t.operations[0].call_contract.contract_id = B; }, /not a withdraw/);
  bad((t) => { t.operations[0].call_contract.args = 'AAAA'; }, /changed/);
  bad((t) => { t.header.payee = B; }, /payee/);
  for (const other of [await buildWithdraw({ sponsor: D, to: B, value: 5n }), await buildWithdraw({ sponsor: D, to: A, value: 6n })]) {
    bad((t) => { t.operations[0] = JSON.parse(JSON.stringify(other)); }, /changed/);
  }
  await assert.rejects(buildWithdraw({ sponsor: D, to: A, value: 0n }), /more than 0/);
});

test('a sponsored claim is checked before and after signing', async () => {
  const { Contract } = await import('koilib');
  const { operation } = await new Contract({ id: B, abi: (await import('../../book-rewards/src/abi.js')).REWARD_TOKEN_ABI }).functions.claim({ account: A, drop: 'welcome' }, { onlyOperation: true });
  const tx = { header: { payer: D, payee: A, rc_limit: '5000000' }, operations: [operation] };
  const want = { sponsor: D, token: B, account: A, drop: 'welcome', rcLimit: 5_000_000n };
  await verifySponsoredClaim(tx, want);
  await assert.rejects(verifySponsoredClaim({ ...tx, header: { ...tx.header, payer: A } }, want), /another account pays/);
  await assert.rejects(verifySponsoredClaim({ ...tx, header: { ...tx.header, payee: C } }, want), /another wallet/);
  await assert.rejects(verifySponsoredClaim({ ...tx, header: { ...tx.header, rc_limit: '6000000' } }, want), /Mana limit/);
  await assert.rejects(verifySponsoredClaim({ ...tx, operations: [] }, want), /exactly one claim/);
  await assert.rejects(verifySponsoredClaim({ ...tx, operations: [{ call_contract: { contract_id: B, entry_point: 1 } }] }, want), /not a claim/);
  await assert.rejects(verifySponsoredClaim(tx, { ...want, drop: 'holders' }), /claims something else/);
  await assert.rejects(verifySponsoredClaim(tx, { ...want, account: C }), /another wallet/);
  await assert.rejects(verifySponsoredClaim({ ...tx, signatures: ['a', 'b'] }, { ...want, signed: true }), /exactly one signature/);
});

test('AB-027: withdraw moves only the set-up KOIN, and the docs and set-up page say other tokens sent there are stuck', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const code = read('../contract/assembly/BookSponsor.ts');
  const w = code.slice(code.indexOf('  withdraw(args'), code.indexOf('\n  }\n', code.indexOf('  withdraw(args')));
  assert.match(w, /System\.call\(i\.koin, TRANSFER,/, 'withdraw calls only the set-up KOIN');
  assert.equal([...code.matchAll(/, TRANSFER,/g)].length, 1, 'no other token move anywhere');
  assert.match(read('../README.md'), /any other token sent to the\s+sponsor \(BUN, FLOUR, anything\) is stuck there forever/);
  assert.match(read('../../../site/book-setup/index.html'), /Send it only KOIN: any other token sent to the sponsor is stuck there forever\./);
});
