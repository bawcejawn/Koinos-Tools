// Fast tests for the transaction explainer: real koilib-encoded calls, the site's real lists and
// ABIs, and a pretend node. Nothing is signed or sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS, UNLIMITED, decodeNonce, explainTransaction, fetchTransaction, formatMana, makeContext, parseInput, showValue, verdictOf,
} from '../src/explain.js';
import { READ_METHODS as SCANNER_READS } from '../../wallet-scanner/src/scanner.js';
import { READ_METHODS as ABI_READS } from '../../abi-registry/src/chain.js';
import { READ_METHODS as UPGRADE_READS } from '../../upgrade-transparency/src/upgrades.js';
import { KOIN, MAINNET_CHAIN_ID, abis, addr, call, files, hex, node, registry, tx } from './helpers.js';

const A = addr('alice');
const B = addr('bob');
const KOINDX = '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s';
const ETH_COPY = files.tokenList.lookalikes.find((l) => l.chain === 'koinos').address;
const offline = () => makeContext({ files, registry, abis });
const online = (chain) => makeContext({ files, registry, abis, chain: { url: 'https://n.example', fetchFn: node(chain) } });
const kinds = (r) => r.findings.map((f) => f.level);

test('a KOIN transfer reads as one plain sentence, with Mana and nonce', async () => {
  const t = tx(A, [await call('koin', KOIN, 'transfer', { from: A, to: B, value: '150000000' })]);
  const r = await explainTransaction({ transaction: t }, offline());
  assert.equal(r.operations[0].text, `Send 1.5 KOIN from ${A} to ${B}.`);
  assert.equal(r.operations[0].method, 'transfer');
  assert.equal(r.verdict.level, 'ok');
  const rows = Object.fromEntries(r.header.map((h) => [h.label, h.value]));
  assert.equal(rows.Network, 'Koinos mainnet');
  assert.equal(rows['Mana limit'], 'up to 0.5 Mana');
  assert.equal(rows['Number (nonce)'], '3');
  assert.equal(rows.Signatures, 'none yet');
});

test('an unlimited approve to an unknown address is a danger, and says why', async () => {
  const t = tx(A, [await call('koin', KOIN, 'approve', { owner: A, spender: B, value: UNLIMITED.toString() })]);
  const r = await explainTransaction({ transaction: t }, offline());
  assert.match(r.operations[0].text, new RegExp(`^Allow ${B} to spend an unlimited amount of KOIN from ${A}`));
  assert.equal(r.verdict.level, 'danger');
  assert.match(r.verdict.text, /Do not sign this until you understand it/);
  assert.ok(r.findings.some((f) => /Unlimited: the spender may take all of it/.test(f.text)));
});

test('with the chain: a plain wallet as spender is called out; a known app with a set amount is calm', async () => {
  const koinNow = files.watchlist.contracts.find((c) => c.address === KOIN).known;
  const chain = { contracts: { [KOIN]: koinNow, [KOINDX]: { codeSha256: hex('dx'), flags: {} } }, tokens: {} };
  const bad = tx(A, [await call('koin', KOIN, 'approve', { owner: A, spender: B, value: '100000000' })]);
  const r = await explainTransaction({ transaction: bad }, online(chain));
  assert.ok(r.findings.some((f) => f.level === 'warning' && /is a plain wallet, not an app/.test(f.text)));
  const good = tx(A, [await call('koin', KOIN, 'approve', { owner: A, spender: KOINDX, value: '100000000' })]);
  const r2 = await explainTransaction({ transaction: good }, online(chain));
  assert.match(r2.operations[0].text, /^Allow KoinDX swap \(periphery\)/);
  assert.equal(r2.verdict.level, 'ok');
});

test('cancelling an allowance (approve 0) is described as a cancel', async () => {
  const t = tx(A, [await call('koin', KOIN, 'approve', { owner: A, spender: B, value: '0' })]);
  const r = await explainTransaction({ transaction: t }, offline());
  assert.match(r.operations[0].text, /^Cancel the allowance/);
  assert.equal(r.verdict.level, 'ok');
});

