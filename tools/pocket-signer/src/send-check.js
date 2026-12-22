// Pocket Signer's "Send tokens" checks (Carl, 2026-12-15): what must be true before a send of KOIN, VHP or any
// KCS-4 token is even shown in the "Check before you sign" box. No key here, no signing: only reads and rules.
//
//  - readTokenTwice: the token's symbol, decimals and the person's balance, read from TWO independent nodes.
//    Both must answer, both must be on the same network, and they must agree on every number, or nothing is
//    shown: one node alone could lie (a wrong "decimals" turns 1 typed into 10 billion sent).
//  - sendProblem: refusals that need the reading: sending to the token's own address (coins sent to a token
//    contract are stuck forever), to the KOIN or VHP contract, or more than the balance.
//  - tokenWarnings: a token whose symbol reads like a verified token's (a look-alike), a known copy, or hidden
//    letters, checked with the verified token list (tools/token-list checkToken, the same check the token list
//    and the wallet scanner use).

import { SaidHere, KOIN_MAINNET } from './pocket.js';
import { checkToken, hasHiddenLetters } from '../../token-list/src/token-list.js';
import { sameChainId } from '../../kit/src/chain-id.js';
import { formatAmount } from '../../wallet-scanner/src/scanner.js';

export { KOIN_MAINNET };
export const VHP_MAINNET = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
/** The two tokens in the menu, with what they must be. Any other token is pasted by address. */
export const MENU_TOKENS = Object.freeze({
  koin: Object.freeze({ symbol: 'KOIN', decimals: 8 }),
  vhp: Object.freeze({ symbol: 'VHP', decimals: 8 }),
});

// KOIN and VHP alone: used when the full list did not load (or on a test chain), so a token calling itself KOIN
// or VHP is always flagged.
export const BUILT_IN_LIST = Object.freeze({
  tokens: Object.freeze([
    Object.freeze({ address: KOIN_MAINNET, symbol: 'KOIN', name: 'Koin', decimals: 8 }),
    Object.freeze({ address: VHP_MAINNET, symbol: 'VHP', name: 'Virtual Hash Power', decimals: 8 }),
  ]),
  lookalikes: Object.freeze([]),
});

const goodDecimals = (d) => Number.isInteger(d) && d >= 0 && d <= 18;
// A symbol as a token gives it: 1 to 32 characters, no control or invisible format characters.
const goodSymbol = (s) => typeof s === 'string' && /^[^\p{C}]{1,32}$/u.test(s);
const DIGITS = /^\d{1,30}$/;

/**
 * Reads a token from every node in `nodes` (at least two, all different) and returns
 * { symbol, name, decimals, balance } only when they all answered and all agree.
 *
 *   chainId     the network the page picked the token for; every node must say this one.
 *   readChainId(url), readInfo(url, token) -> { symbol, name, decimals }, readBalance(url, token, owner) -> string
 *   expect      { symbol?, decimals? }: what the token must be (KOIN and VHP from the menu, a verified token's
 *               decimals from the list). A node answer that differs is refused.
 */
