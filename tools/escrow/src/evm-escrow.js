// A Few Pools' escrow on EVM chains (Base, Ethereum, ...): contract evm/EscrowFee.sol, template afp-escrow-fee/3 (version 1
// was put on Base and is no longer listed: see ESCROW_DEPLOYMENTS).
// Reads (plain JSON-RPC, read methods only) and the transactions the person's own wallet (MetaMask or any EIP-1193
// wallet) signs. This file never sees a private key. No dependencies: Node 22+ and the browser.
//
// What a page must do (independent review, 2026-12-08):
//  - checkEvmEscrow first: the runtime code must be exactly the published build AND feeTo must be the fee wallet
//    the site expects (it is a value set at deploy, so it is checked apart from the code).
//  - read a deal's terms from the chain (readEvmDeal), never from a link; show full token addresses.
//  - only offer tokens from a known list (no rebasing tokens such as stETH or AMPL: the contract can't see a balance
//    change it did not make, and the last maker in such a token could come up short).
//  - approve exactly what the next step pulls (sellAmount for make, wantAmount + payFee for take), never unlimited.
import { isEvmTestChainId, isTestKey } from '../../cross-chain-swap/src/chains.js';
import { NATIVE, checkEvmAddress, hexToBytes, rpc, sameAddress, selector, sha256Hex, strictAddressWord, strictWords, toChecksum, topic, strictUint } from '../../cross-chain-swap/src/evm.js';

// SHA-256 of the runtime code the pages accept -> template. Equals evm/runtime-fee.sha256 (a test checks it).
export const ESCROW_RUNTIME = Object.freeze({
  // version 1: the first Base escrow (no longer listed, see ESCROW_DEPLOYMENTS), known only so a copy on a test network
  // reads as the retired version: its deals can be cancelled and returned there, never made or taken
  '4c4e8066ddc1760eae672aa0695cecd8fb676e6d8e9e1d85700f6187e1fa592d': 'afp-escrow-fee/1',
  // version 3 (audits 2026-12-08 and 2026-12-10): deal numbers bounded (AB-101), receivers get exactly their amount
  // on a take (AB-105), cancelTo (AB-106), amounts capped (AB-107), take names the reviewed terms (AB-124) and the
  // maker, and Cancelled names where the tokens went (AB-154, folded in before any deploy).
  // Version 2 was never put on a chain and is not accepted.
  'bafd13f68b2b03d1dcc3c65a1620e0158fcbcb0f62a6b9d653754d5e05391985': 'afp-escrow-fee/3',
});
// The live escrow on each EVM mainnet (chain id -> address and fee wallet). On a mainnet chain checkEvmEscrow accepts
// ONLY this address: a copy of the same code elsewhere could hold deals planted in its storage, so the code check
// alone is not enough. A new escrow version goes live only by changing this list in a reviewed PR.
// Empty since 2026-12-16 (Carl, A Few Pools audit): the first Base escrow paid its fees to a wallet Carl can't find
// in his wallets, and that wallet is fixed in its constructor, so it is no longer listed. The next one must pay
// EVM_FEE_WALLET (a test checks every entry).
export const ESCROW_DEPLOYMENTS = Object.freeze({});
// The fee wallet every listed EVM escrow must pay (Carl, 2026-12-16). Koinos Tools itself charges no fee: the escrow
// is A Few Pools', and this is the wallet its fees go to.
export const EVM_FEE_WALLET = '0xa7EDEaD00cA59C8Ef6c83Db9A328c5Af985B52Cb';
// Audit AB-124: version 1's take names only the deal number, so a lying node or a dropped block can swap the deal under
// a taker. It is retired: no new deals and no takes on it; its makers can still cancel and anyone can return an
// expired deal. Version 3 takes deals.
export const RETIRED_TEMPLATE = 'afp-escrow-fee/1';
export const TAKES_DEALS = 'afp-escrow-fee/3';
export const RETIRED_WORDS = 'This is the old escrow (version 1): its take does not name the deal\'s terms, so this site no longer makes or takes deals on it. Its maker can still cancel a deal, and anyone can return one past its end date. Nothing was sent.';
export const ESCROW_FEE_BPS = 15n; // the contract's limit: each fee at most 0.15% of its side
export const maxEscrowFee = (amount) => (BigInt(amount) * ESCROW_FEE_BPS) / 10000n;
export const MAX_DAYS = 366;
export const DEAL_STATE = Object.freeze({ 1: 'open', 2: 'taken', 3: 'cancelled' });

