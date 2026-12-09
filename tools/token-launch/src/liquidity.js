// Adding a launched token to a pool on A Few Pools (afewpools.com). A Few Pools does the liquidity itself:
// this file only checks a token against A Few Pools' published launch rules, builds the link to its
// "Launch a pair" page and names the pool contract to mark for taxes. No A Few Pools code is used here;
// the numbers below are its public rules as read on 2026-12-06 (A Few Pools decides them and may change them).
// Works in the browser and in Node.js, no dependencies.

import { bpsToPercent } from './settings.js';

export const AFP_SITE = 'https://afewpools.com';
// One contract holds every A Few Pools pair, so marking it as a pool taxes every pair of the token there.
export const AFP_POOL = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
// The code fingerprints every KoinDX pair on mainnet runs (copied from tools/contract-audit/src/audit.js, which is
// Node-only; a test checks they match). With AFP_POOL, the only pools a launch token may mark on mainnet (AB-031).
export const KOINDX_PAIR_CODES = Object.freeze([
  'a3ca71ad5ca801080265aeec7842a1d51c1d220e6461c72a98344f49b8e5a532',
  '09c684b19b06752e430fa7ee6ac06bd3ee4932dc608cb0d608ba4245e6a554e8',
]);
// The pair tokens offered on the launch page (official A Few Pools tokens, Koinos mainnet).
export const PAIR_TOKENS = Object.freeze([
  Object.freeze({ symbol: 'KOIN', address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', decimals: 8 }),
  Object.freeze({ symbol: 'UP', address: '17t977jJZ7DYKPQsjqtStbpvmde1DditXW', decimals: 8 }),
  Object.freeze({ symbol: 'vETH', address: '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG', decimals: 8 }),
]);
export const AFP_RULES = Object.freeze({
  minKoin: 1000, // the first deposit's pair side must be worth at least this much KOIN
  nonKoinCountsPercent: 80, // a pair token other than KOIN counts at 80% of its KOIN value
  maxTaxBps: 500, // buy and sell tax at most 5% each
  feeBps: 100, // trading fee of a launched pair
  // The lock on the first deposit's pool shares, by its KOIN worth (checked from the top). 0 = no lock, null = forever.
  lockSteps: Object.freeze([
    Object.freeze({ from: 10000, days: 0 }),
    Object.freeze({ from: 7500, days: 90 }),
    Object.freeze({ from: 5000, days: 180 }),
    Object.freeze({ from: 2500, days: 365 }),
    Object.freeze({ from: 1000, days: null }),
  ]),
  // Launch template builds A Few Pools accepts today (template /1, second build). Newer builds wait for A Few Pools.
  acceptedBuilds: Object.freeze(['f1e6c0ef417fec6c44ff50baf82dc7e466b1d73f4bf4760cb63570302bd33fc4']),
});

const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

export function pairToken(addressOrSymbol) {
  const v = String(addressOrSymbol ?? '');
  return PAIR_TOKENS.find((t) => t.address === v || t.symbol.toLowerCase() === v.toLowerCase()) ?? null;
}

/** The link to A Few Pools' "Launch a pair" page for this token and pair token. Only known pair tokens. */
export function afpLaunchLink(token, pair) {
  const p = pairToken(pair);
  if (!ADDRESS.test(String(token ?? ''))) throw new Error('That is not a token address.');
  if (!p) throw new Error('Pick KOIN, UP or vETH for the other side.');
  if (token === p.address) throw new Error('Pick a different token for the other side.');
  return `${AFP_SITE}/launch.html?token=${encodeURIComponent(token)}&base=${encodeURIComponent(p.address)}`;
}

/** The lock A Few Pools asks for on a first deposit worth `koinWorth` KOIN: { ok, days, text }. */
export function requiredLock(koinWorth) {
  const k = Number(koinWorth);
  if (!Number.isFinite(k) || k < AFP_RULES.minKoin) {
    return { ok: false, days: undefined, text: `The pair side must be worth at least ${AFP_RULES.minKoin.toLocaleString('en-US')} KOIN.` };
  }
  const step = AFP_RULES.lockSteps.find((s) => k >= s.from);
  if (step.days === 0) return { ok: true, days: 0, text: 'No lock needed.' };
  if (step.days === null) return { ok: true, days: null, text: 'The pool shares are locked forever.' };
  return { ok: true, days: step.days, text: `The pool shares are locked for at least ${step.days} days.` };
}

/** KOIN worth of the pair side: KOIN counts in full, UP and vETH at 80% of their KOIN price (null = no price). */
export function pairKoinWorth(pair, amount, koinPerToken) {
  const p = pairToken(pair);
  const a = Number(amount);
  if (!p || !Number.isFinite(a) || a < 0) return null;
  if (p.symbol === 'KOIN') return a;
  const px = Number(koinPerToken);
  if (!Number.isFinite(px) || px <= 0) return null;
  return a * px * (AFP_RULES.nonKoinCountsPercent / 100);
}

/** Plain lines for the lock table, for the page. */
export function lockTable() {
  return AFP_RULES.lockSteps.map((s) => `${s.from.toLocaleString('en-US')} KOIN or more: ${s.days === 0 ? 'no lock' : s.days === null ? 'locked forever' : `locked ${s.days} days`}`);
}

/**
 * What stands between a launched token and a pool on A Few Pools, from its settings (readLaunchToken).
 * Returns [{ key, ok, text }]; `ok: false` items must be fixed first (or wait on A Few Pools), `ok: 'note'` items are
 * worth knowing. Never says a token is accepted when A Few Pools' rules say otherwise.
 */
export function liquidityChecks(info, nowMs = Date.now()) {
  const out = [];
  const add = (key, ok, text) => out.push({ key, ok, text });
  if (!info?.isLaunchToken || info.notSetUp) {
    add('token', false, 'This is not a launched Koinos Tools token.');
    return out;
  }
  const s = info.settings;
  add('build', AFP_RULES.acceptedBuilds.includes(info.codeSha256),
    AFP_RULES.acceptedBuilds.includes(info.codeSha256)
      ? 'A Few Pools accepts this token build.'
      : 'A Few Pools does not accept this token build yet (it was made after A Few Pools\' last update). Its launch page will say so until A Few Pools adds it.');
  const locked = s.code_locked && info.uploadNeedsContract;
  add('code', locked, locked ? 'The code is locked forever.' : 'Lock the code first (Manage a token: "Lock the code forever"). A Few Pools only takes tokens whose code can never change.');
  const taxOk = s.buy_tax_bps <= AFP_RULES.maxTaxBps && s.sell_tax_bps <= AFP_RULES.maxTaxBps;
  add('tax', taxOk, taxOk
    ? `Taxes are within A Few Pools' limit of ${bpsToPercent(AFP_RULES.maxTaxBps)} each.`
    : `Lower both taxes to ${bpsToPercent(AFP_RULES.maxTaxBps)} or less first: A Few Pools takes no higher tax.`);
  if (s.mint_cap > 0n && (s.mint_end_ms === 0 || s.mint_end_ms > nowMs) && s.minted < s.mint_cap) {
    add('mint', false, 'Minting is still open. A Few Pools takes only fixed-supply tokens: end minting first (Manage a token: "Lower the mint cap or end minting").');
  }
  const marked = (info.pools ?? []).includes(AFP_POOL);
  add('pool', marked, marked
    ? 'The A Few Pools pool contract is marked: buys and sells there pay your taxes.'
    : (s.buy_tax_bps || s.sell_tax_bps)
      ? 'Mark the A Few Pools pool contract (button below), or buys and sells there will not pay your taxes.'
      : 'Your token has no tax, so marking the A Few Pools pool contract is optional.');
  if (!marked && !s.buy_tax_bps && !s.sell_tax_bps) out.at(-1).ok = 'note';
  if (s.trading_start_ms > nowMs) add('start', 'note', 'Trading has not started yet: you (the owner) can still add the first liquidity, but nobody can buy until it opens.');
  if (s.max_tx > 0n && s.limits_end_ms > nowMs) add('limits', 'note', 'Your launch limits also cap each buy and sell on A Few Pools until they end.');
  if (s.owner && (info.exempt ?? []).includes(s.owner)) add('owner', 'note', `Add the first liquidity from the owner wallet (${s.owner}): it is tax-free.`);
  else if (s.buy_tax_bps || s.sell_tax_bps) add('owner', 'note', 'Your wallet is not on the tax-free list, so your first deposit would pay the sell tax. Add it first (Manage a token: "Add or remove a tax-free address").');
  if (s.max_wallet > 0n && s.limits_end_ms > nowMs && !(s.max_tx > 0n)) add('limits', 'note', 'Your launch limits cap how much each wallet can hold until they end.');
  return out;
}
