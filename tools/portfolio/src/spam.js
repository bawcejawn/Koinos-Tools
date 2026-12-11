// Spam token filter (item 141): junk tokens airdropped to a wallet, hidden from the portfolio and wallet history
// unless the person asks to see them. Fixed rules on public data only; nothing is read from the chain here.
//
// A token is junk only when it is NOT a verified token and at least one of these is true:
//   - it is on the site's checked scam reports;
//   - it copies the name of a real token (the token list's look-alike check);
//   - its name or symbol is a web address or a Telegram link (spam tokens use the name as an ad);
//   - its name or symbol uses bait words like "claim", "reward", "free" or "visit".
// The person can mark any hidden token "Not junk" (kept in this browser only, by token address).

export const NOT_SPAM_KEY = 'koinos-tools.not-spam';
export const LINKISH = /(https?:|www\.|t\.me\/|\b[a-z0-9-]{2,}\.(?:com|io|xyz|net|org|app|site|top|vip|cc|fun|live|gift)\b)/i;
export const BAIT = /\b(claim|claims|visit|reward|rewards|airdrop|bonus|free|gift|voucher|winner|prize|redeem)\b/i;
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';

/**
 * Why a token looks like junk: [{ id, text }] (empty when it doesn't).
 * token: { address, symbol, name, check (token-list checkToken), tier }. reports: Map of checked scam reports.
 */
export function spamReasons(token, { reports = new Map() } = {}) {
  if (!token?.address || token.address === KOIN) return [];
  if (token.tier === 'verified' || token.check?.status === 'verified') return [];
  const out = [];
  if (reports.has(token.address)) out.push({ id: 'reported', text: 'It is on our checked scam reports.' });
  if (token.check?.status === 'lookalike' || token.check?.status === 'known-lookalike') {
    const real = token.check.real ?? token.check.lookalike;
    out.push({ id: 'copy', text: `It copies the name of ${real?.symbol ?? 'a real token'}.` });
  }
  const words = `${token.symbol ?? ''} ${token.name ?? ''}`;
  if (LINKISH.test(words)) out.push({ id: 'link', text: 'Its name is a web address: spam tokens use their name as an ad for a scam site.' });
  if (BAIT.test(words)) out.push({ id: 'bait', text: 'Its name uses bait words like "claim", "reward" or "free".' });
  return out;
}

/** Splits rows into { shown, hidden }. Each row gets .spam (its reasons). notSpam: addresses the person kept. */
export function splitSpam(rows, { reports, notSpam = new Set() } = {}) {
  const shown = [];
  const hidden = [];
  for (const row of rows) {
    const spam = spamReasons(row, { reports });
    const out = { ...row, spam };
    (spam.length && !notSpam.has(row.address) ? hidden : shown).push(out);
  }
  return { shown, hidden };
}

/** The "Not junk" list from storage text (bad entries dropped, at most 200). */
export function readNotSpam(text) {
  try {
    const list = JSON.parse(text ?? '[]');
    return new Set((Array.isArray(list) ? list : []).filter((a) => typeof a === 'string' && /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a)).slice(0, 200));
  } catch {
    return new Set();
  }
}

export const writeNotSpam = (set) => JSON.stringify([...set].slice(0, 200));

/**
 * A wallet history entry that is only junk arriving: every coin move is IN, and every token moved is junk
 * (words = wallet history's describe() result). The person's own buys and sends are never hidden.
 */
export function isSpamItem(words, { reports, notSpam = new Set() } = {}) {
  const moves = words?.moves ?? [];
  if (!moves.length || words.failed) return false;
  return moves.every((m) => m.direction === 'in' && m.token?.address && !notSpam.has(m.token.address) && spamReasons(m.token, { reports }).length > 0);
}
