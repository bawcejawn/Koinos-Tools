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
//  - Locks:     how much of the supply is still locked in Koinos Tools token locks that pass every check (src/locks.js);
//  - Activity:  when it was last used and how busy it is (item 67, src/activity.js);
//  - Pools:     how deep its pools are, A Few Pools first, then KoinDX (tools/liquidity-positions,
//               tools/swap-quote).
// The grade is a sum of the reasons, so anyone can see why a token got it (GRADING below).
//
// READ ONLY. Nothing here signs or sends anything, and no key is ever used or asked for. Message layouts
// are the ones the other tools wrote in by hand: no ABI from the chain is turned into code, no koilib.
// Runs in Node 22+ and in the browser. Everything read from the chain is returned as plain text; the page
// shows it with textContent only.

import { buildKnowledge, checkFiles, loadSiteFiles as loadScannerFiles, lookUpContract, MAINNET_CHAIN_ID, readChainId, readContractState, SITE_URL } from '../../wallet-scanner/src/scanner.js';
import { checkToken, tierOf } from '../../token-list/src/token-list.js';
import { supplyNote, describeLaunchToken, readLaunchToken, bpsToPercent, supplyCertain } from '../../token-launch/src/settings.js';
import { formatAmount, newProgress, readBalance, readMore, readToken, share, summarize } from '../../token-holders/src/holders.js';
import { TEMPLATE_CODE as LOCK_CODE } from '../../token-lock/src/builds.js';
import { checkLockHolder, LONG_LOCK_DAYS } from '../../token-report-card/src/locks.js';
import { MAINNET as LP_MAINNET, readAfpPool } from '../../liquidity-positions/src/positions.js';
import { readKoindxPair, readKoindxReserves, rpc as quoteRpc } from '../../swap-quote/src/chain.js';
import { MAINNET as QUOTE_MAINNET } from '../../swap-quote/src/venues.js';
import { addressBytes, mapLimit } from '../../upgrade-transparency/src/upgrades.js';
import { describeFamily, mintsByChain, mintsByClaims, mintsOnce, neverUpgrades, noTaxes, setUpSeen } from '../../contract-audit/src/lookup.js';
import { pairsWith, SITE_PATH as PAIRS_PATH, validatePairs } from '../../known-contracts/src/koindx-pairs.js';
import { isMainnetChainId, sameChainId } from '../../kit/src/chain-id.js';
import { plainText } from '../../kit/src/text.js'; // the warnings repeat the token's own symbol
import { reportLine, sameCodeLine, sameCodeReport } from '../../report-scam/src/report-scam.js';
import { activityReason, readTokenActivity } from '../../token-report-card/src/activity.js';

export { MAINNET_CHAIN_ID, readChainId };

/**
 * This site's public lists, as the wallet scanner reads them, plus every KoinDX pair and its two tokens
 * (site/known-contracts/koindx-pairs.json), so a card finds every pool a token is in.
 */
