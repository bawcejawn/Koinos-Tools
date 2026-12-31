# DAO voting

Token holders vote yes, no or abstain on proposals. Votes count locked tokens. Page:
https://koinos-tools.pages.dev/dao-voting/

- ONE shared contract holds every community's DAO (Carl, 2026-12-08). It is uploaded once per chain; after that
  anyone makes a DAO in it with one cheap call (`create_dao`, about 1 KOIN of Mana, no upload). Each DAO gets
  the next number and its own rules, fixed for good when it is made: the token, how many tokens a
  wallet must hold to start a vote, the minimum turnout, how long votes last (1 to 90 days) and the share
  of yes needed (50% to 100% of yes + no).
- To vote, a holder locks tokens on a proposal. The vote counts exactly the tokens locked, so nobody can
  vote, move the tokens and vote again. The choice can change and more tokens can be added until the end.
- Taking tokens back before the end removes the vote. After the end the vote stays counted, and anyone
  may send a voter's locked tokens back to that voter.
- The DAO's creator gets no powers. No owner, no fee, and the code can never change. Tokens that keep a fee
  on transfers are refused.
- Every locked token is booked to one DAO, vote and voter, and only ever goes back to that voter. DAOs that use
  the same token share the contract's balance of it, but each transfer in and out is checked to the unit.
- A vote records a decision; it does not move any money by itself.
- Known limits (by design): tokens locked in the last block and taken back in the next keep their full weight;
  the proposal threshold counts tokens held, not locked; DAO names aren't unique (share a DAO by its number or
  link); tokens sent straight to the contract can never come out. See docs/mainnet-readiness.md.
- **The DAO's token is trusted for every DAO that uses it.** A token with an owner who can pause, freeze,
  blacklist or tax transfers can lock or shrink the withdrawals of every DAO on that token, because they all
  share the contract's balance of it. That includes our own launch-token template if its owner marks the DAO
  contract as a pool (sends out of it would then be taxed and refused as short). Anyone can make a DAO with any
  name and token, so the page shows each DAO's token address, its creator, and a warning for tokens off the
  verified list. On KOIN, keep a little KOIN unlocked to pay the Mana for taking the rest back.

## Files

| Path | What it is |
|---|---|
| `contract/assembly/DaoVoting.ts` | The shared contract (AssemblyScript, template `koinos-tools-dao-voting/3`; `/1` and `/2` never went to mainnet: `/3` adds the late-vote rules). |
| `contract/messages.js` | Its messages and methods, the single source. `node scripts/contract-codegen.js tools/dao-voting/contract` writes `assembly/index.ts`, `assembly/proto.ts`, `dao-voting.proto`, `dao-voting-abi.json` and `src/abi.js`. |
| `contract/wasm.sha256` | Fingerprint of the build. `npm run test:dao-voting` rebuilds the contract and checks it. |
| `src/dao.js` | Upload the shared contract, make a DAO, read DAOs and their votes, put them in plain words, build, check and send actions (browser and Node.js). |
| `test/` | Fast tests (`npm test`). |
| `e2e/dao-voting.e2e.js` | Everything on a real local chain, plus the page in a browser (`npm run test:dao-voting`, needs Docker). |
| `e2e/build-test-contracts.js` | Builds the TEST ONLY fast-clock copy and the attack contracts for the end-to-end test. |

## Build and test

```sh
npm run build:dao-contract   # pinned compiler
npm run test:dao-voting      # local chain in Docker + the page in Chromium
```

## Make a DAO

The page's "Make a new DAO" section makes a DAO inside the shared contract, signed and paid by your own wallet.
On mainnet the shared contract's address is in `DEPLOYMENTS.mainnet` (`src/dao.js`); until Carl uploads it, the
page offers the local test chain.

Uploading the shared contract (once per chain): the page's "Put the shared DAO contract on a new chain" section
uploads the published build from a NEW Kondor account (its address becomes the contract's). Your main
wallet pays the Mana (`payerSigner` in `deployDaoContract`), so the new account needs no KOIN. KOIN sent to it stays there for good.

## Read a vote from your own code

```js
import { Provider } from 'koilib';
import { readProposal } from './tools/dao-voting/src/dao.js';

const provider = new Provider(['https://api.koinos.io']);
const p = await readProposal({ provider, address: '1Dao...', dao: 1n, id: 1n });
console.log(p.title, p.yes, p.no, p.result);
```

Voting choices, tallies and events come from Carl's A Few Pools votes contract (commit 7e0ae68); the reentrancy lock and `authorize` follow the A Few Pools pool and
votes contracts. Carl released those parts under MIT for Koinos Tools.

Security (multisig review, 2026-12-05): the account that becomes the shared contract must never have sent a
transaction (a token allowance its key gave before the upload would survive sealing), and the page refuses to lock
votes in a contract whose address has an allowance on the DAO's token (`tools/allowances/src/sealed.js`). The contract accepts create_dao, propose,
vote and withdraw only as a direct call or from the person's own smart wallet, never from another contract
running in a transaction the person signed.
