// The price impact warning (item 94): plain words before signing, and when to ask first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IMPACT, bestRoute, buildQuote, demoVenues, DEMO_TOKENS, priceWarning } from '../src/index.js';

test('priceWarning: ok under 1%, warn from 1%, stop (confirm first) from 5%, unknown when it cannot be worked out', () => {
  assert.deepEqual(priceWarning(0), { level: 'ok', bps: 0, confirm: false, text: 'Price impact: none worth noting.' });
  assert.equal(priceWarning(30).text, 'Price impact, fees included: 0.3%.');
  const warn = priceWarning(IMPACT.warnBps);
  assert.equal(warn.level, 'warn');
  assert.equal(warn.text, 'This swap moves the price 1%: you get 1% less than the current price, fees included. A smaller amount moves it less.');
  assert.equal(priceWarning(IMPACT.stopBps - 1).level, 'warn');
  const stop = priceWarning(1234);
  assert.deepEqual([stop.level, stop.confirm], ['stop', true]);
  assert.match(stop.text, /^This swap moves the price 12%: you get 12% less .* big loss, usually from a thin pool\. Try a smaller amount, or split it over time\.$/);
  assert.match(priceWarning(550).text, /moves the price 5\.5%/);
  for (const bad of [null, undefined, '', -1, Number.NaN, 'x']) assert.equal(priceWarning(bad).level, 'unknown', String(bad));
  assert.equal(priceWarning({ priceImpactBps: null }).confirm, false);
  assert.equal(priceWarning({ priceImpactBps: 2000 }).level, 'stop', 'a quote object works too');
});

test('priceWarning on real quotes: a small swap is fine, a huge one on the same pools asks first', () => {
  const venues = demoVenues();
  const [a, b] = DEMO_TOKENS;
  const small = bestRoute(venues, a.address, b.address, 10n ** BigInt(a.decimals));
  const huge = bestRoute(venues, a.address, b.address, 10n ** BigInt(a.decimals + 7));
  assert.notEqual(priceWarning(buildQuote(small, { tokenIn: a, tokenOut: b, network: 'demo' })).level, 'stop');
  const w = priceWarning(buildQuote(huge, { tokenIn: a, tokenOut: b, network: 'demo' }));
  assert.equal(w.level, 'stop');
  assert.equal(w.confirm, true);
});
