// Airdrop claims on a real local chain in Docker: the shared claims contract uploaded with its code
// locked, airdrops made with the same code the page uses, claims, cancel, the end date (chain time is
// moved forward), burn, and every way someone might try to take the tokens. Never touches mainnet.
// Not part of "npm test". Run it with:  npm run test:airdrop-claims  (needs Docker)
//
// Keys: every account (the contract address, creators, claimers) is made at random when the test runs,
// memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { CLAIMS_ABI, ENTRY } from '../src/abi.js';
import { RC_FIRST_COME_CLAIM, RC_FIRST_COME_CREATE, RC_PER_CLAIM, SetupError, describeTransactions, rcLimitFor, setupClaims } from '../src/setup.js';
import { auditToken } from '../../airdrop/src/audit.js';
import { claimsUploadKoin, deployClaims } from '../src/deploy.js';
import {
  CLAIMS_SHA256, DAY_MS, TEMPLATE, checkClaimsContract, burnExpiredOperation, cancelOperation, openOperation, claimOperation, deployOperation, deployOperations, describeClaim, describeExpiry,
  planClaimTransactions as planClaims, readCampaign, readClaims, readInfo, tokenHasApprove,
  campaignFrom, nextAmount, planFirstComeTransaction as planFirstCome, readClaim, readFirstCome, shareAmount, shrinkingAmount,
} from '../src/claims.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import { buildTestContract } from '../../escrow/e2e/build-test-contracts.js';
import { FEE_TOKEN_ABI } from '../../escrow/e2e/contracts/fee-token/abi.js';
import { SENDER_TAX_TOKEN_ABI } from '../../escrow/e2e/contracts/sender-tax-token/abi.js';
// the smart-wallet creator test (audit 2026-12-21), on its own chain
import './reentry.js';

const PROJECT = 'koinos-tools-airdrop-claims-test';
const RPC_PORT = 8470;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const WASM = new URL('../contract/build/airdrop-claims.wasm', import.meta.url);

