// Plain-words helpers for pages: amounts in and out of raw units, and a route told as steps.
// Pure functions; the page shows their text with textContent only.

// A comma only groups thousands, and only before a dot (1,000.5). "0,5", "12,50" or "1.000,5" (the comma as the
// decimal mark, as on many phone keyboards) would read as a very different number, and "1,500" could mean 1500 or
// 1.5: all are refused, never guessed (audit AB-037).
export function parseAmount(text, decimals) {
  const typed = String(text ?? '').trim();
  if (typed.includes(',') && !/^[1-9]\d{0,2}(,\d{3})+\.\d+$/.test(typed)) throw new RangeError('use a dot for decimals, like 0.5, and leave out commas (type 1500, not 1,500)');
  const t = typed.replace(/,/g, '');
  if (!/^[0-9]{1,20}(\.[0-9]*)?$|^\.[0-9]+$/.test(t)) throw new RangeError('type an amount like 25 or 0.5');
  const [whole = '0', frac = ''] = t.split('.');
  if (frac.length > decimals) throw new RangeError(`this token has only ${decimals} decimal places`);
  const raw = BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
  if (raw === 0n) throw new RangeError('the amount must be more than 0');
  if (raw > 2n ** 64n - 1n) throw new RangeError('that amount is too large');
  return raw;
}

// Raw units to text, with up to `maxFraction` decimals (cut, not rounded up) and thousands commas.
export function formatAmount(raw, decimals, maxFraction = 6) {
  const v = BigInt(raw);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = (abs / base).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  let frac = (abs % base).toString().padStart(decimals, '0').slice(0, Math.min(decimals, maxFraction)).replace(/0+$/, '');
  if (!frac && abs > 0n && abs < base) {
    // a tiny amount: show its first digits instead of 0
    frac = (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  }
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

export function formatBps(bps) {
  if (bps === null || bps === undefined) return 'unknown';
  return `${(bps / 100).toFixed(2)}%`;
}

const VENUE_NAMES = {
  koindx: 'KoinDX',
  tradekoinos: 'Trade Koinos order book',
  'demo-dex-a': 'Demo DEX A',
  'demo-dex-b': 'Demo DEX B',
  'demo-book': 'Demo order book',
  'local-pool': 'Test pool',
};
export const venueName = (id) => VENUE_NAMES[id] || String(id).slice(0, 40);

// A router result told as plain steps. tokens: { address: { symbol, decimals } }.
export function describeRoutes(result, tokens) {
  const sym = (a) => tokens[a]?.symbol || '?';
  const amt = (raw, a) => `${formatAmount(raw, tokens[a]?.decimals ?? 8)} ${sym(a)}`;
  return result.routes.map((r) => {
    const share = result.amountIn > 0n ? Number((r.amountIn * 1000n) / result.amountIn) / 10 : 0;
    return {
      share,
      steps: r.legs.map((l) => `${amt(l.amountIn, l.tokenIn)} → ${amt(l.amountOut, l.tokenOut)} on ${venueName(l.venue.venue)}${l.exact ? '' : ' (estimate)'}`),
    };
  });
}
