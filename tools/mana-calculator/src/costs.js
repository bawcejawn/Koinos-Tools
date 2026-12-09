// What common actions really cost in Mana, measured from the receipts of recent blocks.
// Every transaction's receipt says how much Mana it used (rc_used). We sort transactions into a few
// plain kinds by what they do, and keep the middle value (median) and a high value (90th percentile)
// of each kind. No dependencies; runs in Node and in the browser.

import { MAINNET_KOIN } from './chain.js';

export const COSTS_FORMAT = 'koinos-mana-costs/1';
// KCS-4 entry points (the same numbers koilib's tokenAbi uses).
export const ENTRY = { transfer: 0x27f576ca, approve: 0x74e21680 };
// KoinDX's mainnet periphery (router) contract, from koindx/v2-sdk (see tools/swap-quote).
export const KOINDX_PERIPHERY = '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s';

// The kinds, in the order the page shows them, with plain names.
export const KINDS = [
  { id: 'koin-transfer', name: 'Send KOIN' },
  { id: 'token-transfer', name: 'Send another token' },
  { id: 'approve', name: 'Approve a spender (allowance)' },
  { id: 'koindx', name: 'KoinDX swap or pool action' },
  { id: 'contract-call', name: 'Other app action (one step)' },
  { id: 'multi-call', name: 'Other app action (several steps)' },
  { id: 'upload', name: 'Upload or upgrade a contract' },
];
export const KIND_IDS = KINDS.map((k) => k.id);

// Most samples kept per kind, and how old a sample may be (in blocks, about 3 s each: 30 days).
export const LIMITS = Object.freeze({ samplesPerKind: 300, maxAgeBlocks: 864_000, minSamples: 3 });

function entryPoint(op) {
  const n = Number(op?.call_contract?.entry_point);
  return Number.isInteger(n) ? n : null;
}

/** The kind of a transaction (see KINDS), from its operations. null for nothing to measure. */
export function classify(operations, { koin = MAINNET_KOIN, koindx = KOINDX_PERIPHERY } = {}) {
  if (!Array.isArray(operations) || operations.length === 0) return null;
  if (operations.some((op) => op?.upload_contract)) return 'upload';
  const calls = operations.filter((op) => op?.call_contract);
  if (calls.length !== operations.length) return null; // system operations (governance, setup): not for users
  if (calls.some((op) => op.call_contract.contract_id === koindx)) return 'koindx';
  if (calls.length === 1) {
    const [op] = calls;
    const ep = entryPoint(op);
    if (ep === ENTRY.transfer) return op.call_contract.contract_id === koin ? 'koin-transfer' : 'token-transfer';
    if (ep === ENTRY.approve) return 'approve';
    return 'contract-call';
  }
  if (calls.every((op) => entryPoint(op) === ENTRY.approve)) return 'approve';
  return 'multi-call';
}

/** New samples from blocks (as chain.js readRecentTransactions gives them): { kind: [[height, rc], ...] }. */
export function samplesFrom(blocks, options) {
  const out = Object.fromEntries(KIND_IDS.map((k) => [k, []]));
  for (const block of blocks) {
    for (const tx of block.transactions) {
      if (tx.reverted || tx.rcUsed <= 0n) continue;
      const kind = classify(tx.operations, options);
      if (kind) out[kind].push([block.height, Number(tx.rcUsed)]);
    }
  }
  return out;
}

/** Joins earlier samples with new ones: newest kept, old ones and repeats dropped. */
export function mergeSamples(previous, fresh, { headHeight, limits = LIMITS } = {}) {
  const out = {};
  for (const kind of KIND_IDS) {
    const before = Array.isArray(previous?.[kind]) ? previous[kind].filter(validSample) : [];
    const lastSeen = before.reduce((m, s) => Math.max(m, s[0]), 0);
    const added = (fresh?.[kind] ?? []).filter((s) => validSample(s) && s[0] > lastSeen);
    let all = [...before, ...added];
    if (headHeight) all = all.filter((s) => s[0] > headHeight - limits.maxAgeBlocks && s[0] <= headHeight);
    all.sort((a, b) => a[0] - b[0]);
    out[kind] = all.slice(-limits.samplesPerKind);
  }
  return out;
}

function validSample(s) {
  return Array.isArray(s) && s.length === 2 && Number.isSafeInteger(s[0]) && s[0] > 0 && Number.isSafeInteger(s[1]) && s[1] > 0;
}

function percentile(sorted, p) {
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

/** Per kind: { kind, name, count, median, high } (rc as Numbers); median/high are null with too few samples. */
export function summarize(samples, { limits = LIMITS } = {}) {
  return KINDS.map(({ id, name }) => {
    const values = (samples?.[id] ?? []).map((s) => s[1]).sort((a, b) => a - b);
    const enough = values.length >= limits.minSamples;
    return {
      kind: id,
      name,
      count: values.length,
      median: enough ? percentile(values, 50) : null,
      high: enough ? percentile(values, 90) : null,
    };
  });
}

/** The published file (site/mana-calculator/data/costs.json). */
export function costsFile({ samples, headHeight, checkedAt, node, chainId }) {
  return { format: COSTS_FORMAT, checkedAt, chainId, node, headHeight, costs: summarize(samples), samples };
}

/** Checks a costs file read from the site. Returns the problems (empty when fine). */
export function validateCostsFile(file) {
  const problems = [];
  if (!file || typeof file !== 'object') return ['not an object'];
  if (file.format !== COSTS_FORMAT) problems.push(`format must be ${COSTS_FORMAT}`);
  if (!Number.isSafeInteger(file.checkedAt)) problems.push('checkedAt must be a time in ms');
  if (!Number.isSafeInteger(file.headHeight) || file.headHeight < 0) problems.push('headHeight must be a block height');
  if (!Array.isArray(file.costs)) problems.push('costs must be a list');
  else {
    for (const c of file.costs) {
      if (!KIND_IDS.includes(c?.kind)) problems.push(`unknown kind ${String(c?.kind).slice(0, 30)}`);
      if (!Number.isSafeInteger(c?.count) || c.count < 0) problems.push('count must be a whole number');
      for (const f of ['median', 'high']) {
        if (c?.[f] !== null && !(Number.isSafeInteger(c?.[f]) && c[f] > 0)) problems.push(`${f} must be a positive whole number or null`);
      }
    }
  }
  return problems;
}

/**
 * "Measure again" keeps what it already knew. A fresh measurement from a few hundred blocks often has too few
 * samples for some kinds (no median); those rows keep their earlier numbers instead of vanishing from the table.
 * Returns { costs, measured, kept }: measured = kinds the fresh run filled, kept = kinds left from before.
 */
export function keepKnownCosts(previous, fresh) {
  const before = new Map((previous ?? []).filter((c) => c?.median).map((c) => [c.kind, c]));
  const now = new Map((fresh ?? []).filter((c) => c?.median).map((c) => [c.kind, c]));
  const costs = [];
  const measured = [];
  const kept = [];
  for (const id of KIND_IDS) {
    if (now.has(id)) { costs.push(now.get(id)); measured.push(id); } else if (before.has(id)) { costs.push(before.get(id)); kept.push(id); }
  }
  return { costs, measured, kept };
}
