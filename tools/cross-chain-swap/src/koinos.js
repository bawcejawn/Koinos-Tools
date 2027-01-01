// The Koinos side of a cross-chain swap: read locks, and build, check and send lock / claim / refund, signed in
// the person's own Kondor wallet. This file never sees a private key. Browser and Node.js.
// Reuses the escrow's checked send (network check, dry run for Mana, what the wallet signed = what was built).

import { Contract, utils } from 'koilib';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import {
  ADDRESS, TOKEN_APPROVE_ABI, chainNow, checkNetwork, readTokenMeta, sha256Hex, signAndSend,
} from '../../escrow/src/escrow.js';
import { assertNoAllowances, checkSetupAccount } from '../../allowances/src/sealed.js';
import { ENTRY, HTLC_ABI } from './abi.js';
import { FEE_HTLC_ABI } from './fee-abi.js';
import { CHAINS, assertCanLock, assertListedContract, isTestKey } from './chains.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { getMana } from '../../koilib-fixes/src/index.js';
import { refundTimeProblem } from './finality.js';

// The Mana limit of a claim: the payer's free Mana, at most CLAIM_RC_LIMIT, at least CLAIM_RC_MIN. A claim uses far
// less than CLAIM_RC_MIN (e2e/swap.e2e.js checks it on a local chain); only the Mana used is spent.
export const CLAIM_RC_LIMIT = 30_000_000n;
export const CLAIM_RC_MIN = 8_000_000n; // raised from 5,000,000 when AB-115 added the receiver's balance reads (a claim used ~2,000,000)

const TEST_CHAIN = Object.freeze({ network: 'test', key: 'koinos-local', label: 'Koinos test chain', tokens: {} });

