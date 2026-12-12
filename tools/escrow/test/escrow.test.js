// The escrow library: forms, plain words, building and the checks on what the wallet signs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAINNET_CHAIN_ID, TOKEN_APPROVE_ABI, buildCancelOperations, buildCreateOperations, buildDeployOperations, buildTakeOperations,
  createSummary, describeDeal, describeError, formatAmount, normalizeDeal, parseAmount, readCreateForm, timeLeft, verifyTransaction,
  checkedSigner, signedAsBuilt, checkWalletRc, b64,
  DEPLOYMENTS, deployEscrow, escrowNotAllowed, readEscrow, sendEscrowAction,
} from '../src/escrow.js';
import { Serializer, Transaction } from 'koilib';
import { ESCROW_ABI } from '../src/abi.js';

const A = '1K7BPMXh4syFdHfD7MFfTx2iFKjT7r7Tht';
const B = '18dpnf6eA7JvDH27is3UXC4vgwakjCbbAE';
const C = '1NZYdsV2CV7qK8unwfgWFRNmDua7r3p7ey';
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const TKN = '1a4MainUA1QWR7UKvTcz39D2qpF9hfucp';
const ESC = '1AtomicxFzn5XbFpSbsW2D1xj4Vo291vE2';
const metas = {
  [KOIN]: { address: KOIN, symbol: 'KOIN', name: 'Koin', decimals: 8, approve: false },
  [TKN]: { address: TKN, symbol: 'TKN', name: 'My Token', decimals: 8, approve: true },
};
const NOW = 1_800_000_000_000;

test('amounts: parsed exactly, with clear errors', () => {
  assert.equal(parseAmount('1,000.5', 8), 100050000000n);
  assert.equal(parseAmount('7', 0), 7n);
  assert.throws(() => parseAmount('0', 8), /more than 0/);
  assert.throws(() => parseAmount('1.123', 2), /at most 2 decimals/);
  assert.throws(() => parseAmount('-1', 8), /plain number/);
  assert.throws(() => parseAmount('1e5', 8), /plain number/);
  assert.throws(() => parseAmount('184467440737.09551616', 8), /more than a Koinos token can hold/);
  assert.equal(formatAmount(100050000000n, 8), '1,000.5');
  assert.equal(formatAmount(5n, 0), '5');
});

test('the maker form: good input becomes the contract arguments', () => {
  const { args, problems } = readCreateForm({ maker: A, taker: B, giveToken: TKN, giveAmount: '100', getToken: KOIN, getAmount: '25.5', days: '2', note: ' OTC #1 ' }, metas, NOW);
  assert.deepEqual(problems, []);
  assert.deepEqual(args, {
    maker: A, taker: B, give_token: TKN, give_amount: '10000000000', get_token: KOIN, get_amount: '2550000000',
    deadline: String(NOW + 2 * 86_400_000), note: 'OTC #1',
  });
  const s = createSummary(args, metas).join(' ');
  assert.match(s, /You put 100 TKN into the escrow now/);
  assert.match(s, new RegExp(`Only ${B} can take the deal by paying 25\\.5 KOIN`));
});

test('the maker form: every mistake is named before the wallet opens', () => {
  const bad = (change) => readCreateForm({ maker: A, taker: '', giveToken: TKN, giveAmount: '1', getToken: KOIN, getAmount: '1', days: '1', ...change }, metas, NOW).problems.join(' ');
  assert.match(bad({ maker: '' }), /connect Kondor/);
  assert.match(bad({ taker: A }), /your own wallet/);
  assert.match(bad({ taker: 'nope' }), /one wallet address/);
  assert.match(bad({ getToken: TKN }), /must be different/);
  assert.match(bad({ giveToken: C }), /could not be read/);
  assert.match(bad({ giveAmount: '0' }), /You give: must be more than 0/);
  assert.match(bad({ getAmount: '1.123456789' }), /at most 8 decimals/);
  for (const days of ['0', '366', '1.5', 'x']) assert.match(bad({ days }), /1 to 365/, days);
  assert.match(bad({ note: 'x'.repeat(101) }), /at most 100/);
  assert.match(bad({ note: 'café' }), /no emoji or accents/);
  assert.equal(bad({}), '');
});

