// Allowance checker and revoke: finds the KCS-4 token allowances a wallet has given, and
// builds the transaction that cancels them (approve with value 0).
//
// Runs the same in Node (tests) and in the browser (site/allowances/). In the browser, the
// bare 'koilib' import is mapped to the koilib bundle by an import map.
//
// Safety:
//  - This code never sees a private key. A revoke is signed by the signer the caller passes in:
//    on the website that is the person's own wallet (Kondor); in tests, a throwaway local key.
//  - A revoke only ever sets allowances to 0, only for the owner that signs, and only after the
//    node's chain id is checked against the network the person picked.
//  - Everything read from the chain (names, symbols, addresses) is data. Show it with
//    textContent, never as HTML.

import { Contract, Serializer, Transaction, utils } from 'koilib';
import { NodeError, TEST_COPY_NOTE, WALLET_SAID_NO, saidNoIn, estimateMana, explainError } from '../../koilib-fixes/src/index.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { sendAndWait } from '../../kit/src/send-and-wait.js';
import { base64urlToBytes, readFields } from '../../kit/src/chain-read.js';
import { tokenText } from '../../kit/src/text.js'; // no hidden or right-to-left characters next to a Cancel button

// A uint64 allowance of 2^64 - 1 means "no limit": the spender can take everything.
export const UNLIMITED = 2n ** 64n - 1n;

// Koinos mainnet's chain id (the same value the local chain kit refuses to send to).
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';

// Well-known mainnet tokens that support allowances, checked for every wallet even when the
// account history finds nothing. Source: the official KOIN and VHP system contracts
// (koinos/koinos-contracts-as), addresses as used by A Few Pools' official token list.
export const MAINNET_TOKENS = Object.freeze([
  Object.freeze({ address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', symbol: 'KOIN' }),
  Object.freeze({ address: '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq', symbol: 'VHP' }),
]);

// The networks the page offers. A custom node is labelled by the chain id it reports.
export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ label: 'Koinos mainnet', rpc: ['https://api.koinos.io'], network: 'mainnet', knownTokens: MAINNET_TOKENS.map((t) => t.address) }),
  local: Object.freeze({ label: 'Local test chain (this computer)', rpc: ['http://127.0.0.1:8280'], network: 'test', knownTokens: [] }),
});

// Checks a node URL typed by a person: http(s) only, no user name or password in it.
export function parseNodeUrl(text) {
  let url;
  try {
    url = new URL(String(text).trim());
  } catch {
    throw new TypeError('the node address must be a full web address, like https://api.example.com');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new TypeError('the node address must start with https:// or http://');
  if (url.username || url.password) throw new TypeError('the node address must not hold a user name or password');
  return url.href;
}

// Reads token addresses typed by a person (one per line, or separated by spaces or commas).
// Returns { addresses, invalid }: invalid holds what was not a valid address, cut short.
export function parseAddressList(text, { max = LIMITS.tokens } = {}) {
  const addresses = [];
  const invalid = [];
  for (const part of String(text ?? '').split(/[\s,;]+/)) {
    if (!part) continue;
    if (isAddress(part)) {
      if (!addresses.includes(part)) addresses.push(part);
    } else {
      invalid.push(part.slice(0, 40));
    }
  }
  if (addresses.length > max) throw new TypeError(`at most ${max} token addresses, please`);
  return { addresses, invalid };
}

// At most this many allowances are cancelled in one transaction (one wallet approval).
export const MAX_REVOKES_PER_TX = 10;
// "Cancel many" (item 72) sends batches of MAX_REVOKES_PER_TX, one after another, up to this many in all.
export const MAX_REVOKES_IN_ONE_GO = 100;

export const LIMITS = Object.freeze({
  allowancePage: 50, // allowances read per get_allowances call
  allowancePages: 20, // so at most 1000 spenders per token
  historyPage: 100, // account history entries per call
  historyEntries: 2000, // newest entries scanned for approvals
  tokens: 100, // tokens checked per wallet
  askedSpenders: 50, // spenders asked about one by one, on a token that can't list its allowances
  retryWaitsMs: [1000, 3000, 8000], // public nodes drop some reads in a burst: wait and ask again before giving up
});

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Runs fn again after each wait when the node gives no answer (a dropped or broken read). An answer from the
// chain itself (ChainAnswer) is never retried: it would say the same again.
async function retried(fn, waits) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof ChainAnswer || attempt >= waits.length) throw error;
      await sleep(waits[attempt]);
    }
  }
}