export async function loadSiteFiles(base = SITE_URL, { fetchFn = globalThis.fetch } = {}) {
  const [{ files, notes }, pairs] = await Promise.all([
    loadScannerFiles(base, { fetchFn }),
    (async () => {
      try {
        const res = await fetchFn(new URL(PAIRS_PATH, base).href, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (error) {
        return { error };
      }
    })(),
  ]);
  if (pairs?.error) notes.push(`Could not read ${PAIRS_PATH} (${String(pairs.error?.message ?? pairs.error).slice(0, 80)}), so only KoinDX pairs with KOIN were looked for.`);
  else files.koindxPairs = pairs;
  return { files, notes };
}

export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const VUSDC = '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj';

// Where pools live. Mainnet facts come from the tools that read them first.
// A Few Pools keeps every pool in one contract: look for a pool of the token with each of these (the coins
// its pools are valued in, then KOIN-paired tokens it lists). KoinDX: every pair from koindx-pairs.json.
export const MAINNET = Object.freeze({
  afp: Object.freeze({ contract: LP_MAINNET.afp.contract, bases: Object.freeze([...new Set([KOIN, VUSDT, VUSDC, ...LP_MAINNET.valueIn])]) }),
  koindx: Object.freeze({ periphery: QUOTE_MAINNET.koindx.periphery, names: QUOTE_MAINNET.koindx.names, pairs: LP_MAINNET.koindx.pairs, bases: Object.freeze([KOIN]) }),
  koin: KOIN,
  stables: Object.freeze([VUSDT, VUSDC]),
});

export const LIMITS = Object.freeze({
  historyEntries: 3000, // token history entries read for the holder list (newest first)
  historyMs: 25_000, // and at most this long
  topHolders: 10, // largest holders looked up (pool, lock, contract or wallet)
  concurrency: 4,
  koindxPairs: 80, // KoinDX pairs of one token read at most (UP alone is in dozens)
});

// Contracts on the known contracts list whose coins belong to many people (staking, locks, baskets): not one holder.
export const SHARED_KINDS = Object.freeze(['staking', 'locks', 'baskets']);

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

const SITE = 'https://koinos-tools.pages.dev/';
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
    bad: { text: 'Lock the team\'s tokens in a token lock with vesting: tokens locked for 30 days or more are not counted as one person\'s.', href: `${SITE}token-lock/`, label: 'Token lock' },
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

/** A Few Pools' own holders page for this token (it labels every pool too; Carl, 2026-12-10). */
export function afpHoldersLink(token) {
  const u = new URL('https://afewpools.com/holders.html');
  u.searchParams.set('token', token);
  return u.href;
}

// ---- the reasons, one check at a time (pure: no reads) ----

/** Scam reports: a token with a checked report is always an F; the same rare code as a reported scam costs as much as any red reason. */
export function reportedReason(knowledge, token, family = null) {
  const report = knowledge.reports?.get(token);
  if (report) return { id: 'reported', level: 'bad', fail: true, title: 'Reported as a scam', detail: `${reportLine(report)} Do not buy it, and never approve it to spend your other coins.` };
  const copy = sameCodeReport(knowledge.scamCodes ?? new Map(), family, token);
  return copy ? { id: 'reported', level: 'bad', cap: 'D', title: 'It runs the same code as a reported scam', detail: `${sameCodeLine(copy)} Be very careful.` } : null;
}

/** Name: the token list. */
export function nameReason(list, token, info) {
  if (!list) return { id: 'name', level: 'unknown', title: 'Name: not compared with the token list', detail: 'The token list could not be read, or is for another chain.' };
  const check = checkToken(list, { address: token, symbol: info.saidSymbol ?? info.symbol ?? undefined });
  const warn = check.warnings.length ? ` ${plainText(check.warnings.join(' '))}` : '';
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
  // byAddress false (wallet scanner): we know this code, but this address is on none of our lists. Checked code says what
  // it can do, never who runs it, so a copy must not read like the original.
  if (contract.verified && contract.byAddress === false) {
    return { id: 'code', level: 'info', title: `Code: a copy of checked code (${contract.verified.name})`, detail: `It runs the same code as ${contract.verified.name}, but this address is not one we know. The code being checked does not make this token the original, and says nothing about who runs it.` };
  }
  if (contract.verified) return { id: 'code', level: 'good', title: `Code: source verified${contract.verified.edited ? ', with a small change' : ''} (${contract.verified.name})`, detail: contract.verified.edited ? 'It was rebuilt from public source plus a small change, shown on the source verification page, and matches what runs on chain.' : 'Its source code was rebuilt and matches what runs on chain.' };
  const family = contract.audit;
  if (family?.confidence === 'known' && family.namedBy !== 'address' && family.source?.length) {
    return { id: 'code', level: 'info', title: `Code: known code (${family.name})`, detail: `Its code fingerprint matches ${family.source[0].where ? `a published build (${family.source[0].where})` : 'a known code'}${family.members > 1 ? `, the same code as ${family.members - 1} other contract${family.members === 2 ? '' : 's'}` : ''}. Known is not the same as safe: read its powers below.` };
  }
  return { id: 'code', level: 'warn', title: 'Code: nobody has checked it here', detail: 'Its source is not verified, so it could hold rules you can\'t see, like making more tokens or blocking sales.' };
}

/** Supply of a launch template token: a token whose clean set-up isn't proven is at most a C. */
export function supplyReason(launch) {
  if (!launch?.isLaunchToken || !launch.knownTemplate || launch.notSetUp || supplyCertain(launch)) return null;
  return { id: 'supply', level: 'warn', cap: 'C', title: 'Supply: can\'t be fully confirmed', detail: supplyNote(launch) };
}

/** Changes: who may replace the code. */
export function changesReason(contract, launch) {
  if (!contract?.isContract) return null;
  if (contract.state.system) return { id: 'changes', level: 'good', title: 'Changes: only by a governance vote', detail: contract.rule.text };
  if (launch?.isLaunchToken && launch.knownTemplate && launch.settings?.code_locked && launch.uploadNeedsContract) return { id: 'changes', level: 'good', title: 'Changes: none, the code is locked', detail: 'Nobody, not even its creator, can replace it.' };
  if (contract.changedSinceChecked) return { id: 'changes', level: 'bad', title: 'Changes: its code changed with no notice we know of', detail: 'See the upgrade watcher for what changed.' };
  // Its upload switch is on (read now), so the chain asks its own code; and its code can never say yes.
  if (contract.state?.flags?.upload && neverUpgrades(contract.audit)) return { id: 'changes', level: 'good', title: 'Changes: none, nobody can replace its code', detail: 'Before any new code is put at this address, the chain asks the token\'s own code, and its code has no way to say yes. Not even its creator can change its rules.' };
  if (contract.rule.level === 'own-rules') return { id: 'changes', level: 'info', title: 'Changes: its own code decides', detail: contract.rule.text };
  return { id: 'changes', level: 'warn', title: 'Changes: one key can replace the code at any time', detail: 'Whoever holds the token address\'s key can upload new code that changes every rule, with no notice. Common on Koinos, but ask the team why.' };
}

/**
 * Powers: what its code lets someone do, from the code audit of every code on mainnet
 * (tools/contract-audit). Skipped for system tokens and the launch template, whose rules are read above.
 */
export function powersReason(contract, launch, { auditLoaded = true, info = null, address = null } = {}) {
  if (!contract?.isContract || contract.state?.system || launch?.isLaunchToken) return null;
  const family = contract.audit;
  if (!auditLoaded) return { id: 'powers', level: 'unknown', title: 'Powers: not checked', detail: 'The code audit file could not be read, or this is not Koinos mainnet.' };
  if (!family) return { id: 'powers', level: 'unknown', title: 'Powers: this code is not in our audit yet', detail: 'Its code is new or was changed after our last read of the whole chain.' };
  if (!family.codeRead || family.level === 'unknown') return { id: 'powers', level: 'unknown', title: 'Powers: its functions could not be read', detail: 'We could not read which functions its code answers. Try a small buy and sell first.' };
  // Code read by hand whose mint works only while no coins exist: once coins exist, it can't mint.
  if (mintsOnce(family) && info) {
    if (BigInt(info.totalSupply ?? 0) === 0n) return { id: 'powers', level: 'warn', title: 'Powers: its coins can still be made', detail: 'Its code makes coins once, while none exist yet, and none exist yet: whoever mints first decides the supply.' };
    if (!(family.hidden ?? []).length && !(family.powers ?? []).some((p) => p.level === 'watch')) {
      if (!setUpSeen(family, address)) return { id: 'powers', level: 'warn', noTop: true, title: 'Powers: its supply can\'t be fully confirmed', detail: 'Its code refuses to mint again, but we have not seen how this token was set up, so don\'t treat its supply as certain.' };
      return { id: 'powers', level: 'good', title: 'Powers: no more coins can ever be made', detail: 'Its code made all its coins once, at launch, and refuses to mint again ("the token supply is already minted"). No pause or block found.' };
    }
  }
  // KOIN's own code at some other address (KOIN itself is a system contract, answered above): only the chain could mint there.
  if (mintsByChain(family)) return { id: 'powers', level: 'warn', noTop: true, title: 'Powers: its supply can\'t be fully confirmed', detail: 'It is a copy of a Koinos system token\'s code. We have not seen how it was set up, so don\'t treat its supply as certain.' };
  if (mintsByClaims(family) && !(family.hidden ?? []).length && !(family.powers ?? []).some((p) => p.level === 'watch')) {
    return { id: 'powers', level: 'info', title: 'Powers: more coins only through its airdrops', detail: 'Its supply grows when wallets claim its fixed airdrops, and in no other way: its mint always fails. No pause or block found.' };
  }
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
export function taxReason(launch, family = null) {
  if (!launch?.isLaunchToken && noTaxes(family)) return { id: 'taxes', level: 'good', title: 'Taxes: none', detail: `Its code (${family.name ?? 'a known template'}, read by hand) moves the full amount on every transfer: no buy or sell tax.` };
  if (!launch?.isLaunchToken || !launch.knownTemplate) return { id: 'taxes', level: 'unknown', title: 'Taxes: can\'t be read', detail: 'Only tokens made with the Koinos Tools launch template say their taxes in a way we can check. Try a small buy and sell first.' };
  const words = describeLaunchToken(launch);
  const s = launch.settings;
  const lines = words.lines.join(' ');
  if (launch.notSetUp) return { id: 'taxes', level: 'warn', title: 'Taxes: the token was never set up', detail: lines };
  if (s.buy_tax_bps === 0 && s.sell_tax_bps === 0) return { id: 'taxes', level: 'good', title: 'Taxes: none', detail: lines };
  const high = Math.max(s.buy_tax_bps, s.sell_tax_bps) > 500;
  return { id: 'taxes', level: high ? 'warn' : 'info', title: `Taxes: ${bpsToPercent(s.buy_tax_bps)} to buy, ${bpsToPercent(s.sell_tax_bps)} to sell`, detail: lines };
}

const day = (ms) => (ms > 0n && ms < 8_640_000_000_000_000n ? new Date(Number(ms)).toISOString().slice(0, 10) : 'an unknown date');

/**
 * Holders and locks from a summary (token-holders) and what each large holder is.
 * kinds: { address: 'pool' | 'lock' | 'staking' | 'self' | 'contract' | 'wallet' }.
 * locks: { address: checkLockHolder's answer }: only what it confirmed as locked for LONG_LOCK_DAYS or more counts as locked,
 * and the rest counts as that contract's own share.
 * held (optional, read straight from the chain, so it is right even when the history is too long to read):
 *   { pools: raw amount in every pool found, shared: [{ address, name, amount }] in staking, lock and basket contracts }.
 */
export function holderReasons(summary, kinds, info, held = null, locks = {}) {
  if (!summary) return [{ id: 'holders', level: 'unknown', title: 'Holders: could not be read', detail: 'This node keeps no token history (use api.koinos.io).' }];
  const total = BigInt(summary.totalSupply);
  if (total === 0n) return [{ id: 'holders', level: 'warn', title: 'Holders: no supply yet', detail: 'No tokens exist yet.' }];
  const checked = summary.holders.filter((h) => locks[h.address]);
  const locked = checked.reduce((s, h) => s + locks[h.address].locked, 0n);
  const doubtful = checked.filter((h) => !locks[h.address].ok);
  const out = [];
  if (!summary.complete) {
    out.push({ id: 'holders', level: 'unknown', title: `Holders: a long history (${summary.historyRead.toLocaleString('en-US')} of ${summary.historyTotal.toLocaleString('en-US')} entries read)`, detail: 'Too long to read here in full, so holders were not graded. The Token holders page can read all of it.', action: 'token-holders' });
  } else {
    const people = summary.holders
      .map((h) => (locks[h.address]?.ok ? { ...h, balance: String(locks[h.address].loose), loose: true } : h))
      .filter((h) => (h.loose ? BigInt(h.balance) > 0n : !NOT_PEOPLE.includes(kinds[h.address])))
      .sort((a, b) => (BigInt(b.balance) > BigInt(a.balance) ? 1 : BigInt(b.balance) < BigInt(a.balance) ? -1 : 0));
    const isCode = (h) => Boolean(h?.loose) || kinds[h?.address] === 'contract';
    const top1 = people[0] ? share(BigInt(people[0].balance), total) : 0;
    const top5 = share(people.slice(0, 5).reduce((s, h) => s + BigInt(h.balance), 0n), total);
    const count = `${summary.holderCount.toLocaleString('en-US')} holder${summary.holderCount === 1 ? '' : 's'}`;
    const who = people[0] ? ` The largest, besides pools and long locks, is ${people[0].address}${isCode(people[0]) ? ', a contract' : ''}, with ${pct(top1)}.` : '';
    // A contract at the top is often a staking, reward or bridge pool, not one person: a warning to look, not a fail.
    const topIsContract = isCode(people[0]);
    if (top1 > 0.5 && topIsContract) out.push({ id: 'holders', level: 'warn', title: `Holders: one contract holds ${pct(top1)}`, detail: `${count}.${who} It may be a staking or reward pool, or a team wallet run by code: check what it is before you buy.` });
    else if (top1 > 0.5) out.push({ id: 'holders', level: 'bad', title: `Holders: one account holds ${pct(top1)}`, detail: `${count}.${who} One sale could crash the price.` });
    else if (top1 > 0.2 || top5 > 0.6) out.push({ id: 'holders', level: 'warn', title: `Holders: concentrated (largest ${pct(top1)}, top 5 ${pct(top5)})`, detail: `${count}.${who} A few accounts can move the price a lot.` });
    else if (summary.holderCount < 20) out.push({ id: 'holders', level: 'info', title: `Holders: only ${count}`, detail: `Spread is fine so far, but few people hold it.${who}` });
    else out.push({ id: 'holders', level: 'good', title: `Holders: spread out (${count})`, detail: `Pools, known staking contracts and tokens locked for a long time are not counted as people.${who}` });
  }
  const clean = checked.map((h) => locks[h.address]).filter((l) => l.ok);
  const soon = clean.reduce((s, l) => s + (l.soon ?? 0n), 0n);
  const amountOf = (n) => `${formatAmount(n, info.decimals)} ${info.symbol ?? ''}`.trimEnd();
  // When the locks open: the first and the last end date, so one tiny long lock can't speak for the rest.
  const opens = (list) => {
    const first = list.map((l) => l.firstEndMs ?? 0n).reduce((a, b) => (b < a ? b : a));
    const last = list.map((l) => l.lastEndMs ?? 0n).reduce((a, b) => (b > a ? b : a));
    return day(first) === day(last) ? `The last of it unlocks on ${day(last)}.` : `The first of these locks ends on ${day(first)}, the last on ${day(last)}.`;
  };
  const longLocks = clean.filter((l) => l.locked > 0n);
  const soonWords = soon > 0n ? `${amountOf(soon)} more can leave within ${LONG_LOCK_DAYS} days, so it is not counted as locked.` : '';
  const lockWords = longLocks.length ? [`${amountOf(locked)} sit in Koinos Tools token locks for ${LONG_LOCK_DAYS} days or more (their code can't be changed and their owner can't take tokens early).`, opens(longLocks), soonWords].filter(Boolean).join(' ') : '';
  if (doubtful.length) {
    // Said plainly, and never credited: a lock we could not confirm is just another holder.
    const amount = doubtful.reduce((s, h) => s + BigInt(h.balance), 0n);
    const part = share(amount, total);
    const unread = doubtful.every((h) => locks[h.address].unread);
    const also = locked > 0n ? ` Besides that, ${lockWords}` : '';
    out.push(unread
      ? { id: 'locks', level: 'unknown', title: `Locks: a token lock with ${pct(part)} of the supply could not be checked`, detail: `Not every safety check could be made (the node may be busy, or the token can't answer one), so these tokens are not counted as locked.${also}` }
      : { id: 'locks', level: part >= 0.01 ? 'warn' : 'info', title: `Locks: ${pct(part)} of the supply is in a token lock we can't confirm`, detail: `It did not pass every safety check, so do not rely on these tokens being locked. They are counted as one holder's.${also}` });
  } else if (locked > 0n) out.push({ id: 'locks', level: 'good', title: `Locks: ${pct(share(locked, total))} of the supply is in a token lock for ${LONG_LOCK_DAYS} days or more`, detail: lockWords });
  else if (soon > 0n) out.push({ id: 'locks', level: 'info', title: `Locks: ${pct(share(soon, total))} of the supply is in a token lock that opens within ${LONG_LOCK_DAYS} days`, detail: `${amountOf(soon)} can leave soon, so it is not counted as locked. ${opens(clean.filter((l) => l.soon > 0n))}` });
  else out.push({ id: 'locks', level: 'ok', title: 'Locks: none found among the largest holders', detail: 'That is normal for many tokens. Locks matter most for a new token whose team holds a big share.' });
  const shared = (held?.shared ?? []).filter((x) => x.amount > 0n);
  if (shared.length) {
    const amount = shared.reduce((s, x) => s + x.amount, 0n);
    out.at(-1).detail += ` ${pct(share(amount, total))} of the supply sits in staking and lock contracts (${shared.map((x) => x.name).join(', ')}).`;
  }
  return out;
}

// Holders that are not one person: pools, locks, staking contracts and the token's own address.
const NOT_PEOPLE = Object.freeze(['pool', 'lock', 'staking', 'self']);

/**
 * Pools: depth on A Few Pools (first) and KoinDX. pools = [{ venue, tokens, reserves, address? }];
 * koinPerStable: KOIN per 1 stablecoin (raw ratio, both 8 decimals) or null.
 */
export function poolReason(token, pools, { koinPerStable = null, held = null, totalSupply = null } = {}) {
  if (token === KOIN) return { id: 'pools', level: 'good', title: 'Pools: KOIN is in every pool', detail: 'KOIN is the base coin of Koinos.' };
  if (!pools.length) return { id: 'pools', level: 'bad', title: 'Pools: none found', detail: 'There is no pool to sell it in against KOIN or a stablecoin, on A Few Pools or KoinDX. You may not be able to sell it.' };
  let koinSide = 0n;
  const venues = new Map([['afp', { koin: 0n, valued: 0, other: 0 }], ['koindx', { koin: 0n, valued: 0, other: 0 }]]);
  for (const p of pools) {
    const i = p.tokens[0] === token ? 1 : 0;
    const other = p.tokens[i];
    const reserve = p.reserves[i];
    let inKoin = null;
    if (other === KOIN) inKoin = reserve;
    else if (MAINNET.stables.includes(other) && koinPerStable) inKoin = (reserve * koinPerStable.num) / koinPerStable.den;
    const v = venues.get(p.venue) ?? venues.set(p.venue, { koin: 0n, valued: 0, other: 0 }).get(p.venue);
    if (inKoin !== null) {
      koinSide += inKoin;
      v.koin += inKoin;
      v.valued += 1;
    } else v.other += 1;
  }
  const lines = [];
  for (const [venue, v] of venues) {
    if (!v.valued && !v.other) continue;
    const name = venue === 'afp' ? 'A Few Pools' : 'KoinDX';
    const more = v.other ? `${v.valued ? ', plus ' : ''}${v.other} pool${v.other === 1 ? '' : 's'} against other tokens` : '';
    lines.push(v.valued
      ? `${name}: about ${koinText(v.koin)} KOIN on the other side${v.valued > 1 ? ` across ${v.valued} pools` : ''}${more}.`
      : `${name}: ${v.other} pool${v.other === 1 ? '' : 's'} against other tokens.`);
  }
  const impact = koinSide > 0n ? Number((10_000_000_000n * 10000n) / (koinSide + 10_000_000_000n)) / 10000 : 1;
  const inPools = held && totalSupply && BigInt(totalSupply) > 0n && held.pools > 0n ? ` ${pct(share(held.pools, BigInt(totalSupply)))} of the supply is in these pools.` : '';
  const detail = `${lines.join(' ')} Selling tokens worth 100 KOIN would move the price about ${pct(impact)}.${inPools}`;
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
  // A reason can set the best grade by itself (a launch token whose supply can't be confirmed).
  // Too little known AND something to warn about can't be a B either (audit AB-131): unread code or one-key upgrades
  // with powers and taxes unchecked is at most a C.
  if (['A', 'B'].includes(letter) && unchecked >= GRADING.uncheckedCap && reasons.some((r) => r.level === 'warn' || r.level === 'bad')) letter = 'C';
  // A reason with a cap (an unproven supply, the same rare code as a reported scam): the best grade it allows.
  const letters = GRADING.grades.map(([l]) => l);
  for (const { cap } of reasons) if (cap && letters.indexOf(letter) < letters.indexOf(cap)) letter = cap;
  const words = unchecked ? `${GRADE_WORDS[letter]} ${unchecked} check${unchecked === 1 ? '' : 's'} could not be made here, and cost${unchecked === 1 ? 's' : ''} nothing.` : GRADE_WORDS[letter];
  return { letter, score, words, unchecked };
}

// ---- reading ----

/** What each large holder is: a pool, a token lock, a staking contract, the token itself, another contract, or a wallet. */
// A holder with token lock code is a 'lock' only when checkLockHolder confirms it holds locked tokens. Its
// answers (how much, for how long) go in `locks` (pass an object to get them), for holderReasons.
export async function holderKinds(url, token, holders, { pools = [], venues = MAINNET, shared = [], options = {}, locks = {} } = {}) {
  const poolAddresses = new Set([venues.afp.contract, ...(venues.koindx.pairs ?? []), ...pools.map((p) => p.address).filter(Boolean)]);
  const sharedAddresses = new Set(shared.map((x) => x.address));
  const kinds = {};
  const codes = venues.lockCodes ?? LOCK_CODE;
  await mapLimit(holders, LIMITS.concurrency, async ({ address, balance = '0' }) => {
    if (address === token) kinds[address] = 'self';
    else if (poolAddresses.has(address)) kinds[address] = 'pool';
    else if (sharedAddresses.has(address)) kinds[address] = 'staking';
    else {
      try {
        const state = await readContractState(url, address, options);
        kinds[address] = state.exists ? 'contract' : 'wallet';
        if (state.exists && Object.hasOwn(codes, state.codeSha256)) {
          const lock = await checkLockHolder(url, { address, token, balance, state, codes, options });
          locks[address] = lock;
          if (lock.locked > 0n || lock.soon > 0n) kinds[address] = 'lock';
          else if (lock.staked) kinds[address] = 'staking'; // a clean lock contract's staking pools
        }
      } catch {
        kinds[address] = 'wallet';
      }
    }
  });
  return kinds;
}

/**
 * Every pool of `token`: A Few Pools first (its one contract, against each base), then KoinDX: every pair the
 * pairs file lists with this token (koindx-pairs.json), and its pair with KOIN through KoinDX's own lookup when
 * the file is missing or does not list it yet (a brand-new pair). Never throws: failures go in problems.
 */
export async function readPools(url, token, { venues = MAINNET, pairsFile = null, fetchFn = globalThis.fetch, timeoutMs = 15_000, limits = LIMITS } = {}) {
  const pools = [];
  const problems = [];
  const options = { fetchFn, timeoutMs };
  await mapLimit(venues.afp.bases.filter((b) => b !== token), LIMITS.concurrency, async (base) => {
    try {
      const p = await readAfpPool(url, [token, base], { contract: venues.afp.contract, ...options });
      if (p && p.reserves[0] > 0n && p.reserves[1] > 0n) pools.push({ ...p, address: p.contract });
    } catch (error) {
      problems.push(`A Few Pools pool with ${base}: ${String(error?.message ?? error).slice(0, 120)}`);
    }
  });
  // Bases first, in their own order (KOIN first), so the list reads the same every time.
  pools.sort((x, y) => venues.afp.bases.indexOf(x.tokens.find((t) => t !== token)) - venues.afp.bases.indexOf(y.tokens.find((t) => t !== token)));
  const call = quoteRpc([url], { fetchFn, timeoutMs });
  // KOIN is in hundreds of pairs, and its card needs none of them.
  const listed = token === KOIN ? [] : pairsWith(pairsFile, token);
  if (listed.length > limits.koindxPairs) problems.push(`KoinDX: ${listed.length} pairs hold this token; the first ${limits.koindxPairs} were read`);
  const koindx = [];
  await mapLimit(listed.slice(0, limits.koindxPairs), LIMITS.concurrency, async ({ pair, tokens }) => {
    try {
      // The list says the pair's two tokens (read from the pair itself when it was added; they never change).
      const p = await readKoindxReserves(call, pair, tokens);
      if (p.reserves[0] > 0n && p.reserves[1] > 0n) koindx.push(p);
    } catch (error) {
      problems.push(`KoinDX pair ${pair}: ${String(error?.message ?? error).slice(0, 120)}`);
    }
  });
  const withKoin = (p) => p.tokens.includes(KOIN);
  if (venues.koindx?.periphery && token !== KOIN && !listed.some((x) => x.tokens.includes(KOIN))) {
    for (const base of venues.koindx.bases) {
      if (base === token) continue;
      try {
        const v = await readKoindxPair(call, { periphery: venues.koindx.periphery, tokenA: token, tokenB: base, names: venues.koindx.names });
        if (v && v.reserveA > 0n && v.reserveB > 0n && !koindx.some((p) => p.address === v.address)) koindx.push({ venue: 'koindx', address: v.address, tokens: [v.tokenA, v.tokenB], reserves: [v.reserveA, v.reserveB] });
      } catch (error) {
        problems.push(`KoinDX pair with ${base}: ${String(error?.message ?? error).slice(0, 120)}`);
      }
    }
  }
  // KOIN pairs first, then the deepest.
  const mine = (p) => p.reserves[p.tokens[0] === token ? 0 : 1];
  koindx.sort((x, y) => Number(withKoin(y)) - Number(withKoin(x)) || (mine(y) > mine(x) ? 1 : mine(y) < mine(x) ? -1 : 0));
  return { pools: [...pools, ...koindx], problems };
}

/**
 * How much of the token sits in pools and in staking, lock and basket contracts, read straight from the chain
 * (so it is right even when the token's history is too long to read). A Few Pools keeps every pool in one contract,
 * so its balance there counts all of them. Returns { pools, shared: [{ address, name, amount }] } or null.
 */
export async function readHeld(url, token, pools, { venues = MAINNET, known = null, options = {} } = {}) {
  const shared = (known?.contracts ?? []).filter((c) => SHARED_KINDS.includes(c.kind) && c.address !== token);
  try {
    const afp = pools.some((p) => p.venue === 'afp') ? await readBalance(url, token, venues.afp.contract, options) : 0n;
    const koindx = pools.filter((p) => p.venue === 'koindx').reduce((s, p) => s + p.reserves[p.tokens[0] === token ? 0 : 1], 0n);
    const amounts = await mapLimit(shared, LIMITS.concurrency, async (c) => ({ address: c.address, name: c.name, amount: await readBalance(url, token, c.address, options).catch(() => 0n) }));
    return { pools: afp + koindx, shared: amounts };
  } catch {
    return null;
  }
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
  } catch (e) {
    if (e?.lostRead) throw new Error('The node did not answer for this token. Try again in a minute.'); // never a failing grade for a busy node
    const reasons = [{ id: 'code', level: 'bad', fail: true, title: 'Not a token', detail: 'This contract did not answer like a token (no total supply).' }];
    return { token, info: null, chainId, reasons, grade: grade(reasons), pools: [], swap: null, notes: knowledge.notes };
  }
  let launch = null;
  try {
    launch = await readLaunchToken(url, token, options);
  } catch {
    launch = null;
  }

  onProgress('Looking for every pool on A Few Pools and KoinDX…');
  const pairsFile = files.koindxPairs && validatePairs(files.koindxPairs).length === 0 && sameChainId(files.koindxPairs.chainId, chainId) ? files.koindxPairs : null;
  if (files.koindxPairs && !pairsFile && network === 'mainnet') knowledge.notes.push('The KoinDX pairs list could not be used (damaged, or for another chain), so only KoinDX pairs with KOIN were looked for.');
  const { pools, problems } = await readPools(url, token, { venues, pairsFile, fetchFn, timeoutMs, limits: lim });
  const ratio = await koinPerStable(url, venues, options);
  const held = await readHeld(url, token, pools, { venues, known: network === 'mainnet' ? checked.files.knownContracts : null, options });

  onProgress('Checking when it was last used…');
  // A system token (KOIN, VHP) is part of Koinos itself: no read needed.
  const activity = contract.state.system ? null : await readTokenActivity(url, token, options);

  onProgress('Reading who holds it…');
  let progress = null;
  try {
    progress = newProgress(token, chainId);
    await readMore(url, progress, { maxEntries: lim.historyEntries, until: Date.now() + lim.historyMs, options });
  } catch {
    progress = null;
  }

  const card = {
    token, info, chainId, network, pools, held,
    reasons: [
      reportedReason(knowledge, token, contract.audit),
      nameReason(knowledge.tokenList, token, info),
      codeReason(contract, launch),
      contract.state.system ? null : supplyReason(launch),
      changesReason(contract, launch),
      powersReason(contract, launch, { auditLoaded: Boolean(knowledge.audit), info, address: token }),
      taxReason(contract.state.system ? { isLaunchToken: false } : launch, contract.audit),
      poolReason(token, pools, { koinPerStable: ratio, held, totalSupply: info.totalSupply }),
    ].filter(Boolean),
    notes: [...knowledge.notes, ...problems.map((p) => `Could not read ${p}.`)],
  };
  // A system token has no taxes by design: don't take points for not reading them.
  if (contract.state.system) card.reasons.find((r) => r.id === 'taxes').level = 'ok';
  if (network !== 'mainnet') card.notes.push('This is a test chain: the grade only describes this chain.');
  // The holder history read so far: readEveryHolder() goes on from here (not part of the card's data).
  Object.defineProperty(card, 'history', { value: { progress, url, venues, options, activity, system: Boolean(contract.state.system) }, enumerable: false });
  await gradeHolders(card, lim);
  return card;
}

/** Holder reasons from the history read so far, then the grade and everything that follows from it. */
async function gradeHolders(card, lim = LIMITS) {
  const { progress, url, venues, options } = card.history;
  let summary = null;
  try {
    summary = progress ? summarize(progress, card.info, { top: lim.topHolders * 2 }) : null;
  } catch {
    summary = null;
  }
  const shared = card.held?.shared ?? [];
  const locks = {};
  const kinds = summary ? await holderKinds(url, card.token, summary.holders.slice(0, lim.topHolders * 2), { pools: card.pools, venues, shared, options, locks }) : {};
  const others = card.reasons.filter((r) => r.id !== 'holders' && r.id !== 'locks' && r.id !== 'activity');
  const at = others.findIndex((r) => r.id === 'pools');
  // Dead or alive (item 67): when it was last used, and how many accounts still hold it.
  const activity = card.history.system
    ? { id: 'activity', level: 'good', title: 'Activity: part of Koinos itself', detail: 'A system token is used in every block.' }
    : activityReason(card.history.activity, summary);
  others.splice(at < 0 ? others.length : at, 0, ...holderReasons(summary, kinds, card.info, card.held, locks), activity);
  card.reasons = others;
  const g = grade(card.reasons);
  card.grade = g;
  card.improve = improvements(card.reasons);
  card.holders = summary ? summary.holders.slice(0, lim.topHolders).map((h) => ({ ...h, kind: kinds[h.address] ?? 'wallet' })) : [];
  card.holdersComplete = Boolean(summary?.complete);
  card.historyLeft = summary ? Math.max(0, summary.historyTotal - summary.historyRead) : 0;
  // No buy button for a D or an F (UX fix 14): a plain warning instead. Nor on a test chain.
  card.swap = LOW_GRADES.includes(g.letter) || card.network !== 'mainnet' ? null : swapLink(card.token);
  card.warning = LOW_GRADES.includes(g.letter) ? LOW_GRADE_WARNING : '';
  return card;
}

/**
 * Reads the rest of a long token history (every holder), then grades the holders again. For the page's
 * "Read every holder" button: a token like UP has about 100,000 history entries, a few minutes of reading.
 * onProgress(read, total) after each page; stop with signal. Returns the same card, updated.
 */
export async function readEveryHolder(card, { onProgress = () => {}, signal, limits = {} } = {}) {
  const lim = { ...LIMITS, ...limits };
  const h = card.history;
  if (!h) throw new Error('This card has no holder history to go on with.');
  if (!h.progress) h.progress = newProgress(card.token, card.chainId);
  await readMore(h.url, h.progress, {
    signal,
    options: h.options,
    onProgress: (p) => onProgress(p.top === null ? 0 : p.top - p.hi + p.lo, p.top ?? 0),
  });
  return gradeHolders(card, lim);
}