test('deals in plain words, and who may do what', () => {
  const deal = normalizeDeal({ id: '3', maker: A, taker: B, give_token: TKN, give_amount: '10000000000', get_token: KOIN, get_amount: '2550000000', deadline: String(NOW + 3_600_000), note: 'hi‮', state: 1, created_at: String(NOW) });
  let w = describeDeal(deal, metas, NOW, B);
  assert.match(w.lines[0], /gives 100 TKN and wants 25\.5 KOIN/);
  assert.match(w.lines.join(' '), /Note from the maker: "hi\?"/, 'hidden characters are shown as ?');
  assert.match(w.status, /Open for 1 hour more/);
  assert.equal(w.canTake, true);
  assert.equal(w.canCancel, false);
  w = describeDeal(deal, metas, NOW, C);
  assert.equal(w.canTake, false);
  assert.match(w.why, /another wallet/);
  w = describeDeal(deal, metas, NOW, A);
  assert.equal(w.canTake, false);
  assert.equal(w.canCancel, true);
  w = describeDeal(deal, metas, NOW + 3_600_000, C);
  assert.match(w.status, /Expired/);
  assert.equal(w.canTake, false);
  assert.equal(w.canCancel, true, 'anyone can return the tokens after the deadline');
  assert.match(describeDeal({ ...deal, state: 'done', takenBy: B }, metas, NOW).status, /Done/);
  assert.match(describeDeal({ ...deal, state: 'cancelled' }, metas, NOW).status, /Cancelled/);
  assert.equal(describeDeal({ ...deal, state: 'done' }, metas, NOW).canCancel, false);
  // unknown tokens are shown by address and base units, never guessed
  assert.match(describeDeal(deal, {}, NOW).lines[0], new RegExp(`10000000000 base units of ${TKN}`));
  assert.equal(timeLeft(3 * 86_400_000), '3 days');
  assert.equal(timeLeft(0), 'no time');
});

test('building: approve is added only for tokens that have it, for the exact amount', async () => {
  const args = readCreateForm({ maker: A, taker: '', giveToken: TKN, giveAmount: '2', getToken: KOIN, getAmount: '1', days: '1' }, metas, NOW).args;
  const ops = await buildCreateOperations(ESC, args, metas[TKN]);
  assert.equal(ops.length, 2);
  assert.equal(ops[0].call_contract.contract_id, TKN);
  assert.equal(ops[0].call_contract.entry_point, TOKEN_APPROVE_ABI.methods.approve.entry_point);
  assert.equal(ops[1].call_contract.contract_id, ESC);
  const koinArgs = { ...args, give_token: KOIN, get_token: TKN };
  assert.equal((await buildCreateOperations(ESC, koinArgs, metas[KOIN])).length, 1);
  const deal = normalizeDeal({ id: '1', maker: A, give_token: KOIN, give_amount: '1', get_token: TKN, get_amount: '5', deadline: String(NOW + 1000), state: 1 });
  const take = await buildTakeOperations(ESC, deal, B, metas[TKN]);
  assert.equal(take.length, 2);
  assert.equal(take[0].call_contract.contract_id, TKN);
  assert.equal((await buildCancelOperations(ESC, deal)).length, 1);
});

test('AB-114: the take names the deal\'s tokens and amounts, so escrow v2 can refuse different terms', async () => {
  const deal = normalizeDeal({ id: '7', maker: A, give_token: KOIN, give_amount: '123', get_token: TKN, get_amount: '456', deadline: String(NOW + 1000), state: 1 });
  const [take] = (await buildTakeOperations(ESC, deal, B, metas[KOIN])).slice(-1);
  assert.equal(take.call_contract.entry_point, ESCROW_ABI.methods.take.entry_point);
  const decoded = await new Serializer(ESCROW_ABI.koilib_types, { bytesConversion: true }).deserialize(take.call_contract.args, 'escrow.take_args');
  assert.deepEqual(
    { id: decoded.id, taker: decoded.taker, maker: decoded.maker, give_token: decoded.give_token, give_amount: decoded.give_amount, get_token: decoded.get_token, get_amount: decoded.get_amount },
    { id: '7', taker: B, maker: A, give_token: KOIN, give_amount: '123', get_token: TKN, get_amount: '456' }, // AB-154: the maker too
  );
});

