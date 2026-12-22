// Look-alikes from the whole chain (roadmap item 63). Browser-safe: no network, no Node modules.
//
// The token list only knows the tokens someone checked. Chain memory knows every token ever put on Koinos
// mainnet. From it we build site/token-list/same-names.json: every name (read the way people read it, see
// look()) that two or more tokens share, and every token that borrows the name of a famous coin from another
// chain. checkToken() uses it when the list carries it as `list.sameNames`, so every page that checks a token
// (wallet scanner, report card, portfolio, history, airdrop audit, token list page) warns about it.

import { KOINOS_ADDRESS, look, reading, readsLike, tierOf } from './token-list.js';

export const SAME_NAMES_STANDARD = 'koinos-same-names/1';
const LP_SYMBOL = 'KOINDX-LP'; // one per KoinDX pair, the same name on purpose

// Famous coins that live on other chains. A Koinos token with one of these names is not that coin. Where
// a bridged version is verified on Koinos (vETH, vUSDT, vUSDC from the Vortex bridge), we point to it.
export const FAMOUS = Object.freeze({
  btc: { name: 'Bitcoin', bridged: null },
  wbtc: { name: 'Wrapped Bitcoin', bridged: null },
  eth: { name: 'Ether', bridged: 'veth' },
  weth: { name: 'Wrapped Ether', bridged: 'veth' },
  usdt: { name: 'Tether (USDT)', bridged: 'vusdt' },
  usdc: { name: 'USD Coin (USDC)', bridged: 'vusdc' },
  dai: { name: 'Dai', bridged: null },
  sol: { name: 'Solana', bridged: null },
  bnb: { name: 'BNB', bridged: null },
  xrp: { name: 'XRP', bridged: null },
  doge: { name: 'Dogecoin', bridged: null },
  ada: { name: 'Cardano', bridged: null },
  trx: { name: 'TRON', bridged: null },
  ton: { name: 'Toncoin', bridged: null },
});

/**
 * The group a symbol belongs to: the same look(), or, for a verified or famous name, one that a person could read as it
 * ("KO|N", "B₮C"). Two unknown names are never put together on signs alone.
 */
export function sameNameGroup(names, symbol) {
  const { key } = reading(symbol);
  return (key ? names.find((n) => n.look === key) : null) ?? names.find((n) => (n.verified || n.famous) && readsLike(symbol, n.look)) ?? null;
}

/** Builds the same-names file from a chain memory index and the token list. */
export function buildSameNames(index, list) {
  const verified = new Map(list.tokens.filter((t) => tierOf(t) === 'verified' && (t.chain ?? 'koinos') === 'koinos').map((t) => [t.address, t]));
  const groups = new Map();
  const guarded = [...new Set([...verified.values()].map((t) => look(t.symbol)).concat(Object.keys(FAMOUS)))];
  for (const c of index.contracts) {
    if (!c.token || c.token.symbol === LP_SYMBOL) continue;
    const plain = look(c.token.symbol);
    const key = guarded.includes(plain) ? plain : guarded.find((k) => readsLike(c.token.symbol, k)) ?? plain;
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const names = [];
  for (const [key, tokens] of groups) {
    if (tokens.length < 2 && !FAMOUS[key]) continue;
    const real = tokens.find((c) => verified.has(c.address));
    names.push({
      look: key,
      symbols: [...new Set(tokens.map((c) => c.token.symbol))].slice(0, 10),
      count: tokens.length,
      verified: real?.address ?? null,
      ...(FAMOUS[key] ? { famous: FAMOUS[key].name } : {}),
      tokens: tokens.sort((a, b) => a.firstUpload.height - b.firstUpload.height).map((c) => c.address),
    });
  }
  names.sort((a, b) => b.count - a.count || a.look.localeCompare(b.look));
  return { standard: SAME_NAMES_STANDARD, chainId: index.chainId, scannedTo: index.scannedTo, names };
}

/** Problems with a same-names file (empty = fine). */
export function validateSameNames(file) {
  if (file?.standard !== SAME_NAMES_STANDARD) return ['not a koinos-same-names/1 file'];
  if (!Array.isArray(file.names)) return ['no names list'];
  const errors = [];
  file.names.forEach((n, i) => {
    if (typeof n?.look !== 'string' || !/^[a-z0-9]{1,40}$/.test(n.look)) errors.push(`names[${i}]: bad look`);
    else if (!Array.isArray(n.tokens) || n.tokens.length < 1 || n.tokens.some((a) => !KOINOS_ADDRESS.test(String(a)))) errors.push(`names[${i}]: bad tokens`);
    else if (n.count !== n.tokens.length) errors.push(`names[${i}]: count does not match`);
    else if (n.verified !== null && !n.tokens.includes(n.verified)) errors.push(`names[${i}]: verified is not one of its tokens`);
    else if (n.famous !== undefined && FAMOUS[n.look]?.name !== n.famous) errors.push(`names[${i}]: unknown famous name`);
  });
  return errors;
}

/**
 * What the whole chain says about one token's name. Returns null when there is nothing to say, else
 * { group, famous, bridged (verified token entry or null), warnings[] }.
 */
export function sameNameCheck(list, address, symbol) {
  const file = list?.sameNames;
  if (!file || symbol === undefined || symbol === null) return null;
  const known = sameNameGroup(file.names, symbol);
  // A famous name nobody had used on Koinos when the chain was scanned (a new "USDC") is still not that coin.
  const famousKey = known ? null : Object.keys(FAMOUS).find((k) => readsLike(symbol, k));
  const group = known ?? (famousKey ? { look: famousKey, symbols: [String(symbol)], count: 0, verified: null, famous: FAMOUS[famousKey].name, tokens: [] } : null);
  if (!group) return null;
  const warnings = [];
  const others = group.tokens.filter((a) => a !== address).length;
  if (others > 0) {
    const verifiedSymbol = group.verified ? list.tokens.find((t) => t.address === group.verified)?.symbol : null;
    warnings.push(`${others} other token${others === 1 ? '' : 's'} on Koinos also call${others === 1 ? 's itself' : ' themselves'} ${symbol}. ${group.verified === address ? 'This one is the verified one.'
      : group.verified ? `Only the one at ${group.verified} is the verified ${verifiedSymbol ?? symbol}.` : 'None of them is on our verified list.'} Trust the address, never the name.`);
  }
  const famous = FAMOUS[group.look] ?? null;
  let bridged = null;
  if (famous && group.verified !== address) {
    bridged = famous.bridged ? list.tokens.find((t) => tierOf(t) === 'verified' && look(t.symbol) === famous.bridged) ?? null : null;
    warnings.push(`${symbol} is the name of ${famous.name}, a coin on another chain. A Koinos token called ${symbol} is not ${famous.name}${bridged ? `; the bridged one on Koinos is ${bridged.symbol} (${bridged.address})` : ''}.`);
  }
  return warnings.length ? { group, famous: famous?.name ?? null, bridged, warnings } : null;
}
