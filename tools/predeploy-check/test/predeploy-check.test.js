// Pre-deploy checklist: every rule, on small contracts written here and on this repo's own contracts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createReader } from '../../kit/src/chain-read.js';
import {
  checkSource, readWasm, uploadCost, readAccount, withoutComments, RULES, LEVELS, OLD_KOIN, LIVE_KOIN, REFERENCE_PRICES,
} from '../src/predeploy-check.js';

const root = new URL('../../../', import.meta.url);
const ids = (r) => r.findings.map((f) => f.id);
const find = (r, id) => r.findings.find((f) => f.id === id);

const HEAD = 'import { System, authority } from "@koinos/sdk-as";\n';

test('every rule has plain words, a known level, and a lesson file that exists in this repo', () => {
  for (const [id, r] of Object.entries(RULES)) {
    assert.ok(LEVELS.includes(r.level), id);
    for (const k of ['title', 'says', 'fix']) assert.ok(typeof r[k] === 'string' && r[k].length > 5, `${id}.${k}`);
    if (r.learned !== null) assert.ok(existsSync(new URL(r.learned, root)), `${id}: ${r.learned}`);
  }
});

test('comments are left out, strings and line numbers kept', () => {
  const text = 'a // System.log(x)\n/* System.call(\n */ b "//not a comment" \'x\'';
  const out = withoutComments(text);
  assert.equal(out.length, text.length);
  assert.equal(out.split('\n').length, text.split('\n').length);
  assert.doesNotMatch(out, /System/);
  assert.match(out, /"\/\/not a comment"/);
});

test('the old genesis KOIN is a red line, the live KOIN is named', () => {
  const r = checkSource(`${HEAD}const KOIN = "${OLD_KOIN}";\nconst K2 = "${LIVE_KOIN}";`);
  const f = find(r, 'old-koin');
  assert.equal(f.level, 'danger');
  assert.deepEqual(f.at, { file: 'contract.ts', line: 2 });
  assert.equal(r.findings[0].id, 'old-koin', 'red lines first');
  const list = find(r, 'addresses-in-code').list;
  assert.ok(list.some((x) => x.includes(LIVE_KOIN) && x.includes('live KOIN')));
  assert.ok(list.some((x) => x.includes('OLD')));
});

test('authorize(): open to anyone, guarded, sealed, missing', () => {
  const open = checkSource(`${HEAD}export class C {\n  authorize(args: authority.authorize_arguments): authority.authorize_result {\n    return new authority.authorize_result(true);\n  }\n}`);
  assert.equal(find(open, 'authorize-always-yes').level, 'danger');
  assert.equal(find(open, 'authorize-always-yes').at.line, 3);
  assert.ok(ids(open).includes('authorize-switches'));

  const guarded = checkSource(`${HEAD}export class C {\n  authorize(args: authority.authorize_arguments): authority.authorize_result {\n    return new authority.authorize_result(System.checkAuthority(authority.authorization_type.contract_call, this.owner));\n  }\n}`);
  assert.ok(!ids(guarded).includes('authorize-always-yes'));

  const sealedChecked = checkSource(`${HEAD}export class C {\n  initialize(): void { const m = System.getContractMetadata(this.id); System.require(m!.authorizes_call_contract && m!.authorizes_upload_contract); }\n  authorize(args: authority.authorize_arguments): authority.authorize_result { return new authority.authorize_result(false); }\n}`);
  assert.equal(find(sealedChecked, 'authorize-switches-checked').level, 'good');
  assert.ok(!ids(sealedChecked).includes('authorize-switches'));

  const none = checkSource(`${HEAD}export class C { hello(): void { System.log("hi"); } }`);
  assert.ok(ids(none).includes('no-authorize'));
  assert.ok(ids(none).includes('debug-log'));
});

test('a signature check with no caller check is flagged; with getCaller it is not', () => {
  const bad = checkSource(`${HEAD}export class C { set_owner(): void { System.requireAuthority(authority.authorization_type.contract_call, this.owner); } }`);
  assert.equal(find(bad, 'authority-without-caller').level, 'warn');
  const good = checkSource(`${HEAD}export class C { set_owner(): void { const c = System.getCaller().caller; System.requireAuthority(authority.authorization_type.contract_call, this.owner); } }`);
  assert.ok(!ids(good).includes('authority-without-caller'));
});

