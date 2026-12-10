// Token report card: paste any Koinos token, get one grade (A to F) with plain reasons.
//
// It adds no checks of its own. Every line comes from a tool this repo already has:
//  - Name:      the verified token list and its look-alike check (tools/token-list);
//  - Code:      source verification records and the known contracts list (tools/wallet-scanner's lookups);
//  - Changes:   who may replace the code (tools/upgrade-transparency's rule);
//  - Powers:    what its code lets someone do: mint, pause, block, hidden functions (tools/contract-audit);
//  - Taxes:     the launch template's settings in plain words (tools/token-launch);
//  - Holders:   the token's own history and balances (tools/token-holders), with pools and token locks
//               (tools/liquidity-positions, tools/token-lock) told apart from people;
//  - Locks:     how much of the supply sits in a Koinos Tools token lock (its code fingerprint);
//  - Activity:  when it was last used and how busy it is (item 67, src/activity.js);
//  - Pools:     how deep its pools are, A Few Pools first, then KoinDX (tools/liquidity-positions,
//               tools/swap-quote).
// The grade is a sum of the reasons, so anyone can see why a token got it (GRADING below).
//
// READ ONLY. Nothing here signs or sends anything, and no key is ever used or asked for. Message layouts
// are the ones the other tools wrote in by hand: no ABI from the chain is turned into code, no koilib.
// Runs in Node 22+ and in the browser. Everything read from the chain is returned as plain text; the page
// shows it with textContent only.

import { buildKnowledge, checkFiles, loadSiteFiles, lookUpContract, MAINNET_CHAIN_ID, readChainId, readContractState } from '../../wallet-scanner/src/scanner.js';
import { checkToken, tierOf } from '../../token-list/src/token-list.js';
import { describeLaunchToken, readLaunchToken, bpsToPercent } from '../../token-launch/src/settings.js';
import { formatAmount, newProgress, readMore, readToken, share, summarize } from '../../token-holders/src/holders.js';
import { TEMPLATE_CODE as LOCK_CODE } from '../../token-lock/src/builds.js';
import { MAINNET as LP_MAINNET, readAfpPool } from '../../liquidity-positions/src/positions.js';
import { readKoindxPair, rpc as quoteRpc } from '../../swap-quote/src/chain.js';
import { MAINNET as QUOTE_MAINNET } from '../../swap-quote/src/venues.js';
import { addressBytes, mapLimit } from '../../upgrade-transparency/src/upgrades.js';
import { describeFamily } from '../../contract-audit/src/lookup.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { activityReason, readTokenActivity } from '../../token-report-card/src/activity.js';

export { loadSiteFiles, MAINNET_CHAIN_ID, readChainId };

export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const VUSDC = '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj';

// Where pools live. Mainnet facts come from the tools that read them first.
export const MAINNET = Object.freeze({
  afp: Object.freeze({ contract: LP_MAINNET.afp.contract, bases: Object.freeze([KOIN, VUSDT, VUSDC]) }),
  koindx: Object.freeze({ periphery: QUOTE_MAINNET.koindx.periphery, names: QUOTE_MAINNET.koindx.names, pairs: LP_MAINNET.koindx.pairs, bases: Object.freeze([KOIN]) }),
  koin: KOIN,
  stables: Object.freeze([VUSDT, VUSDC]),
});

export const LIMITS = Object.freeze({
  historyEntries: 3000, // token history entries read for the holder list (newest first)
  historyMs: 25_000, // and at most this long
  topHolders: 10, // largest holders looked up (pool, lock, contract or wallet)
  concurrency: 4,
});

// How each reason counts. A grade starts at 100; each reason takes off its points.
/** Grades with no buy button, only a warning. */
export const LOW_GRADES = Object.freeze(['D', 'F']);
export const LOW_GRADE_WARNING = 'Low grade: read every reason above before you buy or accept this token. This site does not suggest buying it.';

