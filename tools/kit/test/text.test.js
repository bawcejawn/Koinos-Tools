import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldLookAlikes, hasHiddenText, looksLikeAtName, plainText } from '../src/text.js';

test('AB-145: plainText removes every bidi, zero-width and blank character and turns controls into spaces', () => {
  assert.equal(plainText('Claim‮NIOK 0001‬ ⁧x⁩​'), 'Claim NIOK 0001 x');
  for (const ch of ['‮', '​', '⁦', '⁧', '⁨', '⁩', '؜', '᠎', '﻿', '­', 'ㅤ', '͏', '\u{E0041}', '⁤', 'ᅟ', '⠀']) {
    assert.equal(plainText(`ca${ch}rl`), 'ca rl', `U+${ch.codePointAt(0).toString(16)} left in`);
  }
  assert.equal(plainText(' a\n\tb c '), 'a b c');
  assert.equal(plainText('😀 Mom'), '😀 Mom');
  assert.equal(hasHiddenText('Mom'), false);
  assert.equal(hasHiddenText('M​om'), true);
});

test('AB-145: a display name that starts with "@" (any width, after hidden characters) reads as an @name', () => {
  for (const t of ['@carl', ' @carl', '​@carl', '＠carl', '﹫carl']) assert.equal(looksLikeAtName(t), true, t);
  for (const t of ['carl', 'carl@home', '']) assert.equal(looksLikeAtName(t), false, t);
});

test('AB-145: look-alike letters fold to plain a-z', () => {
  assert.equal(foldLookAlikes('Kоinos Tооls'), 'koinos tools');
  assert.equal(foldLookAlikes('Verífied'), 'verified');
  assert.equal(foldLookAlikes('KՕIN'.toLowerCase()), 'koin');
});
