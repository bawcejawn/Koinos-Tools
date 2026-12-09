# Pre-deploy checklist

## Item 76: Pre-deploy checklist

**Real-world use.** A builder is about to upload a Koinos contract (a token, a game, a lock). Once it is uploaded and
sealed, mistakes stay, and so does the KOIN left on its address. The page points at the traps this repo found while
building its own templates, with a plain fix for each, and says how much Mana the upload takes.

**What exists (checked 2026-12-08).** The Koinos AssemblyScript SDK (`@koinos/sdk-as`) and its CLI build and unit-test
contracts; Koinos Box (`@koinosbox/contracts`, MIT) publishes contracts to copy from; docs.koinos.io explains the
system calls. We found no linter or checklist for Koinos-specific traps (npm, GitHub topic `koinos`). So this page
collects our own lessons and links each one to the file in this repo that shows it.

**How it is built.**
- `tools/predeploy-check/src/predeploy-check.js`: `checkSource` reads the text with comments left out and looks for
  patterns (the old genesis KOIN, an `authorize()` that always says yes, a signature check with no caller check,
  big system call answers with the default 1 KB buffer, a token without KCS-4 functions or events, and more). They
  are hints, not an audit, and the page says so. `readWasm` reads the file's header, imports and exports (only
  `env.invoke_system_call` is given by the chain; `_start` must be exported). `uploadCost` is
  size × (disk + network price) + 4%, checked against BUN's real upload (64,350 bytes, 47.28 KOIN, 2026-12-07).
- The page reads the code and the file inside the browser and never sends them. The only chain read is the upload
  address's Mana and `chain.get_resource_limits`, through the starter kit's read-only client.
- Tests run every rule on small contracts and on this repo's own contracts (none may have a red line).