// Fairer grading (Carl, 2026-12-09: "a couple felt not good"). A check we could not make ('unknown') costs nothing:
// a token is never marked down for what this site can't read (a long history, taxes outside the launch template).
// But a grade with UNCHECKED_CAP or more checks missing can't be an A, since we know too little to say "solid".
export const GRADING = Object.freeze({
  points: Object.freeze({ good: 0, ok: 0, info: 2, unknown: 0, warn: 10, bad: 30 }),
  grades: Object.freeze([['A', 90], ['B', 75], ['C', 60], ['D', 40], ['F', -Infinity]]),
  uncheckedCap: 2,
});
export const GRADE_WORDS = Object.freeze({
  A: 'Looks solid on every check we can make.',
  B: 'Mostly fine, with a thing or two to know.',
  C: 'Some real risks: read the reasons before you buy.',
  D: 'Risky: several warning signs.',
  F: 'Stay away, or be very careful.',
});

const SITE = 'https://bawcejawn.github.io/Koinos-Tools/';
const ISSUE = 'https://github.com/bawcejawn/Koinos-Tools/issues/new';
/**
 * Fair ways a token's team can raise its grade: each one is a real change anyone can check on chain, or a public
 * record anyone can rebuild. There is no paid way, and no way to hide a reason (Carl, 2026-12-09).
 * Keyed by reason id, then level. Each: { text, href, label }.
 */
export const IMPROVE = Object.freeze({
  name: Object.freeze({
    info: { text: 'Get on the token list: open a GitHub issue with a public page that names this address (your site, docs or socials).', href: ISSUE, label: 'Open an issue' },
    ok: { text: 'Get it verified on the token list: open a GitHub issue with a public page that names this address.', href: ISSUE, label: 'Open an issue' },
  }),
  code: Object.freeze({
    warn: { text: 'Publish the source code and have it rebuilt: when the rebuild matches the chain, this check turns green.', href: `${SITE}source-verification/`, label: 'Source verification' },
    info: { text: 'Publish the source code and have it rebuilt, so people can read your rules, not just the code\'s fingerprint.', href: `${SITE}source-verification/`, label: 'Source verification' },
    bad: { text: 'Have the code that runs now verified again (publish the source of the new version).', href: `${SITE}source-verification/`, label: 'Source verification' },
  }),
  changes: Object.freeze({
    warn: { text: 'Take away the single key: let a 2-of-3 multisig approve upgrades, or make the code refuse new uploads for good.', href: `${SITE}multisig/`, label: '2-of-3 multisig' },
    bad: { text: 'Explain the change in public and have the new code verified.', href: `${SITE}upgrade-transparency/`, label: 'Upgrade watcher' },
  }),
  powers: Object.freeze({
    warn: { text: 'Remove the power in a verified new version, or put it behind a 2-of-3 multisig so one key alone can\'t use it.', href: `${SITE}multisig/`, label: '2-of-3 multisig' },
    bad: { text: 'Publish an ABI that lists every function, and verify the source so people can see what the hidden ones do.', href: `${SITE}source-verification/`, label: 'Source verification' },
  }),
  taxes: Object.freeze({
    warn: { text: 'Lower the buy and sell taxes to 5% or less (an owner setting of the launch template), or finish setting the token up.', href: `${SITE}token-launch/`, label: 'Launch a token' },
  }),
  holders: Object.freeze({
    bad: { text: 'Lock the team\'s tokens in a token lock with vesting: tokens in a lock are not counted as one person\'s.', href: `${SITE}token-lock/`, label: 'Token lock' },
    warn: { text: 'Lock the team\'s tokens in a token lock with vesting, or share them out with a fair airdrop.', href: `${SITE}token-lock/`, label: 'Token lock' },
    info: { text: 'Grow the number of holders the fair way, for example with an airdrop claim anyone can take.', href: `${SITE}airdrop-claims/`, label: 'Airdrop claims' },
  }),
  locks: Object.freeze({
    ok: { text: 'Lock the team\'s share or your pool shares in a token lock, so people can see they can\'t be pulled early.', href: `${SITE}token-lock/`, label: 'Token lock' },
  }),
  activity: Object.freeze({
    warn: { text: 'Bring it back to life in the open: a fair airdrop claim anyone can take gives people a reason to use it again.', href: `${SITE}airdrop-claims/`, label: 'Airdrop claims' },
  }),
  pools: Object.freeze({
    bad: { text: 'Add a pool against KOIN: anyone can make a pair on KoinDX, and A Few Pools adds pairs on request.', href: 'https://koindx.com/pools', label: 'KoinDX pools' },
    warn: { text: 'Add more KOIN to the pool. A deeper pool means smaller price jumps for buyers and sellers.', href: 'https://koindx.com/pools', label: 'KoinDX pools' },
  }),
});
export const IMPROVE_PROMISE = 'No one can pay for a better grade. Every fix below is a real change that anyone can check on chain, and the grade updates by itself.';