export async function readTokenTwice({ nodes, chainId, token, owner, readChainId, readInfo, readBalance, expect = {} }) {
  if (!Array.isArray(nodes) || nodes.length < 2 || new Set(nodes).size !== nodes.length) throw new TypeError('readTokenTwice needs two or more different nodes');
  const answers = await Promise.all(nodes.map(async (url) => {
    try {
      const [chain, info, balance] = await Promise.all([readChainId(url), readInfo(url, token), readBalance(url, token, owner)]);
      return { chain, info, balance };
    } catch {
      return null;
    }
  }));
  if (answers.some((a) => a === null)) {
    throw new SaidHere('Pocket Signer reads every token from two different Koinos nodes, and one of them did not answer (or this is not a token). Nothing was sent. Try again in a minute.');
  }
  if (answers.some((a) => !a.chain || !sameChainId(a.chain, chainId))) {
    throw new SaidHere('The two Koinos nodes are not on the same network. Nothing was sent. Try again in a minute.');
  }
  const read = answers.map(({ info, balance }) => ({
    symbol: info?.symbol,
    name: typeof info?.name === 'string' ? info.name : '',
    // Only a real number counts (Number(null) would be 0). Note: readTokenInfo already reads an empty answer as
    // 0 decimals (protobuf leaves 0 out), which is safe: 1 typed is then 1 unit, never more.
    decimals: typeof info?.decimals === 'number' || (typeof info?.decimals === 'string' && /^\d{1,2}$/.test(info.decimals)) ? Number(info.decimals) : NaN,
    balance: String(balance ?? '0'),
  }));
  for (const r of read) {
    if (!goodDecimals(r.decimals)) throw new SaidHere('That token did not say how many decimals it has, so the amount cannot be worked out. Nothing was sent.');
    if (!goodSymbol(r.symbol)) throw new SaidHere('That token did not give a usable symbol. Nothing was sent.');
    if (!DIGITS.test(r.balance)) throw new SaidHere('A node gave a balance that makes no sense. Nothing was sent. Try again in a minute.');
  }
  const differ = (key) => new Set(read.map((r) => r[key])).size !== 1;
  for (const [key, words] of [['decimals', 'number of decimals'], ['symbol', 'symbol'], ['balance', 'balance']]) {
    if (differ(key)) {
      throw new SaidHere(`The two Koinos nodes gave a different ${words} for this token, so Pocket Signer cannot tell which is right. Nothing was sent. Try again in a minute.`);
    }
  }
  const got = { ...read[0], balance: BigInt(read[0].balance) };
  if (expect.decimals !== undefined && got.decimals !== expect.decimals) {
    throw new SaidHere(`This token should have ${expect.decimals} decimals, but the nodes say ${got.decimals}. Nothing was sent.`);
  }
  if (expect.symbol !== undefined && got.symbol !== expect.symbol) {
    throw new SaidHere(`This should be ${expect.symbol}, but the nodes say its symbol is something else. Nothing was sent.`);
  }
  return got;
}

/**
 * Throws a plain refusal when this send must not happen. `stuck` lists the addresses coins must never be sent
 * to (the KOIN and VHP contracts); the token's own address is always one of them.
 */
export function sendProblem({ token, to, raw, balance, symbol, decimals, stuck = [] }) {
  const dest = String(to ?? '').trim();
  if (dest === token) {
    throw new SaidHere('That is the token\'s own address. Coins sent to a token\'s contract are stuck there forever. Check who you are paying. Nothing was sent.');
  }
  if (stuck.includes(dest)) {
    throw new SaidHere('That is a coin\'s contract address (KOIN or VHP), not a wallet. Coins sent there are stuck forever. Nothing was sent.');
  }
  if (BigInt(raw) > BigInt(balance)) {
    throw new SaidHere(`That is more than you have: your balance is ${formatAmount(BigInt(balance), decimals)} ${symbol}. Nothing was sent.`);
  }
}

/**
 * Warnings about the token itself, as [{ level: 'danger' | 'warning' | 'info', text }]. KOIN and VHP picked from
 * the menu need none. `list` is the verified token list (null when it did not load).
 */
export function tokenWarnings(list, { address, symbol, menu = false }) {
  if (menu) return [];
  const out = [];
  if (hasHiddenLetters(symbol)) out.push({ level: 'danger', text: `Its symbol "${symbol}" uses letters from other alphabets or hidden characters, a common trick to copy a famous coin's name.` });
  if ((!list || !Array.isArray(list.tokens)) && BUILT_IN_LIST.tokens.some((t) => t.address === address && t.symbol === symbol)) return []; // the real KOIN or VHP
  if (!list || !Array.isArray(list.tokens)) {
    // Without the list a copy cannot be told from the real thing, so this is a "Do not sign" (Sign waits for the
    // extra tick), and KOIN and VHP look-alikes are still caught below with a list of just those two.
    out.push({ level: 'danger', text: 'The verified token list did not load, so this token could not be checked for copies. Only send if the token address came from someone you trust, or try again in a minute.' });
    list = BUILT_IN_LIST;
  }
  const r = checkToken(list, { address, symbol });
  if (r.status === 'verified') {
    for (const w of r.warnings) out.push({ level: 'danger', text: w });
    return out;
  }
  if (r.status === 'known-lookalike') {
    out.push({ level: 'danger', text: `This token is a known COPY${r.real ? ` of ${r.real.symbol}` : ''}, not the real one. ${r.lookalike?.reason ?? ''}`.trim() });
    return out;
  }
  if (r.status === 'lookalike') {
    out.push({ level: 'danger', text: `Look-alike: its symbol "${symbol}" reads like ${r.real?.symbol ?? 'a verified token'}, but this is a different token (another address). Copies like this are a common scam.` });
  }
  for (const w of r.warnings) if (!hasHiddenLetters(symbol) || !/other alphabets/.test(w)) out.push({ level: 'warning', text: w });
  if (r.status === 'listed') out.push({ level: 'info', text: 'This token is on the token list, but not verified.' });
  if (r.status === 'unknown') out.push({ level: 'warning', text: 'This token is not on the verified token list. Make sure the token address came from someone you trust.' });
  return out;
}