export const ESCROW_SEL = Object.freeze({
  make: selector('make(address,uint256,address,uint256,address,uint64)'),
  take: selector('take(uint256,address,address,uint256,address,uint256,uint256,uint256)'), // version 3: names the maker and the terms (AB-124, AB-154)
  takeV1: selector('take(uint256,uint256,uint256)'), // version 1 (the first Base escrow, no longer listed)
  cancel: selector('cancel(uint256)'),
  cancelTo: selector('cancelTo(uint256,address)'), // version 3 only
  returnExpired: selector('returnExpired(uint256)'),
  getDeal: selector('getDeal(uint256)'),
  dealCount: selector('dealCount()'),
  feeTo: selector('feeTo()'),
});
export const MADE_TOPIC = topic('Made(uint256,address,address,address,uint256,address,uint256,uint64)');
// Each call carries its own gas limit (a token proxy like USDC plus up to four payments), so the wallet need not
// estimate; unused gas is not paid. e2e/evm-escrow.e2e.js sends every action with these limits.
export const ESCROW_GAS = Object.freeze({ make: '0x61a80', take: '0x927c0', cancel: '0x493e0', returnExpired: '0x493e0', cancelTo: '0x493e0' }); // 400k, 600k, 300k, 300k, 300k

// strict: a BigInt, safe whole Number or decimal digits only (AB-110)
const word = (n) => strictUint(n).toString(16).padStart(64, '0');
const addrWord = (a) => {
  const h = String(a).toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{40}$/.test(h)) throw new Error('An address must be 0x followed by 40 characters 0-9 and a-f. Nothing was sent.');
  return h.padStart(64, '0');
};
// a token side: the chain's own coin (NATIVE) or a checked token address
const side = (a, what) => (sameAddress(a, NATIVE) ? NATIVE : checkEvmAddress(a, what));
const hex = (v) => `0x${BigInt(v).toString(16)}`;
const call = (url, to, data, opts) => rpc(url, 'eth_call', [{ to, data }, 'latest'], opts);

/**
 * Checks the address runs exactly the published escrow, and on a mainnet that it is the pinned one (ESCROW_DEPLOYMENTS)
 * paying EVM_FEE_WALLET. expectChainId: the chain the page picked; a node on another chain is refused.
 * Returns { ok, reason?, address, template, feeTo, chainId }. Use this before showing deals or sending anything.
 */
export async function checkEvmEscrow(url, address, { feeTo: want, expectChainId, anyFeeWallet = false, testOnly, deployments } = {}, opts) {
  // another list of escrows only for tests, with the test-only key (AB-120); a page passing its own list changes nothing
  const pins = isTestKey(testOnly) && deployments ? deployments : ESCROW_DEPLOYMENTS;
  let a;
  try {
    a = checkEvmAddress(address, 'escrow address');
  } catch (e) {
    return { ok: false, reason: e.message };
  }
  // AB-150: the page must say which chain it is on. A node that answers a test chain id must never switch the
  // mainnet pin off, so a check without expectChainId is refused before the node is asked anything.
  if (!validChainId(expectChainId)) return { ok: false, reason: 'The page did not say which chain it is on, so the escrow was not checked.' };
  const chainId = await nodeChainId(url, opts);
  if (chainId === null) return { ok: false, reason: 'The node did not say which chain it is.' };
  if (chainId !== Number(expectChainId)) return { ok: false, reason: 'The node is on a different chain than the one picked.' };
  const pinned = Object.hasOwn(pins, chainId) ? pins[chainId] : undefined;
  // AB-116: only known TEST chains are test networks; every other chain (even one no list names) is a mainnet
  const mainnet = !isEvmTestChainId(chainId) || !!pinned;
  if (mainnet) {
    if (!pinned) return { ok: false, reason: 'The escrow is not on this chain yet.' };
    if (!sameAddress(pinned.feeTo, EVM_FEE_WALLET)) return { ok: false, reason: 'The escrow listed for this chain does not pay this site\'s fee wallet, so it is not used.' };
    if (!sameAddress(a, pinned.escrow)) return { ok: false, reason: `On this chain only the escrow ${pinned.escrow} is used, never another address.` };
    if (want !== undefined && !sameAddress(want, pinned.feeTo)) return { ok: false, reason: 'This site\'s fee wallet is not the one the escrow on this chain pays.' };
  }
  // the fee wallet is always checked: a page that forgets it is refused. Only a test network may say on purpose that
  // any fee wallet will do (practice coins), and only with anyFeeWallet: true.
  if (want === undefined && !(anyFeeWallet === true && !mainnet)) return { ok: false, reason: 'The page did not say which fee wallet the escrow must pay, so it was not checked.' };
  const c = await buildCheck(url, a, want, opts);
  if (c.ok && pinned && !sameAddress(c.feeTo, pinned.feeTo)) return { ok: false, reason: 'This escrow pays its fees to a different wallet than the pinned one.' };
  return c.ok ? { ...c, chainId } : c;
}