const ADDRESS_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{25,35}$/;

// True for a valid Koinos address (base58 with a correct checksum).
export function isAddress(value) {
  if (typeof value !== 'string' || !ADDRESS_PATTERN.test(value)) return false;
  try {
    return utils.isChecksumAddress(value);
  } catch {
    return false;
  }
}

export function assertAddress(value, what = 'address') {
  if (!isAddress(value)) throw new TypeError(`${what} is not a valid Koinos address: ${JSON.stringify(String(value).slice(0, 60))}`);
  return value;
}

function tokenContract(provider, address, signer) {
  return new Contract({ id: assertAddress(address, 'token'), abi: utils.tokenAbi, provider, signer });
}

// When a read fails, only an answer FROM THE NODE (the contract refused, or does not exist)
// means "this token cannot do that". A node that did not answer, or an error in this code or in
// the browser, must be reported, never read as "no allowances". So reads go through this wrapper,
// which marks errors that the node itself sent back.
class ChainAnswer extends Error {}

function isNoAnswer(error) {
  const name = error?.name;
  return typeof error !== 'object' || error === null || error instanceof NodeError || name === 'NodeError' ||
    name === 'SubmitUnknownError' || name === 'TypeError' || name === 'AbortError' || name === 'TimeoutError';
}

function markNodeAnswers(provider) {
  const wrap = async (fn) => {
    try {
      return await fn();
    } catch (error) {
      if (isNoAnswer(error)) throw error;
      const marked = new ChainAnswer(String(error.message ?? error));
      marked.cause = error;
      throw marked;
    }
  };
  return {
    call: (method, params) => wrap(() => provider.call(method, params)),
    readContract: (operation) => wrap(() => (provider.readContract ? provider.readContract(operation) : provider.call('chain.read_contract', operation))),
  };
}

// Formats a raw token amount (BigInt or string) with its decimals: 150000000n, 8 -> "1.5".
export function formatAmount(value, decimals) {
  const n = BigInt(value);
  if (n === UNLIMITED) return 'Unlimited';
  return utils.formatUnits(n.toString(), Number.isInteger(decimals) && decimals >= 0 && decimals <= 30 ? decimals : 0);
}

// Reads a token's name, symbol and decimals. Never throws for a strange contract: missing
// fields come back as null, and the caller shows the address instead.
export async function readTokenInfo(provider, address) {
  const contract = tokenContract(markNodeAnswers(provider), address);
  const read = async (name) => {
    try {
      return (await contract.functions[name]()).result?.value ?? null;
    } catch (error) {
      if (!(error instanceof ChainAnswer)) throw error;
      return null;
    }
  };
  const name = await read('name');
  const symbol = await read('symbol');
  const decimalsRaw = await read('decimals');
  const decimals = decimalsRaw === null ? null : Number(decimalsRaw);
  return {
    address,
    name: typeof name === 'string' ? tokenText(name) : null,
    symbol: typeof symbol === 'string' ? tokenText(symbol, 16) : null,
    decimals: Number.isInteger(decimals) && decimals >= 0 && decimals <= 30 ? decimals : null,
  };
}

// koilib's browser bundle does 64-bit math in floating point unless the "long" library loaded
// first: then 2^64 - 1 ("unlimited") reads as a different number and is WRITTEN as 0. Every
// check and every revoke first proves that numbers survive a round trip exactly.
let exactChecked = false;
export async function assertExact64() {
  if (exactChecked) return;
  const probe = { owner: MAINNET_TOKENS[0].address, spender: MAINNET_TOKENS[1].address };
  for (const value of [UNLIMITED.toString(), '9007199254740993']) {
    const bytes = await tokenSerializer.serialize({ ...probe, value }, 'token.approve_args');
    const back = await tokenSerializer.deserialize(bytes, 'token.approve_args');
    if (String(back.value) !== value) {
      throw new Error('This page cannot handle large token amounts exactly in this browser (the "long" library did not load). Reload the page. Nothing was read or sent.');
    }
  }
  exactChecked = true;
}