test('a transfer of a known copy token is a danger, even with no ABI for it', async () => {
  const t = tx(A, [await call('kcs4', ETH_COPY, 'transfer', { from: A, to: B, value: '100000000' })]);
  const r = await explainTransaction({ transaction: t }, offline());
  assert.equal(r.verdict.level, 'danger');
  assert.ok(r.findings.some((f) => /known copy of vETH/.test(f.text)));
  assert.match(r.operations[0].text, /^Send/);
});

test('with the chain: an unlisted token is read with the standard token ABI', async () => {
  const T = addr('new-token');
  const chain = { contracts: { [T]: { codeSha256: hex('t'), flags: {} } }, tokens: { [T]: { symbol: 'NEW', decimals: 2 } } };
  const t = tx(A, [await call('kcs4', T, 'transfer', { from: A, to: B, value: '250' })]);
  const r = await explainTransaction({ transaction: t }, online(chain));
  assert.equal(r.operations[0].text, `Send 2.5 NEW from ${A} to ${B}.`);
  assert.ok(r.findings.some((f) => /standard token description/.test(f.text)));
});

test('a call to a contract with no ABI is a warning, never "fine"', async () => {
  const C = addr('mystery');
  const t = tx(A, [{ call_contract: { contract_id: C, entry_point: 0x12345678, args: 'AAE=' } }]);
  const r = await explainTransaction({ transaction: t }, offline());
  assert.equal(r.verdict.level, 'warning');
  assert.match(r.operations[0].text, /function 0x12345678/);
  assert.match(r.operations[0].text, /cannot say what it does/);
});

test('with the chain: an ABI published on chain is used, and marked as unchecked', async () => {
  const C = addr('game');
  const abi = JSON.stringify({ methods: { play: { argument: 'x.y', return: '', entry_point: 0x11, read_only: false } }, koilib_types: { nested: { x: { nested: { 'y': { fields: { a: { type: 'string', id: 1 } } } } } } } });
  const chain = { contracts: { [C]: { codeSha256: hex('g'), flags: {} } }, tokens: {}, meta: { [C]: abi } };
  const t = tx(A, [{ call_contract: { contract_id: C, entry_point: 0x11, args: 'CgFh' } }]);
  const r = await explainTransaction({ transaction: t }, online(chain));
  assert.equal(r.operations[0].method, 'play');
  assert.match(r.operations[0].text, /^Calls play on/);
  assert.ok(r.findings.some((f) => /Nobody checked that it matches the code, so its inputs are not shown/.test(f.text)));
  assert.equal(r.operations[0].args, undefined);
  assert.equal(globalThis.pwned, undefined);
  for (const c of chain.calls) assert.ok([...SCANNER_READS, ...ABI_READS, ...UPGRADE_READS].includes(c.method), c.method);
});

test('with the chain: an ABI with a crafted type name is refused whole (AB-043)', async () => {
  const C = addr('game');
  // A crafted type name, like the ones CVE-2026-41242 (protobufjs codegen) uses: it must never reach the decoder.
  const abi = JSON.stringify({ methods: { play: { argument: 'x.y', return: '', entry_point: 0x11, read_only: false } }, koilib_types: { nested: { x: { nested: { 'y': { fields: { 'a;globalThis.pwned=1;//': { type: 'string', id: 1 } } } } } } } });
  const chain = { contracts: { [C]: { codeSha256: hex('g'), flags: {} } }, tokens: {}, meta: { [C]: abi } };
  const t = tx(A, [{ call_contract: { contract_id: C, entry_point: 0x11, args: 'CgFh' } }]);
  const r = await explainTransaction({ transaction: t }, online(chain));
  assert.equal(r.operations[0].method, undefined);
  assert.equal(r.operations[0].args, undefined);
  assert.equal(globalThis.pwned, undefined);
});

test('arguments that do not fit the ABI are a warning', async () => {
  const t = tx(A, [{ call_contract: { contract_id: KOIN, entry_point: 0x27f576ca, args: '_____w' } }]);
  const r = await explainTransaction({ transaction: t }, offline());
  assert.equal(r.verdict.level, 'warning');
});

