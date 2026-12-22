// The launch token's contract files: generated from one source, entry points right, build pinned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FILES, entryPoint } from '../contract/generate.js';
import { METHODS } from '../contract/messages.js';
import { ENTRY, LAUNCH_TOKEN_ABI } from '../src/abi.js';
import { TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256, MAX_TAX_BPS } from '../src/settings.js';

const here = new URL('../contract/', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');

test('generated files are up to date (run: node tools/token-launch/contract/generate.js)', () => {
  for (const [file, make] of Object.entries(FILES)) assert.equal(read(file), make(), file);
});

test('KCS-4 entry points are the standard ones', () => {
  const kcs4 = { name: 0x82a3537f, symbol: 0xb76a7ca1, decimals: 0xee80fd2f, get_info: 0xbd7f6850, total_supply: 0xb0da3934, balance_of: 0x5c721497, transfer: 0x27f576ca, mint: 0xdc6f17bb, burn: 0x859facc5, approve: 0x74e21680, allowance: 0x32f09fa1, get_allowances: 0x8fa16456 };
  for (const [name, id] of Object.entries(kcs4)) {
    assert.equal(ENTRY[name], id, name);
    assert.equal(LAUNCH_TOKEN_ABI.methods[name].entry_point, id, name);
  }
  assert.equal(entryPoint('authorize'), 0x4a2dbd90, 'the chain calls authorize at this id');
  assert.match(read('assembly/index.ts'), /case 0x4a2dbd90: \{ \/\/ authorize/);
  assert.equal(Object.keys(ENTRY).length, METHODS.length);
});

test('the ABI marks reads read-only and uses only types it defines', () => {
  const types = LAUNCH_TOKEN_ABI.koilib_types.nested.token.nested;
  for (const [name, m] of Object.entries(LAUNCH_TOKEN_ABI.methods)) {
    assert.ok(types[m.argument.split('.')[1]], `${name} argument`);
    assert.ok(types[m.return.split('.')[1]], `${name} return`);
    assert.equal(m.read_only, ['name', 'symbol', 'decimals', 'get_info', 'total_supply', 'balance_of', 'allowance', 'get_allowances', 'get_token_settings', 'get_pools', 'get_tax_exempt'].includes(name), name);
  }
  // Every address field is shown as an address; every uint64 as text (exact).
  assert.deepEqual(types.transfer_args.fields.from.options, { '(btype)': 'ADDRESS' });
  assert.deepEqual(types.transfer_args.fields.value.options, { jstype: 'JS_STRING' });
});

test('the build is pinned: wasm.sha256 is the newest published template, and the contract says the same rules', () => {
  const sha = read('wasm.sha256').trim();
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(TEMPLATE_SHA256, sha);
  assert.equal(TEMPLATE_CODE[sha], TEMPLATE);
  const src = read('assembly/LaunchToken.ts');
  assert.match(src, new RegExp(`export const TEMPLATE = "${TEMPLATE}"`));
  assert.match(src, new RegExp(`export const MAX_TAX_BPS: u32 = ${MAX_TAX_BPS};`));
  assert.match(src, /taxes can only go down, never up/);
  // A fixed-supply token (mint_cap 0) refuses mint before anything else; a mintable one needs the owner,
  // the end date and the cap.
  assert.match(src, /mint\(args: token\.mint_args\): token\.empty_object \{\n\s+const r = this\.ready\(\);\n\s+System\.require\(r\.mint_cap > 0, "this token has a fixed supply/);
  assert.match(src, /System\.require\(now\(\) < s\.mint_end_ms, "minting has ended for good/);
  assert.match(src, /args\.value <= s\.mint_cap - s\.minted/);
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(pkg.devDependencies, { '@koinos/sdk-as': '1.5.1', assemblyscript: '0.27.29' });
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.packages[''].name, pkg.name);
  assert.equal(read('.npmrc').trim(), 'ignore-scripts=true');
});

test('the token list knows the template code, so the airdrop audit and token checks accept it', () => {
  const list = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
  const entry = list.codeTemplates.find((c) => c.codeSha256 === TEMPLATE_SHA256);
  assert.ok(entry, 'add the new build to codeTemplates in site/token-list/mainnet.json');
  assert.match(entry.note, /at most 10%/);
});

test('the contract source has no hidden powers', () => {
  const src = read('assembly/LaunchToken.ts');
  for (const word of ['pause', 'blacklist', 'blocklist', 'freeze']) assert.doesNotMatch(src.toLowerCase().replace(/\/\/.*$/gm, ''), new RegExp(word), word);
  // Owner checks go through requireOwner, which needs the owner's authority AND a direct call (no other
  // contract inside a transaction the owner signed).
  assert.match(src, /System\.require\(caller\.length == 0 \|\| Arrays\.equal\(caller, owner\), "the owner must call the token directly/);
  for (const m of ['set_taxes', 'set_tax_to', 'lock_code', 'transfer_ownership', 'limit_minting', 'set_tax_burn', 'loosen_limits', 'set_trading_start', 'set_metadata']) {
    assert.match(src, new RegExp(`${m}\\([^)]*\\): token\\.empty_object \\{\\n\\s+const s = this\\.requireOwner\\(\\);`), m);
  }
  assert.match(src, /setFlag\([^)]*\): token\.empty_object \{\n\s+const s = this\.requireOwner\(\);/);
});

test('template /2 options can only move in holders\' favour, and launch rules end within 30 days', () => {
  const src = read('assembly/LaunchToken.ts');
  assert.match(src, /export const MAX_LAUNCH_RULE_MS: u64 = 30 \* DAY_MS;/);
  assert.match(src, /export const MIN_TEAM_VEST_MS: u64 = 30 \* DAY_MS;/);
  assert.match(src, /args\.limits_end_ms - t <= MAX_LAUNCH_RULE_MS, "the limits must end within 30 days of launch"/);
  assert.match(src, /args\.trading_start_ms <= t \+ MAX_LAUNCH_RULE_MS/);
  // Before trading opens the owner can only send INTO a pool (no buying their own launch early).
  assert.match(src, /Arrays\.equal\(args\.from, s\.owner\) && toPool && !fromPool/);
  assert.match(src, /args\.mint_cap <= s\.mint_cap && args\.mint_cap >= s\.minted, "the mint cap can only go down/);
  assert.match(src, /args\.mint_end_ms <= s\.mint_end_ms, "minting can only end sooner/);
  assert.match(src, /args\.tax_burn_bps >= s\.tax_burn_bps, "the burned share of the tax can only go up/);
  assert.match(src, /"the wallet limit can only go up or be removed"/);
  assert.match(src, /args\.limits_end_ms <= s\.limits_end_ms, "the limits can only end sooner/);
  assert.match(src, /args\.time_ms <= s\.trading_start_ms, "trading can only open sooner/);
  // The team share held by the token can only leave through claim_team, to the team wallet.
  assert.match(src, /!Arrays\.equal\(args\.from, this\.contractId\), "the team share held by the token leaves only through claim_team"/);
  assert.match(src, /!Arrays\.equal\(args\.owner, this\.contractId\), "the token's own address can't approve/);
  assert.match(src, /this\.credit\(s\.team_wallet, amount\);/);
  // A limit is never below 0.1% of the supply (no trap where nobody can buy).
  assert.match(src, /export const MIN_LIMIT_DIVISOR: u64 = 1000;/);
});

test('AB-031: on mainnet set_pool takes only the A Few Pools pool contract; AB-033: balance before allowance, revert never fail', async () => {
  const { utils } = await import('koilib');
  const src = read('assembly/LaunchToken.ts');
  const bytes = (name) => src.match(new RegExp(`const ${name}: u8\\[\\] = \\[([0-9, ]+)\\];`))[1].split(',').map((x) => Number(x.trim()));
  assert.deepEqual(bytes('MAINNET_AFP_POOL'), [...utils.decodeBase58('17JXKTCKbhAemkUnU7414frEXBj2X6DebR')]);
  assert.deepEqual(bytes('MAINNET_CHAIN_ID'), [...Buffer.from('EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==', 'base64url')]);
  const { KOINDX_PAIR_CODES } = await import('../../contract-audit/src/audit.js');
  assert.deepEqual([bytes('KOINDX_PAIR_CODE_1'), bytes('KOINDX_PAIR_CODE_2')], KOINDX_PAIR_CODES.map((h) => [...Buffer.from(h, 'hex')]));
  assert.match(src, /if \(Arrays\.equal\(System\.getChainId\(\), bytesOf\(MAINNET_CHAIN_ID\)\)\) \{\n\s+const code = sha256Of\(meta!\.hash\);\n\s+System\.require\(\n\s+Arrays\.equal\(args\.address, bytesOf\(MAINNET_AFP_POOL\)\) \|\| Arrays\.equal\(code, bytesOf\(KOINDX_PAIR_CODE_1\)\) \|\| Arrays\.equal\(code, bytesOf\(KOINDX_PAIR_CODE_2\)\)/);
  const transfer = src.slice(src.indexOf('  transfer(args'), src.indexOf('\n  }\n', src.indexOf('  transfer(args')));
  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /System\.fail\(/, 'no System.fail anywhere');
  assert.ok(transfer.indexOf('if (before < debit)') < transfer.indexOf('this.checkAuthority(args.from'), 'balance checked before the allowance is spent');
  assert.ok(transfer.indexOf('this.checkAuthority(args.from') < transfer.indexOf('fromBalance.value >= debit'), 'and checked again after');
});

test('AB-135: the wallet limit counts plain wallets only, so a shared contract can always take deposits', () => {
  const src = read('assembly/LaunchToken.ts');
  assert.match(src, /function isPlainWallet\(a: Uint8Array\): bool \{\s*const meta = System\.getContractMetadata\(a\);\s*return meta == null \|\| meta!\.hash\.length == 0;\s*\}/);
  assert.match(src, /if \(limited && s\.max_wallet > 0 && !toPool && isPlainWallet\(args\.to\)\) \{/);
  // the trade limit still applies to every buy and sell
  assert.match(src, /if \(limited && s\.max_tx > 0 && \(fromPool \|\| toPool\) && !\(fromPool && toPool\)\) \{/);
});

test('template /3: a launch only on an empty address, its set-up saved, and owner actions on fresh settings', () => {
  const src = read('assembly/LaunchToken.ts');
  const init = src.slice(src.indexOf('  initialize(args'), src.indexOf('\n  }\n', src.indexOf('  initialize(args')));
  // every list the token uses is checked before anything is written
  for (const map of ['balances', 'allowances', 'pools', 'exempt']) {
    assert.match(init, new RegExp(`this\\.${map}\\.getNext\\(empty\\) == null`), map);
    assert.match(src, new RegExp(`  ${map}: Storage\\.Map<`));
  }
  assert.equal((src.match(/^  \w+: Storage\.(Map|Obj)</gm) ?? []).length, 6, 'a new storage space needs its own check in initialize');
  assert.match(init, /this\.supply\.get\(\)!\.value == 0/);
  assert.ok(init.indexOf('getNext(empty)') < init.search(/\.put\(/), 'checked before the first write');
  assert.match(init, /const s = new token\.token_settings\(\);/);
  assert.match(init, /s\.setup_transaction = System\.getTransactionField\("id"\)!\.bytes_value;/);
  assert.match(init, /s\.setup_height = System\.getHeadInfo\(\)\.head_topology!\.height;/);
  // requireOwner hands out settings read after the authority check
  const owner = src.slice(src.indexOf('  requireOwner()'), src.indexOf('\n  }\n', src.indexOf('  requireOwner()')));
  assert.ok(owner.indexOf('requireAuthority(') < owner.indexOf('const s = this.ready()'));
  assert.match(owner, /Arrays\.equal\(s\.owner, owner\)/);
});
