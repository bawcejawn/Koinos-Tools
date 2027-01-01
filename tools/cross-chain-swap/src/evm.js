// The EVM side of a cross-chain swap: reads (plain JSON-RPC, read methods only) and transactions the person's
// own wallet (MetaMask or any EIP-1193 wallet) signs and sends. This file never sees a private key.
// No dependencies: Node 22+ and the browser.

import { keccak256 } from './keccak.js';
import { EVM_MAINNET_IDS, assertCanLock, isEvmTestChainId } from './chains.js';
import { refundTimeProblem } from './finality.js';

// SHA-256 of the deployed (runtime) code of every HtlcSwap build the pages accept -> template. The newest equals
// evm/runtime.sha256 (a test checks it). A contract with any other code is refused. Version 1 is no longer accepted:
// a claim whose payment failed (a frozen USDC address) reverted, showing the secret (fix 3); it was never listed.
export const RUNTIME_CODE = Object.freeze({
  // version 4 (audit 2026-12-11): a sender locks with a hashlock only once (AB-149), and a claim whose token moves
  // only part of the amount counts as paid with PaidShort instead of reverting with the secret in it (AB-152).
  // Versions 1 to 3 were never deployed and are not accepted.
  '5c01cd3fbf6645296c53c90d707a186708a7a385c70e05191dfe67fafa2f1fd3': 'koinos-tools-htlc/4',
  // A Few Pools' fee version (evm/HtlcSwapFee.sol, = evm/runtime-fee.sha256): a claim pays amount - fee to the
  // receiver and the fee to the contract's fixed feeTo wallet. Same code on every deployment: check feeTo() too.
  // Version 3 (audit 2026-12-11): AB-149 and AB-152 as above. Versions 1 and 2 were never deployed.
  '1697ec78a6573cdaa758ebeff3266c69414ed3083c2903cf4ca7a4674df43072': 'afp-htlc-fee/3',
});
export const FEE_TEMPLATE = 'afp-htlc-fee/3';
// AB-151: SHA-256 of the creation code deployEvmHtlc may send (= evm/creation.sha256, a test checks it): the build
// file the page loads is checked before the wallet is asked, so a changed HtlcSwap.json can't deploy other code.
export const CREATION_CODE = Object.freeze({
  b6fe3d6417abab756a7f1c3a7ba9e2b972b03192e067c35d117c46a621ab3085: 'koinos-tools-htlc/4',
});
export const FEE_BPS = 15n; // the fee contract's limit: at most 0.15% of a lock's amount
export const maxEvmFee = (amount) => (BigInt(amount) * FEE_BPS) / 10000n;
export const NATIVE = '0x0000000000000000000000000000000000000000';
export const READ_METHODS = ['eth_chainId', 'eth_call', 'eth_getCode', 'eth_getBalance', 'eth_getBlockByNumber', 'eth_getTransactionReceipt', 'eth_getTransactionByHash'];
const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const U256 = 2n ** 256n - 1n;

const bytesToHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export function hexToBytes(hex) {
  const h = String(hex).replace(/^0x/, '');
  if (h.length % 2 || /[^0-9a-fA-F]/.test(h)) throw new Error('Bad hex.');
  return Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
}
export const selector = (signature) => `0x${bytesToHex(keccak256(signature).slice(0, 4))}`;
export const topic = (signature) => `0x${bytesToHex(keccak256(signature))}`;

