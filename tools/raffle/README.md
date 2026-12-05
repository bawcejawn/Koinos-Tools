# Raffle and giveaway with provably fair winners (roadmap 42)

Pick giveaway winners from future Koinos blocks, so nobody (not even the host) can choose who wins, and anyone
can check the result. The draw is the WinFairly v1 method, written again from its public spec and checked
against its test vectors. Read only: no wallet, no key, nothing is sent.

Page: <https://bawcejawn.github.io/Koinos-Tools/raffle/>

## How it works

1. Lock: the entries (one per line) are sorted and hashed with SHA-256. With the head block at height H, the
   start block is T = H + 200 (about 10 minutes). The host posts the fingerprint, T, the number of winners
   and the list file in public, before block T exists.
2. Draw: once block T+4 is irreversible, the five block ids T..T+4 and the fingerprint make a seed, and a
   SHA-256 number stream with rejection sampling picks the winners and 2 alternates.
3. Check: anyone with the list file does the same and gets the same picks.

## Command line (read only)

```sh
npm run raffle -- lock --list entries.txt --winners 1
npm run raffle -- draw --list entries.txt --start 12345678 --hash <fingerprint>
```

Add `--node http://127.0.0.1:8280` to use another node (default: mainnet).

## Files

- `src/draw.js`: the draw (no dependencies; Node 22+ and the browser).
- `src/chain.js`: reads the head and the deciding blocks (read methods only).
- `src/cli.js`: the command line.
- `test/`: fast tests, including the WinFairly v1 vectors. `e2e/`: real blocks of a local chain, plus the page.

Research and design notes: [docs/research/contract-templates.md](../../docs/research/contract-templates.md#item-42-raffle-and-giveaway-with-provably-fair-winners).
