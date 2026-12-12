# Prompts: teach Claude Code all of Koinos and every contract

> On hold (Carl, 2026-12-06): Carl works with the project threads for now, not Claude Code on his PC. The
> threads do this learning themselves (into the same files), and ideas 2 and 48 use a GitHub Action instead
> of his node. Keep these for later.

Paste these into Claude Code on your own PC, one at a time, in order. Each one ends with a pull request,
so what Claude learns is saved in the repo and the next session (or a project thread) starts from it.
Claude Code forgets everything between sessions; files in the repo are its memory.

Prompts 1 to 3 and 5 to 6 need no node. Prompt 4 and prompt 7 read from your own Koinos node (read only),
so run those on the PC where the node runs.

## Before you start (Windows)

1. Press the Windows key, type `PowerShell`, and press Enter.
2. Go to your Koinos-Tools folder (change the path if yours is somewhere else), get the newest version and
   start Claude Code. Copy this line, paste it into PowerShell and press Enter:

   ```powershell
   cd $HOME\Koinos-Tools; git pull; claude
   ```

   If you have no Koinos-Tools folder yet, run this line once first:

   ```powershell
   git clone https://gitlab.com/bawcejawn-group/koinos-tools $HOME\Koinos-Tools
   ```

3. Copy one prompt below (the grey box), paste it into Claude Code and press Enter.
4. When Claude says the pull request is open, read its summary. A project thread or you can merge it.

## Prompt 1: learn the house rules and the repo

```text
Read CLAUDE.md first and follow it exactly: it holds the hard rules (claude/* branches and pull requests
only, never push main, no secrets or keys ever, no spending, no mainnet actions, tests for every change).
Then read README.md (the roadmap), site/tools.json, docs/README.md, every file in docs/research/,
docs/mainnet-readiness.md, and tools/README.md. Skim each tools/<id>/README.md.
Write docs/chain-memory/koinos-tools-map.md: one line per tool (what it does, its main source file, its
tests), the shared helpers every page uses (site/assets/*.js), and the guard tests in tests/ that every new
page must pass. Keep it under 300 lines and in plain words. Run npm test. Open a pull request from a
claude/ branch titled "Map of Koinos Tools for Claude Code". Do not change any other file.
```

## Prompt 2: learn Koinos itself

```text
Learn how Koinos works from first-hand sources only, and cite each fact with a link pinned to a commit
where it is code: docs.koinos.io, the koinos GitHub organisation (koinos-chain, koinos-proto,
koinos-contracts-as, koinos-sdk-as, koinos-governance), koilib, and the Kondor wallet. Cover: accounts and
addresses, Mana and resource credits (rc), VHP and proof of burn, block production, the system contracts
(KOIN, VHP, pob, governance, resources, name service), authority and smart wallets (authorize), how
upgrades work, events, nonces, multiple operations in one transaction, and the payer/payee fields that let
someone else pay Mana. Then read our own notes of things that surprised us: docs/research/*,
docs/mainnet-readiness.md, and the gotchas in tools/*/README.md.
Write docs/chain-memory/koinos-guide.md: plain words first, then a developer section, then a "Koinos
gotchas" list. Every number (Mana costs, limits, block time) must say where it came from. No addresses of
private wallets. Add one line to CLAUDE.md under "How work is done": "Read docs/chain-memory/koinos-guide.md
before any Koinos work." Run npm test. Open a pull request titled "Koinos guide for Claude Code".
```

## Prompt 3: learn the chain memory (the scan)

```text
Read tools/chain-memory/README.md and the data in tools/chain-memory/data/mainnet/ (contract-index.json,
uploads.jsonl, scan-progress.json). Also read site/known-contracts/mainnet.json, site/token-list/mainnet.json,
site/abi-registry/registry.json and site/upgrade-transparency/watchlist.json.
Using only these files (no node, no internet), write tools/chain-memory/data/mainnet/families.json: one entry
per distinct codeSha256, sorted by how many contracts use it, with: codeSha256, count, example addresses (up
to 3), token symbols seen, first and last upload height, and any name we already know from our own files.
Leave "name" null where we do not know it yet: never guess. Add a test in tools/chain-memory/test/ that
checks families.json agrees with contract-index.json. Run npm test. Open a pull request titled
"Chain memory: code families".
```

## Prompt 4: read every contract's functions from my node (read only)