export const SEL = Object.freeze({
  lock: selector('lock(address,address,uint256,bytes32,uint64)'),
  lockFee: selector('lock(address,address,uint256,bytes32,uint64,uint256)'),
  payOutFee: selector('payOutFee(uint256)'),
  feeTo: selector('feeTo()'),
  claim: selector('claim(uint256,bytes32)'),
  refund: selector('refund(uint256)'),
  refundTo: selector('refundTo(uint256,address)'),
  payOut: selector('payOut(uint256)'),
  transfer: selector('transfer(address,uint256)'),
  getLock: selector('getLock(uint256)'),
  lockCount: selector('lockCount()'),
  hashlockUsed: selector('hashlockUsed(address,bytes32)'),
  template: selector('TEMPLATE()'),
  balanceOf: selector('balanceOf(address)'),
  allowance: selector('allowance(address,address)'),
  approve: selector('approve(address,uint256)'),
  decimals: selector('decimals()'),
  symbol: selector('symbol()'),
});
export const LOCKED_TOPIC = topic('Locked(uint256,address,address,address,uint256,bytes32,uint64)');
export const LOCKED_FEE_TOPIC = topic('Locked(uint256,address,address,address,uint256,bytes32,uint64,uint256)');

// ---------- addresses ----------

/** EIP-55 checksum form of an address. */
export function toChecksum(address) {
  const lower = String(address).toLowerCase().replace(/^0x/, '');
  const hash = bytesToHex(keccak256(lower));
  let out = '0x';
  for (let i = 0; i < 40; i += 1) out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  return out;
}

/** A typed EVM address, checked: 0x and 40 hex digits; if it mixes upper and lower case, the checksum must match. */
export function checkEvmAddress(text, what = 'address') {
  const a = String(text ?? '').trim();
  if (!HEX_ADDRESS.test(a)) throw new Error(`The ${what} must be 0x followed by 40 characters 0-9 and a-f.`);
  const body = a.slice(2);
  const mixed = body !== body.toLowerCase() && body !== body.toUpperCase();
  if (mixed && toChecksum(a) !== a) throw new Error(`The ${what} has a typo (its capital letters don't match its checksum).`);
  if (/^0x0{40}$/.test(a)) throw new Error(`The ${what} can't be the zero address.`);
  return toChecksum(a);
}

export const sameAddress = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// ---------- ABI words ----------

/**
 * A whole number for a contract call: a BigInt, a safe whole Number, or decimal digits. Anything else (true, '0x10',
 * ' 12', 1.5, null, an object) is refused rather than turned into some number (audit AB-110). Returns a BigInt.
 */
export function strictUint(n) {
  let v;
  if (typeof n === 'bigint') v = n;
  else if (typeof n === 'number' && Number.isSafeInteger(n)) v = BigInt(n);
  else if (typeof n === 'string' && /^[0-9]{1,78}$/.test(n)) v = BigInt(n);
  else throw new Error('A number this page did not expect. Nothing was sent.');
  if (v < 0n || v > U256) throw new Error('Number out of range.');
  return v;
}
const word = (n) => strictUint(n).toString(16).padStart(64, '0');
const addrWord = (a) => String(a).toLowerCase().replace(/^0x/, '').padStart(64, '0');
const b32Word = (h) => {
  const x = String(h).toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(x)) throw new Error('A 32-byte value must be 64 hex characters.');
  return x;
};
const words = (data) => (String(data).replace(/^0x/, '').match(/.{64}/g) ?? []);
const wordAddr = (w) => toChecksum(`0x${w.slice(24)}`);

/**
 * A node's answer as exactly `count` 32-byte words: only 0x and hex, no missing or extra bytes. A lying node's odd
 * answer is refused instead of being cut, padded or read loosely.
 */
export function strictWords(data, count, what = 'answer') {
  const h = String(data ?? '');
  if (!/^0x([0-9a-fA-F]{64})*$/.test(h)) throw new Error(`The node's ${what} is not in the expected format.`);
  const w = h.slice(2).toLowerCase().match(/.{64}/g) ?? [];
  if (count !== undefined && w.length !== count) throw new Error(`The node's ${what} is not in the expected format.`);
  return w;
}
/** An address word: the high 12 bytes must be zero (a dirty word is refused, never cut). */
export function strictAddressWord(w, what = 'address') {
  if (!/^0{24}[0-9a-f]{40}$/.test(String(w))) throw new Error(`The node's ${what} is not a clean address.`);
  return toChecksum(`0x${w.slice(24)}`);
}
// The largest approval these tools ever build: far above any real amount (2^128 base units), far below "unlimited".
export const MAX_APPROVE = 2n ** 128n - 1n;

