# Koinos contract upgrade transparency (`koinos-upgrade-notice/1`)

An open way for Koinos projects to say, in advance, that a contract will be created or replaced, and
for anyone (a wallet, an explorer, a person) to check that what happened on chain matches what was
said. MIT licensed: anyone may use it.

Live page: https://koinos-tools.pages.dev/upgrade-transparency/

## Why

Almost every Koinos contract can be replaced by its owner: upload new code to the same address and
the contract does something else from the next block on. That is useful (bugs get fixed) and risky
(a stolen key, or a bad change, can take people's tokens). Users cannot avoid that risk, but they can
be told: **what is coming, when, who can do it, and whether what happened is what was announced.**

## What a contract's state is

Two things, both public and read from the chain by anyone:

1. **Code fingerprint**: the SHA-256 of the exact `.wasm` program the address runs, as 64 lowercase
   hex characters. It is the same value as `codeSha256` in the
   [source verification standard](../source-verification/), so a fingerprint can be matched to its
   public source. Read it with system call 112, `get_contract_metadata` (koilib:
   `provider.invokeGetContractMetadata(address)`; the answer's `hash` is `0x1220` + the fingerprint).
2. **Permission flags**, set by each upload:

   | Flag | Off (the default) | On |
   |---|---|---|
   | `authorizes_upload_contract` | Only a signature from the address's key can upload new code. **One key can replace the contract at any time.** | The contract's own `authorize` code decides who may upload. That can be a waiting period, a vote or a multisig, but it can also be "anyone": read the code. |
   | `authorizes_call_contract` | Other contracts can act for the address (for example move its tokens) only with its key's signature. | The contract's own code decides. |
   | `authorizes_transaction_application` | Only its key can make the address pay Mana for a transaction. | The contract's own code decides. |

   The same answer says whether it is a **system contract**. System contracts (like KOIN and VHP) get
   new code only through a Koinos governance proposal that block producers vote on.

Every upload is also an `upload_contract` operation in the contract's account history
(`account_history.get_account_history`), with the new `bytecode` (hash it to get the fingerprint)
and the three flags. Reverted transactions changed nothing and must be ignored.

## For projects: how to announce

1. **Announce at least 48 hours before you upload** (`RECOMMENDED_NOTICE_HOURS`), on your own website
   or channel, so the post is clearly yours. Say: the contract address, what changes and why, the
   earliest upload time (UTC), the new code's fingerprint, a link to the source (ideally a
   [verified](../source-verification/) record), the new permission flags, and a link to your app and
   to a **demo mode** if it has one, so people can try the new version without risking funds.
2. **Publish a notice** (the format below), for example by opening an issue or pull request on this
   repository with your post's link. Wallets and pages that read the notices file then show it.
3. **Upload on or after the announced time, the announced code, with the announced flags.** A
   watcher then shows the notice as done. Anything else shows as a warning.
4. **Cancel in the open.** If plans change, set the notice's status to `cancelled`.

Recommended for contracts that hold other people's funds: turn `authorizes_upload_contract` on and
make the contract's own `authorize` enforce the wait (for example: an `announce_upgrade` call stores
the new fingerprint and a time; uploads are accepted only from 48 hours to 7 days after it, and only
for that fingerprint; announcing and cancelling emit events). Then the wait is guaranteed by the
chain, not by a promise.

### Check before you sign an upgrade

- [ ] The transaction has exactly one operation: `upload_contract` to the right address.
- [ ] Its bytecode's SHA-256 is the fingerprint you announced and verified.
- [ ] The three flags are the ones you announced. `authorizes_upload_contract` off means one key can
      replace it again at any time.
- [ ] It is the announced time or later, and the notice is not cancelled.
- [ ] You tested the same upload on a local test chain first (see [the kit](../../tools/local-chain/)).

## The notices file

A JSON object. This repository's copy is
[`site/upgrade-transparency/notices.json`](../../site/upgrade-transparency/notices.json), served at
https://koinos-tools.pages.dev/upgrade-transparency/notices.json.

