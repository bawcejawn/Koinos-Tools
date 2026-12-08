import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const doc = readFileSync(new URL('../docs/mainnet-readiness.md', import.meta.url), 'utf8');
const row = (label) => doc.split('\n').find((line) => line.startsWith(`| ${label}`));

test('FLOUR and the Mana sponsor are set up, not waiting on Carl to upload them', () => {
  const flour = row('Book taxed token FLOUR');
  const sponsor = row('Book Mana sponsor');
  assert.match(flour, /set up and funded on mainnet/);
  assert.match(sponsor, /set up and funded on mainnet/);
  assert.doesNotMatch(flour, /Carl's set-up/);
  assert.doesNotMatch(sponsor, /Carl's set-up/);
  assert.match(flour, /Do not edit the sealed token/);
  assert.match(sponsor, /1\.0 KOIN of Mana per claim/);
  assert.match(doc, /Already set up \(2026-12-07\)/);
  assert.doesNotMatch(doc, /Set them up on the book set-up page/);
});
