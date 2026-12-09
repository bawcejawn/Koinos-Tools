# Koinos trivia daily

Five quick questions about Koinos each day, the same five for everyone, each with a one-line why and its source.
Page: https://bawcejawn.github.io/Koinos-Tools/trivia-daily/

## How it works

- `src/trivia-daily.js`: the question bank (`QUESTIONS`), each with one right answer, three wrong ones, a why, and
  a source (a file in this repo or a public page). `dayQuestions(seed)` picks five and shuffles their answers;
  `daySeed()` is today's UTC date, so everyone gets the same five. `result()` makes the score and the share text.
- It reads nothing from a node, signs nothing, saves nothing. The seeded random source is shared with Spot the fake.
- Add a question at the end of `QUESTIONS` with a new id and a source that shows the fact; the tests check it.

## Tests

- `npm test`: the bank and the pick (`test/trivia-daily.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:trivia-daily` (Playwright's Chromium): the page in a real browser; every request outside the site is blocked.
