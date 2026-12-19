// The page's helpers: building the planned transactions, checking input, plain words for end dates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Signer } from 'koilib';
import { CLAIMS_ABI, ENTRY } from '../src/abi.js';
import {
  ClaimsError, DAY_MS, LIMITS, checkExpiry, checkRows, checkTitle, claimOperation, deployOperation, describeClaim, describeExpiry,
  planClaimTransactions,
} from '../src/claims.js';
import { describeTransactions, manaEstimate, rcLimitFor, verifySetupTransaction } from '../src/setup.js';

const addr = () => new Signer({ privateKey: randomBytes(32) }).getAddress();
const CLAIMS = addr();
const TOKEN = addr();
const ME = addr();
const rows = (n, amount = 5n) => Array.from({ length: n }, () => ({ address: addr(), amount }));

test('a small list is one transaction: approve, create (it pulls the total: AB-012), approve 0, the list, open', async () => {
  const p = await planClaimTransactions({ contract: CLAIMS, token: TOKEN, creator: ME, rows: rows(3), nextId: 7n, title: 'Hi', approve: true });
  assert.equal(p.total, 15n);
  assert.equal(p.id, 7n);
  assert.equal(p.transactions.length, 1);
  const [approve, create, reset, add, open] = p.transactions[0];
  assert.equal(approve.call_contract.contract_id, TOKEN);
  assert.equal(approve.call_contract.entry_point, 0x74e21680);
  const { Serializer } = await import('koilib');
  const { TOKEN_APPROVE_ABI } = await import('../../escrow/src/escrow.js');
  const ap = await new Serializer(TOKEN_APPROVE_ABI.koilib_types).deserialize(approve.call_contract.args, 'kcs4.approve_args');
  assert.deepEqual([ap.owner, ap.spender, ap.value], [ME, CLAIMS, '15']);
  // audit 2026-12-19: no allowance is left behind for later code, whatever the token spent
  assert.equal(reset.call_contract.contract_id, TOKEN);
  const zero = await new Serializer(TOKEN_APPROVE_ABI.koilib_types).deserialize(reset.call_contract.args, 'kcs4.approve_args');
  assert.deepEqual([zero.owner, zero.spender, zero.value], [ME, CLAIMS, '0']);
  // never a transfer to the claims contract: create pulls the tokens itself
  const plain = await planClaimTransactions({ contract: CLAIMS, token: TOKEN, creator: ME, rows: rows(3), nextId: 7n });
  assert.ok(plain.transactions.flat().every((o) => o.call_contract.contract_id === CLAIMS));
  assert.equal(create.call_contract.entry_point, ENTRY.create);
  const createArgs = await new (await import('koilib')).Serializer(CLAIMS_ABI.koilib_types).deserialize(create.call_contract.args, 'claims.create_args');
  assert.equal(createArgs.expected_id, '7', 'create must get exactly the planned number');
  assert.equal(add.call_contract.entry_point, ENTRY.add_recipients);
  assert.equal(open.call_contract.entry_point, ENTRY.open);
  for (const op of [create, add, open]) assert.equal(op.call_contract.contract_id, CLAIMS);
});

test('a long list: 100 addresses per call, at most 2 calls per later transaction, open in the last', async () => {
  const p = await planClaimTransactions({ contract: CLAIMS, token: TOKEN, creator: ME, rows: rows(501), nextId: 1n });
  // create+100 | 200 | 200 | 1 + open
  assert.deepEqual(p.transactions.map((t) => t.length), [2, 2, 2, 2]);
  const info = describeTransactions(p, 501);
  assert.deepEqual(info.map((i) => i.addresses), [100, 200, 200, 1]);
  assert.deepEqual(info.map((i) => i.open), [false, false, false, true]);
  assert.ok(info[0].create && !info[1].create);
  assert.equal(info.reduce((s, i) => s + i.addresses, 0), 501);
});

