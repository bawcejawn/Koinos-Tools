import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AFP_POOL_CONTRACT, KNOWN_FEEDS, TOKENS, findFeed } from '../src/sources.js';
import { assertAddress } from '../src/read.js';

const list = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));

test('every token matches the verified token list (address, symbol, decimals)', () => {
  for (const t of Object.values(TOKENS)) {
    const entry = list.tokens.find((x) => x.address === t.address);
    assert.ok(entry, `${t.symbol} is not in the token list`);
    assert.equal(entry.symbol, t.symbol);
    assert.equal(entry.decimals, t.decimals);
  }
});

test('known pools: unique ids, valid addresses, two different tokens, readable labels', () => {
  assert.ok(KNOWN_FEEDS.length >= 1);
  assert.equal(new Set(KNOWN_FEEDS.map((f) => f.id)).size, KNOWN_FEEDS.length);
  assertAddress(AFP_POOL_CONTRACT);
  for (const f of KNOWN_FEEDS) {
    assert.match(f.id, /^[a-z0-9-]+$/);
    assert.ok(['standard', 'a-few-pools'].includes(f.kind), f.id);
    assert.equal(f.network, 'mainnet');
    assertAddress(f.contract);
    assert.notEqual(f.base.address, f.quote.address);
    assert.equal(f.label, `${f.base.symbol} priced in ${f.quote.symbol} (A Few Pools)`);
    assert.ok(Object.isFrozen(f));
  }
  assert.equal(KNOWN_FEEDS[0].id, 'afp-koin-vusdt'); // the page's default and the developer example
  assert.equal(findFeed('afp-koin-vusdt').base.symbol, 'KOIN');
  assert.equal(findFeed('nope'), null);
});