// A chain id a page can pass: a whole number above 0 (a number, or a string of digits).
export const validChainId = (id) => (typeof id === 'number' || (typeof id === 'string' && /^[0-9]{1,16}$/.test(id))) && Number.isSafeInteger(Number(id)) && Number(id) > 0;

// The chain id the node says, as a number; null when it gives no clear 0x number.
async function nodeChainId(url, opts) {
  try {
    const id = await rpc(url, 'eth_chainId', [], opts);
    return typeof id === 'string' && /^0x[0-9a-f]{1,16}$/i.test(id) ? Number(BigInt(id)) : null;
  } catch {
    return null;
  }
}

/**
 * Code and fee wallet only, NO address pin: only to confirm an escrow this page has just put on a chain (its address
 * then goes into ESCROW_DEPLOYMENTS in a reviewed PR). Never use it before showing deals or sending tokens.
 */
export async function checkEvmEscrowBuild(url, address, { feeTo: want } = {}, opts) {
  let a;
  try {
    a = checkEvmAddress(address, 'escrow address');
  } catch (e) {
    return { ok: false, reason: e.message };
  }
  if (want === undefined) return { ok: false, reason: 'The page did not say which fee wallet the escrow must pay, so it was not checked.' };
  return buildCheck(url, a, want, opts);
}

// code and fee wallet; want undefined = any fee wallet (only reached from checkEvmEscrow on a test network)
async function buildCheck(url, a, want, opts) {
  const code = await rpc(url, 'eth_getCode', [a, 'latest'], opts);
  if (!code || code === '0x') return { ok: false, reason: 'No contract at this address on this chain.' };
  const template = ESCROW_RUNTIME[await sha256Hex(hexToBytes(code))];
  if (!template) return { ok: false, reason: 'This contract is not the A Few Pools escrow.' };
  let feeTo;
  try {
    feeTo = strictAddressWord(strictWords(await call(url, a, ESCROW_SEL.feeTo, opts), 1, 'fee wallet')[0], 'fee wallet');
  } catch (e) {
    return { ok: false, reason: e.message };
  }
  if (want !== undefined && !sameAddress(feeTo, want)) return { ok: false, reason: 'This escrow pays its fees to a different wallet than this site\'s.' };
  return { ok: true, address: a, template, feeTo };
}

export async function readEvmDealCount(url, contract, opts) {
  return BigInt(`0x${strictWords(await call(url, contract, ESCROW_SEL.dealCount, opts), 1, 'deal count')[0]}`);
}

/** One deal. Times in ms (the contract keeps seconds). state: 'open', 'taken' or 'cancelled'. */
export async function readEvmDeal(url, contract, id, opts) {
  let w;
  try {
    w = strictWords(await call(url, contract, `${ESCROW_SEL.getDeal}${word(id)}`, opts), 12, 'deal');
  } catch {
    throw new Error('No deal with that number.');
  }
  const n = (i) => BigInt(`0x${w[i]}`);
  const state = DEAL_STATE[Number(n(9))];
  if (!state || n(9) > 3n) throw new Error('No deal with that number.');
  const addr = (i) => {
    try { return strictAddressWord(w[i], 'deal'); } catch { throw new Error('No deal with that number.'); }
  };
  const taker = addr(1);
  return {
    id: BigInt(id),
    maker: addr(0),
    taker: sameAddress(taker, NATIVE) ? null : taker, // null: anyone may take it (an open deal)
    sellToken: addr(2),
    sellAmount: n(3),
    wantToken: addr(4),
    wantAmount: n(5),
    deadlineMs: Number(n(6)) * 1000,
    createdMs: Number(n(7)) * 1000,
    closedMs: Number(n(8)) * 1000,
    state,
    payFee: n(10),
    getFee: n(11),
  };
}