export const TEMPLATE = 'koinos-tools-htlc/3';
// SHA-256 of every Koinos lock contract build this repo published. The newest equals contract/wasm.sha256.
export const TEMPLATE_CODE = Object.freeze({
  // version 3 (audit 2026-12-11): a sender locks with a hashlock only once (AB-149). It keeps every fix of version 2
  // (lock numbers it handed out, AB-101; busy lock keyed by the transaction, AB-113; refund_to and the received
  // amount, AB-115; claim_to, AB-136). Versions 1 and 2 were never deployed and are not accepted.
  '7dbb7614a677e1cfc0512f2e876a3d5f4fbf0bbd8f93358e2cedd8ae415a2ee9': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);

// A Few Pools audit, 2026-12-15 (AFP ids AB-114, AB-186). A Few Pools' own sealed Koinos lock (afp-htlc/1) is this
// contract plus a fee kept at the claim (lock field 15) and fee settings fixed at upload (info field 4: fee_to,
// fee_bps at most 15, per-token caps). Its build fingerprint goes into TEMPLATE_CODE in a reviewed PR once A Few
// Pools publishes it; until then no contract reads as it.
export const FEE_TEMPLATES = Object.freeze({ 'afp-htlc/1': true });
export const MAX_FEE_BPS = 15;
// AB-114: the lock contracts a NEW lock may go into on Koinos mainnet. Koinos Tools' own koinos-tools-htlc/3 has no
// fee and stays held there (A Few Pools runs the mainnet swaps, with its fee); test chains take every published
// build. Claims and refunds are never refused by this, so coins already locked can always be finished.
export const MAINNET_TEMPLATES = Object.freeze(['afp-htlc/1']);
const feeTemplate = (t) => Object.hasOwn(FEE_TEMPLATES, String(t));
// the builds in force: TEMPLATE_CODE, or more only for tests with the test-only key (AB-120)
const codesOf = (rules) => (isTestKey(rules?.testOnly) && rules?.templateCode ? { ...TEMPLATE_CODE, ...rules.templateCode } : TEMPLATE_CODE);

const htlcContract = (address, provider) => new Contract({ id: address, abi: HTLC_ABI, provider });
// reads: the fee lock's ABI is this repo's plus fixed fields, so it reads both (a missing field reads 0 or empty)
const readHtlc = (address, provider) => new Contract({ id: address, abi: FEE_HTLC_ABI, provider });
const clone = (x) => JSON.parse(JSON.stringify(x));
const hex = (v) => String(v ?? '').toLowerCase().replace(/^0x/, '');

// fee settings lists compared whatever their order
const capsKey = (caps) => JSON.stringify(caps.map((c) => `${c?.token}:${c?.cap}`).sort());
const tokensKey = (tokens) => JSON.stringify(tokens.map(String).sort());

/**
 * Checks the address is a Koinos lock contract this repo published, deployed so nobody can change it.
 * fees: { feeTo, feeBps, caps, tokens } the site publishes for a lock contract that takes a fee (AB-186, AB-281):
 * required for a new lock into one, and its settings on chain must be exactly these. caps: [{ token, cap }] (the most
 * a claim pays, in the token's smallest units), tokens: [address] (the ones that can be locked), in any order; both are
 * required on Koinos mainnet, and on a test chain checked when given (its tokens have other addresses).
 * lockRules: { testOnly, templateCode } for tests only.
 * Returns { ok, reason?, address, template, lockCount, fee, feeTo?, feeBps?, caps?, tokens? }.
 */
export async function readKoinosHtlc({ nodeUrl, provider, address, requireListed = true, fees, lockRules = {}, purpose = requireListed ? 'lock' : 'claim' }) {
  if (!ADDRESS.test(String(address))) return { ok: false, reason: 'That is not a Koinos address.' };
  if (!['lock', 'claim', 'refund'].includes(purpose)) throw new Error(`readKoinosHtlc: unknown purpose "${purpose}"`); // a typo must not skip the settings checks
  // AB-120: on Koinos mainnet only the listed lock contract is shown or locked into, never a copy (it could hold
  // planted locks). requireListed: false only to finish coins already locked (claim, refund) and for the deploy's
  // own read-back: those must work for any genuine lock contract, listed or not.
  let chainId;
  try { chainId = await provider.getChainId(); } catch { return { ok: false, reason: 'The node did not say which chain it is. Try again.' }; }
  if (requireListed && isMainnetChainId(chainId)) {
    try { assertListedContract(CHAINS['koinos-mainnet'], address, lockRules); } catch (e) { return { ok: false, reason: e.message }; }
  }
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { ok: false, reason: 'No contract at this address on this network.' };
  const codes = codesOf(lockRules);
  const template = Object.hasOwn(codes, state.codeSha256) ? codes[state.codeSha256] : undefined;
  if (!template) return { ok: false, reason: 'This contract is not a swap lock contract published by Koinos Tools.' };
  // AB-114: a new lock on Koinos mainnet only into a build allowed there (not Koinos Tools' own fee-less htlc/3)
  if (requireListed && isMainnetChainId(chainId) && !MAINNET_TEMPLATES.includes(template)) {
    return { ok: false, reason: `This lock contract (${template}) is not used for new swaps on Koinos mainnet.` };
  }
  if (!state.flags?.upload || !state.flags?.call || !state.flags?.transaction) {
    return { ok: false, reason: 'This lock contract was not deployed the safe way: its key could still act for it. Don\'t use it.' };
  }
  const { result } = await readHtlc(address, provider).functions.get_info({});
  const base = { ok: true, address, template, lockCount: BigInt(result?.lock_count ?? 0), fee: false };
  if (!feeTemplate(template)) return base;
  // AB-186: the fee version's settings are values fixed at upload, so they are read here and must be the published
  // ones before a NEW lock. Coins already locked are never trapped by it (review H1): a claim needs only the 0.15%
  // limit (the fee is the receiver's to pay), a refund pays no fee and is never refused for the settings.
  const st = result?.settings ?? {};
  const feeTo = String(st.fee_to ?? '');
  const feeBps = Number(st.fee_bps ?? 0);
  const caps = (st.caps ?? []).map((c) => ({ token: String(c.token ?? ''), cap: String(c.cap ?? '0') }));
  const tokens = (st.tokens ?? []).map(String);
  const withFee = { ...base, fee: true, feeTo, feeBps, caps, tokens };
  if (purpose === 'refund') return withFee;
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > MAX_FEE_BPS) return { ok: false, reason: 'This lock contract asks a fee above 0.15%.' };
  if (purpose !== 'lock') return withFee;
  if (!fees || typeof fees !== 'object' || !ADDRESS.test(String(fees.feeTo ?? '')) || !Number.isInteger(fees.feeBps)) {
    return { ok: false, reason: 'The page did not say which fee wallet and fee this lock contract must have, so it was not checked.' };
  }
  if (feeTo !== fees.feeTo) return { ok: false, reason: 'This lock contract pays its fees to a different wallet than this site\'s.' };
  if (feeBps !== fees.feeBps) return { ok: false, reason: 'This lock contract takes a different fee than this site publishes.' };
  // AB-281: the caps and the token list are sealed too, so a slip on upload day must show before anyone locks
  if (isMainnetChainId(chainId) && !(Array.isArray(fees.caps) && Array.isArray(fees.tokens))) {
    return { ok: false, reason: 'The page did not say which fee limits and tokens this lock contract must have, so it was not checked.' };
  }
  if (Array.isArray(fees.caps) && capsKey(caps) !== capsKey(fees.caps)) return { ok: false, reason: 'This lock contract has a different fee limit than this site publishes.' };
  if (Array.isArray(fees.tokens) && tokensKey(tokens) !== tokensKey(fees.tokens)) return { ok: false, reason: 'This lock contract takes other tokens than this site publishes.' };
  return withFee;
}