// ---------- reads ----------

export async function rpc(url, method, params = [], { timeoutMs = 20_000, fetchFn = globalThis.fetch } = {}) {
  if (!READ_METHODS.includes(method)) throw new Error(`${method} is not a read method this tool may call`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: controller.signal });
  } catch {
    throw new Error(controller.signal.aborted ? 'The node did not answer in time.' : 'Could not reach the node.');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`The node answered HTTP ${res.status}.`);
  const body = await res.json().catch(() => null);
  if (!body || typeof body !== 'object') throw new Error('The node\'s answer is not JSON.');
  if (body.error) throw new Error(`The node said: ${String(body.error.message ?? 'error').slice(0, 200)}`);
  return body.result;
}

const call = (url, to, data, opts) => rpc(url, 'eth_call', [{ to, data }, 'latest'], opts);

export async function readChainId(url, opts) {
  return Number(BigInt(await rpc(url, 'eth_chainId', [], opts)));
}

/** The node must be on the chain picked; a test network picked never talks to a mainnet node. */
export async function checkEvmChain(url, chain, opts) {
  if (chain?.network !== 'test' && chain?.network !== 'mainnet') throw new Error('Unknown network. Nothing was sent.');
  const id = await readChainId(url, opts);
  if (chain.network === 'test' && (EVM_MAINNET_IDS.includes(id) || !isEvmTestChainId(id))) throw new Error('This node is an EVM MAINNET (or a chain this page does not know as a test network), but a test network was picked. Nothing was sent.');
  if (id !== chain.chainId) throw new Error(`This node is chain ${id}, not ${chain.label} (${chain.chainId}). Nothing was sent.`);
  return id;
}

export async function sha256Hex(bytes) {
  return bytesToHex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)));
}

/** Checks the address runs exactly a swap contract this repo published. Returns { ok, reason?, template }. */
export async function readEvmHtlc(url, address, opts) {
  let a;
  try {
    a = checkEvmAddress(address, 'swap contract address');
  } catch (e) {
    return { ok: false, reason: e.message };
  }
  const code = await rpc(url, 'eth_getCode', [a, 'latest'], opts);
  if (!code || code === '0x') return { ok: false, reason: 'No contract at this address on this chain.' };
  const template = RUNTIME_CODE[await sha256Hex(hexToBytes(code))];
  if (!template) return { ok: false, reason: 'This contract is not a swap contract published by Koinos Tools.' };
  if (template !== FEE_TEMPLATE) return { ok: true, address: a, template, fee: false };
  // the fee version: its fee wallet is a value, not code, so it is read here (callers compare it with the one they expect)
  let feeTo;
  try {
    feeTo = strictAddressWord(strictWords(await call(url, a, SEL.feeTo, opts), 1, 'fee wallet')[0], 'fee wallet');
  } catch {
    return { ok: false, reason: 'The swap contract did not say its fee wallet clearly.' };
  }
  return { ok: true, address: a, template, fee: true, feeTo };
}

export const STATE = Object.freeze({ 1: 'locked', 2: 'claimed', 3: 'refunded' });

/**
 * One lock (contract version 2, or the fee version). Times in ms (the contract keeps seconds). payout: 1 paid,
 * 2 waiting (payOut). fee: the part of amount that goes to the fee wallet on a claim (0n on the no-fee contract);
 * feePayout: 0 none, 1 paid, 2 waiting (payOutFee). The receiver gets amount - fee.
 */
