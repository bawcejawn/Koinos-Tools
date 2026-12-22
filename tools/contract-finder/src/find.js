// Contract finder: search every contract in the chain memory by token symbol, token name, a name from our
// checked lists, or an address. Pure functions: no network, no DOM. Used by site/contract-finder/.
// Names from our checked lists (known contracts, verified token list) rank above what a token says about
// itself, and a symbol used by several contracts is flagged, so the real one is easy to tell apart.

import { KOINDX_LP_SYMBOL, familyMap } from '../../chain-memory/src/summary.js';

export const FILTERS = Object.freeze({
  all: { label: 'Everything', test: () => true },
  tokens: { label: 'Tokens', test: (r) => r.isToken && !r.isPair },
  verified: { label: 'Verified tokens', test: (r) => r.verified },
  known: { label: 'Known contracts', test: (r) => r.known },
  pairs: { label: 'KoinDX pairs', test: (r) => r.isPair },
  upgraded: { label: 'Upgraded', test: (r) => r.upgrades > 0 },
  unnamed: { label: 'No name yet', test: (r) => !r.label && !r.isToken && r.family?.confidence !== 'likely' },
});

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKC').trim();

/**
 * One row per contract with everything the search and the cards need.
 * labels: address -> { name, source } (from knownLabels in chain-memory/src/summary.js).
 * families: codeSha256 -> { name, confidence, methods } (auditFamilies in chain-memory/src/summary.js):
 * the code family's name (item 58) and every function its code answers (item 59).
 */
export function buildRows(index, labels = new Map(), families = new Map()) {
  const sameCode = familyMap(index);
  const bySymbol = new Map();
  for (const c of index.contracts) {
    if (!c.token || c.token.symbol === KOINDX_LP_SYMBOL) continue;
    const k = norm(c.token.symbol);
    bySymbol.set(k, (bySymbol.get(k) ?? 0) + 1);
  }
  return index.contracts.map((c) => {
    const label = labels.get(c.address) ?? null;
    const isPair = c.token?.symbol === KOINDX_LP_SYMBOL;
    const fam = families.get(c.codeSha256) ?? null;
    const family = fam && fam.confidence !== 'unknown' ? { name: fam.name, confidence: fam.confidence } : null;
    return {
      address: c.address,
      label: label?.name ?? null,
      verified: label?.source === 'token-list',
      listed: label?.source === 'token-list-listed', // on the token list, not verified (known code or not reviewed)
      known: label?.source === 'known-contracts' || label?.source === 'code-audit',
      family,
      methods: new Set((fam?.methods ?? []).map((m) => m.toLowerCase())),
      isToken: Boolean(c.token),
      isPair,
      symbol: c.token?.symbol ?? null,
      tokenName: c.token?.name ?? null,
      sameName: c.token && !isPair ? (bySymbol.get(norm(c.token.symbol)) ?? 1) - 1 : 0,
      upgrades: Math.max(0, c.uploads - 1),
      familySize: sameCode.get(c.codeSha256)?.length ?? 1,
      firstHeight: c.firstUpload.height,
      text: [c.address, c.token?.symbol, c.token?.name, label?.name, family?.name].filter(Boolean).map(norm).join(' '),
    };
  });
}

// How well a row matches the words typed: higher is better, 0 is no match.
export function score(row, query) {
  const q = norm(query);
  // Nothing typed: the ones we checked come first, so a copy never opens the list.
  if (!q) return row.verified ? 4 : row.known ? 3 : row.listed ? 2 : 1;
  if (row.address.toLowerCase() === q) return 1000;
  const words = q.split(/\s+/).filter(Boolean);
  // A word matches the names, or exactly one of the functions the code answers ("transfer", "get_pool").
  if (!words.every((w) => row.text.includes(w) || row.methods?.has(w))) return 0;
  let s = 10;
  const sym = norm(row.symbol);
  const exactSymbol = Boolean(sym) && sym === q;
  // A word of the name starting with what was typed (so "btc" matches "BTC bridge", not "NUBTC").
  const startsWord = (text) => norm(text).split(/[^\p{L}\p{N}]+/u).some((w) => w && w.startsWith(words[0]));
  if (exactSymbol) s += 300;
  else if (sym && sym.startsWith(q)) s += 120;
  if (row.label && startsWord(row.label)) s += 150;
  if (row.tokenName && norm(row.tokenName) === q) s += 100;
  // Checked names count most when they are what was asked for, a little otherwise.
  const strong = exactSymbol || (row.label && startsWord(row.label));
  if (row.verified) s += strong ? 200 : 40;
  else if (row.known) s += strong ? 180 : 35;
  else if (row.listed) s += strong ? 60 : 10;
  if (row.isPair) s -= 50; // pool shares all share one symbol: real tokens first
  return s;
}

/** Search: { results, total } with at most `limit` rows, best first, then oldest first. */
export function find(rows, query, { filter = 'all', limit = 50 } = {}) {
  const f = FILTERS[filter] ?? FILTERS.all;
  const hits = [];
  for (const r of rows) {
    if (!f.test(r)) continue;
    const s = score(r, query);
    if (s > 0) hits.push([s, r]);
  }
  hits.sort((a, b) => b[0] - a[0] || a[1].firstHeight - b[1].firstHeight || a[1].address.localeCompare(b[1].address));
  return { results: hits.slice(0, limit).map(([, r]) => r), total: hits.length };
}

/** One short plain line about a row, for its card. */
export function blurb(row) {
  if (row.isPair) return 'A KoinDX pool share token (one per KoinDX pair).';
  if (row.verified) return 'On our verified token list.';
  if (row.known) return 'On our known contracts list.';
  if (row.listed) return 'On our token list, but not verified: check it before you trust it.';
  if (row.family?.confidence === 'likely' && !row.isToken) return `Likely ${row.family.name}, going by the functions its code answers.`;
  if (row.isToken) return `Calls itself ${row.tokenName} (${row.symbol}). Not on our verified list.`;
  return 'A contract we have no name for yet.';
}

/** The functions of a row that a query asked for by name (shown on its card). */
export function matchedFunctions(row, query) {
  return norm(query).split(/\s+/).filter((w) => w && row.methods?.has(w));
}