/** The fair ways to raise this grade, one per reason that is not green: [{ id, title, text, href, label }]. */
export function improvements(reasons) {
  return reasons
    .filter((r) => !r.fail) // a known copy or a non-token can't be fixed: it is not the real token
    .map((r) => {
      const tip = IMPROVE[r.id]?.[r.level];
      return tip ? { id: r.id, title: r.title, ...tip } : null;
    })
    .filter(Boolean);
}

// A KOIN amount (raw, 8 decimals) as a whole number with thousands separators.
const koinText = (raw) => Number(raw / 100000000n).toLocaleString('en-US');
const pct = (x) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;

/** Checks a typed token address. Returns it, or throws a plain message. */
export async function checkTokenAddress(text) {
  const a = String(text ?? '').trim();
  if (!a) throw new Error('Paste a token address (it starts with 1).');
  try {
    await addressBytes(a);
  } catch {
    throw new Error(`"${a.slice(0, 40)}" is not a valid Koinos address (check for a typo).`);
  }
  return a;
}

/** The A Few Pools link for buying this token with KOIN (the same layout as A Few Pools' own swap button). */
export function swapLink(token) {
  const u = new URL('https://afewpools.com/');
  u.searchParams.set('from', KOIN);
  u.searchParams.set('to', token);
  u.hash = 'trade';
  return u.href;
}

// ---- the reasons, one check at a time (pure: no reads) ----

/** Name: the token list. */
export function nameReason(list, token, info) {
  if (!list) return { id: 'name', level: 'unknown', title: 'Name: not compared with the token list', detail: 'The token list could not be read, or is for another chain.' };
  const check = checkToken(list, { address: token, symbol: info.symbol ?? undefined });
  const warn = check.warnings.length ? ` ${check.warnings.join(' ')}` : '';
  if (check.status === 'verified') return { id: 'name', level: 'good', title: `Name: the real ${check.token.symbol}`, detail: `This address is the verified ${check.token.symbol} on the token list.${warn}` };
  if (check.status === 'known-lookalike') return { id: 'name', level: 'bad', fail: true, title: `Name: a known copy${check.real ? ` of ${check.real.symbol}` : ''}`, detail: `${check.lookalike.reason ?? ''} It is not the real token.${check.real ? ` The real ${check.real.symbol} is at ${check.real.address}.` : ''}`.trim() };
  if (check.status === 'lookalike') return { id: 'name', level: 'bad', fail: true, title: `Name: looks like ${check.real.symbol}, but it is a different token`, detail: `The real ${check.real.symbol} is at ${check.real.address}. Trust the address, never the name.${warn}` };
  if (check.status === 'listed') return { id: 'name', level: 'ok', title: `Name: on the token list (${tierOf(check.token) === 'known-code' ? 'known code' : 'not reviewed'})`, detail: `It is listed, but nobody has verified who runs it.${warn}` };
  return { id: 'name', level: 'info', title: 'Name: not on the token list', detail: `Most tokens are on no list, so this is not bad by itself. Trust its address, never its name.${warn}` };
}