export async function readEvmLock(url, contract, id, opts) {
  let w;
  let addr;
  try {
    w = strictWords(await call(url, contract, `${SEL.getLock}${word(id)}`, opts), undefined, 'lock');
    if (w.length !== 11 && w.length !== 13) throw new Error('size');
    addr = [0, 1, 2].map((i) => strictAddressWord(w[i], 'lock'));
  } catch {
    throw new Error('No lock with that number.');
  }
  return {
    id: BigInt(id),
    sender: addr[0],
    receiver: addr[1],
    token: addr[2],
    amount: BigInt(`0x${w[3]}`),
    hashlock: w[4],
    deadline: Number(BigInt(`0x${w[5]}`)) * 1000,
    createdAt: Number(BigInt(`0x${w[6]}`)) * 1000,
    closedAt: Number(BigInt(`0x${w[7]}`)) * 1000,
    state: Number(BigInt(`0x${w[8]}`)),
    secret: /^0+$/.test(w[9]) ? '' : w[9],
    payout: Number(BigInt(`0x${w[10]}`)),
    fee: w.length === 13 ? BigInt(`0x${w[11]}`) : 0n,
    feePayout: w.length === 13 ? Number(BigInt(`0x${w[12]}`)) : 0,
  };
}

/** AB-149: has `sender` locked with this hashlock on this contract before (version 4 and the fee version 3)? */
export async function readHashlockUsed(url, contract, sender, hashlock, opts) {
  const w = strictWords(await call(url, contract, `${SEL.hashlockUsed}${addrWord(sender)}${b32Word(hashlock)}`, opts), 1, 'answer')[0];
  if (!/^0{63}[01]$/.test(w)) throw new Error('The swap contract gave a broken answer.');
  return w.endsWith('1');
}

/** AB-149: the newest lock by `sender` with this hashlock, searching the newest `depth` locks (null: none there). */
export async function findEvmLock({ url, contract, sender, hashlock, depth = 30 }, opts) {
  const count = BigInt(`0x${strictWords(await call(url, contract, SEL.lockCount, opts), 1, 'lock count')[0]}`);
  const want = String(hashlock).toLowerCase().replace(/^0x/, '');
  for (let id = count; id >= 1n && id > count - BigInt(depth); id -= 1n) {
    const l = await readEvmLock(url, contract, id, opts);
    if (sameAddress(l.sender, sender) && l.hashlock === want) return l;
  }
  return null;
}

/**
 * Fix 3: would the token (or the chain's own coin) pay `to` from the swap contract right now? Asks the node to run
 * the payment as the swap contract (eth_call: nothing is sent, and the secret is never shown). USDC refuses a
 * frozen address and every payment while paused. Returns { ok } or { ok: false, reason }. Use amount 0 before
 * anything is locked (USDC still checks a frozen address), and the locked amount before a claim.
 * gas: run the read with this gas limit (PAY_CHECK_GAS: does the payment fit in half the contract's payment gas?).
 */
export async function canReceive(url, { contract, token, to, amount, gas }, opts) {
  const tx = sameAddress(token, NATIVE)
    ? { from: contract, to, value: `0x${BigInt(amount).toString(16)}`, data: '0x' }
    : { from: contract, to: token, data: `${SEL.transfer}${addrWord(to)}${word(amount)}` };
  if (gas !== undefined) tx.gas = `0x${BigInt(gas).toString(16)}`;
  const refused = (why) => ({ ok: false, reason: `The ${sameAddress(token, NATIVE) ? 'chain' : 'token'} would not pay ${to} right now (${why}). The address may be frozen by the token's issuer, or the token's transfers paused.` });
  try {
    const out = await rpc(url, 'eth_call', [tx, 'latest'], opts);
    const w = words(out ?? '0x');
    if (!sameAddress(token, NATIVE) && w.length && BigInt(`0x${w[0]}`) === 0n) return refused('it answered no');
    return { ok: true };
  } catch (e) {
    if (/did not answer|Could not reach|HTTP|not JSON/.test(e.message)) throw e;
    return refused(String(e.message).replace(/^The node said: /, '').slice(0, 120));
  }
}

