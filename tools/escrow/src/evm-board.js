// A Few Pools' offer board on EVM chains (Base, Ethereum, ...): contract evm/OfferBoard.sol, template afp-board/1.
// Reads (plain JSON-RPC, read methods only) and the transactions the person's own wallet signs. This file never sees a
// private key. No dependencies: Node 22+ and the browser.
//
// What a page must do:
//  - checkEvmBoard first: the runtime code must be exactly the published build AND feeTo, feeToken and minFee must be
//    the values the site expects (they are set at deploy, so they are checked apart from the code).
//  - approve the board for exactly the fee the post will take (boardFeeToPay), never unlimited.
//  - show the board with rankBoard (highest paid first, equal ones oldest first) and treat every note as text.
//  - show an escrow-deal listing (kind 1) only after checkEvmListing: the escrow is the checked one and the lister is
//    the deal's maker (anyone can list any deal number).
import { NATIVE, checkEvmAddress, hexToBytes, rpc, sameAddress, selector, sha256Hex, toChecksum, strictUint } from '../../cross-chain-swap/src/evm.js';
import { checkEvmEscrow, readEvmDeal, validChainId } from './evm-escrow.js';
import { isEvmTestChainId } from '../../cross-chain-swap/src/chains.js';

// SHA-256 of the runtime code the pages accept -> template. Equals evm/runtime-board.sha256 (a test checks it).
export const BOARD_RUNTIME = Object.freeze({
  // audit 2026-12-08 (AB-103, AB-104): the lists pages read hold only open entries; at most 3 messages per wallet on
  // one listing. Never deployed before this build.
  'ffe1702630c9f4a6a4e26682b73ee4735539c938495447fadf12977645f05751': 'afp-board/1',
});
export const BOARD_KIND = Object.freeze({ escrow: 1, crossChain: 2, message: 3 });
export const BOARD_MAX_DAYS = 30;
export const BOARD_MAX_OPEN = 10;
export const BOARD_MAX_NOTE_BYTES = 1000;
export const BOARD_MAX_FEE_TIMES = 1000n;
export const BOARD_MAX_READ = 50;
export const BOARD_MAX_MESSAGES_PER_LISTING = 3;

export const BOARD_SEL = Object.freeze({
  post: selector('post(uint8,address,uint256,string,uint256,uint256)'),
  cancel: selector('cancel(uint256)'),
  getListing: selector('getListing(uint256)'),
  getOpenListings: selector('getOpenListings(uint256,uint256)'),
  openCount: selector('openCount()'),
  getOpenReplies: selector('getOpenReplies(uint256,uint256,uint256)'),
  openReplyCount: selector('openReplyCount(uint256)'),
  prune: selector('prune(uint256[])'),
  getOpenByLister: selector('getOpenByLister(address)'),
  listingCount: selector('listingCount()'),
  feeTo: selector('feeTo()'),
  feeToken: selector('feeToken()'),
  minFee: selector('minFee()'),
});
// post: a note up to 1000 bytes in storage, the clean-up of up to 10 old entries, a sweep of 3 and a USDC transferFrom;
// cancel: the entry plus up to 9 old ones; prune: up to 50 closed ids. The e2e builds each worst case and checks it
// still goes through when sent with only 70% of these (room for a token proxy like USDC). A 1000-byte note alone is
// ~32 storage slots.
export const BOARD_GAS = Object.freeze({ post: '0x2625a0', cancel: '0xc3500', prune: '0x2625a0' }); // 2.5M, 800k, 2.5M

