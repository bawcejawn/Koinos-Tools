// KOIN to dollars and back, for the two boxes on the price page. Plain numbers: a guide for people, never used to
// build a payment (those count in satoshi).

function amountOf(text) {
  const t = String(text ?? '').replace(/[\s,]/g, '');
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}

function convert(text, rate, digits) {
  const n = amountOf(text);
  if (n === null || !Number.isFinite(rate) || rate <= 0) return '';
  const out = n * rate;
  // cents for everyday amounts, more digits when it is under one
  return out > 0 && out < 1 ? String(Number(out.toPrecision(3))) : out.toFixed(digits);
}

/** "1000" KOIN at a dollar price, as text ("15.35"); "" for no amount or no price. */
export const toUsd = (koin, price) => convert(koin, price, 2);

/** Dollars to KOIN at a dollar price, as text; "" for no amount or no price. */
export const toKoin = (usd, price) => convert(usd, price ? 1 / price : null, 2);
