// Producer report cards (item 98, an upgrade of the health board): one card per block producer and burn pool,
// with blocks made, blocks it could have expected from its VHP, and how often it was making blocks over two weeks.
//
// Koinos has no fixed producer schedule (proof of burn): each block goes to a producer by chance, weighted by VHP.
// So "missed" here means fewer blocks than its VHP share suggests, beyond normal luck, never a missed slot.
// Pure functions (no network), plus readVhp. Runs in Node.js 22+ and in the browser.

import { readBalance, MAINNET } from '../../burn-rewards/src/chain.js';

export const NAMES_FORMAT = 'koinos-producer-names/1';
export const CARD_RULES = Object.freeze({
  minExpected: 5, // fewer expected blocks than this: too little to judge, said as "too few blocks to tell"
  luck: 2.5, // how many "normal luck" widths (square root of the expected blocks) count as more or fewer
  maxHistoryProducers: 60, // producers kept per check in the history file
});
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const KINDS = ['pool', 'producer'];

/** A names file, checked: { address: { name, kind, project, link } }. Bad entries are dropped. */
export function parseNames(data) {
  const out = {};
  if (data?.format !== NAMES_FORMAT || !Array.isArray(data.producers)) return out;
  for (const p of data.producers.slice(0, 500)) {
    if (!ADDRESS.test(String(p?.address)) || typeof p.name !== 'string' || !KINDS.includes(p.kind)) continue;
    const link = typeof p.link === 'string' && /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/[^\s"<>]*)?$/i.test(p.link) ? p.link : null;
    out[p.address] = { name: p.name.slice(0, 60), kind: p.kind, project: typeof p.project === 'string' ? p.project.slice(0, 60) : null, link };
  }
  return out;
}

/**
 * The names file from the contract audit (every Fogata pool and other KOIN staking pool code on chain) plus
 * hand-checked names. Hand names win.
 */
export function namesFromAudit(audit, hand = []) {
  const producers = [];
  const seen = new Set();
  for (const h of hand) {
    producers.push(h);
    seen.add(h.address);
  }
  for (const f of audit?.families ?? []) {
    if (f?.kind !== 'pool' || !/KOIN staking pool/.test(String(f.name))) continue;
    const fogata = /Fogata/.test(f.name);
    for (const address of [...(f.addresses ?? [])].sort()) {
      if (!ADDRESS.test(address) || seen.has(address)) continue;
      seen.add(address);
      producers.push(fogata
        ? { address, name: 'Fogata pool', kind: 'pool', project: 'Fogata (Koinos Box)', link: null }
        : { address, name: 'KOIN staking pool', kind: 'pool', project: null, link: null });
    }
  }
  return { format: NAMES_FORMAT, producers };
}

/** Each producer's VHP now (satoshi), one read each. A failed read is null, never a guess. */
export async function readVhp(url, addresses, { vhp = MAINNET.vhp, ...opts } = {}) {
  const out = {};
  for (const address of addresses) {
    try {
      out[address] = await readBalance(url, vhp, address, opts);
    } catch {
      out[address] = null;
    }
  }
  return out;
}

/** Two weeks of history: in how many checks this producer made at least one of that check's blocks. */
export function producerUptime(history, address) {
  let checks = 0;
  let active = 0;
  for (const e of history?.entries ?? []) {
    if (!e.prod) continue; // checks from before producers were kept
    checks += 1;
    if ((e.prod[address] ?? 0) > 0) active += 1;
  }
  return { checks, active, share: checks ? active / checks : null };
}

/** The verdict for blocks made against blocks expected: ahead, on-track, behind, silent or unsure. */
export function verdict(blocks, expected, rules = CARD_RULES) {
  if (!Number.isFinite(expected)) return 'unsure';
  if (expected < rules.minExpected) return blocks === 0 ? 'unsure' : 'on-track';
  if (blocks === 0) return 'silent';
  const width = rules.luck * Math.sqrt(expected);
  if (blocks < expected - width) return 'behind';
  if (blocks > expected + width) return 'ahead';
  return 'on-track';
}

export const VERDICT_TEXT = Object.freeze({
  ahead: 'More blocks than its VHP suggests',
  'on-track': 'On track',
  behind: 'Fewer blocks than its VHP suggests',
  silent: 'Made no blocks',
  unsure: 'Too few blocks to tell',
});

/**
 * One card per producer: stats = producerStats(blocks); vhp = { address: satoshi or null }; watch = addresses
 * the person watches (they get a card even with no blocks). Expected blocks = the window's blocks times the
 * producer's share of the VHP of everyone on the cards.
 */
export function producerCards(stats, { vhp = {}, names = {}, history = null, watch = [] } = {}) {
  const rows = [...(stats?.producers ?? [])];
  for (const address of watch) if (ADDRESS.test(address) && !rows.some((p) => p.address === address)) rows.push({ address, blocks: 0, share: 0, lastTime: null });
  const known = rows.map((p) => vhp[p.address]).filter((v) => typeof v === 'bigint');
  const allKnown = known.length === rows.length;
  const total = known.reduce((s, v) => s + v, 0n);
  const windowBlocks = stats?.window?.blocks ?? 0;
  return rows.map((p) => {
    const v = vhp[p.address];
    const vhpShare = allKnown && total > 0n && typeof v === 'bigint' ? Number((v * 1_000_000n) / total) / 1_000_000 : null;
    const expected = vhpShare === null ? null : windowBlocks * vhpShare;
    const name = names[p.address] ?? null;
    return {
      address: p.address,
      name: name?.name ?? null,
      kind: name?.kind ?? 'producer',
      project: name?.project ?? null,
      link: name?.link ?? null,
      blocks: p.blocks,
      share: p.share,
      lastTime: p.lastTime ?? null,
      vhp: typeof v === 'bigint' ? v : null,
      vhpShare,
      expected,
      fewer: expected === null ? null : Math.max(0, Math.round(expected - p.blocks)),
      verdict: verdict(p.blocks, expected ?? NaN),
      uptime: history ? producerUptime(history, p.address) : null,
      watched: watch.includes(p.address),
    };
  });
}

/** What a history entry keeps of one check's producers: { address: blocks } for the busiest ones. */
export function historyProducers(stats, rules = CARD_RULES) {
  if (!stats?.producers?.length) return null;
  return Object.fromEntries(stats.producers.slice(0, rules.maxHistoryProducers).map((p) => [p.address, p.blocks]));
}

/** A checked producers part of a history entry, or null. */
export function parseHistoryProducers(prod) {
  if (!prod || typeof prod !== 'object' || Array.isArray(prod)) return null;
  const out = {};
  for (const [k, v] of Object.entries(prod).slice(0, CARD_RULES.maxHistoryProducers)) if (ADDRESS.test(k) && Number.isSafeInteger(v) && v >= 0) out[k] = v;
  return out;
}