// strict: a BigInt, safe whole Number or decimal digits only (AB-110)
const word = (n) => strictUint(n).toString(16).padStart(64, '0');
const addrWord = (a) => {
  const h = String(a).toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{40}$/.test(h)) throw new Error('An address must be 0x followed by 40 characters 0-9 and a-f. Nothing was sent.');
  return h.padStart(64, '0');
};
const call = (url, to, data, opts, block = 'latest') => rpc(url, 'eth_call', [{ to, data }, block], opts);
// the newest block's number, so a paged read sees one state of the board (no entry moved between pages)
async function latestBlock(url, opts) {
  const b = await rpc(url, 'eth_getBlockByNumber', ['latest', false], opts);
  if (!b || typeof b.number !== 'string' || !/^0x[0-9a-f]{1,16}$/i.test(b.number)) throw new Error('The network gave an answer this page does not understand.');
  return b.number;
}
const clean = (data) => String(data ?? '').replace(/^0x/, '').toLowerCase();

// AB-119: the offer board on each mainnet, once deployed: chain id -> address (a reviewed PR adds it, like
// ESCROW_DEPLOYMENTS). On every chain that is not a known test network only this address is used: a copy made by
// other creation code could hold planted listings. Empty: no board is deployed yet.
export const BOARD_DEPLOYMENTS = Object.freeze({});

/** Checks the address runs exactly the published board with this site's fee settings. All three settings are
 *  required: a board that pays someone else is refused. { ok, reason?, ... } */
export async function checkEvmBoard(url, address, { feeTo, feeToken, minFee, expectChainId } = {}, opts) {
  if (!feeTo || !feeToken || minFee === undefined || minFee === null) return { ok: false, reason: 'This page does not know the offer board\'s fee settings, so it can\'t check the board.' };
  // AB-150: like checkEvmEscrow, the page says which chain it is on; the node's own answer never decides it alone
  if (!validChainId(expectChainId)) return { ok: false, reason: 'The page did not say which chain it is on, so the offer board was not checked.' };
  let a;
  try {
    a = checkEvmAddress(address, 'offer board address');
  } catch (e) {
    return { ok: false, reason: e.message };
  }
  // AB-119: on a mainnet (any chain not known as a test network) only the pinned board is used
  let chainId = null;
  try {
    const id = await rpc(url, 'eth_chainId', [], opts);
    if (typeof id === 'string' && /^0x[0-9a-f]{1,16}$/i.test(id)) chainId = Number(BigInt(id));
  } catch { /* stays null: refused below */ }
  if (chainId === null) return { ok: false, reason: 'The node did not say which chain it is.' };
  if (chainId !== Number(expectChainId)) return { ok: false, reason: 'The node is on a different chain than the one picked.' };
  if (!isEvmTestChainId(chainId)) {
    const pinned = BOARD_DEPLOYMENTS[chainId];
    if (!pinned) return { ok: false, reason: 'The offer board is not on this chain yet.' };
    if (!sameAddress(a, pinned)) return { ok: false, reason: `On this chain only the offer board ${pinned} is used, never another address.` };
  }
  const code = await rpc(url, 'eth_getCode', [a, 'latest'], opts);
  if (!code || code === '0x') return { ok: false, reason: 'No contract at this address on this chain.' };
  const template = BOARD_RUNTIME[await sha256Hex(hexToBytes(code))];
  if (!template) return { ok: false, reason: 'This contract is not the A Few Pools offer board.' };
  const answers = await Promise.all([BOARD_SEL.feeTo, BOARD_SEL.feeToken, BOARD_SEL.minFee].map((s) => call(url, a, s, opts)));
  let settings;
  try {
    const [to, token, min] = answers.map((x) => { const h = hexAnswer(x); if (h.length !== 64) bad(); return wordAt(h, 0); });
    settings = { feeTo: addrOf(to), feeToken: addrOf(token), minFee: min };
  } catch {
    return { ok: false, reason: 'The offer board did not say its fee settings.' };
  }
  if (!sameAddress(settings.feeTo, feeTo)) return { ok: false, reason: 'This offer board pays its fees to a different wallet than this site\'s.' };
  if (!sameAddress(settings.feeToken, feeToken)) return { ok: false, reason: 'This offer board takes its fee in a different token than this site expects.' };
  if (settings.minFee !== BigInt(minFee)) return { ok: false, reason: 'This offer board has a different listing fee than this site expects.' };
  return { ok: true, address: a, template, chainId, ...settings };
}