test('upload_contract and system changes are dangers', async () => {
  const up = tx(A, [{ upload_contract: { contract_id: A, bytecode: 'AGFzbQEAAAA=', authorizes_call_contract: true } }]);
  const r = await explainTransaction({ transaction: up }, offline());
  assert.equal(r.verdict.level, 'danger');
  assert.match(r.operations[0].text, /on your own account/);
  assert.ok(r.findings.some((f) => /Its own code decides what other contracts may do/.test(f.text)));
  const sys = tx(A, [{ set_system_call: { call_id: 1, target: {} } }]);
  const r2 = await explainTransaction({ transaction: sys }, offline());
  assert.equal(r2.verdict.level, 'danger');
  assert.match(r2.findings[0].text, /governance vote/);
});

test('a transaction for another chain says so', async () => {
  const t = tx(A, [await call('koin', KOIN, 'transfer', { from: A, to: B, value: '1' })], { chainId: 'some-test-chain' });
  const r = await explainTransaction({ transaction: t }, offline());
  assert.equal(r.verdict.level, 'warning');
  assert.match(r.header[0].value, /Not Koinos mainnet/);
});

test('a sent transaction: the receipt\'s result and token events are explained', async () => {
  const { Transaction } = await import('koilib');
  const t = await Transaction.prepareTransaction(tx(A, [await call('koin', KOIN, 'transfer', { from: A, to: B, value: '100000000' })]));
  t.signatures = ['x'];
  const { encodeMessage } = await import('../../wallet-scanner/src/scanner.js');
  const { base58Decode, bytesToBase64url } = await import('../../upgrade-transparency/src/upgrades.js');
  const data = bytesToBase64url(encodeMessage([[1, base58Decode(A)], [2, base58Decode(B)], [3, 100000000n]]));
  const receipt = { id: t.id, rc_used: '2500000', reverted: false, events: [{ source: KOIN, name: 'koinos.contracts.token.transfer_event', data, impacted: [B, A] }] };
  const r = await explainTransaction({ transaction: t, receipt }, offline());
  assert.match(r.receiptText, /went through and used 0.025 Mana/);
  assert.deepEqual(r.events.map((e) => e.text), [`1 KOIN moved from ${A} to ${B}.`]);
  const failed = await explainTransaction({ transaction: t, receipt: { ...receipt, reverted: true, events: [] } }, offline());
  assert.match(failed.receiptText, /FAILED/);
  assert.equal(failed.verdict.level, 'warning');
});

test('parseInput: ids, the usual JSON shapes, and junk', () => {
  const id = `0x1220${'b'.repeat(64)}`;
  assert.deepEqual(parseInput(`  ${id} `), { id });
  const t = { header: {}, operations: [{ call_contract: {} }] };
  assert.deepEqual(parseInput(JSON.stringify(t)), { transaction: t, receipt: null });
  assert.deepEqual(parseInput(JSON.stringify({ transaction: t, receipt: { id } })), { transaction: t, receipt: { id } });
  assert.deepEqual(parseInput(JSON.stringify({ transactions: [{ transaction: t }] })).transaction, t);
  assert.throws(() => parseInput(''), /Paste a transaction/);
  assert.throws(() => parseInput('hello'), /not a transaction id/);
  assert.throws(() => parseInput('{"operations":[]}'), /no operations/);
  assert.throws(() => parseInput(JSON.stringify({ operations: Array(LIMITS.operations + 1).fill({}) })), /too many/);
  assert.throws(() => parseInput('x'.repeat(LIMITS.inputBytes + 1)), /too long/);
  assert.throws(() => parseInput('[1]'), /must be a JSON object/);
});

