# Carl's keys and addresses: what each one does

Public addresses only. Never put a private key, recovery words or a password in this repo or in a chat.

## The rule that keeps it simple

You only ever **use** three wallets. Everything else is a contract address you look at, not a key you use.

| Kondor account name | Address | What it does | When you use it |
| --- | --- | --- | --- |
| `KT owner` (your main owner wallet) | `17Ufp79MpoKSppwg6aieg119jQdTSnCgPY` | Owner of every contract that has an owner: FLOUR, the book's Mana sponsors, and (when uploaded) the site's egg basket and your Mana Station | Running those contracts: refill, change settings, withdraw |
| `KT upgrades` | `17tvFkExxH9ZgwJhVWm9NkTRca27QvkDwt` | The one upgrade wallet for the four upgradeable contracts (airdrop claims, gift links, the site's egg basket, Mana Station). It can only **announce** new code (everyone sees it, 2 days' notice) and then upload that exact code. It can't move anyone's coins | Rarely: only when Claude says an upgrade is ready. Keep it offline and use it for nothing else. Keep only a little KOIN on it (for Mana) |
| Tip and fee address | `199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB` | Where tips and donations arrive | When you want to move the tips |

## Contract accounts (each key is used once, at upload)

Every contract gets its own **new** Kondor account. You use that key **once**, to upload the contract. After that the
key can do nothing at all: the contract's own code decides everything. Name each one `KT contract: <name>` so you
know it never needs to be used again. Losing one of these keys later costs nothing. The KOIN you send it for the upload
Mana stays on that account.

| Contract | Address | Owner | Upgrades | Status |
| --- | --- | --- | --- | --- |
| BUN (book reward token) | `1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc` | none | sealed for good | live since 2026-12-07 |
| FLOUR (book reward token, 2% pool tax) | `13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb` | `KT owner` | sealed for good | live since 2026-12-07 |
| Book Mana sponsor (the one the book uses) | `1NxhsR51TNxSWQdADJMZNPWqo5VBReDDJY` | the wallet you picked at set-up (most likely `KT owner`) | sealed for good | live |
| Book Mana sponsor (first one, 1 KOIN cap, not used) | `1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir` | the wallet you picked at set-up (most likely `KT owner`) | sealed for good | live, not used: keep no KOIN on it |
| Escrow version 1 | `1JdWbd5SrK4rkmqNABubLr4q8JPbpq5vhJ` | none | sealed for good | live; A Few Pools runs escrow from now on |
| Airdrop claims | after upload | **none**: nobody runs it | `KT upgrades` | waiting for your upload |
| Gift links | after upload | **none**: nobody runs it | `KT upgrades` | waiting for your upload |
| The site's egg basket | after upload | `KT owner` | `KT upgrades` | waiting for your upload |
| Your Mana Station | `18VkxffUCmCc23zS51mkrbijn7ibLNZXHN` | `KT owner` | `KT upgrades` | live (Dec 19): first in the Mana Station page's station list (`KNOWN_STATIONS` in tools/mana-sponsor/src/sponsor.js) |
| Shared DAO voting | after upload | none (each DAO made in it has its own owner) | sealed for good | waiting for its last audit |

Old account, not used any more: `1GvkYr4weD2gDPuqFqXL6EFXXGibzwBuU5` (the first FLOUR account, abandoned).

## Saving your keys

- Save each key file as `KT owner`, `KT upgrades`, `KT contract: gift links` and so on, in the same folder on your D: drive.
- `KT owner` and `KT upgrades` matter most: back both up twice (two drives).
- Contract keys: keep them with the rest, but you will never need them again after the upload.

When a contract goes live, Claude adds its address to this page in the same pull request that wires it into the site.
