# Plain-word glossary

Every Koinos word a beginner meets (Mana, VHP, burn, authority...), one sentence each with a picture.
Page: https://bawcejawn.github.io/Koinos-Tools/glossary/

## How it works

- `src/glossary.js`: the words (`WORDS`, in `TOPICS`), `checkWords` (the rules every word follows), `findWords` (search)
  and `wordById` (links like `glossary/#mana`).
- No chain reads and no network at all: the words come with the page.

## Tests

- `npm test`: the word rules and search (`test/glossary.test.js`), and the page's safety checks (`test/site.test.js`).
- `npm run test:glossary` (Playwright's Chromium): the page in a real browser: search, topics, "See it", links to one word.