test('fetchTransaction gets the transaction and its receipt, read only', async () => {
  const id = `0x1220${'c'.repeat(64)}`;
  const t = tx(A, [await call('koin', KOIN, 'transfer', { from: A, to: B, value: '1' })], { id });
  const chain = { txs: { [id]: { transaction: t, block: '0xblock', receipt: { id, rc_used: '1', events: [] } } } };
  const got = await fetchTransaction('https://n.example', id, { fetchFn: node(chain) });
  assert.deepEqual(got.transaction, t);
  assert.equal(got.receipt.id, id);
  await assert.rejects(fetchTransaction('https://n.example', `0x1220${'d'.repeat(64)}`, { fetchFn: node(chain) }), /does not know this transaction/);
  const down = async () => ({ ok: false, status: 500, json: async () => ({}) });
  await assert.rejects(fetchTransaction('https://n.example', id, { fetchFn: down }), /could not look up transactions by id/);
  await assert.rejects(fetchTransaction('https://n.example', '0x12', { fetchFn: node(chain) }), /looks like 0x1220/);
});

test('small helpers', () => {
  assert.equal(decodeNonce('CAM'), 3n);
  assert.equal(decodeNonce('$$'), null);
  assert.equal(formatMana('123456789'), '1.23456789');
  assert.equal(formatMana('nope'), null);
  assert.equal(showValue('x'.repeat(500)).length, LIMITS.argChars + 1);
  assert.equal(verdictOf([], 2, false).level, 'ok');
  assert.equal(MAINNET_CHAIN_ID, registry.chainId);
});

test('damaged ABIs are left out and named', () => {
  const ctx = makeContext({ files, registry, abis: { ...abis, broken: { methods: 5 } } });
  assert.ok(!ctx.abis.broken);
  assert.ok(ctx.knowledge.notes.some((n) => /"broken" could not be used/.test(n)));
});

test('a watched contract whose code changed is flagged in the explanation', async () => {
  const chain = { contracts: { [KOIN]: { codeSha256: hex('changed'), system: true, flags: {} } }, tokens: {} };
  const t = tx(A, [await call('koin', KOIN, 'transfer', { from: A, to: B, value: '1' })]);
  const r = await explainTransaction({ transaction: t }, online(chain));
  // KOIN is a system contract: only a vote can give it new code. Said, but not as "changed with no notice".
  assert.ok(r.findings.some((f) => f.level === 'info' && /Block producers voted in new code/.test(f.text)));
  assert.ok(!r.findings.some((f) => /with no notice/.test(f.text)));
  assert.match(r.verdict.text, /but it runs new Koinos code we have not read yet/);
  chain.contracts[KOIN].system = false;
  const other = await explainTransaction({ transaction: t }, online(chain));
  assert.ok(other.findings.some((f) => f.level === 'warning' && /changed its code since it was last checked/.test(f.text)));
});

test('loadAbiRegistry reads the registry and its files, and refuses a damaged one', async () => {
  const { loadAbiRegistry } = await import('../src/explain.js');
  const serve = (map) => async (href) => {
    const path = new URL(href).pathname.replace('/site/', '');
    return path in map ? { ok: true, json: async () => map[path] } : { ok: false, status: 404 };
  };
  const map = { 'abi-registry/registry.json': registry, ...Object.fromEntries(registry.abis.map((a) => [`abi-registry/${a.file}`, abis[a.id]])) };
  delete map['abi-registry/abis/pob.json'];
  const got = await loadAbiRegistry('https://x.example/site/', { fetchFn: serve(map) });
  assert.equal(got.registry, registry);
  assert.ok(got.abis.koin && !got.abis.pob);
  assert.match(got.notes.join(), /Could not read the ABI pob/);
  const bad = await loadAbiRegistry('https://x.example/site/', { fetchFn: serve({ 'abi-registry/registry.json': { ...registry, chainId: 'x' } }) });
  assert.equal(bad.registry, null);
  const none = await loadAbiRegistry('https://x.example/site/', { fetchFn: serve({}) });
  assert.match(none.notes[0], /Could not read the ABI registry/);
});

