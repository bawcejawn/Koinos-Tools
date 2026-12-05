# DAO voting

Token holders vote yes, no or abstain on proposals. Votes count locked tokens. Page:
https://bawcejawn.github.io/Koinos-Tools/dao-voting/

- One contract per community, with rules fixed for good when it is made: the token, how many tokens a
  wallet must hold to start a vote, the minimum turnout, how long votes last (1 to 90 days) and the share
  of yes needed (50% to 100% of yes + no).
- To vote, a holder locks tokens on a proposal. The vote counts exactly the tokens locked, so nobody can
  vote, move the tokens and vote again. The choice can change and more tokens can be added until the end.
- Taking tokens back before the end removes the vote. After the end the vote stays counted, and anyone
  may send a voter's locked tokens back to that voter.
- No owner, no fee, and the code can never change. Tokens that keep a fee on transfers are refused.
- A vote records a decision; it does not move any money by itself.

## Files

| Path | What it is |
|---|---|
| `contract/assembly/DaoVoting.ts` | The contract (AssemblyScript, template `koinos-tools-dao-voting/1`). |
| `contract/messages.js` | Its messages and methods, the single source. `node scripts/contract-codegen.js tools/dao-voting/contract` writes `assembly/index.ts`, `assembly/proto.ts`, `dao-voting.proto`, `dao-voting-abi.json` and `src/abi.js`. |
| `contract/wasm.sha256` | Fingerprint of the build. CI rebuilds the contract and checks it. |
| `src/dao.js` | Read a DAO and its votes, put them in plain words, build, check and send actions (browser and Node.js). |
| `test/` | Fast tests (`npm test`). |
| `e2e/dao-voting.e2e.js` | Everything on a real local chain, plus the page in a browser (`npm run test:dao-voting`, needs Docker). |
| `e2e/build-test-contracts.js` | Builds the TEST ONLY fast-clock copy and the attack contracts for the end-to-end test. |

## Build and test

```sh
npm run build:dao-contract   # pinned compiler
npm run test:dao-voting      # local chain in Docker + the page in Chromium
```

## Make a DAO

The page's "Make a new DAO" section uploads the published build from a NEW Kondor account (its address
becomes the DAO's) and sets the rules in the same transaction. The KOIN that account holds for Mana stays
there for good. On mainnet, whoever runs the community does this from their own wallet.

## Read a vote from your own code

```js
import { Provider } from 'koilib';
import { readProposal } from './tools/dao-voting/src/dao.js';

const provider = new Provider(['https://api.koinos.io']);
const p = await readProposal({ provider, address: '1Dao...', id: 1n });
console.log(p.title, p.yes, p.no, p.result);
```

Voting choices, tallies, events and the one-time set up signed by the contract key come from Carl's A Few
Pools votes contract (commit 7e0ae68); the reentrancy lock and `authorize` follow the A Few Pools pool and
votes contracts. Carl released those parts under MIT for Koinos Tools.

Security (multisig review, 2026-12-05): the account that becomes the DAO must never have sent a transaction (a
token allowance its key gave before set-up would survive sealing), and the page refuses to lock votes in a DAO
whose address has an allowance on its token (`tools/allowances/src/sealed.js`). The contract accepts propose,
vote and withdraw only as a direct call or from the person's own smart wallet, never from another contract
running in a transaction the person signed.
