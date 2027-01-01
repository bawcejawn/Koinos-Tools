// The claim step of a cross-chain swap, as ONE function with a stable shape, so another app can wrap it.
// (A Few Pools, Carl's other project, plans to show these swaps on its own page and add its fee around a claim that
// succeeded. That fee is not built here: a wrapper calls claimSwap, and acts on its result.)
//
//   const r = await claimSwap({ chain, contract, id, secret, offer, wallet | signer, ... });
//   r = { chain, contract, id, hash?, lock, payout: 'paid' | 'waiting' }
//
// Before the wallet opens it checks, from the chain itself:
//  - the contract runs the published swap code (EVM: RUNTIME_CODE; Koinos: TEMPLATE_CODE, in sendKoinosAction);
//  - the lock is open, and the secret opens its hashlock;
//  - a first claim (the maker's): the lock pays exactly what the maker's offer asks (pass `offer`, from the maker's
//    swap backup, never from a link): receiver, token, amount and hashlock (checkTakerLock);
//  - first claims (the secret is not public yet) need CLAIM_SAFETY_HOURS left: a claim that lands late fails but
//    still shows the secret (fix 2). Pass secretPublic: true when the secret is already on a chain (the taker's
//    claim, or the maker's retry): then any time before the deadline will do;
//  - a first claim (it puts the secret on chain), and every claim with the maker's `offer`: the lock reads the same on a second, independent node (AB-148;
//    required on a mainnet, another site than the first node): EVM secondUrl, Koinos secondProvider + secondNodeUrl.
//    The deadline is checked against the later of the two nodes' times;
//  - AB-110: a first claim (it shows the secret) only for a lock in a FINAL block, on both nodes (a lock in a block
//    that is not final could still be undone after the secret is out); the lock is read again right before sending;
//  - EVM: the token would pay the receiver right now (canReceive). If not (a frozen USDC address, paused
//    transfers) a first claim is refused, so the secret stays private and both sides can refund (fix 3). With the
//    secret public, the claim goes ahead anyway: contract version 2 records it and the payment waits for payOut.
// Nothing here sees a private key: Kondor (Koinos) or the person's EIP-1193 wallet (EVM) signs.

import { CLAIM_SAFETY_MIN, checkTakerLock, secretMatches } from './swap.js';
import { PAY_CHECK_GAS, buildEvmClaim, buildEvmPayOut, canReceive, checkEvmChain, evmFinalNow, evmNow, readEvmHtlc, readEvmLock, sendEvmTx } from './evm.js';
import { confirmLockOnSecondNode, lockDifferences, secondNodeProblem } from './second-node.js';
import { bothFinal, finalityProblem } from './finality.js';

const MINUTE = 60_000;

/**
 * The checks before a claim, as a list of problems in plain words (empty = fine). Pure: tested on its own.
 * finalNow: the newest final block's time (ms; AB-110), required for a first claim (secretPublic false).
 */
export async function claimProblems({ lock, secret, now, secretPublic = false, offer, finalNow }) {
  const p = [];
  if (!lock || lock.id === 0n) return ['That lock was not found on the chain.'];
  if (lock.state !== 1) return [lock.state === 2 ? 'That lock was already claimed.' : 'That lock was refunded or closed.'];
  if (!secretPublic && !offer) return ['A first claim needs the offer from your swap backup.'];

  if (offer) {
    // the maker's claim: only a lock that pays what the maker's own offer asks, even when the secret may be public
    // already (a node can fake "your lock was claimed"; review of AB-148): secretPublic relaxes only the time margin
    if (lock.hashlock !== String(offer.hashlock).toLowerCase()) return ['That lock has another hashlock than your offer.'];
    const terms = checkTakerLock(offer, lock, now, { retry: true }).filter((x) => !/too soon/.test(x));
    if (terms.length) return terms;
  }
  if (!(await secretMatches(secret, lock.hashlock))) p.push('The secret does not open this lock.');
  // AB-110: the secret goes public only for a lock that can no longer be undone
  if (!secretPublic && finalityProblem(lock, finalNow)) p.push(finalityProblem(lock, finalNow));
  if (now >= lock.deadline) p.push('Its deadline has passed: it can only be refunded now.');
  else if (!secretPublic && lock.deadline - now < CLAIM_SAFETY_MIN * MINUTE) {
    p.push(`It ends in less than ${CLAIM_SAFETY_MIN / 60} hours: too soon to claim safely (a late claim still shows the secret).`);
  }
  return p;
}

/**
 * Claims lock `id` on `chain` with `secret`. EVM: { url (node), wallet, from }. Koinos: { provider, nodeUrl,
 * signer } and koinos (this repo's src/koinos.js module, passed in so this file loads without koilib).
 * Throws in plain words, with "Nothing was sent." when the wallet never opened.
 */