/**
 * Lists every allowance `owner` has given on one token, with get_allowances (KCS-4), page by page.
 * Returns { supported, allowances: [{ spender, value (BigInt) }], complete, named }. named is false when the answer
 * did not say whose list it is (KCS-4 says it must; KOIN and VHP do, read 2026-12-31): an empty one then proves
 * nothing. garbled: true when the answer could not be read as a list: never the same as "has no allowances".
 * supported is false when the token has no get_allowances (it then has no allowances to cancel,
 * or keeps them in a way this tool cannot read). Allowances already set to 0 are left out.
 */
export async function listAllowances(provider, token, owner, { pageSize = LIMITS.allowancePage, maxPages = LIMITS.allowancePages } = {}) {
  assertAddress(owner, 'owner');
  await assertExact64();
  const contract = tokenContract(markNodeAnswers(provider), token);
  const seen = new Map();
  let named = true;
  let start = '';
  for (let page = 0; page < maxPages; page++) {
    let result;
    try {
      ({ result } = await contract.functions.getAllowances({ owner, start, limit: pageSize, descending: false }));
    } catch (error) {
      if (isNoAnswer(error)) throw error;
      // It refused (it has no such list), or it said something that is not a list (garbled: that is no answer at all).
      return { supported: false, allowances: [], complete: true, reason: String(error.message).slice(0, 200), ...(!(error instanceof ChainAnswer) && { garbled: true }) };
    }
    if (result?.owner && result.owner !== owner) {
      return { supported: false, allowances: [], complete: true, reason: 'the token answered for a different owner' };
    }
    if (!result?.owner) named = false;
    const list = Array.isArray(result?.allowances) ? result.allowances : [];
    let added = 0;
    for (const entry of list) {
      if (!isAddress(entry?.spender) || seen.has(entry.spender)) continue;
      let value;
      try {
        value = BigInt(entry.value ?? '0');
      } catch {
        continue;
      }
      if (value < 0n || value > UNLIMITED) continue;
      seen.set(entry.spender, value);
      added += 1;
    }
    // A short page is the last one. A page with nothing new means the contract repeats itself.
    if (list.length < pageSize || added === 0) {
      return { supported: true, allowances: toList(seen), complete: true, named };
    }
    start = list[list.length - 1].spender;
  }
  return { supported: true, allowances: toList(seen), complete: false, named };
}

function toList(map) {
  return [...map].filter(([, value]) => value > 0n).map(([spender, value]) => ({ spender, value }));
}

const tokenSerializer = new Serializer(utils.tokenAbi.koilib_types ?? utils.tokenAbi.types);

/**
 * Looks through the owner's account history (account_history.get_account_history, newest first)
 * for approve events, and returns the tokens they came from.
 * Returns { tokens: [address], scanned, complete, available }. available is false when the node
 * has no account history service; complete is false when older entries were not read.
 * approvals (optional): a Map this fills with token -> { spenders: Set, unread }, everyone the owner ever
 * approved there. unread is true when an approval could not be read, so a spender may be missing.
 */
export async function findApprovedTokens(provider, owner, { pageSize = LIMITS.historyPage, maxEntries = LIMITS.historyEntries, untilTransaction, approvals } = {}) {
  assertAddress(owner, 'owner');
  if (untilTransaction) return findApprovedTokensBefore(provider, owner, untilTransaction, { pageSize, maxEntries, approvals });
  const tokens = new Set();
  let scanned = 0;
  let seqNum;
  while (scanned < maxEntries) {
    const params = { address: owner, limit: Math.min(pageSize, maxEntries - scanned), ascending: false, irreversible: false };
    if (seqNum !== undefined) params.seq_num = seqNum.toString();
    let answer;
    try {
      answer = await markNodeAnswers(provider).call('account_history.get_account_history', params);
    } catch (error) {
      // The node answered with an error on the first call: it has no account history service.
      if (scanned === 0 && error instanceof ChainAnswer) return { tokens: [], scanned, complete: false, available: false };
      const cause = error.cause ?? error;
      if (scanned === 0) throw cause;
      // Part of the history was read: keep what was found, and say the rest failed.
      return { tokens: [...tokens], scanned, complete: false, available: true, error: plain(cause) };
    }
    const values = Array.isArray(answer?.values) ? answer.values : [];
    if (values.length === 0) return { tokens: [...tokens], scanned, complete: true, available: true };
    let lowest;
    for (const entry of values) {
      scanned += 1;
      const seq = BigInt(entry?.seq_num ?? 0);
      if (lowest === undefined || seq < lowest) lowest = seq;
      for (const event of entry?.trx?.receipt?.events ?? []) {
        if (typeof event?.name !== 'string' || !event.name.endsWith('approve_event')) continue;
        if (!isAddress(event.source) || !Array.isArray(event.impacted) || !event.impacted.includes(owner)) continue;
        await noteApproval(event, owner, tokens, approvals);
      }
    }
    if (lowest === undefined || lowest === 0n || values.length < params.limit) {
      return { tokens: [...tokens], scanned, complete: true, available: true };
    }
    seqNum = lowest - 1n;
  }
  return { tokens: [...tokens], scanned, complete: false, available: true };
}