```json
{
  "standard": "koinos-upgrade-notice/1",
  "network": "mainnet",
  "chainId": "EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==",
  "updated": "2026-12-05",
  "notices": [
    {
      "id": "example-pool-v3",
      "kind": "upgrade",
      "name": "Example pool contract v3",
      "project": "Example project",
      "summary": "Adds a pause switch and lowers the swap fee to 0.25%.",
      "contract": "1...",
      "status": "announced",
      "announced": "2026-12-05",
      "notBefore": "2026-12-07T18:00Z",
      "from": { "codeSha256": "<64 hex>" },
      "to": { "codeSha256": "<64 hex>", "flags": { "call": true, "transaction": true, "upload": true } },
      "links": { "announcement": "https://example.com/blog/v3", "source": "https://github.com/...", "changes": "https://..." },
      "app": { "url": "https://example.com/app", "demo": "https://example.com/app?demo=1", "site": "https://example.com" }
    }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `standard`, `network`, `chainId`, `updated` | yes | As shown. `network` is `mainnet` or `local`; a mainnet file must have the mainnet chain id. `updated` is a date. |
| `notices[].id` | yes | A short id: lowercase letters, digits and `-`. Unique in the file. |
| `kind` | yes | `upgrade` (new code for an existing contract) or `new-contract`. |
| `name`, `project` | yes | Plain text, up to 80 and 60 characters. |
| `summary` | yes | What changes and why, plain text, up to 400 characters. |
| `contract` | for upgrades | The contract's address. A new contract may leave it out until it is deployed. |
| `status` | yes | `planned` (no date yet), `announced`, `done` or `cancelled`. |
| `announced` | yes | The date of the project's own public post. |
| `notBefore` | for announced upgrades | The earliest upload time, UTC, like `2026-12-07T18:00Z`. |
| `from.codeSha256` | no | The fingerprint running before. Lets a watcher spot an upload of something else. Not allowed for new contracts. |
| `to.codeSha256` | for announced upgrades | The fingerprint of the new code. |
| `to.flags` | no | The new permission flags: `{ "call", "transaction", "upload" }`, each `true` or `false`. |
| `links.announcement` | yes | `https://` link to the project's own public post. |
| `links.source`, `links.changes` | no | `https://` links to the source and to a list of changes. |
| `app.url`, `app.demo`, `app.site` | no | `https://` links to the app, a demo mode of it, and the project's website (same as in source verification records). |

Rules a reader must check (the reference checker is `validateNotices` in
[`tools/upgrade-transparency/src/upgrades.js`](../../tools/upgrade-transparency/src/upgrades.js)):
no other fields; text fields have no `<`, `>` or control characters and are shown as text, never as
HTML; links are `https://` with no user name, password or port; `notBefore` is not before
`announced`. Fewer than 48 hours of notice is allowed but must be shown as short notice.

### Where a notice stands

A reader compares a notice with the fingerprint the contract runs now (`noticeStatus`):

| Now | Shown as |
|---|---|
| The contract runs `to.codeSha256` | Done |
| It runs neither `from.codeSha256` nor `to.codeSha256` | **Warning**: changed, but not to the announced code |
| `status` is `cancelled` | Cancelled |
| Before `notBefore` | Announced, waiting |
| After `notBefore` | Announced, may happen any time |

## The watch list

So that unannounced changes are noticed too, a watch list records what each important contract ran
when a person last checked it. This repository's copy is
[`site/upgrade-transparency/watchlist.json`](../../site/upgrade-transparency/watchlist.json) (`koinos-upgrade-watchlist/1`).

```json
{
  "standard": "koinos-upgrade-watchlist/1",
  "network": "mainnet",
  "chainId": "EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==",
  "updated": "2026-12-05",
  "contracts": [
    {
      "address": "19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK",
      "name": "KOIN token",
      "group": "system",
      "systemName": "koin",
      "known": { "codeSha256": "<64 hex>", "system": true, "flags": { "call": true, "transaction": true, "upload": true }, "checked": "2026-12-05" }
    },
    {
      "address": "17JXKTCKbhAemkUnU7414frEXBj2X6DebR",
      "name": "A Few Pools pool contract",
      "group": "app",
      "app": { "url": "https://afewpools.com/pools.html", "site": "https://afewpools.com/" },
      "updatesOften": true,
      "changes": "https://github.com/bawcejawn/A-Few-Pools/commits/main/contracts/pool",
      "known": null
    }
  ]
}
```

`group` is `system`, `token` or `app`. `systemName` is the name the Koinos name service gives a
system contract (`get_contract_address`): a watcher checks that the name still points to this
address, since moving a name is another way to replace a contract. `known` is `null` until the first
check. `known.codeRead: false` (optional) says the fingerprint is recorded but nobody has read that code yet, for
example after a governance vote: a watcher must say so, not only "same code". `app` (optional) is as in notices. Checker: `validateWatchlist`.

Some projects ship new versions all the time. For them, an entry can say `"updatesOften": true`
and give `changes`, an `https://` link to the project's public list of changes (for example the
commit history of its contract folder). A watcher then shows new code as news, with the date of the
upload, rather than as an alarm, but still treats any change of the permission flags as a problem:
the rule for who may change a contract matters more than any one version of it.

The check is run by hand, read only (`npm run upgrades:recheck`; where and how often:
[docs/ops/data-refresh.md](../../docs/ops/data-refresh.md)). It fails when a watched contract's code, flags or system name changed,
when an announced upgrade landed different code, or when a system contract name appears that is not
watched. A person then checks why and records the new state by pull request.

## Prior art

- No Koinos standard for announcing upgrades existed when this was written (checked: official
  repositories, docs.koinos.io/resources, npm, GitHub topic `koinos`). Koinos's own system contract
  upgrades are announced through governance proposals and posts by Koinos Group.
- The announce, wait 48 hours, then upgrade within 7 days pattern, and the idea of watching a
  contract's fingerprint, flags and `upload_contract` history, come from A Few Pools (its pool
  contract design and its bot's upgrade watch). No A Few Pools code is copied here; the watcher was
  written fresh for this repository.
- Ethereum has similar ideas (timelocks, EIP-1967 proxy upgrade events); this standard is written for
  how Koinos upgrades work: the same address, new code, and the three authority flags.
