# Why won't it send?

One page that checks the usual reasons a send fails or hangs: a send still waiting for a block, Mana held for it, not
enough Mana, KOIN busy as Mana, and the wallet itself.
Page: https://bawcejawn.github.io/Koinos-Tools/why-wont-it-send/

## How it works

- `src/why-wont-it-send.js`:
  - `readSendState(reader, address)`: KOIN balance, Mana, Mana held, the chain nonce and the waiting nonce, read only
    through the starter kit's client (`tools/kit/src/chain-read.js`).
  - `diagnose(state, { sendCost })`: plain findings and a verdict (`ok`, `waiting`, `blocked`).
- Koinos has no cancel for a waiting send: it goes into a block, or the node drops it (mempool default 120 seconds).
  The page's Watch button checks every 10 seconds until it is clear.
- It never signs or sends anything.

## Tests

- `npm test`: the reads and every verdict (`test/why-wont-it-send.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:why-wont-it-send` (Playwright's Chromium): a waiting send that clears while watching, low Mana, no node.
