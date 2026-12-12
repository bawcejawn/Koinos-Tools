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
import { CHAINS, assertCanLock, assertListedContract } from './chains.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { getMana } from '../../koilib-fixes/src/index.js';

// The Mana limit of a claim: the payer's free Mana, at most CLAIM_RC_LIMIT, at least CLAIM_RC_MIN. A claim uses far
// less than CLAIM_RC_MIN (e2e/swap.e2e.js checks it on a local chain); only the Mana used is spent.
export const CLAIM_RC_LIMIT = 30_000_000n;
export const CLAIM_RC_MIN = 8_000_000n; // raised from 5,000,000 when AB-115 added the receiver's balance reads (a claim used ~2,000,000)

const TEST_CHAIN = Object.freeze({ network: 'test', key: 'koinos-local', label: 'Koinos test chain', tokens: {} });

export const TEMPLATE = 'koinos-tools-htlc/2';
// SHA-256 of every Koinos lock contract build this repo published. The newest equals contract/wasm.sha256.
export const TEMPLATE_CODE = Object.freeze({
  // version 2 (audit 2026-12-08): only lock numbers it handed out can be used (AB-101). Version 1 was never deployed.
  // Version 2 was never deployed either, so its fixes keep the name and its old build (4329d51d…) is dropped. Audit 2026-12-09: busy lock keyed by the transaction id (AB-113); refund_to and the recorded received amount (AB-115).
  // Audit 2026-12-10: claim_to (AB-136); still never deployed, so the name stays and the old build (4d0cd461…) is dropped.
  'fdc27b580c0f567ed470dbe8484e4356e0c64c6febfd908552bf69876700d4e6': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);

const htlcContract = (address, provider) => new Contract({ id: address, abi: HTLC_ABI, provider });
const clone = (x) => JSON.parse(JSON.stringify(x));
const hex = (v) => String(v ?? '').toLowerCase().replace(/^0x/, '');

/** Checks the address is a Koinos lock contract this repo published, deployed so nobody can change it. */
export async function readKoinosHtlc({ nodeUrl, provider, address, requireListed = true }) {
  if (!ADDRESS.test(String(address))) return { ok: false, reason: 'That is not a Koinos address.' };
  // AB-120: on Koinos mainnet only the listed lock contract is shown or locked into, never a copy (it could hold
  // planted locks). requireListed: false only to finish coins already locked (claim, refund) and for the deploy's
  // own read-back: those must work for any genuine lock contract, listed or not.
  let chainId;
  try { chainId = await provider.getChainId(); } catch { return { ok: false, reason: 'The node did not say which chain it is. Try again.' }; }
  if (requireListed && isMainnetChainId(chainId)) {
    try { assertListedContract(CHAINS['koinos-mainnet'], address); } catch (e) { return { ok: false, reason: e.message }; }
  }
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { ok: false, reason: 'No contract at this address on this network.' };
  const template = TEMPLATE_CODE[state.codeSha256];
  if (!template) return { ok: false, reason: 'This contract is not a swap lock contract published by Koinos Tools.' };
  if (!state.flags?.upload || !state.flags?.call || !state.flags?.transaction) {
    return { ok: false, reason: 'This lock contract was not deployed the safe way: its key could still act for it. Don\'t use it.' };
  }
  const { result } = await htlcContract(address, provider).functions.get_info({});
  return { ok: true, address, template, lockCount: BigInt(result?.lock_count ?? 0) };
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
  };
}

export async function readKoinosLock({ provider, address, id }) {
  const { result } = await htlcContract(address, provider).functions.get_lock({ id: String(id) });
  return normalizeKoinosLock(result);
}

/** The newest lock by `sender` with this hashlock (searching the newest `depth` locks). */
export async function findKoinosLock({ provider, address, sender, hashlock, depth = 30 }) {
  const { result } = await htlcContract(address, provider).functions.get_info({});
  const count = BigInt(result?.lock_count ?? 0);
  for (let id = count; id >= 1n && id > count - BigInt(depth); id -= 1n) {
    const l = await readKoinosLock({ provider, address, id });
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

/**
 * Sends one Koinos action after checking the network and the contract. chain: the chain picked (default: a test
 * chain); the node must be on that network. A NEW lock on mainnet needs the mainnet switch on (chains.js), and KOIN
 * (or another token listed for the chain). Claim and refund are never stopped by the switch; on mainnet they only
 * touch locks of a listed token (KOIN): a lock someone made directly with another token is not handled here.
 * action: 'lock' { args } | 'claim' { id, secret } | 'claim_to' { id, secret, to } (the receiver only) | 'refund' { id }
 * | 'refund_to' { id, to } (the sender only).
 * check(lockReadNow, chainTime) runs just before signing for claim and refund (throws to stop).
 * lockRules: { swaps, deployments } for tests only.
 */
export async function sendKoinosAction({ provider, nodeUrl, signer, htlc, action, args, id, secret, to, chain = TEST_CHAIN, check = () => {}, waitMs = 90_000, onStep = () => {}, lockRules = {} }) {
  const network = chain?.network;
  if (action === 'lock') {
    // a new lock on a mainnet: the switch on, and only into the listed contract (AFP-O01)
    assertCanLock(chain, { ...lockRules, contract: htlc });
    if (network === 'mainnet' && !Object.values(chain.tokens ?? {}).includes(String(args?.token))) throw new Error('Only KOIN can be locked on Koinos mainnet for now. Nothing was sent.');
  }
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const h = await readKoinosHtlc({ nodeUrl, provider, address: htlc, requireListed: action === 'lock' });
  if (!h.ok) throw new Error(`${h.reason} Nothing was sent.`);
  const me = signer.getAddress();
  let operations;
  if (action === 'lock') {
    if (args.sender !== me) throw new Error('The lock must be sent from the connected wallet. Nothing was sent.');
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
    }
    await check(l, await chainNow(provider));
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
  } : {};
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep, ...claimOptions });
  onStep('confirm');
  const lock = action === 'lock'
    ? await findKoinosLock({ provider, address: htlc, sender: me, hashlock: args.hashlock })
    : await readKoinosLock({ provider, address: htlc, id });
  return { ...sent, lock };
}

/**
 * Deploys the shared lock contract from a NEW, empty account. network 'mainnet' is Carl's own step (the page asks
 * for a ticked confirmation); Claude never runs it.
 */
export async function deployKoinosHtlc({ provider, nodeUrl, signer, bytecode, network = 'test', waitMs = 90_000, onStep = () => {} }) {
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error('This code is not a lock contract build published by Koinos Tools. Nothing was sent.');
  const htlc = signer.getAddress();
  if ((await readContractState(nodeUrl, htlc)).exists) throw new Error('This address already has a contract. Use a NEW, empty account. Nothing was sent.');
  await checkSetupAccount(provider, htlc, { network });
  const sent = await signAndSend({ provider, signer, chainId, network, payer: htlc, operations: clone(buildKoinosDeployOperations(htlc, bytecode)), waitMs, onStep });
  const h = await readKoinosHtlc({ nodeUrl, provider, address: htlc, requireListed: false });
  if (!h.ok) throw new Error(`Sent, but the contract does not read back as expected: ${h.reason}`);
  return { htlc, ...sent };
}

export { ENTRY, HTLC_ABI, readTokenMeta, chainNow };