test('bad input is refused before the wallet opens', async () => {
  const base = { contract: CLAIMS, token: TOKEN, creator: ME, nextId: 1n };
  await assert.rejects(planClaimTransactions({ ...base, rows: [] }), ClaimsError);
  const dup = rows(1);
  await assert.rejects(planClaimTransactions({ ...base, rows: [...dup, ...dup] }), /twice/);
  await assert.rejects(planClaimTransactions({ ...base, rows: [{ address: addr(), amount: 0n }] }), /more than 0/);
  await assert.rejects(planClaimTransactions({ ...base, rows: [{ address: 'nope', amount: 1n }] }), /Not a Koinos address/);
  await assert.rejects(planClaimTransactions({ ...base, rows: rows(1), nextId: 0n }), /next airdrop number/);
  await assert.rejects(planClaimTransactions({ ...base, rows: rows(1), token: CLAIMS }), /must not be the claims contract/);
  await assert.rejects(planClaimTransactions({ ...base, rows: [{ address: CLAIMS, amount: 1n }] }), /claims contract/);
  assert.throws(() => checkTitle('x'.repeat(61)), /at most 60/);
  assert.throws(() => checkTitle('héllo'), /plain letters/);
  assert.equal(checkRows(rows(2, 3n)), 6n);
});

test('end dates: never, or between 1 day and 10 years from the chain\'s time', () => {
  const now = 1_800_000_000_000;
  assert.equal(checkExpiry(0, now), 0);
  assert.throws(() => checkExpiry(now + 3600_000, now), /must be at least/);
  assert.throws(() => checkExpiry(now + DAY_MS, now), /must be at least/);
  assert.equal(checkExpiry(now + 2 * DAY_MS, now), now + 2 * DAY_MS);
  assert.throws(() => checkExpiry(now + LIMITS.maxExpiryMs, now), /less than 10 years/);
  assert.throws(() => checkExpiry(-5, now), /not a date/);
});

test('plain words: never ends, ends on a date, ended (locked or burned)', () => {
  const now = Date.UTC(2027, 0, 1);
  const c = { expires: 0, burned: 0n, status: 'open' };
  assert.equal(describeExpiry(c, now).kind, 'never');
  assert.match(describeExpiry(c, now).text, /claimable forever/);
  const later = { ...c, expires: now + 2 * DAY_MS };
  assert.equal(describeExpiry(later, now).kind, 'ends');
  assert.match(describeExpiry(later, now).text, /never go back to the sender/);
  assert.equal(describeExpiry(later, now + 3 * DAY_MS).kind, 'ended');
  assert.match(describeExpiry(later, now + 3 * DAY_MS).text, /rules never move the unclaimed tokens again/);
  assert.equal(describeExpiry({ ...later, status: 'draft' }, now).kind, 'draft');
  assert.match(describeExpiry({ ...later, status: 'draft' }, now).text, /can still cancel/);
  assert.equal(describeExpiry({ ...later, status: 'cancelled' }, now).kind, 'cancelled');
  assert.equal(describeExpiry({ ...later, burned: 5n }, now + 3 * DAY_MS).kind, 'burned');
  const claim = (over) => describeClaim({ campaign: { ...later, ...over }, amount: 1n, claimed: false }, now).state;
  assert.equal(claim({}), 'ready');
  assert.equal(claim({ status: 'cancelled' }), 'cancelled');
  assert.equal(claim({ status: 'draft' }), 'not-open');
  assert.equal(describeClaim({ campaign: later, amount: 1n, claimed: false }, now + 3 * DAY_MS).state, 'ended');
  assert.equal(describeClaim({ campaign: later, amount: 1n, claimed: true }, now + 3 * DAY_MS).state, 'claimed');
});