function decodeString(data) {
  const w = words(data);
  if (w.length < 2) return '';
  const len = Number(BigInt(`0x${w[1]}`));
  const hex = w.slice(2).join('').slice(0, len * 2);
  return new TextDecoder().decode(hexToBytes(hex));
}

/**
 * A token's own symbol as the pages show it (audit AB-117): only A-Z a-z 0-9 . _ - kept, at most 12, '?' when nothing
 * is left. The same rule as the Koinos escrow's safeSymbol, so a symbol can't carry spaces, brackets or words like
 * "USDC (verified)" into a review sentence. The token is always named by its address next to it.
 */
export const safeSymbol = (s) => String(s ?? '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 12) || '?';

/** symbol and decimals of a token (the chain's own coin for NATIVE). */
export async function readEvmToken(url, chain, token, opts) {
  if (sameAddress(token, NATIVE)) return { address: NATIVE, symbol: chain.symbol, decimals: 18, native: true };
  const code = await rpc(url, 'eth_getCode', [token, 'latest'], opts);
  if (!code || code === '0x') throw new Error('No token contract at that address on this chain.');
  let decimals;
  try {
    decimals = Number(BigInt(`0x${strictWords(await call(url, token, SEL.decimals, opts), 1, 'decimals')[0]}`));
  } catch {
    throw new Error('This token reports strange decimals.');
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error('This token reports strange decimals.');
  const symbol = safeSymbol(decodeString(await call(url, token, SEL.symbol, opts).catch(() => '0x')));
  return { address: toChecksum(token), symbol, decimals, native: false };
}

export async function readEvmBalance(url, token, owner, opts) {
  if (sameAddress(token, NATIVE)) {
    const v = await rpc(url, 'eth_getBalance', [owner, 'latest'], opts);
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(String(v))) throw new Error('The node\'s balance is not in the expected format.');
    return BigInt(v);
  }
  return BigInt(`0x${strictWords(await call(url, token, `${SEL.balanceOf}${addrWord(owner)}`, opts), 1, 'balance')[0]}`);
}

export async function readEvmAllowance(url, token, owner, spender, opts) {
  return BigInt(`0x${strictWords(await call(url, token, `${SEL.allowance}${addrWord(owner)}${addrWord(spender)}`, opts), 1, 'allowance')[0]}`);
}

/** Chain time: the newest block's time, in ms. */
export async function evmNow(url, opts) {
  const b = await rpc(url, 'eth_getBlockByNumber', ['latest', false], opts);
  return Number(BigInt(b.timestamp)) * 1000;
}

/**
 * AB-110 (A Few Pools audit): the time of the newest FINAL block, in ms (the node's 'finalized' block: one no reorg
 * can undo). A lock made before it can no longer vanish. Throws in plain words when the node can't say.
 */
export async function evmFinalNow(url, opts) {
  let b;
  try {
    b = await rpc(url, 'eth_getBlockByNumber', ['finalized', false], opts);
  } catch (e) {
    if (/did not answer|Could not reach|HTTP|not JSON/.test(e.message)) throw e;
    b = null;
  }
  if (!b || !/^0x[0-9a-fA-F]{1,16}$/.test(String(b.timestamp))) throw new Error('This node did not say which of its blocks are final, so it can\'t be checked that the lock can no longer be undone.');
  return Number(BigInt(b.timestamp)) * 1000;
}

/** AB-110: '' when lock `id` can be refunded now (open, and its deadline in a final block), else why not. */
export async function evmRefundProblem(url, contract, id, opts) {
  const l = await readEvmLock(url, contract, id, opts);
  if (l.state !== 1) return 'This lock is already closed.';
  return refundTimeProblem(l, await evmFinalNow(url, opts));
}

// ---------- transactions (built here, signed and sent by the wallet) ----------

// fee: only for the fee contract (afp-htlc-fee/3), and then always given (0n for none); at most maxEvmFee(amount).
export function buildEvmLock(contract, { receiver, token, amount, hashlock, deadlineMs, fee }) {
  const seconds = BigInt(Math.floor(deadlineMs / 1000));
  if (fee !== undefined && (BigInt(fee) < 0n || BigInt(fee) > maxEvmFee(amount))) throw new Error('The fee can be at most 0.15% of the amount. Nothing was sent.');
  const head = `${addrWord(receiver)}${addrWord(token)}${word(amount)}${b32Word(hashlock)}${word(seconds)}`;
  return {
    to: contract,
    data: fee === undefined ? `${SEL.lock}${head}` : `${SEL.lockFee}${head}${word(fee)}`,
    value: sameAddress(token, NATIVE) ? `0x${BigInt(amount).toString(16)}` : '0x0',
  };
}
/** An approval for exactly `amount` (a BigInt only; 0 clears an old allowance, as USDT needs). Never unlimited: anything above MAX_APPROVE is refused. */
export function buildEvmApprove(token, spender, amount) {
  if (typeof amount !== 'bigint' || amount < 0n || amount > MAX_APPROVE) throw new Error('An approval must be for an exact amount, never unlimited. Nothing was sent.');
  return { to: token, data: `${SEL.approve}${addrWord(spender)}${word(amount)}`, value: '0x0' };
}
// A claim carries its own gas limit (enough for a USDC proxy and a waiting payment), so the wallet need not ask a
// node to estimate it: that would show the secret to the wallet's node before the person confirms. Unused gas is
// not paid. Arbitrum counts the cost of posting to Ethereum inside the gas limit, so it gets much more.
// 700000: the claim, plus the contract's fixed PAY_GAS and four balance reads for the payment (lowest passing claim
// about 551,000 since AB-115; e2e/swap.e2e.js keeps this 15% above it)
export const CLAIM_GAS = '0xaae60';
// The contract gives a payment PAY_GAS (HtlcSwap.sol). Before a first claim, the payment must work as a read
// (eth_call) with half of it, plus the 21,000 every transaction costs. A read, not eth_estimateGas: on Arbitrum an
// estimate also counts the cost of posting to Ethereum, which a payment inside the contract never pays.
export const PAY_GAS = 200_000n;
export const PAY_CHECK_GAS = PAY_GAS / 2n + 21_000n;
export const CLAIM_GAS_BY_CHAIN = Object.freeze({ 42161: '0x7a1200', 421614: '0x7a1200' }); // 8000000
// The fee contract makes two payments in a claim and reserves gas for both up front (its lowest passing claim is
// about 1,047,000 gas since AB-115 added the payee's balance reads): 1,300,000 (e2e/evm-fee-gas.e2e.js checks this
// limit, and that it is at least 15% above the lowest).
export const CLAIM_GAS_FEE = '0x13d620';
export const buildEvmClaim = (contract, id, secret, chain, { fee = false } = {}) => ({
  to: contract, data: `${SEL.claim}${word(id)}${b32Word(secret)}`, value: '0x0', gas: CLAIM_GAS_BY_CHAIN[chain?.chainId] ?? (fee ? CLAIM_GAS_FEE : CLAIM_GAS),
});
export const buildEvmPayOutFee = (contract, id) => ({ to: contract, data: `${SEL.payOutFee}${word(id)}`, value: '0x0' });
export const buildEvmRefund = (contract, id) => ({ to: contract, data: `${SEL.refund}${word(id)}`, value: '0x0' });
/** The lock's sender only, from the deadline on (AB-115): the refund goes to `to`, another wallet of theirs. */
export function buildEvmRefundTo(contract, id, to) {
  if (!HEX_ADDRESS.test(String(to)) || /^0x0{40}$/.test(to) || String(to).toLowerCase() === String(contract).toLowerCase()) throw new Error('Enter the wallet the refund should go to (not the swap contract). Nothing was sent.');
  to = checkEvmAddress(to, 'refund wallet'); // AB-133: a mixed-case address with a wrong checksum is a typo
  return { to: contract, data: `${SEL.refundTo}${word(id)}${addrWord(to)}`, value: '0x0' };
}
export const buildEvmPayOut = (contract, id) => ({ to: contract, data: `${SEL.payOut}${word(id)}`, value: '0x0' });

// the spender an approve call names (null when its address word has anything in the upper 12 bytes)
const approveSpender = (data) => {
  const d = String(data);
  return /^0{24}$/.test(d.slice(10, 34)) ? `0x${d.slice(34, 74)}` : null;
};

/**
 * lockRules: { swaps, deployments } for tests only (the mainnet switch and listed contracts of chains.js otherwise).
 * Has the wallet send tx from `from`, after checking it is on the right chain (and asking it to switch).
 * Returns the receipt once mined. wallet: an EIP-1193 provider (window.ethereum).
 */
// The node and the wallet must both be on the chain picked (the wallet is asked to switch), and the wallet must
// still be connected to `from`. Throws in plain words; nothing is sent before this passes.
async function readyWallet({ wallet, url, chain, from, onStep }) {
  await checkEvmChain(url, chain);
  let walletChain = Number(BigInt(await wallet.request({ method: 'eth_chainId' })));
  if (walletChain !== chain.chainId) {
    onStep('switch');
    await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexChain(chain) }] });
    walletChain = Number(BigInt(await wallet.request({ method: 'eth_chainId' })));
    if (walletChain !== chain.chainId) throw new Error(`Your wallet is not on ${chain.label}. Switch it there and try again. Nothing was sent.`);
  }
  const accounts = await wallet.request({ method: 'eth_accounts' });
  if (!Array.isArray(accounts) || !accounts.some((a) => sameAddress(a, from))) throw new Error('The wallet account changed. Connect again. Nothing was sent.');
}