// For an address sealed by a contract set-up (multisig, token lock): approvals can only come from before
// the set-up transaction, so read the history OLDEST first and stop there. Complete when the set-up
// transaction is reached, whatever happened after it (so dust sent later can not hide anything).
async function findApprovedTokensBefore(provider, owner, untilTransaction, { pageSize, maxEntries, approvals }) {
  const tokens = new Set();
  let scanned = 0;
  let seqNum = 0n;
  while (scanned < maxEntries) {
    const params = { address: owner, limit: Math.min(pageSize, maxEntries - scanned), ascending: true, irreversible: false, seq_num: seqNum.toString() };
    let answer;
    try {
      answer = await markNodeAnswers(provider).call('account_history.get_account_history', params);
    } catch (error) {
      if (scanned === 0 && error instanceof ChainAnswer) return { tokens: [], scanned, complete: false, available: false };
      const cause = error.cause ?? error;
      if (scanned === 0) throw cause;
      return { tokens: [...tokens], scanned, complete: false, available: true, error: plain(cause) };
    }
    const values = Array.isArray(answer?.values) ? answer.values : [];
    let highest;
    for (const entry of values) {
      scanned += 1;
      const seq = BigInt(entry?.seq_num ?? 0);
      if (highest === undefined || seq > highest) highest = seq;
      for (const event of entry?.trx?.receipt?.events ?? []) {
        if (typeof event?.name !== 'string' || !event.name.endsWith('approve_event')) continue;
        if (!isAddress(event.source) || !Array.isArray(event.impacted) || !event.impacted.includes(owner)) continue;
        await noteApproval(event, owner, tokens, approvals);
      }
      if (entry?.trx?.transaction?.id === untilTransaction) return { tokens: [...tokens], scanned, complete: true, available: true };
    }
    // The end of the history without the set-up transaction: something is wrong, so not complete.
    if (values.length === 0 || values.length < params.limit || highest === undefined) return { tokens: [...tokens], scanned, complete: false, available: true };
    seqNum = highest + 1n;
  }
  return { tokens: [...tokens], scanned, complete: false, available: true };
}

// Notes an approve event given BY owner (not to owner as the spender): its token, and who was approved. If the
// event cannot be read, the token is kept: checking one token too many is harmless.
async function noteApproval(event, owner, tokens, approvals) {
  let args = null;
  try {
    args = await tokenSerializer.deserialize(event.data, 'token.approve_args');
  } catch {
    // unreadable: the token is kept, and its approvals are marked as not all known
  }
  if (args?.owner && args.owner !== owner) return;
  tokens.add(event.source);
  if (!approvals) return;
  if (!approvals.has(event.source)) approvals.set(event.source, { spenders: new Set(), unread: false });
  const seen = approvals.get(event.source);
  if (args?.owner && isAddress(args.spender)) seen.spenders.add(args.spender);
  else seen.unread = true;
}

/**
 * For a token that can't list its allowances: asks it about each of these spenders, one by one, with
 * allowance(owner, spender) (KCS-4). Returns { answered, allowances: [{ spender, value }], unanswered }, zeros left out.
 * answered: false when the token refused a question, or said something that is not a number.
 * unanswered: the node's error when it did not answer for some spender (null when it always did). What was read before
 * and after is still returned, so one lost read never hides a spending right that was found.
 */
export async function askAllowances(provider, token, owner, spenders, { waits = [] } = {}) {
  assertAddress(owner, 'owner');
  await assertExact64();
  const node = markNodeAnswers(provider);
  const contract = tokenContract(node, token);
  const allowances = [];
  let answered = true;
  let unanswered = null;
  let lost = 0;
  for (const spender of spenders) {
    if (lost >= 2) break; // the node is gone: do not make the person wait for every one that is left
    const { operation } = await contract.functions.allowance({ owner, spender }, { onlyOperation: true });
    try {
      const { result } = await retried(() => node.readContract(operation.call_contract), waits);
      const value = numberIn(result);
      if (value === null) answered = false;
      else if (value > 0n) allowances.push({ spender, value });
    } catch (error) {
      if (error instanceof ChainAnswer) answered = false;
      else {
        lost += 1;
        unanswered ??= error;
      }
    }
  }
  return { answered, allowances, unanswered };
}

