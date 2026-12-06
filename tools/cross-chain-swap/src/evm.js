// The EVM side of a cross-chain swap: reads (plain JSON-RPC, read methods only) and transactions the person's
// own wallet (MetaMask or any EIP-1193 wallet) signs and sends. This file never sees a private key.
// No dependencies: Node 22+ and the browser.

import { keccak256 } from './keccak.js';
import { EVM_MAINNET_IDS, assertCanLock } from './chains.js';

// SHA-256 of the deployed (runtime) code of every HtlcSwap build the pages accept -> template. The newest equals
// evm/runtime.sha256 (a test checks it). A contract with any other code is refused. Version 1 is no longer accepted:
// a claim whose payment failed (a frozen USDC address) reverted, showing the secret (fix 3); it was never listed.
export const RUNTIME_CODE = Object.freeze({
  'dc3b88407cbb5931438c9fd3aa706d1def2a564aac04a4039236e5552989394a': 'koinos-tools-htlc/3',
});
export const NATIVE = '0x0000000000000000000000000000000000000000';
export const READ_METHODS = ['eth_chainId', 'eth_call', 'eth_getCode', 'eth_getBalance', 'eth_getBlockByNumber', 'eth_getTransactionReceipt'];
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
  claim: selector('claim(uint256,bytes32)'),
  refund: selector('refund(uint256)'),
  payOut: selector('payOut(uint256)'),
  transfer: selector('transfer(address,uint256)'),
  getLock: selector('getLock(uint256)'),
  lockCount: selector('lockCount()'),
  template: selector('TEMPLATE()'),
  balanceOf: selector('balanceOf(address)'),
  allowance: selector('allowance(address,address)'),
  approve: selector('approve(address,uint256)'),
  decimals: selector('decimals()'),
  symbol: selector('symbol()'),
  feeFor: selector('feeFor(address,uint256)'),
  feeTo: selector('feeTo()'),
  feeCap: selector('feeCap(address)'),
  feesOwed: selector('feesOwed(address)'),
  sendFees: selector('sendFees(address)'),
});
export const LOCKED_TOPIC = topic('Locked(uint256,address,address,address,uint256,bytes32,uint64)');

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

const word = (n) => {
  const v = BigInt(n);
  if (v < 0n || v > U256) throw new Error('Number out of range.');
  return v.toString(16).padStart(64, '0');
};
const addrWord = (a) => String(a).toLowerCase().replace(/^0x/, '').padStart(64, '0');
const b32Word = (h) => {
  const x = String(h).toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(x)) throw new Error('A 32-byte value must be 64 hex characters.');
  return x;
};
const words = (data) => (String(data).replace(/^0x/, '').match(/.{64}/g) ?? []);
const wordAddr = (w) => toChecksum(`0x${w.slice(24)}`);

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
  if (chain.network === 'test' && EVM_MAINNET_IDS.includes(id)) throw new Error('This node is an EVM MAINNET, but a test network was picked. Nothing was sent.');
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
  return { ok: true, address: a, template };
}

export const STATE = Object.freeze({ 1: 'locked', 2: 'claimed', 3: 'refunded' });

/**
 * One lock (contract version 3). Times in ms (the contract keeps seconds). payout: 1 paid, 2 waiting (payOut).
 * fee: fixed when locked; the receiver gets amount - fee.
 */
export async function readEvmLock(url, contract, id, opts) {
  const w = words(await call(url, contract, `${SEL.getLock}${word(id)}`, opts));
  if (w.length !== 12) throw new Error('No lock with that number.');
  return {
    id: BigInt(id),
    sender: wordAddr(w[0]),
    receiver: wordAddr(w[1]),
    token: wordAddr(w[2]),
    amount: BigInt(`0x${w[3]}`),
    hashlock: w[4],
    deadline: Number(BigInt(`0x${w[5]}`)) * 1000,
    createdAt: Number(BigInt(`0x${w[6]}`)) * 1000,
    closedAt: Number(BigInt(`0x${w[7]}`)) * 1000,
    state: Number(BigInt(`0x${w[8]}`)),
    secret: /^0+$/.test(w[9]) ? '' : w[9],
    payout: Number(BigInt(`0x${w[10]}`)),
    fee: BigInt(`0x${w[11]}`),
  };
}

/** The swap fee a new lock of `amount` of `token` would pay on this contract (0.15%, capped per token). */
export async function readEvmFee(url, contract, token, amount, opts) {
  return BigInt(await call(url, contract, `${SEL.feeFor}${addrWord(token)}${word(amount)}`, opts));
}

