// Wallet safety scanner: for any Koinos address, finds what could hurt it, and says so in plain words.
//
//  - allowances it has given (who may spend its tokens, how much, and whether "who" is a known,
//    checked contract, a contract nobody checked, or a plain wallet);
//  - look-alike tokens it holds (copies of a verified token's name), using the verified token list;
//  - contracts it used, and for each: is the source verified, who may replace its code, and did its
//    code change since it was last checked (upgrade transparency);
//  - if the address is itself a contract: its fingerprint and who may change it.
//
// READ ONLY. Nothing here signs or sends anything, and no key is ever used or asked for. It reads a
// Koinos node with plain JSON-RPC read calls (READ_METHODS) and needs no koilib, so the web page runs
// without 'unsafe-eval'. No dependencies: the same file runs in Node 22+ and in the browser.
//
// Everything read from the chain (names, symbols) is data: the page shows it with textContent only.

import {
  addressBytes, base58Encode, base64ToBytes, bytesToBase64url, decodeContractMetadata, decodeFields,
  encodeField1, mapLimit, upgradeRule, validateWatchlist, GET_CONTRACT_METADATA,
} from '../../upgrade-transparency/src/upgrades.js';
import { checkToken, decodeField1, tierOf, validateList } from '../../token-list/src/token-list.js';
import { validateKnown } from '../../known-contracts/src/known.js';
import { validateSameNames } from '../../token-list/src/same-names.js';
import { describeLaunchToken, readLaunchToken } from '../../token-launch/src/settings.js';
import { templateOf } from '../../contract-diff/src/templates.js';
import { describeFamily, familyOf, indexAudit, neverUpgrades, trustedName, validateAudit } from '../../contract-audit/src/lookup.js';
import { isMainnetChainId, sameChainId } from '../../kit/src/chain-id.js';
import { plainText, tokenText } from '../../kit/src/text.js';
import { indexReports, reportLine, sameCodeLine, sameCodeReport, scamCodeIndex, validateReports } from '../../report-scam/src/report-scam.js';

export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';

// A uint64 allowance of 2^64 - 1 means "no limit" (the same value the allowance checker uses).
export const UNLIMITED = 2n ** 64n - 1n;

// KCS-1/KCS-4 token entry points (the same numbers as koilib 10.0.0's utils.tokenAbi).
export const ENTRY = Object.freeze({
  name: 0x82a3537f,
  symbol: 0xb76a7ca1,
  decimals: 0xee80fd2f,
  balanceOf: 0x5c721497,
  allowance: 0x32f09fa1,
  getAllowances: 0x8fa16456,
});

// The only node calls this file makes. All of them only read.
export const READ_METHODS = Object.freeze([
  'chain.get_chain_id',
  'chain.read_contract',
  'chain.invoke_system_call',
  'account_history.get_account_history',
]);

export const LIMITS = Object.freeze({
  historyEntries: 1000, // newest wallet history entries read
  historyPage: 100,
  allowancePage: 50, // allowances per get_allowances call
  allowancePages: 20, // so at most 1000 spenders per token
  askedSpenders: 50, // spenders asked about one by one, on a token that can't list its allowances
  tokens: 60, // tokens checked per wallet
  contracts: 60, // other contracts looked up (spenders and contracts used)
  concurrency: 3, // reads at once (public nodes rate-limit)
  timeoutMs: 15_000,
});

// Well-known mainnet apps that are not on the watch list or the token list. Addresses read from
// mainnet on 2026-12-05 (see tools/swap-quote/src/venues.js and its fixture); a test keeps them in
// step with that file.
export const KNOWN_APPS = Object.freeze([
  Object.freeze({ address: '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s', name: 'KoinDX swap (periphery)' }),
  Object.freeze({ address: '1Bke72aGbpq4brDY3m1UQxRCGBB9GPTJQz', name: 'Trade Koinos order book' }),
]);

// Well-known mainnet tokens that every wallet is checked for, even when its history shows nothing.
export const MAINNET_BASE_TOKENS = Object.freeze(['19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq']);

export const LEVELS = ['danger', 'warning', 'info', 'ok'];
const rank = (level) => LEVELS.indexOf(level);

// ---- reading a node ----

// The node answered, with an error: the contract refused or has no such function. This is an
// answer about the contract. Anything else (no answer, timeout, HTTP error) is a failed check.
export class NodeSaid extends Error {
  constructor(message) {
    super(message);
    this.name = 'NodeSaid';
  }
}

// One read call. A busy public node is asked again after a growing pause (with a little jitter, so
// parallel reads do not all come back at once). In a browser, api.koinos.io's "too many requests"
// answer carries no CORS header, so the page never sees HTTP 429: fetch just throws a TypeError
// ("Failed to fetch"). That is retried the same way, as are 502, 503 and 504 (Carl saw every token
// check fail with "Failed to fetch", 2026-12-06). A node error (NodeSaid) and a timeout are not retried.
export const RETRY_STATUS = Object.freeze([429, 502, 503, 504]);
export const retryWait = (attempt, random = Math.random) => Math.round(500 * 2 ** attempt * (0.75 + random() / 2));

export async function rpc(url, method, params, { fetchFn = globalThis.fetch, timeoutMs = LIMITS.timeoutMs, retries = 4, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random } = {}) {
  if (!READ_METHODS.includes(method)) throw new Error(`not a read call: ${method}`);
  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
    } catch (e) {
      clearTimeout(timer);
      if (e?.name === 'AbortError') throw new Error(`no answer from the node within ${timeoutMs / 1000} seconds`);
      // No answer at all (busy node without CORS headers, or a network blip): wait and ask again.
      if (attempt < retries) {
        await sleep(retryWait(attempt, random));
        continue;
      }
      throw new Error('the node did not answer (it may be busy); try again in a minute');
    }
    try {
      if (RETRY_STATUS.includes(res.status) && attempt < retries) {
        const after = Number(res.headers?.get?.('retry-after'));
        await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 10) * 1000 : retryWait(attempt, random));
        continue;
      }
      if (!res.ok) throw new Error(`the node answered HTTP ${res.status}`);
      const body = await res.json();
      if (body?.error) throw new NodeSaid(`the node said: ${String(body.error.message ?? body.error.data ?? 'error').slice(0, 200)}`);
      if (!body || typeof body !== 'object' || !('result' in body)) throw new Error('the node sent an answer with no result'); // not "empty": a lost answer must never read as 0
      return body.result ?? {};
    } catch (e) {
      if (e?.name === 'AbortError') throw new Error(`no answer from the node within ${timeoutMs / 1000} seconds`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function readChainId(url, options) {
  const result = await rpc(url, 'chain.get_chain_id', {}, options);
  return String(result.chain_id ?? '');
}

/**
 * The first of these nodes that answers: { url, chainId }. A page uses it once, at the start, and then reads
 * everything from that ONE node, so two nodes' answers are never mixed. When none answers, the first node's
 * error is thrown (the page's plainError turns it into plain words).
 */
export async function reachableNode(urls, { retries = 2, ...options } = {}) {
  let first = null;
  for (const url of urls) {
    try {
      const chainId = await readChainId(url, { retries, ...options });
      if (chainId) return { url, chainId };
      throw new Error('The node did not give its chain id.');
    } catch (error) {
      first ??= error;
    }
  }
  throw first ?? new Error('No node to ask.');
}

// ---- a little protobuf, for the arguments we send ----

function varint(n) {
  let v = BigInt(n);
  if (v < 0n) throw new Error('negative number');
  const out = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    out.push(b);
  } while (v > 0n);
  return out;
}

// fields: [[number, value]] where value is bytes (length-delimited), a BigInt/number (varint) or a boolean.
export function encodeMessage(fields) {
  const out = [];
  for (const [field, value] of fields) {
    if (value instanceof Uint8Array) {
      out.push(...varint((field << 3) | 2), ...varint(value.length), ...value);
    } else if (typeof value === 'boolean') {
      if (value) out.push(...varint(field << 3), 1);
    } else {
      out.push(...varint(field << 3), ...varint(value));
    }
  }
  return Uint8Array.from(out);
}

// Bytes as base64url WITH "=" padding, the way koilib sends them. The Koinos JSON-RPC service refuses
// unpadded base64 whose length is not a multiple of 4 ("Unable to translate request").
export function argsBase64(bytes) {
  const s = bytesToBase64url(bytes);
  return s + '='.repeat((4 - (s.length % 4)) % 4);
}

async function readContract(url, contract, entryPoint, args, options) {
  const result = await rpc(url, 'chain.read_contract', { contract_id: contract, entry_point: entryPoint, args: argsBase64(args) }, options);
  return base64ToBytes(result.result ?? '');
}

const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Bytes of an address in an answer -> the address text, or null when it is not a valid address.
export async function addressFrom(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 25) return null;
  const text = base58Encode(bytes);
  try {
    await addressBytes(text);
    return text;
  } catch {
    return null;
  }
}

