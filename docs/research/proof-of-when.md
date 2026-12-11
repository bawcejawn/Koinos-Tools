# Proof of when

## Item 161: Proof of when

**Real-world use.** Musicians, designers, writers and small companies want to show they had a piece of work by a date
(a song before someone else's release, a design before a client's copy, a contract text as agreed), without publishing
the work itself. A public, tamper-proof time stamp of the file's fingerprint does that.

**What exists (checked 2026-12-11).** OpenTimestamps (opentimestamps.org) stamps fingerprints on Bitcoin, batched through
calendar servers. On Koinos: no time-stamp tool or contract was found in the Koinos GitHub organisation, docs.koinos.io
resources or npm (search "koinos timestamp", "koinos notary"). Fair game helpers (item 111) locks a move's fingerprint, but
inside a game; Prove I own this wallet (item 57) signs a message off chain. Neither puts a fingerprint on chain with a date.

**How it is built.** No new contract, so it works on mainnet today and needs no audit of new chain code:
- the browser makes the file's SHA-256 (Web Crypto); the file is never sent;
- the person's own wallet signs ONE KOIN transfer of 0.00000001 KOIN to the Koinos Tools tip address with the memo
  `proof-of-when:v1:sha256:<64 hex>`. KOIN refuses a transfer to yourself ("cannot transfer to self", tried on a local
  chain), so a stamp needs a receiver; one fixed receiver means anyone can check every stamp the same way;
- the transfer is built and checked by Pay me links' code (built-in token ABI, every signed transaction compared field by
  field, Mana from a dry run);
- the proof link holds the transaction id and the fingerprint. Checking reads the transaction (transaction_store), its
  block (block_store: time, receipt not reverted) and the head (is the block final). Only the exact stamp shape counts.
- Limits, said on the page: it proves the file existed by that time and which wallet stamped it, not who made the file.
  A later "no wallet needed" mode can pay the Mana through the Mana sponsor (item 130) once it exists.
