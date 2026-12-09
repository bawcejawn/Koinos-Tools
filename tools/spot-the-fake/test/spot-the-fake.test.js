// Spot the fake: rounds from the real token list files, every kind fair (exactly one real), same seed = same game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeRounds, tokenPairs, poisoned, lookalikeWord, lookalikeHost, seeded, daySeed, result, SITES, NAMES, ROUNDS } from '../src/spot-the-fake.js';

const root = new URL('../../../', import.meta.url);
const tokenList = JSON.parse(readFileSync(new URL('site/token-list/mainnet.json', root), 'utf8'));
const sameNames = JSON.parse(readFileSync(new URL('site/token-list/same-names.json', root), 'utf8'));

test('tokenPairs: real same-name tokens from the files, the verified one kept apart from its copies', () => {
  const pairs = tokenPairs(tokenList, sameNames);
  assert.ok(pairs.length >= 5, String(pairs.length));
  const verified = new Set(tokenList.tokens.map((t) => t.address));
  for (const p of pairs) {
    assert.ok(verified.has(p.real), p.real);
    assert.ok(p.copies.length > 0 && !p.copies.includes(p.real));
  }
  assert.deepEqual(tokenPairs(null, null), []);
});

test('makeRounds: ten rounds, every kind, exactly one real option each, the clue names the real one', () => {
  for (const seed of [1, 2, 3, 20261208, 9_999_999]) {
    const rounds = makeRounds({ tokenList, sameNames, seed });
    assert.equal(rounds.length, ROUNDS);
    assert.deepEqual([...new Set(rounds.map((r) => r.kind))].sort(), ['address', 'name', 'token', 'website']);
    for (const r of rounds) {
      assert.equal(r.options.length, 2);
      assert.equal(r.options.filter((o) => o.real).length, 1, r.clue);
      assert.notEqual(r.options[0].sub, r.options[1].sub);
      assert.ok(r.why.length > 20);
      const real = r.options.find((o) => o.real);
      if (r.kind === 'token' || r.kind === 'address') assert.ok(r.clue.includes(real.sub), r.clue);
      if (r.kind === 'website') assert.ok(SITES.some((s) => s.host === real.text));
    }
  }
});

test('the same seed gives the same game; another seed another; today has one seed', () => {
  assert.deepEqual(makeRounds({ tokenList, sameNames, seed: 42 }), makeRounds({ tokenList, sameNames, seed: 42 }));
  assert.notDeepEqual(makeRounds({ tokenList, sameNames, seed: 42 }), makeRounds({ tokenList, sameNames, seed: 43 }));
  assert.equal(daySeed(new Date('2026-12-08T23:59:00Z')), 20261208);
});

test('copies: poisoned address keeps the ends, words and sites change but stay close', () => {
  const r = seeded(7);
  for (const t of tokenList.tokens.slice(0, 20)) {
    const p = poisoned(t.address, r);
    assert.notEqual(p, t.address);
    assert.equal(p.length, t.address.length);
    assert.equal(p.slice(0, 5), t.address.slice(0, 5));
    assert.equal(p.slice(-5), t.address.slice(-5));
    assert.match(p, /^1[1-9A-HJ-NP-Za-km-z]+$/);
  }
  assert.throws(() => poisoned('nope', r), /not an address/);
  for (const n of NAMES) {
    const w = lookalikeWord(n, r);
    assert.notEqual(w, n);
    assert.ok(Math.abs(w.length - n.length) <= 1);
  }
  assert.equal(lookalikeWord('xyz', r), 'xyzs');
  for (const s of SITES) for (let i = 0; i < 20; i += 1) assert.notEqual(lookalikeHost(s.host, r), s.host);
});

test('every real site is one this repo already links as official (token list, or the book for Knode Games)', () => {
  const hosts = new Set(['knodegames.com'].filter((h) => readFileSync(new URL('site/book/chapters.js', root), 'utf8').includes(`https://${h}/`)));
  for (const t of tokenList.tokens) {
    for (const u of [t.website, ...(t.apps ?? []).map((a) => a.url)]) {
      try { hosts.add(new URL(u).hostname.replace(/^www\./, '')); } catch { /* not a link */ }
    }
  }
  for (const s of SITES) assert.ok(hosts.has(s.host), s.host);
});

test('no token list: a plain message, no game', () => {
  assert.throws(() => makeRounds({ tokenList: { tokens: [] }, sameNames }), /did not load/);
});

test('result: score, words and a share text with the day', () => {
  const r = result([true, true, false, true, true, true, true, true, true, true], { seed: 20261208 });
  assert.equal(r.right, 9);
  assert.match(r.words, /Sharp eyes/);
  assert.match(r.share, /^Spot the fake \(2026-12-08\): 9\/10\n🟩🟩🟥🟩/);
  assert.match(result([true], { seed: 5 }).share, /^Spot the fake: 1\/1/);
  assert.match(result(Array(10).fill(true)).words, /Perfect/);
  assert.match(result(Array(10).fill(false)).words, /try again/);
});
