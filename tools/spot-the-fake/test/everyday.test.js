import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVERYDAY_ROUNDS, MESSAGES, everydayResult, makeEverydayRounds } from '../src/everyday.js';

test('every message is made up, short, and says why', () => {
  assert.ok(MESSAGES.length >= 16);
  assert.ok(MESSAGES.filter((m) => !m.scam).length >= 4, 'enough real ones to mix in');
  for (const m of MESSAGES) {
    assert.ok(['text', 'email', 'dm'].includes(m.channel), m.from);
    assert.ok(m.body.length >= 30 && m.body.length <= 220, m.body);
    assert.ok(m.sign.length > 5 && m.why.length > 40, m.from);
    assert.equal(typeof m.scam, 'boolean');
    assert.doesNotMatch(m.body + m.from, /https?:\/\/|www\./, 'links are shown as bare text, never as a web address to open');
  }
  // No real company is named: senders are plain words, numbers from the fiction ranges, or made-up handles.
  const brands = /\b(amazon|paypal|apple|google|microsoft|netflix|fedex|ups|usps|dhl|royal mail|irs|hmrc|chase|wells fargo|coinbase|binance|metamask|kondor|whatsapp|facebook|instagram)\b/i;
  for (const m of MESSAGES) assert.doesNotMatch(`${m.from} ${m.body}`, brands, m.from);
  const ids = new Set(MESSAGES.map((m) => m.body));
  assert.equal(ids.size, MESSAGES.length, 'no message twice');
});

test('phone numbers in the messages are from the ranges set aside for fiction', () => {
  for (const m of MESSAGES) {
    const text = `${m.from} ${m.body}`;
    for (const n of text.match(/\+?\d[\d ()-]{7,}\d/g) ?? []) {
      assert.match(n, /^(\+1 \(555\) 01\d-\d{4}|555-01\d\d|\+44 7700 900\d{3})$/, `${n} is not a fiction number`);
    }
  }
});

test('ten rounds: no repeats, 2 to 4 real ones, same seed same rounds', () => {
  for (const seed of [1, 2, 3, 20261210, 9_999_999]) {
    const rounds = makeEverydayRounds({ seed });
    assert.equal(rounds.length, EVERYDAY_ROUNDS);
    assert.equal(new Set(rounds.map((r) => r.message.body)).size, 10);
    const real = rounds.filter((r) => r.options[1].real).length;
    assert.ok(real >= 2 && real <= 4, `seed ${seed}: ${real} real`);
    for (const r of rounds) {
      assert.equal(r.options.filter((o) => o.real).length, 1, 'exactly one right answer');
      assert.match(r.clue, /Scam or real\?$/);
      assert.ok(r.why.length > 40);
    }
    assert.deepEqual(makeEverydayRounds({ seed }), rounds);
  }
  assert.notDeepEqual(makeEverydayRounds({ seed: 1 }).map((r) => r.message.body), makeEverydayRounds({ seed: 2 }).map((r) => r.message.body));
});

test('the share line names the quiz and the day, and links the everyday edition', () => {
  const r = everydayResult([true, true, false, true, true, true, true, true, true, true], { seed: 20261210 });
  assert.equal(r.right, 9);
  assert.match(r.share, /^Scam text quiz \(2026-12-10\): 9\/10\n🟩🟩🟥🟩{7}\nhttps:\/\/bawcejawn\.github\.io\/Koinos-Tools\/spot-the-fake\/\?mode=everyday$/u);
  assert.match(everydayResult(Array(10).fill(true)).words, /Perfect/);
  assert.doesNotMatch(everydayResult([true], { seed: 42 }).share, /\(/, 'a random ten has no date');
});