function uint64Field(bytes, field) {
  const values = decodeFields(bytes)[field] ?? [];
  const last = values[values.length - 1];
  if (last === undefined) return 0n;
  if (typeof last !== 'bigint' || last > UNLIMITED) throw new Error('bad number in the node\'s answer');
  return last;
}

// What code an address runs and who may replace it (get_contract_metadata, system call 112).
export async function readContractState(url, address, options) {
  const args = encodeField1(await addressBytes(address));
  const result = await rpc(url, 'chain.invoke_system_call', { id: GET_CONTRACT_METADATA, args: argsBase64(args) }, options);
  if (!result.value) return { exists: false };
  return decodeContractMetadata(base64ToBytes(result.value));
}

// A token's balance for owner, as a BigInt (balance_of).
export async function readBalance(url, token, owner, options) {
  const args = encodeMessage([[1, await addressBytes(owner)]]);
  return uint64Field(await readContract(url, token, ENTRY.balanceOf, args, options), 1);
}

/** Only a token's symbol: enough to compare its name, even when its other answers fail. */
export async function readSymbol(url, token, options) {
  return decodeField1(await readContract(url, token, ENTRY.symbol, new Uint8Array(0), options), 'string');
}

// { symbol, name, decimals } of a token. Throws NodeSaid when the contract is not a token.
export async function readTokenInfo(url, token, options) {
  const read = async (entry, type) => decodeField1(await readContract(url, token, ENTRY[entry], new Uint8Array(0), options), type);
  const symbol = await read('symbol', 'string');
  const name = await read('name', 'string');
  const decimals = await read('decimals', 'uint32');
  return { symbol, name, decimals };
}

/**
 * Every allowance `owner` has given on one token (KCS-4 get_allowances), page by page.
 * Returns { supported, allowances: [{ spender, value }], complete, named, reason? }. named is false when the answer did
 * not say whose list it is (KCS-4 says it must): an empty one then proves nothing. garbled: true when the answer could
 * not be read as a list. supported is false
 * when the token has no get_allowances (the node answered with an error). Zero allowances are left out.
 */
export async function listAllowances(url, token, owner, { pageSize = LIMITS.allowancePage, maxPages = LIMITS.allowancePages, ...options } = {}) {
  const ownerBytes = await addressBytes(owner);
  const seen = new Map();
  let named = true;
  let start = null;
  for (let page = 0; page < maxPages; page += 1) {
    const fields = [[1, ownerBytes]];
    if (start) fields.push([2, start]);
    fields.push([3, pageSize], [4, false]);
    const raw = await readContract(url, token, ENTRY.getAllowances, encodeMessage(fields), options).catch((error) => {
      if (error instanceof NodeSaid) return error;
      throw error;
    });
    if (raw instanceof NodeSaid) return { supported: false, allowances: [], complete: true, reason: raw.message };
    let answer;
    let entries;
    try {
      answer = decodeFields(raw);
      entries = (answer[2] ?? []).map((entry) => (entry instanceof Uint8Array ? decodeFields(entry) : null));
    } catch {
      return { supported: false, allowances: [], complete: true, garbled: true, reason: 'the token sent an answer that is not a list' };
    }
    if (answer[1]?.[0] && !sameBytes(answer[1][0], ownerBytes)) {
      return { supported: false, allowances: [], complete: true, reason: 'the token answered for a different owner' };
    }
    if (!answer[1]?.[0]) named = false;
    let added = 0;
    let lastSpender = null;
    for (const f of entries) {
      if (!f) continue;
      lastSpender = f[1]?.[0] ?? lastSpender;
      const spender = await addressFrom(f[1]?.[0]);
      const value = f[2]?.[f[2].length - 1] ?? 0n;
      if (!spender || typeof value !== 'bigint' || value > UNLIMITED || seen.has(spender)) continue;
      seen.set(spender, value);
      added += 1;
    }
    // A short page is the last. A page with nothing new means the contract repeats itself.
    if (entries.length < pageSize || added === 0 || !lastSpender) {
      return { supported: true, allowances: nonZero(seen), complete: true, named };
    }
    start = lastSpender;
  }
  return { supported: true, allowances: nonZero(seen), complete: false, named };
}

/**
 * For a token that can't list its allowances: asks it about each of these spenders with allowance(owner, spender).
 * Returns { answered, allowances, unanswered }, zeros left out. answered is false when the token refused a question or
 * said something that is not a number. unanswered is the error when the node did not answer for some spender (or null):
 * what was read is still returned, so one lost read never hides a spending right that was found.
 */
export async function askAllowances(url, token, owner, spenders, options) {
  const ownerBytes = await addressBytes(owner);
  const allowances = [];
  let answered = true;
  let unanswered = null;
  let lost = 0;
  await mapLimit(spenders, LIMITS.concurrency, async (spender) => {
    if (lost >= 2) return; // the node is gone: do not make the person wait for every one that is left
    const args = encodeMessage([[1, ownerBytes], [2, await addressBytes(spender)]]);
    let bytes;
    try {
      bytes = await readContract(url, token, ENTRY.allowance, args, options);
    } catch (error) {
      if (error instanceof NodeSaid) answered = false;
      else {
        lost += 1;
        unanswered ??= error;
      }
      return;
    }
    let value = null;
    try {
      // No bytes is 0 (how protobuf writes it). Bytes without a number in field 1 are not an answer.
      if (!bytes.length || decodeFields(bytes)[1]) value = uint64Field(bytes, 1);
    } catch {
      // not a message at all
    }
    if (typeof value !== 'bigint' || value > UNLIMITED) answered = false;
    else if (value > 0n) allowances.push({ spender, value });
  });
  return { answered, allowances, unanswered };
}

const nonZero = (map) => [...map].filter(([, v]) => v > 0n).map(([spender, value]) => ({ spender, value }));

const TOKEN_EVENTS = ['transfer_event', 'mint_event', 'burn_event'];