async function waitForReceipt(url, hash, waitMs, sleep) {
  const until = Date.now() + waitMs;
  for (;;) {
    const r = await rpc(url, 'eth_getTransactionReceipt', [hash]).catch(() => null);
    if (r) {
      if (r.status !== '0x1') throw Object.assign(new Error(`The transaction failed on the chain (${hash}). The coins did not move.`), { revertedInBlock: true });
      return r;
    }
    if (Date.now() > until) throw new Error(`Sent (${hash}), but it was not confirmed in time. Look it up before trying again.`);
    await sleep(2000);
  }
}

const HASH = /^0x[0-9a-fA-F]{64}$/;
/** A transaction's receipt, or null while it is not mined (or unknown to this node). Read only. */
export async function evmReceipt(url, hash) {
  if (!HASH.test(String(hash))) throw new Error('Not a transaction hash.');
  return (await rpc(url, 'eth_getTransactionReceipt', [hash])) ?? null;
}
// Sent along with every transaction: a wallet that moved to another chain since the check refuses to sign.
const hexChain = (chain) => `0x${chain.chainId.toString(16)}`;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Has the wallet send tx from `from`, after checking it is on the right chain (and asking it to switch).
 * Returns the receipt once mined. wallet: an EIP-1193 provider (window.ethereum).
 */