export function normalizeKoinosLock(l = {}) {
  return {
    id: BigInt(l.id ?? 0),
    sender: String(l.sender ?? ''),
    receiver: String(l.receiver ?? ''),
    token: String(l.token ?? ''),
    amount: BigInt(l.amount ?? 0),
    hashlock: hex(l.hashlock),
    deadline: Number(l.deadline ?? 0),
    createdAt: Number(l.created_at ?? 0),
    closedAt: Number(l.closed_at ?? 0),
    state: Number(l.state ?? 0),
    secret: hex(l.secret),
    // what the receiver really got (AB-115); less than amount only with an odd token. Only meaningful once
    // claimed (state 2): null for open and refunded locks, so a page never reads 0 as "got nothing".
    received: Number(l.state ?? 0) === 2 ? BigInt(l.received ?? 0) : null,
    // a refund the sender sent to another wallet (refund_to, AB-115); '' for a plain refund to the sender
    refundedTo: String(l.refunded_to ?? ''),
    // a claim the receiver sent to another wallet (claim_to, AB-136); '' when the receiver itself was paid
    claimedTo: String(l.claimed_to ?? ''),
    // AB-186, a lock contract that takes a fee: kept for the fee wallet at the claim (the receiver got amount - fee);
    // 0n before the claim, after a refund, and on every lock contract without a fee
    fee: BigInt(l.fee ?? 0),
  };
}

/**
 * AB-110 (A Few Pools audit): the time of the last IRREVERSIBLE block, in ms: a lock made before it can no longer be
 * undone. 0 while the chain has none yet. Throws in plain words when the node does not say.
 */
export async function koinosFinalNow(provider) {
  const head = await provider.getHeadInfo();
  const lib = Number(head?.last_irreversible_block ?? 0);
  if (!Number.isSafeInteger(lib) || lib < 0) throw new Error('The node did not say which of its blocks are final.');
  if (lib === 0) return 0;
  const b = await provider.getBlock(lib);
  const t = Number(b?.block?.header?.timestamp ?? NaN);
  if (!Number.isSafeInteger(t) || t <= 0) throw new Error('The node did not say when its last final block was made.');
  return t;
}

export async function readKoinosLock({ provider, address, id }) {
  const { result } = await readHtlc(address, provider).functions.get_lock({ id: String(id) });
  return normalizeKoinosLock(result);
}

// a long search is many reads: one a busy node drops is asked again, so it does not end the whole search
async function readAgain(read, tries = 3) {
  for (let i = 1; ; i += 1) {
    try { return await read(); } catch (e) { if (i >= tries) throw e; }
    await new Promise((r) => { setTimeout(r, 500 * i); });
  }
}

