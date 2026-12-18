// "Address shared with <site>", remembered for this tab only (src/share-memory.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Signer } from 'koilib';
import { SHARE_KEY, forgetShare, rememberShare, sharedBefore } from '../src/share-memory.js';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}
const address = () => new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
const SITE = 'https://knodegames.com';

test('the same key with the same site counts as shared; another key or site does not', () => {
  const store = memoryStorage();
  const me = address();
  assert.equal(sharedBefore(SITE, me, store), false, 'nothing kept yet');
  assert.equal(rememberShare(SITE, me, store), true);
  assert.equal(sharedBefore(SITE, me, store), true);
  assert.equal(sharedBefore(SITE, address(), store), false, 'a different key still asks');
  assert.equal(sharedBefore('https://afewpools.com', me, store), false, 'another site still asks');
  assert.equal(sharedBefore('https://www.knodegames.com', me, store), false, 'exact site only');
  // only public data, under one name
  assert.deepEqual(Object.keys(store.dump()), [SHARE_KEY]);
  assert.deepEqual(JSON.parse(store.dump()[SHARE_KEY]), { v: 1, origin: SITE, address: me });
});

test('a new share replaces the old one, and forget wipes it', () => {
  const store = memoryStorage();
  const a = address();
  const b = address();
  rememberShare(SITE, a, store);
  rememberShare(SITE, b, store);
  assert.equal(sharedBefore(SITE, a, store), false);
  assert.equal(sharedBefore(SITE, b, store), true);
  forgetShare(store);
  assert.equal(sharedBefore(SITE, b, store), false);
  assert.deepEqual(store.dump(), {});
});

test('bad input stores nothing, and odd or planted data never counts as shared', () => {
  const store = memoryStorage();
  const me = address();
  assert.equal(rememberShare('javascript:alert(1)', me, store), false);
  assert.equal(rememberShare(SITE, 'not an address', store), false);
  const wif = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getPrivateKey('wif');
  assert.equal(rememberShare(SITE, wif, store), false, 'a key is never kept');
  assert.deepEqual(store.dump(), {});
  for (const planted of ['{', 'null', '[]', '{"v":2,"origin":"https://knodegames.com","address":"x"}', JSON.stringify({ v: 1, origin: SITE, address: me, extra: 1 }).replace('"v":1', '"v":"1"')]) {
    store.setItem(SHARE_KEY, planted);
    assert.equal(sharedBefore(SITE, me, store), false, planted);
  }
  assert.equal(sharedBefore(undefined, undefined, memoryStorage()), false);
});

test('storage that throws (turned off, full) is never fatal', () => {
  const broken = { getItem() { throw new Error('off'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('off'); } };
  assert.equal(rememberShare(SITE, address(), broken), false);
  assert.equal(sharedBefore(SITE, address(), broken), false);
  assert.doesNotThrow(() => forgetShare(broken));
});