test('the upload turns on all three switches (so the code lock works) and carries the built-in ABI', () => {
  const op = deployOperation(CLAIMS, new Uint8Array([0, 97, 115, 109]));
  const u = op.upload_contract;
  assert.equal(u.contract_id, CLAIMS);
  assert.equal(u.authorizes_call_contract, true);
  assert.equal(u.authorizes_transaction_application, true);
  assert.equal(u.authorizes_upload_contract, true);
  assert.ok(JSON.parse(u.abi).methods.claim);
});

test('Mana: storing a claim costs far less than a transfer; limits have a margin', () => {
  const e = manaEstimate(1000);
  assert.ok(e.claims * 10n < e.send);
  assert.ok(rcLimitFor({ create: true, addresses: 100, open: true }) > 10_200_000n);
});

test('the wallet must sign exactly the planned operations, for this payer and chain', async () => {
  const p = await planClaimTransactions({ contract: CLAIMS, token: TOKEN, creator: ME, rows: rows(2), nextId: 1n });
  const ops = p.transactions[0];
  const header = { chain_id: 'test', rc_limit: '10', nonce: 'KAE=', payer: ME, operation_merkle_root: 'x' };
  const tx = { header: { ...header }, operations: JSON.parse(JSON.stringify(ops)) };
  verifySetupTransaction(tx, ops, { creator: ME, chainId: 'test', network: 'test', header });
  assert.throws(() => verifySetupTransaction({ ...tx, header: { ...header, payer: addr() } }, ops, { creator: ME, chainId: 'test', network: 'test', header }), /another account pays/);
  assert.throws(() => verifySetupTransaction({ ...tx, header: { ...header, rc_limit: '99' } }, ops, { creator: ME, chainId: 'test', network: 'test', header }), /rc_limit changed/);
  const changed = JSON.parse(JSON.stringify(ops));
  changed[0].call_contract.contract_id = addr();
  assert.throws(() => verifySetupTransaction({ ...tx, operations: changed }, ops, { creator: ME, chainId: 'test', network: 'test', header }), /not the planned ones/);
  assert.throws(() => verifySetupTransaction({ ...tx, operations: ops.slice(1) }, ops, { creator: ME, chainId: 'test', network: 'test', header }), /not the planned ones/);
  const claimOp = await claimOperation(CLAIMS, 3, ME);
  assert.equal(claimOp.call_contract.entry_point, ENTRY.claim);
});

test('end dates leave time for the setup: about 2 minutes per transaction plus an hour, on top of 1 day', async () => {
  const { checkExpiry: check, earliestExpiry, transactionCount } = await import('../src/claims.js');
  const now = 1_800_000_000_000;
  assert.equal(transactionCount(1), 1);
  assert.equal(transactionCount(100), 1);
  assert.equal(transactionCount(101), 2);
  assert.equal(transactionCount(501), 4);
  for (const n of [1, 3, 101, 330, 501, 10000]) {
    const p = await planClaimTransactions({ contract: CLAIMS, token: TOKEN, creator: ME, rows: rows(n), nextId: 1n });
    assert.equal(p.transactions.length, transactionCount(n), `${n} addresses`);
  }
  const big = transactionCount(10000);
  assert.throws(() => check(now + DAY_MS + 61 * 60_000, now, big), /must be at least/);
  assert.equal(check(earliestExpiry(now, big), now, big), earliestExpiry(now, big));
});