/** Code: verified source, a published template, a system contract, or unknown. */
export function codeReason(contract, launch) {
  if (!contract?.isContract) return { id: 'code', level: 'bad', fail: true, title: 'Code: there is no contract here', detail: 'Nothing runs at this address, so it cannot be a token.' };
  if (contract.state.system) return { id: 'code', level: 'good', title: 'Code: a Koinos system contract', detail: 'Part of Koinos itself.' };
  if (contract.changedSinceVerified) return { id: 'code', level: 'bad', title: 'Code: changed after it was verified', detail: 'It was upgraded after its source was checked. The code running now is not verified.' };
  if (launch?.isLaunchToken && !launch.knownTemplate) return { id: 'code', level: 'bad', title: 'Code: unknown code that claims to be a launch template', detail: 'Its code is not a build Koinos Tools published, so none of the template\'s promises hold.' };
  if (launch?.isLaunchToken) return { id: 'code', level: 'good', title: 'Code: the Koinos Tools launch template', detail: 'Its code fingerprint matches a published, tested build, so its rules are known (below).' };
  if (contract.verified) return { id: 'code', level: 'good', title: `Code: source verified (${contract.verified.name})`, detail: 'Its source code was rebuilt and matches what runs on chain.' };
  const family = contract.audit;
  if (family?.confidence === 'known' && family.namedBy !== 'address' && family.source?.length) {
    return { id: 'code', level: 'info', title: `Code: known code (${family.name})`, detail: `Its code fingerprint matches ${family.source[0].where ? `a published build (${family.source[0].where})` : 'a known code'}${family.members > 1 ? `, the same code as ${family.members - 1} other contract${family.members === 2 ? '' : 's'}` : ''}. Known is not the same as safe: read its powers below.` };
  }
  return { id: 'code', level: 'warn', title: 'Code: nobody has checked it here', detail: 'Its source is not verified, so it could hold rules you can\'t see, like making more tokens or blocking sales.' };
}

/** Changes: who may replace the code. */
export function changesReason(contract, launch) {
  if (!contract?.isContract) return null;
  if (contract.state.system) return { id: 'changes', level: 'good', title: 'Changes: only by a governance vote', detail: contract.rule.text };
  if (launch?.isLaunchToken && launch.knownTemplate && launch.settings?.code_locked && launch.uploadNeedsContract) return { id: 'changes', level: 'good', title: 'Changes: none, the code is locked forever', detail: 'Nobody, not even its creator, can replace it.' };
  if (contract.changedSinceChecked) return { id: 'changes', level: 'bad', title: 'Changes: its code changed with no notice we know of', detail: 'See the upgrade watcher for what changed.' };
  if (contract.rule.level === 'own-rules') return { id: 'changes', level: 'info', title: 'Changes: its own code decides', detail: contract.rule.text };
  return { id: 'changes', level: 'warn', title: 'Changes: one key can replace the code at any time', detail: 'Whoever holds the token address\'s key can upload new code that changes every rule, with no notice. Common on Koinos, but ask the team why.' };
}

/**
 * Powers: what its code lets someone do, from the code audit of every code on mainnet
 * (tools/contract-audit). Skipped for system tokens and the launch template, whose rules are read above.
 */
export function powersReason(contract, launch, { auditLoaded = true } = {}) {
  if (!contract?.isContract || contract.state?.system || launch?.isLaunchToken) return null;
  const family = contract.audit;
  if (!auditLoaded) return { id: 'powers', level: 'unknown', title: 'Powers: not checked', detail: 'The code audit file could not be read, or this is not Koinos mainnet.' };
  if (!family) return { id: 'powers', level: 'unknown', title: 'Powers: this code is not in our audit yet', detail: 'Its code is new or was changed after our last read of the whole chain.' };
  if (!family.codeRead || family.level === 'unknown') return { id: 'powers', level: 'unknown', title: 'Powers: its functions could not be read', detail: 'We could not read which functions its code answers. Try a small buy and sell first.' };
  const watch = (family.powers ?? []).filter((p) => p.level === 'watch');
  const hidden = family.hidden ?? [];
  const who = family.guards?.includes('owner') ? ' Its own error messages say the owner controls some of this.' : '';
  if (hidden.length) {
    return { id: 'powers', level: 'bad', title: `Powers: ${hidden.length} hidden function${hidden.length === 1 ? '' : 's'}`, detail: `Its code answers ${hidden.join(', ')}, which its published ABI leaves out, so apps and wallets won't show them. ${watch.map((p) => p.words).join(' ')}${who}`.trim() };
  }
  if (watch.length) {
    return { id: 'powers', level: 'warn', title: `Powers: ${watch.map((p) => ({ mint: 'can mint more', pause: 'can pause', block: 'can block wallets' }[p.id] ?? p.id)).join(', ')}`, detail: `${watch.map((p) => p.words).join(' ')}${who} Found in its code (${watch.flatMap((p) => p.functions).join(', ') || 'upload switches'}).` };
  }
  if (family.level === 'watch') return { id: 'powers', level: 'warn', title: 'Powers: functions we cannot name', detail: describeAudit(family) };
  return { id: 'powers', level: 'good', title: 'Powers: no mint, pause or block found', detail: `We read ${(family.methods ?? []).length} functions in its code and found none of the usual ways to make more tokens, pause trading or block wallets. Functions with unusual names can't be judged this way.` };
}