// ---------- Look-alike receivers (address poisoning; security review 2026-12-22) ----------
//
// A scammer makes an address that starts and ends like one you really send to, then sends you a tiny transfer from
// it so it shows in your history. Before a send, your newest history is read (read only, from the same public
// nodes) and a receiver that looks like one you sent to before, without being it, is a "Do not sign".

/** Two different addresses that start and end the same way (the address book's rule: 4+3 or 3+4 letters). */
export function looksAlike(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a === b || a.length < 26 || b.length < 26) return false;
  const start = (n) => a.slice(0, n) === b.slice(0, n);
  const end = (n) => a.slice(-n) === b.slice(-n);
  return (start(4) && end(3)) || (start(3) && end(4));
}

/**
 * "Do not sign" warnings for sending to `to`, from the owner's history items (wallet history's readEntry output).
 * Only sends the owner really made count as "sent before": a transaction the owner paid for (or whose nonce is the
 * owner's), with the transfer event coming from a contract that transaction called. Anyone can make a contract emit
 * a look-alike "transfer" naming you, and a node can make up history, so such entries could otherwise make a fake
 * look familiar. Extra entries can only add a warning, never take one away: `to` is compared with every OTHER
 * address sent to, even when `to` itself was sent to before. A history that did not load (null) adds nothing.
 */
export function receiverWarnings(owner, to, items, decodeTokenEvent) {
  const sentTo = new Set();
  for (const item of items ?? []) {
    if (item?.kind !== 'tx' || item.reverted || (item.payee || item.payer) !== owner) continue;
    const called = new Set((item.operations ?? []).filter((op) => op?.kind === 'call').map((op) => op.contract));
    for (const e of item.events ?? []) {
      if (!called.has(e.source) || String(e.data ?? '').length > 4096) continue; // a transfer event is ~60 bytes
      const ev = decodeTokenEvent(e.name, e.data);
      if (ev?.kind === 'transfer' && ev.from === owner && ev.to !== owner) sentTo.add(ev.to);
    }
  }
  const like = [...sentTo].filter((real) => real !== to && looksAlike(to, real));
  return like.slice(0, 2).map((real) => ({
    level: 'danger',
    text: `This address starts and ends like ${real}, an address you sent to before, but it is a DIFFERENT address. Scammers send tiny amounts from look-alike addresses so you copy theirs from your history. Check every letter.`,
  }));
}

/**
 * The owner's recent history for receiverWarnings, read newest first. Strangers can push the owner's own sends down
 * the list with cheap "dust" transfers, so this keeps reading older pages until it holds `wanted` transactions the
 * owner paid for, or `maxPages` pages, or the time budget is spent. `readPage(before)` answers { items, next }.
 * Best effort: a first page that fails gives null (no check); a later page that fails keeps what was read.
 */
export async function recentOwnHistory(readPage, owner, { maxPages = 5, wanted = 20, budgetMs = 5_000, now = Date.now } = {}) {
  const end = now() + budgetMs;
  const items = [];
  let before = null;
  for (let page = 0; page < maxPages; page += 1) {
    const left = end - now();
    if (left <= 0) break;
    let answer;
    try {
      answer = await readPage(before, left);
    } catch {
      return page === 0 ? null : items;
    }
    items.push(...(Array.isArray(answer?.items) ? answer.items : []));
    const own = items.filter((i) => i?.kind === 'tx' && !i.reverted && (i.payee || i.payer) === owner).length;
    if (own >= wanted || answer?.next === null || answer?.next === undefined) break;
    before = answer.next;
  }
  return items;
}
