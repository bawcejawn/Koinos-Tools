// Partner links: every service is labelled honestly, and a partner link exists only with a real code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SERVICES, TIES, PARTNER_CODES, cardOf, cards } from '../src/partner-links.js';

test('every service has a label, a plain https link, and the words a card shows', () => {
  const ids = new Set();
  for (const c of cards()) {
    assert.ok(!ids.has(c.id), `${c.id} twice`);
    ids.add(c.id);
    assert.ok(TIES[c.tie], c.id);
    assert.equal(c.label, TIES[c.tie].label);
    assert.match(c.url, /^https:\/\//);
    assert.ok(c.name && c.icon && c.what && c.when, c.id);
    assert.ok(c.what.length <= 140 && c.when.length <= 100, c.id);
  }
});

test('A Few Pools first, with the Koinos Tools tag; our own sites say so', () => {
  assert.equal(SERVICES[0].id, 'a-few-pools');
  assert.match(cards()[0].url, /[?&]ref=tools/);
  for (const id of ['a-few-pools', 'knode-games']) assert.equal(cards().find((c) => c.id === id).tie, 'own');
});

test('a partner with no code is shown as recommended, paying nothing; with a code it says it may pay us', () => {
  assert.equal(PARTNER_CODES.koinly, null, 'no Koinly code yet: Carl adds it after joining');
  const koinly = SERVICES.find((s) => s.id === 'koinly');
  const plain = cardOf(koinly, {});
  assert.equal(plain.tie, 'recommended');
  assert.equal(plain.url, 'https://koinly.io/');
  const paid = cardOf(koinly, { koinly: 'abc_12' });
  assert.equal(paid.tie, 'partner');
  assert.equal(paid.url, 'https://koinly.io/?via=abc_12');
  assert.match(paid.label, /may pay Koinos Tools/);
});

test('odd codes and links are refused', () => {
  const koinly = SERVICES.find((s) => s.id === 'koinly');
  for (const code of ['a b', '"><x', 'x'.repeat(41), '']) assert.throws(() => cardOf(koinly, { koinly: code }), /odd partner code/);
  assert.throws(() => cardOf({ id: 'x', tie: 'own', url: 'http://x.com/' }), /plain https/);
  assert.throws(() => cardOf({ id: 'x', tie: 'own', url: 'javascript:alert(1)' }), /plain https/);
  assert.throws(() => cardOf({ id: 'x', tie: 'sponsor', url: 'https://x.com/' }), /no tie label/);
});