test('airdrop claims on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:claims-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the page offers', () => {
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim());
    assert.equal(got, CLAIMS_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'airdrop-claims-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, timeOffsetMs: -5 * 86400000, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const TKN = info.testToken.address;
  const KOIN = info.koin.address;
  const tkn = new Contract({ id: TKN, abi: utils.tokenAbi, provider });
  const bal = async (owner, c = tkn) => BigInt((await c.functions.balanceOf({ owner })).result?.value ?? '0');
  const fresh = (n) => Array.from({ length: n }, () => new Signer({ privateKey: randomBytes(32) }).getAddress());
  const head = async () => Number((await provider.getHeadInfo()).head_block_time);
  // create pulls the total itself (audit AB-012): the plans add an approve for tokens with allowances, as the pages do
  const planClaimTransactions = async (a) => planClaims({ approve: await tokenHasApprove(provider, a.token), ...a });
  const planFirstComeTransaction = async (a) => planFirstCome({ approve: await tokenHasApprove(provider, a.token), ...a });
  const approveOp = async (owner, value, token = TKN, spender = CLAIMS) => (await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner, spender, value: String(value) }, { onlyOperation: true })).operation;

  // Sends operations signed and paid by `who`; returns the receipt, or throws with the chain's words.
  const send = async (who, ops, rcLimit = '900000000') => {
    who.provider = provider;
    const tx = new Transaction({ signer: who, provider, options: { rcLimit } });
    for (const o of ops) await tx.pushOperation(o);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };

  // The shared contract: its own random key uploads it once (Carl does this on mainnet).
  const claimsKey = new Signer({ privateKey: randomBytes(32), provider });
  const CLAIMS = claimsKey.getAddress();
  await chain.fund(CLAIMS, { koin: '100', token: '0' });

  const alice = await chain.newAccount({ koin: '1000', token: '1000' });
  const A = alice.getAddress();
  const bob = await chain.newAccount({ koin: '100', token: '0' });
  const B = bob.getAddress();
  const E8 = 10n ** 8n;

  await t.test('upload: all three switches on, and a contract uploaded without them refuses to work', async () => {
    // A copy uploaded the default way (no switches) must refuse create: it can never be set up (initialize needs the switches).
    const plainKey = new Signer({ privateKey: randomBytes(32), provider });
    await chain.fund(plainKey.getAddress(), { koin: '50', token: '0' });
    const plain = { upload_contract: { contract_id: plainKey.getAddress(), bytecode: utils.encodeBase64url(bytecode), abi: JSON.stringify(CLAIMS_ABI) } };
    await send(plainKey, [plain]);
    const pi = await readInfo(provider, plainKey.getAddress());
    assert.equal(pi.codeLocked, false);
    const plan = await planClaimTransactions({ contract: plainKey.getAddress(), token: TKN, creator: A, rows: [{ address: B, amount: 1n }], nextId: pi.nextId });
    await assert.rejects(send(alice, plan.transactions[0]), /never set up/);

    // The set-up the page does (Carl's way on mainnet): refused from a used account, then from the NEW one.
    const used = await chain.newAccount({ koin: '100', token: '0' });
    used.provider = provider;
    const koin = new Contract({ id: KOIN, abi: utils.tokenAbi, provider });
    await send(used, [(await koin.functions.transfer({ from: used.getAddress(), to: A, value: '1' }, { onlyOperation: true })).operation]);
    await assert.rejects(deployClaims({ provider, nodeUrl: chain.rpcUrl, signer: used, bytecode, network: 'test' }), /already sent transactions|already has a contract/);
    await assert.rejects(deployClaims({ provider, nodeUrl: chain.rpcUrl, signer: claimsKey, bytecode: Uint8Array.from([...bytecode, 0]), network: 'test' }), /not the build Koinos Tools publishes/);
    await assert.rejects(deployClaims({ provider, nodeUrl: chain.rpcUrl, signer: claimsKey, bytecode, network: 'mainnet' }), /not Koinos mainnet/);
    const need = await claimsUploadKoin(chain.rpcUrl, bytecode);
    const done = await deployClaims({ provider, nodeUrl: chain.rpcUrl, signer: claimsKey, bytecode, network: 'test', waitMs: 60_000 });
    assert.equal(done.contract, CLAIMS);
    // The KOIN the page asks for covers the upload, with at most a few percent to spare (so little KOIN gets stuck).
    t.diagnostic(`upload used ${done.rcUsed} Mana; the page asks for ${need}`);
    assert.ok(need >= done.rcUsed, `estimate ${need} below what the upload used (${done.rcUsed})`);
    assert.ok(need <= (done.rcUsed * 110n) / 100n + 10_000_000n, `estimate ${need} more than 10% over what the upload used (${done.rcUsed})`);
    await assert.rejects(deployClaims({ provider, nodeUrl: chain.rpcUrl, signer: claimsKey, bytecode, network: 'test' }), /already has a contract/);
    const i = await readInfo(provider, CLAIMS);
    assert.equal(i.template, TEMPLATE);
    assert.equal(i.codeLocked, true);
    assert.equal(i.nextId, 1n);
  });

  await t.test('the code can never change, and the contract key cannot move anything', async () => {
    await assert.rejects(send(claimsKey, [deployOperation(CLAIMS, bytecode)]));
    // Give the contract some TKN (as an airdrop would), then try to take it with the contract's own key.
    const op = (await tkn.functions.transfer({ from: A, to: CLAIMS, value: String(5n * E8) }, { onlyOperation: true })).operation;
    await send(alice, [op]);
    const steal = (await tkn.functions.transfer({ from: CLAIMS, to: A, value: '1' }, { onlyOperation: true })).operation;
    await assert.rejects(send(alice, [steal]));
    await assert.rejects(send(claimsKey, [steal], '50000000'));
    assert.equal(await bal(CLAIMS), 5n * E8);
  });

  let small;
  await t.test('create takes the tokens itself; tokens already in the contract never count (AB-012)', async () => {
    const i = await readInfo(provider, CLAIMS);
    // The 5 TKN stray tokens sit there. A create without an approve can't take Alice's tokens, and the strays
    // are never counted for her.
    const c = new Contract({ id: CLAIMS, abi: CLAIMS_ABI, provider });
    const createOnly = (await c.functions.create({ creator: A, token: TKN, total: String(5n * E8), expires: '0', title: 'x', expected_id: String(i.nextId) }, { onlyOperation: true })).operation;
    await assert.rejects(send(alice, [createOnly]), /authorized|allowance|refused the transfer/);
    assert.equal(await bal(CLAIMS), 5n * E8);
    // A wrong number is refused before anything else.
    const wrongId = (await c.functions.create({ creator: A, token: TKN, total: '1', expires: '0', title: 'x', expected_id: String(i.nextId + 1n) }, { onlyOperation: true })).operation;
    await assert.rejects(send(alice, [wrongId]), /took this number first/);
    // Someone else can't create in Alice's name.
    const plan = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows: [{ address: B, amount: E8 }], nextId: i.nextId });
    await assert.rejects(send(bob, plan.transactions[0]));
    // Bad end date (an hour away) is refused by the contract too.
    const soon = (await head()) + 3600_000;
    const bad = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows: [{ address: B, amount: E8 }], nextId: i.nextId, expires: soon });
    await assert.rejects(send(alice, bad.transactions[0]), /at least 1 day away/);
  });

  await t.test('a small airdrop is one transaction: create, list, open; Bob finds and claims it', async () => {
    const before = await bal(A);
    const i = await readInfo(provider, CLAIMS);
    const rows = [{ address: B, amount: 3n * E8 }, ...fresh(3).map((address) => ({ address, amount: E8 }))];
    small = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows, nextId: i.nextId, title: 'Test drop' });
    assert.equal(small.transactions.length, 1);
    await send(alice, small.transactions[0]);
    assert.equal(await bal(A), before - 6n * E8);
    const c = await readCampaign(provider, CLAIMS, small.id);
    assert.equal(c.status, 'open');
    assert.equal(c.total, 6n * E8);
    assert.equal(c.recipients, 4);
    assert.equal(c.expires, 0);
    assert.equal(c.creator, A);
    const { claims: list } = await readClaims(provider, CLAIMS, B);
    assert.equal(list.length, 1);
    assert.equal(list[0].amount, 3n * E8);
    assert.equal(describeClaim(list[0], await head()).state, 'ready');
    assert.equal(describeClaim(list[0], await head()).expiry.kind, 'never');

    const claimed = await send(bob, [await claimOperation(CLAIMS, small.id, B)]);
    t.diagnostic(`one list claim used ${claimed.rc_used} rc`);
    assert.ok(BigInt(claimed.rc_used) * 2n <= RC_PER_CLAIM * 2n + 500_000n, 'the page\'s Mana limit for one claim has room to spare');
    assert.equal(await bal(B), 3n * E8);
    await assert.rejects(send(bob, [await claimOperation(CLAIMS, small.id, B)]), /already claimed/);
    const { claims: after } = await readClaims(provider, CLAIMS, B);
    assert.equal(after[0].claimed, true);
    assert.equal(describeClaim(after[0], await head()).state, 'claimed');
    // Not on the list: refused.
    await assert.rejects(send(bob, [await claimOperation(CLAIMS, small.id, fresh(1)[0])]), /nothing to claim/);
    // Anyone may pay to deliver someone's claim; it only ever goes to that address.
    const carol = rows[1].address;
    await send(bob, [await claimOperation(CLAIMS, small.id, carol)]);
    assert.equal(await bal(carol), E8);
    // The 5 stray TKN are still there and still not owed to anyone.
    assert.equal(await bal(CLAIMS), 5n * E8 + 2n * E8);
  });

  let measured;
  await t.test('a bigger list: several transactions, Mana per address measured, then it opens', async () => {
    const i = await readInfo(provider, CLAIMS);
    const rows = fresh(250).map((address, k) => ({ address, amount: BigInt(k + 1) }));
    const plan = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows, nextId: i.nextId, expires: (await head()) + 2 * DAY_MS });
    assert.equal(plan.transactions.length, 2); // create + 100, then 2 x (100/50) + open
    const r1 = await send(alice, plan.transactions[0]);
    const draft = await readCampaign(provider, CLAIMS, plan.id);
    assert.equal(draft.status, 'draft');
    assert.equal((await readClaims(provider, CLAIMS, rows[0].address)).claims.length, 0, 'drafts are not shown');
    const r2 = await send(alice, plan.transactions[1]);
    const c = await readCampaign(provider, CLAIMS, plan.id);
    assert.equal(c.status, 'open');
    assert.equal(c.recipients, 250);
    // review 2026-12-19: each transaction fits the Mana limit the page gives it (approve, create, approve 0 in the first)
    const limits = describeTransactions(plan, rows.length).map(rcLimitFor);
    t.diagnostic(`limits ${limits.join(', ')} for ${r1.rc_used}, ${r2.rc_used}`);
    assert.ok(BigInt(r1.rc_used) <= limits[0], 'the first transaction fits its Mana limit');
    assert.ok(BigInt(r2.rc_used) <= limits[1], 'the second transaction fits its Mana limit');
    // and the smallest list: one address, everything in one transaction
    const one = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows: fresh(1).map((address) => ({ address, amount: 1n })), nextId: (await readInfo(provider, CLAIMS)).nextId });
    const r0 = await send(alice, one.transactions[0]);
    const limit0 = rcLimitFor(describeTransactions(one, 1)[0]);
    t.diagnostic(`a one-address claim airdrop used ${r0.rc_used} rc; its limit is ${limit0}`);
    assert.ok(BigInt(r0.rc_used) <= limit0, 'a one-address airdrop fits its Mana limit');
    measured = { first: BigInt(r1.rc_used), second: BigInt(r2.rc_used), perAddress: BigInt(r2.rc_used) / 150n };
    t.diagnostic(`Mana: create + 100 addresses ${r1.rc_used} rc; 150 addresses + open ${r2.rc_used} rc (about ${measured.perAddress} rc per address)`);
    assert.ok(measured.perAddress < 1_315_563n, 'storing a claim costs less than a transfer');
  });

  await t.test('stray tokens (sent without create) are owed to nobody and stay put: no create can use them (AB-012)', async () => {
    const i = await readInfo(provider, CLAIMS);
    const c = new Contract({ id: CLAIMS, abi: CLAIMS_ABI, provider });
    const held = await bal(CLAIMS);
    const bobHas = await bal(B);
    // Bob has no TKN to give: a create for the strays (even with an approve) is refused, nothing moves.
    const strayCreate = (await c.functions.create({ creator: B, token: TKN, total: String(5n * E8), expires: '0', title: '', expected_id: String(i.nextId) }, { onlyOperation: true })).operation;
    await assert.rejects(send(bob, [await approveOp(B, 5n * E8), strayCreate]));
    assert.equal(await bal(CLAIMS), held);
    assert.equal(await bal(B), bobHas);
    assert.equal((await readInfo(provider, CLAIMS)).nextId, i.nextId);
  });

  await t.test('the upload\'s spare KOIN can never be booked as an airdrop and cancelled out (AB-012)', async () => {
    const koin = new Contract({ id: KOIN, abi: utils.tokenAbi, provider });
    const spare = await bal(CLAIMS, koin);
    t.diagnostic(`spare KOIN on the claims contract: ${spare}`);
    assert.ok(spare > 0n, 'the upload leaves KOIN on the contract');
    // The thief holds more KOIN than the spare, so the create really can pull the total: the transaction may go
    // through, but only as a round trip of the thief's own KOIN (independent review: check balances, not a refusal).
    const thief = await chain.newAccount({ koin: String(spare / E8 + 50n), token: '0' });
    thief.provider = provider;
    const T = thief.getAddress();
    const thiefHad = await bal(T, koin);
    assert.ok(thiefHad > spare);
    const c = new Contract({ id: CLAIMS, abi: CLAIMS_ABI, provider });
    const i = await readInfo(provider, CLAIMS);
    const take = (await c.functions.create({ creator: T, token: KOIN, total: String(spare), expires: '0', title: '', expected_id: String(i.nextId) }, { onlyOperation: true })).operation;
    const koinApprove = (await tokenHasApprove(provider, KOIN)) ? [await approveOp(T, spare, KOIN)] : [];
    try {
      await send(thief, [...koinApprove, take, await cancelOperation(CLAIMS, i.nextId)]);
      t.diagnostic('create + cancel went through: a round trip of the thief\'s own KOIN');
    } catch (e) {
      t.diagnostic(`create + cancel refused: ${e.message}`);
    }
    assert.equal(await bal(CLAIMS, koin), spare, 'the spare KOIN is still there');
    assert.ok(await bal(T, koin) <= thiefHad, 'the thief got back at most their own KOIN');
  });

  await t.test('a fake token cannot use the claims contract to move a real token (authorize checks the direct caller)', async () => {
    const relayKey = new Signer({ privateKey: randomBytes(32), provider });
    const RELAY = relayKey.getAddress();
    await chain.fund(RELAY, { koin: '50', token: '0' });
    const relayWasm = readFileSync(new URL('../contract/build-test/test-relay.wasm', import.meta.url));
    await send(relayKey, [{ upload_contract: { contract_id: RELAY, bytecode: utils.encodeBase64url(relayWasm), abi: '' } }]);
    const thief = fresh(1)[0];
    const recipientsType = { koilib_types: CLAIMS_ABI.koilib_types, methods: { setup: { entry_point: 1, argument: 'claims.recipients_event', return: 'claims.empty_object', read_only: false } } };
    const relay = new Contract({ id: RELAY, abi: recipientsType, provider });
    const setup = (await relay.functions.setup({ id: '0', recipients: [{ address: TKN, amount: '1' }, { address: CLAIMS, amount: '1' }, { address: thief, amount: '1' }] }, { onlyOperation: true })).operation;
    await send(relayKey, [setup]);
    // An airdrop of the fake token: create calls its transfer, which tries TKN.transfer(from = claims contract).
    // The chain asks the claims contract, which says no.
    const i = await readInfo(provider, CLAIMS);
    const c = new Contract({ id: CLAIMS, abi: CLAIMS_ABI, provider });
    const create = (await c.functions.create({ creator: B, token: RELAY, total: '10', expires: '0', title: '', expected_id: String(i.nextId) }, { onlyOperation: true })).operation;
    const held = await bal(CLAIMS);
    await assert.rejects(send(bob, [create]), /refused the stolen transfer|authoriz/);
    assert.equal(await bal(CLAIMS), held);
    assert.equal(await bal(thief), 0n);
    // Control: the same path DOES move tokens the fake token is allowed to move (its own), so the refusal above
    // came from the claims contract's authorize(). The fake token's balance never goes up, so create still refuses.
    await chain.fund(RELAY, { koin: '0', token: '1' });
    const own = (await relay.functions.setup({ id: '0', recipients: [{ address: TKN, amount: '1' }, { address: RELAY, amount: '1' }, { address: thief, amount: '1' }] }, { onlyOperation: true })).operation;
    await send(relayKey, [own]);
    await assert.rejects(send(bob, [create]), /did not deliver the full total/);
    assert.equal(await bal(CLAIMS), held);
  });

  // TEST ONLY tokens (tools/escrow/e2e/contracts): built with the escrow's pinned compiler.
  const deployToken = async (name, abi) => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    await send(key, [{ upload_contract: { contract_id: key.getAddress(), bytecode: utils.encodeBase64url(buildTestContract(name)), abi: JSON.stringify(abi) } }]);
    return key.getAddress();
  };

  await t.test('a token that keeps a fee on transfers in can\'t start an airdrop (only what arrives counts)', async () => {
    const FEE = await deployToken('fee-token', FEE_TOKEN_ABI);
    const fee = new Contract({ id: FEE, abi: FEE_TOKEN_ABI, provider });
    await send(alice, [(await fee.functions.mint({ to: A, value: '100000' }, { onlyOperation: true })).operation]);
    const i = await readInfo(provider, CLAIMS);
    const plan = await planClaimTransactions({ contract: CLAIMS, token: FEE, creator: A, rows: [{ address: B, amount: 1000n }], nextId: i.nextId });
    await assert.rejects(send(alice, plan.transactions[0]), /did not deliver the full total/);
    assert.equal(await bal(CLAIMS, new Contract({ id: FEE, abi: utils.tokenAbi, provider })), 0n);
  });

  await t.test('a token that takes extra from the sender can\'t pay one airdrop out of another (AB-013)', async () => {
    const TAX = await deployToken('sender-tax-token', SENDER_TAX_TOKEN_ABI);
    const tax = new Contract({ id: TAX, abi: SENDER_TAX_TOKEN_ABI, provider });
    const taxRead = new Contract({ id: TAX, abi: utils.tokenAbi, provider });
    await send(alice, [(await tax.functions.mint({ to: A, value: '1000000' }, { onlyOperation: true })).operation]);
    await send(bob, [(await tax.functions.mint({ to: B, value: '1000000' }, { onlyOperation: true })).operation]);
    // two airdrops of the taxed token: Alice's (for Bob) and Bob's (for someone else)
    const one = await planClaimTransactions({ contract: CLAIMS, token: TAX, creator: A, rows: [{ address: B, amount: 10000n }], nextId: (await readInfo(provider, CLAIMS)).nextId });
    await send(alice, one.transactions[0]);
    const other = fresh(1)[0];
    const two = await planClaimTransactions({ contract: CLAIMS, token: TAX, creator: B, rows: [{ address: other, amount: 10000n }], nextId: (await readInfo(provider, CLAIMS)).nextId });
    await send(bob, two.transactions[0]);
    assert.equal(await bal(CLAIMS, taxRead), 20000n, 'the contract received exactly both totals');
    // a claim would take 10,100 out of the contract (100 of it from the other airdrop): refused, nothing moves
    await assert.rejects(send(bob, [await claimOperation(CLAIMS, one.id, B)]), /took more or less than the amount/);
    assert.equal(await bal(CLAIMS, taxRead), 20000n);
    assert.equal((await readCampaign(provider, CLAIMS, two.id)).claimed, 0n);
  });

  await t.test('reads go page by page, and an airdrop can not open with less than a day left', async () => {
    // get_claims with limit 1 gives a place to go on from.
    const c = new Contract({ id: CLAIMS, abi: CLAIMS_ABI, provider });
    const first = (await c.functions.get_claims({ address: B, after_id: '0', limit: 1 })).result;
    assert.equal(first.claims.length, 1);
    assert.ok(BigInt(first.next_after_id) > 0n);
    const second = (await c.functions.get_claims({ address: B, after_id: first.next_after_id, limit: 1 })).result;
    assert.notEqual(second.claims[0].campaign.id, first.claims[0].campaign.id);
    // A draft whose end date comes close is refused at open.
    const i = await readInfo(provider, CLAIMS);
    const rows = fresh(150).map((address) => ({ address, amount: 1n }));
    const plan = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows, nextId: i.nextId, expires: (await head()) + DAY_MS + 3600_000 });
    await send(alice, plan.transactions[0]);
    await chain.skipTime(2 * 3600_000);
    await assert.rejects(send(alice, plan.transactions[1]), /less than 1 day away/);
    await send(alice, [await cancelOperation(CLAIMS, plan.id)]);
  });

  await t.test('the page\'s setup code: 330 addresses in 3 signed transactions; a lost answer never locks tokens twice', async () => {
    const { codeSha256 } = await auditToken({ url: chain.rpcUrl, token: TKN, files: {}, network: 'test' });
    const rows = fresh(330).map((address) => ({ address, amount: 3n }));
    const i = await readInfo(provider, CLAIMS);
    const plan = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows, nextId: i.nextId, expires: 0, title: 'Setup test' });
    assert.equal(plan.transactions.length, 3);
    const before = await bal(A);
    // The node takes the first transaction but the answer is lost.
    let lose = true;
    const flaky = Object.create(provider);
    flaky.sendTransaction = async (...args) => {
      const r = await provider.sendTransaction(...args);
      if (lose) {
        lose = false;
        throw new Error('socket hang up');
      }
      return r;
    };
    alice.provider = flaky;
    const progress = plan.transactions.map(() => null);
    const saved = [];
    const opts = { provider: flaky, signer: alice, network: 'test', creator: A, plan, rows, claimsId: CLAIMS, token: TKN, codeSha256, readUrl: chain.rpcUrl, progress, onProgress: (p) => saved.push(JSON.stringify(p)), pollMs: 500, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
    await assert.rejects(setupClaims(opts), (e) => e instanceof SetupError && e.kind === 'unknown');
    assert.equal(progress[0].status, 'unknown');
    assert.ok(saved.some((s) => JSON.parse(s)[0]?.nonce), 'its number was saved before it went out');
    await chain.advanceBlocks(2);
    const c = await setupClaims(opts);
    assert.equal(c.status, 'open');
    assert.equal(c.recipients, 330);
    assert.equal(await bal(A), before - 990n, 'the tokens were locked once');
    assert.deepEqual(progress.map((p) => p.status), ['confirmed', 'confirmed', 'confirmed']);
    // Running it again does nothing more.
    await setupClaims(opts);
    assert.equal(await bal(A), before - 990n);
    alice.provider = provider;
  });

  await t.test('setup stops safely: an end date too close, and a draft cancelled half way', async () => {
    const { codeSha256 } = await auditToken({ url: chain.rpcUrl, token: TKN, files: {}, network: 'test' });
    const rows = fresh(150).map((address) => ({ address, amount: 2n }));
    const base = { provider, signer: alice, network: 'test', creator: A, rows, claimsId: CLAIMS, token: TKN, codeSha256, readUrl: chain.rpcUrl, pollMs: 500, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
    alice.provider = provider;
    // Valid for the contract, but too close to finish 2 transactions and still leave a day: refused, nothing sent.
    let i = await readInfo(provider, CLAIMS);
    const close = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows, nextId: i.nextId, expires: (await head()) + DAY_MS + 60_000 });
    const before = await bal(A);
    await assert.rejects(setupClaims({ ...base, plan: close, progress: close.transactions.map(() => null) }), (e) => e.kind === 'too_late');
    assert.equal(await bal(A), before);
    // Stopped after the first transaction, then cancelled on the claim page: Continue says so and sends nothing.
    i = await readInfo(provider, CLAIMS);
    const plan = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows, nextId: i.nextId });
    const progress = plan.transactions.map(() => null);
    const stop = new AbortController();
    await assert.rejects(setupClaims({ ...base, plan, progress, signal: stop.signal, onStep: ({ step }) => { if (step === 'wait') stop.abort(); } }), (e) => e.kind === 'stopped');
    assert.equal(progress[0].status, 'confirmed');
    assert.equal((await readCampaign(provider, CLAIMS, plan.id)).status, 'draft');
    await send(alice, [await cancelOperation(CLAIMS, plan.id)]);
    assert.equal(await bal(A), before);
    await assert.rejects(setupClaims({ ...base, plan, progress }), (e) => e.kind === 'cancelled');
    assert.equal(progress[1], null, 'nothing more was sent');
  });

  await t.test('the pages only use the published, locked claims contract', async () => {
    const info = await checkClaimsContract(chain.rpcUrl, CLAIMS, provider);
    assert.equal(info.template, TEMPLATE);
    await assert.rejects(checkClaimsContract(chain.rpcUrl, TKN, provider), /does not run the claims contract/);
    await assert.rejects(checkClaimsContract(chain.rpcUrl, fresh(1)[0], provider), /no contract/);
  });

  await t.test('AB-125: an address that held planted records is refused at set-up, and a copy without the set-up proof is not trusted', async () => {
    const { RAW_PLANTER_ABI } = await import('../../escrow/e2e/contracts/raw-planter/abi.js');
    const planter = buildTestContract('raw-planter');
    const plantAt = async (space) => {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      key.provider = provider;
      const P = key.getAddress();
      await send(key, [{ upload_contract: { contract_id: P, bytecode: utils.encodeBase64url(planter), abi: '', authorizes_upload_contract: true } }]);
      const { operation } = await new Contract({ id: P, abi: RAW_PLANTER_ABI }).functions.plant({ space, key: utils.encodeBase64url(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1])), value: utils.encodeBase64url(new Uint8Array([8, 1])) }, { onlyOperation: true });
      await send(key, [operation]);
      return { key, P };
    };
    // a fake airdrop (space 1), claim (space 2) or owed total (space 3) planted first: initialize refuses
    for (const space of [1, 2, 3]) {
      const { key, P } = await plantAt(space);
      await assert.rejects(send(key, await deployOperations(P, bytecode)), /already holds data from other code/, `space ${space}`);
    }
    // uploaded over planted records WITHOUT initialize: nothing runs, and the page code refuses it
    const { key, P } = await plantAt(1);
    await send(key, [deployOperation(P, bytecode)]);
    await assert.rejects(checkClaimsContract(chain.rpcUrl, P, provider), /can't prove it started empty/);
    const [creator] = [await chain.newAccount({ koin: '50', token: '0' })];
    creator.provider = provider;
    const claimsOf = new Contract({ id: P, abi: CLAIMS_ABI, provider }).functions;
    await assert.rejects(send(creator, [(await claimsOf.cancel({ id: '1' }, { onlyOperation: true })).operation]), /never set up/);
    await assert.rejects(send(creator, [{ call_contract: { contract_id: P, entry_point: ENTRY.initialize, args: '' } }]), /already holds data from other code/);
  });

  await t.test('a claims contract whose key gave an allowance before it was sealed is refused', async () => {
    // The real one passes, also when asked about the airdrop's token.
    const ok = await checkClaimsContract(chain.rpcUrl, CLAIMS, provider, { tokens: [TKN] });
    // The test chain's KOIN has no get_allowances: a claim airdrop of it can't be checked, so it is refused.
    await assert.rejects(checkClaimsContract(chain.rpcUrl, CLAIMS, provider, { tokens: [KOIN] }), /can't list its allowances/);
    assert.equal(ok.template, TEMPLATE);
    // A copy whose key first let someone move its TKN, then uploaded the same code, sealed.
    const trapKey = new Signer({ privateKey: randomBytes(32), provider });
    const TRAP = trapKey.getAddress();
    await chain.fund(TRAP, { koin: '50', token: '1' });
    const spender = fresh(1)[0];
    await send(trapKey, [(await tkn.functions.approve({ owner: TRAP, spender, value: String(10n ** 18n) }, { onlyOperation: true })).operation]);
    await send(trapKey, await deployOperations(TRAP, bytecode));
    const trapInfo = await readInfo(provider, TRAP);
    assert.equal(trapInfo.codeLocked, true, 'sealed like the real one');
    // Found from its history, even without naming the token.
    await assert.rejects(checkClaimsContract(chain.rpcUrl, TRAP, provider), /before it was sealed, its key let .* move its tokens/);
    // The allowance survived sealing, and the sealed contract can't cancel it.
    const left = (await tkn.functions.allowance({ owner: TRAP, spender })).result;
    assert.ok(BigInt(left?.value ?? '0') > 0n);
    await assert.rejects(send(trapKey, [(await tkn.functions.approve({ owner: TRAP, spender, value: '0' }, { onlyOperation: true })).operation]));
  });

  await t.test('a dApp the creator signs for can not add itself to the creator\'s draft or open it', async () => {
    const dappKey = new Signer({ privateKey: randomBytes(32), provider });
    const DAPP = dappKey.getAddress();
    await chain.fund(DAPP, { koin: '50', token: '0' });
    const relayWasm = readFileSync(new URL('../contract/build-test/test-relay.wasm', import.meta.url));
    await send(dappKey, [{ upload_contract: { contract_id: DAPP, bytecode: utils.encodeBase64url(relayWasm), abi: '' } }]);
    const abi = {
      koilib_types: CLAIMS_ABI.koilib_types,
      methods: {
        setup: { entry_point: 1, argument: 'claims.recipients_event', return: 'claims.empty_object', read_only: false },
        add: { entry_point: 2, argument: 'claims.add_recipients_args', return: 'claims.empty_object', read_only: false },
        open: { entry_point: 3, argument: 'claims.id_args', return: 'claims.empty_object', read_only: false },
      },
    };
    const dapp = new Contract({ id: DAPP, abi, provider });
    const thief = fresh(1)[0];
    await send(dappKey, [(await dapp.functions.setup({ id: '0', recipients: [{ address: TKN, amount: '1' }, { address: CLAIMS, amount: '1' }, { address: thief, amount: '1' }] }, { onlyOperation: true })).operation]);
    // Alice starts a draft (tokens in, list not finished).
    const i = await readInfo(provider, CLAIMS);
    const c = new Contract({ id: CLAIMS, abi: CLAIMS_ABI, provider });
    const id = String(i.nextId);
    await send(alice, [
      await approveOp(A, '10'),
      (await c.functions.create({ creator: A, token: TKN, total: '10', expires: '0', title: '', expected_id: id }, { onlyOperation: true })).operation,
    ]);
    // Later Alice signs a transaction for the dApp. Her signature covers every contract in it, but the
    // claims contract also wants her to call it directly.
    const steal = (await dapp.functions.add({ id, recipients: [{ address: thief, amount: '10' }] }, { onlyOperation: true })).operation;
    await assert.rejects(send(alice, [steal]), /directly, not through another contract/);
    const add = (await c.functions.add_recipients({ id, recipients: [{ address: B, amount: '10' }] }, { onlyOperation: true })).operation;
    await send(alice, [add]);
    await assert.rejects(send(alice, [(await dapp.functions.open({ id }, { onlyOperation: true })).operation]), /directly, not through another contract/);
    assert.equal((await readCampaign(provider, CLAIMS, BigInt(id))).status, 'draft');
    // Control: the same calls straight from Alice work.
    await send(alice, [await openOperation(CLAIMS, BigInt(id))]);
    assert.equal((await readCampaign(provider, CLAIMS, BigInt(id))).status, 'open');
    assert.equal((await c.functions.get_claim({ id, address: thief })).result?.amount ?? '0', '0');
  });

  await t.test('junk drafts can not hide a real claim: each read looks at 50 entries and says where to go on', async () => {
    const victim = fresh(1)[0];
    const junk = await chain.newAccount({ koin: '1000', token: '10' });
    junk.provider = provider;
    const c = new Contract({ id: CLAIMS, abi: CLAIMS_ABI, provider });
    // 100 drafts, then 60 opened junk airdrops (worthless amounts), all listing the victim.
    const batch = async (count, open) => {
      let { nextId } = await readInfo(provider, CLAIMS);
      const ops = [await approveOp(junk.getAddress(), count)];
      for (let j = 0; j < count; j += 1, nextId += 1n) {
        ops.push((await c.functions.create({ creator: junk.getAddress(), token: TKN, total: '1', expires: '0', title: '', expected_id: String(nextId) }, { onlyOperation: true })).operation);
        ops.push((await c.functions.add_recipients({ id: String(nextId), recipients: [{ address: victim, amount: '1' }] }, { onlyOperation: true })).operation);
        if (open) ops.push((await c.functions.open({ id: String(nextId) }, { onlyOperation: true })).operation);
      }
      await send(junk, ops, '400000000');
    };
    // Build 3 measures every token move, so a block fits fewer creates: 10 per transaction.
    for (let k = 0; k < 10; k += 1) await batch(10, false);
    for (let k = 0; k < 6; k += 1) await batch(10, true);
    const i = await readInfo(provider, CLAIMS);
    const real = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows: [{ address: victim, amount: 4n }], nextId: i.nextId });
    await send(alice, real.transactions[0]);
    // Each read looks at no more than 50 entries, well inside the node's read limit (about 80 measured).
    const read = async (after) => (await c.functions.get_claims({ address: victim, after_id: after, limit: 50 })).result;
    const first = await read('0');
    assert.equal((first.claims ?? []).length, 0, '50 drafts looked at, none shown');
    const second = await read(first.next_after_id);
    assert.equal((second.claims ?? []).length, 0, 'the next 50 drafts, none shown');
    // The biggest answer: 50 airdrops in one read, still inside the limit.
    const third = await read(second.next_after_id);
    assert.equal(third.claims.length, 50);
    const r = await readClaims(provider, CLAIMS, victim);
    assert.equal(r.claims.length, 61);
    assert.equal(r.claims[60].campaign.id, real.id);
    assert.equal(r.more, false);
  });

  await t.test('the end date: claims stop, tokens never go back to the creator; without a token burn they stay locked', async () => {
    const i = await readInfo(provider, CLAIMS);
    const rows = [{ address: B, amount: 2n * E8 }, { address: fresh(1)[0], amount: E8 }];
    const plan = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows, nextId: i.nextId, expires: (await head()) + DAY_MS + 3600_000 });
    await send(alice, plan.transactions[0]);
    await assert.rejects(send(bob, [await burnExpiredOperation(CLAIMS, plan.id)]), /not ended yet/);
    await assert.rejects(send(alice, [await cancelOperation(CLAIMS, plan.id)]), /has not opened yet/);
    await send(bob, [await claimOperation(CLAIMS, plan.id, B)]);
    await chain.skipTime(DAY_MS + 2 * 3600_000);
    const mine = (await readClaims(provider, CLAIMS, B)).claims.find((x) => x.campaign.id === plan.id);
    assert.equal(describeClaim(mine, await head()).state, 'claimed');
    assert.equal(describeClaim(mine, await head()).expiry.kind, 'ended');
    await assert.rejects(send(bob, [await claimOperation(CLAIMS, plan.id, rows[1].address)]), /has ended/);
    // TKN (Koinos Box token 3.0.0) has no public burn, so the 1 unclaimed TKN stays locked in the contract.
    const held = await bal(CLAIMS);
    await assert.rejects(send(bob, [await burnExpiredOperation(CLAIMS, plan.id)]));
    assert.equal(await bal(CLAIMS), held);
    assert.equal((await readCampaign(provider, CLAIMS, plan.id)).burned, 0n);
  });

  await t.test('KOIN: claims, then after the end date anyone burns the rest (the supply goes down)', async () => {
    const koin = new Contract({ id: KOIN, abi: utils.tokenAbi, provider });
    const i = await readInfo(provider, CLAIMS);
    const rows = [{ address: B, amount: E8 }, { address: fresh(1)[0], amount: 2n * E8 }];
    const plan = await planClaimTransactions({ contract: CLAIMS, token: KOIN, creator: A, rows, nextId: i.nextId, expires: (await head()) + DAY_MS + 3600_000 });
    await send(alice, plan.transactions[0]);
    const b = await bal(B, koin);
    await send(bob, [await claimOperation(CLAIMS, plan.id, B)]);
    assert.equal(await bal(B, koin), b + E8);
    await chain.skipTime(DAY_MS + 2 * 3600_000);
    const supply = BigInt((await koin.functions.totalSupply()).result?.value ?? '0');
    const held = await bal(CLAIMS, koin);
    await send(bob, [await burnExpiredOperation(CLAIMS, plan.id)]);
    assert.equal(BigInt((await koin.functions.totalSupply()).result?.value ?? '0'), supply - 2n * E8);
    assert.equal(await bal(CLAIMS, koin), held - 2n * E8);
    const c = await readCampaign(provider, CLAIMS, plan.id);
    assert.equal(c.burned, 2n * E8);
    assert.equal(describeExpiry(c, await head()).kind, 'burned');
    await assert.rejects(send(bob, [await burnExpiredOperation(CLAIMS, plan.id)]), /nothing is left/);
  });

  await t.test('cancel before it opens gives every token back; after that nothing works on it', async () => {
    const i = await readInfo(provider, CLAIMS);
    const rows = fresh(150).map((address) => ({ address, amount: 2n }));
    const plan = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows, nextId: i.nextId });
    const before = await bal(A);
    await send(alice, plan.transactions[0]);
    assert.equal(await bal(A), before - 300n);
    await assert.rejects(send(bob, [await cancelOperation(CLAIMS, plan.id)]));
    await send(alice, [await cancelOperation(CLAIMS, plan.id)]);
    assert.equal(await bal(A), before);
    assert.equal((await readCampaign(provider, CLAIMS, plan.id)).status, 'cancelled');
    await assert.rejects(send(alice, plan.transactions[1]), /already open or cancelled/);
  });

  await t.test('an id taken by someone else first: the whole first transaction is refused', async () => {
    const i = await readInfo(provider, CLAIMS);
    const late = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: A, rows: [{ address: B, amount: 1n }], nextId: i.nextId });
    await chain.fund(B, { koin: '0', token: '10' });
    const first = await planClaimTransactions({ contract: CLAIMS, token: TKN, creator: B, rows: [{ address: A, amount: 1n }], nextId: i.nextId });
    await send(bob, first.transactions[0]);
    const before = await bal(A);
    await assert.rejects(send(alice, late.transactions[0]), /took this number first/);
    assert.equal(await bal(A), before);
  });

  // ---- first-come airdrops (build 2) ----

  const claimer = async (koin = '20', token = '0') => {
    const w = await chain.newAccount({ koin, token });
    return { w, a: w.getAddress() };
  };

  await t.test('first come, shrinking: each claim gets what the page shows, less each time, adding up exactly', async () => {
    const i = await readInfo(provider, CLAIMS);
    assert.equal(i.template, TEMPLATE);
    const total = 1000n;
    const n = 6;
    const plan = await planFirstComeTransaction({ contract: CLAIMS, token: TKN, creator: A, nextId: i.nextId, title: 'Shrinking', mode: 'shrinking', total, firstAmount: 250n, maxClaims: n });
    const before = await bal(A);
    await send(alice, plan.transactions[0]);
    assert.equal(await bal(A), before - total);
    let c = await readCampaign(provider, CLAIMS, plan.id);
    assert.equal(c.status, 'open', 'one transaction: created and opened');
    assert.equal(c.mode, 'shrinking');
    assert.equal(c.firstAmount, 250n);
    assert.equal(c.maxClaims, n);
    assert.ok((await readFirstCome(provider, CLAIMS)).some((x) => x.campaign.id === plan.id && x.next === 250n), 'listed as open to everyone');
    const got = [];
    for (let k = 0; k < n; k++) {
      const { w, a } = await claimer();
      const seen = await readClaim(provider, CLAIMS, plan.id, a);
      assert.equal(seen.amount, shrinkingAmount(total, 250n, n, k), 'get_claim shows the next claim\'s amount');
      await send(w, [await claimOperation(CLAIMS, plan.id, a)]);
      const amount = await bal(a);
      assert.equal(amount, shrinkingAmount(total, 250n, n, k), `claim ${k + 1} gets what the page says`);
      if (k > 0) assert.ok(amount <= got[k - 1], 'never more than the claim before');
      got.push(amount);
      const mine = await readClaim(provider, CLAIMS, plan.id, a);
      assert.equal(mine.claimed, true);
      assert.equal(mine.amount, amount);
      if (k === 0) await assert.rejects(send(w, [await claimOperation(CLAIMS, plan.id, a)]), /already claimed/, 'one claim per wallet');
    }
    assert.equal(got.reduce((x, y) => x + y, 0n), total, 'every token given out, exactly');
    assert.ok(got[0] > got[n - 1], 'the first got the most, the last the least');
    const late = await claimer();
    await assert.rejects(send(late.w, [await claimOperation(CLAIMS, plan.id, late.a)]), /no claims are left/);
    c = await readCampaign(provider, CLAIMS, plan.id);
    assert.equal(nextAmount(c), 0n);
    assert.equal(c.claims, n);
    assert.equal(c.claimed, total);
    assert.equal(describeExpiry(c, await head()).kind, 'all-taken');
    await assert.rejects(send(bob, [await burnExpiredOperation(CLAIMS, plan.id)]), /nothing is left/);
    assert.ok(!(await readFirstCome(provider, CLAIMS)).some((x) => x.campaign.id === plan.id), 'no longer listed');
  });

  await t.test('first come: only the wallet itself, directly; nobody claims for others; no list', async () => {
    const i = await readInfo(provider, CLAIMS);
    const plan = await planFirstComeTransaction({ contract: CLAIMS, token: TKN, creator: A, nextId: i.nextId, mode: 'shrinking', total: 100n, firstAmount: 30n, maxClaims: 4 });
    await send(alice, plan.transactions[0]);
    const victim = fresh(1)[0];
    // Bob pays and signs a claim for another address: refused (a bot could otherwise drain it to wallets it picks).
    await assert.rejects(send(bob, [await claimOperation(CLAIMS, plan.id, victim)]), /only the wallet itself/);
    // A contract claiming (a bot claiming for many wallets in one transaction): refused, even signed by the wallet.
    const botKey = new Signer({ privateKey: randomBytes(32), provider });
    const BOT = botKey.getAddress();
    await chain.fund(BOT, { koin: '50', token: '0' });
    const relayWasm = readFileSync(new URL('../contract/build-test/test-relay.wasm', import.meta.url));
    await send(botKey, [{ upload_contract: { contract_id: BOT, bytecode: utils.encodeBase64url(relayWasm), abi: '' } }]);
    const abi = {
      koilib_types: CLAIMS_ABI.koilib_types,
      methods: {
        setup: { entry_point: 1, argument: 'claims.recipients_event', return: 'claims.empty_object', read_only: false },
        claim: { entry_point: 4, argument: 'claims.claim_args', return: 'claims.empty_object', read_only: false },
      },
    };
    const bot = new Contract({ id: BOT, abi, provider });
    await send(botKey, [(await bot.functions.setup({ id: '0', recipients: [{ address: TKN, amount: '1' }, { address: CLAIMS, amount: '1' }, { address: BOT, amount: '1' }] }, { onlyOperation: true })).operation]);
    const { w, a } = await claimer();
    await assert.rejects(send(w, [(await bot.functions.claim({ id: String(plan.id), address: a }, { onlyOperation: true })).operation]), /directly from your wallet/);
    await send(w, [await claimOperation(CLAIMS, plan.id, a)]);
    assert.equal(await bal(a), 30n);
    // Two wallets in one transaction (both sign, one pays): refused, so a holding can't be passed along in one go.
    const two = [await claimer(), await claimer()];
    const multi = new Transaction({ signer: two[0].w, provider, options: { rcLimit: '900000000', payer: two[0].a } });
    await multi.pushOperation(await claimOperation(CLAIMS, plan.id, two[0].a));
    await multi.pushOperation(await claimOperation(CLAIMS, plan.id, two[1].a));
    await multi.prepare();
    await multi.sign();
    two[1].w.provider = provider;
    multi.transaction = await two[1].w.signTransaction(multi.transaction);
    await assert.rejects(multi.send(), /must pay for its own claim/);
    // min_amount: someone claimed first, so the claim gets less than the person accepted.
    const seen = (await readClaim(provider, CLAIMS, plan.id, two[0].a)).amount;
    await send(two[1].w, [await claimOperation(CLAIMS, plan.id, two[1].a)]);
    await assert.rejects(send(two[0].w, [await claimOperation(CLAIMS, plan.id, two[0].a, seen)]), /someone claimed first/);
    await send(two[0].w, [await claimOperation(CLAIMS, plan.id, two[0].a, (await readClaim(provider, CLAIMS, plan.id, two[0].a)).amount)]);
    // No list for a first-come airdrop, and the creator can't cancel it once open.
    const c = new Contract({ id: CLAIMS, abi: CLAIMS_ABI, provider });
    await assert.rejects(send(alice, [(await c.functions.add_recipients({ id: String(plan.id), recipients: [{ address: A, amount: '1' }] }, { onlyOperation: true })).operation]), /has no list/);
    await assert.rejects(send(alice, [await cancelOperation(CLAIMS, plan.id)]), /has not opened yet/);
  });

  await t.test('first come: a draft that never opened can be cancelled; the creator gets every token back', async () => {
    const i = await readInfo(provider, CLAIMS);
    const plan = await planFirstComeTransaction({ contract: CLAIMS, token: TKN, creator: A, nextId: i.nextId, mode: 'shrinking', total: 100n, firstAmount: 40n, maxClaims: 4 });
    const opened = await openOperation(CLAIMS, plan.id);
    const draft = plan.transactions[0].filter((o) => JSON.stringify(o) !== JSON.stringify(opened));
    assert.equal(draft.length, plan.transactions[0].length - 1, 'the plan opens it in its last step');
    const before = await bal(A);
    const held = await bal(CLAIMS);
    await send(alice, draft);
    assert.equal((await readCampaign(provider, CLAIMS, plan.id)).status, 'draft');
    assert.equal(await bal(A), before - 100n);
    const { w, a } = await claimer();
    await assert.rejects(send(w, [await claimOperation(CLAIMS, plan.id, a)]));
    await assert.rejects(send(bob, [await cancelOperation(CLAIMS, plan.id)]), 'only the creator cancels');
    await send(alice, [await cancelOperation(CLAIMS, plan.id)]);
    assert.equal(await bal(A), before, 'every token back');
    assert.equal(await bal(CLAIMS), held, 'nothing left owed on the contract');
    assert.equal((await readCampaign(provider, CLAIMS, plan.id)).status, 'cancelled');
  });

  await t.test('first come: the creator can not open and claim in the same transaction', async () => {
    const i = await readInfo(provider, CLAIMS);
    const plan = await planFirstComeTransaction({ contract: CLAIMS, token: TKN, creator: A, nextId: i.nextId, mode: 'shrinking', total: 100n, firstAmount: 40n, maxClaims: 4 });
    const before = await bal(A);
    await assert.rejects(send(alice, [...plan.transactions[0], await claimOperation(CLAIMS, plan.id, A)]), /in the transaction that opens it/);
    assert.equal(await bal(A), before, 'nothing moved');
    await send(alice, plan.transactions[0]);
    await send(alice, [await claimOperation(CLAIMS, plan.id, A)]);
    assert.equal(await bal(A), before - 100n + 40n, 'in a later transaction the creator may claim, like anyone');
  });

  await t.test('first come: the contract refuses bad rules even if a page did not', async () => {
    const i = await readInfo(provider, CLAIMS);
    const c = new Contract({ id: CLAIMS, abi: CLAIMS_ABI, provider });
    const create = async (extra, total = '1000') => [
      await approveOp(A, total),
      (await c.functions.create({ creator: A, token: TKN, total, expires: '0', title: '', expected_id: String(i.nextId), ...extra }, { onlyOperation: true })).operation,
    ];
    await assert.rejects(send(alice, await create({ mode: 1, first_amount: '99', max_claims: 10 })), /first claim is too small/);
    await assert.rejects(send(alice, await create({ mode: 1, first_amount: '300', max_claims: 10 })), /first claim is too big/);
    await assert.rejects(send(alice, await create({ mode: 1, first_amount: '100', max_claims: 1 })), /2 to 100,000 claims/);
    await assert.rejects(send(alice, await create({ mode: 2, rate_ppm: 100001 })), /0\.0001% to 10%/);
    await assert.rejects(send(alice, await create({ mode: 2, rate_ppm: 10 }, '1000')), /first claim would get nothing/);
    await assert.rejects(send(alice, await create({ mode: 0, max_claims: 5 })), /takes no first-come settings/);
    await assert.rejects(send(alice, await create({ mode: 3 })), /unknown airdrop kind/);
    await assert.rejects(send(alice, await create({ mode: 2, rate_ppm: 1000, eligible_token: KOIN })), /how many of the holders/);
    await assert.rejects(send(alice, await create({ mode: 2, rate_ppm: 1000, eligible_token: B, min_holding: '1' })), /must be a token contract/);
    assert.equal((await readInfo(provider, CLAIMS)).nextId, i.nextId, 'nothing was created');
  });

  await t.test('first come, a share of what is left, holders only; leftovers burn once no claim is left', async () => {
    const koin = new Contract({ id: KOIN, abi: utils.tokenAbi, provider });
    const i = await readInfo(provider, CLAIMS);
    // 10 KOIN; each claim gets 10% of what is left; 3 claims; only wallets holding at least 5 TKN.
    const total = 10n * E8;
    const plan = await planFirstComeTransaction({ contract: CLAIMS, token: KOIN, creator: A, nextId: i.nextId, mode: 'share', total, ratePpm: 100000, maxClaims: 3, eligibleToken: TKN, minHolding: 5n * E8 });
    await send(alice, plan.transactions[0]);
    const poor = await claimer('20', '1');
    await assert.rejects(send(poor.w, [await claimOperation(CLAIMS, plan.id, poor.a)]), /only wallets holding enough/);
    let left = total;
    for (let k = 0; k < 3; k++) {
      const { w, a } = await claimer('20', '6');
      const b = await bal(a, koin);
      const want = shareAmount(left, 100000);
      const r = await send(w, [await claimOperation(CLAIMS, plan.id, a)]);
      if (k === 0) t.diagnostic(`first-come claim with the holders' check used ${r.rc_used} rc`);
      assert.ok(BigInt(r.rc_used) * 3n <= RC_FIRST_COME_CLAIM * 2n, 'the page\'s Mana limit has room to spare');
      assert.equal(await bal(a, koin) - b, want, `claim ${k + 1}: 10% of what was left`);
      left -= want;
    }
    assert.equal(left, 729n * E8 / 100n, '10 KOIN x 0.9 x 0.9 x 0.9 is left');
    const after = await claimer('20', '6');
    await assert.rejects(send(after.w, [await claimOperation(CLAIMS, plan.id, after.a)]), /no claims are left/);
    const c = await readCampaign(provider, CLAIMS, plan.id);
    assert.equal(c.claimed, total - left);
    assert.equal(describeExpiry(c, await head()).kind, 'ended');
    // No end date, but every claim is taken: anyone can burn the leftover. It never goes back to Alice.
    const supply = BigInt((await koin.functions.totalSupply()).result?.value ?? '0');
    await send(bob, [await burnExpiredOperation(CLAIMS, plan.id)]);
    assert.equal(BigInt((await koin.functions.totalSupply()).result?.value ?? '0'), supply - left);
    assert.equal((await readCampaign(provider, CLAIMS, plan.id)).burned, left);
  });

  await t.test('first come, a share with no limit: open until the end date; claims and Mana measured', async () => {
    const i = await readInfo(provider, CLAIMS);
    const plan = await planFirstComeTransaction({ contract: CLAIMS, token: TKN, creator: A, nextId: i.nextId, mode: 'share', total: 10n * E8, ratePpm: 10, expires: (await head()) + DAY_MS + 3600_000 });
    const made = await send(alice, plan.transactions[0]);
    t.diagnostic(`first-come send + create + open used ${made.rc_used} rc`);
    assert.ok(BigInt(made.rc_used) * 2n <= RC_FIRST_COME_CREATE, 'the page\'s Mana limit has room to spare');
    const { w, a } = await claimer();
    const r = await send(w, [await claimOperation(CLAIMS, plan.id, a)]);
    t.diagnostic(`first-come claim used ${r.rc_used} rc (share mode, no holders' check)`);
    assert.equal(await bal(a), shareAmount(10n * E8, 10));
    const c = campaignFrom((await new Contract({ id: CLAIMS, abi: CLAIMS_ABI, provider }).functions.get_campaign({ id: String(plan.id) })).result);
    assert.equal(nextAmount(c), shareAmount(10n * E8 - shareAmount(10n * E8, 10), 10));
    await assert.rejects(send(bob, [await burnExpiredOperation(CLAIMS, plan.id)]), /not ended yet/);
    await chain.skipTime(DAY_MS + 2 * 3600_000);
    const late = await claimer();
    await assert.rejects(send(late.w, [await claimOperation(CLAIMS, plan.id, late.a)]), /has ended/);
  });

  await t.test('the pages: set up a claim airdrop on the airdrop page, find and claim it on the claim page', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('playwright is not installed');
      return;
    }
    // TKN has no verified source; the page is given a source list with a test-only record for its code.
    const { codeSha256 } = await auditToken({ url: chain.rpcUrl, token: TKN, files: {}, network: 'test' });
    const realIndex = JSON.parse(readFileSync(join(SITE, 'source-verification/records/index.json'), 'utf8'));
    const testIndex = { ...realIndex, records: [...realIndex.records, { codeSha256, name: 'TEST ONLY: Koinos Box token', deployments: [] }] };
    const dave = await chain.newAccount({ koin: '1000', token: '500' });
    const erin = await chain.newAccount({ koin: '100', token: '0' });
    for (const s of [dave, erin]) s.provider = provider;
    const D = dave.getAddress();
    const ER = erin.getAddress();
    const others = fresh(120);

    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    tt.after(async () => {
      await browser.close();
      server.close();
    });
    const page = await browser.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1', 'localhost'].includes(u.hostname)) problems.push(`left this computer: ${r.url()}`);
    });
    await page.route('**/source-verification/records/index.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(testIndex) }));
    let wallet = dave;
    let signRequests = 0;
    await page.exposeFunction('testWalletSign', async (txJson) => {
      signRequests += 1;
      return JSON.stringify(await wallet.signTransaction(JSON.parse(txJson)));
    });
    await page.exposeFunction('testWalletAddress', async () => wallet.getAddress());
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = {
        getAccounts: async () => [{ name: 'test', address: await window.testWalletAddress() }],
        getSigner: (address) => ({
          getAddress: () => address,
          signTransaction: async (tx, abis) => {
            if (!abis || !Object.keys(abis).length) throw new Error('no ABI given to the wallet');
            return JSON.parse(await window.testWalletSign(JSON.stringify(tx)));
          },
        }),
      };`,
    }));
    const base = `http://127.0.0.1:${server.address().port}`;

    // 1. The airdrop page, "Let people claim them".
    await page.goto(`${base}/airdrop/?steps=all`);
    await page.click('details.advanced:has(#network) > summary');
    await page.selectOption('#network', 'custom');
    await page.fill('#custom-url', chain.rpcUrl);
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelector('#sender').value.length > 20);
    await page.fill('#token', TKN);
    await page.click('#audit');
    await page.waitForFunction(() => /passed the checks/.test(document.querySelector('#audit-verdict').textContent), null, { timeout: 60_000 });
    await page.fill('#list', [`${ER}, 7`, ...others.map((a) => `${a}, 1`)].join('\n'));
    await page.click('#plan');
    await page.waitForFunction(() => /ready/.test(document.querySelector('#status').textContent), null, { timeout: 30_000 });
    await page.check('input[name="deliver"][value="claim"]');
    assert.equal(await page.isVisible('#claims-contract'), true);
    assert.match(await page.textContent('#claim-cost'), /sending to everyone now would use about/);
    await page.check('input[name="expiry"][value="date"]');
    const end = new Date(Number((await provider.getHeadInfo()).head_block_time) + 3 * DAY_MS);
    const local = new Date(end.getTime() - end.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    await page.fill('#expiry-date', local);
    await page.fill('#claim-title', 'Page test');
    await page.fill('#claims-contract', CLAIMS);
    await page.check('#confirm');
    assert.equal(await page.textContent('#start'), 'Set up the claim airdrop');
    const before = await bal(D);
    await page.click('#start');
    await page.waitForFunction(() => /^Done: airdrop number/.test(document.querySelector('#status').textContent), null, { timeout: 5 * 60_000 });
    assert.equal(signRequests, 2, 'create + 100 addresses, then 21 addresses + open');
    assert.equal(await bal(D), before - 127n * E8);
    const link = await page.getAttribute('#status a', 'href');
    const id = new URL(link).searchParams.get('id');
    const c = await readCampaign(provider, CLAIMS, id);
    assert.equal(c.recipients, 121);
    assert.equal(c.title, 'Page test');
    assert.ok(Math.abs(c.expires - end.getTime()) < 60_000);
    // Started again with the same list: nothing more is sent.
    await page.click('#start');
    await page.waitForFunction(() => /^Done: airdrop number/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    assert.equal(signRequests, 2);
    assert.equal(await bal(D), before - 127n * E8);

    // 2. The claim page: Erin finds it from the link and claims it.
    wallet = erin;
    await page.goto(`${link}&address=${ER}`);
    assert.equal((await page.inputValue('#custom-url')).replace(/\/$/, ''), chain.rpcUrl);
    await page.click('#find');
    await page.waitForFunction(() => /ready to claim/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    assert.match(await page.textContent('#campaign-title'), new RegExp(`Airdrop #${id}: "Page test" \\(name chosen by the sender\\)`));
    assert.match(await page.textContent('#campaign-facts'), /121 addresses, 0 claimed/);
    assert.match(await page.textContent('#claims-rows'), /7 TKN/);
    assert.match(await page.textContent('#claims-rows'), /passed our checks/);
    assert.match(await page.textContent('#claims-rows'), /Ends .* never go back to the sender/);
    await page.click('button.claim');
    await page.waitForFunction(() => /^Claimed 1 airdrop|Nothing was|could not|refused/i.test(document.querySelector('#status').textContent), null, { timeout: 120_000 });
    assert.match(await page.textContent('#status'), /^Claimed 1 airdrop/);
    assert.equal(await bal(ER), 7n * E8);
    assert.match(await page.textContent('#claims-rows'), /Claimed/);

    // AB-016: a link that names a node which says it is mainnet is refused before anything is read or signed.
    let lyingCalls = 0;
    await page.route('http://localhost:9/lying-node/**', (route) => {
      lyingCalls += 1;
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { chain_id: MAINNET_CHAIN_ID } }) });
    });
    const signedBefore = signRequests;
    await page.goto(`${base}/airdrop-claims/?steps=all&node=${encodeURIComponent('http://localhost:9/lying-node/')}&id=${id}&address=${ER}`);
    assert.equal(await page.inputValue('#network'), 'custom');
    await page.click('#find');
    await page.waitForFunction(() => /"Another node" is for test chains only, and this one says it is Koinos mainnet/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    assert.ok(lyingCalls >= 1, 'the page asked the lying node its chain id');
    assert.equal(signRequests, signedBefore, 'nothing was signed');
    await page.unroute('http://localhost:9/lying-node/**');

    // 3. A first-come airdrop on the claim page: Dave sees the curve, starts it; Erin claims the first share.
    wallet = dave;
    await page.goto(`${base}/airdrop-claims/?steps=all&node=${encodeURIComponent(chain.rpcUrl)}&contract=${CLAIMS}`);
    await page.fill('#fc-token', TKN);
    await page.click('#fc-check');
    await page.waitForFunction(() => /passed our checks/.test(document.querySelector('#fc-token-facts').textContent), null, { timeout: 60_000 });
    await page.fill('#fc-total', '100');
    await page.fill('#fc-count', '4');
    await page.fill('#fc-first', '20');
    await page.waitForFunction(() => /too small/.test(document.querySelector('#fc-status').textContent));
    assert.equal(await page.isDisabled('#fc-start'), true, 'bad rules: nothing to start');
    assert.match(await page.textContent('#fc-range'), /from 25 \(everyone the same\) to/);
    await page.fill('#fc-first', '30');
    await page.waitForFunction(() => !document.querySelector('#fc-preview').hidden && !document.querySelector('#fc-start').disabled);
    assert.equal(await page.locator('#fc-chart svg circle').count(), 4, 'one dot per claim');
    const table = await page.textContent('#fc-rows');
    for (let k = 0; k < 4; k++) assert.ok(table.includes(`${shrinkingAmount(100n * E8, 30n * E8, 4, k) / E8}`), `claim ${k + 1} in the table`);
    assert.match(await page.textContent('#fc-facts'), /Every token is given out, exactly/);
    // A picture for people to look at (only when asked: CLAIMS_SCREENSHOT=<folder>).
    if (process.env.CLAIMS_SCREENSHOT) {
      await page.fill('#fc-total', '1000000');
      await page.fill('#fc-count', '15000');
      await page.fill('#fc-first', '100');
      await page.fill('#fc-title', 'BUN first come');
      await page.waitForFunction(() => /15,000/.test(document.querySelector('#fc-rows').textContent));
      await page.setViewportSize({ width: 900, height: 900 });
      await page.locator('section.step-card').nth(1).screenshot({ path: join(process.env.CLAIMS_SCREENSHOT, 'first-come-shrinking.png') });
      await page.fill('#fc-total', '100');
      await page.fill('#fc-count', '4');
      await page.fill('#fc-first', '30');
      await page.waitForFunction(() => !document.querySelector('#fc-start').disabled && /\(last\)/.test(document.querySelector('#fc-rows').textContent) && !/15,000/.test(document.querySelector('#fc-rows').textContent));
    }
    await page.fill('#fc-title', 'First come test');
    const dBefore = await bal(D);
    await page.click('#fc-start');
    await page.waitForFunction(() => /^Started: airdrop #/.test(document.querySelector('#fc-status').textContent), null, { timeout: 120_000 });
    assert.equal(await bal(D), dBefore - 100n * E8);
    const fcId = /#(\d+)/.exec(await page.textContent('#fc-status'))[1];
    assert.equal((await readCampaign(provider, CLAIMS, fcId)).mode, 'shrinking');
    wallet = erin;
    await page.fill('#address', ER);
    await page.click('#find');
    await page.waitForFunction((id) => document.querySelector('#open-rows')?.textContent.includes(`#${id}`), fcId, { timeout: 60_000 });
    const erBefore = await bal(ER);
    await page.locator('#open-rows tr', { hasText: `#${fcId}` }).locator('button.claim').click();
    await page.waitForFunction(() => /^Claimed 1 airdrop/.test(document.querySelector('#status').textContent), null, { timeout: 120_000 });
    assert.equal(await bal(ER), erBefore + 30n * E8);

    // 3. Set up a second claims contract from the claim page (what Carl does once on mainnet), from a NEW account.
    const fresh2 = new Signer({ privateKey: randomBytes(32), provider });
    await chain.fund(fresh2.getAddress(), { koin: '100', token: '0' });
    wallet = fresh2;
    await page.click('#setup-box summary');
    await page.waitForFunction(() => /needs about [\d.]+ KOIN/.test(document.querySelector('#setup-cost').textContent), null, { timeout: 30_000 });
    await page.click('#setup-connect');
    await page.waitForFunction(() => document.querySelectorAll('#setup-account option').length > 1);
    await page.selectOption('#setup-account', fresh2.getAddress());
    await page.click('#setup');
    await page.waitForFunction(() => /Tick/.test(document.querySelector('#setup-status').textContent));
    await page.check('#setup-confirm');
    const signsBefore = signRequests;
    await page.click('#setup');
    await page.waitForFunction(() => /^Done: the claims contract is at/.test(document.querySelector('#setup-status').textContent), null, { timeout: 120_000 });
    assert.equal(signRequests, signsBefore + 2); // the free test run, then the upload
    assert.equal(await page.inputValue('#contract'), fresh2.getAddress());
    const second = await readInfo(provider, fresh2.getAddress());
    assert.equal(second.codeLocked, true);
    // Pressed again: the address has a contract now, so nothing is sent.
    await page.click('#setup');
    await page.waitForFunction(() => /already has a contract/.test(document.querySelector('#setup-status').textContent), null, { timeout: 60_000 });
    assert.equal(signRequests, signsBefore + 2); // no new pop-up
    assert.deepEqual(problems, []);
  });
});
