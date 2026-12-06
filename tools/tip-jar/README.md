# Tip jar

A one-line tip button for any website, stream page or README. A visitor taps it, picks an amount and
tips in their own wallet, after a preview. The button is a plain link: no script runs on your site.
Page: https://bawcejawn.github.io/Koinos-Tools/tip-jar/

## How it works

- `src/tip.js` (read only, no dependencies): checks a jar (`checkJar`, `readAmounts`), makes and reads its
  link (`jarLink`, `readJarLink`), makes the one-line button (`buttonSnippet`, everything escaped) and the
  Markdown line (`markdownSnippet`), and turns a picked amount into a fresh Pay me request (`tipRequest`,
  `tipPayLink`).
- Tips are paid on the Pay me links page (`tools/pay-links`), with its preview and checks. This tool
  builds no transaction.

## Use it in code

```js
import { buttonSnippet, checkJar, markdownSnippet } from './src/tip.js';

const jar = await checkJar({ to: '1YourAddress...', title: 'Buy me a coffee', amounts: '1, 5, 10' });
console.log(buttonSnippet(jar));
console.log(markdownSnippet(jar));
```

## Tests

- `npm test`: amounts, link round trips and damaged links, a fresh request per tip, the snippet escaped
  and script-free, and page safety checks.
- `npm run test:tip-jar` (Playwright's Chromium): the page in a real browser with a pretend node: make a
  button, paste the snippet into a test page and follow it, pick a tip and land on the right Pay me link.