export async function sendEvmTx({ wallet, url, chain, from, tx, waitMs = 180_000, sleep = pause, onStep = () => {}, lockRules = {} }) {
  // the approval before a new lock on a mainnet only while the mainnet switch is on (the lock itself: sendWalletTx)
  // the spender of that approval must be the listed swap contract on a mainnet (AFP-O01)
  if (String(tx?.data).slice(0, 10).toLowerCase() === SEL.approve) assertCanLock(chain, { ...lockRules, contract: approveSpender(tx.data) });
  return sendWalletTx({ wallet, url, chain, from, tx, waitMs, sleep, onStep, lockRules });
}

/**
 * sendEvmTx without the approval gate, for other tools that keep their own mainnet switch (A Few Pools' EVM escrow
 * pages): the same chain, wallet and account checks, then the wallet sends tx. Swap locks still need the switch.
 */
export async function sendWalletTx({ wallet, url, chain, from, tx, waitMs = 180_000, sleep = pause, onStep = () => {}, lockRules = {} }) {
  // a new swap lock on a mainnet only while the cross-chain mainnet switch is on, whoever sends it
  if ([SEL.lock, SEL.lockFee].includes(String(tx?.data).slice(0, 10).toLowerCase())) assertCanLock(chain, { ...lockRules, contract: tx.to });
  await readyWallet({ wallet, url, chain, from, onStep });
  onStep('sign');
  const hash = await wallet.request({ method: 'eth_sendTransaction', params: [{ from, ...(tx.to === undefined ? {} : { to: tx.to }), data: tx.data, value: tx.value, ...(tx.gas ? { gas: tx.gas } : {}), chainId: hexChain(chain) }] });
  if (!HASH.test(String(hash))) throw new Error('The wallet did not send it.');
  onStep('wait', { hash }); // AB-149: the page keeps the hash before waiting, so a failed wait never invites a second lock
  const r = await waitForReceipt(url, hash, waitMs, sleep);
  if (tx.to === undefined ? (r.to || !r.contractAddress) : !sameAddress(r.to, tx.to)) throw new Error(tx.to === undefined ? 'The wallet did not create a contract with it.' : 'The wallet sent it to another address.');
  return { hash, receipt: r };
}