test('every example on the page explains as it says', async () => {
  const { read } = await import('./helpers.js');
  const { examples } = read('site/tx-explainer/examples.json');
  const want = { send: ['ok', /^Send 10 KOIN from/], 'approve-app': ['ok', /^Allow KoinDX swap \(periphery\)/], 'approve-unlimited': ['danger', /unlimited amount of KOIN/], upload: ['danger', /own account/] };
  assert.deepEqual(examples.map((e) => e.id), Object.keys(want));
  for (const e of examples) {
    const r = await explainTransaction(parseInput(JSON.stringify(e.transaction)), offline());
    assert.equal(r.verdict.level, want[e.id][0], e.id);
    assert.match(r.operations[0].text, want[e.id][1], e.id);
  }
});

test('what is shown is what gets signed: the id and the operations fingerprint must match', async () => {
  const { Transaction } = await import('koilib');
  const { checkIntegrity } = await import('../src/explain.js');
  const base = tx(A, [await call('koin', KOIN, 'transfer', { from: A, to: B, value: '100000000' })]);
  const good = await Transaction.prepareTransaction(structuredClone(base));
  assert.ok(good.id && good.header.operation_merkle_root);
  assert.deepEqual(await checkIntegrity(good), []);
  assert.equal((await explainTransaction({ transaction: good }, offline())).verdict.level, 'ok');

  // Operations swapped after the header was made: the box would show one thing, the wallet sign another.
  const swapped = structuredClone(good);
  swapped.operations = [await call('koin', KOIN, 'transfer', { from: A, to: B, value: '1' })];
  const r1 = await explainTransaction({ transaction: swapped }, offline());
  assert.equal(r1.verdict.level, 'danger');
  assert.ok(r1.findings.some((f) => /fingerprint does not match/.test(f.text)));

  // A header changed (a new nonce) but the old id kept: the id no longer matches.
  const reId = structuredClone(good);
  reId.header.rc_limit = '1';
  assert.match((await checkIntegrity(reId)).map((w) => w.text).join(), /id does not match/);

  // An id with no fingerprint ties nothing to the operations.
  const noRoot = structuredClone(base);
  noRoot.id = Transaction.computeTransactionId(noRoot.header);
  assert.match((await checkIntegrity(noRoot)).map((w) => `${w.level}:${w.text}`).join(), /^danger:.*no fingerprint/);

  // Junk is a warning, never silently fine.
  const junkHeader = await checkIntegrity({ ...good, id: 'x', header: { ...good.header, payer: 'nope' } });
  assert.ok(junkHeader.length && junkHeader.every((w) => ['danger', 'warning'].includes(w.level)));
  const partial = { header: { operation_merkle_root: 'EiA' }, operations: good.operations };
  assert.match((await checkIntegrity(partial))[0].text, /could not check/);
  assert.equal((await checkIntegrity(partial))[0].level, 'warning', 'no id yet: a warning');
  assert.equal((await checkIntegrity({ ...partial, id: good.id }))[0].level, 'danger', 'with an id: anything unchecked blocks');

  // rc_limit written as a number: a real transaction still passes, a swapped one is still caught.
  const numeric = await Transaction.prepareTransaction({ ...structuredClone(base), header: { ...base.header, rc_limit: 50000000 } });
  assert.deepEqual(await checkIntegrity(numeric), []);
  const numericSwapped = { ...structuredClone(numeric), operations: swapped.operations };
  assert.ok((await checkIntegrity(numericSwapped)).some((w) => w.level === 'danger'));

  // An operation koilib cannot encode, next to a valid id: blocked.
  const odd = { ...structuredClone(good), operations: [{ call_contract: { contract_id: 'not base58 !!', entry_point: 1, args: '' } }] };
  assert.ok((await checkIntegrity(odd)).some((w) => w.level === 'danger'));

  // Getters cannot answer one way for the check and another way later: it reads a copy once.
  let reads = 0;
  const flip = { header: good.header, id: good.id, get operations() { reads += 1; return reads === 1 ? good.operations : swapped.operations; } };
  assert.deepEqual(await checkIntegrity(flip), []);
  assert.equal(reads, 1);
});

