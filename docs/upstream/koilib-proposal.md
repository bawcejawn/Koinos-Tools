# Offering the koilib fixes to koilib

Draft, 2026-12-05. For Carl to post himself: nothing here has been posted to koilib.

[koilib](https://github.com/joticajulian/koilib) is MIT licensed and maintained by Julián González.
The fixes are built and tested in this repo first ([`tools/koilib-fixes/`](../../tools/koilib-fixes/)).
The best first step is an **issue** (a short note that asks if he wants the change). If he says yes,
a pull request with the ready patch follows.

What we checked before writing this (koilib `main` at commit `cae4d65`, release v10.0.0):

- No time limit exists anywhere in `Provider.call`. The only timeout is in `wait()`.
- koilib 7 had automatic Mana estimates (`rcOptions` in `Signer`, commit `e834cae`); 8.0.0 removed
  them (commit `b67af5e`) and the README now shows the dry run by hand. So the issue does **not**
  ask to bring automatic estimates back. It asks for one small read (`getReservedAccountRc`) that
  makes hand-made estimates aware of Mana the mempool already holds.
- The GitHub issue list could not be searched from here (GitHub blocks automated reading of it).
  Step 3 below has Carl look first, in case someone already asked.

## The ready patch

[`koilib/provider-timeout.patch`](koilib/provider-timeout.patch) applies to koilib `main` at
`cae4d65` (and to the published v10.0.0 source). It:

- adds `new Provider(nodes, { timeout, submitTimeout })`. With no options nothing changes;
- sends chain errors straight back without switching nodes or calling `onError`;
- never repeats `chain.submit_transaction` or `chain.submit_block` on another node;
- adds a `NodeError` class for node failures and `Provider.getReservedAccountRc(account)`;
- adds `tests/provider.spec.ts` (7 tests in koilib's own Jest style).

Checked in a copy of koilib: its unit tests (`wallet.spec.ts`, `utilsNode.spec.ts`) and the new
tests pass (133 of 133), `tsc` passes, Prettier passes, and ESLint shows no errors (only the 21
warnings koilib already has).

Behaviour changes a koilib user could notice (also listed in the issue):

- Errors returned by the chain no longer call `onError` and no longer switch nodes. An app that
  used `onError` to log every error stops seeing chain errors there (they are still thrown).
- A failed submit is thrown at once, without `onError` and without moving to the next node.
- A node failure is now a `NodeError` (same message for network errors, a new message for a
  timeout or a non-JSON-RPC answer).

## Issue text (copy everything inside the box)

Title: `Provider: optional timeout, no failover on chain errors, and reading reserved mana`

```markdown
Hi Julián, thanks for koilib. I build Koinos tools (A Few Pools, Knode Games) and hit three
problems in v10.0.0 that I would like to offer a small patch for.

**1. No time limit on node calls.** `Provider.call` uses `fetch` without a signal, so a node that
accepts the connection but never answers makes the app wait forever.

**2. Chain errors count as node failures.** In `call`, every error (also a contract revert or
`insufficient pending account resources`) moves `currentNodeId` to the next node and calls
`onError`. So one revert switches all later calls to another node, and with a retrying `onError`
a `chain.submit_transaction` can be sent to a second node after a timeout.

**3. Mana held by the mempool cannot be read.** The mempool holds a pending transaction's whole
`rc_limit` until its block is irreversible (about 60 blocks). With the default limit (all of the
account's mana) the next transaction fails with code 104 for about 3 minutes. The README's
`broadcast: false` estimate helps, but there is no way to see how much mana is free right now.
`mempool.get_reserved_account_rc` gives exactly that.

**Proposed change (backwards compatible):**
- `new Provider(nodes, { timeout?: number, submitTimeout?: number })`: AbortController time limit
  per call. No options = today's behaviour.
- Only node failures (timeout, network, not JSON-RPC) go through `onError` and switch nodes;
  errors returned by the chain are thrown right away, same message format as today.
- Submits (`chain.submit_transaction`, `chain.submit_block`) are never repeated on another node.
- `NodeError` class, and `Provider.getReservedAccountRc(account)`.

What existing users could notice: chain errors no longer reach `onError` (they are still thrown),
a failed submit is thrown without `onError`, and node failures are `NodeError`s.

I have it ready with tests in your Jest style (all existing unit tests still pass, tsc, prettier
and eslint clean):
https://gitlab.com/bawcejawn-group/koinos-tools/-/blob/main/docs/upstream/koilib/provider-timeout.patch

Measurements from a local chain (koinos chain v1.5.2, mempool v1.5.0) are in
https://gitlab.com/bawcejawn-group/koinos-tools/-/tree/main/tools/koilib-fixes

Would you like a pull request? Happy to change anything (names, defaults, splitting it up).
(Prepared with help from Claude, an AI assistant; I have read it and stand behind it.)
```

## Pull request text (only if he says yes)

Title: `Provider: optional timeout, chain errors without failover, getReservedAccountRc`

```markdown
Closes #<issue number>.

- `Provider` constructor takes `{ timeout, submitTimeout }` (milliseconds). Without them nothing
  changes.
- Only node failures go through `onError` and switch nodes. Errors returned by the chain are
  thrown at once, with the same message format as before.
- `chain.submit_transaction` and `chain.submit_block` are never repeated on another node.
- New `NodeError` class and `Provider.getReservedAccountRc(account)`.
- New `tests/provider.spec.ts`. Existing unit tests unchanged and passing.
```

## Steps for Carl (Windows, in the browser)

**Part 1: post the issue (5 minutes)**

1. Open https://github.com/joticajulian/koilib/issues and make sure you are signed in to GitHub.
2. In the search box at the top of the list, delete what is there, type `timeout` and press
   **Enter**. Then do the same with `rc_limit` and with `reserved`.
3. If an open issue already asks for the same thing, stop and tell Claude its link. Otherwise go on.
4. Click the green **New issue** button (if it asks you to pick a type, choose the blank one).
5. Click in **Title** and paste the title from "Issue text" above.
6. In this document on GitHub, move your mouse over the grey box under "Issue text" and click the
   copy icon in its top-right corner. Click in the big **Description** box and press **Ctrl+V**.
7. Click **Preview** to check it reads well, then click **Create** (or **Submit new issue**).
8. Copy the address of the new issue from the address bar and send it to Claude.

**Part 2: only if Julián asks for a pull request**

Tell Claude in this project. A pull request has to come from a copy ("fork") of koilib in your
GitHub account. Claude will give you the steps then, and will ask before doing anything with a fork.

## A second finding for later: big numbers in the browser bundle

Found while building the [allowance checker](../../tools/allowances/README.md). Not part of the
issue above; worth a separate, short issue once the first one has an answer.

koilib's browser file `dist/koinos.min.js` (v10.0.0) bundles protobufjs without the `long`
library. Unless a page loads `long` first, every 64-bit number goes through floating point:
reading 18446744073709551615 (an "unlimited" allowance) gives `18446744073709552000`, and
encoding `"18446744073709551615"` writes **0**. Any amount above 2^53 is affected. Node is fine.
Possible fixes: bundle `long` into the browser build, or document that pages must load it first.
Our page loads `long` 5.3.2 before koilib and checks the round trip before doing anything
(`assertExact64` in `tools/allowances/src/allowances.js`).

## A third finding: the browser bundle's protobufjs needs updating (security)

Found while building the [transaction explainer](../../tools/tx-explainer/README.md). Worth its own
short issue, and more urgent than the second one.

koilib's browser file `dist/koinos.min.js` (v10.0.0) bundles a protobufjs **older than 7.5.5**: its
`Type` constructor lacks the type-name check that 7.5.5 added (`name = name.replace(/\W/g, "")`).
That is [CVE-2026-41242](https://github.com/advisories/GHSA-xq3m-2v4x-88gg) (critical): a crafted
protobuf type name in an ABI can run code in the page when koilib builds a decoder for it. Any dapp
that decodes with an ABI read from the chain (`contract_meta_store`) or pasted by a user is exposed.
Node installs are fine when npm resolves protobufjs 7.5.5 or newer (`^7.4.0` allows it).

Ask: rebuild and publish the browser bundle with protobufjs 7.5.5 or newer (a patch release is
enough). Until then, this repo never gives chain or user ABIs to koilib in the browser
(`tests/browser-abi-safety.test.js`).

Issue text (copy everything inside the box):

```text
Title: Browser bundle (dist/koinos.min.js) includes protobufjs < 7.5.5 (CVE-2026-41242)

Hi Julian, koilib 10.0.0's dist/koinos.min.js bundles a protobufjs older than 7.5.5 (the Type
constructor has no name.replace(/\W/g, "") check). That version is affected by CVE-2026-41242
(GHSA-xq3m-2v4x-88gg, critical): crafted type names in a protobuf JSON descriptor can reach code
generation. Dapps that build a Contract or Serializer from an ABI read from the chain or supplied by
a user could run attacker code in the page. Could you rebuild the browser bundle with protobufjs
7.5.5 or newer and publish a patch release? Thanks!
```

