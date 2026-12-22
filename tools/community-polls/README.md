# Community polls

A free poll for a community: the owner asks questions, and each wallet gives every question one thumbs up or
down. Page: https://koinos-tools.pages.dev/community-polls/

- One contract per community. Its owner (a wallet, or a smart wallet such as a 2-of-3 multisig) opens
  questions; nobody else can.
- Free except Mana: no fee, no tokens locked, and the contract never holds or moves tokens.
- A wallet signs its own vote and can change it or take it back at any time.
- Each question has a rule, fixed for good at its first vote: one wallet, one vote (mode 0), or the voter's
  balance of one token (mode 1). Mode 1 is advisory: the balance is read when the wallet votes, and anyone can
  `recount` a voter later. **Count everyone again** on the page (`src/recount.js`, `countAgain`) reads every voter's
  balance now, without a transaction, and refuses to answer when it did not find every vote. For a binding vote with locked tokens, use [DAO voting](../dao-voting/).
- The owner can hand the role over (offer, then the new wallet accepts).
- The code is sealed for good: nobody can change it, not even the owner or the poll address's own key. A newer
  version means a new poll.
- Set-up refuses an address that holds records from other code, and saves its transaction. `readPoll` finds that
  transaction on the chain and checks it (`proven`), so a poll the page accepts started with no votes.
- The first version (`koinos-tools-polls/1`) can't prove its set-up and could be changed by its owner and key
  together, so the page says its results are only as honest as whoever made it.

## Files

| Path | What it is |
|---|---|
| `contract/assembly/Polls.ts` | The contract (AssemblyScript, template `koinos-tools-polls/2`). |
| `contract/messages.js` | Its messages and methods, the single source. `node scripts/contract-codegen.js tools/community-polls/contract` writes `assembly/index.ts`, `assembly/proto.ts`, `community-polls.proto`, `community-polls-abi.json` and `src/abi.js`. |
| `contract/wasm.sha256` | Fingerprint of the build. `npm run test:community-polls` rebuilds the contract and checks it. |
| `src/polls.js` | Read a poll and its questions, put them in plain words, build, check and send actions (browser and Node.js). |
| `test/` | Fast tests (`npm test`). |
| `e2e/community-polls.e2e.js` | Everything on a real local chain, plus the page in a browser (`npm run test:community-polls`, needs Docker). |
| `e2e/build-test-contracts.js` | Builds the TEST ONLY attack contracts for the end-to-end test. |

## Build and test

```sh
npm run build:polls-contract   # pinned compiler
npm run test:community-polls   # local chain in Docker + the page in Chromium
```

## Make a poll

The page's "Make a new poll" section uploads the published build from a NEW Kondor account (its address becomes
the poll's) and sets its name and owner in the same transaction. The code is then sealed: that account's
key can do nothing more. Your main wallet pays the Mana
(`payerSigner` in `deployPoll`), so no KOIN has to go to the new account, where it would stay for good.

## Read a question from your own code

```js
import { Provider } from 'koilib';
import { readItem } from './tools/community-polls/src/polls.js';

const provider = new Provider(['https://api.koinos.io']);
const q = await readItem({ provider, address: '1Poll...', id: 1n });
console.log(q.question, q.up, q.down, q.voters);
```

Rebuilt for Koinos Tools from the design of Carl's A Few Pools Roadmap votes contract (two modes, rule fixed at the
first vote, recount, owner hand-over). The `initialize` check signed by the contract key is the
part Carl released under MIT for Koinos Tools; the direct-call check and reentrancy lock follow our DAO voting
contract. Research: [docs/research/a-few-pools-pieces.md](../../docs/research/a-few-pools-pieces.md).
