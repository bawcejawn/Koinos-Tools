// Chain memory, browser-safe part: pure functions over the contract index and the uploads list.
// No network, no DOM, no Node modules. Used by the page (site/chain-memory/) and by memory.js in Node.

export const KOINDX_LP_SYMBOL = 'KOINDX-LP';
export const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const SITE_DATA = 'https://koinos-tools.pages.dev/lib/chain-memory/mainnet/';
/** A code fingerprint the scan actually read. A blank one is not "the same code" as another blank one. */
export const FINGERPRINT = /^[0-9a-f]{64}$/;

/** True when this contract's code fingerprint was read. A refresh can leave it blank if the node was busy. */
export function hasFingerprint(contract) {
  return FINGERPRINT.test(String(contract?.codeSha256 ?? ''));
}

/**
 * Each upload once (a scan that was stopped and started again can write a line twice), oldest first.
 * Uploads are the same when contract and transaction match; the copy that knows who paid is kept.
 */
export function parseUploads(text) {
  const byKey = new Map();
  for (const line of String(text).split('\n').map((l) => l.trim()).filter(Boolean)) {
    const u = JSON.parse(line);
    if (u.payer !== undefined && !KOINOS_ADDRESS.test(String(u.payer))) delete u.payer;
    if (u.time !== undefined && !(Number.isSafeInteger(u.time) && u.time > 1_640_000_000_000 && u.time < 4_102_444_800_000)) delete u.time;
    const key = `${u.contract} ${u.tx}`;
    const seen = byKey.get(key);
    if (!seen || (!seen.payer && u.payer) || (!seen.time && u.time && Boolean(seen.payer) === Boolean(u.payer))) byKey.set(key, u);
  }
  return [...byKey.values()].sort((a, b) => a.height - b.height);
}

/**
 * codeSha256 -> list of contracts that run that code.
 * A contract with no fingerprint is left out: grouping every blank together would call them the same
 * code, and sorting that group used to crash the page ("Cannot read properties of null").
 */