```text
My Koinos mainnet node answers JSON-RPC at http://127.0.0.1:8080 (ask me if that fails; never use a key).
Run, and let it finish (it can be stopped and started again):
npm run abi-registry -- from-index --index tools/chain-memory/data/mainnet/contract-index.json --node http://127.0.0.1:8080
It only reads. Its output goes to tools/abi-registry/abi-data/ (git-ignored).
Then add to families.json, for each family, the ABI id it uses (if any) and the list of its function
names. Copy each distinct ABI file into tools/chain-memory/data/mainnet/abis/<abi id>.json (public chain
data, never anything else). Remember CVE-2026-41242 in CLAUDE.md: these ABIs are for reading in Node and for
our own checked files only, never handed to koilib in a browser. Add a test that every ABI file is valid JSON
and named by its sha256. Run npm test. Open a pull request titled "Chain memory: functions of every family".
```

## Prompt 5: name every code family and master the big ones

```text
Read docs/chain-memory/koinos-guide.md, tools/chain-memory/data/mainnet/families.json and its ABIs.
For each family, work out what it is from its functions, its token answers, our known-contracts list and
public sources (project sites, GitHub, docs). Give it a plain name ("KoinDX pair", "token template with
mint", "NFT collection", ...), a one-sentence description, and a "how sure" value: known (from a public
source, linked), likely (from functions), or unknown. Never guess a project's name without a source.
Then write docs/chain-memory/top-contracts.md: for the 30 most used or most important contracts (system
contracts, KOIN, VHP, A Few Pools pools, KoinDX, Nicknames, the four biggest families), what each does, its
main functions in plain words, who can change it (upgrade authority), and the risks a user should know.
Run npm test. Open a pull request titled "Chain memory: names for every code family".
```

## Prompt 6: prove it (quiz)

```text
Using only docs/chain-memory/*.md and tools/chain-memory/data/, answer these, citing the file and line for
each answer: (1) What is Mana and how does it come back? (2) What happens when a contract calls another and
the user signed only the outer call? (3) Which two contracts are called KOIN and which is live? (4) Which
family has the most contracts and what is it? (5) How many contracts were upgraded, and which was upgraded
most? (6) What must an app do so a user with no KOIN can still act? (7) Why must browser pages never pass a
chain ABI to koilib? Where the docs could not answer, improve the docs, then open a pull request titled
"Koinos guide: fill the gaps found by the quiz". If every answer was there, say so and change nothing.
```

## Prompt 7: keep the chain memory fresh (any time later)

```text
Carry on my whole-chain scan from where it stopped (it is resumable). Its saved progress is in
%USERPROFILE%\Koinos-Tools-Scan-Data. Run, read only:
npm run contract-scan -- --node http://127.0.0.1:8080 --out "$env:USERPROFILE\Koinos-Tools-Scan-Data"
When it finishes, copy contract-index.json, uploads.jsonl and progress.json (as scan-progress.json) from that
folder into tools/chain-memory/data/mainnet/, then update families.json for any new code (prompt 3's rules)
and the numbers in tools/chain-memory/README.md and docs/chain-memory/next-100.md (the test lists them).
Run npm test. Open a pull request titled "Chain memory: update to block <the new height>".
```

## Prompt 8: build an idea I picked

Change the idea number and name first.

```text
Build idea <N> "<name>" from docs/chain-memory/next-100.md. Follow CLAUDE.md exactly. First add it to
README.md and site/tools.json as planned with the next free roadmap number (or, if the idea says
"Upgrade", change that tool instead). Check what already exists in the Koinos community and say what you
found. Build it with tests (npm test, plus an e2e on the local test chain if it sends anything), a page with
the What it is / Why it matters / How to use it layout, a picture book page if it goes live, and a research
section in docs/research/. Anything that builds or sends transactions needs an independent review before
merge. Open one pull request and tell me in plain words what it does and how to try it.
```

## Prompt 9: be the independent reviewer

Our rules say transaction code needs a review by someone who did not write it. Your Claude Code can be that
reviewer for a project thread's pull request.

```text
Review pull request #<number> (merge request) in gitlab.com/bawcejawn-group/koinos-tools as an independent reviewer. You did not write it.
Read CLAUDE.md and the full diff. Look for: key or secret handling, wrong amounts or units (satoshi vs
KOIN), anything that could reach mainnet, HTML or shell injection, unsafe ABIs in the browser, missing tests
for failure cases. Run npm test and the pull request's test:* command. Post your findings as one review
comment, each with the file and line and how to fix it, ending with "Independent review by Claude Code on Carl's PC". Do not
push to the branch and do not merge.
```
