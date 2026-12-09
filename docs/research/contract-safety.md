# Contract safety check

## Item 68: Contract safety check

**Real-world use.** Before someone approves a contract to spend their coins, or deposits into a staking pool,
game or vault, they want to know who could freeze, drain or change it. Five plain answers: can someone make more
coins, pause it, block wallets, take coins out, and who can change its code.

**What exists (checked 2026-12-08).** Koinos explorers show a contract's uploads and ABI, but not what its code lets
someone do in plain words. A web search for a Koinos contract permission checker found none; on other chains,
token scanners and explorers (for example Etherscan's contract pages and Solana's "authorities" views) answer the
same questions from verified source. Inside this repo, the contract audit (`tools/contract-audit`, item 58/59) already
reads every code family on mainnet and lists its powers; the token report card uses it for tokens only. This tool
builds on that audit, for any contract. Nothing copied.

**How it is built.**
- One read through the starter kit: `get_contract_metadata` (system call 112) gives the code the address runs now
  and its upload switches. The kit now allows `chain.invoke_system_call` only for the read-only ids in
  `READ_SYSTEM_CALLS` (just 112), with `reader.contractCode(address)` and a fixed decoder.
- The live fingerprint is looked up in `site/known-contracts/code-audit.json`. Answers come from the audit's powers
  (`mint`, `pause`, `block`, `withdraw`); the "change its code" answer comes from the live switches (system contract:
  governance vote; upload switch: the contract's own rules; otherwise its key).
- The chain memory says how often the address was uploaded and whether its code changed since our scan.
- Fails closed: a code we have not read, a family whose functions could not be read, or an audit file that did not
  load gives "Unknown", never "Not found". Test chains always give Unknown (the audit describes mainnet).
