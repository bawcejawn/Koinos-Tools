# Block producer and node health board

Is Koinos running well right now? Checks the public Koinos mainnet nodes and shows who has been
producing blocks, in plain words. No paid server: your browser does the checks, and a scheduled
GitHub Actions job checks every 30 minutes, keeps two weeks of history and opens an alert issue.

- **Page:** https://bawcejawn.github.io/Koinos-Tools/health-board/ (also shows the public node list from [tools/rpc-nodes](../rpc-nodes/))
- **Nodes checked:** [`site/health-board/nodes.json`](../../site/health-board/nodes.json). Add a public
  node by pull request (https only, with a link where its operator says it is public).
- **Code:** [`src/health.js`](src/health.js) (checks, no dependencies, browser and Node.js),
  [`src/history.js`](src/history.js) (history and alert rules), [`src/cli.js`](src/cli.js) (the scheduled check).

READ ONLY. It may call only `chain.get_head_info`, `chain.get_chain_id` and
`block_store.get_blocks_by_height`. Nothing is signed or sent.

## What counts as a problem

| Status | Rule |
|---|---|
| Not answering (`down`) | no usable answer within 10 seconds |
| Wrong chain | its chain id is not Koinos mainnet |
| Stuck (`stale`) | its newest block is more than 90 seconds old |
| Behind | more than 20 blocks behind the best node |
| Slow | answers, but takes more than 3 seconds (still counts as up) |

Network alerts: no node answers (critical), every node is stuck (critical), one producer made more
than half of the last blocks (at least 100 blocks looked at). On the page you can also watch your own
producer address: you are warned when it made none of the recent blocks.

## The scheduled check (free, on GitHub)

`.github/workflows/pages.yml` runs every 30 minutes (GitHub may run it late or skip a run; the page
shows the data's age). It:

1. reads the history the site published last time (`data/history.json`),
2. runs `npm run health-board -- --out site/health-board/data ...` (read only),
3. publishes the site with the new `data/latest.json` and `data/history.json`,
4. opens, updates or closes the alert issue (label `health-alert`) as the check decided.

Alert issue rules, so nobody gets spam: a problem must be seen in **two checks in a row**; a new
comment only when the set of problems changes; at most **3 new issues a day**; it closes by itself
after two clear checks. To get email: Watch the repository with Custom > Issues, or Subscribe to an
alert issue.

Notes: if the published history cannot be read (after 3 tries), a new one starts. GitHub turns off
scheduled jobs in a repository with no activity for 60 days; a push or a manual run turns them back on.

## Run it yourself

```sh
npm run health-board                         # print the check
npm run health-board -- --out my-data        # also write latest.json and history.json
npm run test:health-board                    # end-to-end on a local chain and in a browser (needs Docker)
```

## Where the ideas come from

No shared Koinos node or producer health board was found (2026-12-05). Explorers such as
[koinosblocks](https://github.com/joticajulian/koinosblocks) read public nodes but do not compare or
check them. The checks follow ideas in A Few Pools (time limits per call, a node with an old head
block counts as down, compare nodes; alert issues with a cooldown and a daily cap), written fresh
here. This node list is a seed for roadmap item 24 (public node list with health checks).