/**
 * Reads the wallet's history (newest first) and returns what it touched:
 *  approved: tokens it gave an allowance on (approve events where it is the owner);
 *  approvals: Map token -> { spenders: Set, unread }, who it approved there (unread: one could not be read);
 *  tokens:   tokens that moved to or from it (transfer, mint, burn events naming it);
 *  called:   Map contract -> number of calls, for transactions the wallet itself sent.
 * Also { scanned, complete, available, error? }. available is false when the node has no
 * account history service.
 */
// Node answers on the first page that do NOT mean "no account history" (a busy node, a limit).
const NOT_NO_HISTORY = /rate|too many|limit|busy|overload|try again|seq_num|timeout|timed out/i;

export async function readActivity(url, owner, { maxEntries = LIMITS.historyEntries, pageSize = LIMITS.historyPage, ...options } = {}) {
  const ownerBytes = await addressBytes(owner);
  const out = { approved: new Set(), approvals: new Map(), tokens: new Set(), called: new Map(), scanned: 0, complete: false, available: true };
  let seq = null;
  while (out.scanned < maxEntries) {
    const params = { address: owner, limit: Math.min(pageSize, maxEntries - out.scanned), ascending: false, irreversible: false };
    if (seq !== null) params.seq_num = seq.toString();
    let answer;
    try {
      answer = await rpc(url, 'account_history.get_account_history', params, options);
    } catch (error) {
      // A node error on the first page means no account history, unless it is a busy node or a limit.
      if (out.scanned === 0 && error instanceof NodeSaid && !NOT_NO_HISTORY.test(String(error.message))) return { ...out, available: false };
      out.error = String(error?.message ?? error).slice(0, 200);
      return out;
    }
    const values = Array.isArray(answer?.values) ? answer.values : [];
    if (values.length === 0) {
      out.complete = true;
      return out;
    }
    let lowest = null;
    for (const entry of values) {
      out.scanned += 1;
      let s;
      try {
        s = BigInt(entry?.seq_num ?? 0);
      } catch {
        s = 0n;
      }
      if (lowest === null || s < lowest) lowest = s;
      const trx = entry?.trx;
      if (!trx) continue;
      const header = trx.transaction?.header ?? {};
      const sender = header.payee || header.payer;
      if (sender === owner && !trx.receipt?.reverted) {
        for (const op of trx.transaction?.operations ?? []) {
          const id = op?.call_contract?.contract_id;
          if (typeof id === 'string' && id !== owner) out.called.set(id, (out.called.get(id) ?? 0) + 1);
        }
      }
      for (const event of trx.receipt?.events ?? []) {
        const name = typeof event?.name === 'string' ? event.name : '';
        const source = event?.source;
        if (typeof source !== 'string' || !Array.isArray(event.impacted) || !event.impacted.includes(owner)) continue;
        if (name.endsWith('approve_event')) {
          await noteApproval(event.data, ownerBytes, source, out);
        } else if (TOKEN_EVENTS.some((e) => name.endsWith(e))) {
          out.tokens.add(source);
        }
      }
    }
    if (lowest === null || lowest === 0n || values.length < params.limit) {
      out.complete = true;
      return out;
    }
    seq = lowest - 1n;
  }
  return out;
}

// Notes an approve event given BY this owner (field 1), not to it: its token, and who was approved (field 2).
// Unreadable: the token is kept (checking one too many is harmless), and marked, since a spender may be missing.
async function noteApproval(data, ownerBytes, token, out) {
  let f = {};
  try {
    f = decodeFields(base64ToBytes(data));
  } catch {
    // unreadable
  }
  const owner = f[1]?.[0];
  if (owner && !(owner instanceof Uint8Array && sameBytes(owner, ownerBytes))) return;
  out.approved.add(token);
  if (!out.approvals.has(token)) out.approvals.set(token, { spenders: new Set(), unread: false });
  const seen = out.approvals.get(token);
  const spender = owner ? await addressFrom(f[2]?.[0]) : null;
  if (spender) seen.spenders.add(spender);
  else seen.unread = true;
}

// ---- what we know about addresses (from this site's public lists) ----

export const SITE_URL = 'https://koinos-tools.pages.dev/';
export const SITE_FILES = Object.freeze({
  tokenList: 'token-list/mainnet.json',
  sourceIndex: 'source-verification/records/index.json',
  watchlist: 'upgrade-transparency/watchlist.json',
  knownContracts: 'known-contracts/mainnet.json',
  codeAudit: 'known-contracts/code-audit.json',
  sameNames: 'token-list/same-names.json', // every token on chain that shares a name (item 63)
  scamReports: 'report-scam/reports.json', // checked scam reports (item 71)
});

// Checks each file before it is used. A damaged file is left out (and named in notes), never trusted.
export function checkFiles(files) {
  const ok = {};
  const notes = [];
  const problems = {
    tokenList: (x) => validateList(x),
    watchlist: (x) => validateWatchlist(x),
    knownContracts: (x) => validateKnown(x),
    codeAudit: (x) => validateAudit(x),
    sameNames: (x) => validateSameNames(x),
    scamReports: (x) => validateReports(x),
    sourceIndex: (x) => (x?.standard === 'koinos-source-verification/1' && Array.isArray(x.records) &&
      x.records.every((r) => /^[0-9a-f]{64}$/.test(r?.codeSha256 ?? '') && typeof r.name === 'string' && Array.isArray(r.deployments)) ? [] : ['not a record index']),
  };
  for (const [key, check] of Object.entries(problems)) {
    if (files?.[key] === undefined || files[key] === null) continue;
    if (check(files[key]).length === 0) ok[key] = files[key];
    else notes.push(`The ${{ tokenList: 'token list', watchlist: 'upgrade watch list', knownContracts: 'known contracts list', codeAudit: 'code audit file', sameNames: 'same-name token list', scamReports: 'scam report list' }[key] ?? 'source verification list'} could not be used (it is damaged), so it was left out.`);
  }
  return { files: ok, notes };
}

