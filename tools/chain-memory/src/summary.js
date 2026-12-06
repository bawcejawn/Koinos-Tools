// Chain memory, browser-safe part: pure functions over the contract index and the uploads list.
// No network, no DOM, no Node modules. Used by the page (site/chain-memory/) and by memory.js in Node.

export const KOINDX_LP_SYMBOL = 'KOINDX-LP';
export const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const SITE_DATA = 'https://bawcejawn.github.io/Koinos-Tools/lib/chain-memory/mainnet/';

/** Each upload once (a scan that was stopped and started again can write a line twice), oldest first. */
export function parseUploads(text) {
  const lines = [...new Set(String(text).split('\n').map((l) => l.trim()).filter(Boolean))];
  return lines.map((line) => JSON.parse(line)).sort((a, b) => a.height - b.height);
}

/** codeSha256 -> list of contracts that run that code. */
export function familyMap(index) {
  const families = new Map();
  for (const c of index.contracts) families.set(c.codeSha256, [...(families.get(c.codeSha256) ?? []), c]);
  return families;
}

/** The headline numbers. */
export function summarize(index, uploads) {
  const contracts = index.contracts;
  const tokens = contracts.filter((c) => c.token);
  const lp = tokens.filter((c) => c.token.symbol === KOINDX_LP_SYMBOL);
  const families = familyMap(index);
  const bySymbol = new Map();
  for (const c of tokens.filter((t) => t.token.symbol !== KOINDX_LP_SYMBOL)) {
    const key = c.token.symbol.toUpperCase();
    bySymbol.set(key, [...(bySymbol.get(key) ?? []), c.address]);
  }
  return {
    scannedTo: index.scannedTo,
    contracts: contracts.length,
    uploads: uploads.length,
    upgraded: contracts.filter((c) => c.uploads > 1).length,
    mostUploads: Math.max(...contracts.map((c) => c.uploads)),
    codeFamilies: families.size,
    biggestFamilies: [...families.values()].map((l) => l.length).sort((a, b) => b - a).slice(0, 4),
    tokens: tokens.length,
    koindxPairs: lp.length,
    otherTokens: tokens.length - lp.length,
    sharedSymbols: [...bySymbol].filter(([, list]) => list.length > 1).map(([symbol, list]) => ({ symbol, count: list.length })),
  };
}

/**
 * Plain labels we already know, from this site's own checked files: the known contracts list and the
 * verified token list. address -> { name, source }.
 */
export function knownLabels({ known = null, tokenList = null } = {}) {
  const labels = new Map();
  for (const t of tokenList?.tokens ?? []) labels.set(t.address, { name: `${t.name} (${t.symbol}), verified token`, source: 'token-list' });
  for (const c of known?.contracts ?? []) labels.set(c.address, { name: c.name, source: 'known-contracts' });
  return labels;
}

/** A short plain description of what a contract is, from what the scan saw. */
export function describe(contract, labels = new Map()) {
  const label = labels.get(contract.address);
  if (label) return label.name;
  if (contract.token?.symbol === KOINDX_LP_SYMBOL) return 'A KoinDX pool share token (one per KoinDX pair)';
  if (contract.token) return `A token that calls itself ${contract.token.name} (${contract.token.symbol}), not on our verified list`;
  return 'A contract we have no name for yet';
}

/** The biggest code families: [{ codeSha256, count, example, symbols, label }]. */
export function topFamilies(index, labels = new Map(), n = 10) {
  return [...familyMap(index)].map(([codeSha256, list]) => {
    const symbols = [...new Set(list.filter((c) => c.token).map((c) => c.token.symbol))];
    const named = list.find((c) => labels.has(c.address));
    return { codeSha256, count: list.length, example: list[0].address, symbols, label: named ? labels.get(named.address).name : null };
  }).sort((a, b) => b.count - a.count || a.codeSha256.localeCompare(b.codeSha256)).slice(0, n);
}

/** Contracts uploaded the most times (each upload after the first is an upgrade). */
export function mostUpgraded(index, n = 10) {
  return [...index.contracts].sort((a, b) => b.uploads - a.uploads || a.address.localeCompare(b.address)).slice(0, n);
}

/** The newest uploads, newest first. */
export function latestUploads(uploads, n = 10) {
  return [...uploads].sort((a, b) => b.height - a.height).slice(0, n);
}

/**
 * Everything the memory knows about one address: null when it is not a contract on the chain (a plain
 * wallet, a typo, or a contract newer than the scan).
 */
export function lookup(index, uploads, address, labels = new Map()) {
  const contract = index.contracts.find((c) => c.address === address);
  if (!contract) return null;
  const family = familyMap(index).get(contract.codeSha256) ?? [];
  const history = uploads.filter((u) => u.contract === address).sort((a, b) => a.height - b.height);
  return {
    contract,
    what: describe(contract, labels),
    familySize: family.length,
    sameCode: family.filter((c) => c.address !== address).slice(0, 5).map((c) => c.address),
    history,
    upgrades: Math.max(0, contract.uploads - 1),
    sharedSymbol: contract.token && contract.token.symbol !== KOINDX_LP_SYMBOL
      ? index.contracts.filter((c) => c.address !== address && c.token?.symbol?.toUpperCase() === contract.token.symbol.toUpperCase()).map((c) => c.address)
      : [],
  };
}

/** New contracts per bucket of blocks, from block 1 to the end of the scan: [{ from, to, count }]. */
export function newContractsOverTime(index, buckets = 20) {
  const end = Math.max(1, index.scannedTo);
  const size = Math.ceil(end / buckets);
  const out = Array.from({ length: buckets }, (_, i) => ({ from: i * size + 1, to: Math.min(end, (i + 1) * size), count: 0 }));
  for (const c of index.contracts) out[Math.min(buckets - 1, Math.floor((c.firstUpload.height - 1) / size))].count += 1;
  return out;
}
