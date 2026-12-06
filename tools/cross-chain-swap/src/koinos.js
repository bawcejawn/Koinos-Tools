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
import { assertCanLock } from './chains.js';
import { getMana } from '../../koilib-fixes/src/index.js';

// The Mana limit of a claim: the payer's free Mana, at most CLAIM_RC_LIMIT, at least CLAIM_RC_MIN. A claim uses far
// less than CLAIM_RC_MIN (e2e/swap.e2e.js checks it on a local chain, at its worst: a fee, and a receiver and fee
// address that never held the token, which costs new storage); only the Mana used is spent.
export const CLAIM_RC_LIMIT = 60_000_000n;
export const CLAIM_RC_MIN = 30_000_000n;

const TEST_CHAIN = Object.freeze({ network: 'test', key: 'koinos-local', label: 'Koinos test chain', tokens: {} });

export const TEMPLATE = 'koinos-tools-htlc/2';
// SHA-256 of every Koinos lock contract build this repo published. The newest equals contract/wasm.sha256.
export const TEMPLATE_CODE = Object.freeze({
  '0d17aa1f65113957bcfecfa08d9ace08f4ce0e5ea004f55b6267d3151df51842': TEMPLATE, // version 2: the swap fee
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);

const htlcContract = (address, provider) => new Contract({ id: address, abi: HTLC_ABI, provider });
const clone = (x) => JSON.parse(JSON.stringify(x));
const hex = (v) => String(v ?? '').toLowerCase().replace(/^0x/, '');

/** Checks the address is a Koinos lock contract this repo published, deployed so nobody can change it. */
export async function readKoinosHtlc({ nodeUrl, provider, address }) {
  if (!ADDRESS.test(String(address))) return { ok: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { ok: false, reason: 'No contract at this address on this network.' };
  const template = TEMPLATE_CODE[state.codeSha256];
  if (!template) return { ok: false, reason: 'This contract is not a swap lock contract published by Koinos Tools.' };
  if (!state.flags?.upload || !state.flags?.call || !state.flags?.transaction) {
    return { ok: false, reason: 'This lock contract was not deployed the safe way: its key could still act for it. Don\'t use it.' };
  }
  const { result } = await htlcContract(address, provider).functions.get_info({});
  return { ok: true, address, template, lockCount: BigInt(result?.lock_count ?? 0), feeTo: result?.fee_to || null };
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
    fee: BigInt(l.fee ?? 0), // fixed when locked: the receiver gets amount - fee
  };
}

/** The swap fee a new lock of `amount` of `token` would pay on this contract (0.15%, capped per token). */
export async function readKoinosFee({ provider, address, token, amount }) {
  const { result } = await htlcContract(address, provider).functions.fee_for({ token, amount: String(amount) });
  return BigInt(result?.value ?? 0);
}

/** Fee settings for a deploy: { to, caps: [[token, most fee per lock]] }; none: no fee. Checked. */
export function feeSettings({ to = null, caps = [] } = {}) {
  if (to !== null && !ADDRESS.test(String(to))) throw new Error('The fee address must be a Koinos address.');
  if (!Array.isArray(caps) || caps.length > 20) throw new Error('At most 20 fee caps.');
  const seen = new Set();
  const out = caps.map(([token, cap]) => {
    if (!ADDRESS.test(String(token))) throw new Error('Each fee cap needs a token address.');
    if (seen.has(token)) throw new Error('Each token gets one fee cap.');
    seen.add(token);
    const v = BigInt(cap);
    if (v <= 0n || v > 2n ** 64n - 1n) throw new Error('Each fee cap must be more than 0.');
    return { token, cap: String(v) };
  });
  return { fee_to: to ?? '', caps: out, set: true };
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

// Upload, then set the fees in the same transaction (signed by the contract key): no lock can come in between.
export async function buildKoinosDeployOperations(htlc, bytecode, fee = {}) {
  const settings = feeSettings(fee);
  const setFees = (await htlcContract(htlc).functions.set_fees(settings, { onlyOperation: true })).operation;
  return clone([{
    upload_contract: {
      contract_id: htlc,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(HTLC_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  }, setFees]);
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
 * action: 'lock' { args } | 'claim' { id, secret } | 'refund' { id }.
 * check(lockReadNow, chainTime) runs just before signing for claim and refund (throws to stop).
 */
export async function sendKoinosAction({ provider, nodeUrl, signer, htlc, action, args, id, secret, chain = TEST_CHAIN, check = () => {}, waitMs = 90_000, onStep = () => {} }) {
  const network = chain?.network;
  if (action === 'lock') {
    assertCanLock(chain);
    if (network === 'mainnet' && !Object.values(chain.tokens ?? {}).includes(String(args?.token))) throw new Error('Only KOIN can be locked on Koinos mainnet for now. Nothing was sent.');
  }
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const h = await readKoinosHtlc({ nodeUrl, provider, address: htlc });
  if (!h.ok) throw new Error(`${h.reason} Nothing was sent.`);
  const me = signer.getAddress();
  let operations;
  if (action === 'lock') {
    if (args.sender !== me) throw new Error('The lock must be sent from the connected wallet. Nothing was sent.');
    const meta = await readTokenMeta(nodeUrl, provider, args.token);
    operations = await buildKoinosLockOperations(htlc, args, meta);
    // the tokens going in must not be movable by an allowance the contract's address gave before it was sealed
    await assertNoAllowances(provider, htlc, [args.token], { network });
  } else if (action === 'claim' || action === 'refund') {
    const l = await readKoinosLock({ provider, address: htlc, id });
    // a claim or refund runs the lock's token inside the signer's transaction: on mainnet, listed tokens only
    assertListedLockToken(chain, l);
    await check(l, await chainNow(provider));
    operations = action === 'claim' ? await buildKoinosClaimOperations(htlc, id, secret) : await buildKoinosRefundOperations(htlc, id);
  } else {
    throw new Error('Unknown action.');
  }
  // A claim carries the secret: no signed dry run (it would hand the node a signed claim it could send late), a
  // fixed Mana limit instead, and the checks run again after the wallet signed (a wallet window left open for hours).
  let rcLimit;
  if (action === 'claim') {
    const { available } = await getMana(provider, me);
    if (available < CLAIM_RC_MIN) {
      throw new Error('This wallet has too little free Mana to claim (it needs about 0.3 KOIN worth). Add some KOIN, wait a minute, and try '
        + 'again, or claim from another Kondor account: anyone may send the claim, the coins still go to the receiver. Nothing was sent.');
    }
    rcLimit = available < CLAIM_RC_LIMIT ? available : CLAIM_RC_LIMIT;
  }
  const claimOptions = action === 'claim' ? {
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
export async function deployKoinosHtlc({ provider, nodeUrl, signer, bytecode, fee = {}, network = 'test', waitMs = 90_000, onStep = () => {} }) {
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error('This code is not a lock contract build published by Koinos Tools. Nothing was sent.');
  const htlc = signer.getAddress();
  if ((await readContractState(nodeUrl, htlc)).exists) throw new Error('This address already has a contract. Use a NEW, empty account. Nothing was sent.');
  await checkSetupAccount(provider, htlc, { network });
  const operations = await buildKoinosDeployOperations(htlc, bytecode, fee);
  const sent = await signAndSend({ provider, signer, chainId, network, payer: htlc, operations, waitMs, onStep });
  const h = await readKoinosHtlc({ nodeUrl, provider, address: htlc });
  if (!h.ok) throw new Error(`Sent, but the contract does not read back as expected: ${h.reason}`);
  if ((h.feeTo ?? null) !== (fee.to ?? null)) throw new Error('Sent, but the contract\'s fee address does not read back as expected.');
  const { result } = await htlcContract(htlc, provider).functions.get_fees({});
  const want = feeSettings(fee).caps.map((c) => `${c.token}:${c.cap}`).join(',');
  const got = (result?.caps ?? []).map((c) => `${c.token}:${c.cap}`).join(',');
  if (want !== got) throw new Error('Sent, but the contract\'s fee caps do not read back as expected.');
  return { htlc, ...sent };
}

export { ENTRY, HTLC_ABI, readTokenMeta, chainNow };
