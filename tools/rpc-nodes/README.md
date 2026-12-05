# Public node list with health checks

Which public Koinos API nodes work right now? This tool turns the health board's reviewed node list into
one small ranked file that any app can read, plus a read-only client that switches nodes when one fails.

- **Page:** part of the network health page, https://bawcejawn.github.io/Koinos-Tools/health-board/#public-list (one page for node checks, producers and this list, so they do not overlap)
- **Ranked file (for apps):** https://bawcejawn.github.io/Koinos-Tools/rpc-nodes/data/rpc-nodes.json, written
  every 30 minutes by the health board's free scheduled check (`.github/workflows/pages.yml`,
  `npm run health-board -- --rpc-out ...`). Format `koinos-rpc-nodes/1`: `chainId`, `checkedAt`, `order` (best
  first) and `nodes` with `status`, `usable`, `latencyMs`, `height`, `uptimeDay`, `uptimeTwoWeeks`.
- **Which nodes:** the same reviewed list the health board uses,
  [`site/health-board/nodes.json`](../../site/health-board/nodes.json). Not copied: one list for both.
  The page checks a new node and gives its owner the entry to send in by pull request.
- **Code:** [`src/rpc-nodes.js`](src/rpc-nodes.js) (no dependencies, browser and Node.js), [`src/cli.js`](src/cli.js)
  (`npm run rpc-nodes`).

## Using it in an app

```js
import { TimeoutProvider } from './tools/koilib-fixes/src/index.js';
import { loadNodes, createReadClient } from './tools/rpc-nodes/src/rpc-nodes.js';

const { urls } = await loadNodes();          // never empty: an old, broken or missing file means the known list
const provider = new TimeoutProvider(urls);  // a koilib Provider that moves to the next node, never sends twice

const client = createReadClient(urls); // or this small read-only client
await client.call('chain.get_head_info');
```

koilib's own `Provider` stops at the first failing node and has no time limit, so use `TimeoutProvider`.

Rules (ideas from A Few Pools `js/rpc-failover.js`, written fresh): every call has a time limit; a node is
left only when it fails (no answer, cannot connect, HTTP error, not JSON-RPC) and then rests for a minute;
an error answer is checked with the next node: if it says the same, it is the chain refusing and is returned (a node whose backend is broken is skipped); transactions and blocks
are never sent by the client, so nothing can be sent twice. Ranking: usable now (ok, then slow), then more
uptime over the last day, then faster. A file older than 3 hours is not trusted for the order.

## Prior art

No shared, checked list of public Koinos nodes was found (docs.koinos.io names none; the `koinos-rpc` npm
package and koilib take a list of addresses but do not check them). Known public nodes today:
`api.koinos.io` and `api.koinosblocks.com`.

## Tests

`npm test` covers ranking, file checks, the fallback, failover rules and the page's safety.
`npm run test:rpc-nodes` (needs Docker) runs the read client against a local chain plus a refused and a
silent node, the scheduled check writing the ranked file, and the page in a real browser.
