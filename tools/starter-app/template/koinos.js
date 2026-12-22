// The small, plain helpers the app uses. No browser or wallet code here, so `npm test` checks every rule.

const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';

// Compared as bytes (audit AB-123): a node may spell the same id in base64 or base64url, padded or not.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function idBytes(text) {
  const s = String(text ?? '').trim().replace(/=+$/, '');
  if (!s || s.length % 4 === 1) return null;
  const out = [];
  let acc = 0;
  let bits = 0;
  for (const ch of s) {
    let v = B64.indexOf(ch);
    if (v < 0) v = ch === '+' || ch === '-' ? 62 : ch === '/' || ch === '_' ? 63 : -1;
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
      acc &= (1 << bits) - 1;
    }
  }
  return out;
}
const MAINNET_BYTES = idBytes(MAINNET_CHAIN_ID);
const isMainnetId = (id) => {
  const x = idBytes(id);
  return Boolean(x && x.length === MAINNET_BYTES.length && x.every((v, i) => v === MAINNET_BYTES[i]));
};

/** A whole number of the token's smallest units (as text) from what a person typed, like "2.5". Throws a plain Error. */
export function toUnits(text, decimals) {
  const s = String(text ?? '').trim();
  if (s === '') throw new Error('Type an amount first.');
  if (s.includes(',')) throw new Error('Use a dot for decimals and no commas, like 1234.5.');
  if (!/^\d{1,20}(\.\d+)?$/.test(s)) throw new Error('The amount must be a plain number, like 10 or 2.5.');
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) throw new Error(`At most ${decimals} decimals.`);
  const units = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
  if (units <= 0n) throw new Error('The amount must be more than 0.');
  if (units >= 2n ** 64n) throw new Error('That amount is too big.');
  return units.toString();
}

/** Smallest units (text or BigInt) as a plain number with the token's decimals, like "2.5". */
export function fromUnits(units, decimals) {
  const v = BigInt(units ?? 0);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const frac = (a % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${a / base}${frac ? `.${frac}` : ''}`;
}

/**
 * A checked Koinos address from what a person typed. isChecksumAddress: koilib's utils.isChecksumAddress
 * (it catches a typo). Throws a plain Error.
 */
export function checkAddress(text, isChecksumAddress) {
  const a = String(text ?? '').trim();
  if (!a) throw new Error('Paste the address to send to.');
  if (!ADDRESS.test(a)) throw new Error('That is not a Koinos address (they start with 1).');
  if (typeof isChecksumAddress === 'function' && !isChecksumAddress(a)) throw new Error('That address has a typo. Copy it again.');
  return a;
}

/** The Mana limit for one send: the account's Mana, but never more than maxKoin. Throws when there is none. */
export function rcLimitFor(accountRc, maxKoin = '1') {
  const rc = BigInt(accountRc ?? 0);
  if (rc <= 0n) throw new Error('This account has no Mana right now. Mana comes from holding KOIN and refills over time. Nothing was sent.');
  const max = BigInt(toUnits(maxKoin, 8));
  return (rc < max ? rc : max).toString();
}

/** Room for a Mana Station's own check, on top of what a call usually costs: 1.5 Mana. With less, the node says "insufficient rc". */
export const STATION_EXTRA = 150_000_000n;

/** The answer of a node call, or an error named TimeLimit after ms: a node that stops answering must not freeze the app. */
export async function withLimit(promise, ms = 15_000) {
  let timer;
  const limit = new Promise((_, no) => {
    timer = setTimeout(() => no(Object.assign(new Error('The node did not answer in time (timeout).'), { name: 'TimeLimit' })), ms);
  });
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** Is this the Koinos mainnet? chainId: the node's chain id. */
export const isMainnet = (chainId) => isMainnetId(chainId);

/** A link to swap one token for another on A Few Pools (the swap happens there, in the person's own wallet). */
export function swapLink(from, to) {
  const u = new URL('https://afewpools.com/swap.html');
  u.searchParams.set('from', from);
  u.searchParams.set('to', to);
  u.searchParams.set('ref', 'starter-app');
  return u.href;
}

/**
 * The transaction to send: our own prepared one with the wallet's signatures, only when the wallet signed exactly it.
 * The id is the hash of the header, which holds the hash of the operations, so the same id means nothing changed.
 * (Kondor may hand back its own encoding of the operations; we send ours.) Throws a plain Error otherwise.
 */
export function signedAsPrepared(prepared, signed) {
  const sigs = signed?.signatures;
  if (!prepared?.id || signed?.id !== prepared.id || !Array.isArray(sigs) || sigs.length === 0 || !sigs.every((x) => typeof x === 'string' && x)) {
    throw new Error('The wallet changed the transaction or did not sign it. Nothing was sent.');
  }
  return { ...JSON.parse(JSON.stringify(prepared)), signatures: [...sigs] };
}

/** One plain line for an error from a send. cancelled: true when the person pressed Cancel in the preview box. */
export function plainSendError(error, cancelled = false) {
  if (cancelled) return 'Cancelled. Nothing was signed or sent.';
  const m = String(error?.message ?? error ?? '');
  if (/Nothing was sent\.$/.test(m)) return m; // our own plain lines
  if (error?.wallet && /reject|denied|refused|closed|cancel/i.test(m)) return 'Your wallet said no. Nothing was sent.';
  let said = m; // the chain's own words, without its logs (they hold addresses)
  try { said = String(JSON.parse(m).error ?? m); } catch { /* plain text */ }
  if (/pending account resources|\bnonce\b/i.test(said)) return 'An earlier send from this account is still going through. Wait a minute, then try again. Nothing was sent.';
  if (/insufficient.*\b(rc|mana|resources)\b|\brc limit\b|exceeds.*\brc\b/i.test(said)) return 'Not enough Mana for this send. Wait a while for Mana to refill, then try again.';
  if (/insufficient|balance/i.test(said)) return 'Not enough coins for this send.';
  if (/fetch|network|timeout|timed out|connect/i.test(said)) return 'Could not reach the node. Check your internet, then try again.';
  return `It did not go through: ${m.slice(0, 200) || 'unknown error'}.`;
}