const describeAudit = (family) => describeFamily(family).lines.slice(1).join(' ');

/** Taxes and owner powers: known only for the launch template. */
export function taxReason(launch) {
  if (!launch?.isLaunchToken || !launch.knownTemplate) return { id: 'taxes', level: 'unknown', title: 'Taxes: can\'t be read', detail: 'Only tokens made with the Koinos Tools launch template say their taxes in a way we can check. Try a small buy and sell first.' };
  const words = describeLaunchToken(launch);
  const s = launch.settings;
  const lines = words.lines.join(' ');
  if (launch.notSetUp) return { id: 'taxes', level: 'warn', title: 'Taxes: the token was never set up', detail: lines };
  if (s.buy_tax_bps === 0 && s.sell_tax_bps === 0) return { id: 'taxes', level: 'good', title: 'Taxes: none', detail: lines };
  const high = Math.max(s.buy_tax_bps, s.sell_tax_bps) > 500;
  return { id: 'taxes', level: high ? 'warn' : 'info', title: `Taxes: ${bpsToPercent(s.buy_tax_bps)} to buy, ${bpsToPercent(s.sell_tax_bps)} to sell`, detail: lines };
}

/**
 * Holders and locks from a summary (token-holders) and what each large holder is.
 * kinds: { address: 'pool' | 'lock' | 'self' | 'contract' | 'wallet' }.
 */
export function holderReasons(summary, kinds, info) {
  if (!summary) return [{ id: 'holders', level: 'unknown', title: 'Holders: could not be read', detail: 'This node keeps no token history (use api.koinos.io).' }];
  const total = BigInt(summary.totalSupply);
  if (total === 0n) return [{ id: 'holders', level: 'warn', title: 'Holders: no supply yet', detail: 'No tokens exist yet.' }];
  const sum = (kind) => summary.holders.filter((h) => kinds[h.address] === kind).reduce((s, h) => s + BigInt(h.balance), 0n);
  const locked = sum('lock');
  const pooled = sum('pool');
  const out = [];
  if (!summary.complete) {
    out.push({ id: 'holders', level: 'unknown', title: `Holders: a long history (${summary.historyRead.toLocaleString('en-US')} of ${summary.historyTotal.toLocaleString('en-US')} entries read)`, detail: 'Too long to read here in full, so holders were not graded. The Token holders page can read all of it.', action: 'token-holders' });
  } else {
    const people = summary.holders.filter((h) => !['pool', 'lock', 'self'].includes(kinds[h.address]));
    const top1 = people[0] ? share(BigInt(people[0].balance), total) : 0;
    const top5 = share(people.slice(0, 5).reduce((s, h) => s + BigInt(h.balance), 0n), total);
    const count = `${summary.holderCount.toLocaleString('en-US')} holder${summary.holderCount === 1 ? '' : 's'}`;
    const who = people[0] ? ` The largest (not a pool or lock) is ${people[0].address}${kinds[people[0].address] === 'contract' ? ', a contract' : ''}, with ${pct(top1)}.` : '';
    // A contract at the top is often a staking, reward or bridge pool, not one person: a warning to look, not a fail.
    const topIsContract = kinds[people[0]?.address] === 'contract';
    if (top1 > 0.5 && topIsContract) out.push({ id: 'holders', level: 'warn', title: `Holders: one contract holds ${pct(top1)}`, detail: `${count}.${who} It may be a staking or reward pool, or a team wallet run by code: check what it is before you buy.` });
    else if (top1 > 0.5) out.push({ id: 'holders', level: 'bad', title: `Holders: one account holds ${pct(top1)}`, detail: `${count}.${who} One sale could crash the price.` });
    else if (top1 > 0.2 || top5 > 0.6) out.push({ id: 'holders', level: 'warn', title: `Holders: concentrated (largest ${pct(top1)}, top 5 ${pct(top5)})`, detail: `${count}.${who} A few accounts can move the price a lot.` });
    else if (summary.holderCount < 20) out.push({ id: 'holders', level: 'info', title: `Holders: only ${count}`, detail: `Spread is fine so far, but few people hold it.${who}` });
    else out.push({ id: 'holders', level: 'good', title: `Holders: spread out (${count})`, detail: `Pools and token locks are not counted as people.${who}` });
  }
  if (locked > 0n) out.push({ id: 'locks', level: 'good', title: `Locks: ${pct(share(locked, total))} of the supply is in a token lock`, detail: `${formatAmount(locked, info.decimals)} ${info.symbol ?? ''} sit in Koinos Tools token locks (their code can't be changed and their owner can't take tokens early).`.replace('  ', ' ') });
  else out.push({ id: 'locks', level: 'ok', title: 'Locks: none found among the largest holders', detail: 'That is normal for many tokens. Locks matter most for a new token whose team holds a big share.' });
  if (pooled > 0n) out.at(-1).detail += ` ${pct(share(pooled, total))} of the supply is in pools.`;
  return out;
}