/** The make transaction. taker: one wallet, or null/empty for anyone. The coin (NATIVE) goes as the value. */
export function buildEvmMake(contract, { sellToken: sellIn, sellAmount, wantToken: wantIn, wantAmount, taker, deadlineMs, template, nowMs = Date.now() }) {
  checkEvmAddress(contract, 'escrow address');
  // new deals only on version 3, whose take names the terms (AB-124); template is the one checkEvmEscrow returned
  if (template === RETIRED_TEMPLATE) throw new Error(RETIRED_WORDS);
  if (template !== TAKES_DEALS) throw new Error('Check the escrow first (its version is not known). Nothing was sent.');
  const sellToken = side(sellIn, 'token you put in');
  const wantToken = side(wantIn, 'token you want');
  const sa = strictUint(sellAmount);
  const wa = strictUint(wantAmount);
  if (sa <= 0n || wa <= 0n) throw new Error('Both amounts must be more than 0. Nothing was sent.');
  if (sameAddress(sellToken, wantToken)) throw new Error('Pick two different tokens. Nothing was sent.');
  const t = taker ? checkEvmAddress(taker, 'taker address') : NATIVE;
  if (!(deadlineMs > nowMs) || deadlineMs > nowMs + MAX_DAYS * 86_400_000) throw new Error('The end date must be in the future and at most 366 days away. Nothing was sent.');
  return {
    to: contract,
    data: `${ESCROW_SEL.make}${addrWord(sellToken)}${word(sa)}${addrWord(wantToken)}${word(wa)}${addrWord(t)}${word(Math.floor(deadlineMs / 1000))}`,
    value: sameAddress(sellToken, NATIVE) ? hex(sa) : '0x0',
    gas: ESCROW_GAS.make,
  };
}

/**
 * The take transaction for a deal read from the chain (readEvmDeal). payFee / getFee: at most 0.15% of each side.
 * template: the escrow's version from checkEvmEscrow. Version 3 sends the maker and the terms shown to the taker (both
 * tokens and amounts), and the contract refuses the take if the stored deal is different (AB-124, AB-154).
 */
export function buildEvmTake(contract, deal, { payFee, getFee, template, nowMs = Date.now() }) {
  checkEvmAddress(contract, 'escrow address');
  if (template === RETIRED_TEMPLATE) throw new Error(RETIRED_WORDS);
  if (template !== TAKES_DEALS) throw new Error('Check the escrow first (its version is not known). Nothing was sent.');
  if (deal.state !== 'open') throw new Error('This deal is not open any more. Nothing was sent.');
  if (!(nowMs < deal.deadlineMs)) throw new Error('This deal has passed its end date. Nothing was sent.');
  bigints(deal);
  // a negative BigInt reaches the 0.15% check below; anything that is not a whole number is refused (AB-110)
  const pf = typeof payFee === 'bigint' ? payFee : strictUint(payFee);
  const gf = typeof getFee === 'bigint' ? getFee : strictUint(getFee);
  if (pf < 0n || gf < 0n || pf > maxEscrowFee(deal.wantAmount) || gf > maxEscrowFee(deal.sellAmount)) throw new Error('The fee can be at most 0.15% of each side. Nothing was sent.');
  return {
    to: contract,
    data: `${ESCROW_SEL.take}${word(deal.id)}${addrWord(checkEvmAddress(deal.maker, 'maker'))}${addrWord(deal.sellToken)}${word(deal.sellAmount)}${addrWord(deal.wantToken)}${word(deal.wantAmount)}${word(pf)}${word(gf)}`,
    value: sameAddress(deal.wantToken, NATIVE) ? hex(deal.wantAmount + pf) : '0x0',
    gas: ESCROW_GAS.take,
  };
}

