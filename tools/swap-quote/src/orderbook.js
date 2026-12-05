// Order book quotes (for example Trade Koinos): what a market order would get by taking the
// resting orders, best price first. Written for this repo.
//
// Prices are whole numbers: quote_raw = base_raw * price / priceScale. On Trade Koinos the scale
// is 10^8; that was checked against a real trade between two 8-decimal tokens only, and the
// contract's own rounding and fees are not published. So order book quotes are always marked
// exact: false (an estimate) by the router, and wallets must not treat them as a promise.
//
// Book snapshot:
// { kind: 'orderbook', venue, address, marketId, base, quote, priceScale, minBaseAmount,
//   asks: [{ id, price, remaining }], bids: [{ id, price, remaining }] }   (BigInt numbers)

import { AmmError } from './amm.js';

const sortAsks = (list) => [...list].filter((o) => o.price > 0n && o.remaining > 0n).sort((a, b) => (a.price < b.price ? -1 : a.price > b.price ? 1 : 0));
const sortBids = (list) => [...list].filter((o) => o.price > 0n && o.remaining > 0n).sort((a, b) => (a.price > b.price ? -1 : a.price < b.price ? 1 : 0));

// Returns { tokenOut, amountOut, fills: [{ id, base, quote }], baseFilled }.
export function bookQuote(book, tokenIn, amount) {
  if (typeof amount !== 'bigint' || amount <= 0n) throw new AmmError('zero', 'the amount must be more than 0');
  const scale = book.priceScale;
  if (typeof scale !== 'bigint' || scale <= 0n) throw new AmmError('book', 'the order book has no price scale');
  const fills = [];
  let left = amount;
  let out = 0n;
  let baseFilled = 0n;
  let tokenOut;
  if (tokenIn === book.base) {
    // Selling base: take the highest bids first.
    tokenOut = book.quote;
    for (const order of sortBids(book.bids)) {
      if (left === 0n) break;
      const take = left < order.remaining ? left : order.remaining;
      const got = (take * order.price) / scale;
      // This bid would take tokens and pay nothing; later bids pay even less. Stop here.
      if (got === 0n) break;
      fills.push({ id: order.id, base: take, quote: got });
      out += got;
      baseFilled += take;
      left -= take;
    }
    if (left > 0n && fills.length === 0 && sortBids(book.bids).length) throw new AmmError('small', 'the amount is too small to get anything back');
    if (left > 0n) throw new AmmError('liquidity', 'not enough buy orders on the book for that amount');
  } else if (tokenIn === book.quote) {
    // Buying base: take the lowest asks first.
    tokenOut = book.base;
    let dust = false;
    for (const order of sortAsks(book.asks)) {
      if (left === 0n) break;
      const affordable = (left * scale) / order.price;
      const take = affordable < order.remaining ? affordable : order.remaining;
      if (take === 0n) {
        dust = true; // what is left cannot buy one more unit at this price
        break;
      }
      const cost = (take * order.price + scale - 1n) / scale;
      fills.push({ id: order.id, base: take, quote: cost });
      out += take;
      baseFilled += take;
      left -= cost;
      if (take < order.remaining) {
        dust = left > 0n; // the rest cannot buy one more unit here, and later orders cost more
        break;
      }
    }
    // Left over without being dust: the book ran out of sell orders.
    if (left > 0n && !dust) throw new AmmError('liquidity', 'not enough sell orders on the book for that amount');
  } else {
    throw new AmmError('token', 'this market does not trade that token');
  }
  if (out === 0n) throw new AmmError('small', 'the amount is too small to get anything back');
  if (book.minBaseAmount && baseFilled < book.minBaseAmount) throw new AmmError('small', 'below the market\'s smallest order size');
  return { tokenOut, amountOut: out, fills, baseFilled };
}

// The book after those fills (a new object).
export function bookAfter(book, fills) {
  const used = new Map(fills.map((f) => [f.id, f.base]));
  const cut = (list) => list
    .map((o) => (used.has(o.id) ? { ...o, remaining: o.remaining - used.get(o.id) } : o))
    .filter((o) => o.remaining > 0n);
  return { ...book, asks: cut(book.asks), bids: cut(book.bids) };
}

// Best price now as a fraction (raw tokenOut per raw tokenIn), or null with no orders on that side.
export function bookMid(book, tokenIn) {
  if (tokenIn === book.base) {
    const best = sortBids(book.bids)[0];
    return best ? { num: best.price, den: book.priceScale } : null;
  }
  const best = sortAsks(book.asks)[0];
  return best ? { num: book.priceScale, den: best.price } : null;
}