/**
 * Pools: depth on A Few Pools (first) and KoinDX. pools = [{ venue, tokens, reserves, address? }];
 * koinPerStable: KOIN per 1 stablecoin (raw ratio, both 8 decimals) or null.
 */
export function poolReason(token, pools, { koinPerStable = null } = {}) {
  if (token === KOIN) return { id: 'pools', level: 'good', title: 'Pools: KOIN is in every pool', detail: 'KOIN is the base coin of Koinos.' };
  if (!pools.length) return { id: 'pools', level: 'bad', title: 'Pools: none found', detail: 'There is no pool to sell it in against KOIN or a stablecoin, on A Few Pools or KoinDX. You may not be able to sell it.' };
  let koinSide = 0n;
  const lines = [];
  for (const p of pools) {
    const i = p.tokens[0] === token ? 1 : 0;
    const other = p.tokens[i];
    const reserve = p.reserves[i];
    let inKoin = null;
    if (other === KOIN) inKoin = reserve;
    else if (MAINNET.stables.includes(other) && koinPerStable) inKoin = (reserve * koinPerStable.num) / koinPerStable.den;
    if (inKoin !== null) koinSide += inKoin;
    lines.push(`${p.venue === 'afp' ? 'A Few Pools' : 'KoinDX'}: ${inKoin !== null ? `about ${koinText(inKoin)} KOIN` : 'a pool'} on the other side.`);
  }
  const impact = koinSide > 0n ? Number((10_000_000_000n * 10000n) / (koinSide + 10_000_000_000n)) / 10000 : 1;
  const detail = `${lines.join(' ')} Selling tokens worth 100 KOIN would move the price about ${pct(impact)}.`;
  if (koinSide < 2_000n * 100000000n) return { id: 'pools', level: 'warn', title: `Pools: thin (about ${koinText(koinSide)} KOIN deep)`, detail };
  if (koinSide < 50_000n * 100000000n) return { id: 'pools', level: 'ok', title: `Pools: about ${koinText(koinSide)} KOIN deep`, detail };
  return { id: 'pools', level: 'good', title: `Pools: deep (about ${koinText(koinSide)} KOIN)`, detail };
}

/**
 * The grade from the reasons: { letter, score, words, unchecked }. A known copy or a missing contract is always F.
 * Checks we could not make cost nothing, but with GRADING.uncheckedCap or more of them the best grade is a B.
 */