export function familyMap(index) {
  const families = new Map();
  for (const c of index.contracts) {
    if (!hasFingerprint(c)) continue;
    families.set(c.codeSha256, [...(families.get(c.codeSha256) ?? []), c]);
  }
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
    missingFingerprints: contracts.filter((c) => !hasFingerprint(c)).length,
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
export function knownLabels({ known = null, tokenList = null, audit = null } = {}) {
  const labels = new Map();
  // Names the contract audit is sure of (item 58). A name some list gave one ADDRESS fits only the
  // addresses that ran this code at scan time, never a copy made elsewhere. Our own lists win.
  for (const f of audit?.families ?? []) {
    if (f.confidence !== 'known') continue;
    for (const a of f.addresses ?? []) labels.set(a, { name: f.name, source: 'code-audit' });
  }
  // Only the list's "verified" tier is verified (a token with no tier is verified). Test tokens and tokens
  // found in a public pool are listed as "unreviewed": calling them verified was wrong (live check 2026-12-16).
  for (const t of tokenList?.tokens ?? []) {
    const tier = t.tier ?? 'verified';
    const words = tier === 'verified' ? 'verified token' : tier === 'known-code' ? 'token list, runs a known token code' : 'token list, not reviewed yet';
    labels.set(t.address, { name: `${t.name} (${t.symbol}), ${words}`, source: tier === 'verified' ? 'token-list' : 'token-list-listed' });
  }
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

/**
 * What the contract audit (site/known-contracts/code-audit.json) says about each code family (items 58,
 * 59): codeSha256 -> { name, confidence ('known' | 'likely' | 'unknown'), kind, methods, abi }.
 */
export function auditFamilies(audit) {
  const out = new Map();
  for (const f of audit?.families ?? []) {
    out.set(f.codeSha256, {
      // The page counts members itself, so "(same code as N other contracts)" is left off the name.
      name: String(f.name).replace(/ \(same code as [\d,]+ other contracts?\)$/, ''), confidence: f.confidence, kind: f.kind, namedBy: f.namedBy ?? null,
      methods: Array.isArray(f.methods) ? f.methods : [], abi: typeof f.abi === 'string' && /^abis\/[0-9a-f]{64}\.json$/.test(f.abi) ? f.abi : null,
    });
  }
  return out;
}

/** How many code families have a name: { total, known, likely, unknown }. */
export function namedFamilies(index, families = new Map()) {
  const out = { total: 0, known: 0, likely: 0, unknown: 0 };
  for (const sha of familyMap(index).keys()) {
    out.total += 1;
    const c = families.get(sha)?.confidence;
    out[c === 'known' || c === 'likely' ? c : 'unknown'] += 1;
  }
  return out;
}

/** The biggest code families: [{ codeSha256, count, example, symbols, label, family }]. */
export function topFamilies(index, labels = new Map(), n = 10, families = new Map()) {
  return [...familyMap(index)].map(([codeSha256, list]) => {
    const symbols = [...new Set(list.filter((c) => c.token).map((c) => c.token.symbol))];
    const named = list.find((c) => labels.has(c.address));
    const family = families.get(codeSha256) ?? null;
    return { codeSha256, count: list.length, example: list[0].address, symbols, label: named ? labels.get(named.address).name : null, family };
  }).sort((a, b) => b.count - a.count || String(a.codeSha256 ?? '').localeCompare(String(b.codeSha256 ?? ''))).slice(0, n);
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
export function lookup(index, uploads, address, labels = new Map(), families = new Map()) {
  const contract = index.contracts.find((c) => c.address === address);
  if (!contract) return null;
  const codeKnown = hasFingerprint(contract);
  const family = codeKnown ? (familyMap(index).get(contract.codeSha256) ?? []) : [];
  const history = uploads.filter((u) => u.contract === address).sort((a, b) => a.height - b.height);
  return {
    contract,
    what: describe(contract, labels),
    codeKnown,
    familySize: family.length,
    family: families.get(contract.codeSha256) ?? null,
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

/**
 * Who made a contract, from the chain memory. On Koinos a contract lives at the address of the key that
 * uploaded it, and the upload transaction names a payer (often that same key, sometimes another wallet).
 * Returns null for an address that is not in the memory, else
 * { address, first: { height, tx }, payer (null when not known yet), selfPaid, wallets, others }, where
 * `others` lists every other contract that one of these wallets uploaded or paid for, oldest first.
 */
export function whoMade(index, uploads, address, labels = new Map(), limit = 50) {
  const contract = index.contracts.find((c) => c.address === address);
  if (!contract) return null;
  const mine = uploads.filter((u) => u.contract === address).sort((a, b) => a.height - b.height);
  const first = mine[0] ?? { height: contract.firstUpload.height, tx: contract.firstUpload.tx };
  const payer = first.payer ?? null;
  const wallets = new Set([address, ...mine.map((u) => u.payer).filter(Boolean)]);
  const byAddress = new Map(index.contracts.map((c) => [c.address, c]));
  const found = new Map();
  for (const u of uploads) {
    if (u.contract === address) continue;
    const how = wallets.has(u.payer) ? 'paid' : wallets.has(u.contract) ? 'self' : null;
    if (how && !found.has(u.contract)) found.set(u.contract, { height: u.height, how, by: how === 'paid' ? u.payer : u.contract });
  }
  for (const w of wallets) {
    if (w !== address && byAddress.has(w) && !found.has(w)) found.set(w, { height: byAddress.get(w).firstUpload.height, how: 'self', by: w });
  }
  const others = [...found.entries()].map(([a, f]) => {
    const c = byAddress.get(a);
    return { address: a, what: c ? describe(c, labels) : 'A contract', token: c?.token ?? null, firstHeight: c?.firstUpload.height ?? f.height, how: f.how, by: f.by };
  }).sort((x, y) => x.firstHeight - y.firstHeight);
  return {
    address, first: { height: first.height, tx: first.tx }, payer, selfPaid: payer === address,
    payerKnown: Boolean(payer), wallets: [...wallets], total: others.length, others: others.slice(0, limit),
  };
}

/**
 * The day an upload was made: exact when the memory kept its block's time ("Dec 22, 2026"), else worked out from the
 * block number ("about Mar 2024"), at the pace of the uploads whose time is known: blocks are a little slower than one every
 * 3 seconds, which adds up to weeks over the years. '' when unknown. UTC.
 */
export function uploadDay(index, upload, uploads = []) {
  const words = (t, options) => new Date(t).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
  if (Number.isSafeInteger(upload?.time) && upload.time > 0) return words(upload.time, { year: 'numeric', month: 'short', day: 'numeric' });
  const read = Date.parse(index?.generatedAt ?? '');
  if (!Number.isFinite(read) || !(upload?.height <= index.scannedTo)) return '';
  const first = uploads.find((u) => Number.isSafeInteger(u.time) && u.time > 0 && u.time < read && u.height < index.scannedTo);
  const measured = first ? (read - first.time) / (index.scannedTo - first.height) : 3000;
  const pace = measured >= 2900 && measured <= 3500 ? measured : 3000; // too few blocks to go by
  return `about ${words(read - (index.scannedTo - upload.height) * pace, { year: 'numeric', month: 'short' })}`;
}

/**
 * How long ago a block was made, in plain words, from the block the memory goes up to and when that was read. Koinos
 * makes a block about every 3 seconds, so this is close, not exact: always shown with "about". '' when unknown.
 */
export function blockAge(index, height, now = Date.now()) {
  const read = Date.parse(index?.generatedAt ?? '');
  if (!Number.isFinite(read) || !(height <= index.scannedTo)) return '';
  const days = Math.max(0, (now - read) / 86_400_000 + ((index.scannedTo - height) * 3) / 86_400);
  if (days < 2) return 'about a day';
  if (days < 60) return `about ${Math.round(days)} days`;
  const months = Math.round(days / 30.44);
  if (months < 24) return `about ${months} months`;
  return `about ${Math.round(months / 6) / 2} years`;
}