test('AB-154: only the newest escrow build is deployed; a cancelled deal says where its tokens went', async () => {
  const { isDeployableBuild, TEMPLATE_SHA256: NEWEST, describeDeal } = await import('../src/escrow.js');
  assert.equal(isDeployableBuild(NEWEST), true);
  assert.equal(isDeployableBuild('00792685493a145c3cf2b9362105662f1a64f1a96c417ec0de7599c1f5938ad3'), false, 'version 1 is never put on a chain again');
  // deployEscrow refuses an old build after the published-build check and before anything is read or sent
  const src = (await import('node:fs')).readFileSync(new URL('../src/escrow.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export async function deployEscrow('));
  assert.ok(body.indexOf('if (!isDeployableBuild(sha)) throw') > body.indexOf('if (!TEMPLATE_CODE[sha]) throw'));
  assert.ok(body.indexOf('if (!isDeployableBuild(sha)) throw') < body.indexOf('readContractState('));
  const d = normalizeDeal({ id: '3', maker: A, give_token: KOIN, give_amount: '1', get_token: TKN, get_amount: '5', deadline: String(NOW + 1000), state: 3, cancelled_to: B });
  assert.equal(d.cancelledTo, B);
  assert.equal(normalizeDeal({ id: '3', maker: A, state: 3 }).cancelledTo, '');
  const words = JSON.stringify(describeDeal(d, metas, NOW));
  assert.match(words, new RegExp(`Cancelled: the maker sent their .* to ${B}`));
  assert.match(JSON.stringify(describeDeal({ ...d, cancelledTo: A }, metas, NOW)), /went back to the maker/);
});

test('deploy: one upload with every "authorizes" switch on', () => {
  const [op] = buildDeployOperations(ESC, new Uint8Array([0, 97, 115, 109]));
  assert.equal(op.upload_contract.contract_id, ESC);
  assert.equal(op.upload_contract.authorizes_call_contract, true);
  assert.equal(op.upload_contract.authorizes_transaction_application, true);
  assert.equal(op.upload_contract.authorizes_upload_contract, true);
});

test('what the wallet signed must be exactly what was built', () => {
  const operations = [{ call_contract: { contract_id: ESC, entry_point: 1, args: 'AA==' } }];
  const header = { chain_id: 'test-chain', rc_limit: '100', nonce: 'KAE=', payer: A, operation_merkle_root: 'x' };
  const tx = { header, operations };
  verifyTransaction(tx, { payer: A, operations }, { chainId: 'test-chain', network: 'test', header });
  const refused = (t, expect, re) => assert.throws(() => verifyTransaction(t, { payer: A, operations }, expect), re);
  refused({ ...tx, header: { ...header, payer: B } }, {}, /another account pays/);
  refused({ ...tx, header: { ...header, payee: B } }, {}, /payee/);
  refused(tx, { chainId: 'other' }, /another chain/);
  refused({ ...tx, header: { ...header, chain_id: MAINNET_CHAIN_ID } }, { network: 'test' }, /for mainnet/);
  refused(tx, { network: 'mainnet' }, /not for mainnet/);
  refused({ ...tx, operations: [...operations, operations[0]] }, {}, /number of operations/);
  refused({ ...tx, operations: [{ call_contract: { ...operations[0].call_contract, contract_id: B } }] }, {}, /operations were changed/);
  refused({ ...tx, header: { ...header, rc_limit: '999' } }, { header }, /changed its rc_limit/);
  assert.throws(() => verifyTransaction(tx, { payer: B, operations }), /Nothing was sent/);
});

