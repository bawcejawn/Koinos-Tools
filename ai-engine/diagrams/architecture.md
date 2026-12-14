# Architecture — Koinos Tools

How the real system fits together on 2026-12-14. Preview this file in Cursor, or paste the diagram into https://mermaid.live.

```mermaid
flowchart TB
  Carl[Carl on Windows: PowerShell, Cursor, Claude Code]
  Visitor[A visitor in a browser]
  Kondor[Kondor wallet extension]
  Repo[GitHub bawcejawn/Koinos-Tools]
  Runner[Carl's PC runner]
  Hub[koinos-tools.pages.dev static site]
  Book[sams-koinos-book.pages.dev picture book]
  Pocket[pocket-signer.pages.dev]
  Nodes[Public Koinos nodes, read only from the browser]
  Local[Docker local test chain on a PC]
  Gitlab[GitLab backup copy of the git repo]

  Carl --> Repo
  Repo --> Gitlab
  Repo --> Runner
  Runner -->|tests pass, then upload| Hub
  Runner -->|book export only when Carl publishes it| Book
  Runner -->|Pocket Signer only when Carl approves a pin| Pocket
  Visitor --> Hub
  Visitor --> Book
  Visitor --> Pocket
  Hub -->|JSON-RPC reads| Nodes
  Hub -->|sign request, no key crosses| Kondor
  Hub -->|postMessage, key stays on the Pocket Signer site| Pocket
  Book -->|practice ledger stays in the browser| Book
  Book -->|optional real claim, guest key signs in the browser| Nodes
  Local -->|npm run test:* and full-check| Repo
```

## What each box does

- **Repo.** `site/` is the hub. `tools/` is the code. `site/tools.json` is the list the hub, the README and the tests share. There is no app server and no database.
- **Runner.** Publishes only a clean `main` after tests. It also refreshes chain data files (`docs/ops/data-refresh.md`). Agents do not run the publish.
- **Hub.** Reads public nodes in the visitor's browser. Signing uses Kondor or Pocket Signer (`site/assets/wallet.js`). Failed reads say the data did not load.
- **Book.** Own site, so the hub cannot read its guest wallet. Practice coins exist only in the browser. A real claim path is in `site/book/real.js`. Carl owns changes.
- **Pocket Signer.** Own site. The key stays in the page's session, plus a fingerprint lock and a password backup on that phone. The hub gets an address and signed transactions the person checked there. The key does not come to the hub.
- **Local chain.** `npm run chain` in `tools/local-chain/`. Every write test uses this, not mainnet.

## Contracts

Some contracts are already on mainnet (book reward tokens, the book Mana sponsor, escrow version 1). Several reviewed builds are not uploaded yet. The table with fingerprints is `docs/mainnet-readiness.md`. This diagram does not repeat addresses.

## Build loop for an agent

```mermaid
flowchart LR
  Plan[Plan at most 5 steps] --> Build[One step and a test]
  Build --> Test[npm test]
  Test --> Review[Reviewer subagent]
  Review --> PR[Small pull request]
  PR --> Carl[Carl merges]
```