test('a token call whose addresses cannot be read is never calm, and keeps the token\'s warnings', async () => {
  // A real transfer call, but its "to" address is empty: it decodes, but is not an address.
  const junk = await call('koin', KOIN, 'transfer', { from: A, to: '', value: '1' });
  const r = await explainTransaction({ transaction: tx(A, [junk]) }, offline());
  assert.notEqual(r.verdict.level, 'ok');
  assert.ok(r.findings.some((f) => /addresses in this transfer call could not be read/.test(f.text)));

  const copy = { call_contract: { ...junk.call_contract, contract_id: ETH_COPY } };
  const r2 = await explainTransaction({ transaction: tx(A, [copy]) }, offline());
  assert.equal(r2.verdict.level, 'danger', 'a known copy stays a danger even with unreadable arguments');
});

test('one operation holding two actions is a danger', async () => {
  const op = await call('koin', KOIN, 'transfer', { from: A, to: B, value: '1' });
  const r = await explainTransaction({ transaction: tx(A, [{ ...op, set_system_call: { call_id: 1 } }]) }, offline());
  assert.equal(r.verdict.level, 'danger');
  assert.ok(r.findings.some((f) => /more than one action/.test(f.text)));
});

test('an approval names the wallet that gave it, not the one that paid', async () => {
  const op = await call('koin', KOIN, 'approve', { owner: A, spender: B, value: '5' });
  const r = await explainTransaction({ transaction: tx(B, [op]) }, offline());
  assert.equal(r.operations[0].approvedBy, A);
  const off = await call('koin', KOIN, 'approve', { owner: A, spender: B, value: '0' });
  assert.equal((await explainTransaction({ transaction: tx(B, [off]) }, offline())).operations[0].approvedBy, A);
});

test('a token\'s own name warnings show up: a disguised symbol is a danger, never just "not verified"', async () => {
  const T = addr('disguised-token');
  for (const [symbol, level, words] of [
    ['K\u0401N', 'danger', /other alphabets|hidden characters/], // a letter from another alphabet that is no look-alike
    ['NEW\u200b', 'danger', /other alphabets|hidden characters/],
    ['A'.repeat(70), 'danger', /is 70 characters long/], // a giant symbol that pushes the real name off a phone screen
    [' '.repeat(40) + 'KO|N', 'danger', /KOIN/], // padding no longer hides a look-alike of KOIN
  ]) {
    const chain = { contracts: { [T]: { codeSha256: hex('t'), flags: {} } }, tokens: { [T]: { symbol, decimals: 2 } } };
    const t = tx(A, [await call('kcs4', T, 'transfer', { from: A, to: B, value: '250' })]);
    const r = await explainTransaction({ transaction: t }, online(chain));
    const w = r.operations[0].warnings.filter((x) => words.test(x.text));
    assert.equal(w.length, 1, `${JSON.stringify(symbol)}: said once`);
    assert.equal(w[0].level, level);
    assert.equal(r.verdict.level, 'danger', 'the verdict is never calmer than the warning');
  }
  // A symbol with a right-to-left override: no hidden character reaches any warning line, and the symbol's own
  // words never pick the level.
  {
    const symbol = 'USD\u202eT hidden characters';
    const chain = { contracts: { [T]: { codeSha256: hex('t'), flags: {} } }, tokens: { [T]: { symbol, decimals: 2 } } };
    const r = await explainTransaction({ transaction: tx(A, [await call('kcs4', T, 'transfer', { from: A, to: B, value: '250' })]) }, online(chain));
    for (const w of r.operations[0].warnings) assert.doesNotMatch(w.text, /[\u202a-\u202e\u2066-\u2069\u200b]/, w.text);
  }
  // A plain new name keeps only the calm note.
  const chain = { contracts: { [T]: { codeSha256: hex('t'), flags: {} } }, tokens: { [T]: { symbol: 'NEW', decimals: 2 } } };
  const r = await explainTransaction({ transaction: tx(A, [await call('kcs4', T, 'transfer', { from: A, to: B, value: '250' })]) }, online(chain));
  assert.ok(!r.operations[0].warnings.some((x) => x.level === 'danger'));
});