export function grade(reasons) {
  const score = Math.max(0, 100 - reasons.reduce((s, r) => s + (GRADING.points[r.level] ?? 0), 0));
  const unchecked = reasons.filter((r) => r.level === 'unknown').length;
  let letter = reasons.some((r) => r.fail) ? 'F' : GRADING.grades.find(([, min]) => score >= min)[0];
  if (letter === 'A' && unchecked >= GRADING.uncheckedCap) letter = 'B';
  const words = unchecked ? `${GRADE_WORDS[letter]} ${unchecked} check${unchecked === 1 ? '' : 's'} could not be made here, and cost${unchecked === 1 ? 's' : ''} nothing.` : GRADE_WORDS[letter];
  return { letter, score, words, unchecked };
}

// ---- reading ----

/** What each large holder is: a pool, a token lock, the token itself, another contract, or a wallet. */
export async function holderKinds(url, token, holders, { pools = [], venues = MAINNET, options = {} } = {}) {
  const poolAddresses = new Set([venues.afp.contract, ...(venues.koindx.pairs ?? []), ...pools.map((p) => p.address).filter(Boolean)]);
  const kinds = {};
  await mapLimit(holders, LIMITS.concurrency, async ({ address }) => {
    if (address === token) kinds[address] = 'self';
    else if (poolAddresses.has(address)) kinds[address] = 'pool';
    else {
      try {
        const state = await readContractState(url, address, options);
        kinds[address] = !state.exists ? 'wallet' : LOCK_CODE[state.codeSha256] ? 'lock' : 'contract';
      } catch {
        kinds[address] = 'wallet';
      }
    }
  });
  return kinds;
}