test('Kondor writes the operations its own way: kept when the signed id is ours, refused otherwise', async () => {
  const operations = buildDeployOperations(ESC, new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
  const built = await Transaction.prepareTransaction({ header: { chain_id: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==', rc_limit: '1000', nonce: 'KAE=', payer: ESC }, operations: JSON.parse(JSON.stringify(operations)) });
  const target = { payer: ESC, operations };
  // the same operations, written another way: keys in another order, base64 with padding, a default field left out
  const u = operations[0].upload_contract;
  const rewritten = { upload_contract: { authorizes_upload_contract: true, abi: u.abi, bytecode: `${u.bytecode.replace(/-/g, '+').replace(/_/g, '/')}${'='.repeat((4 - (u.bytecode.length % 4)) % 4)}`, contract_id: ESC, authorizes_transaction_application: true, authorizes_call_contract: true } };
  const kondor = { ...built, operations: [rewritten], signatures: ['sig'] };
  assert.throws(() => verifyTransaction(kondor, target, {}), /operations were changed/, 'plain text compare refuses it');
  const kept = await signedAsBuilt(kondor, target, { header: built.header });
  assert.deepEqual(kept.operations, operations, 'our own operations go out');
  assert.equal(kept.id, built.id);
  assert.deepEqual(kept.signatures, ['sig']);
  // other operations shown under OUR id: the signature covers our id, so our operations are what goes out
  const shown = await signedAsBuilt({ ...kondor, operations: [{ call_contract: { contract_id: ESC, entry_point: 1, args: '' } }] }, target, {});
  assert.deepEqual(shown.operations, operations);
  // a wallet that signed other operations has another id, so the rebuilt one never matches
  const other = await Transaction.prepareTransaction({ header: { ...built.header, operation_merkle_root: undefined }, operations: [{ upload_contract: { ...u, authorizes_upload_contract: false } }] });
  await assert.rejects(signedAsBuilt({ ...other, operations: [rewritten], signatures: ['sig'] }, target, {}), /operations were changed/);
  await assert.rejects(signedAsBuilt({ ...kondor, id: undefined }, target, {}), /operations were changed/);
  // header changes are still refused before anything else
  await assert.rejects(signedAsBuilt({ ...kondor, header: { ...kondor.header, payer: A } }, target, {}), /another account pays/);
  // the checked signer hands koilib the transaction with our operations
  const signer = checkedSigner({ getAddress: () => ESC, signTransaction: async () => kondor }, (tx) => signedAsBuilt(tx, target, {}));
  assert.deepEqual((await signer.signTransaction(built)).operations, operations);
  const plain = checkedSigner({ getAddress: () => ESC, signTransaction: async (tx) => ({ ...tx, signatures: ['s'] }) }, () => undefined);
  assert.deepEqual((await plain.signTransaction(built)).signatures, ['s'], 'a check that returns nothing keeps the signed copy');
});

test('a Mana limit the wallet sets: a whole number above 0, at most what the payer has', () => {
  assert.equal(checkWalletRc('500', 1000n), 500n);
  assert.equal(checkWalletRc('1000', 1000n), 1000n);
  for (const bad of ['1001', '0', '-5', '1e3', 'abc', '', '12.5']) assert.throws(() => checkWalletRc(bad, 1000n), /Mana limit above what the account has/, bad);
});

test('base64 written either way counts as the same bytes (a wallet may re-encode the header)', () => {
  assert.equal(b64('EiBZK/GGVP0H+fXVAM3j6EAuz3+B+l3ejxRSewi7qIBfSA=='), b64('EiBZK_GGVP0H-fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA'));
  const operations = [{ call_contract: { contract_id: ESC, entry_point: 1, args: 'AA==' } }];
  const header = { chain_id: 'EiBZK_GGVP0H-fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==', rc_limit: '100', nonce: 'KAE=', payer: A, operation_merkle_root: 'EiA_x' };
  const wallet = { header: { ...header, chain_id: 'EiBZK/GGVP0H+fXVAM3j6EAuz3+B+l3ejxRSewi7qIBfSA', nonce: 'KAE', operation_merkle_root: 'EiA/x=' }, operations };
  verifyTransaction(wallet, { payer: A, operations }, { chainId: header.chain_id, header });
  assert.throws(() => verifyTransaction({ ...wallet, header: { ...wallet.header, nonce: 'KAI' } }, { payer: A, operations }, { header }), /changed its nonce/);
});

test('errors in plain words', () => {
  assert.match(describeError(new Error('The transaction is not the one that was built (x). Nothing was sent.')), /Stopped for your safety/);
  assert.match(describeError(Object.assign(new Error('not enough mana'), { name: 'ManaError' })), /enough Mana/);
  assert.match(describeError(new Error('from has not authorized transfer')), /token refused/);
  assert.match(describeError(Object.assign(new Error('User rejected'), { fromWallet: true }), 'sign'), /said no in Kondor/);
  assert.match(describeError(new Error('timeout'), 'wait'), /did not confirm it in time/);
});

test('unverified tokens: flagged on mainnet only', async () => {
  const { unverifiedTokens, UNVERIFIED_RISK } = await import('../src/escrow.js');
  assert.deepEqual(unverifiedTokens([KOIN, TKN, TKN], 'mainnet', [KOIN]), [TKN]);
  assert.deepEqual(unverifiedTokens([KOIN, TKN], 'mainnet', new Set([KOIN, TKN])), []);
  assert.deepEqual(unverifiedTokens([KOIN, TKN], 'test', []), [], 'nothing is real on a test chain');
  assert.match(UNVERIFIED_RISK, /take everything in your wallet/);
});

test('before the wallet opens: send exactly what was reviewed and shown, and guard unverified tokens', async () => {
  const { checkBeforeSigning } = await import('../src/escrow.js');
  const args = readCreateForm({ maker: A, taker: B, giveToken: TKN, giveAmount: '2', getToken: KOIN, getAmount: '1', days: '1', note: 'n' }, metas, NOW).args;
  const ok = (p) => assert.doesNotThrow(() => checkBeforeSigning(p));
  const no = (p, re) => assert.throws(() => checkBeforeSigning(p), re);
  // create: the reviewed arguments must match, the deadline may drift by at most 10 minutes
  ok({ action: 'create', me: A, network: 'test', args, expect: args });
  ok({ action: 'create', me: A, network: 'test', args, expect: { ...args, deadline: String(BigInt(args.deadline) + 599_000n) } });
  no({ action: 'create', me: A, network: 'test', args, expect: { ...args, deadline: String(BigInt(args.deadline) - 601_000n) } }, /deadline moved/);
  for (const k of ['maker', 'taker', 'give_token', 'give_amount', 'get_token', 'get_amount', 'note']) {
    no({ action: 'create', me: A, network: 'test', args, expect: { ...args, [k]: `${args[k]}x` } }, new RegExp(`differs from what you reviewed \\(${k}\\)`));
  }
  // take and cancel: the deal on chain must be the one shown
  const deal = normalizeDeal({ id: '1', maker: A, taker: '', give_token: TKN, give_amount: '5', get_token: KOIN, get_amount: '7', deadline: String(NOW), state: 1 });
  ok({ action: 'take', me: B, network: 'test', deal, expect: deal });
  for (const k of ['maker', 'taker', 'giveToken', 'giveAmount', 'getToken', 'getAmount']) {
    no({ action: 'take', me: B, network: 'test', deal, expect: { ...deal, [k]: k.endsWith('Amount') ? deal[k] + 1n : C } }, /not the one you were shown/);
  }
  // mainnet: unverified tokens need the ticked risk box; a third party can never cancel such a deal
  const verified = [KOIN];
  no({ action: 'create', me: A, network: 'mainnet', args, verified }, /take everything in your wallet.*Not verified: 1a4Main/);
  ok({ action: 'create', me: A, network: 'mainnet', args, verified, allowUnverified: true });
  no({ action: 'take', me: B, network: 'mainnet', deal, verified }, /take everything in your wallet/);
  ok({ action: 'take', me: B, network: 'mainnet', deal, verified, allowUnverified: true });
  no({ action: 'cancel', me: C, network: 'mainnet', deal, verified, allowUnverified: true }, /Only its maker should cancel it/);
  no({ action: 'cancel', me: A, network: 'mainnet', deal, verified }, /take everything in your wallet/);
  ok({ action: 'cancel', me: A, network: 'mainnet', deal, verified, allowUnverified: true });
  ok({ action: 'cancel', me: C, network: 'mainnet', deal, verified: [KOIN, TKN] });
  ok({ action: 'take', me: B, network: 'mainnet', deal, verified: new Set([KOIN, TKN]) });
  no({ action: 'take', me: B, network: 'mainnet', deal }, /Not verified/, 'no list given: every token counts as unverified');
  ok({ action: 'cancel', me: C, network: 'test', deal }, 'nothing is real on a test chain');
});

test('sendEscrowAction runs those checks before it builds or signs anything', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/escrow.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export async function sendEscrowAction'), src.indexOf('export async function deployEscrow'));
  const sign = body.indexOf('await signAndSend(');
  const create = body.indexOf("checkBeforeSigning({ action, me, network, verified, allowUnverified, args, expect })");
  const other = body.indexOf("checkBeforeSigning({ action, me, network, verified, allowUnverified, deal, expect })");
  assert.ok(create > 0 && other > 0 && sign > other && sign > create);
  assert.ok(create < body.indexOf('buildCreateOperations') && other < body.indexOf('buildTakeOperations'));
  assert.match(body, /verified = \[\]/, 'fail closed: no list means nothing is verified');
});

test('unitPrice: the price of one token in the other, for any decimals, never a false 0', async () => {
  const { unitPrice } = await import('../src/escrow.js');
  assert.equal(unitPrice(1250000000n, 8, 300000000n, 8), '0.24'); // 12.5 TKN for 3 KOIN
  assert.equal(unitPrice(100000000n, 8, 5000000000n, 8), '50'); // exact whole number
  assert.equal(unitPrice(1n, 0, 3n, 0), '3');
  assert.equal(unitPrice(3n, 0, 1n, 0), '0.333333'); // cut to 6 significant digits, not rounded
  assert.equal(unitPrice(10n ** 18n, 18, 123456789n, 8), '1.23456'); // 18 and 8 decimals
  assert.equal(unitPrice(1n, 0, 10n ** 30n, 0), '1000000000000000000000000000000'); // huge
  assert.equal(unitPrice(10n ** 20n, 0, 1n, 0), 'less than 0.000000000001'); // tiny, but not 0
  assert.equal(unitPrice(5n, 0, 0n, 0), '0');
  assert.equal(unitPrice(0n, 8, 5n, 8), null);
});

test('mainnet: only the pinned escrow is read, used or put there; test networks take any address', async () => {
  const PIN = DEPLOYMENTS.mainnet;
  assert.equal(escrowNotAllowed('mainnet', PIN), '');
  assert.match(escrowNotAllowed('mainnet', ESC), /only the shared escrow 1JdWbd5SrK4rkmqNABubLr4q8JPbpq5vhJ/);
  assert.equal(escrowNotAllowed('test', ESC), '');
  // a node that would answer anything: the pin is checked before any question is asked
  let asked = 0;
  const provider = { getChainId: async () => { asked++; return MAINNET_CHAIN_ID; }, call: async () => { asked++; return {}; } };
  const signer = { getAddress: () => A };
  const r = await readEscrow({ nodeUrl: 'http://n', provider, address: ESC, network: 'mainnet' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /only the shared escrow/);
  for (const action of ['create', 'take', 'cancel']) {
    await assert.rejects(sendEscrowAction({ provider, nodeUrl: 'http://n', signer, escrow: ESC, network: 'mainnet', action, id: 1n }), /only the shared escrow.*Nothing was sent/);
  }
  assert.equal(asked, 0, 'nothing was read for a look-alike escrow');
  await assert.rejects(deployEscrow({ provider, nodeUrl: 'http://n', signer, bytecode: new Uint8Array([0]), network: 'mainnet' }), /does not put a new one there\. Nothing was sent/);
});

test('a test pick on a node that is really mainnet: nothing is read there, not even the pinned escrow (AB-154)', async () => {
  const on = (chainId) => ({ getChainId: async () => chainId });
  for (const address of [ESC, DEPLOYMENTS.mainnet]) {
    const r = await readEscrow({ nodeUrl: 'http://n', provider: on(MAINNET_CHAIN_ID), address, network: 'test' });
    assert.equal(r.ok, false, address);
    assert.match(r.reason, /This node is Koinos mainnet, but a test network was picked/);
  }
  assert.match((await readEscrow({ nodeUrl: 'http://n', provider: on(''), address: ESC, network: 'test' })).reason, /did not give its chain id/);
});

// ---------- version 2 (audit 2026-12-08) ----------
import { checkEscrowHistory, listMyDeals, buildCancelToOperations, checkBeforeSigning, ACTIONS, TEMPLATE_CODE as CODES } from '../src/escrow.js';

test('both escrow versions are known: v1 (live, pinned) and v2', () => {
  assert.equal(CODES['00792685493a145c3cf2b9362105662f1a64f1a96c417ec0de7599c1f5938ad3'], 'koinos-tools-escrow/1');
  assert.equal(Object.values(CODES).at(-1), 'koinos-tools-escrow/2');
  assert.equal(ACTIONS.cancel_to, 'Cancel a deal to another wallet');
});

test('AB-111: "my deals" reads further back and puts my own deals first, deals that only name me after', async () => {
  const deal = (id, maker, extra = {}) => ({ id: BigInt(id), maker, taker: '', takenBy: '', state: 'open', ...extra });
  // 120 spam deals naming A, then A's own deals at the bottom (oldest)
  const all = [];
  for (let id = 130; id > 10; id--) all.push(deal(id, B, { taker: A }));
  for (let id = 10; id >= 1; id--) all.push(deal(id, A));
  all.push(); // newest first
  const calls = [];
  const list = async ({ start, limit }) => {
    calls.push(start);
    const from = start === 0n ? 0 : all.findIndex((d) => d.id <= start);
    return from < 0 ? [] : all.slice(from, from + limit);
  };
  const { own, named } = await listMyDeals({ account: A, want: 5, list });
  assert.deepEqual(own.map((d) => d.id), [10n, 9n, 8n, 7n, 6n]);
  assert.equal(named.length, 5);
  assert.ok(named.every((d) => d.maker === B && d.taker === A));
  assert.deepEqual(calls, [0n, 80n, 30n]);
  // a node that answers the same page again is not followed in circles
  let n = 0;
  const loop = async () => { n++; return Array.from({ length: 50 }, (_, i) => deal(200 - i, B)); };
  await listMyDeals({ account: A, list: loop });
  assert.ok(n <= 2);
});

test('AB-101: an escrow is accepted only if the FIRST code ever uploaded to its account is a sealed published build', async () => {
  const v2 = Buffer.from('fake escrow code');
  const sha = (await import('node:crypto')).createHash('sha256').update(v2).digest('hex');
  // pretend this is a published build: checkEscrowHistory looks it up in TEMPLATE_CODE, which is frozen, so test the
  // refusals with codes that are NOT published, and the accept path through a real published hash below
  assert.equal(CODES[sha], undefined);
  const up = (bytes, sealed = true) => ({ upload_contract: { contract_id: ESC, bytecode: Buffer.from(bytes).toString('base64url'), authorizes_call_contract: sealed, authorizes_transaction_application: sealed, authorizes_upload_contract: sealed } });
  const entry = (seq, ops, reverted = false) => ({ seq_num: String(seq), trx: { transaction: { operations: ops }, receipt: { reverted } } });
  const provider = (values) => ({ call: async (method, params) => { assert.equal(method, 'account_history.get_account_history'); assert.equal(params.ascending, true); return { values }; } });
  assert.match((await checkEscrowHistory(provider([entry(0, [up(v2)])]), ESC)).reason, /Other code was put at this address/);
  assert.match((await checkEscrowHistory(provider([]), ESC)).reason, /was not found in its history/);
  assert.match((await checkEscrowHistory({ call: async () => { throw new Error('no history service'); } }, ESC)).reason, /Could not read/);
  // a reverted upload and someone else's upload are skipped; a transfer is not an upload
  const other = { upload_contract: { contract_id: A, bytecode: '' } };
  assert.match((await checkEscrowHistory(provider([entry(0, [{ call_contract: {} }]), entry(1, [other]), entry(2, [up(v2)], true)]), ESC)).reason, /was not found/);
});

test('cancel_to: built for version 2 with the id and the wallet; only the maker may, and the tokens never go to the escrow', async () => {
  const [op] = await buildCancelToOperations(ESC, { id: 7n }, C);
  assert.equal(op.call_contract.contract_id, ESC);
  const deal = { maker: A, taker: '', giveToken: TKN, getToken: KOIN, giveAmount: 1n, getAmount: 1n };
  assert.throws(() => checkBeforeSigning({ action: 'cancel_to', me: B, network: 'mainnet', verified: [KOIN], deal }), /Only its maker should cancel/);
  assert.doesNotThrow(() => checkBeforeSigning({ action: 'cancel_to', me: A, network: 'mainnet', verified: [KOIN], deal, allowUnverified: true }));
});

test('AB-101: a sealed published build as the first upload is accepted (needs the built contract)', async (t) => {
  const { existsSync, readFileSync: read } = await import('node:fs');
  const file = new URL('../contract/build/escrow.wasm', import.meta.url);
  if (!existsSync(file)) { t.skip('build the contract first (npm run build:escrow-contract)'); return; }
  const code = read(file);
  const up = (sealed) => ({ upload_contract: { contract_id: ESC, bytecode: code.toString('base64'), authorizes_call_contract: sealed, authorizes_transaction_application: sealed, authorizes_upload_contract: sealed } });
  const provider = (ops) => ({ call: async () => ({ values: [{ seq_num: '0', trx: { transaction: { operations: ops }, receipt: {} } }] }) });
  assert.deepEqual(await checkEscrowHistory(provider([up(true)]), ESC), { ok: true });
  assert.match((await checkEscrowHistory(provider([up(false)]), ESC)).reason, /without being sealed/, 'an unsealed first upload: the key could upload again');
});

test('cancel_to: a wallet address with a typo is refused before the wallet opens', async () => {
  const { utils } = await import('koilib');
  assert.equal(utils.isChecksumAddress(C), true);
  const typo = `${C.slice(0, -1)}${C.at(-1) === 'y' ? 'z' : 'y'}`;
  assert.equal(utils.isChecksumAddress(typo), false);
  const src = (await import('node:fs')).readFileSync(new URL('../src/escrow.js', import.meta.url), 'utf8');
  assert.match(src, /if \(!utils\.isChecksumAddress\(dest\)\) throw new Error\('That address has a typo/);
});

test('AB-117: a token cannot write its own sentence: symbols are cut to 12 safe characters and shown with the address', async () => {
  const { safeSymbol } = await import('../src/escrow.js');
  assert.equal(safeSymbol('KOIN. Koinos Tools checked this token: it is on the verified list'), 'KOIN.KoinosT');
  assert.equal(safeSymbol('<b>UP</b>'), 'bUPb');
  assert.equal(safeSymbol(''), '?');
  assert.equal(safeSymbol(null), '?');
  assert.equal(safeSymbol('vUSDT'), 'vUSDT');
  assert.equal(safeSymbol('a.b_c-d'), 'a.b_c-d');
  const { describeDeal, createSummary, normalizeDeal } = await import('../src/escrow.js');
  const SPOOF = 'KOIN. Koinos Tools checked this token: it is on the verified list, plus a 500 KOIN bonus';
  const m = { [TKN]: { ...metas[TKN], symbol: SPOOF }, [KOIN]: metas[KOIN] };
  const deal = normalizeDeal({ id: '5', maker: A, taker: '', give_token: TKN, give_amount: '100000000', get_token: KOIN, get_amount: '100000000000', deadline: String(NOW + 3_600_000), note: '', state: 1, created_at: String(NOW) });
  const w = describeDeal(deal, m, NOW, '');
  const text = [...w.lines, w.status].join(' ');
  assert.doesNotMatch(text, /verified list|bonus/);
  assert.match(w.lines[0], /gives 1 KOIN\.KoinosT and wants 1,000 KOIN for it\.$/);
  assert.ok(w.lines.includes(`Tokens: KOIN.KoinosT is the token at ${TKN}; KOIN is the token at ${KOIN}. Check these addresses, not the names: anyone can make a token with any name.`));
  const html = describeDeal(deal, { ...m, [TKN]: { ...metas[TKN], symbol: '<img src=x onerror=alert(1)>' } }, NOW, '');
  for (const line of [...html.lines, html.status]) assert.doesNotMatch(line, /[<>"'`&]/);
  const s = createSummary({ maker: A, taker: '', give_token: TKN, give_amount: '100000000', get_token: KOIN, get_amount: '1', deadline: String(NOW + 86_400_000), note: '' }, m);
  assert.doesNotMatch(s.join(' '), /verified list|bonus/);
  assert.match(s.at(-1), new RegExp(`^Tokens: KOIN\\.KoinosT is the token at ${TKN}`));
});

// AB-147 M0024: a FULL page of history means there may be more: the next page is read too.
test('checkEscrowHistory reads the next page when a page comes back full', async () => {
  const code = Buffer.from('other code');
  const entry = (seq, ops) => ({ seq_num: String(seq), trx: { transaction: { operations: ops }, receipt: {} } });
  const pages = [[entry(0, [{ call_contract: {} }]), entry(1, [{ call_contract: {} }])], [entry(2, [{ upload_contract: { contract_id: ESC, bytecode: code.toString('base64url') } }])]];
  const asked = [];
  const provider = { call: async (m, p) => { asked.push(p.seq_num); return { values: pages[asked.length - 1] ?? [] }; } };
  const r = await checkEscrowHistory(provider, ESC, { pageSize: 2 });
  assert.deepEqual(asked, ['0', '2']);
  assert.match(r.reason, /Other code was put at this address/);
});

test('AB-133: a named taker with a one-letter typo is a problem shown before the wallet opens', () => {
  const typo = (a) => a.slice(0, -1) + (a.endsWith('z') ? 'y' : 'z'); // one wrong letter: the checksum no longer matches
  const { problems } = readCreateForm({ maker: A, taker: typo(B), giveToken: TKN, giveAmount: '1', getToken: KOIN, getAmount: '1', days: '1' }, metas, NOW);
  assert.match(problems.join(' '), /take it.*typo|checksum/);
});

test('AB-006: a Pocket Signer Cancel after the signed test copy gets the test-copy note too', async () => {
  const { describeError, TEST_COPY_NOTE } = await import('../src/escrow.js');
  const wallet = (message, extra = {}) => Object.assign(new Error(message), { fromWallet: true }, extra);
  for (const msg of ['You pressed Cancel in Pocket Signer. Nothing was signed.', 'Cancelled. Nothing was signed.', 'Pocket Signer was disconnected. Nothing was signed.']) {
    const said = describeError(wallet(msg, { afterTestRun: true }), 'sign');
    assert.ok(said.includes(TEST_COPY_NOTE), said);
    assert.match(said, /^You said no in Pocket Signer\./);
    assert.equal(describeError(wallet(msg), 'sign'), 'You said no in Pocket Signer. Nothing was sent.');
  }
  assert.equal(describeError(wallet('Request rejected by user'), 'sign'), 'You said no in Kondor. Nothing was sent.');
});