// The uint64 in a token's answer. No bytes is 0 (how protobuf writes it); anything that is not a number is null, never 0.
function numberIn(result) {
  try {
    const bytes = base64urlToBytes(result ?? '');
    if (!bytes.length) return 0n;
    const values = readFields(bytes)[1];
    const value = values?.[values.length - 1];
    return typeof value === 'bigint' && value <= UNLIMITED ? value : null;
  } catch {
    return null;
  }
}

/**
 * Everything for one wallet: finds tokens (well-known list + account history + tokens the person
 * typed), reads each token's allowances, and returns rows to show.
 * askEach: on a token that can't list its allowances, ask about every spender the history shows, one by one. When
 * the token answers for all of them it counts as checked (asked: true). Off by default: the checks for sealed
 * contracts (sealed.js) keep refusing every token that can't list.
 * Returns { rows: [{ token: {address,name,symbol,decimals}, spender, value, unlimited }],
 *           checked: [token info], unsupported: [token info], failed: [{ address, message }],
 *           history: { available, complete, scanned }, incomplete: [address] }.
 */
export async function checkWallet(provider, owner, { knownTokens = [], extraTokens = [], onProgress = () => {}, limits = {}, untilTransaction, askEach = false } = {}) {
  assertAddress(owner, 'owner');
  await assertExact64();
  const max = { ...LIMITS, ...limits };
  onProgress({ step: 'history' });
  let history;
  const approvals = new Map();
  try {
    history = await retried(() => findApprovedTokens(provider, owner, { pageSize: max.historyPage, maxEntries: max.historyEntries, untilTransaction, approvals }), max.retryWaitsMs);
  } catch (error) {
    history = { tokens: [], scanned: 0, complete: false, available: true, error: plain(error) };
  }
  const candidates = [];
  for (const address of [...knownTokens, ...extraTokens, ...history.tokens]) {
    if (isAddress(address) && !candidates.includes(address)) candidates.push(address);
  }
  const result = { rows: [], checked: [], unsupported: [], failed: [], incomplete: [], history, skipped: 0 };
  if (candidates.length > max.tokens) result.skipped = candidates.length - max.tokens;
  const list = candidates.slice(0, max.tokens);
  for (const [index, address] of list.entries()) {
    onProgress({ step: 'token', index, total: list.length, address });
    try {
      const allowances = await retried(() => listAllowances(provider, address, owner, { pageSize: max.allowancePage, maxPages: max.allowancePages }), max.retryWaitsMs);
      const info = await retried(() => readTokenInfo(provider, address), max.retryWaitsMs);
      const past = approvals.get(address);
      // A token that can't list, or that gave a list without saying whose: ask it about everyone approved in the past.
      const listed = new Set(allowances.allowances.map((a) => a.spender));
      const spenders = askEach && !(allowances.supported && allowances.named) ? [...(past?.spenders ?? [])].filter((x) => !listed.has(x)) : [];
      const wellKnown = !allowances.supported && knownTokens.includes(address);
      const unsure = allowances.garbled || (allowances.supported && !allowances.named);
      const asked = spenders.length && !wellKnown ? await askAllowances(provider, address, owner, spenders.slice(0, max.askedSpenders), { waits: max.retryWaitsMs }) : null;
      for (const { spender, value } of [...allowances.allowances, ...(asked?.allowances ?? [])]) {
        result.rows.push({ token: info, spender, value, unlimited: value === UNLIMITED });
      }
      if (!allowances.complete) result.incomplete.push(address);
      if (asked?.unanswered) result.failed.push({ address, message: plain(asked.unanswered) });
      // Every past spender was read from the history, and the token answered for each.
      const askedAll = Boolean(asked?.answered) && !past.unread && spenders.length <= max.askedSpenders;
      // A well-known token (KOIN, VHP) always has get_allowances: if it says no, the node failed.
      if (wellKnown) result.failed.push({ address, message: `the node could not list allowances (${allowances.reason})` });
      else if (asked?.unanswered) continue; // said above: trying again may help
      else if (askedAll || (allowances.supported && !unsure)) result.checked.push(asked ? { ...info, asked: true } : info);
      else if (unsure && !past) result.failed.push({ address, message: 'the token did not give a clear answer about who may spend it' });
      else result.unsupported.push(info);
    } catch (error) {
      result.failed.push({ address, message: plain(error) });
    }
  }
  // Riskiest first: unlimited allowances, then by token and spender.
  result.rows.sort((a, b) => Number(b.unlimited) - Number(a.unlimited) ||
    a.token.address.localeCompare(b.token.address) || a.spender.localeCompare(b.spender));
  return result;
}