/** Every pool of `token` against the base tokens: A Few Pools first, then KoinDX. Never throws: failures go in problems. */
export async function readPools(url, token, { venues = MAINNET, fetchFn = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  const pools = [];
  const problems = [];
  const options = { fetchFn, timeoutMs };
  for (const base of venues.afp.bases) {
    if (base === token) continue;
    try {
      const p = await readAfpPool(url, [token, base], { contract: venues.afp.contract, ...options });
      if (p && p.reserves[0] > 0n && p.reserves[1] > 0n) pools.push({ ...p, address: p.contract });
    } catch (error) {
      problems.push(`A Few Pools pool with ${base}: ${String(error?.message ?? error).slice(0, 120)}`);
    }
  }
  if (venues.koindx?.periphery) {
    const call = quoteRpc([url], { fetchFn, timeoutMs });
    for (const base of venues.koindx.bases) {
      if (base === token) continue;
      try {
        const v = await readKoindxPair(call, { periphery: venues.koindx.periphery, tokenA: token, tokenB: base, names: venues.koindx.names });
        if (v && v.reserveA > 0n && v.reserveB > 0n) pools.push({ venue: 'koindx', address: v.address, tokens: [v.tokenA, v.tokenB], reserves: [v.reserveA, v.reserveB] });
      } catch (error) {
        problems.push(`KoinDX pair with ${base}: ${String(error?.message ?? error).slice(0, 120)}`);
      }
    }
  }
  return { pools, problems };
}

/** KOIN per stablecoin from the A Few Pools KOIN/vUSDT pool (or null), as a fraction of reserves. */
async function koinPerStable(url, venues, options) {
  try {
    const p = await readAfpPool(url, [KOIN, venues.stables?.[0] ?? VUSDT], { contract: venues.afp.contract, ...options });
    if (!p || p.reserves[0] === 0n || p.reserves[1] === 0n) return null;
    const k = p.tokens[0] === KOIN ? 0 : 1;
    return { num: p.reserves[k], den: p.reserves[1 - k] };
  } catch {
    return null;
  }
}

/**
 * The whole report card for one token. Read only.
 * options: { url, token, network ('mainnet' | 'test'), files ({ tokenList, sourceIndex, watchlist, knownContracts },
 *            from loadSiteFiles), notes, venues (MAINNET, or test-chain contracts), onProgress, fetchFn, timeoutMs, limits }.
 * Returns { token, info, chainId, reasons, grade, pools, swap, notes }.
 */
export async function reportCard({ url, token, network = 'mainnet', files = {}, notes = [], venues = MAINNET, onProgress = () => {}, fetchFn = globalThis.fetch, timeoutMs = 15_000, limits = {} }) {
  const options = { fetchFn, timeoutMs };
  const lim = { ...LIMITS, ...limits };
  token = await checkTokenAddress(token);
  onProgress('Connecting to the node…');
  const chainId = await readChainId(url, options);
  if (network === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
  if (network !== 'mainnet' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a test chain.');
  const checked = checkFiles(files);
  const knowledge = buildKnowledge({ chainId, ...checked.files, notes: [...notes, ...checked.notes] });

  onProgress('Reading the token…');
  const contract = await lookUpContract(url, token, knowledge, options);
  if (contract.error) throw new Error(`Could not read this address (${contract.error}).`);
  if (!contract.isContract) {
    const reasons = [codeReason(contract, null)];
    return { token, info: null, chainId, reasons, grade: grade(reasons), pools: [], swap: null, notes: knowledge.notes };
  }
  let info;
  try {
    info = await readToken(url, token, options);
  } catch {
    const reasons = [{ id: 'code', level: 'bad', fail: true, title: 'Not a token', detail: 'This contract did not answer like a token (no total supply).' }];
    return { token, info: null, chainId, reasons, grade: grade(reasons), pools: [], swap: null, notes: knowledge.notes };
  }
  let launch = null;
  try {
    launch = await readLaunchToken(url, token, options);
  } catch {
    launch = null;
  }

  onProgress('Looking for pools on A Few Pools and KoinDX…');
  const { pools, problems } = await readPools(url, token, { venues, fetchFn, timeoutMs });
  const ratio = await koinPerStable(url, venues, options);

  onProgress('Reading who holds it…');
  let summary = null;
  try {
    const progress = newProgress(token, chainId);
    await readMore(url, progress, { maxEntries: lim.historyEntries, until: Date.now() + lim.historyMs, options });
    summary = summarize(progress, info, { top: lim.topHolders * 2 });
  } catch {
    summary = null;
  }
  onProgress('Checking when it was last used…');
  // A system token (KOIN, VHP) is part of Koinos itself: no read needed.
  const activity = contract.state.system ? null : await readTokenActivity(url, token, options);
  const kinds = summary ? await holderKinds(url, token, summary.holders.slice(0, lim.topHolders * 2), { pools, venues, options }) : {};

  const reasons = [
    nameReason(knowledge.tokenList, token, info),
    codeReason(contract, launch),
    changesReason(contract, launch),
    powersReason(contract, launch, { auditLoaded: Boolean(knowledge.audit) }),
    taxReason(contract.state.system ? { isLaunchToken: false } : launch),
    ...holderReasons(summary, kinds, info),
    contract.state.system ? { id: 'activity', level: 'good', title: 'Activity: part of Koinos itself', detail: 'A system token is used in every block.' } : activityReason(activity, summary),
    poolReason(token, pools, { koinPerStable: ratio }),
  ].filter(Boolean);
  // A system token has no taxes by design: don't take points for not reading them.
  if (contract.state.system) reasons.find((r) => r.id === 'taxes').level = 'ok';
  const g = grade(reasons);
  const outNotes = [...knowledge.notes, ...problems.map((p) => `Could not read ${p}.`)];
  if (network !== 'mainnet') outNotes.push('This is a test chain: the grade only describes this chain.');
  return {
    token, info, chainId, reasons, grade: g, pools, improve: improvements(reasons),
    holders: summary ? summary.holders.slice(0, lim.topHolders).map((h) => ({ ...h, kind: kinds[h.address] ?? 'wallet' })) : [],
    // No buy button for a D or an F (UX fix 14): a plain warning instead. Nor on a test chain.
    swap: LOW_GRADES.includes(g.letter) || network !== 'mainnet' ? null : swapLink(token),
    warning: LOW_GRADES.includes(g.letter) ? LOW_GRADE_WARNING : '',
    notes: outNotes,
  };
}
