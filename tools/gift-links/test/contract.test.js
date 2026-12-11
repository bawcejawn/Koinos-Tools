// The gift contract's generated files, fingerprint and safety switches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { ENTRY, GIFTS_ABI } from '../src/abi.js';
import { DEPLOYMENTS, DOMAIN, MAX_RC, MIN_MANA_KOIN, MIN_RC, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256 } from '../src/gifts.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const src = read('assembly/Gifts.ts');
const body = (fn) => src.slice(src.indexOf(`  ${fn}(args:`), src.indexOf('\n  }\n', src.indexOf(`  ${fn}(args:`)));

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/gift-links/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
});

test('entry points are the first 4 bytes of sha256(method name); the token calls are KCS-4', () => {
  for (const [name, ep] of Object.entries(ENTRY)) {
    assert.equal(ep, Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16));
    assert.equal(GIFTS_ABI.methods[name].entry_point, ep);
  }
  assert.match(src, /const BALANCE_OF: u32 = 0x5c721497;/);
  assert.match(src, /const TRANSFER: u32 = 0x27f576ca;/);
});

test('the page offers exactly the build CI makes', () => {
  assert.equal(read('wasm.sha256').trim(), TEMPLATE_SHA256);
  assert.equal(TEMPLATE_CODE[TEMPLATE_SHA256], TEMPLATE);
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}";`));
  assert.match(src, new RegExp(`const DOMAIN = "${DOMAIN}";`), 'the page signs the same text the contract checks');
});

test('read-only methods are marked so wallets and explorers treat them as reads', () => {
  for (const m of ['get_info', 'get_gift', 'get_gift_by_key', 'get_gifts', 'get_account_gifts']) assert.equal(GIFTS_ABI.methods[m].read_only, true, m);
  for (const m of ['create', 'claim', 'take_back', 'initialize']) assert.equal(GIFTS_ABI.methods[m].read_only, false, m);
});

test('authorize lets only the contract itself act for its address, and never allows new code', () => {
  const auth = src.slice(src.indexOf('authorize(args: authority.authorize_arguments)'));
  assert.match(auth, /contract_call\) \{\s*const ok = args\.call != null && args\.call!\.caller\.length > 0 && Arrays\.equal\(args\.call!\.caller, this\.contractId\);/);
  assert.match(auth, /return new authority\.authorize_result\(false\);\s*\}\s*\}\s*$/);
  assert.doesNotMatch(src, /announce_upgrade|set_owner|pause\(|mint\(/);
});

test('every change takes the reentrancy lock before calling a token, and marks the gift closed first', () => {
  for (const fn of ['create', 'claim', 'take_back']) {
    const b = body(fn);
    const lock = b.indexOf('this._enter();');
    assert.ok(lock > 0, fn);
    for (const call of ['this._pull(', 'this._push(', 'this._send(']) {
      const at = b.indexOf(call);
      if (at >= 0) assert.ok(at > lock, `${fn}: ${call} before the lock`);
    }
    assert.ok(b.indexOf('this._exit();') > b.lastIndexOf('this._p'), `${fn}: unlock after the token calls`);
    if (fn !== 'create') assert.ok(b.indexOf('this.gifts.put(') < b.indexOf('this._push('), `${fn}: state saved before tokens move`);
  }
});

