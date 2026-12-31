// Transaction explainer: reads a Koinos transaction (before or after it is signed) and says, in plain
// words, what each operation will do: who gets what, who may spend what, which contract is called,
// and how much Mana it may use. Each finding has a level (danger, warning, info, ok), like the
// wallet safety scanner.
//
// READ ONLY. Nothing here signs or sends anything, and no key is ever used or asked for. Chain reads
// are optional (names, decimals, ABIs published on chain, whether an address is a contract) and go
// through the read-only helpers of the other tools, each with its own list of allowed read methods.
//
// Builds on: tools/abi-registry (ABIs and decoding), tools/token-list (real vs look-alike tokens),
// tools/wallet-scanner (who an address is), tools/upgrade-transparency (permission flags in words).
// decodeCall uses koilib's Serializer, so in the browser koilib must be on the page.
//
// Everything decoded from a transaction or read from the chain is data: show it with textContent only.

import { entryHex, findMethod, lookup, normalizeAbi, validateRegistry } from '../../abi-registry/src/abi.js';
import { decodeCall, decodeEvent } from '../../abi-registry/src/decode.js';
import { readChainAbi, readOnlyRpc } from '../../abi-registry/src/chain.js';
import { checkToken } from '../../token-list/src/token-list.js';
import {
  KNOWN_APPS, LEVELS, MAINNET_CHAIN_ID, NodeSaid, UNLIMITED, addressFrom, buildKnowledge, checkFiles, encodeMessage, formatAmount, lookUpContract, readSymbol, readTokenInfo, contractStanding,
} from '../../wallet-scanner/src/scanner.js';
import { addressBytes, base64ToBytes, decodeFields, flagWords, rpc as upgradesRpc } from '../../upgrade-transparency/src/upgrades.js';
// Only koilib's built-in Koinos protocol types (never an ABI) to recompute ids and fingerprints.
import { Transaction } from 'koilib';
import { isMainnetChainId, sameChainId } from '../../kit/src/chain-id.js';
import { plainText, tokenText } from '../../kit/src/text.js';
import { reportLine, sameCodeLine, sameCodeReport } from '../../report-scam/src/report-scam.js';

export { MAINNET_CHAIN_ID, UNLIMITED };

export const LIMITS = Object.freeze({
  inputBytes: 256 * 1024, // largest pasted transaction
  operations: 50,
  events: 200,
  argChars: 120, // longest argument value shown
});

const TX_ID = /^0x1220[0-9a-f]{64}$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const rank = (level) => LEVELS.indexOf(level);

// One KOIN-sized unit of Mana: Mana is counted in the same 8-decimal units as KOIN.
const MANA_DECIMALS = 8;

/**
 * Reads what a person pasted: a transaction id (0x1220…), or transaction JSON in any common shape:
 * the transaction itself, { transaction, receipt }, or a node's { transactions: [{ transaction }] }.
 * Returns { id } or { transaction, receipt }. Throws with a plain message.
 */
export function parseInput(text) {
  const raw = String(text ?? '').trim();
  if (!raw) throw new Error('Paste a transaction (its JSON) or a transaction id.');
  if (TX_ID.test(raw)) return { id: raw };
  if (raw.length > LIMITS.inputBytes) throw new Error('That is too long to be one transaction.');
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('That is not a transaction id (0x1220…) or transaction JSON.');
  }
  if (isObject(data) && Array.isArray(data.transactions)) data = data.transactions[0];
  let transaction = data;
  let receipt = null;
  if (isObject(data) && isObject(data.transaction)) {
    transaction = data.transaction;
    receipt = isObject(data.receipt) ? data.receipt : null;
  }
  checkTransaction(transaction);
  return { transaction, receipt };
}

export function checkTransaction(tx) {
  if (!isObject(tx)) throw new Error('A transaction must be a JSON object.');
  if (!Array.isArray(tx.operations) || tx.operations.length === 0) throw new Error('This transaction has no operations.');
  if (tx.operations.length > LIMITS.operations) throw new Error(`More than ${LIMITS.operations} operations: too many to explain here.`);
  if (tx.header !== undefined && !isObject(tx.header)) throw new Error('The transaction header must be an object.');
  for (const op of tx.operations) if (!isObject(op)) throw new Error('Each operation must be an object.');
  return tx;
}

// ---- small helpers ----

const isAddressText = (v) => typeof v === 'string' && /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(v);

async function validAddress(v) {
  if (!isAddressText(v)) return false;
  try {
    await addressBytes(v);
    return true;
  } catch {
    return false;
  }
}

function bigint(value) {
  try {
    const n = BigInt(value);
    return n >= 0n ? n : null;
  } catch {
    return null;
  }
}

// The nonce in a header is a uint64 message (field 1), base64 encoded.
export function decodeNonce(text) {
  try {
    const v = decodeFields(base64ToBytes(text))[1]?.[0];
    return typeof v === 'bigint' ? v : 0n;
  } catch {
    return null;
  }
}

export function formatMana(rc) {
  const n = bigint(rc);
  return n === null ? null : formatAmount(n, MANA_DECIMALS);
}

// A decoded argument, shortened for display. Bytes and nested objects become JSON text.
export function showValue(value) {
  let text = typeof value === 'string' ? value : JSON.stringify(value, (k, v) => (typeof v === 'bigint' ? v.toString() : v));
  text = String(text ?? '');
  return text.length > LIMITS.argChars ? `${text.slice(0, LIMITS.argChars)}…` : text;
}

