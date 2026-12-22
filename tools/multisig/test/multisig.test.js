// The multisig's page code without a chain: every action is built exactly, mistakes are caught before
// the wallet opens, proposals are explained in plain words, and what the wallet signs must be exactly
// what was built.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Contract, Signer, utils } from 'koilib';
import { ENTRY, MULTISIG_ABI } from '../src/abi.js';
import {
  KOIN_MAINNET, TOKEN_APPROVE_ENTRY, TRANSFER_ENTRY, UNLIMITED, buildAction, buildSetupOperations, countApprovals, describeCall, normalizeProposal, parseEntryPoint, parseLife, proposalState,
  verifyActionTransaction, verifyRunTransaction, verifySetupTransaction, callsHash, RUN_RC_LIMIT,
} from '../src/multisig.js';

const addr = () => new Signer({ privateKey: crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
const [MS, A, B, C, D, TOKEN] = Array.from({ length: 6 }, addr);
const info = { name: 'Team', owners: [A, B, C], threshold: 2, ownersVersion: 0n };
const NOW = Date.parse('2026-12-05T12:00:00Z');
const tok = { symbol: 'TKN', decimals: 8 };
const ctx = (extra = {}) => ({ wallet: MS, me: A, info, nowMs: NOW, ...extra });
const header = { chain_id: 'test-chain', payer: A, rc_limit: '100', nonce: 'x', operation_merkle_root: 'y' };
const decode = async (op) => (await new Contract({ id: MS, abi: MULTISIG_ABI }).decodeOperation(op)).args;
const proposal = (extra = {}) => ({ id: 3n, proposer: A, title: 'Pay', calls: [], approvals: [A], status: 0, createdMs: BigInt(NOW), expiresMs: BigInt(NOW + 86_400_000), doneMs: 0n, doneBy: '', ownersVersion: 0n, ...extra });

test('propose a send: one call to the multisig, holding a token transfer from the multisig', async () => {
  const b = await buildAction('propose_send', { token: TOKEN, to: D, amount: '12.5', days: '3' }, ctx({ token: tok, balance: 20n * 10n ** 8n }));
  assert.equal(b.operations.length, 1);
  const call = b.operations[0].call_contract;
  assert.equal(call.contract_id, MS);
  assert.equal(call.entry_point, ENTRY.propose);
  const args = await decode(b.operations[0]);
  assert.equal(args.proposer, A);
  assert.equal(args.title, 'Send 12.5 TKN');
  assert.equal(args.life_ms, String(3 * 86_400_000));
  assert.equal(args.calls.length, 1);
  assert.equal(args.calls[0].contract_id, TOKEN);
  assert.equal(args.calls[0].entry_point, TRANSFER_ENTRY);
  const said = await describeCall(args.calls[0], { wallet: MS, tokens: { [TOKEN]: tok } });
  assert.deepEqual([said.kind, said.text], ['transfer', `Send 12.5 TKN (token ${TOKEN}) to ${D}.`]);
  assert.match(b.lines.join(' '), new RegExp(`sends 12.5 TKN to ${D}`));
  assert.match(b.lines.join(' '), /within 3 day\(s\)/);
  verifyActionTransaction({ header, operations: JSON.parse(JSON.stringify(b.operations)) }, { me: A, wallet: MS, operations: JSON.parse(JSON.stringify(b.operations)) });
});

test('send form mistakes are caught before the wallet opens', async () => {
  const base = { token: TOKEN, to: D, amount: '1', days: '7' };
  const c = ctx({ token: tok, balance: 5n * 10n ** 8n });
  await assert.rejects(buildAction('propose_send', { ...base, amount: '0' }, c), /more than 0/);
  await assert.rejects(buildAction('propose_send', { ...base, amount: '6' }, c), /holds only 5 TKN/);
  await assert.rejects(buildAction('propose_send', { ...base, to: MS }, c), /this multisig wallet itself/);
  await assert.rejects(buildAction('propose_send', { ...base, to: 'x' }, c), /Send to: paste a Koinos address/);
  await assert.rejects(buildAction('propose_send', { ...base, days: '31' }, c), /1 minute .* to 30 days/);
  await assert.rejects(buildAction('propose_send', { ...base, days: '-1' }, c), /number of days/);
  await assert.rejects(buildAction('propose_send', { ...base, title: 'é' }, c), /plain letters/);
  await assert.rejects(buildAction('propose_send', base, ctx({ token: undefined })), /could not read it/);
  await assert.rejects(buildAction('propose_send', base, { ...c, me: D }), /not one of this multisig's 3 owners/);
  await assert.rejects(buildAction('propose_send', base, { ...c, me: '' }), /Connect your wallet/);
  await assert.rejects(buildAction('propose_send', base, { ...c, info: null }), /Open a multisig/);
  await assert.rejects(buildAction('nope', {}, c), /Unknown action/);
});

test('swap an owner: the wallet calls its own replace_owner', async () => {
  const b = await buildAction('propose_swap_owner', { oldOwner: C, newOwner: D }, ctx());
  assert.equal(b.oneWay, true);
  const args = await decode(b.operations[0]);
  assert.equal(args.calls[0].contract_id, MS);
  assert.equal(args.calls[0].entry_point, ENTRY.replace_owner);
  assert.equal((await describeCall(args.calls[0], { wallet: MS })).text, `Swap owner ${C} for ${D}.`);
  await assert.rejects(buildAction('propose_swap_owner', { oldOwner: D, newOwner: C }, ctx()), /not an owner/);
  await assert.rejects(buildAction('propose_swap_owner', { oldOwner: C, newOwner: B }, ctx()), /already an owner/);
  await assert.rejects(buildAction('propose_swap_owner', { oldOwner: C, newOwner: MS }, ctx()), /can not own itself/);
});

test('a custom call: shown to others as unknown; the multisig itself is not allowed', async () => {
  const b = await buildAction('propose_custom', { contract: TOKEN, entryPoint: '0x12345678', args: 'AQID', title: 'Vote' }, ctx());
  assert.equal(b.oneWay, true);
  const args = await decode(b.operations[0]);
  assert.equal(args.calls[0].entry_point, 0x12345678);
  assert.deepEqual([...utils.decodeBase64url(args.calls[0].args)], [1, 2, 3]);
  const said = await describeCall(args.calls[0], { wallet: MS });
  assert.equal(said.kind, 'unknown');
  assert.equal(said.warn, true);
  assert.match(said.text, /0x12345678, 3 bytes/);
  await assert.rejects(buildAction('propose_custom', { contract: MS, entryPoint: '1' }, ctx()), /only call itself to swap an owner/);
  await assert.rejects(buildAction('propose_custom', { contract: TOKEN, entryPoint: 'zz' }, ctx()), /8 hex digits/);
  assert.equal(parseEntryPoint('27F576CA'), TRANSFER_ENTRY);
});

test('a transfer that moves someone else\'s tokens is flagged, not shown as a plain send', async () => {
  const { operation } = await new Contract({ id: TOKEN, abi: utils.tokenAbi }).functions.transfer({ from: D, to: A, value: '5' }, { onlyOperation: true });
  const said = await describeCall(operation.call_contract, { wallet: MS });
  assert.equal(said.kind, 'unknown');
  assert.equal(said.warn, true);
  assert.match(said.text, /NOT this wallet/);
});


test('approvals from removed owners do not count; states read in plain words', () => {
  const p = proposal({ approvals: [A, D] });
  assert.equal(countApprovals(p, [A, B, C]), 1);
  assert.equal(proposalState(p, info, NOW).state, 'waiting');
  assert.match(proposalState(p, info, NOW).text, /1 of 2 approvals/);
  assert.equal(proposalState(proposal({ approvals: [A, B] }), info, NOW).state, 'ready');
  assert.match(proposalState(proposal({ approvals: [A, B] }), info, NOW).text, /Ready: .*Run/);
  assert.equal(proposalState(p, info, NOW + 2 * 86_400_000).state, 'expired');
  assert.equal(proposalState(proposal({ status: 1 }), info, NOW).state, 'done');
  assert.equal(proposalState(proposal({ status: 2 }), info, NOW).state, 'cancelled');
  // After an owner swap, a proposal from before can not run.
  assert.equal(proposalState(p, { ...info, ownersVersion: 1n }, NOW).state, 'stale');
  const n = normalizeProposal({ id: '7', proposer: A, calls: [{ contract_id: TOKEN, entry_point: 1, args: '' }], approvals: [A], status: 1, expires_ms: '9' });
  assert.equal(n.id, 7n);
  assert.equal(n.expiresMs, 9n);
  assert.equal(n.calls[0].entry_point, 1);
  assert.equal(parseLife(''), 7n * 86_400_000n);
  assert.equal(parseLife('0.0007'), 60_480n);
});

test('set up: 3 different owners, never the multisig itself; upload with all switches on', async () => {
  const bytecode = new Uint8Array([0, 97, 115, 109]);
  const ops = await buildSetupOperations({ wallet: MS, bytecode, name: 'Team', owners: [A, B, C] });
  assert.equal(ops[0].upload_contract.contract_id, MS);
  assert.equal(ops[0].upload_contract.authorizes_call_contract && ops[0].upload_contract.authorizes_transaction_application && ops[0].upload_contract.authorizes_upload_contract, true);
  assert.equal(ops[1].call_contract.entry_point, ENTRY.initialize);
  assert.deepEqual((await decode(ops[1])).owners, [A, B, C]);
  await assert.rejects(buildSetupOperations({ wallet: MS, bytecode, name: 'Team', owners: [A, B] }), /exactly 3/);
  await assert.rejects(buildSetupOperations({ wallet: MS, bytecode, name: 'Team', owners: [A, B, B] }), /3 different wallets/);
  await assert.rejects(buildSetupOperations({ wallet: MS, bytecode, name: 'Team', owners: [A, B, MS] }), /can not own itself/);
  await assert.rejects(buildSetupOperations({ wallet: MS, bytecode, name: '', owners: [A, B, C] }), /Name/);
  const h = { ...header, payer: MS };
  const copy = () => JSON.parse(JSON.stringify(ops));
  verifySetupTransaction({ header: h, operations: copy() }, { wallet: MS, operations: copy() });
  const off = copy();
  off[0].upload_contract.authorizes_upload_contract = false;
  assert.throws(() => verifySetupTransaction({ header: h, operations: off }, { wallet: MS, operations: copy() }), /safety switch is off/);
  assert.throws(() => verifySetupTransaction({ header: { ...h, payer: A }, operations: copy() }, { wallet: MS, operations: copy() }), /another account pays/);
  // Paid by an owner's wallet: the multisig must be the payee, and nothing else may change.
  const paid = { wallet: MS, payer: A, operations: copy() };
  verifySetupTransaction({ header: { ...h, payer: A, payee: MS }, operations: copy() }, paid);
  assert.throws(() => verifySetupTransaction({ header: { ...h, payer: A }, operations: copy() }, paid), /new account is not its payee/);
  assert.throws(() => verifySetupTransaction({ header: { ...h, payer: B, payee: MS }, operations: copy() }, paid), /another account pays/);
  assert.throws(() => verifySetupTransaction({ header: h, operations: copy().slice(0, 1) }, { wallet: MS, operations: copy().slice(0, 1) }), /exactly two operations/);
});

test('what the wallet signs must be exactly what was built', async () => {
  const b = await buildAction('propose_send', { token: TOKEN, to: D, amount: '1' }, ctx({ token: tok }));
  const ops = () => JSON.parse(JSON.stringify(b.operations));
  const check = (tx, extra = {}) => verifyActionTransaction(tx, { me: A, wallet: MS, operations: ops() }, extra);
  check({ header, operations: ops() });
  assert.throws(() => check({ header: { ...header, payer: B }, operations: ops() }), /another account pays/);
  const changed = ops();
  changed[0].call_contract.args = 'AA';
  assert.throws(() => check({ header, operations: changed }), /operations were changed/);
  const other = ops();
  other[0].call_contract.contract_id = TOKEN;
  assert.throws(() => check({ header, operations: other }), /calls another contract/);
  assert.throws(() => check({ header, operations: [...ops(), ...ops()] }), /exactly one operation/);
  assert.throws(() => check({ header: { ...header, chain_id: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==' }, operations: ops() }, { network: 'test' }), /for mainnet/);
  assert.throws(() => check({ header: { ...header, nonce: 'z' }, operations: ops() }, { header }), /changed its nonce/);
});

test('after an owner swap, an older proposal can not be approved', async () => {
  await assert.rejects(buildAction('approve', {}, ctx({ me: B, proposal: proposal(), info: { ...info, ownersVersion: 1n } })), /owners changed since this was proposed/);
});

test('KOIN shortcut is the real mainnet KOIN (the one on the verified token list)', () => {
  const list = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
  const koin = list.tokens.filter((t) => t.symbol === 'KOIN' && (!t.tier || t.tier === 'verified'));
  assert.ok(koin.some((t) => t.address === KOIN_MAINNET));
});

test('any contract can call itself KOIN: the address is always shown, and an unverified token is flagged', async () => {
  const FAKE = addr();
  const { operation } = await new Contract({ id: FAKE, abi: utils.tokenAbi }).functions.transfer({ from: MS, to: D, value: '10000000000' }, { onlyOperation: true });
  const said = await describeCall(operation.call_contract, { wallet: MS, tokens: { [FAKE]: { symbol: 'KOIN', decimals: 8, verified: false } } });
  assert.equal(said.text, `Send 100 KOIN (UNVERIFIED token ${FAKE}) to ${D}.`);
  assert.equal(said.warn, true);
  const ok = await describeCall(operation.call_contract, { wallet: MS, tokens: { [FAKE]: { symbol: 'KOIN', decimals: 8, verified: true } } });
  assert.equal(ok.warn, false);
  // The approve review shows what the calls do, with the warning.
  const p = proposal({ calls: [operation.call_contract], title: 'Send 1 KOIN to Alice' });
  const b = await buildAction('approve', {}, ctx({ me: B, proposal: p, tokens: { [FAKE]: { symbol: 'KOIN', decimals: 8, verified: false } } }));
  assert.equal(b.warn, true);
  assert.ok(b.lines.some((l) => l.includes(`WARNING: Send 100 KOIN (UNVERIFIED token ${FAKE}) to ${D}.`)));
});

test('token allowances: giving one is flagged; a proposal cancels the ones found', async () => {
  const give = await new Contract({ id: TOKEN, abi: utils.tokenAbi }).functions.approve({ owner: MS, spender: D, value: String(UNLIMITED) }, { onlyOperation: true });
  assert.equal(give.operation.call_contract.entry_point, TOKEN_APPROVE_ENTRY);
  const said = await describeCall(give.operation.call_contract, { wallet: MS, tokens: { [TOKEN]: tok } });
  assert.equal(said.kind, 'allowance');
  assert.equal(said.warn, true);
  assert.match(said.text, /take ALL of this wallet's tokens/);
  const rows = [{ token: { address: TOKEN, symbol: 'TKN', decimals: 8 }, spender: D, value: UNLIMITED, unlimited: true }];
  const b = await buildAction('propose_revoke_allowances', {}, ctx({ allowances: rows }));
  const args = await decode(b.operations[0]);
  assert.equal(args.title, 'Cancel allowances');
  const cancel = await describeCall(args.calls[0], { wallet: MS });
  assert.deepEqual([cancel.kind, cancel.spender], ['revoke', D]);
  await assert.rejects(buildAction('propose_revoke_allowances', {}, ctx({ allowances: [] })), /no allowances/);
  // a token's own symbol never reads like the page's words in the review
  const posing = [{ ...rows[0], token: { address: TOKEN, symbol: 'KOIN (verified)', decimals: 8 } }];
  assert.ok((await buildAction('propose_revoke_allowances', {}, ctx({ allowances: posing }))).lines[0].includes(`on KOINverified (${TOKEN})`));
  // AB-147 M0032: more than one proposal's worth (5 calls) says exactly how many are left for the next one
  const seven = Array.from({ length: 7 }, () => rows[0]);
  const big = await buildAction('propose_revoke_allowances', {}, ctx({ allowances: seven }));
  assert.equal((await decode(big.operations[0])).calls.length, 5);
  assert.ok(big.lines.includes('2 more allowance(s) need another proposal after this one.'), big.lines.join(' | '));
  const five = await buildAction('propose_revoke_allowances', {}, ctx({ allowances: seven.slice(0, 5) }));
  assert.ok(!five.lines.some((l) => /more allowance/.test(l)));
});

test('missingTransfers: a token send that emitted no transfer event is reported (old tokens answer "false")', async () => {
  const { missingTransfers } = await import('../src/multisig.js');
  const T = '1KoinTokenAaaaaaaaaaaaaaaaaaaaaaaaa';
  const U = '1OtherTokenBbbbbbbbbbbbbbbbbbbbbbbb';
  assert.deepEqual(missingTransfers([], { events: [] }), []);
  assert.deepEqual(missingTransfers([T], undefined), []);
  assert.deepEqual(missingTransfers([T], { events: [{ source: T, name: 'token.transfer_event' }] }), []);
  assert.deepEqual(missingTransfers([T], { events: [{ source: T, name: 'koinos.contracts.token.transfer_event' }] }), []);
  assert.deepEqual(missingTransfers([T], { events: [{ source: T, name: 'token.transfer' }] }), [], 'older KCS-1/2 event name');
  assert.deepEqual(missingTransfers([T], { events: [{ source: U, name: 'token.transfer_event' }] }), [T]);
  assert.deepEqual(missingTransfers([T, T], { events: [{ source: T, name: 'token.transfer_event' }] }), [T], 'two sends need two events');
  assert.deepEqual(missingTransfers([T], { events: [{ source: T, name: 'token.approve_event' }] }), [T]);
  assert.deepEqual(missingTransfers([T], { events: [{ source: T, name: 'fake.not_a_transfer_eventx' }] }), [T]);
});



test('approve, revoke and cancel: who may; approve carries the hash of exactly the calls shown (AB-121)', async () => {
  const send = (await new Contract({ id: TOKEN, abi: utils.tokenAbi }).functions.transfer({ from: MS, to: D, value: '5' }, { onlyOperation: true })).operation.call_contract;
  const p = proposal({ calls: [send] });
  await assert.rejects(buildAction('approve', {}, ctx({ proposal: p })), /already approved/);
  const second = await buildAction('approve', {}, ctx({ me: B, proposal: p }));
  assert.match(second.lines[0], /second approval: it is then ready, and anyone can press Run\. Your approval covers exactly the calls below/);
  assert.match(second.lines.at(-1), /proposer's own words \(not checked\): "Pay"/);
  const args = await decode(second.operations[0]);
  assert.equal(args.id, '3');
  assert.equal(args.owner, B);
  assert.equal(utils.toHexString(utils.decodeBase64url(args.calls_hash)), await callsHash(p.calls));
  // A lying node that shows other calls gets an approval for THOSE calls, which the wallet then refuses.
  const lie = await buildAction('approve', {}, ctx({ me: B, proposal: proposal({ calls: [{ ...send, args: send.args.slice(0, -2) + 'AQ' }] }) }));
  assert.notEqual((await decode(lie.operations[0])).calls_hash, args.calls_hash);
  // The hash is the contract's: sha256 of the call_list message.
  const { createHash } = await import('node:crypto');
  const { Serializer } = await import('koilib');
  const bytes = await new Serializer(MULTISIG_ABI.koilib_types).serialize({ calls: p.calls }, 'multisig.call_list');
  assert.equal(await callsHash(p.calls), createHash('sha256').update(bytes).digest('hex'));
  assert.doesNotMatch(second.lines.join(' '), /DANGER|runs NOW/);
  await assert.rejects(buildAction('approve', {}, ctx({ me: B, proposal: p, nowMs: NOW + 2 * 86_400_000 })), /ran out of time/);
  await assert.rejects(buildAction('approve', {}, ctx({ me: B, proposal: proposal({ status: 1 }) })), /no longer waiting/);
  assert.equal((await buildAction('revoke', {}, ctx({ proposal: p }))).operations[0].call_contract.entry_point, ENTRY.revoke);
  await assert.rejects(buildAction('revoke', {}, ctx({ me: B, proposal: p })), /not approved/);
  assert.equal((await buildAction('cancel', {}, ctx({ proposal: p }))).operations[0].call_contract.entry_point, ENTRY.cancel);
  await assert.rejects(buildAction('cancel', {}, ctx({ me: B, proposal: p })), /Only the owner who proposed it/);
});

test('a custom call may name an owner now (no owner signs a run), and shows as unknown', async () => {
  const withOwner = utils.encodeBase64url(new Uint8Array([0x0a, 25, ...utils.decodeBase58(B), 0x10, 1]));
  const built = await buildAction('propose_custom', { contract: TOKEN, entryPoint: '0x12345678', args: withOwner, title: 'Vote' }, ctx());
  assert.equal(built.oneWay, true);
});

test('AB-032: a run is exactly one execute of this proposal, paid by the multisig, signed by no owner', async () => {
  const op = (await new Contract({ id: MS, abi: MULTISIG_ABI }).functions.execute({ id: '3' }, { onlyOperation: true })).operation;
  const tx = (extra = {}, ops = [op]) => ({ header: { chain_id: 'test-chain', payer: MS, rc_limit: '1000', nonce: 'x', operation_merkle_root: 'y', ...extra }, operations: ops });
  const ok = { chainId: 'test-chain', idArgs: op.call_contract.args, signers: [D] };
  verifyRunTransaction(tx(), { wallet: MS, id: 3n, owners: [A, B, C] }, ok);
  const no = (t, expect, why) => assert.throws(() => verifyRunTransaction(t, { wallet: MS, id: 3n, owners: [A, B, C] }, { ...ok, ...expect }), why);
  no(tx({ payer: A }), {}, /another account pays/);
  no(tx({ payee: A }), {}, /payee/);
  no(tx({}, [op, op]), {}, /exactly one operation/);
  no(tx({}, [{ call_contract: { ...op.call_contract, contract_id: TOKEN } }]), {}, /not this multisig's execute/);
  no(tx({ rc_limit: String(RUN_RC_LIMIT + 1n) }), {}, /Mana limit/);
  no(tx(), { signers: [B] }, /an owner .* signed it/);
  no(tx(), { signers: [MS] }, /signed it/);
  no(tx(), { idArgs: 'CAQ' }, /another proposal/);
});

test('the page offers Run for a ready proposal, without Kondor', () => {
  const app = readFileSync(new URL('../../../site/multisig/app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(st\.state === 'ready'\) \{[\s\S]*?'Run it now'[\s\S]*?runIt\(p\)/);
  assert.match(app, /runProposal\(\{ provider, nodeUrl, wallet: state\.wallet, id: p\.id/);
  assert.doesNotMatch(app, /DANGER: these calls/);
});

test('AB-133: an address with a one-letter typo is refused by its checksum, before anything is built', async () => {
  const typo = (a) => a.slice(0, -1) + (a.endsWith('z') ? 'y' : 'z'); // one wrong letter: the checksum no longer matches
  const c = ctx({ token: tok, balance: 5n * 10n ** 8n });
  await assert.rejects(buildAction('propose_send', { token: TOKEN, to: typo(D), amount: '1', days: '7' }, c), /typo|checksum/);
  const bytecode = new Uint8Array([0, 97, 115, 109]);
  await assert.rejects(buildSetupOperations({ wallet: MS, bytecode, name: 'Team', owners: [A, B, typo(C)] }), /Owner 3: .*checksum/);
});