/** The newest lock by `sender` with this hashlock (searching the newest `depth` locks). */
export async function findKoinosLock({ provider, address, sender, hashlock, depth = 30 }) {
  const { result } = await readHtlc(address, provider).functions.get_info({});
  const count = BigInt(result?.lock_count ?? 0);
  for (let id = count; id >= 1n && id > count - BigInt(depth); id -= 1n) {
    const l = await readAgain(() => readKoinosLock({ provider, address, id }));
    if (l.sender === sender && l.hashlock === hex(hashlock)) return l;
  }
  return null;
}

async function approveOperation(token, owner, spender, value) {
  const c = new Contract({ id: token, abi: TOKEN_APPROVE_ABI });
  return (await c.functions.approve({ owner, spender, value: String(value) }, { onlyOperation: true })).operation;
}

/** [approve?, lock]. args: { sender, receiver, token, amount, hashlock (hex), deadline (ms) }. */
export async function buildKoinosLockOperations(htlc, args, tokenMeta) {
  const ops = [];
  if (tokenMeta?.approve) ops.push(await approveOperation(args.token, args.sender, htlc, args.amount));
  const a = { sender: args.sender, receiver: args.receiver, token: args.token, amount: String(args.amount), hashlock: `0x${hex(args.hashlock)}`, deadline: String(args.deadline) };
  ops.push((await htlcContract(htlc).functions.lock(a, { onlyOperation: true })).operation);
  return clone(ops);
}
export async function buildKoinosClaimOperations(htlc, id, secret) {
  return clone([(await htlcContract(htlc).functions.claim({ id: String(id), secret: `0x${hex(secret)}` }, { onlyOperation: true })).operation]);
}
export async function buildKoinosRefundOperations(htlc, id) {
  return clone([(await htlcContract(htlc).functions.refund({ id: String(id) }, { onlyOperation: true })).operation]);
}
/** The sender only: refund to another wallet of theirs (AB-115), for when their own address can't receive the token. */
export async function buildKoinosRefundToOperations(htlc, id, to) {
  return clone([(await htlcContract(htlc).functions.refund_to({ id: String(id), to }, { onlyOperation: true })).operation]);
}

/** The receiver only: claim into another wallet of theirs (AB-136), for when their own address can't receive the token. */
export async function buildKoinosClaimToOperations(htlc, id, secret, to) {
  return clone([(await htlcContract(htlc).functions.claim_to({ id: String(id), secret: `0x${hex(secret)}`, to }, { onlyOperation: true })).operation]);
}