// Reads the three public lists from this site (or another copy of it). A list that cannot be read is
// left out, and named in notes, so the scan still runs.
export async function loadSiteFiles(base = SITE_URL, { fetchFn = globalThis.fetch } = {}) {
  const files = {};
  const notes = [];
  await Promise.all(Object.entries(SITE_FILES).map(async ([key, path]) => {
    try {
      const res = await fetchFn(new URL(path, base).href, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const file = await res.json();
      if (file === null || typeof file !== 'object') throw new Error('it is empty');
      files[key] = file;
    } catch (error) {
      notes.push(`Could not read ${path} (${String(error?.message ?? error).slice(0, 80)}), so it was not used.`);
    }
  }));
  return { files, notes };
}

/**
 * Builds the lookups from the site's files. Each one is optional, and is used only when it is for
 * the chain the node is on.
 * tokenList: site/token-list/mainnet.json; sourceIndex: site/source-verification/records/index.json;
 * watchlist: site/upgrade-transparency/watchlist.json; knownContracts: site/known-contracts/mainnet.json;
 * apps: [{ address, name }].
 */
export function buildKnowledge({ chainId, tokenList = null, sourceIndex = null, watchlist = null, knownContracts = null, codeAudit = null, sameNames = null, scamReports = null, apps = [], notes = [] } = {}) {
  const forThisChain = (file) => file && (file.chainId === undefined || sameChainId(file.chainId, chainId));
  const onMainnet = isMainnetChainId(chainId);
  const list = forThisChain(tokenList) ? tokenList : null;
  const k = {
    chainId,
    // checkToken() reads list.sameNames: every token on chain that shares a name.
    tokenList: list && sameNames && sameChainId(sameNames.chainId, chainId) ? { ...list, sameNames } : list,
    watch: new Map(),
    names: new Map(),
    // Source records name code, not addresses: a record is valid on any chain.
    verifiedCode: new Map(),
    verifiedAt: new Map(), // mainnet address -> record (it was verified there before)
    notes: [...notes],
    // The notes handed in are the lists that did not load or were damaged: a warning they hold may be missing.
    listProblems: [...notes],
    scamListMissing: onMainnet && !scamReports,
    // What each code on mainnet can do (tools/contract-audit), by fingerprint and by address.
    audit: forThisChain(codeAudit) && sameChainId(codeAudit.chainId, chainId) ? indexAudit(codeAudit) : null,
    // Checked scam reports (site/report-scam/reports.json): Koinos mainnet addresses only.
    reports: onMainnet && scamReports ? indexReports(scamReports) : new Map(),
  };
  // Code fingerprints of reported scams (item 74), for "runs the same code as a reported scam".
  k.scamCodes = scamCodeIndex(k.reports, k.audit);
  if (tokenList && !k.tokenList) k.notes.push('The token list is for Koinos mainnet, and this node is on another chain, so tokens were not compared with it.');
  if (forThisChain(watchlist)) {
    for (const c of watchlist.contracts ?? []) {
      k.watch.set(c.address, c);
      k.names.set(c.address, c.name);
    }
  }
  if (forThisChain(knownContracts)) {
    for (const c of knownContracts.contracts ?? []) if (!k.names.has(c.address)) k.names.set(c.address, c.name);
  }
  if (onMainnet) for (const app of apps) if (!k.names.has(app.address)) k.names.set(app.address, app.name);
  for (const t of k.tokenList?.tokens ?? []) {
    if (!k.names.has(t.address) && tierOf(t) === 'verified') k.names.set(t.address, `${t.symbol} token`);
  }
  for (const r of sourceIndex?.records ?? []) {
    k.verifiedCode.set(r.codeSha256, r);
    if (onMainnet) for (const d of r.deployments ?? []) if (d.network === 'mainnet') k.verifiedAt.set(d.address, r);
  }
  return k;
}

/**
 * Everything we can say about one contract address.
 * Returns { address, isContract, state, rule, name, verified (record|null), changedSinceVerified,
 *           watch (entry|null), changedSinceChecked, newSystemCode, error? }.
 * newSystemCode: a system contract whose code nobody here has read yet. Block producers voted on it, so it is not
 * "changed with no notice": both changedSince... are false for a system contract.
 */
export async function lookUpContract(url, address, knowledge, options) {
  const out = { address, name: knowledge.names.get(address) ?? null, watch: knowledge.watch.get(address) ?? null };
  try {
    out.state = await readContractState(url, address, options);
  } catch (error) {
    out.error = String(error?.message ?? error).slice(0, 200);
    return out;
  }
  out.isContract = out.state.exists === true;
  out.rule = upgradeRule(out.state);
  // A Koinos Tools template build is named, with the options it offers.
  out.template = out.isContract ? templateOf(out.state.codeSha256) : null;
  if (!out.name && out.template) out.name = out.template.name;
  out.audit = out.isContract ? familyOf(knowledge.audit, { codeSha256: out.state.codeSha256 }) : null;
  // A name from the code audit only when it fits this address (a copy of a listed contract's code
  // elsewhere never borrows its name, and so is never treated as a known app).
  // Known by its ADDRESS, not only by its code: anyone can upload a copy of published code and change it later.
  // So a name that comes from the code itself (a public build, a template) never counts here, only one given to this address.
  out.byAddress = Boolean(knowledge.names.get(address) || (out.audit?.namedBy === 'address' && trustedName(out.audit, address)) || out.state.system);
  const entry = knowledge.tokenList?.tokens.find((t) => t.address === address);
  out.listed = entry ? tierOf(entry) : null; // its group on the token list, if it is there
  if (!out.name) out.name = trustedName(out.audit, address);
  out.verified = out.isContract ? knowledge.verifiedCode.get(out.state.codeSha256) ?? null : null;
  const before = knowledge.verifiedAt.get(address);
  out.changedSinceVerified = Boolean(before && out.isContract && before.codeSha256 !== out.state.codeSha256);
  const known = out.watch?.known;
  out.changedSinceChecked = Boolean(known?.codeSha256 && out.isContract && known.codeSha256 !== out.state.codeSha256 && !out.watch.updatesOften);
  out.newSystemCode = false;
  if (out.state.system) {
    out.newSystemCode = out.changedSinceVerified || out.changedSinceChecked || (known?.codeRead === false && known.codeSha256 === out.state.codeSha256);
    out.changedSinceVerified = false;
    out.changedSinceChecked = false;
  }
  return out;
}

// ---- the findings, in plain words ----

export function formatAmount(value, decimals) {
  const v = BigInt(value);
  if (v === UNLIMITED) return 'Unlimited';
  const d = Number.isInteger(decimals) && decimals >= 0 && decimals <= 30 ? decimals : 0;
  if (d === 0) return v.toString();
  const s = v.toString().padStart(d + 1, '0');
  const whole = s.slice(0, -d);
  const frac = s.slice(-d).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

const tokenLabel = (t) => (t?.symbol ? `${t.symbol}` : 'a token');
const contractLabel = (c) => c?.name ?? (c?.verified ? c.verified.name : null);
const isCopy = (c) => Boolean(c?.isContract && c.byAddress === false); // known code at an address on none of our lists
const isKnown = (c) => Boolean(c && (c.name || c.verified || c.state?.system));
// Every page asks this one question the same way, so no page calls "known" what another one warns about.
/** What lookUpContract's answer says: 'known' (this address is on our lists), 'copy' (known code, unlisted address), 'wallet', 'unchecked' or 'unknown'. */
export function contractStanding(c) {
  if (!c || c.error) return 'unchecked';
  if (!c.isContract) return 'wallet';
  if (!isKnown(c)) return 'unknown';
  return isCopy(c) ? 'copy' : 'known';
}
const notReviewed = (c) => (c.listed ? 'It is on the token list, but nobody has reviewed it, and its source code is not verified.' : 'It is not on any list here and its source code is not verified.');

// One plain sentence from the code audit for a contract nobody has named (or '').
function auditNote(family) {
  if (!family?.codeRead) return '';
  const d = describeFamily(family);
  const watch = (family.powers ?? []).filter((p) => p.level === 'watch').map((p) => p.words);
  const what = family.confidence === 'unknown' || family.namedBy === 'address' ? '' : ` Its code is: ${family.name}.`;
  return `${what}${watch.length ? ` ${watch.join(' ')}` : ''}${family.hidden?.length ? ` ${d.lines.at(-1)}` : ''}`;
}

function upgradeNote(c) {
  if (!c?.isContract || c.state?.system) return '';
  if (c.state?.flags?.upload && neverUpgrades(c.audit)) return ' Nobody can replace its code.';
  if (c.rule?.level === 'one-key') return ' Whoever holds its key can replace its code at any time, with no notice.';
  if (c.rule?.level === 'own-rules') return ' Its own code decides who may replace its code.';
  return '';
}

/**
 * Turns what was read into findings: [{ level, kind, title, detail, address?, token?, action? }].
 * action is { text, tool, params } for a link to another tool on this site.
 * Pure: no reads. report = { owner, network, self, tokens, allowanceRows, contracts (Map), activity, failed, skipped, knowledge }.
 */
export function buildFindings(report) {
  const f = [];
  const { owner, network, contracts } = report;
  const revoke = { text: 'Cancel it', tool: 'allowances', params: { owner, network } };

  // The address itself.
  const self = report.self;
  if (self?.isContract) {
    const name = contractLabel(self);
    f.push({
      level: self.state.system ? 'ok' : 'info',
      kind: 'self-contract',
      title: `This address is a contract${name ? ` (${name})` : ''}, not a plain wallet.`,
      detail: `${self.rule.text}${self.verified ? (self.verified.edited ? ' Its code was rebuilt from public source plus a small change shown on the source verification page.' : ' Its source code is verified.') : ' Its source code is not verified here.'}${auditNote(self.audit)}`,
      address: owner,
      action: { text: 'See who controls it', tool: 'contract-safety', params: { address: owner } },
    });
  }

  // Checked scam reports (item 71) come first: they are the clearest warning we have.
  const reports = report.knowledge?.reports ?? new Map();
  const reported = (address) => reports.get(address) ?? null;
  const reportAction = (r) => ({ text: 'Read the report', tool: 'report-scam', params: { q: r.target } });
  if (reported(owner)) {
    const r = reported(owner);
    f.push({ level: 'danger', kind: 'reported', address: owner, title: 'This address itself was reported as a scam.', detail: reportLine(r), action: reportAction(r) });
  }
  // Same code as a reported scam (item 74): a rare code (not a known project, not a common template) that a
  // checked report named. Never for the reported address itself (that one has its own, clearer line).
  const scamCodes = report.knowledge?.scamCodes ?? new Map();
  const sameCode = (family, address) => (reported(address) ? null : sameCodeReport(scamCodes, family, address));
  if (sameCode(report.self?.audit, owner)) {
    const r = sameCode(report.self.audit, owner);
    f.push({ level: 'warning', kind: 'same-code', address: owner, title: 'This address runs the same code as a reported scam.', detail: sameCodeLine(r), action: reportAction(r) });
  }

  // Allowances.
  for (const row of report.allowanceRows) {
    const c = contracts.get(row.spender);
    const amount = row.unlimited ? 'no limit' : `up to ${formatAmount(row.value, row.token.decimals)} ${tokenLabel(row.token)}`;
    const base = { kind: 'allowance', address: row.spender, token: row.token.address, action: revoke };
    if (reported(row.spender)) {
      f.push({ ...base, level: 'danger', title: `A reported scam may spend your ${tokenLabel(row.token)} (${amount}). Cancel it now.`, detail: `${row.spender}: ${reportLine(reported(row.spender))}` });
    } else if (c && !c.error && !isKnown(c) && sameCode(c.audit, row.spender)) {
      f.push({ ...base, kind: 'same-code', level: 'danger', title: `A contract with the same code as a reported scam may spend your ${tokenLabel(row.token)} (${amount}). Cancel it now.`, detail: `${row.spender}: ${sameCodeLine(sameCode(c.audit, row.spender))}` });
    } else if (!c || c.error) {
      f.push({ ...base, level: row.unlimited ? 'danger' : 'warning', title: `An allowance on ${tokenLabel(row.token)} (${amount}) to an address we could not check.`, detail: `We could not read what ${row.spender} is${c?.error ? ` (${c.error})` : ''}. If you do not know it, cancel the allowance.` });
    } else if (!c.isContract) {
      f.push({ ...base, level: row.unlimited ? 'danger' : 'warning', title: `A plain wallet may spend your ${tokenLabel(row.token)} (${amount}).`, detail: `${row.spender} is not a contract: a person with its key can take ${row.unlimited ? 'all of it' : 'that much'} at any time. If you did not mean to give this, cancel it now.` });
    } else if (isKnown(c) && isCopy(c)) {
      f.push({ ...base, level: row.unlimited ? 'danger' : 'warning', title: `A contract with the code of ${contractLabel(c)} may spend your ${tokenLabel(row.token)} (${amount}).`, detail: `${row.spender} runs code we know, but this address is on none of our lists: anyone can upload a copy.${upgradeNote(c)} If you do not use it any more, cancel the allowance.` });
    } else if (isKnown(c)) {
      const name = contractLabel(c) ?? 'A system contract';
      const changed = c.changedSinceVerified || c.changedSinceChecked;
      f.push({ ...base, level: row.unlimited || changed ? 'warning' : 'info', title: `${name} may spend your ${tokenLabel(row.token)} (${amount}).`, detail: `${row.unlimited ? 'An unlimited allowance stays after you are done with the app. Cancel it when you no longer use it.' : 'A known app. Cancel it when you no longer use it.'}${upgradeNote(c)}${changed ? ' Its code changed since it was last checked, and nobody has checked the new code here.' : ''}${c.newSystemCode ? ' Block producers voted in new code for it, and we have not read that code yet.' : ''}` });
    } else {
      f.push({ ...base, level: row.unlimited ? 'danger' : 'warning', title: `An unknown contract may spend your ${tokenLabel(row.token)} (${amount}).`, detail: `${row.spender}: ${notReviewed(c)}${upgradeNote(c)}${auditNote(c.audit)} If you do not use it any more, cancel the allowance.` });
    }
  }

  // Tokens held.
  const verifiedHeld = [];
  for (const t of report.tokens) {
    if (t.error || !(t.balance > 0n)) continue;
    const check = t.check;
    const held = `${formatAmount(t.balance, t.decimals)} ${t.symbol}`;
    const base = { kind: 'token', address: t.address, token: t.address, action: { text: 'Look it up in the token list', tool: 'token-list', params: { q: t.address } } };
    if (reported(t.address)) {
      f.push({ ...base, level: 'danger', title: `You hold ${held}, a token reported as a scam.`, detail: `${reportLine(reported(t.address))} Do not buy more, and never approve it to spend your other coins.`, action: reportAction(reported(t.address)) });
    } else if (check?.status !== 'verified' && sameCode(t.audit, t.address)) {
      const r = sameCode(t.audit, t.address);
      f.push({ ...base, kind: 'same-code', level: 'warning', title: `You hold ${held}, a token with the same code as a reported scam.`, detail: `${sameCodeLine(r)} Do not buy more, and never approve it to spend your other coins.`, action: reportAction(r) });
    } else if (!check) {
      f.push({ ...base, level: 'info', title: `You hold ${held}.`, detail: 'There is no token list for this chain, so it was not compared with one.' });
    } else if (check.status === 'known-lookalike') {
      f.push({ ...base, level: 'danger', title: `You hold ${held}, a known copy${check.real ? ` of ${check.real.symbol}` : ''}.`, detail: `${check.lookalike.reason ?? ''} It is not the real token. Do not buy more or trade it as if it were.`.trim() });
    } else if (check.status === 'lookalike') {
      f.push({ ...base, level: 'danger', title: `You hold ${held}: its name reads like ${check.real.symbol}, but it is a different token.`, detail: `${t.symbol !== check.real.symbol ? `Its symbol is "${t.symbol}", not "${check.real.symbol}": the letters only look alike. ` : ''}The real ${check.real.symbol} is at ${check.real.address}. This one is at ${t.address}. ${plainText(check.warnings.join(' '))}`.trim() });
    } else if (check.status === 'verified') {
      verifiedHeld.push(t.symbol);
    } else {
      const tier = check.status === 'listed' ? tierOf(check.token) : 'not listed';
      const known = tier === 'known-code';
      f.push({ ...base, level: check.near ? 'warning' : 'info', title: known ? `You hold ${held}. Its code is known, but nobody has reviewed who made it.` : `You hold ${held}, a token nobody has reviewed${tier === 'not listed' ? ' (not on the token list)' : ''}.`, detail: `${check.near ? '' : known ? 'It is on the token list because it runs exactly a token code that was checked before. ' : 'Not bad by itself: most tokens are on no list. '}Trust its address, never its name.${check.warnings.length ? ` ${plainText(check.warnings.join(' '))}` : ''}` });
    }
  }
  // What the code of other tokens held can do (tools/contract-audit), when it gives someone power
  // over holders: more supply, pause, block lists, or functions its ABI hides.
  for (const t of report.tokens) {
    if (t.error || !(t.balance > 0n) || t.launch || !t.audit?.codeRead || t.audit.level !== 'watch') continue;
    if (t.check?.status === 'verified' && t.audit.kind === 'system') continue;
    const watch = (t.audit.powers ?? []).filter((p) => p.level === 'watch');
    const hidden = t.audit.hidden ?? [];
    f.push({
      level: hidden.length ? 'warning' : 'info',
      kind: 'token-code',
      address: t.address,
      token: t.address,
      title: `${t.symbol || 'A token you hold'}: what its code lets someone do.`,
      detail: [...watch.map((p) => p.words), hidden.length ? `Its code answers functions its published ABI leaves out: ${hidden.join(', ')}.` : '', t.audit.upgraded ? 'Its code was replaced before: this is the code at our last read of the whole chain.' : ''].filter(Boolean).join(' '),
      action: { text: 'See its report card', tool: 'token-report-card', params: { token: t.address } },
    });
  }

  // Koinos Tools launch tokens held: every option in plain words (supply, team share, limits, taxes...).
  for (const t of report.tokens) {
    if (!t.launch) continue;
    const level = t.launch.level === 'ok' ? 'info' : t.launch.level;
    f.push({ level, kind: 'launch-token', address: t.address, token: t.address, title: `${t.symbol || 'A token you hold'}: ${t.launch.title}.`, detail: t.launch.lines.join(' '), action: { text: 'Read it on the launch page', tool: 'token-launch', params: { token: t.address } } });
  }
  if (verifiedHeld.length) {
    f.push({ level: 'ok', kind: 'tokens-verified', title: `${verifiedHeld.length} verified token${verifiedHeld.length === 1 ? '' : 's'} held: ${verifiedHeld.join(', ')}.`, detail: 'These are the real tokens of those names (by address, on the verified token list).' });
  }

  // Contracts used (sent to by this wallet), other than tokens and spenders already covered.
  const spenders = new Set(report.allowanceRows.map((r) => r.spender));
  const tokenAddresses = new Set(report.tokens.filter((t) => !t.error).map((t) => t.address));
  const unknownUsed = [];
  for (const [address, count] of report.activity?.called ?? []) {
    const c = contracts.get(address);
    if (!c || c.error) continue;
    const base = { kind: 'contract', address, action: { text: 'See what it can do', tool: 'contract-safety', params: { address } } };
    if (reported(address)) {
      if (!spenders.has(address) && !tokenAddresses.has(address)) f.push({ ...base, level: 'warning', title: `You used ${contractLabel(c) ?? 'a contract'} that was reported as a scam.`, detail: `${address}: ${reportLine(reported(address))} Stop using it.`, action: reportAction(reported(address)) });
    } else if (!isKnown(c) && sameCode(c.audit, address)) {
      const r = sameCode(c.audit, address);
      if (!spenders.has(address) && !tokenAddresses.has(address)) f.push({ ...base, kind: 'same-code', level: 'warning', title: `You used ${contractLabel(c) ?? 'a contract'} that runs the same code as a reported scam.`, detail: `${address}: ${sameCodeLine(r)}`, action: reportAction(r) });
    } else if (c.newSystemCode) {
      // Nobody can slip new code into a system contract: block producers vote on it. True, but nothing to act on.
      f.push({ ...base, kind: 'system-upgrade', level: 'info', title: `${contractLabel(c) ?? 'A system contract'} got new code since we last read it.`, detail: 'It is still the real one, at the same address. New code for a system contract comes only through a vote of the block producers. We have not read this version yet.', action: { text: 'See its upgrades', tool: 'upgrade-transparency', params: { address } } });
    } else if (c.changedSinceVerified) {
      f.push({ ...base, level: 'warning', title: `${contractLabel(c) ?? 'A contract you used'} runs different code now than the code that was verified.`, detail: 'It was upgraded after its source was checked, and nobody has checked the new code here. Look at what it can do before you use it again.' });
    } else if (c.changedSinceChecked) {
      f.push({ ...base, level: 'warning', title: `${contractLabel(c) ?? 'A contract you used'} changed its code since it was last checked, with no notice we know of.`, detail: 'Look at what changed before you use it again.', action: { text: 'See its upgrades', tool: 'upgrade-transparency', params: { address } } });
    } else if (spenders.has(address) || tokenAddresses.has(address)) {
      continue;
    } else if (!c.isContract) {
      continue;
    } else if (!isKnown(c)) {
      unknownUsed.push({ address, count, c });
    }
  }
  if (unknownUsed.length) {
    const oneKey = unknownUsed.filter((u) => u.c.rule?.level === 'one-key').length;
    f.push({
      level: 'info',
      kind: 'contracts-unknown',
      title: `You used ${unknownUsed.length} contract${unknownUsed.length === 1 ? '' : 's'} that nobody has checked here.`,
      detail: `Their source code is not verified on this site.${oneKey ? ` ${oneKey} of them can be replaced at any time by whoever holds their key.` : ''} That is common on Koinos; it only matters if you gave them an allowance or keep funds in them.`,
      addresses: unknownUsed.map((u) => u.address),
    });
  }

  // What could not be checked.
  const a = report.activity;
  if (a && !a.available) {
    f.push({ level: 'info', kind: 'coverage', partial: true, title: 'This node has no wallet history, so only well-known tokens were checked.', detail: 'Use a node with the account history service (like api.koinos.io) for a full scan.' });
  } else if (a?.error) {
    // The node stopped answering: a check that did not load, not something wrong with the wallet.
    f.push({ level: 'info', kind: 'retry', title: 'The wallet history did not load to the end, so the scan is not complete.', detail: `This is not a problem with the wallet. Click Scan again in a minute. (${a.error})` });
  } else if (a && !a.complete) {
    f.push({ level: 'info', kind: 'coverage', partial: true, title: `Only the newest ${a.scanned} history entries were read.`, detail: 'Allowances and tokens from older activity may be missing. KOIN and VHP are always checked. If you remember an older token, add it under "Also check these tokens" and scan again.' });
  }
  // Reads the node did not answer are not findings about the wallet: one calm "scan again" line
  // (Carl, 2026-12-06: orange "Could not check token ... Failed to fetch" looked like real problems).
  const retry = (report.failed ?? []).filter((x) => x.retry);
  if (retry.length) {
    f.push({
      level: 'info',
      kind: 'retry',
      title: `${retry.length} check${retry.length === 1 ? '' : 's'} did not load: the node did not answer (it is often just busy).`,
      detail: 'This is not a problem with the wallet. Click Scan again in a minute to finish the scan.',
      addresses: retry.map((x) => x.address).filter((a, i, all) => a && all.indexOf(a) === i),
    });
  }
  for (const x of report.failed ?? []) {
    if (x.retry) continue;
    f.push({ level: 'info', kind: 'failed', partial: true, title: `Could not check ${x.what}.`, detail: x.message, address: x.address });
  }
  if (report.skipped) {
    f.push({ level: 'info', kind: 'coverage', partial: true, title: `${report.skipped} more address${report.skipped === 1 ? ' was' : 'es were'} not checked (limit reached).`, detail: 'The busiest wallets touch many contracts. The ones with allowances were checked first.' });
  }
  // A list that did not load can hide a red warning: the scan is not complete, and scanning again reads it again.
  const listProblems = report.knowledge?.listProblems ?? [];
  if (listProblems.length) {
    f.push({
      level: 'info',
      kind: 'retry',
      title: `${listProblems.length === 1 ? 'One of our lists' : `${listProblems.length} of our lists`} did not load, so a warning may be missing.`,
      detail: `This is not a problem with the wallet. Click Scan again in a minute. (${listProblems.join(' ')})`,
    });
  }
  for (const note of (report.knowledge?.notes ?? []).filter((n) => !listProblems.includes(n))) f.push({ level: 'info', kind: 'coverage', title: note, detail: '' });

  return f.sort((x, y) => rank(x.level) - rank(y.level));
}

/**
 * Who a spender is, in a few words, for a list of allowances: { level, who, note }. The same rules as the
 * findings above. `c` is lookUpContract's answer (or null), `knowledge` is buildKnowledge's.
 */
export function describeSpender(address, c, knowledge) {
  const report = knowledge?.reports?.get(address);
  if (report) return { level: 'danger', who: 'Reported as a scam', note: 'Cancel it now.' };
  if (!c || c.error) return { level: 'warning', who: 'Could not check who this is', note: 'If you do not know it, cancel it.' };
  if (!isKnown(c) && sameCodeReport(knowledge?.scamCodes ?? new Map(), c.audit, address)) return { level: 'danger', who: 'Same code as a reported scam', note: 'Cancel it now.' };
  if (!c.isContract) return { level: 'danger', who: 'A plain wallet, not an app', note: 'The person who holds it can take this at any time. Cancel it unless you meant to give it.' };
  const changed = c.changedSinceVerified || c.changedSinceChecked;
  if (isKnown(c) && isCopy(c)) return { level: 'warning', who: `Same code as ${contractLabel(c)}`, note: `But this address is on none of our lists: anyone can upload a copy.${upgradeNote(c)} Cancel it if you do not use it.` };
  if (isKnown(c)) return { level: changed ? 'warning' : 'info', who: contractLabel(c) ?? 'A system contract', note: `A known app. Cancel it when you stop using it.${changed ? ' Its code changed since it was last checked.' : ''}${c.newSystemCode ? ' Block producers voted in new code for it, and we have not read that code yet.' : ''}${upgradeNote(c)}` };
  return { level: 'warning', who: contractLabel(c) ?? 'An unknown contract', note: `${notReviewed(c)}${upgradeNote(c)} Cancel it if you do not use it.` };
}

// The overall answer for the top of the page.
export function verdict(findings) {
  const worst = findings.reduce((w, x) => (rank(x.level) < rank(w) ? x.level : w), 'ok');
  const count = (level) => findings.filter((x) => x.level === level).length;
  const retry = findings.some((x) => x.kind === 'retry');
  const partial = findings.some((x) => x.partial);
  const unfinished = retry ? ' The scan did not finish: click Scan again.' : partial ? ' Not everything could be checked.' : '';
  if (worst === 'danger') return { level: 'danger', text: `${count('danger')} thing${count('danger') === 1 ? '' : 's'} to fix now${count('warning') ? `, and ${count('warning')} to look at` : ''}.${unfinished}` };
  if (worst === 'warning') return { level: 'warning', text: `${retry ? '' : 'Nothing urgent, but '}${count('warning')} thing${count('warning') === 1 ? '' : 's'} to look at.${unfinished}` };
  // Never an all-clear while some reads did not load.
  if (retry) return { level: 'incomplete', text: 'Nothing found so far, but the scan did not finish. Click Scan again.' };
  if (partial) return { level: 'incomplete', text: 'Nothing found so far, but not everything could be checked.' };
  return { level: 'ok', text: 'No problems found in what we could check.' };
}

/**
 * The findings in the order a person needs them: { act, unfinished, rest }.
 * act: only what the person should do something about (red and amber). unfinished: what the scan could not check,
 * which is never a problem with the wallet and never an all-clear. rest: everything else that was looked at.
 */
export function groupFindings(findings) {
  const act = findings.filter((f) => f.level === 'danger' || f.level === 'warning');
  const unfinished = findings.filter((f) => !act.includes(f) && (f.kind === 'retry' || f.partial));
  return { act, unfinished, rest: findings.filter((f) => !act.includes(f) && !unfinished.includes(f)) };
}

// Findings that describe the scan itself, not something the wallet owner can fix.
const HEALTH_SKIP = new Set(['retry', 'failed', 'coverage', 'tokens-verified']);

function healthTodo(finding) {
  return {
    level: finding.level,
    title: String(finding.title ?? ''),
    detail: String(finding.detail ?? ''),
    action: finding.action ?? null,
  };
}

/**
 * A 0 to 100 health score and a to-do list from findings. Pure: no reads.
 * Each "fix now" item costs 25 points and each "look at this" item costs 10, down to 0.
 * A finished scan with nothing to do is the "all clear" celebration. A scan that did not
 * load, or that was cut short, is never celebrated, even when the number is 100.
 */
export function healthScore(findings) {
  const list = Array.isArray(findings) ? findings : [];
  const retry = list.some((f) => f?.kind === 'retry');
  const unfinished = retry || list.some((f) => f?.kind === 'failed' || f?.partial);
  const todos = [];
  let score = 100;
  for (const f of list) {
    if (!f || HEALTH_SKIP.has(f.kind)) continue;
    if (f.level === 'danger') {
      score -= 25;
      todos.push(healthTodo(f));
    } else if (f.level === 'warning') {
      score -= 10;
      todos.push(healthTodo(f));
    }
  }
  score = Math.max(0, score);
  const fixed = !unfinished && score === 100 && todos.length === 0;
  // Small approvals to known apps are no to-do, but they are spending rights: never say "nothing can take your tokens".
  const small = list.filter((f) => f?.kind === 'allowance' && f.level === 'info').length;
  let label = 'Fix these first';
  if (fixed) label = 'All clear';
  else if (unfinished && todos.length === 0) label = 'Not finished';
  else if (todos.some((t) => t.level === 'danger')) label = 'Fix these first';
  else if (score >= 80) label = 'Mostly healthy';
  else if (score >= 50) label = 'Needs a look';
  return {
    score,
    complete: !unfinished,
    fixed,
    todos,
    label,
    cheer: !fixed ? '' : small
      ? `All clear. ${small === 1 ? 'One known app' : `${small} known apps`} may still spend a set amount: cancel ${small === 1 ? 'it' : 'them'} when you are done with ${small === 1 ? 'it' : 'them'}.`
      : 'All clear. Nothing we checked can take your tokens. Nice work.',
    note: retry ? 'Some checks did not load, so this score is not final. Scan again in a minute.'
      : unfinished ? 'Not everything could be checked, so this score is not final. “Not checked” below says what is missing.' : '',
  };
}

/**
 * The whole scan for one address. Read only.
 * options: { url, owner, network ('mainnet' | 'test'), files: { tokenList, sourceIndex, watchlist },
 *            notes (from loadSiteFiles), extraTokens, limits, onProgress, fetchFn, timeoutMs }.
 * network 'mainnet' requires the node to be on mainnet; 'test' requires that it is NOT.
 */
export async function scanWallet({ url, owner, network = 'mainnet', files = {}, notes = [], extraTokens = [], limits = {}, onProgress = () => {}, ...options }) {
  const max = { ...LIMITS, ...limits };
  await addressBytes(owner);
  const opts = { ...options, timeoutMs: options.timeoutMs ?? max.timeoutMs };
  onProgress({ step: 'node' });
  const chainId = await readChainId(url, opts);
  if (!chainId) throw new Error('The node did not give its chain id.');
  if (network === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('This node is not on Koinos mainnet. Pick the network it is on.');
  if (network === 'test' && isMainnetChainId(chainId)) throw new Error('This node is on Koinos mainnet, not a test chain. Pick Koinos mainnet.');
  const checked = checkFiles(files);
  const knowledge = buildKnowledge({ chainId, ...checked.files, apps: KNOWN_APPS, notes: [...notes, ...checked.notes] });
  const failed = [];

  onProgress({ step: 'self' });
  const self = await lookUpContract(url, owner, knowledge, opts);
  if (self.error) failed.push({ what: 'whether this address is a contract', message: self.error, address: owner, retry: true });

  onProgress({ step: 'history' });
  const activity = await readActivity(url, owner, { maxEntries: max.historyEntries, pageSize: max.historyPage, ...opts });

  // Tokens: well-known ones, ones it approved, ones that moved, and any the person typed.
  const base = isMainnetChainId(chainId) ? MAINNET_BASE_TOKENS : [];
  const candidates = [];
  for (const a of [...base, ...activity.approved, ...extraTokens, ...activity.tokens]) {
    if (typeof a === 'string' && a !== owner && !candidates.includes(a)) candidates.push(a);
  }
  let skipped = Math.max(0, candidates.length - max.tokens);
  const tokenAddresses = candidates.slice(0, max.tokens);

  let done = 0;
  const tokens = await mapLimit(tokenAddresses, max.concurrency, async (address) => {
    const t = { address };
    let said;
    try {
      const info = await readTokenInfo(url, address, opts);
      said = info.symbol; // compared as the chain gave it; shown without hidden characters
      Object.assign(t, info, { symbol: tokenText(info.symbol), name: tokenText(info.name) });
    } catch (error) {
      t.error = String(error?.message ?? error).slice(0, 200);
      // A contract that moved tokens but answers no symbol is not a token: not a failure.
      if (!(error instanceof NodeSaid)) failed.push({ what: `token ${address}`, message: t.error, address, retry: true });
      t.notToken = error instanceof NodeSaid;
      // It gave an approval there once, and nobody can say what is left of it: never a silent all-clear.
      if (t.notToken && activity.approved.has(address)) failed.push({ what: `the allowances you gave on ${address}`, message: 'You approved an app there before, but it does not answer like a token, so we cannot see who may still spend it.', address });
      onProgress({ step: 'tokens', done: ++done, total: tokenAddresses.length });
      return t;
    }
    try {
      t.balance = await readBalance(url, address, owner, opts);
    } catch (error) {
      t.error = String(error?.message ?? error).slice(0, 200);
      failed.push({ what: `${t.symbol || 'token'} (${address})`, message: t.error, address, retry: !(error instanceof NodeSaid) });
    }
    // Who may spend it is a question of its own: when it fails, what was read about the token above still counts.
    try {
      t.allowances = await listAllowances(url, address, owner, { pageSize: max.allowancePage, maxPages: max.allowancePages, ...opts });
      if (!t.allowances.complete) failed.push({ what: `every allowance on ${t.symbol}`, message: 'It has more spenders than this page reads.', address });
      if (!(t.allowances.supported && t.allowances.named) && activity.approved.has(address)) {
        // It can't list them (or did not say whose list it gave), but it may answer about one spender at a time: ask
        // about everyone this wallet approved.
        const { spenders, unread } = activity.approvals.get(address);
        const listed = new Set(t.allowances.allowances.map((a) => a.spender));
        const ask = [...spenders].filter((x) => !listed.has(x));
        const asked = await askAllowances(url, address, owner, ask.slice(0, max.askedSpenders), opts);
        t.allowances = { ...t.allowances, allowances: [...t.allowances.allowances, ...asked.allowances] };
        if (asked.unanswered) failed.push({ what: `every approval you gave on ${t.symbol || address}`, message: String(asked.unanswered?.message ?? asked.unanswered).slice(0, 200), address, retry: true });
        if (!asked.answered || unread || ask.length > max.askedSpenders) failed.push({ what: `every approval you gave on ${t.symbol || address}`, message: 'You approved an app on this token before, and the token does not say who may still spend it. If you hold it and do not trust that app, move the tokens to a new wallet.', address });
      } else if (t.allowances.garbled || (base.includes(address) && !(t.allowances.supported && t.allowances.named))) {
        failed.push({ what: `allowances on ${t.symbol || address}`, message: t.allowances.reason ?? 'the token did not say whose list it gave', address });
      }
    } catch (error) {
      failed.push({ what: `allowances on ${t.symbol || 'token'} (${address})`, message: String(error?.message ?? error).slice(0, 200), address, retry: !(error instanceof NodeSaid) });
    }
    if (knowledge.tokenList) t.check = checkToken(knowledge.tokenList, { address, symbol: said });
    t.audit = familyOf(knowledge.audit, { address });
    onProgress({ step: 'tokens', done: ++done, total: tokenAddresses.length });
    return t;
  });

  // Held tokens made with the Koinos Tools launch template: read their options (read only).
  await mapLimit(tokens.filter((t) => !t.error && t.balance > 0n), max.concurrency, async (t) => {
    try {
      const info = await readLaunchToken(url, t.address, opts);
      if (info.isLaunchToken && info.knownTemplate) t.launch = describeLaunchToken(info);
    } catch {
      // Not readable as a launch token: nothing to add.
    }
  });

  const allowanceRows = [];
  for (const t of tokens) {
    for (const a of t.allowances?.allowances ?? []) {
      allowanceRows.push({ token: { address: t.address, symbol: t.symbol, decimals: t.decimals }, spender: a.spender, value: a.value, unlimited: a.value === UNLIMITED });
    }
  }
  allowanceRows.sort((x, y) => Number(y.unlimited) - Number(x.unlimited) || x.token.address.localeCompare(y.token.address) || x.spender.localeCompare(y.spender));

  // Contracts to look up: spenders first (they matter most), then contracts it used.
  const lookups = [];
  for (const a of [...allowanceRows.map((r) => r.spender), ...[...activity.called.keys()]]) {
    if (!lookups.includes(a) && a !== owner) lookups.push(a);
  }
  skipped += Math.max(0, lookups.length - max.contracts);
  onProgress({ step: 'contracts', total: Math.min(lookups.length, max.contracts) });
  const contracts = new Map();
  const found = await mapLimit(lookups.slice(0, max.contracts), max.concurrency, (a) => lookUpContract(url, a, knowledge, opts));
  for (const c of found) contracts.set(c.address, c);
  // A contract this wallet used that the node did not answer for: say so, never a silent all-clear. (A spender
  // that did not load already has its own line.)
  const spenderSet = new Set(allowanceRows.map((r) => r.spender));
  for (const c of found) if (c.error && !spenderSet.has(c.address)) failed.push({ what: `contract ${c.address}`, message: c.error, address: c.address, retry: true });

  const report = { owner, network, chainId, self, tokens, allowanceRows, contracts, activity, failed, skipped, knowledge };
  report.findings = buildFindings(report);
  report.verdict = verdict(report.findings);
  return report;
}
