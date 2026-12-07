import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { shuffledOptions } from '../site/book/quiz-order.js';
import { CHAPTERS } from '../site/book/chapters.js';

test('shuffling keeps exactly one right answer, and it is not always first', () => {
  const options = ['Type it in', 'Say no and leave', 'Send it to a friend'];
  let first = 0;
  for (let n = 0; n < 40; n += 1) {
    const order = shuffledOptions(options, 1, Math.random);
    assert.equal(order.filter((item) => item.correct).length, 1);
    assert.deepEqual(order.map((item) => item.text).sort(), [...options].sort());
    if (order[0].correct) first += 1;
  }
  assert.ok(first > 0 && first < 40, `right answer was first ${first} of 40 times`);
});

test('the story still stores a right answer, and a wrong tap shows the hint', () => {
  const quizzes = CHAPTERS.flatMap((chapter) => chapter.pages.filter((page) => page.quiz));
  assert.ok(quizzes.length >= 16);
  for (const page of quizzes) {
    const order = shuffledOptions(page.quiz.options, page.quiz.answer, () => 0);
    const right = order.find((item) => item.correct);
    assert.equal(right.text, page.quiz.options[page.quiz.answer]);
    assert.match(page.quiz.why, /\w/);
  }
  const book = readFileSync(new URL('../site/book/book.js', import.meta.url), 'utf8');
  assert.match(book, /Hint: \$\{page\.quiz\.why\}/);
});
