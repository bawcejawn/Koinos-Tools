# Bug bounty board

Projects post rewards for finding bugs in their contracts. The board checks live that the reward money is really there, and lists every payout with its transaction.
Page: https://koinos-tools.pages.dev/bug-bounty/

## How it works

- `src/bug-bounty.js`: reads the chain through the starter kit's read-only client (`tools/kit/src/chain-read.js`) and works out what the page shows.
- The list is `site/bug-bounty/bounties.json` (`koinos-bug-bounties/1`): project, contracts in scope, rewards per
  severity (critical, high, medium, low, in the token's smallest unit), the address holding the reward money, a private
  https contact, status, the GitLab issue and every payout with its transaction id. Bounties are posted as GitLab
  issues (`.gitlab/issue_templates/bug-bounty.md`) and added by hand after a check: `npm run bug-bounty -- check`.
- The page reads each open bounty's reward address balance (`balance_of`, read only) and says if it covers the top
  reward. We hold no money and run no escrow; a 2-of-3 multisig with someone outside the project is the advice.
- Bugs are never posted publicly: Report privately opens the project's own contact. It never signs or sends.

## Tests

- `npm test`: the rules (`test/bug-bounty.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:bug-bounty` (Playwright's Chromium): the page in a real browser, with a pretend node.