test('big answers need setSystemBufferSize; getTransaction and System.call get their notes', () => {
  const bad = checkSource(`${HEAD}export class C { pay(): void { const tx = System.getTransaction(); System.call(this.token, 1, new Uint8Array(0)); } }`);
  assert.ok(ids(bad).includes('sdk-buffer'));
  assert.ok(ids(bad).includes('get-transaction'));
  assert.ok(ids(bad).includes('nested-call'));
  const ok = checkSource([{ name: 'index.ts', text: `${HEAD}System.setSystemBufferSize(16384);` }, { name: 'C.ts', text: `${HEAD}export class C { pay(): void { System.call(this.token, 1, new Uint8Array(0)); } }` }]);
  assert.ok(!ids(ok).includes('sdk-buffer'));
  assert.equal(find(ok, 'nested-call').at.file, 'C.ts');
  // Only in a comment: not a finding.
  const commented = checkSource(`${HEAD}// System.getTransaction() is not used here\nexport class C { a(): void { System.require(true, "x"); } }`);
  assert.ok(!ids(commented).includes('get-transaction'));
});

test('token shape: missing KCS-4 functions and missing events', () => {
  const half = checkSource(`${HEAD}export class T {\n  balance_of(a: u64): u64 { return 0; }\n  transfer(a: u64): void { }\n  name(): string { return "T"; }\n}`);
  assert.deepEqual(find(half, 'token-missing').list, ['symbol', 'decimals', 'total_supply', 'allowance', 'approve']);
  assert.ok(ids(half).includes('token-no-events'));
  const whole = checkSource(`${HEAD}export class T {\n${['name', 'symbol', 'decimals', 'total_supply', 'balance_of', 'allowance', 'approve'].map((n) => `  ${n}(): void { }`).join('\n')}\n  transfer(): void { System.event("token.transfer_event", new Uint8Array(0), []); }\n}`);
  assert.ok(!ids(whole).includes('token-missing'));
  assert.ok(!ids(whole).includes('token-no-events'));
  const notToken = checkSource(`${HEAD}export class V { vote(): void { } }`);
  assert.ok(!ids(notToken).includes('token-missing'));
});

test('initialize, u64 sums without SafeMath, and the two account traps every time', () => {
  const r = checkSource(`${HEAD}export class C {\n  initialize(): void { }\n  add(a: u64, b: u64): u64 { return a + b; }\n}`);
  for (const id of ['clean-start', 'unchecked-math', 'allowances-survive-sealing', 'koin-stuck']) assert.ok(ids(r).includes(id), id);
  const safe = checkSource(`import { SafeMath } from "@koinos/sdk-as";\n${HEAD}export class C { add(a: u64, b: u64): u64 { return SafeMath.add(a, b); } }`);
  assert.ok(!ids(safe).includes('unchecked-math'));
  assert.deepEqual(Object.keys(r.counts), LEVELS);
});

test('refuses empty, huge and non-contract text in plain words', () => {
  assert.throws(() => checkSource(''), /Paste your contract/);
  assert.throws(() => checkSource([{ name: 'a.ts', text: '   ' }]), /Paste your contract/);
  assert.throws(() => checkSource('hello world, this is a shopping list'), /does not look like a Koinos/);
  assert.throws(() => checkSource(`${HEAD}${'x'.repeat(2_000_001)}`), /2 MB/);
});

test('this repo\'s own contracts: no red lines, and the expected notes', () => {
  const read = (tool) => {
    const dir = new URL(`tools/${tool}/contract/assembly/`, root);
    return readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'proto.ts').map((f) => ({ name: f, text: readFileSync(new URL(f, dir), 'utf8') }));
  };
  for (const tool of ['book-rewards', 'multisig', 'token-lock', 'book-sponsor', 'airdrop-claims', 'escrow']) {
    const r = checkSource(read(tool));
    assert.equal(r.counts.danger, 0, `${tool}: ${ids(r)}`);
  }
  const multisig = checkSource(read('multisig'));
  assert.ok(ids(multisig).includes('authorize-switches-checked'));
  assert.ok(!ids(multisig).includes('sdk-buffer'), 'multisig sets the buffer size');
  assert.ok(ids(checkSource(read('book-sponsor'))).includes('get-transaction'));
});

// --- .wasm --------------------------------------------------------------------------------------------

