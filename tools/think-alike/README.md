# Think Alike

Ten quick picks between two pictures. Send it to a friend, and see how many picks match when they play. No wallet, no sign-up.
Page: https://koinos-tools.pages.dev/think-alike/

## How it works

- `src/questions.js`: 139 questions in a mix and four sets of their own (food, big dreams, silly, things couples argue about). **Add new questions and sets at
  the end only**, or links people already sent would show other questions.
- `src/think-alike.js`: the rules. Which ten questions a game has, what a link holds, the matches and the words at the end.
- `site/think-alike/play/`: the game, full screen, made with the shared parts in `site/assets/dare.js`
  ([how they work](../../docs/dare-games.md)). `site/think-alike/` is its tool page.
- Three links: none (you go first), one person's picks (you answer), and both people's picks (the result).
- No wallet, no node, no counter. The browser keeps the questions seen lately, which links were yours and your matches (an animal and
  a score, no names).
- `scripts/share-picture.js` draws `site/think-alike/share.png`, the picture a sent link shows.

## Tests

- `npm test`: the rules (`test/think-alike.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:think-alike` (Playwright's Chromium): the game in a real browser.