export async function claimSwap({ chain, contract, id, secret, secretPublic = false, offer, onStep = () => {}, url, wallet, from, provider, nodeUrl, signer, koinos, secondUrl, secondProvider, secondNodeUrl }) {
  const stop = (p) => { throw new Error(`${p.join(' ')} Nothing was sent.`); };
  // AB-148: a first claim puts the secret on chain: the lock must read the same on a second node (mainnet: required).
  // The maker's claim (offer passed) always checks it, even a retry: "the secret is public" may come from a lying node.
  const second = chain.kind === 'evm' ? secondUrl : secondNodeUrl;
  const confirm = !secretPublic || Boolean(offer);
  if (confirm) {
    const p = secondNodeProblem(chain, chain.kind === 'evm' ? url : nodeUrl, second);
    if (p) stop([p]);
    if (chain.kind !== 'evm' && second && !secondProvider) stop(['The second node could not be reached.']);
  }
  // a first claim: the chain and the contract must be the ones in the maker's own offer
  if (offer && (chain.key !== offer.want?.chain || (chain.kind === 'evm' ? String(contract).toLowerCase() !== String(offer.want?.contract).toLowerCase() : contract !== offer.want?.contract))) {
    stop(['That is not the chain and swap contract of your offer.']);
  }
  if (chain.kind === 'evm') {
    onStep('check');
    const code = await readEvmHtlc(url, contract);
    if (!code.ok) stop([code.reason]);
    const lock = await readEvmLock(url, contract, id);
    let now = await evmNow(url);
    if (confirm && second) {
      await checkEvmChain(second, chain);
      now = await confirmLockOnSecondNode({ chain, firstUrl: url, secondUrl: second, lock, now, readSecond: () => readEvmLock(second, contract, id), nowSecond: () => evmNow(second) });
    }
    // AB-110: a first claim needs the lock in a final block, on both nodes
    const finalNow = secretPublic ? undefined : bothFinal(await evmFinalNow(url), confirm && second ? await evmFinalNow(second) : undefined);
    const p = await claimProblems({ lock, secret, now, secretPublic, offer, finalNow });
    if (p.length) stop(p);
    // the fee contract pays the receiver amount - fee (and the fee to its fee wallet, which may wait on its own)
    const net = lock.amount - (lock.fee ?? 0n);
    const pay = await canReceive(url, { contract, token: lock.token, to: lock.receiver, amount: net });
    if (!pay.ok && !secretPublic) stop([pay.reason, 'Don\'t claim now: your secret would become public while you can\'t be paid. Wait, and refund after your own deadline.']);
    // the contract gives the payment a fixed PAY_GAS: a token that needs more than half of it might leave the
    // payment waiting, so a first claim is refused (stress-test review F4)
    if (pay.ok && !secretPublic) {
      const fits = await canReceive(url, { contract, token: lock.token, to: lock.receiver, amount: net, gas: PAY_CHECK_GAS });
      if (!fits.ok) stop(['This payment needs more gas than the swap contract safely gives it, so it might not be paid at once. Don\'t claim now: wait, and refund after your own deadline.']);
    }
    // AB-110: read the lock again right before the claim is sent: it must still be exactly the one checked
    const diff = lockDifferences(lock, await readEvmLock(url, contract, id));
    if (diff.length) stop([`The lock changed while it was checked (${diff.join(', ')}). Read it again.`]);
    const sent = await sendEvmTx({ wallet, url, chain, from, tx: buildEvmClaim(contract, id, secret, chain, { fee: code.fee }), onStep });
    onStep('confirm');
    let after;
    try {
      after = await readEvmLock(url, contract, id);
    } catch (e) { // the claim is on the chain: never words that say it failed
      throw Object.assign(new Error(`The claim went through (transaction ${sent.hash}), but the lock could not be read back yet. Claiming again is safe: the coins can only be claimed once.`, { cause: e }), { unconfirmed: true, landed: true, transactionId: sent.hash });
    }
    return { chain: chain.key, contract, id: BigInt(id), hash: sent.hash, lock: after, payout: after.payout === 2 ? 'waiting' : 'paid' };
  }
  let problems = [];
  const r = await koinos.sendKoinosAction({
    provider, nodeUrl, signer, htlc: contract, action: 'claim', id, secret, chain, onStep,
    check: async (l, now) => {
      if (confirm && second) {
        if (String(await secondProvider.getChainId()) !== String(await provider.getChainId())) stop(['The second node is on another chain.']);
        now = await confirmLockOnSecondNode({
          chain, firstUrl: nodeUrl, secondUrl: second, lock: l, now,
          readSecond: () => koinos.readKoinosLock({ provider: secondProvider, address: contract, id }), nowSecond: () => koinos.chainNow(secondProvider),
        });
      }
      // AB-110: a first claim needs the lock in a final block, on both nodes (this runs again right before sending)
      const finalNow = secretPublic ? undefined
        : bothFinal(await koinos.koinosFinalNow(provider), confirm && second ? await koinos.koinosFinalNow(secondProvider) : undefined);
      problems = await claimProblems({ lock: l, secret, now, secretPublic, offer, finalNow });
      if (problems.length) stop(problems);
    },
  });
  return { chain: chain.key, contract, id: BigInt(id), hash: r.transactionId, lock: r.lock, payout: 'paid', rcUsed: r.rcUsed };
}

/** EVM: retries a claimed lock's waiting payment (anyone may; it only goes to the receiver). */
export async function payOutSwap({ chain, contract, id, url, wallet, from, onStep = () => {} }) {
  const code = await readEvmHtlc(url, contract);
  if (!code.ok) throw new Error(`${code.reason} Nothing was sent.`);
  const lock = await readEvmLock(url, contract, id);
  if (lock.state !== 2 || lock.payout !== 2) throw new Error('That lock has no waiting payment. Nothing was sent.');
  const pay = await canReceive(url, { contract, token: lock.token, to: lock.receiver, amount: lock.amount - (lock.fee ?? 0n) });
  if (!pay.ok) throw new Error(`${pay.reason} Try again later. Nothing was sent.`);
  return sendEvmTx({ wallet, url, chain, from, tx: buildEvmPayOut(contract, id), onStep });
}