test('a claim needs the gift key\'s signature over the wallet, this chain and this contract; tokens go only to that wallet', () => {
  const claim = body('claim');
  assert.match(claim, /this\._signedBy\(args\.signature, this\._claimDigest\(g\.id, args\.to\), g\.claim_key\)/);
  assert.match(src, /_signedBy\(signature: Uint8Array, digest: Uint8Array, key: Uint8Array\): bool \{\s*if \(signature\.length != 65\) return false;\s*const pub = System\.recoverPublicKey\(signature, digest\);\s*return pub != null && Arrays\.equal\(Crypto\.addressFromPublicKey\(pub!\), key\);/);
  assert.match(claim, /this\._push\(g\.token, args\.to, g\.amount\)/);
  const digest = src.slice(src.indexOf('_claimDigest(id: u64'), src.indexOf('_createDigest('));
  for (const part of ['domain', 'chain', 'this.contractId', 'idKey(id)', 'to']) assert.match(digest, new RegExp(`msg\\.set\\(${part.replace(/[.()]/g, '\\$&')}, at\\)`), part);
  assert.match(digest, /System\.getChainId\(\)/);
  assert.match(body('take_back'), /this\._push\(g\.token, g\.giver, g\.amount\)/);
});

test('a gift key must sign the gift put on it, and opens one gift ever', () => {
  const create = body('create');
  assert.match(create, /this\.keys\.get\(args\.claim_key\)!\.value == 0, "this gift key was already used/);
  assert.match(create, /this\._signedBy\(args\.key_proof, this\._createDigest\(args\.giver, args\.token, args\.amount, args\.expires\), args\.claim_key\)/);
  assert.ok(create.indexOf('this._signedBy(') < create.indexOf('this._pull('));
  assert.match(create, /this\.keys\.put\(g\.claim_key, used\)/);
  assert.match(src, /const CREATE_DOMAIN = "koinos-tools-gift\/1 create";/);
});

test('actions for a person accept only a direct call or the person\'s own smart wallet, never another contract', () => {
  assert.match(src, /_requireAuthority\(account: Uint8Array, who: string\): void \{\s*const caller = System\.getCaller\(\)\.caller;\s*System\.require\(caller\.length == 0 \|\| Arrays\.equal\(caller, account\),/);
  assert.doesNotMatch(src.replace(/_requireAuthority\(account[\s\S]*?\n {2}\}\n/, ''), /System\.checkAuthority\(/, 'every authority check goes through _requireAuthority');
});

test('no mainnet gift contract is pinned until Carl sets one up', () => {
  assert.ok(DEPLOYMENTS.mainnet === null || /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(DEPLOYMENTS.mainnet));
});

test('authorize: before set up only the contract\'s own key; after, only its own code moves tokens, it pays only for _paysFor, never new code', () => {
  const auth = src.slice(src.indexOf('authorize(args: authority.authorize_arguments)'));
  assert.match(auth, /if \(this\.setup\.get\(\)!\.koin\.length == 0\) return new authority\.authorize_result\(isSignedBy\(this\.contractId\)\);/);
  assert.match(auth, /transaction_application\) return new authority\.authorize_result\(this\._paysFor\(\)\);/);
  const init = body('initialize');
  assert.match(init, /"this gift contract is already set up"/);
  assert.match(init, /System\.requireAuthority\(authority\.authorization_type\.contract_call, this\.contractId\)/);
  assert.match(init, /authorizes_call_contract && meta!\.authorizes_transaction_application && meta!\.authorizes_upload_contract/);
  // On mainnet only the real KOIN (AB-017).
  assert.match(init, /if \(Arrays\.equal\(System\.getChainId\(\), bytesOf\(MAINNET_CHAIN_ID\)\)\) \{\n\s+System\.require\(Arrays\.equal\(args\.koin, bytesOf\(MAINNET_KOIN\)\)/);
});

test('AB-017: the mainnet constants in the contract are mainnet\'s chain id and the real KOIN', async () => {
  const { utils } = await import('koilib');
  const bytes = (name) => src.match(new RegExp(`const ${name}: u8\\[\\] = \\[([0-9, ]+)\\];`))[1].split(',').map((x) => Number(x.trim()));
  assert.deepEqual(bytes('MAINNET_KOIN'), [...utils.decodeBase58('19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK')]);
  assert.deepEqual(bytes('MAINNET_CHAIN_ID'), [...Buffer.from('EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==', 'base64url')]);
});

test('AB-015: the page finds a link\'s gift with one get_gift_by_key read of the key\'s own record', async () => {
  const getter = body('get_gift_by_key');
  assert.match(getter, /const id = this\.keys\.get\(args\.key\)!\.value;/);
  const js = readFileSync(new URL('../src/gifts.js', import.meta.url), 'utf8');
  const find = js.slice(js.indexOf('export async function findGiftByKey'), js.indexOf('\n}\n', js.indexOf('export async function findGiftByKey')));
  assert.match(find, /get_gift_by_key\(\{ key: address \}\)/);
  assert.doesNotMatch(find, /listAccountGifts|get_account_gifts/);
});

test('the gift pays only for one good claim of itself, signed by its own key alone, with a Mana limit it can cover', () => {
  const pays = src.slice(src.indexOf('  _paysFor(): bool {'), src.indexOf('  // ---------- authority ----------'));
  for (const rule of [
    /if \(tid == null \|\| tid!\.bytes_value\.length == 0 \|\| Arrays\.equal\(this\.lock\.get\(\)!\.transaction, tid!\.bytes_value\)\) return false;/,
    /if \(!Arrays\.equal\(h\.payer, this\.contractId\)\) return false;/,
    /if \(tx\.operations\.length != 1\) return false;/,
    /op\.upload_contract != null \|\| op\.set_system_call != null \|\| op\.set_system_contract != null\) return false;/,
    /if \(call\.entry_point != CLAIM \|\| !Arrays\.equal\(call\.contract_id, this\.contractId\)\) return false;/,
    /if \(!Arrays\.equal\(Protobuf\.encode\(c, gifts\.claim_args\.encode\), call\.args\)\) return false;/,
    /g\.state != OPEN \|\| this\._now\(\) >= g\.expires \|\| g\.mana_koin == 0\) return false;/,
    /if \(!Arrays\.equal\(g\.claim_key, h\.payee\)\) return false;/,
    /const most = g\.mana_koin < MAX_RC \? g\.mana_koin : MAX_RC;\s*if \(h\.rc_limit < MIN_RC \|\| h\.rc_limit > most\) return false;/,
    /nonceValue\(h\.nonce\) != 1 \|\| nonceValue\(System\.getAccountNonce\(h\.payee\)\) != 0\) return false;/,
    /if \(tx\.signatures\.length != 1 \|\| !isSignedBy\(h\.payee\) \|\| !this\._isPlainWallet\(h\.payee\)\) return false;/,
    /if \(!transactionIsExact\(tx\)\) return false;/,
    /return this\._signedBy\(c\.signature, this\._claimDigest\(g\.id, c\.to\), g\.claim_key\);/,
  ]) assert.match(pays, rule);
  assert.match(src, /const CLAIM: u32 = 0xdd1b3c31;/);
  assert.equal(ENTRY.claim, 0xdd1b3c31);
  assert.match(pays, /if \(!isChecksumAddress\(c\.to\) \|\| Arrays\.equal\(c\.to, this\.contractId\)\) return false;/);
});

test('a claim refuses an address with a typo: the last 4 bytes must be its double-sha256 checksum', () => {
  assert.match(src, /function isChecksumAddress\(a: Uint8Array\): bool \{\s*if \(!isAddress\(a\)\) return false;\s*const h1 = System\.hash\(Crypto\.multicodec\.sha2_256, a\.slice\(0, 21\)\)!;\s*const h2 = System\.hash\(Crypto\.multicodec\.sha2_256, h1\.slice\(2\)\)!;\s*for \(let i = 0; i < 4; i\+\+\) if \(h2\[2 \+ i\] != a\[21 \+ i\]\) return false;/);
  assert.match(body('claim'), /System\.require\(isChecksumAddress\(args\.to\), "to must be a Koinos address \(check it for typos\)"\);/);
});

test('the KOIN a giver adds for Mana: at least 0.2 KOIN; kept as Mana once a paid claim used or tried it, otherwise back to the giver', () => {
  assert.match(src, new RegExp(`export const MIN_RC: u64 = ${MIN_RC.toLocaleString('en').replace(/,/g, '_')};`));
  assert.match(src, new RegExp(`export const MAX_RC: u64 = ${MAX_RC.toLocaleString('en').replace(/,/g, '_')};`));
  assert.match(src, new RegExp(`export const MIN_MANA_KOIN: u64 = ${MIN_MANA_KOIN.toLocaleString('en').replace(/,/g, '_')};`));
  assert.ok(MIN_MANA_KOIN >= MIN_RC && MIN_RC < MAX_RC);
  const create = body('create');
  assert.match(create, /args\.mana_koin == 0 \|\| \(args\.mana_koin >= MIN_MANA_KOIN && args\.mana_koin <= MAX_RC\)/);
  assert.match(create, /if \(g\.mana_koin > 0\) this\._pull\(koin, g\.giver, g\.mana_koin\);/);
  const claim = body('claim');
  assert.match(claim, /System\.getTransactionField\("header\.payer"\)/);
  assert.match(claim, /if \(g\.mana_koin > 0 && !paid\) this\._push\(this\._koin\(\), g\.giver, g\.mana_koin\);/);
  assert.match(body('take_back'), /if \(g\.mana_koin > 0 && !tried\) this\._push\(this\._koin\(\), g\.giver, g\.mana_koin\);/);
  assert.match(src, /_manaTried\(g: gifts\.gift\): bool \{\s*return g\.mana_koin > 0 && nonceValue\(System\.getAccountNonce\(g\.claim_key\)\) > 0;/);
});

test('AB-125: initialize refuses an address holding data from other code, and nothing runs before set up', () => {
  const init = body('initialize');
  assert.match(init, /this\.gifts\.getNext\(empty\) == null && this\.accounts\.getNext\(empty\) == null && this\.keys\.getNext\(empty\) == null &&\s*this\.lock\.get\(\)!\.transaction\.length == 0,\s*"this address already holds data from other code/);
  assert.match(init, /n\.setup_transaction = System\.getTransactionField\("id"\)!\.bytes_value;/);
  assert.match(src, /_enter\(\): void \{\s*\/\/[^\n]*\n\s*System\.require\(this\.setup\.get\(\)!\.setup_transaction\.length > 0, "this gift contract was never set up/);
  for (const name of ['create', 'claim', 'take_back']) assert.match(body(name), /\{\n\s*this\._enter\(\);/, name);
});

test('AB-017: on every network the KOIN contract must call itself KOIN (tKOIN on test chains) with 8 decimals', () => {
  const init = body('initialize');
  assert.match(src, /const SYMBOL: u32 = 0xb76a7ca1;/);
  assert.match(src, /const DECIMALS: u32 = 0xee80fd2f;/);
  assert.match(init, /System\.call\(args\.koin, SYMBOL, new Uint8Array\(0\)\)/);
  assert.match(init, /System\.require\(symbol == "KOIN" \|\| symbol == "tKOIN", "koin: that contract's symbol is not KOIN/);
  assert.match(init, /\.value == 8, "koin: that contract does not have 8 decimals"/);
  assert.ok(init.indexOf('System.call(args.koin, SYMBOL') > init.indexOf('MAINNET_CHAIN_ID'), 'checked after (and as well as) the mainnet rule');
});