/**
 * Puts the swap contract on a chain: the wallet sends the published build, then the new contract's code is checked
 * against RUNTIME_CODE. bytecode: the creation code from evm/build/HtlcSwap.json; it must match CREATION_CODE before
 * the wallet is asked (AB-151). A chain that is not on the test list (EVM_TEST_IDS) is a mainnet: refused unless the
 * caller says network 'mainnet' for a mainnet chain (Carl's own ticked step on the page; Claude never runs it).
 */
export async function deployEvmHtlc({ wallet, url, chain, from, bytecode, network = 'test', waitMs = 180_000, sleep = pause, onStep = () => {} }) {
  if (!/^0x([0-9a-fA-F]{2})+$/.test(String(bytecode))) throw new Error('The contract build did not load. Nothing was sent.');
  if (!CREATION_CODE[await sha256Hex(hexToBytes(bytecode))]) throw new Error('This is not the swap contract build published by Koinos Tools. Nothing was sent.');
  if (!isEvmTestChainId(chain?.chainId) && !(network === 'mainnet' && chain?.network === 'mainnet')) {
    throw new Error('This is a mainnet: the swap contract is put there only as the mainnet step. Nothing was sent.');
  }
  await readyWallet({ wallet, url, chain, from, onStep });
  onStep('sign');
  const hash = await wallet.request({ method: 'eth_sendTransaction', params: [{ from, data: bytecode, value: '0x0', chainId: hexChain(chain) }] });
  if (!HASH.test(String(hash))) throw new Error('The wallet did not send it.');
  onStep('wait');
  const r = await waitForReceipt(url, hash, waitMs, sleep);
  if (r.to || !r.contractAddress) throw new Error('The wallet did not create a contract with it.');
  onStep('confirm');
  const h = await readEvmHtlc(url, r.contractAddress);
  if (!h.ok) throw new Error(`Sent, but the new contract does not read back as expected: ${h.reason}`);
  return { hash, address: h.address, receipt: r };
}

/** The lock number from a lock transaction's receipt. */
export function lockIdFromReceipt(receipt, contract) {
  const log = (receipt.logs ?? []).find((l) => sameAddress(l.address, contract) && (l.topics?.[0] === LOCKED_TOPIC || l.topics?.[0] === LOCKED_FEE_TOPIC));
  if (!log) throw new Error('The lock transaction has no Locked event.');
  return BigInt(log.topics[1]);
}