function plain(error) {
  return explainError(error)?.message ?? String(error?.message ?? error).slice(0, 300);
}

/**
 * Checks that the node is on the network the person picked. Throws if not.
 * network: 'mainnet' (must be mainnet's chain id) or 'test' (must NOT be mainnet's).
 */
export async function assertNetwork(provider, network) {
  if (network !== 'mainnet' && network !== 'test') throw new TypeError('network must be "mainnet" or "test"');
  const chainId = await provider.getChainId();
  if (typeof chainId !== 'string' || chainId === '') throw new Error('The node did not give its chain id. Nothing was sent.');
  if (network === 'mainnet' && !isMainnetChainId(chainId)) {
    throw new Error('This node is not Koinos mainnet, but mainnet was picked. Nothing was sent.');
  }
  if (network === 'test' && isMainnetChainId(chainId)) {
    throw new Error('This node is Koinos MAINNET, but a test chain was picked. Nothing was sent.');
  }
  return chainId;
}

function checkRevokeItems(owner, items) {
  assertAddress(owner, 'owner');
  if (!Array.isArray(items) || items.length === 0) throw new TypeError('pick at least one allowance to cancel');
  if (items.length > MAX_REVOKES_PER_TX) throw new TypeError(`at most ${MAX_REVOKES_PER_TX} allowances can be cancelled in one transaction`);
  const seen = new Set();
  return items.map((item) => {
    const token = assertAddress(item?.token, 'token');
    const spender = assertAddress(item?.spender, 'spender');
    const key = `${token}/${spender}`;
    if (seen.has(key)) throw new TypeError(`the same allowance is listed twice (${key})`);
    seen.add(key);
    return { token, spender };
  });
}

/**
 * The operations that cancel allowances: for each { token, spender }, approve(owner, spender, 0).
 * Pure: nothing is signed or sent.
 */
export async function buildRevokeOperations(owner, items) {
  const checked = checkRevokeItems(owner, items);
  const operations = [];
  for (const { token, spender } of checked) {
    const { operation } = await tokenContract(undefined, token).functions.approve(
      { owner, spender, value: '0' },
      { onlyOperation: true },
    );
    operations.push(operation);
  }
  return operations;
}

/**
 * Cancels allowances in one transaction signed by the owner's own wallet.
 *  1. Checks the signer is the owner and the node is on the expected network.
 *  2. Builds approve(owner, spender, 0) for each item.
 *  3. Sizes the Mana limit with a dry run (koilib fixes), so the next transaction is not blocked.
 *     The wallet is asked twice: once for the dry run (never broadcast), once for real.
 *  4. Checks the signed transaction is exactly what was built, sends it through `provider`,
 *     waits for the block, and reads each allowance back to confirm it is 0.
 * Returns { transactionId, blockNumber, rcUsed, rcLimit, confirmed: [{ token, spender, value }] }.
 */