export function buildKoinosDeployOperations(htlc, bytecode) {
  return [{
    upload_contract: {
      contract_id: htlc,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(HTLC_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  }];
}

/**
 * A claim or refund runs the lock's token contract inside the signer's transaction. On mainnet only a listed token
 * (KOIN) is allowed, so a lock someone made with a fake token can't run its code in the wallet's transaction
 * (stress-test review F1). Test chains allow any token.
 */
export function assertListedLockToken(chain, lock) {
  if (chain?.network !== 'mainnet') return;
  if (!Object.values(chain.tokens ?? {}).includes(String(lock?.token))) {
    throw new Error('This lock holds a token that is not allowed on Koinos mainnet here (KOIN only). Nothing was sent.');
  }
}

// The block kept the transaction, but the lock could not be read afterwards (a busy node, or one a block behind). That is
// never a failed send: a maker who sent the lock again would lock a second amount.
function notReadBack(action, id, cause) {
  const words = action === 'lock'
    ? `Your lock was made (transaction ${id}), but its number could not be read back yet. Don't send it again: that would lock a second amount.`
    : action === 'claim' || action === 'claim_to'
      ? `The claim went through (transaction ${id}), but the lock could not be read back yet. Claiming again is safe: the coins can only be claimed once.`
      : `The refund went through (transaction ${id}), but the lock could not be read back yet. Open the swap again in a minute to see it.`;
  const error = new Error(words, { cause });
  error.unconfirmed = true; // describeError shows these words as they are
  error.landed = true; // its block kept it: only the reading failed (a plain `unconfirmed` may or may not have worked)
  error.transactionId = id;
  return error;
}

/**
 * Sends one Koinos action after checking the network and the contract. chain: the chain picked (default: a test
 * chain); the node must be on that network. A NEW lock on mainnet needs the mainnet switch on (chains.js), and KOIN
 * (or another token listed for the chain). Claim and refund are never stopped by the switch; on mainnet they only
 * touch locks of a listed token (KOIN): a lock someone made directly with another token is not handled here.
 * action: 'lock' { args } | 'claim' { id, secret } | 'claim_to' { id, secret, to } (the receiver only) | 'refund' { id }
 * | 'refund_to' { id, to } (the sender only).
 * check(lockReadNow, chainTime) runs just before signing for claim and refund (throws to stop).
 * fees: { feeTo, feeBps, caps, tokens } the site publishes, for a lock contract that takes a fee (readKoinosHtlc, AB-186).
 * lockRules: { swaps, deployments, templateCode } for tests only.
 * Returns { transactionId, blockNumber, rcUsed, lock }. Sent and kept by its block, but the lock could not be read back: an
 * error with `unconfirmed`, `landed` and `transactionId`, whose words say that it worked.
 */
export async function sendKoinosAction({ provider, nodeUrl, signer, htlc, action, args, id, secret, to, chain = TEST_CHAIN, check = () => {}, waitMs = 90_000, onStep = () => {}, lockRules = {}, fees }) {
  const network = chain?.network;
  if (action === 'lock') {
    // a new lock on a mainnet: the switch on, and only into the listed contract (AFP-O01)
    assertCanLock(chain, { ...lockRules, contract: htlc });
    if (network === 'mainnet' && !Object.values(chain.tokens ?? {}).includes(String(args?.token))) throw new Error('Only KOIN can be locked on Koinos mainnet for now. Nothing was sent.');
  }
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const purpose = action === 'lock' ? 'lock' : action === 'refund' || action === 'refund_to' ? 'refund' : 'claim';
  const h = await readKoinosHtlc({ nodeUrl, provider, address: htlc, requireListed: action === 'lock', fees, lockRules, purpose });
  if (!h.ok) throw new Error(`${h.reason} Nothing was sent.`);
  const me = signer.getAddress();
  let operations;
  // AB-186: the fee wallet is never a side of a swap, the same rule as the EVM fee contract (it refuses such a lock)
  const feeWallet = h.fee ? h.feeTo : '';
  if (action === 'lock') {
    if (args.sender !== me) throw new Error('The lock must be sent from the connected wallet. Nothing was sent.');
    if (feeWallet && String(args.receiver) === feeWallet) throw new Error('The fee wallet can\'t be the receiver of a swap. Nothing was sent.');
    const meta = await readTokenMeta(nodeUrl, provider, args.token);
    operations = await buildKoinosLockOperations(htlc, args, meta);
    // the tokens going in must not be movable by an allowance the contract's address gave before it was sealed
    await assertNoAllowances(provider, htlc, [args.token], { network });
  } else if (action === 'claim' || action === 'claim_to' || action === 'refund' || action === 'refund_to') {
    const l = await readKoinosLock({ provider, address: htlc, id });
    // a claim or refund runs the lock's token inside the signer's transaction: on mainnet, listed tokens only
    assertListedLockToken(chain, l);
    if (action === 'refund_to') {
      if (String(l.sender) !== me) throw new Error('Only the wallet that made the lock can send its refund to another wallet. Nothing was sent.');
      if (!ADDRESS.test(String(to ?? '')) || to === htlc) throw new Error('Enter the Koinos address the refund should go to (not the lock contract). Nothing was sent.');
    }
    if (action === 'claim_to') {
      if (String(l.receiver) !== me) throw new Error('Only the wallet the lock is for can send the claim to another wallet. Nothing was sent.');
      if (!ADDRESS.test(String(to ?? '')) || to === htlc) throw new Error('Enter the Koinos address the coins should go to (not the lock contract). Nothing was sent.');
      if (feeWallet && to === feeWallet) throw new Error('The coins can\'t be claimed into the fee wallet. Nothing was sent.');
    }
    await check(l, await chainNow(provider));
    // AB-110: a refund only once its deadline is in a final block (after the caller's own checks, so a closed lock
    // or the wrong wallet is said first), the same rule as a claim's lock being final
    if (action === 'refund' || action === 'refund_to') {
      const p = refundTimeProblem(l, await koinosFinalNow(provider));
      if (p) throw new Error(`${p} Nothing was sent.`);
    }
    operations = action === 'claim' ? await buildKoinosClaimOperations(htlc, id, secret)
      : action === 'claim_to' ? await buildKoinosClaimToOperations(htlc, id, secret, to)
      : action === 'refund_to' ? await buildKoinosRefundToOperations(htlc, id, to) : await buildKoinosRefundOperations(htlc, id);
  } else {
    throw new Error('Unknown action.');
  }
  // A claim carries the secret: no signed dry run (it would hand the node a signed claim it could send late), a
  // fixed Mana limit instead, and the checks run again after the wallet signed (a wallet window left open for hours).
  let rcLimit;
  if (action === 'claim' || action === 'claim_to') {
    const { available } = await getMana(provider, me);
    if (available < CLAIM_RC_MIN) {
      throw new Error('This wallet has too little free Mana to claim (it needs about 0.08 KOIN worth). Add some KOIN, wait a minute, and try '
        + 'again, or claim from another Kondor account: anyone may send the claim, the coins still go to the receiver. Nothing was sent.');
    }
    rcLimit = available < CLAIM_RC_LIMIT ? available : CLAIM_RC_LIMIT;
  }
  const claimOptions = action === 'claim' || action === 'claim_to' ? {
    rcLimit,
    beforeSend: async () => { await check(await readKoinosLock({ provider, address: htlc, id }), await chainNow(provider)); },
    // the secret may be public now, so waiting is the danger; the contract pays a lock only once
    retryNote: 'Claiming again is safe: the coins can only be claimed once.',
  } : {};
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep, ...claimOptions });
  onStep('confirm');
  let lock;
  try {
    lock = action === 'lock'
      ? await findKoinosLock({ provider, address: htlc, sender: me, hashlock: args.hashlock })
      : await readKoinosLock({ provider, address: htlc, id });
  } catch (e) {
    throw notReadBack(action, sent.transactionId, e);
  }
  if (!lock) throw notReadBack(action, sent.transactionId);
  return { ...sent, lock };
}

