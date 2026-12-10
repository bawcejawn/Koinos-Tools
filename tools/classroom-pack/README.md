# Classroom pack

A printable lesson plan so teachers can use the picture book to teach how online money works and how to spot scams, with the scam text quiz as a class game.
Page: https://bawcejawn.github.io/Koinos-Tools/classroom-pack/

## How it works

- `src/classroom-pack.js`: the three lessons (plan by the minute, talk questions, worksheet and answers), every link they make (`lessonLinks`) and a plain-text copy (`lessonText`).
- It reads nothing from a node, keeps nothing and sends nothing. Tests check that every tool a lesson opens is live, every word is in the glossary and every chapter is in the picture book.

## Tests

- `npm test`: the rules (`test/classroom-pack.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:classroom-pack` (Playwright's Chromium): the page in a real browser, with a pretend node that must never be called: the lessons, links, Copy as text and printing.