export async function revokeAllowances({ provider, signer, owner, items, network, waitMs = 60_000, onStep = () => {} }) {
  if (!provider || !signer) throw new TypeError('provider and signer are required');
  const checked = checkRevokeItems(owner, items);
  if (signer.getAddress() !== owner) throw new Error('The connected wallet is not the wallet these allowances belong to. Nothing was sent.');
  await assertExact64();
  // The chain id is read once and written into the transaction, so a node cannot answer one id
  // to the check and another to koilib's prepare().
  const chainId = await assertNetwork(provider, network);
  const operations = await buildRevokeOperations(owner, checked);
  const expect = { chainId, network, operations };

  const transaction = new Transaction({ signer, provider, options: { chainId, payer: owner } });
  for (const operation of operations) await transaction.pushOperation(operation);
  await verifyTransaction(transaction.transaction, owner, checked, expect);

  // Dry run first (koilib fixes): sets the Mana limit just above what the cancel really uses.
  // It is sent to the node with broadcast: false, so an honest node runs it and does not keep it.
  onStep('estimate');
  const estimate = await estimateMana(transaction);
  await verifyTransaction(transaction.transaction, owner, checked, expect);
  // What the wallet must sign, field by field.
  const header = { ...transaction.transaction.header };
  const id = transaction.transaction.id;
  onStep('sign');
  const signed = await transaction.sign();
  if (signed && signed !== transaction.transaction) transaction.transaction = signed;
  if (!transaction.transaction.signatures?.length) throw new Error('The wallet did not sign. Nothing was sent.');
  // The wallet hands back what it signed: it must be exactly what was built, before it is sent.
  await verifyTransaction(transaction.transaction, owner, checked, { ...expect, header });
  if (transaction.transaction.id !== id) throw new Error('The transaction is not the cancel that was built (the wallet changed its id). Nothing was sent.');
  const { receipt, blockNumber } = await sendAndWait({ transaction, provider, waitMs, onStep, retryNote: 'Press Check allowances again in a minute, before cancelling again.' });
  onStep('confirm');
  const confirmed = [];
  for (const { token, spender } of checked) {
    const { result } = await tokenContract(provider, token).functions.allowance({ owner, spender });
    confirmed.push({ token, spender, value: BigInt(result?.value ?? '0') });
  }
  return {
    transactionId: transaction.transaction.id,
    blockNumber,
    rcUsed: BigInt(receipt?.rc_used ?? estimate.rcUsed),
    rcLimit: estimate.rcLimit,
    confirmed,
  };
}

/**
 * Item 72: the allowances to cancel, split into transactions of at most MAX_REVOKES_PER_TX each, in order.
 * Refuses an empty list, a repeated allowance and more than MAX_REVOKES_IN_ONE_GO in all.
 */
export function revokeBatches(owner, items, { size = MAX_REVOKES_PER_TX } = {}) {
  assertAddress(owner, 'owner');
  if (!Array.isArray(items) || items.length === 0) throw new TypeError('pick at least one allowance to cancel');
  if (items.length > MAX_REVOKES_IN_ONE_GO) throw new TypeError(`at most ${MAX_REVOKES_IN_ONE_GO} allowances can be cancelled in one go`);
  if (!Number.isInteger(size) || size < 1 || size > MAX_REVOKES_PER_TX) throw new TypeError(`a batch holds 1 to ${MAX_REVOKES_PER_TX} allowances`);
  const seen = new Set();
  const all = items.map((item) => {
    const token = assertAddress(item?.token, 'token');
    const spender = assertAddress(item?.spender, 'spender');
    const key = `${token}/${spender}`;
    if (seen.has(key)) throw new TypeError(`the same allowance is listed twice (${key})`);
    seen.add(key);
    return { token, spender };
  });
  const batches = [];
  for (let i = 0; i < all.length; i += size) batches.push(all.slice(i, i + size));
  return batches;
}

/**
 * Item 72: cancels many allowances, one transaction per batch of MAX_REVOKES_PER_TX, one after another.
 * Each batch is a full revokeAllowances() (same checks, its own dry run and signature in the owner's wallet).
 * It stops at the first batch that fails or that the person says no to: batches already sent stay done.
 * onBatch({ batch, of, items }) runs before each batch; onDone(result, { batch, of }) after each one.
 * Returns { batches, results, confirmed }. A failure is thrown with error.batch, error.of and error.results.
 */
export async function revokeInBatches({ owner, items, onBatch = () => {}, onDone = () => {}, revoke = revokeAllowances, ...options }) {
  const batches = revokeBatches(owner, items);
  const results = [];
  for (const [i, batch] of batches.entries()) {
    const where = { batch: i + 1, of: batches.length };
    onBatch({ ...where, items: batch });
    let result;
    try {
      result = await revoke({ ...options, owner, items: batch });
    } catch (error) {
      const e = error instanceof Error ? error : new Error(String(error));
      Object.assign(e, where, { results });
      throw e;
    }
    results.push(result);
    // A problem in the caller's own callback is not a failed cancel: this batch is already in a block.
    try {
      onDone(result, where);
    } catch {
      // ignored on purpose
    }
  }
  return { batches: batches.length, results, confirmed: results.flatMap((r) => r.confirmed ?? []) };
}

