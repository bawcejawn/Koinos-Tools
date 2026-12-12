// Plain-word glossary: the word list stays short, plain and linked to live tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOPICS, WORDS, checkWords, findWords, wordById } from '../src/glossary.js';

const tools = JSON.parse(readFileSync(new URL('../../../site/tools.json', import.meta.url), 'utf8')).tools;
const live = new Set(tools.filter((t) => t.status === 'live' && t.page).map((t) => t.page));

test('every word is valid: one picture, 6 to 30 words, a known topic, and "See it" goes to a live tool', () => {
  assert.deepEqual(checkWords(WORDS, live), []);
  assert.ok(WORDS.length >= 40, `${WORDS.length} words`);
  for (const id of Object.keys(TOPICS)) assert.ok(WORDS.some((w) => w.topic === id), `topic ${id} has words`);
});

test('the words the roadmap promised are there', () => {
  for (const id of ['mana', 'vhp', 'burn', 'authority', 'allowance', 'koin', 'seed-phrase', 'private-key']) assert.ok(wordById(id), id);
});

test('checkWords catches each kind of mistake', () => {
  const ok = { id: 'ok', word: 'Okay', pic: '👍', topic: 'basics', says: 'A word that is fine in every single way.' };
  assert.deepEqual(checkWords([ok]), []);
  assert.match(checkWords([ok, ok]).join(), /id twice/);
  assert.match(checkWords([ok, { ...ok, id: 'ok2' }]).join(), /word twice/);
  assert.match(checkWords([{ ...ok, id: 'Bad Id' }]).join(), /bad id/);
  assert.match(checkWords([{ ...ok, topic: 'cats' }]).join(), /unknown topic/);
  assert.match(checkWords([{ ...ok, pic: '' }]).join(), /picture/);
  assert.match(checkWords([{ ...ok, says: 'Too short.' }]).join(), /2 words/);
  assert.match(checkWords([{ ...ok, says: `${'word '.repeat(31)}end.` }]).join(), /32 words/);
  assert.match(checkWords([{ ...ok, says: 'A sentence that never really ends at all' }]).join(), /end the sentence/);
  assert.match(checkWords([{ ...ok, tool: '../evil' }]).join(), /bad tool/);
  assert.match(checkWords([{ ...ok, tool: 'not-built' }], new Set(['x'])).join(), /not a live page/);
});

test('findWords: exact names first, then other names, then meanings; topics filter', () => {
  assert.equal(findWords('mana')[0].id, 'mana');
  assert.equal(findWords('RC')[0].id, 'mana', 'another name finds it');
  assert.equal(findWords('approval')[0].id, 'allowance');
  assert.equal(findWords('  VHP ')[0].id, 'vhp');
  assert.ok(findWords('refills').some((w) => w.id === 'mana'), 'words in the meaning count too');
  assert.deepEqual(findWords('zzzz'), []);
  const all = findWords('');
  assert.equal(all.length, WORDS.length);
  assert.deepEqual(all.map((w) => w.word), [...all.map((w) => w.word)].sort((a, b) => a.localeCompare(b)));
  assert.ok(findWords('', { topic: 'safety' }).every((w) => w.topic === 'safety'));
  assert.deepEqual(findWords('mana', { topic: 'safety' }), []);
  assert.equal(wordById('nope'), null);
});

test('kid-safe, calm words: no money hype', () => {
  for (const w of WORDS) assert.doesNotMatch(`${w.word} ${w.says}`, /\b(earn|profit|moon|guaranteed|get rich|invest)\b/i, w.id);
});

test('linkWords: other words in a sentence become links, the first time each, never the word itself', async () => {
  const { linkWords } = await import('../src/glossary.js');
  const words = [
    { id: 'mana', word: 'Mana' }, { id: 'koin', word: 'KOIN' }, { id: 'vhp', word: 'VHP', also: ['Virtual Hash Power'] },
  ];
  assert.deepEqual(linkWords('You need KOIN for Mana. KOIN again, and VHP.', 'mana', words),
    ['You need ', { id: 'koin', text: 'KOIN' }, ' for Mana. KOIN again, and ', { id: 'vhp', text: 'VHP' }, '.']);
  assert.deepEqual(linkWords('Mananana and koins', 'x', words), ['Mananana and koins'], 'whole words only');
  assert.deepEqual(linkWords('', 'x', words), []);
  for (const w of (await import('../src/glossary.js')).WORDS) {
    const parts = linkWords(w.says, w.id);
    assert.equal(parts.map((p) => (typeof p === 'string' ? p : p.text)).join(''), w.says, `${w.id}: the text is unchanged`);
    assert.ok(parts.every((p) => typeof p === 'string' || p.id !== w.id));
  }
});
