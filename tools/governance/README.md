# Governance tracker

What is being voted on in Koinos right now? Reads every proposal in the Governance system contract
(`19qj51eTbSFJYU7ZagudkpxPgNSzPMfdPX`) and says, in plain words, what each one would change, its stage,
its votes so far, whether it can still pass, and when each stage ends. Also shows which block producers
are voting yes in the newest blocks.

- **Page:** https://bawcejawn.github.io/Koinos-Tools/governance/
- **Alerts:** one [GitHub issue per proposal](https://github.com/bawcejawn/Koinos-Tools/issues?q=label%3Agovernance-proposal),
  opened when it appears, updated at each stage and closed when it ends (`.github/workflows/governance.yml`,
  every 6 hours, free). Watch the repo's issues to get an email. The closed issues are the history: the
  contract itself forgets finished proposals.
- **Code:** [`src/governance.js`](src/governance.js) (reader and rules, no dependencies, browser and Node.js),
  [`src/proto.js`](src/proto.js) (a small protobuf reader), [`src/cli.js`](src/cli.js) (`npm run governance` and
  the scheduled check).
- **Nodes:** the health board's checked list, [`site/health-board/nodes.json`](../../site/health-board/nodes.json);
  if one node fails, the next is used.

READ ONLY. It may call only `chain.get_head_info`, `chain.get_chain_id`, `block_store.get_blocks_by_height`
and `chain.read_contract` with the Governance contract's read-only entry points. Nothing is signed or sent.

## How Koinos governance works

From the official contract ([koinos-contracts-as](https://github.com/koinos/koinos-contracts-as/tree/master/contracts/governance),
MIT) and [docs.koinos.io](https://docs.koinos.io/overview/governance/):

| Stage | Length | What happens |
|---|---|---|
| In review (`pending`) | 201,600 blocks (about 1 week) | Anyone can read it. Submitting burned a fee of total KOIN supply / 1,000,000. |
| Voting (`active`) | 403,200 blocks (about 2 weeks) | Each block whose header lists the proposal (`approved_proposals`) is one yes vote. |
| Passed (`approved`) | 201,600 blocks (about 1 week) | It needed yes votes in 60% of the voting blocks (75% if it changes governance itself). |
| Applied | at the end | The contract runs its operations. It then deletes the proposal, as it does one that expired. |

Dates are estimates from the recent block rate. The stage lengths are worked out from each proposal's own
vote threshold, so a test build of the contract is read right too.

## Tests

- `npm test` runs the fast tests (`test/`): decoding checked against koilib with the contract's own ABI,
  every stage and outlook, failover, the issue plan, the page and workflow safety.
- `npm run test:governance` (needs Docker) runs the official governance contract on the local test chain,
  built with its 10-block test weeks ([`contract/`](contract/)): proposals are submitted, the kit's block
  producer votes on one, and the tracker follows each one to the end. Then the page in a real browser.
  The local chain kit can now add governance votes to the blocks it makes (`chain.approvedProposals`).