export const buildEvmCancel = (contract, id) => ({ to: contract, data: `${ESCROW_SEL.cancel}${word(id)}`, value: '0x0', gas: ESCROW_GAS.cancel });
/** Version 3 only: the maker cancels and the tokens go to `to`, another wallet of theirs (e.g. a token froze the maker). */
export function buildEvmCancelTo(contract, id, to) {
  const a = checkEvmAddress(to, 'wallet to send the tokens to');
  if (sameAddress(a, NATIVE) || sameAddress(a, contract)) throw new Error('Send them to a wallet address (not the escrow). Nothing was sent.');
  return { to: contract, data: `${ESCROW_SEL.cancelTo}${word(id)}${addrWord(a)}`, value: '0x0', gas: ESCROW_GAS.cancelTo };
}
export const buildEvmReturn = (contract, id) => ({ to: contract, data: `${ESCROW_SEL.returnExpired}${word(id)}`, value: '0x0', gas: ESCROW_GAS.returnExpired });

/** What a take pays and gets, for the "Check before you sign" box. */
export function takeSummary(deal, { payFee, getFee }) {
  bigints(deal);
  const pf = strictUint(payFee);
  const gf = strictUint(getFee);
  return { pay: deal.wantAmount + pf, get: deal.sellAmount - gf, makerGets: deal.wantAmount, fees: { want: pf, sell: gf } };
}

// a deal's amounts must be BigInts read from the chain (readEvmDeal), never text from a link: '100' + 0n is '1000'
function bigints(deal) {
  if (typeof deal?.wantAmount !== 'bigint' || typeof deal?.sellAmount !== 'bigint' || deal.wantAmount < 0n || deal.sellAmount < 0n) throw new Error('The deal\'s amounts were not read from the chain. Nothing was sent.');
}

/** The deal number from a make transaction's receipt. */
export function dealIdFromReceipt(receipt, contract) {
  const log = (receipt.logs ?? []).find((l) => sameAddress(l.address, contract) && l.topics?.[0] === MADE_TOPIC);
  if (!log) throw new Error('The transaction did not make a deal.');
  return BigInt(log.topics[1]);
}

/**
 * For an escrow that is NOT pinned (a test network, someone else's copy): was it made the honest way? Different
 * creation code can write deals into the contract's storage and then put the published runtime code there, which
 * the code check alone can't see (AB-101). This checks that transaction `txHash` created exactly `address` and that
 * its input is exactly escrowDeployData(bytecode, feeTo): the published creation code and nothing else.
 * Returns { ok, reason? }.
 */
export async function checkEvmEscrowCreation(url, address, txHash, { bytecode, feeTo }, opts) {
  try {
    const a = checkEvmAddress(address, 'escrow address');
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(txHash))) return { ok: false, reason: 'That is not a transaction hash.' };
    const expected = escrowDeployData(bytecode, feeTo).toLowerCase();
    const tx = await rpc(url, 'eth_getTransactionByHash', [txHash], opts);
    if (!tx || typeof tx !== 'object') return { ok: false, reason: 'The node does not know that transaction.' };
    if (tx.to !== null && tx.to !== undefined) return { ok: false, reason: 'That transaction did not create a contract by itself (it called another contract).' };
    if (typeof tx.input !== 'string' || tx.input.toLowerCase() !== expected) return { ok: false, reason: 'This escrow was not made with the published code and this fee wallet: don\'t use it.' };
    const r = await rpc(url, 'eth_getTransactionReceipt', [txHash], opts);
    if (!r || r.status !== '0x1' || typeof r.contractAddress !== 'string' || !sameAddress(r.contractAddress, a)) {
      return { ok: false, reason: 'That transaction did not create this address.' };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

/** The creation code for a new escrow paying its fees to feeTo (bytecode: evm/build/EscrowFee.json). */
export function escrowDeployData(bytecode, feeTo) {
  if (!/^0x([0-9a-fA-F]{2})+$/.test(String(bytecode))) throw new Error('The contract build did not load. Nothing was sent.');
  const to = checkEvmAddress(feeTo, 'fee wallet');
  if (sameAddress(to, NATIVE)) throw new Error('A fee wallet is needed. Nothing was sent.');
  return `${bytecode}${addrWord(to)}`;
}