test('readClaims follows the contract\'s cursor, page by page, and says when there are more', async () => {
  const { Serializer } = await import('koilib');
  const { readClaims } = await import('../src/claims.js');
  const ser = new Serializer(CLAIMS_ABI.koilib_types);
  const me = addr();
  // 7 pages: the first two only skip junk (no claims), then claims, then the end.
  const pages = [[[], 300], [[], 600], [[601, 602], 700], [[701], 800], [[801], 900], [[901], 1000], [[1001], 0]];
  const asked = [];
  const provider = {
    async readContract(op) {
      const args = await ser.deserialize(op.args, 'claims.get_claims_args');
      asked.push(args.after_id ?? '0');
      const [ids, next] = pages[asked.length - 1];
      const claims = ids.map((id) => ({ campaign: { id: String(id), status: 1, creator: ME, token: TOKEN, total: '5' }, amount: '5' }));
      return { result: utils64(await ser.serialize({ claims, next_after_id: String(next) }, 'claims.claim_list')) };
    },
  };
  const all = await readClaims(provider, CLAIMS, me);
  assert.deepEqual(all.claims.map((c) => Number(c.campaign.id)), [601, 602, 701, 801, 901, 1001]);
  assert.equal(all.more, false);
  assert.deepEqual(asked, ['0', '300', '600', '700', '800', '900', '1000']);
  asked.length = 0;
  const some = await readClaims(provider, CLAIMS, me, { max: 3 });
  assert.equal(some.more, true);
  assert.equal(some.next, '800');
  assert.deepEqual(some.claims.map((c) => Number(c.campaign.id)), [601, 602, 701]);
});

test('readClaims looks at fewer entries per read when a node says the read was too big', async () => {
  const { Serializer } = await import('koilib');
  const { readClaims, MAX_SCAN } = await import('../src/claims.js');
  const ser = new Serializer(CLAIMS_ABI.koilib_types);
  const scans = [];
  const provider = {
    async readContract(op) {
      const args = await ser.deserialize(op.args, 'claims.get_claims_args');
      scans.push(args.max_scan);
      if (args.max_scan > 12) throw new Error('compute bandwidth limit exceeded');
      return { result: utils64(await ser.serialize({ claims: [], next_after_id: '0' }, 'claims.claim_list')) };
    },
  };
  await readClaims(provider, CLAIMS, addr());
  assert.equal(MAX_SCAN, 50);
  assert.deepEqual(scans, [50, 25, 12]);
  // Other errors are not hidden, and it gives up below the smallest read.
  const failing = { async readContract() { throw new Error('node is down'); } };
  await assert.rejects(readClaims(failing, CLAIMS, addr()), /node is down/);
  let n = 0;
  const tooBig = { async readContract() { n += 1; throw new Error('compute bandwidth limit exceeded'); } };
  await assert.rejects(readClaims(tooBig, CLAIMS, addr()), /compute bandwidth/);
  assert.equal(n, 5, '50, 25, 12, 6, 5 then stop');
});

function utils64(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

test('tokenHasApprove: only the token refusing means "no approve"; a busy or unreachable node is an error, never a guess', async () => {
  const { tokenHasApprove } = await import('../src/claims.js');
  const { Signer } = await import('koilib');
  const T = new Signer({ privateKey: crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
  const answering = (fn) => ({ readContract: fn });
  assert.equal(await tokenHasApprove(answering(async () => ({ result: '' })), T), true);
  assert.equal(await tokenHasApprove(answering(async () => { throw new Error('unknown entry point'); }), T), false);
  for (const e of [new TypeError('Failed to fetch'), new Error('fetch failed'), new Error('request timed out'), new Error('HTTP 503'), new Error('getaddrinfo ENOTFOUND node')]) {
    await assert.rejects(tokenHasApprove(answering(async () => { throw e; }), T), /node did not answer\). Nothing was sent/, e.message);
  }
});

test('AB-146: a claims list whose total or one amount passes u64 is refused before anything is built', async () => {
  const { checkRows } = await import('../src/claims.js');
  const a = new Signer({ privateKey: randomBytes(32).toString('hex') }).getAddress();
  const b = new Signer({ privateKey: randomBytes(32).toString('hex') }).getAddress();
  const U64 = 2n ** 64n - 1n;
  assert.equal(checkRows([{ address: a, amount: U64 }]), U64);
  assert.throws(() => checkRows([{ address: a, amount: U64 }, { address: b, amount: 2n }]), /together are more/);
  assert.throws(() => checkRows([{ address: a, amount: U64 + 1n }]), /more than a Koinos token can hold/);
});