const enc = (s) => [s.length, ...new TextEncoder().encode(s)];
const section = (id, body) => [id, body.length, ...body];
function wasm({ imports = [['env', 'invoke_system_call']], exports = ['_start'], extra = [] } = {}) {
  const types = section(1, [1, 0x60, 0, 0]);
  const imp = section(2, [imports.length, ...imports.flatMap(([m, n]) => [...enc(m), ...enc(n), 0, 0])]);
  const funcs = section(3, [1, 0]);
  const exp = section(7, [exports.length, ...exports.flatMap((n, k) => [...enc(n), 0, imports.length + k])]);
  return Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...types, ...imp, ...funcs, ...exp, ...extra]);
}

test('readWasm: a good contract file', () => {
  const r = readWasm(wasm());
  assert.deepEqual(r.imports, [{ module: 'env', name: 'invoke_system_call', kind: 'function' }]);
  assert.deepEqual(r.exports, [{ name: '_start', kind: 'function' }]);
  assert.deepEqual(r.findings.map((f) => `${f.level}:${f.id}`), ['good:start', 'good:imports']);
  assert.equal(r.size, wasm().length);
});

test('readWasm: no _start, extra imports, env.abort', () => {
  assert.equal(readWasm(wasm({ exports: ['main'] })).findings[0].id, 'no-start');
  const odd = readWasm(wasm({ imports: [['env', 'invoke_system_call'], ['wasi', 'fd_write']] }));
  assert.ok(odd.findings.some((f) => f.id === 'odd-imports' && f.level === 'danger' && /wasi\.fd_write/.test(f.says)));
  const abort = readWasm(wasm({ imports: [['env', 'invoke_system_call'], ['env', 'abort']] }));
  assert.deepEqual(abort.findings.map((f) => f.id), ['start', 'abort']);
});

test('readWasm: a bulk memory build (section 12) is a danger, with the line that fixes it', () => {
  const bulk = readWasm(wasm({ extra: section(12, [1]) })).findings.find((f) => f.id === 'bulk-memory');
  assert.equal(bulk.level, 'danger');
  assert.match(bulk.says, /"disable": \["sign-extension", "bulk-memory"\]/);
  assert.match(readWasm(wasm({ exports: ['main'] })).findings[0].says, /"exportStart": "_start"/);
});

test('readWasm: refuses what is not a wasm file, and damaged files', () => {
  assert.throws(() => readWasm(new TextEncoder().encode('export class C {}')), /not a \.wasm file/);
  assert.throws(() => readWasm(new Uint8Array([0, 0x61, 0x73, 0x6d, 2, 0, 0, 0])), /unknown WebAssembly version/);
  const cut = wasm().slice(0, -3);
  assert.throws(() => readWasm(cut), /damaged/);
  assert.throws(() => readWasm(new Uint8Array(4 * 1024 * 1024 + 1)), /bigger than 4 MB/);
});

test('uploadCost: matches what BUN really used on mainnet', () => {
  // The 64,350-byte BUN token took 47.28 KOIN of Mana on 2026-12-07.
  const koin = Number(uploadCost(64350, REFERENCE_PRICES)) / 1e8;
  assert.ok(Math.abs(koin - 47.28) < 0.1, String(koin));
  assert.equal(uploadCost(0), 0n);
  assert.throws(() => uploadCost(-1), /whole number/);
  assert.equal(uploadCost(100, { disk: 10n, network: 0n }), 1040n);
});

// --- the uploading account (read only) --------------------------------------------------------------------

function fakeFetch(answers, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ url, method, params });
    const result = answers[method];
    if (result === undefined) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'unknown method' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}

test('readAccount: Mana and prices, read calls only', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch({
    'chain.get_account_rc': { rc: '5000000000' },
    'chain.get_resource_limits': { resource_limit_data: { disk_storage_cost: '61374', network_bandwidth_cost: '9287', compute_bandwidth_cost: '48' } },
  }, calls) });
  const out = await readAccount(reader, LIVE_KOIN);
  assert.deepEqual(out, { address: LIVE_KOIN, mana: 5000000000n, prices: { disk: 61374n, network: 9287n } });
  assert.deepEqual(calls.map((c) => c.method).sort(), ['chain.get_account_rc', 'chain.get_resource_limits']);
});

test('readAccount: a typo is caught before any request; odd prices are refused', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch({ 'chain.get_account_rc': { rc: '1' }, 'chain.get_resource_limits': { resource_limit_data: { disk_storage_cost: 'lots' } } }, calls) });
  await assert.rejects(readAccount(reader, `${LIVE_KOIN.slice(0, -1)}J`), /typo/);
  assert.equal(calls.length, 0);
  await assert.rejects(readAccount(reader, LIVE_KOIN), /prices this page does not understand/);
});