/** What a post makes the lister pay, as the board works it out: 0 for a message (which must send 0); otherwise
 *  the fee (0 = the minimum), from the minimum to 1000 times it. Throws plain words. */
export function boardFeeToPay(kind, fee, minFee) {
  let f;
  try { f = strictUint(fee ?? 0n); } catch { throw new Error('The listing fee is not a number. Nothing was sent.'); }
  if (Number(kind) === BOARD_KIND.message) {
    if (f !== 0n) throw new Error('A message is free. Nothing was sent.');
    return 0n;
  }
  const min = BigInt(minFee);
  if (min <= 0n) throw new Error('The offer board is not set up. Nothing was sent.');
  const pay = f === 0n ? min : f;
  if (pay < min || pay > min * BOARD_MAX_FEE_TIMES) throw new Error('The listing fee is outside what the board takes. Nothing was sent.');
  return pay;
}

function encodeString(text) {
  const bytes = new TextEncoder().encode(String(text));
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${word(bytes.length)}${h.padEnd(Math.ceil(h.length / 64) * 64, '0')}`;
}

/** The post transaction. kind 1: { refContract (the escrow), refId (deal number) }; kind 2: { note }; kind 3:
 *  { refId (the listing it answers), note }. fee: smallest units of the fee token (checked with minFee). */
export function buildEvmPost(board, { kind, refContract = NATIVE, refId = 0n, note = '', days, fee = 0n, minFee }) {
  checkEvmAddress(board, 'offer board address');
  const k = Number(kind);
  const d = Number(days);
  if (!Number.isInteger(d) || d < 1 || d > BOARD_MAX_DAYS) throw new Error('List it for 1 to 30 days. Nothing was sent.');
  const text = String(note ?? '');
  const noteBytes = new TextEncoder().encode(text).length;
  if (noteBytes > BOARD_MAX_NOTE_BYTES) throw new Error('The note is too long (at most 1000 bytes). Nothing was sent.');
  const id = strictUint(refId);
  let ref = NATIVE;
  if (k === BOARD_KIND.escrow) {
    ref = checkEvmAddress(refContract, 'escrow address');
    if (sameAddress(ref, NATIVE) || id <= 0n) throw new Error('That is not an escrow deal. Nothing was sent.');
  } else if (k === BOARD_KIND.crossChain) {
    if (!noteBytes || id !== 0n) throw new Error('A cross-chain listing needs its offer. Nothing was sent.');
  } else if (k === BOARD_KIND.message) {
    if (!noteBytes || id <= 0n) throw new Error('A message needs its text and the listing it answers. Nothing was sent.');
  } else throw new Error('Unknown listing kind. Nothing was sent.');
  if (k !== BOARD_KIND.message && (minFee === undefined || minFee === null)) throw new Error('The board\'s listing fee is not known. Nothing was sent.');
  // the exact fee sent (0 for a message); approve the board for boardFeeToPay(kind, fee, minFee) first
  const sendFee = boardFeeToPay(k, fee, k === BOARD_KIND.message ? 1n : minFee);
  // head: kind, refContract, refId, offset of note (6 words = 0xc0), days, fee; then the note
  const data = `${BOARD_SEL.post}${word(k)}${addrWord(ref)}${word(id)}${word(192)}${word(d)}${word(sendFee)}${encodeString(text)}`;
  return { to: board, data, value: '0x0', gas: BOARD_GAS.post };
}

export const buildEvmBoardCancel = (board, id) => ({ to: checkEvmAddress(board, 'offer board address'), data: `${BOARD_SEL.cancel}${word(id)}`, value: '0x0', gas: BOARD_GAS.cancel });

/** Anyone: take closed (cancelled or expired) entries out of the open lists (up to 50 ids). */
export function buildEvmBoardPrune(board, ids) {
  const list = [...ids].map((x) => strictUint(x));
  if (!list.length || list.length > BOARD_MAX_READ) throw new Error('Give 1 to 50 listing numbers. Nothing was sent.');
  return { to: checkEvmAddress(board, 'offer board address'), data: `${BOARD_SEL.prune}${word(32)}${word(list.length)}${list.map(word).join('')}`, value: '0x0', gas: BOARD_GAS.prune };
}

// ABI decoding of the Listing tuple (it holds a string, so it is dynamic). Strict: an answer with wrong offsets, cut
// off, with a note over 1000 bytes or more than 50 entries is refused, never shown half-read.
const bad = () => { throw new Error('The offer board gave an answer this page can\'t read.'); };
function hexAnswer(data) {
  const h = clean(data);
  if (!/^([0-9a-f]{64})*$/.test(h)) bad();
  return h;
}
// word `i` (counting from byte `at`) as a BigInt; refuses words past the end
function wordAt(h, at, i = 0) {
  const from = 2 * at + 64 * i;
  if (!Number.isSafeInteger(from) || from < 0 || from + 64 > h.length) bad();
  return BigInt(`0x${h.slice(from, from + 64)}`);
}
// a small offset or count (bytes): refuses anything huge
const small = (v, max) => (v <= BigInt(max) ? Number(v) : bad());
const addrOf = (v) => (v >> 160n === 0n ? toChecksum(`0x${v.toString(16).padStart(40, '0')}`) : bad());

function readListing(h, at) {
  if (wordAt(h, at, 5) !== 320n) bad(); // the note always follows the 10 head words
  const len = small(wordAt(h, at, 10), BOARD_MAX_NOTE_BYTES);
  const from = 2 * (at + 352);
  if (from + 2 * len > h.length) bad();
  const kind = wordAt(h, at, 2);
  const flag = wordAt(h, at, 8);
  if (kind > 255n || flag > 1n) bad();
  const ref = addrOf(wordAt(h, at, 3));
  return {
    id: wordAt(h, at, 0),
    lister: addrOf(wordAt(h, at, 1)),
    kind: Number(kind),
    refContract: sameAddress(ref, NATIVE) ? '' : ref,
    refId: wordAt(h, at, 4),
    note: new TextDecoder().decode(hexToBytes(`0x${h.slice(from, from + 2 * len)}`)),
    createdMs: small(wordAt(h, at, 6), 2 ** 40) * 1000,
    expiresMs: small(wordAt(h, at, 7), 2 ** 40) * 1000,
    cancelled: flag === 1n,
    paid: wordAt(h, at, 9),
  };
}

function readListingArray(data) {
  const h = hexAnswer(data);
  if (wordAt(h, 0) !== 32n) bad();
  const count = small(wordAt(h, 32), BOARD_MAX_READ);
  const heads = 64;
  const out = [];
  let last = -1;
  for (let i = 0; i < count; i++) {
    const off = small(wordAt(h, heads, i), h.length);
    if (off % 32 !== 0 || off < 32 * count) bad(); // each entry starts on a word, after the list of offsets
    // entries follow one another: two offsets pointing at one entry would show it twice (AB-110)
    if (off <= last) bad();
    last = off;
    out.push(readListing(h, heads + off));
  }
  return out;
}

/** One listing (null when there is no such listing). */
export async function readEvmListing(url, board, id, opts) {
  const h = hexAnswer(await call(url, board, `${BOARD_SEL.getListing}${word(id)}`, opts));
  if (wordAt(h, 0) !== 32n) bad();
  const l = readListing(h, 32);
  return l.id === 0n ? null : l;
}

export const boardIsOpen = (l, nowMs) => Boolean(l) && l.id > 0n && !l.cancelled && nowMs < l.expiresMs;

// Reads a whole open list, page by page (the contract keeps only open entries there, plus expired ones not swept out
// yet, so cancelled or expired spam can't push open ones out of view). Every page is read at the same block, so a
// cancel between two reads can't move an entry from an unread page into a read one (if the node can't answer for that
// block, once more at 'latest'); entries are de-duplicated either way.
// `complete` says whether every page was read. Returns { list, complete, stale } (stale: ids seen there that are
// closed now, for prune).
async function readOpenList(url, board, countData, pageData, { nowMs, pages, startPage = 0 }, opts) {
  if (!Number.isFinite(nowMs)) throw new Error('The chain time is needed to read the board.');
  const block = await latestBlock(url, opts);
  try {
    return await readOpenListAt(url, board, countData, pageData, { nowMs, pages, startPage }, opts, block);
  } catch {
    // a public node spread over several machines may send the read to one a block behind ("header not found"):
    // read once more at 'latest' (entries are still de-duplicated; a bad answer is refused again)
    return readOpenListAt(url, board, countData, pageData, { nowMs, pages, startPage }, opts, 'latest');
  }
}

// The plain array, still saying whether every page was read (AB-104): free messages can flood past what a page
// reads, so a page must say "there are more than shown" whenever list.complete is false.
const withComplete = (r) => Object.assign(r.list, { complete: r.complete });

async function readOpenListAt(url, board, countData, pageData, { nowMs, pages, startPage = 0 }, opts, block) {
  const h = hexAnswer(await call(url, board, countData, opts, block));
  if (h.length !== 64) bad();
  const count = wordAt(h, 0);
  const out = [];
  const stale = [];
  const seen = new Set();
  const first = Number.isSafeInteger(startPage) && startPage > 0 ? startPage : 0;
  let read = BigInt(first * BOARD_MAX_READ);
  let p = first;
  for (; p < first + pages && read < count; p++) {
    const list = readListingArray(await call(url, board, pageData(BigInt(p * BOARD_MAX_READ)), opts, block));
    for (const l of list) {
      if (seen.has(l.id)) continue;
      seen.add(l.id);
      if (boardIsOpen(l, nowMs)) out.push(l);
      else stale.push(l.id);
    }
    read += BigInt(list.length);
    if (list.length < BOARD_MAX_READ) { p += 1; break; }
  }
  // nextPage: where to read on (pass it back as startPage) when this read stopped before the end (AB-104)
  return { list: out, complete: read >= count, stale, nextPage: read >= count ? null : p };
}

/** Open paid listings (kinds 1 and 2; `kind` 0 = both), up to `pages` pages of 50. Messages are not here
 *  (readEvmReplies). Show with rankBoard; show a kind 1 listing only after checkEvmListing. Returns the open listings;
 *  with { details: true }, { list, complete, stale }. */
export async function readEvmOpenListings(url, board, { kind = 0, nowMs, pages = 40, details = false } = {}, opts) {
  const r = await readOpenList(url, board, BOARD_SEL.openCount, (skip) => `${BOARD_SEL.getOpenListings}${word(skip)}${word(BOARD_MAX_READ)}`, { nowMs, pages }, opts);
  r.list = r.list.filter((l) => (l.kind === BOARD_KIND.escrow || l.kind === BOARD_KIND.crossChain) && (!kind || l.kind === kind));
  return details ? r : withComplete(r);
}

/** The open messages that answer listing (or message) `id` (up to `pages` pages of 50). Newest first. Messages are
 *  free, so many wallets can flood one listing: with { details: true } it returns { list, complete, stale, nextPage },
 *  and a page must say "more messages than shown" when complete is false. AB-104: flooding can't bury a reply for
 *  good: `startPage: nextPage` reads on from where the last read stopped, and `from` keeps only the replies of the
 *  wallets you are talking to (e.g. the deal's maker and taker). */
export async function readEvmReplies(url, board, id, { nowMs, pages = 4, details = false, startPage = 0, from = [] } = {}, opts) {
  const only = (Array.isArray(from) ? from : [from]).filter(Boolean).map((w) => checkEvmAddress(w, 'wallet'));
  const r = await readOpenList(url, board, `${BOARD_SEL.openReplyCount}${word(id)}`, (skip) => `${BOARD_SEL.getOpenReplies}${word(id)}${word(skip)}${word(BOARD_MAX_READ)}`, { nowMs, pages, startPage }, opts);
  r.list = r.list.filter((l) => l.kind === BOARD_KIND.message && l.refId === BigInt(id) && (!only.length || only.some((w) => sameAddress(w, l.lister))))
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  return details ? r : withComplete(r);
}

/**
 * An escrow-deal listing (kind 1) may be shown only when the escrow it points to is the checked one (checkEvmEscrow:
 * the pinned escrow on a mainnet, the published code and this site's fee wallet) AND its lister is the deal's maker:
 * anyone can list any deal number, so a listing by someone else could steer people to a deal with other terms
 * (audit AB-109). The deal must also still be open at chain time `nowMs`. Returns { ok, reason?, deal }.
 */
export async function checkEvmListing(url, listing, { feeTo, expectChainId, anyFeeWallet = false, nowMs } = {}, opts) {
  if (!Number.isFinite(nowMs)) throw new Error('The chain time is needed to check a listing.');
  if (!listing || listing.kind !== BOARD_KIND.escrow) return { ok: false, reason: 'This listing does not point to an escrow deal.' };
  const e = await checkEvmEscrow(url, listing.refContract, { feeTo, expectChainId, anyFeeWallet }, opts);
  if (!e.ok) return { ok: false, reason: `The escrow this listing points to does not check out: ${e.reason}` };
  let deal;
  try {
    deal = await readEvmDeal(url, e.address, listing.refId, opts);
  } catch (err) {
    return { ok: false, reason: err.message };
  }
  if (!sameAddress(deal.maker, listing.lister)) return { ok: false, reason: 'This listing was not posted by the deal\'s maker: don\'t trust it.' };
  if (deal.state !== 'open' || nowMs >= deal.deadlineMs) return { ok: false, reason: 'This deal is no longer open.' };
  return { ok: true, deal, escrow: e.address };
}

/** A wallet's own open listings and messages. Only entries by that wallet, each once (AB-110: a node that repeats or
 *  slips in someone else's entry is not believed). */
export async function readEvmMyListings(url, board, lister, opts) {
  const who = checkEvmAddress(lister, 'wallet');
  const seen = new Set();
  return readListingArray(await call(url, board, `${BOARD_SEL.getOpenByLister}${addrWord(who)}`, opts))
    .filter((l) => sameAddress(l.lister, who) && !seen.has(l.id) && seen.add(l.id));
}

/** Board order: the highest fee paid first; equal ones oldest first. Returns a new array. */
export function rankBoard(list) {
  return [...list].sort((a, b) => (a.paid === b.paid ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.paid > b.paid ? -1 : 1));
}

/** The creation code for a new board (bytecode: evm/build/OfferBoard.json). */
export function boardDeployData(bytecode, { feeTo, feeToken, minFee }) {
  if (!/^0x([0-9a-fA-F]{2})+$/.test(String(bytecode))) throw new Error('The contract build did not load. Nothing was sent.');
  const to = checkEvmAddress(feeTo, 'fee wallet');
  const token = checkEvmAddress(feeToken, 'fee token');
  if (sameAddress(to, NATIVE) || sameAddress(token, NATIVE)) throw new Error('A fee wallet and a fee token are needed. Nothing was sent.');
  const min = BigInt(minFee);
  if (min <= 0n) throw new Error('The listing fee must be more than 0. Nothing was sent.');
  return `${bytecode}${addrWord(to)}${addrWord(token)}${word(min)}`;
}
