// Checks every pool in sources.js on Koinos mainnet: the pool exists, holds both tokens in the expected pair,
// has started its running totals, and the totals move forward with time. READ ONLY: no key, nothing is signed or
// sent. Run by .github/workflows/twap-price-mainnet.yml, or by hand:  npm run twap-price:check-mainnet
import { fileURLToPath } from 'node:url';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { KNOWN_FEEDS } from './sources.js';
import { priceOf, readerFor } from './read.js';
import { q64ToSignificant, twapQ64 } from './twap.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export const MAINNET_RPC = ['https://api.koinos.io'];
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';

// Checks one feed with two readings (the second after waitMs). Returns { ok, line }.
export async function checkFeed(provider, feed, { waitMs = 4000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const read = readerFor(feed.kind);
  try {
    const first = await read(provider, feed.contract, feed.base.address, feed.quote.address);
    if (first.time_s === '0') return { ok: false, line: `FAIL ${feed.label}: running totals not started (no trade since v2)` };
    await sleep(waitMs);
    const second = await read(provider, feed.contract, feed.base.address, feed.quote.address);
    if (BigInt(second.time_s) < BigInt(first.time_s)) return { ok: false, line: `FAIL ${feed.label}: clock went back` };
    let average = 'same block, no average';
    if (BigInt(second.time_s) > BigInt(first.time_s)) {
      const r = { ...twapQ64(first, second, { minWindowS: 1 }), end: second };
      average = `${q64ToSignificant(priceOf(r, feed.base.address).average, feed.base.decimals, feed.quote.decimals)} ${feed.quote.symbol}`;
    }
    const spot = priceOf({ a: 0n, b: 0n, end: second }, feed.base.address).spot;
    return { ok: true, line: `ok   ${feed.label}: now ${q64ToSignificant(spot, feed.base.decimals, feed.quote.decimals)} ${feed.quote.symbol}, average ${average}` };
  } catch (error) {
    return { ok: false, line: `FAIL ${feed.label}: ${error?.message ?? error}` };
  }
}

export async function checkAll(provider, feeds = KNOWN_FEEDS, options) {
  const chainId = await provider.getChainId();
  if (!isMainnetChainId(chainId)) throw new Error('the node is not Koinos mainnet');
  const results = await Promise.all(feeds.map((f) => checkFeed(provider, f, options)));
  return { ok: results.every((r) => r.ok), lines: results.map((r) => r.line) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { ok, lines } = await checkAll(new TimeoutProvider(MAINNET_RPC, { readMs: 15000 }));
  for (const line of lines) console.log(line);
  if (!ok) process.exitCode = 1;
}
