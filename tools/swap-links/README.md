# Swap links and swap box

Make a link that opens a ready-made swap on A Few Pools, or copy the snippet that puts the A Few Pools swap box
on your own website. Links only: nothing reads a chain or signs here; the swap happens on afewpools.com.

Page: <https://bawcejawn.github.io/Koinos-Tools/swap-links/>

## Use it from code

```js
import { swapLink, embedSnippet, linkSnippet } from './src/links.js'; // Node.js 22+ or a browser

swapLink({ from: 'KOIN', to: 'UP', amount: '10' });
// https://afewpools.com/swap.html?from=19GY...&to=17t9...&amount=10
embedSnippet({ from: 'KOIN', to: 'vUSDT', theme: 'light' }); // <iframe ...> for your site
```

Tokens are A Few Pools' official ones (`TOKENS`), given by symbol or address and always written as addresses.
`ref` (optional) names where a visitor came from, like `ref=book`.

## Tests

- `npm test`: every token is on the verified token list, amounts, links, escaping and the frame's sandbox.
- `npm run test:swap-links`: the page in a real browser; it checks the links and that nothing loads from
  afewpools.com until "Show the box here" is clicked (the test blocks the site).

Research: [docs/research/a-few-pools-pieces.md](../../docs/research/a-few-pools-pieces.md#item-50-swap-links-and-swap-box).