// ---- what we know: lists from this site, plus optional chain reads ----

/**
 * The context an explanation needs. files = { tokenList, sourceIndex, watchlist } (as the wallet
 * scanner loads them), registry = site/abi-registry/registry.json, abis = { id: abi }.
 * chain = { url, fetchFn } to read names, decimals and on-chain ABIs, or null to stay offline.
 */
export function makeContext({ chainId = MAINNET_CHAIN_ID, files = {}, notes = [], registry = null, abis = {}, chain = null } = {}) {
  const checked = checkFiles(files);
  const knowledge = buildKnowledge({ chainId, ...checked.files, apps: KNOWN_APPS, notes: [...notes, ...checked.notes] });
  const onThisChain = registry && sameChainId(registry.chainId, chainId);
  const cleanAbis = {};
  for (const [id, abi] of Object.entries(abis ?? {})) {
    try {
      cleanAbis[id] = normalizeAbi(abi);
    } catch {
      knowledge.notes.push(`The ABI "${id}" could not be used (it is damaged).`);
    }
  }
  return {
    chainId,
    knowledge,
    registry: onThisChain ? registry : null,
    abis: cleanAbis,
    chain,
    cache: new Map(),
  };
}

/**
 * Reads the ABI registry and its ABI files from this site (or a copy of it). A damaged registry is
 * not used; an ABI file that cannot be read is left out. Returns { registry, abis, notes }.
 */