/**
 * Deploys the shared lock contract from a NEW, empty account. network 'mainnet' is Carl's own step (the page asks
 * for a ticked confirmation); Claude never runs it. Never for a lock contract that takes a fee (afp-htlc/1): its
 * settings must go in with the upload, in one transaction, or its code would be sealed without them (AB-283).
 * lockRules: { testOnly, templateCode } for tests only.
 */
export async function deployKoinosHtlc({ provider, nodeUrl, signer, bytecode, network = 'test', waitMs = 90_000, onStep = () => {}, lockRules = {} }) {
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  const codes = codesOf(lockRules);
  const template = Object.hasOwn(codes, sha) ? codes[sha] : undefined;
  if (!template) throw new Error('This code is not a lock contract build published by Koinos Tools. Nothing was sent.');
  if (feeTemplate(template)) throw new Error(`This lock contract (${template}) needs its fee settings in the same transaction as its upload, which this step does not do. Use A Few Pools' own deploy script. Nothing was sent.`);
  const htlc = signer.getAddress();
  if ((await readContractState(nodeUrl, htlc)).exists) throw new Error('This address already has a contract. Use a NEW, empty account. Nothing was sent.');
  await checkSetupAccount(provider, htlc, { network });
  const sent = await signAndSend({ provider, signer, chainId, network, payer: htlc, operations: clone(buildKoinosDeployOperations(htlc, bytecode)), waitMs, onStep });
  const h = await readKoinosHtlc({ nodeUrl, provider, address: htlc, requireListed: false });
  if (!h.ok) throw new Error(`Sent, but the contract does not read back as expected: ${h.reason}`);
  return { htlc, ...sent };
}

export { ENTRY, HTLC_ABI, FEE_HTLC_ABI, readTokenMeta, chainNow };
export { bothFinal, finalityProblem, refundTimeProblem } from './finality.js';
