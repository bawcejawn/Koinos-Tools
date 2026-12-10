// Classroom pack: every lesson adds up, and everything it points to exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOOK_CHAPTERS, BOOK_URL, LESSONS, lessonLinks, lessonText } from '../src/classroom-pack.js';
import { WORDS } from '../../glossary/src/glossary.js';
import { CHAPTERS } from '../../../site/book/chapters.js';

const registry = JSON.parse(readFileSync(new URL('../../../site/tools.json', import.meta.url), 'utf8'));
const live = new Set(registry.tools.filter((t) => t.status === 'live' && t.page).map((t) => t.page));

test('three lessons, numbered in order, each plan adds up to its minutes', () => {
  assert.equal(LESSONS.length, 3);
  LESSONS.forEach((l, i) => {
    assert.equal(l.number, i + 1);
    assert.equal(l.plan.reduce((sum, p) => sum + p.minutes, 0), l.minutes, l.id);
    assert.ok(l.goal.length > 20 && l.talk.length >= 2 && l.sheet.length >= 3, l.id);
    for (const s of l.sheet) assert.ok(s.q && s.a, l.id);
  });
  assert.equal(new Set(LESSONS.map((l) => l.id)).size, 3);
});

test('every tool a lesson opens is a live page, with only a mode or a section after it', () => {
  const tools = lessonLinks().filter((x) => x.kind === 'tool');
  assert.ok(tools.length >= 4);
  for (const t of tools) {
    assert.ok(live.has(t.id), `${t.id} is not a live page`);
    assert.match(t.href, /^\.\.\/[a-z0-9-]+\/(\?mode=[a-z]+|#[a-z-]+)?$/, t.href);
  }
  assert.ok(tools.some((t) => t.href === '../spot-the-fake/?mode=everyday'), 'lesson 2 opens the scam text quiz');
  const raffle = readFileSync(new URL('../../../site/raffle/index.html', import.meta.url), 'utf8');
  assert.match(raffle, /id="bracket"/, 'the #bracket section a lesson links to exists');
});

test('every word is in the glossary, and every chapter is in the picture book with the same title', () => {
  const words = new Set(WORDS.map((w) => w.id));
  for (const w of lessonLinks().filter((x) => x.kind === 'word')) assert.ok(words.has(w.id), w.id);
  const chapters = new Map(CHAPTERS.map((c) => [c.id, c.title]));
  for (const [id, title] of Object.entries(BOOK_CHAPTERS)) assert.equal(chapters.get(id), title, id);
  for (const l of LESSONS) for (const b of l.book) assert.ok(BOOK_CHAPTERS[b], `${l.id}: chapter ${b}`);
  assert.equal(BOOK_URL, 'https://sams-koinos-book.github.io/');
});

test('no crypto buying, no real sends, no keys asked for in any lesson', () => {
  const all = JSON.stringify(LESSONS);
  assert.doesNotMatch(all, /\b(buy|invest|profit|earn)\b/i);
  assert.doesNotMatch(all, /type (your|the) (key|secret words)|share your (key|words)/i);
  assert.match(all, /nothing is real/);
});

test('the plain-text copy has the plan, the questions and the worksheet, but not the answers', () => {
  const text = lessonText(LESSONS[1], { words: { phishing: 'Phishing' } });
  assert.match(text, /^Lesson 2: Spot the scam \(40 minutes\)/);
  assert.match(text, /Picture book: The Copycat \(https:\/\/sams-koinos-book\.github\.io\/\)/);
  assert.match(text, /Words: Phishing, look-alike, poisoning/);
  assert.match(text, /20 min, Class game: the scam text quiz:/);
  assert.match(text, /Talk about it:\n- /);
  assert.match(text, /Worksheet:\n1\. Name two warning signs/);
  assert.doesNotMatch(text, /Do not tap the link/, 'answers stay on the teacher\'s copy');
});