/** Where this contract sends fees (NATIVE address: no fee), and the cap for one token. */
export async function readEvmFeeConfig(url, contract, token = NATIVE, opts) {
  const to = wordAddr(words(await call(url, contract, SEL.feeTo, opts))[0] ?? '0'.repeat(64));
  const cap = BigInt(await call(url, contract, `${SEL.feeCap}${addrWord(token)}`, opts));
  const owed = BigInt(await call(url, contract, `${SEL.feesOwed}${addrWord(token)}`, opts));
  return { to: sameAddress(to, NATIVE) ? null : to, cap, owed };
}

/**
 * The swap contract's constructor arguments: fee address (null: no fee) and caps [[token, most fee per lock], ...]
 * (token NATIVE = the chain's own coin). ABI: (address, address[], uint256[]).
 */
export function encodeFeeConfig({ to = null, caps = [] } = {}) {
  const feeTo = to ? checkEvmAddress(to, 'fee address') : NATIVE;
  if (!Array.isArray(caps) || caps.length > 20) throw new Error('At most 20 fee caps.');
  const tokens = caps.map(([t]) => (sameAddress(t, NATIVE) ? NATIVE : checkEvmAddress(t, 'cap token address')));
  const amounts = caps.map(([, v]) => BigInt(v));
  if (amounts.some((v) => v <= 0n)) throw new Error('Each fee cap must be more than 0.');
  if (new Set(tokens.map((t) => t.toLowerCase())).size !== tokens.length) throw new Error('Each token gets one fee cap.');
  const n = tokens.length;
  return [addrWord(feeTo), word(0x60), word(0x60 + 32 * (1 + n)), word(n), ...tokens.map(addrWord), word(n), ...amounts.map(word)].join('');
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

/** symbol and decimals of a token (the chain's own coin for NATIVE). */
export async function readEvmToken(url, chain, token, opts) {
  if (sameAddress(token, NATIVE)) return { address: NATIVE, symbol: chain.symbol, decimals: 18, native: true };
  const code = await rpc(url, 'eth_getCode', [token, 'latest'], opts);
  if (!code || code === '0x') throw new Error('No token contract at that address on this chain.');
  const decimals = Number(BigInt(await call(url, token, SEL.decimals, opts)));
  if (!Number.isInteger(decimals) || decimals > 36) throw new Error('This token reports strange decimals.');
  const symbol = decodeString(await call(url, token, SEL.symbol, opts).catch(() => '0x')).replace(/[^\x20-\x7e]/g, '').slice(0, 12) || '?';
  return { address: toChecksum(token), symbol, decimals, native: false };
}

export async function readEvmBalance(url, token, owner, opts) {
  if (sameAddress(token, NATIVE)) return BigInt(await rpc(url, 'eth_getBalance', [owner, 'latest'], opts));
  return BigInt(await call(url, token, `${SEL.balanceOf}${addrWord(owner)}`, opts));
}

export async function readEvmAllowance(url, token, owner, spender, opts) {
  return BigInt(await call(url, token, `${SEL.allowance}${addrWord(owner)}${addrWord(spender)}`, opts));
}

/** Chain time: the newest block's time, in ms. */
export async function evmNow(url, opts) {
  const b = await rpc(url, 'eth_getBlockByNumber', ['latest', false], opts);
  return Number(BigInt(b.timestamp)) * 1000;
}

// ---------- transactions (built here, signed and sent by the wallet) ----------

export function buildEvmLock(contract, { receiver, token, amount, hashlock, deadlineMs }) {
  const seconds = BigInt(Math.floor(deadlineMs / 1000));
  return {
    to: contract,
    data: `${SEL.lock}${addrWord(receiver)}${addrWord(token)}${word(amount)}${b32Word(hashlock)}${word(seconds)}`,
    value: sameAddress(token, NATIVE) ? `0x${BigInt(amount).toString(16)}` : '0x0',
  };
}
export const buildEvmApprove = (token, spender, amount) => ({ to: token, data: `${SEL.approve}${addrWord(spender)}${word(amount)}`, value: '0x0' });
// A claim carries its own gas limit (enough for a USDC proxy and a waiting payment), so the wallet need not ask a
// node to estimate it: that would show the secret to the wallet's node before the person confirms. Unused gas is
// not paid. Arbitrum counts the cost of posting to Ethereum inside the gas limit, so it gets much more.
export const CLAIM_GAS = '0xf4240'; // 1000000: the claim, plus the contract's fixed PAY_GAS for the payment and the fee
// The contract gives a payment PAY_GAS (HtlcSwap.sol). Before a first claim, the payment must work as a read
// (eth_call) with half of it, plus the 21,000 every transaction costs. A read, not eth_estimateGas: on Arbitrum an
// estimate also counts the cost of posting to Ethereum, which a payment inside the contract never pays.
export const PAY_GAS = 200_000n;
export const PAY_CHECK_GAS = PAY_GAS / 2n + 21_000n;
export const CLAIM_GAS_BY_CHAIN = Object.freeze({ 42161: '0x7a1200', 421614: '0x7a1200' }); // 8000000
export const buildEvmClaim = (contract, id, secret, chain) => ({
  to: contract, data: `${SEL.claim}${word(id)}${b32Word(secret)}`, value: '0x0', gas: CLAIM_GAS_BY_CHAIN[chain?.chainId] ?? CLAIM_GAS,
});
export const buildEvmRefund = (contract, id) => ({ to: contract, data: `${SEL.refund}${word(id)}`, value: '0x0' });
export const buildEvmPayOut = (contract, id) => ({ to: contract, data: `${SEL.payOut}${word(id)}`, value: '0x0' });
export const buildEvmSendFees = (contract, token) => ({ to: contract, data: `${SEL.sendFees}${addrWord(token)}`, value: '0x0' });

/**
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
      if (r.status !== '0x1') throw new Error(`The transaction failed on the chain (${hash}). The coins did not move.`);
      return r;
    }
    if (Date.now() > until) throw new Error(`Sent (${hash}), but it was not confirmed in time. Look it up before trying again.`);
    await sleep(2000);
  }
}

const HASH = /^0x[0-9a-fA-F]{64}$/;
// Sent along with every transaction: a wallet that moved to another chain since the check refuses to sign.
const hexChain = (chain) => `0x${chain.chainId.toString(16)}`;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Has the wallet send tx from `from`, after checking it is on the right chain (and asking it to switch).
 * Returns the receipt once mined. wallet: an EIP-1193 provider (window.ethereum).
 */
export async function sendEvmTx({ wallet, url, chain, from, tx, waitMs = 180_000, sleep = pause, onStep = () => {} }) {
  // a new lock (and the approval before it) on a mainnet only while the mainnet switch is on
  if ([SEL.lock, SEL.approve].includes(String(tx?.data).slice(0, 10).toLowerCase())) assertCanLock(chain);
  await readyWallet({ wallet, url, chain, from, onStep });
  onStep('sign');
  const hash = await wallet.request({ method: 'eth_sendTransaction', params: [{ from, to: tx.to, data: tx.data, value: tx.value, ...(tx.gas ? { gas: tx.gas } : {}), chainId: hexChain(chain) }] });
  if (!HASH.test(String(hash))) throw new Error('The wallet did not send it.');
  onStep('wait');
  const r = await waitForReceipt(url, hash, waitMs, sleep);
  if (!sameAddress(r.to, tx.to)) throw new Error('The wallet sent it to another address.');
  return { hash, receipt: r };
}

/**
 * Puts the swap contract on a chain: the wallet sends the published build with its fee settings, then the new
 * contract's code is checked against RUNTIME_CODE and its fee settings are read back. bytecode: the creation code
 * from evm/build/HtlcSwap.json. fee: { to, caps: [[token, most fee per lock]] } (see encodeFeeConfig); none: no fee.
 */
export async function deployEvmHtlc({ wallet, url, chain, from, bytecode, fee = {}, waitMs = 180_000, sleep = pause, onStep = () => {} }) {
  if (!/^0x([0-9a-fA-F]{2})+$/.test(String(bytecode))) throw new Error('The contract build did not load. Nothing was sent.');
  const args = encodeFeeConfig(fee);
  await readyWallet({ wallet, url, chain, from, onStep });
  onStep('sign');
  const hash = await wallet.request({ method: 'eth_sendTransaction', params: [{ from, data: `${bytecode}${args}`, value: '0x0', chainId: hexChain(chain) }] });
  if (!HASH.test(String(hash))) throw new Error('The wallet did not send it.');
  onStep('wait');
  const r = await waitForReceipt(url, hash, waitMs, sleep);
  if (r.to || !r.contractAddress) throw new Error('The wallet did not create a contract with it.');
  onStep('confirm');
  const h = await readEvmHtlc(url, r.contractAddress);
  if (!h.ok) throw new Error(`Sent, but the new contract does not read back as expected: ${h.reason}`);
  const set = await readEvmFeeConfig(url, h.address);
  if (!(fee.to ? set.to && sameAddress(set.to, fee.to) : set.to === null)) throw new Error('Sent, but the new contract\'s fee address does not read back as expected.');
  for (const [token, cap] of fee.to ? fee.caps ?? [] : []) {
    if ((await readEvmFeeConfig(url, h.address, token)).cap !== BigInt(cap)) throw new Error('Sent, but a fee cap of the new contract does not read back as expected.');
  }
  return { hash, address: h.address, receipt: r, feeTo: set.to };
}

/** The lock number from a lock transaction's receipt. */
export function lockIdFromReceipt(receipt, contract) {
  const log = (receipt.logs ?? []).find((l) => sameAddress(l.address, contract) && l.topics?.[0] === LOCKED_TOPIC);
  if (!log) throw new Error('The lock transaction has no Locked event.');
  return BigInt(log.topics[1]);
}