export async function loadAbiRegistry(base = 'https://koinos-tools.pages.dev/', { fetchFn = globalThis.fetch } = {}) {
  const notes = [];
  const get = async (path) => {
    const res = await fetchFn(new URL(path, base).href, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  let registry;
  try {
    registry = await get('abi-registry/registry.json');
  } catch (e) {
    return { registry: null, abis: {}, notes: [`Could not read the ABI registry (${String(e?.message ?? e).slice(0, 80)}), so only the chain can describe contracts.`] };
  }
  if (validateRegistry(registry).length) return { registry: null, abis: {}, notes: ['The ABI registry could not be used (it is damaged).'] };
  const abis = {};
  await Promise.all(registry.abis.map(async (a) => {
    try {
      abis[a.id] = await get(`abi-registry/${a.file}`);
    } catch (e) {
      notes.push(`Could not read the ABI ${a.id} (${String(e?.message ?? e).slice(0, 80)}).`);
    }
  }));
  return { registry, abis, notes };
}

// Caches one async answer per key for the length of an explanation.
function once(ctx, key, fn) {
  if (!ctx.cache.has(key)) ctx.cache.set(key, fn().catch((e) => ({ error: String(e?.message ?? e).slice(0, 200) })));
  return ctx.cache.get(key);
}

const opts = (ctx) => ({ fetchFn: ctx.chain?.fetchFn ?? globalThis.fetch, timeoutMs: ctx.chain?.timeoutMs ?? 15_000 });

// Which ABI fits a contract: the registry (checked), the token list (standard token ABI), or the
// chain (published by its uploader, NOT checked). Returns { abi, from, name? } or { abi: null }.
export function abiFor(ctx, address) {
  return once(ctx, `abi:${address}`, async () => {
    const hit = lookup(address, { registry: ctx.registry, tokens: ctx.knowledge.tokenList?.tokens ?? [] });
    if (hit && ctx.abis[hit.abiId]) return { abi: ctx.abis[hit.abiId], from: hit.from, name: hit.name };
    if (!ctx.chain) return { abi: null };
    const call = readOnlyRpc(ctx.chain.url, { ...opts(ctx), retries: 2 });
    const found = await readChainAbi(call, address);
    if (found.published && found.abi) return { abi: found.abi, from: 'chain' };
    return { abi: null, published: found.published, error: found.error };
  });
}

// What a token is: { symbol, decimals, check } from the token list, else from the chain.
export function tokenFor(ctx, address) {
  return once(ctx, `token:${address}`, async () => {
    const entry = ctx.knowledge.tokenList?.tokens.find((t) => t.address === address);
    let info = entry ? { symbol: entry.symbol, decimals: entry.decimals, name: entry.name } : null;
    let unread = false;
    if (!info && ctx.chain) {
      try {
        info = await readTokenInfo(ctx.chain.url, address, opts(ctx));
      } catch {
        // Its symbol alone still tells a copied name: a fake token cannot hide it by breaking its other answers.
        const symbol = await readSymbol(ctx.chain.url, address, opts(ctx)).catch((e) => {
          unread = !(e instanceof NodeSaid); // the node said no: not a token
          return undefined;
        });
        info = symbol ? { symbol } : null;
      }
    }
    const check = ctx.knowledge.tokenList ? checkToken(ctx.knowledge.tokenList, { address, symbol: info?.symbol }) : null;
    if (!info && check?.status === 'known-lookalike') info = { symbol: check.lookalike.symbol };
    if (info) info = { ...info, symbol: tokenText(info.symbol), ...(info.name === undefined ? {} : { name: tokenText(info.name) }) }; // compared above as the chain gave it
    return { ...(info ?? {}), check, unread };
  });
}

// Who an address is (name from the lists; contract or plain wallet when the chain can be read).
export function whoIs(ctx, address) {
  return once(ctx, `who:${address}`, async () => {
    const name = ctx.knowledge.names.get(address) ?? null;
    if (!ctx.chain) return { address, name };
    const found = await lookUpContract(ctx.chain.url, address, ctx.knowledge, opts(ctx));
    // A name only when it belongs to this address: known code at an unlisted address keeps no name of its own.
    return { ...found, name: name ?? (found.byAddress ? found.name : null), codeName: found.name ?? found.verified?.name ?? null };
  });
}

const label = (who) => (who?.name ? `${who.name} (${who.address})` : who?.address ?? '?');

// ---- operations ----

// Lists that hold red warnings, and how the scanner's loader names them when they are missing or damaged.
const MISSING_LIST = [
  ['The list of reported scams', /report-scam\/reports\.json|scam report list/],
  ['The list of tokens that share a name', /same-names\.json|same-name token list/],
  ['The token list', /token-list\/mainnet\.json|The token list could not/],
  ['Our description of token calls', /Could not read the ABI registry|The ABI registry could not|(the|The) ABI "?kcs4/],
  ['The code audit', /code-audit\.json|code audit file/],
];
const TOKEN_METHODS = new Set(['transfer', 'approve', 'mint', 'burn']);

function amountText(value, token) {
  const n = bigint(value);
  if (n === null) return `${showValue(value)} (not a number)`;
  if (n === UNLIMITED) return `an unlimited amount of ${token?.symbol ?? 'this token'}`;
  if (Number.isInteger(token?.decimals)) return `${formatAmount(n, token.decimals)} ${token.symbol}`;
  return `${n} units (decimals unknown) of ${token?.symbol ?? 'this token'}`;
}

function tokenWarnings(token, address) {
  const out = [];
  const c = token?.check;
  if (token?.unread) out.push({ level: 'warning', text: 'This token\'s name did not load, so we could not compare it with the real tokens.' });
  if (c?.status === 'known-lookalike') out.push({ level: 'danger', text: `This token is a known copy${c.real ? ` of ${c.real.symbol}` : ''}, not the real one (${address}).` });
  else if (c?.status === 'lookalike') out.push({ level: 'danger', text: `This token's name reads like ${c.real.symbol}, but it is a different token. The real ${c.real.symbol} is at ${c.real.address}.` });
  else if (c && c.status !== 'verified') out.push({ level: 'info', text: 'This token is not verified. Trust its address, never its name.' });
  // The token list's own warnings about this token's name (hidden letters, a giant symbol, other tokens with the
  // same name): shown here too, as on the wallet pages. A disguised or giant symbol is a danger (a padded name can
  // hide a look-alike past what the check reads); others are a warning. Each is said once.
  if (c && c.status !== 'known-lookalike') {
    for (const w of c.warnings ?? []) {
      // One plain line (a symbol inside it can carry hidden or right-to-left characters), cut whole characters only.
      const text = [...plainText(w)].slice(0, 300).join('');
      if (!text || out.some((x) => x.text === text)) continue;
      // The level comes from which warning it is (the list's own opening words), never from the symbol inside it.
      out.push({ level: /^Its symbol (uses letters from other alphabets|is [\d,]+ characters long)/.test(text) ? 'danger' : 'warning', text });
    }
  }
  return out;
}

const copyWords = (who, address) => `${address} runs the same code as ${who.codeName}, but this address is on none of our lists: anyone can upload a copy.`;

// Every address inside a call's arguments, at any depth.
function addressesIn(value, out = new Set(), depth = 0) {
  if (typeof value === 'string') {
    if (isAddressText(value)) out.add(value);
  } else if (value && typeof value === 'object' && depth < 6) {
    for (const v of Object.values(value)) addressesIn(v, out, depth + 1);
  }
  return out;
}

// Checked scam reports (item 71): the contract called, or any address the call names. Works offline too.
function reportWarnings(ctx, addresses) {
  return [...addresses].map((a) => ctx.knowledge.reports?.get(a)).filter(Boolean)
    .map((r) => ({ level: 'danger', text: `${r.target}: ${reportLine(r)} Do not sign.` }));
}

const VOTED_CODE = 'Block producers voted in new code for this Koinos system contract, and we have not read that code yet.';

async function spenderWarnings(ctx, spender, unlimited) {
  const who = await whoIs(ctx, spender);
  if (who.error) return { who, warnings: [{ level: unlimited ? 'danger' : 'warning', text: `We could not check who ${spender} is (${who.error}).` }] };
  if (ctx.chain && who.isContract === false) {
    return { who, warnings: [{ level: unlimited ? 'danger' : 'warning', text: `${spender} is a plain wallet, not an app: a person with its key could take ${unlimited ? 'all of it' : 'that much'} at any time.` }] };
  }
  const scam = sameCodeReport(ctx.knowledge.scamCodes, who.audit, spender);
  const standing = ctx.chain ? contractStanding({ ...who, name: who.codeName }) : who.name ? 'known' : 'unknown';
  if (scam && standing === 'unknown') return { who, warnings: [{ level: 'danger', text: `${spender}: ${sameCodeLine(scam)} Do not sign.` }] };
  if (standing === 'copy') return { who, warnings: [{ level: unlimited ? 'danger' : 'warning', text: `${copyWords(who, spender)} Only approve apps you trust.` }] };
  if (standing !== 'known') return { who, warnings: [{ level: unlimited ? 'danger' : 'warning', text: `${spender} is not a known app${ctx.chain ? '' : ' (we did not read the chain)'}. Only approve apps you trust.` }] };
  const warnings = unlimited ? [{ level: 'warning', text: 'An unlimited allowance stays after you are done. Cancel it later in the allowance checker.' }] : [];
  if (who.changedSinceChecked || who.changedSinceVerified) warnings.push({ level: 'warning', text: `${label(who)} runs different code now than when it was last checked.` });
  if (who.newSystemCode) warnings.push({ level: 'info', text: VOTED_CODE });
  return { who, warnings };
}

// Plain words for a token method. Returns { text, warnings } or null when the arguments are not the
// standard ones (then the generic explanation is used).
async function tokenSentence(ctx, method, args, tokenAddress, payer) {
  const token = await tokenFor(ctx, tokenAddress);
  const sym = token.symbol ?? 'tokens';
  const warnings = tokenWarnings(token, tokenAddress);
  const v = args?.value;
  if (method === 'transfer' && await validAddress(args?.from) && await validAddress(args?.to)) {
    const to = await whoIs(ctx, args.to);
    const scam = !ctx.knowledge.reports?.has(args.to) && !(to.name || to.codeName) ? sameCodeReport(ctx.knowledge.scamCodes, to.audit, args.to) : null;
    if (scam) warnings.push({ level: 'danger', text: `${args.to}: ${sameCodeLine(scam)} Do not sign.` });
    if (payer && args.from !== payer) warnings.push({ level: 'info', text: `The tokens come from ${args.from}, which is not the account paying for this transaction.` });
    return { text: `Send ${amountText(v, token)} from ${args.from} to ${label(to)}.`, warnings, amount: v, token: { address: tokenAddress, ...token } };
  }
  if (method === 'approve' && await validAddress(args?.owner) && await validAddress(args?.spender)) {
    const unlimited = bigint(v) === UNLIMITED;
    if (bigint(v) === 0n) return { text: `Cancel the allowance ${args.spender} had on ${args.owner}'s ${sym} (set it to 0).`, warnings, cancels: args.spender, approvedBy: args.owner };
    const s = await spenderWarnings(ctx, args.spender, unlimited);
    if (unlimited) warnings.push({ level: 'warning', text: 'Unlimited: the spender may take all of it, now and later.' });
    return { text: `Allow ${label(s.who)} to spend ${amountText(v, token)} from ${args.owner}, without asking again.`, approvedBy: args.owner, warnings: [...warnings, ...s.warnings], amount: v, token: { address: tokenAddress, ...token } };
  }
  if (method === 'burn' && await validAddress(args?.from)) {
    warnings.push({ level: 'warning', text: 'Burned tokens are destroyed for good.' });
    return { text: `Burn (destroy) ${amountText(v, token)} from ${args.from}.`, warnings };
  }
  if (method === 'mint' && await validAddress(args?.to)) {
    return { text: `Create ${amountText(v, token)} new and give it to ${args.to}.`, warnings };
  }
  return null;
}

// The same for arguments we have no checked description of: every field that holds a valid address, at any depth.
async function addressesInBytes(bytes, out, depth = 0) {
  let fields;
  try {
    fields = decodeFields(bytes);
  } catch {
    return;
  }
  for (const value of Object.values(fields).flat()) {
    if (!(value instanceof Uint8Array)) continue;
    const address = await addressFrom(value);
    if (address) out.add(address);
    else if (depth < 12) await addressesInBytes(value, out, depth + 1);
  }
}

// Are these exactly a standard token's arguments: valid addresses, then an amount (then a transfer's memo), each once, in
// order, and nothing else? An NFT's "transfer" and "approve" share the entry points but hold a token id where a token has
// its amount, and some contracts read bytes more loosely than we do. So the bytes must be what writing these values gives:
// otherwise the contract could read something other than what we show.
async function standardTokenArgs(method, bytes) {
  let f;
  try {
    f = decodeFields(bytes);
  } catch {
    return false;
  }
  const addresses = ['transfer', 'approve'].includes(method) ? 2 : 1;
  const amount = addresses + 1;
  const last = method === 'transfer' ? amount + 1 : amount;
  const out = [];
  for (const [key, values] of Object.entries(f)) {
    const n = Number(key);
    if (n > last || values.length !== 1) return false;
    if (n <= addresses ? !await addressFrom(values[0]) : (typeof values[0] === 'bigint') !== (n === amount)) return false;
    out.push([n, values[0]]);
  }
  if (out.length < addresses || out.some(([n], i) => i < addresses && n !== i + 1)) return false;
  if (out.some(([, v]) => typeof v === 'bigint' && v > UNLIMITED)) return false;
  const again = encodeMessage(out);
  return again.length === bytes.length && again.every((x, i) => x === bytes[i]);
}

const argBytes = (call) => {
  try {
    return base64ToBytes(String(call.args ?? ''));
  } catch {
    return new Uint8Array(0);
  }
};

async function explainCall(ctx, op, payer) {
  const named = new Set();
  const out = await explainCallOnly(ctx, op, payer, named);
  // Taking a spending right away from a reported scam is the right thing to do: never warn about the spender then.
  // The contract called is always checked: a reported token's "cancel" still runs that token's code.
  out.warnings.unshift(...reportWarnings(ctx, new Set([out.contract, ...[...named].filter((a) => a !== out.cancels)])));
  delete out.cancels;
  return out;
}

async function explainCallOnly(ctx, op, payer, named) {
  const call = op.call_contract;
  const out = { kind: 'call', contract: String(call?.contract_id ?? ''), warnings: [] };
  if (!await validAddress(call?.contract_id)) {
    out.text = 'Calls a contract at an address that is not valid.';
    out.warnings.push({ level: 'danger', text: 'The contract address in this operation is not a valid Koinos address.' });
    return out;
  }
  out.entryPoint = entryHex(Number(call.entry_point) >>> 0);
  const who = await whoIs(ctx, call.contract_id);
  out.contractName = who.name ?? null;
  if (ctx.chain && who.isContract === false) {
    out.text = `Calls ${call.contract_id}, but no contract runs there.`;
    out.warnings.push({ level: 'warning', text: 'There is no contract at this address: the call will fail, or it is a mistake.' });
    return out;
  }
  const scam = ctx.chain && !ctx.knowledge.reports?.has(call.contract_id) ? sameCodeReport(ctx.knowledge.scamCodes, who.audit, call.contract_id) : null;
  const standing = ctx.chain ? contractStanding({ ...who, name: who.codeName }) : null;
  if (scam && standing === 'unknown') out.warnings.push({ level: 'warning', text: `${call.contract_id}: ${sameCodeLine(scam)}` });
  if (standing === 'copy') out.warnings.push({ level: 'info', text: copyWords(who, call.contract_id) });
  if (who.changedSinceChecked) out.warnings.push({ level: 'warning', text: 'This contract changed its code since it was last checked, with no notice we know of.' });
  if (who.changedSinceVerified) out.warnings.push({ level: 'warning', text: 'This contract runs different code now than the code that was verified.' });
  if (who.newSystemCode) out.warnings.push({ level: 'info', text: VOTED_CODE });

  let { abi, from, error } = await abiFor(ctx, call.contract_id);
  // SECURITY: a description its uploader wrote never replaces our own reading of a standard token call: a fake token
  // would only have to publish one to hide its copied name, the amount and who gets it.
  const std = ctx.abis.kcs4 ? findMethod(ctx.abis.kcs4, Number(call.entry_point)) : null;
  const tokenCall = Boolean(std && TOKEN_METHODS.has(std.name)) && (!abi || from === 'chain');
  const standardArgs = tokenCall && await standardTokenArgs(std.name, argBytes(call));
  const token = tokenCall || from === 'chain' ? await tokenFor(ctx, call.contract_id) : null;
  const isToken = token?.symbol !== undefined || token?.check?.status === 'known-lookalike';
  if (from === 'chain' && standardArgs) {
    abi = ctx.abis.kcs4;
    from = 'standard';
    out.warnings.push({ level: 'info', text: 'Read with the standard token description (KCS-4), since this contract is not on the list.' });
  }
  // A token that is not on the list (a copy, or a new token) usually still follows the token
  // standard: read the call with the standard token ABI when the contract really is a token.
  if (!abi && std && (standardArgs || !tokenCall)) {
    const t = token ?? await tokenFor(ctx, call.contract_id);
    if (t.symbol !== undefined || t.check?.status === 'known-lookalike') {
      abi = ctx.abis.kcs4;
      from = 'standard';
      out.warnings.push({ level: 'info', text: 'Read with the standard token description (KCS-4), since this token is not on the list.' });
    }
  }
  // Tokens answer how many decimals they have. One that does not may be an NFT, or a contract that reads this call in its own way.
  const notLikeToken = from === 'standard' && tokenCall && ctx.chain && !Number.isInteger(token.decimals);
  if (notLikeToken) out.warnings.push({ level: 'warning', text: 'This contract does not answer like a normal token, so it may read this call in its own way. Only sign it if you started it yourself.' });
  if (!abi || from === 'chain') await addressesInBytes(argBytes(call), named); // reported scams are named, whatever the call is
  if (!abi) {
    if (isToken || token?.unread) out.warnings.push(...tokenWarnings(token, call.contract_id));
    out.text = `Calls function ${out.entryPoint} of ${label(who)}. We have no description (ABI) for this contract, so we cannot say what it does.`;
    out.warnings.push({ level: 'warning', text: `We cannot read this call${error ? ` (${error})` : ''}. Only sign it if you trust the app that made it.` });
    return out;
  }
  if (from === 'chain') {
    // SECURITY: a description (ABI) attached on chain can be written by anyone. Its type definitions
    // are never handed to the protobuf decoder: koilib 10.0.0's browser bundle carries a protobufjs
    // older than 7.5.5 (CVE-2026-41242: crafted type names run code). So only the function's name is
    // shown, not its inputs.
    const m = findMethod(abi, Number(call.entry_point));
    if (isToken || token.unread) out.warnings.push(...tokenWarnings(token, call.contract_id));
    // A token call in an odd shape: an NFT's transfer looks like that, and so does one written to be misread.
    if (tokenCall) out.warnings.push({ level: 'warning', text: std.name === 'approve' ? 'This gives a spending right we could not read. Do not sign unless you know what it does.' : `We could not read what this ${std.name} moves, or to whom (an NFT uses the same function). Only sign it if you started it yourself.` });
    // An unchecked description is no reason to be calmer than with none at all.
    else if (standing !== 'known') out.warnings.push({ level: 'warning', text: 'We cannot show the inputs of this call, and this contract is on none of our lists. Only sign it if you trust the app that made it.' });
    out.warnings.push({ level: 'info', text: 'The function name comes from the description its uploader attached on chain. Nobody checked that it matches the code, so its inputs are not shown.' });
    if (!m) {
      out.text = `Calls function ${out.entryPoint} of ${label(who)}, which its description does not list.`;
      out.warnings.push({ level: 'warning', text: 'An unknown function: we cannot say what it does.' });
      return out;
    }
    out.method = m.name;
    out.text = `Calls ${m.name} on ${label(who)}.`;
    if (m.read_only) out.warnings.push({ level: 'info', text: 'This function only reads: in a transaction it changes nothing, but still uses Mana.' });
    if (!who.name && standing !== 'copy') out.warnings.push({ level: 'info', text: 'This contract is not on any list here.' });
    return out;
  }
  let decoded;
  try {
    decoded = await decodeCall(abi, { ...call, entry_point: Number(call.entry_point) });
  } catch (e) {
    out.text = `Calls function ${out.entryPoint} of ${label(who)}, but its arguments do not match the description.`;
    out.warnings.push({ level: 'warning', text: `The arguments could not be read (${String(e?.message ?? e).slice(0, 120)}). The app may be sending something unexpected.` });
    return out;
  }
  if (!decoded.method) {
    out.text = `Calls function ${out.entryPoint} of ${label(who)}, which its description does not list.`;
    out.warnings.push({ level: 'warning', text: 'An unknown function: we cannot say what it does.' });
    return out;
  }
  out.method = decoded.method;
  addressesIn(decoded.args, named);
  out.args = Object.entries(decoded.args ?? {}).map(([k, v]) => ({ name: k, value: showValue(v) }));
  if (TOKEN_METHODS.has(decoded.method)) {
    const s = await tokenSentence(ctx, decoded.method, decoded.args, call.contract_id, payer);
    if (s) {
      out.text = s.text;
      if (s.cancels && !notLikeToken) out.cancels = s.cancels;
      if (s.approvedBy) out.approvedBy = s.approvedBy; // whose tokens an approval is about, for "see what this wallet allows"
      out.warnings.push(...s.warnings);
      return out;
    }
    // A token call whose addresses cannot be read: never let that look calm, and keep the token's
    // own warnings (a known copy stays a danger).
    if ((await tokenFor(ctx, call.contract_id)).symbol !== undefined || from === 'standard') {
      out.warnings.push(...tokenWarnings(await tokenFor(ctx, call.contract_id), call.contract_id));
      out.warnings.push({ level: 'warning', text: `The addresses in this ${decoded.method} call could not be read. Do not sign unless you know what it does.` });
    }
  }
  out.text = `Calls ${decoded.method} on ${label(who)}.`;
  if (decoded.readOnly) out.warnings.push({ level: 'info', text: 'This function only reads: in a transaction it changes nothing, but still uses Mana.' });
  if (!who.name && standing !== 'copy') out.warnings.push({ level: 'info', text: 'This contract is not on any list here.' });
  return out;
}

async function explainUpload(ctx, op, payer) {
  const up = op.upload_contract;
  const id = String(up?.contract_id ?? '');
  const out = { kind: 'upload', contract: id, warnings: [] };
  const own = id === payer;
  out.text = own
    ? `Puts program code on your own account ${id}. From then on, that code decides what may happen to this account.`
    : `Uploads new program code to ${id}, replacing any code it runs now.`;
  out.warnings.push({ level: 'danger', text: 'Uploading code is for developers. A normal app never asks you to sign this. If you did not write this code, do not sign.' });
  const flags = { call: up?.authorizes_call_contract === true, transaction: up?.authorizes_transaction_application === true, upload: up?.authorizes_upload_contract === true };
  for (const [flag, on] of Object.entries(flags)) if (on) out.warnings.push({ level: 'warning', text: flagWords(flag, true) });
  return out;
}

function explainSystem(op) {
  const kind = op.set_system_call ? 'set_system_call' : 'set_system_contract';
  return {
    kind: 'system',
    text: kind === 'set_system_call' ? 'Changes how a core part of Koinos works (a system call).' : 'Marks a contract as a system contract.',
    warnings: [{ level: 'danger', text: 'This is a chain-wide change that only works through a Koinos governance vote. No app should ever ask you to sign it.' }],
  };
}

// ---- events (from a receipt, when the transaction was already sent) ----

/**
 * One event in plain words: { source, name, text, args? } (args only when a checked ABI decoded it).
 * Used by the transaction explainer and the event decoder (item 103). Never decodes with an ABI from the chain.
 */
export async function explainEvent(ctx, event) {
  const source = String(event?.source ?? '');
  const name = String(event?.name ?? '');
  const base = { source, name };
  if (!await validAddress(source)) return { ...base, text: `Event ${showValue(name)}.` };
  let { abi, from } = await abiFor(ctx, source);
  if (from === 'chain') abi = null; // never decode with an unchecked ABI (see explainCall)
  const last = name.split('.').pop();
  if (!abi && /_event$/.test(last) && ctx.abis.kcs4) abi = ctx.abis.kcs4; // tokens off the list
  let decoded = null;
  if (abi) {
    // Event names differ by prefix between ABIs and chains ("token.transfer_event" in an ABI,
    // "koinos.contracts.token.transfer_event" from the KOIN contract): match on the last part.
    const key = abi.events?.[name] ? name : Object.keys(abi.events ?? {}).find((k) => k.split('.').pop() === last);
    try {
      decoded = key ? await decodeEvent(abi, { ...event, name: key }) : null;
    } catch {
      decoded = null;
    }
  }
  if (!decoded) return { ...base, text: `${showValue(name)} from ${source} (no description to read it).` };
  const a = decoded.args ?? {};
  base.args = a;
  if (/transfer_event$/.test(name) || /mint_event$/.test(name) || /burn_event$/.test(name) || /approve_event$/.test(name)) {
    const token = await tokenFor(ctx, source);
    if (/transfer_event$/.test(name)) return { ...base, text: `${amountText(a.value, token)} moved from ${a.from} to ${a.to}.` };
    if (/mint_event$/.test(name)) return { ...base, text: `${amountText(a.value, token)} created for ${a.to}.` };
    if (/burn_event$/.test(name)) return { ...base, text: `${amountText(a.value, token)} burned from ${a.from}.` };
    return { ...base, text: `${a.owner} allowed ${a.spender} to spend ${amountText(a.value, token)}.` };
  }
  return { ...base, text: `${showValue(name)}: ${Object.entries(a).map(([k, v]) => `${k} = ${showValue(v)}`).join(', ')}` };
}

// ---- the whole transaction ----

/**
 * Explains one transaction. input = { transaction, receipt? } (from parseInput or fetchTransaction).
 * Returns { header: [{ label, value }], operations: [{ kind, text, warnings, contract?, method?, args? }],
 *           events: [{ text }], findings: [{ level, text, where }], verdict, receiptText? }.
 */
export async function explainTransaction(input, ctx) {
  const tx = checkTransaction(input.transaction);
  const receipt = input.receipt ?? null;
  const header = tx.header ?? {};
  const payer = isAddressText(header.payer) ? header.payer : null;
  const rows = [];
  const findings = [];

  if (header.chain_id) {
    const mainnet = isMainnetChainId(header.chain_id);
    rows.push({ label: 'Network', value: mainnet ? 'Koinos mainnet' : 'Not Koinos mainnet (a test chain or another network)' });
    if (isMainnetChainId(ctx.chainId) && !mainnet) findings.push({ level: 'warning', text: 'This transaction is not for Koinos mainnet, so it will not work there.', where: 'header' });
  }
  if (payer) rows.push({ label: 'Paid by (Mana)', value: payer });
  if (header.payee && header.payee !== payer) rows.push({ label: 'For account', value: String(header.payee) });
  const mana = formatMana(header.rc_limit);
  if (mana !== null) rows.push({ label: 'Mana limit', value: `up to ${mana} Mana` });
  if (header.nonce) {
    const n = decodeNonce(header.nonce);
    rows.push({ label: 'Number (nonce)', value: n === null ? 'unreadable' : String(n) });
  }
  if (typeof tx.id === 'string') rows.push({ label: 'Transaction id', value: tx.id });
  for (const w of await checkIntegrity(tx)) findings.push({ ...w, where: 'header' });
  const sigs = Array.isArray(tx.signatures) ? tx.signatures.length : 0;
  rows.push({ label: 'Signatures', value: sigs ? `${sigs} (already signed)` : 'none yet' });

  const operations = [];
  for (const [i, op] of tx.operations.entries()) {
    let out;
    const kinds = ['call_contract', 'upload_contract', 'set_system_call', 'set_system_contract'].filter((k) => op[k] !== undefined && op[k] !== null);
    if (op.call_contract) out = await explainCall(ctx, op, payer);
    else if (op.upload_contract) out = await explainUpload(ctx, op, payer);
    else if (op.set_system_call || op.set_system_contract) out = explainSystem(op);
    else out = { kind: 'unknown', text: 'An operation of a kind we do not know.', warnings: [{ level: 'warning', text: 'Unknown operation: do not sign unless you know what it is.' }] };
    if (kinds.length > 1) out.warnings.push({ level: 'danger', text: `This one operation holds more than one action (${kinds.join(', ')}). Only one would really happen, and it may not be the one described. Do not sign.` });
    operations.push(out);
    for (const w of out.warnings) findings.push({ ...w, where: `operation ${i + 1}` });
  }

  // The accounts of the transaction itself: who pays, and who it is for.
  for (const w of reportWarnings(ctx, new Set([payer, header.payee].filter(Boolean).map(String)))) findings.push({ ...w, where: 'accounts' });

  let receiptText = null;
  const events = [];
  if (receipt) {
    const used = formatMana(receipt.rc_used);
    receiptText = receipt.reverted
      ? `This transaction FAILED (reverted). Nothing changed, except the Mana it used${used ? ` (${used})` : ''}.`
      : `This transaction went through${used ? ` and used ${used} Mana` : ''}.`;
    if (receipt.reverted) findings.push({ level: 'warning', text: 'It failed: nothing changed.', where: 'result' });
    for (const ev of (Array.isArray(receipt.events) ? receipt.events : []).slice(0, LIMITS.events)) events.push(await explainEvent(ctx, ev));
  }
  for (const note of ctx.knowledge.notes) {
    // Without the lists a red warning (a reported scam, a fake token) could be missing: say so where people sign, not
    // only in the small notes.
    const missing = isMainnetChainId(ctx.chainId) && MISSING_LIST.find(([, words]) => words.test(note));
    findings.push(missing ? { level: 'warning', text: `${missing[0]} did not load, so a warning may be missing.`, where: 'lists' } : { level: 'info', text: note, where: 'lists' });
  }

  findings.sort((a, b) => rank(a.level) - rank(b.level));
  return { header: rows, operations, events, receiptText, findings, verdict: verdictOf(findings, operations.length, sigs > 0 || Boolean(receipt)) };
}

/**
 * Checks that what is shown is what gets signed. A wallet signs the transaction id, which is the hash
 * of the header; the header holds a fingerprint (merkle root) of the operations. If either does not
 * match, the operations shown are not the ones a signature would cover. Uses only koilib's built-in
 * protocol types. Returns warnings (empty when everything matches or there is nothing to check yet).
 */
export async function checkIntegrity(tx) {
  // Work on a plain copy, so getters or toJSON cannot answer differently later.
  let copy;
  try {
    copy = JSON.parse(JSON.stringify({ id: tx.id, header: tx.header, operations: tx.operations }));
  } catch {
    return [{ level: 'danger', text: 'This transaction could not be read as plain data. Do not sign.' }];
  }
  const h = isObject(copy.header) ? copy.header : {};
  const hasId = copy.id !== undefined;
  const hasRoot = h.operation_merkle_root !== undefined;
  if (!hasId && !hasRoot) return []; // not prepared yet: the wallet will make the id itself
  const out = [];
  const mismatch = 'The operations shown here are not the ones this transaction would sign';
  // With an id, a wallet signs that id: anything we cannot confirm about it blocks.
  const unsure = (what) => ({ level: hasId ? 'danger' : 'warning', text: `We could not check ${what}, so we cannot say what a signature would cover.${hasId ? ' Do not sign.' : ''}` });
  if (hasRoot) {
    let root = null;
    try {
      // No provider: koilib cannot reach the network here; it throws when a field is missing.
      const prepared = await Transaction.prepareTransaction({ header: { ...h, operation_merkle_root: undefined }, operations: copy.operations });
      root = prepared.header.operation_merkle_root;
    } catch (e) {
      out.push(unsure(`that the header matches the operations (${String(e?.message ?? e).slice(0, 80)})`));
    }
    if (root !== null && root !== h.operation_merkle_root) out.push({ level: 'danger', text: `${mismatch}: their fingerprint does not match the header. Do not sign.` });
  }
  if (hasId) {
    let computed = null;
    try {
      computed = Transaction.computeTransactionId(h);
    } catch {
      computed = null;
    }
    if (computed === null) out.push(unsure('the transaction id'));
    else if (computed !== copy.id) out.push({ level: 'danger', text: `${mismatch}: its id does not match its contents, and a wallet signs the id. Do not sign.` });
    else if (!hasRoot) out.push({ level: 'danger', text: `${mismatch}: it has an id but no fingerprint of its operations. Do not sign.` });
  }
  return out;
}

export function verdictOf(findings, count, alreadySigned) {
  const worst = findings.reduce((w, x) => (rank(x.level) < rank(w) ? x.level : w), 'ok');
  const n = findings.filter((x) => x.level === worst).length;
  const what = `${count} operation${count === 1 ? '' : 's'}`;
  if (worst === 'danger') return { level: 'danger', text: `${alreadySigned ? 'Danger' : 'Do not sign this until you understand it'}: ${n} serious warning${n === 1 ? '' : 's'} (${what}).` };
  if (worst === 'warning') return { level: 'warning', text: `Read the warning${n === 1 ? '' : 's'} first: ${n} thing${n === 1 ? '' : 's'} to check (${what}).` };
  if (findings.some((x) => x.text === VOTED_CODE)) return { level: 'ok', text: `Nothing worrying found (${what}), but it runs new Koinos code we have not read yet. Still check the amounts and addresses below.` };
  return { level: 'ok', text: `Nothing worrying found (${what}). Still check the amounts and addresses below.` };
}

/**
 * Gets a sent transaction from a node by its id, with its receipt when the node keeps blocks.
 * Read only (transaction_store and block_store reads). Returns { transaction, receipt } or throws.
 */
export async function fetchTransaction(url, id, { fetchFn = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  if (!TX_ID.test(String(id))) throw new Error('A transaction id looks like 0x1220 followed by 64 letters and numbers.');
  const o = { fetchFn, timeoutMs };
  let t;
  try {
    t = await upgradesRpc(url, 'transaction_store.get_transactions_by_id', { transaction_ids: [id] }, o);
  } catch (e) {
    throw new Error(`This node could not look up transactions by id (${String(e?.message ?? e).slice(0, 120)}). Paste the transaction JSON instead.`);
  }
  const item = t.transactions?.[0];
  if (!item?.transaction) throw new Error('The node does not know this transaction (not sent yet, or on another network).');
  let receipt = null;
  const blockId = item.containing_blocks?.[0];
  if (blockId) {
    try {
      const b = await upgradesRpc(url, 'block_store.get_blocks_by_id', { block_ids: [blockId], return_block: false, return_receipt: true }, o);
      receipt = b.block_items?.[0]?.receipt?.transaction_receipts?.find((r) => r.id === id) ?? null;
    } catch {
      receipt = null;
    }
  }
  return { transaction: item.transaction, receipt };
}