// Belt and braces: the payer is the owner, and every operation is approve(owner, spender, 0)
// on the listed token, in order. Anything else is refused before it is sent.
const approveEntry = utils.tokenAbi.methods.approve.entry_point;

/**
 * Throws unless tx is exactly the cancels for `items`: paid by the owner, no payee, every
 * operation approve(owner, spender, 0) on the listed token, in order.
 * expect (optional): { chainId, network, operations (built operations, compared exactly),
 * header (rc_limit, nonce and chain_id must be unchanged) }.
 */
export async function verifyTransaction(tx, owner, items, expect = {}) {
  const refuse = (why) => {
    throw new Error(`The transaction is not the cancel that was built (${why}). Nothing was sent.`);
  };
  const h = tx?.header ?? {};
  if (h.payer !== owner) refuse('another account pays for it');
  if (h.payee && h.payee !== owner) refuse('another account is its payee');
  if (expect.chainId !== undefined && h.chain_id !== expect.chainId) refuse('it is for another chain');
  if (expect.network === 'test' && isMainnetChainId(h.chain_id)) refuse('it is for mainnet');
  if (expect.header) {
    for (const field of ['chain_id', 'rc_limit', 'nonce', 'payer', 'payee', 'operation_merkle_root']) {
      if (String(h[field] ?? '') !== String(expect.header[field] ?? '')) refuse(`the wallet changed its ${field}`);
    }
  }
  const operations = tx?.operations;
  if (!Array.isArray(operations) || operations.length !== items.length) refuse('wrong number of operations');
  for (const [i, op] of operations.entries()) {
    const call = op?.call_contract;
    if (!call || Object.keys(op).length !== 1) refuse('an operation is not a contract call');
    if (call.contract_id !== items[i].token || Number(call.entry_point) !== approveEntry) refuse('an operation is not a cancel');
    let args;
    try {
      args = await tokenSerializer.deserialize(call.args, 'token.approve_args');
    } catch {
      refuse('an operation cannot be read');
    }
    if (args.owner !== owner || args.spender !== items[i].spender || String(args.value ?? '0') !== '0') {
      refuse('an operation does not set the allowance to 0');
    }
    if (expect.operations) {
      const built = expect.operations[i]?.call_contract ?? {};
      const keys = Object.keys(call).filter((k) => !['contract_id', 'entry_point', 'args'].includes(k));
      if (keys.length || call.contract_id !== built.contract_id || Number(call.entry_point) !== Number(built.entry_point) || call.args !== built.args) {
        refuse('an operation was changed');
      }
    }
  }
}

// Plain words for an error during a check or a cancel. step is the last onStep() value.
// A wallet "no" is only recognised for errors the wallet itself threw (error.fromWallet) while
// it is asked (connect, estimate, sign). Errors that mean
// "this may have been sent" or "the wallet signed something else" are never reworded.
export function describeError(error, step) {
  const message = String(error?.message ?? error);
  if (error?.name === 'SubmitUnknownError') return message;
  if (error?.unconfirmed || error?.revertedInBlock) return message; // sent: these words say what happened and what to do
  if (/not the cancel that was built/.test(message)) return `Stopped for your safety: ${message}`;
  if ((step === 'wait' || step === 'confirm') && !/reverted|refused/i.test(message)) {
    return 'The cancel was sent, but the node did not confirm it in time. Click "Check allowances" again before cancelling again.';
  }
  if (error?.fromWallet && (step === 'connect' || step === 'estimate' || step === 'sign') && WALLET_SAID_NO.test(message)) {
    return error?.afterTestRun ? `${saidNoIn(error)} ${TEST_COPY_NOTE}` : `${saidNoIn(error)} Nothing was sent.`;
  }
  return explainError(error)?.message ?? message;
}

export { explainError };

/**
 * What a checkWallet() answer could not see, so no page calls it "nothing to do":
 * { any, retry (trying again may help), unreadable: [tokens this wallet approved that cannot list their allowances] }.
 */
export function coverageGaps(result) {
  const { history } = result;
  const approved = new Set(history.tokens ?? []);
  const unreadable = result.unsupported.filter((t) => approved.has(t.address));
  const retry = result.failed.length > 0 || Boolean(history.error);
  return { retry, unreadable, any: retry || unreadable.length > 0 || result.skipped > 0 || result.incomplete.length > 0 || !history.available || !history.complete };
}
