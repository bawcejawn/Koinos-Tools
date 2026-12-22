# Koinos token list standard (`koinos-token-list/1`)

Status: version 1 (with tiers and code templates added 2026-12-05). Open for comments: open an issue or pull request.

A small, open JSON format for saying **which contract address is the real token** of a given name
on Koinos, and **which tokens are known copies**. Any wallet, exchange, explorer or app can read it
for free.

- The list this project keeps: [`site/token-list/mainnet.json`](../../site/token-list/mainnet.json),
  served at **https://koinos-tools.pages.dev/token-list/mainnet.json** (GitHub Pages sends
  `Access-Control-Allow-Origin: *`, so any website can read it).
- Code that reads and checks a list, with no dependencies:
  [`tools/token-list/src/token-list.js`](../../tools/token-list/src/token-list.js).
- A page for people: https://koinos-tools.pages.dev/token-list/
- A JSON Schema for editors: [`schema.json`](schema.json). The code's `validateList()` is the full
  check (it also checks things a schema can't, like duplicate addresses and look-alike symbols).

## Why

Anyone can make a Koinos token and call it `KOIN` or `USDT`, or use letters from another alphabet
that look the same (`KОIN` with a Cyrillic `О`). The contract address is the only thing that
cannot be copied. Today each app keeps its own hand-made list of addresses. A shared, checked list
with sources saves everyone the work and catches copies in one place.

## Prior art (built on, not copied)

- [KoinDX token list](https://github.com/koindx/token-list) (MIT): the default list of the KoinDX
  exchange, served at `https://tokens.koindx.com/mainnet.json`. This standard keeps its field names
  where they mean the same thing (`name`, `symbol`, `decimals`, `address`, `logoURI`, `chainId`),
  and adds what it lacks: **sources** for every entry, a **checked** date, **apps** where the token
  is used, and a list of **look-alikes**. Our list's entries name KoinDX's list as a source.
- [Uniswap token lists](https://tokenlists.org) on Ethereum: the idea of a versioned list file
  (`version.major/minor/patch`).
- A Few Pools' official token list and copy-name block (by the same author as this repo), where the
  look-alike reading rules came from.

## The file

```json
{
  "name": "Koinos Tools verified token list",
  "standard": "koinos-token-list/1",
  "version": { "major": 1, "minor": 0, "patch": 0 },
  "updated": "2026-12-05",
  "network": "mainnet",
  "chainId": "EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==",
  "about": "https://koinos-tools.pages.dev/token-list/",
  "tokens": [
    {
      "address": "12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh",
      "symbol": "vUSDT",
      "name": "Vortex Tether USD",
      "decimals": 8,
      "website": "https://vortexbridge.io",
      "note": "Bridges 1:1 to USDT on Ethereum.",
      "apps": [{ "name": "Vortex bridge", "url": "https://vortexbridge.io" }],
      "otherChains": [{ "chain": "ethereum", "symbol": "USDT", "address": "0xdAC17F958D2ee523a2206206994597C13D831ec7" }],
      "sources": [{ "name": "KoinDX token list", "url": "https://github.com/koindx/token-list" }],
      "checked": "2026-12-05"
    }
  ],
  "lookalikes": [
    {
      "chain": "koinos",
      "address": "19WrWze3XAoMa3Mwqys4rJMP6emZX2wfpH",
      "symbol": "USDT",
      "looksLike": "12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh",
      "reason": "A token called USDT on Koinos. It is not vUSDT, and the Vortex bridge does not use it.",
      "sources": [{ "name": "A Few Pools official token list", "url": "https://github.com/bawcejawn/A-Few-Pools" }],
      "checked": "2026-12-05"
    }
  ]
}
```

### Top level

| Field | Required | Meaning |
|---|---|---|
| `standard` | yes | Always `"koinos-token-list/1"` for this version. |
| `name` | yes | Who keeps the list. |
| `version` | yes | `{ major, minor, patch }`. Raise **major** when a token is removed or an address changes, **minor** when tokens are added, **patch** for wording. |
| `updated` | yes | Date of the last change, `YYYY-MM-DD`. |
| `network` | yes | `mainnet`, or a test network's name. |
| `chainId` | yes | The chain id (from `chain.get_chain_id`). Mainnet is `EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==`. |
| `about` | no | A page about the list. |
| `tokens` | yes | Tokens (below), each in a tier. |
| `codeTemplates` | no | Token code that someone has checked (below). |
| `lookalikes` | no | Known copies (below). |

### Tiers

Every token in `tokens` has a `tier`. A list should include every token it can find, not only the
ones one exchange lists, and say exactly how much is known about each:

| `tier` | What it means | What it does **not** mean |
|---|---|---|
| `verified` (or no `tier`) | A public source (the project itself, or an established list such as KoinDX's) names this address as that token. Symbol and decimals match the chain. | That it is a good buy, or that its owner can't make more or change its code. |
| `known-code` | Found on chain, and its code fingerprint (`codeSha256`) is exactly one of the list's `codeTemplates`, so its transfers work the way that checked code does. | Who made it, or that its name is honest. |
| `unreviewed` | Found on chain (for example in a public pool) and its symbol, name and decimals read from it. | Anything else: its code was not checked. |

Only `verified` tokens are "the real token" of a name. A token that is not verified but whose
symbol reads like a verified one (see "Reading symbols") must be listed in `lookalikes`, never in
`tokens`. Two unverified tokens may share a symbol.

### A code template

| Field | Required | Meaning |
|---|---|---|
| `codeSha256` | yes | The SHA-256 of the contract code, 64 lowercase hex characters (as `chain.get_contract_meta` gives it, without `0x1220`). |
| `name` | yes | What it is, like "KoinCity token template". |
| `note` | yes | What was checked, and what was not. |
| `sources`, `checked` | yes | Where the check is written up, and when. |

### A token

| Field | Required | Meaning |
|---|---|---|
| `address` | yes | The token contract's Koinos address. **This is what identifies the token.** Listed once. |
| `symbol` | yes | As the contract reports it. Verified: 1 to 16 plain ASCII letters, digits, `.`, `-` or `_`, and no two verified tokens may have symbols that read the same (see "Reading symbols"). Other tiers: 1 to 32 characters, no control characters. |
| `name` | yes | The name the contract reports, up to 64 characters. |
| `tier` | no | `verified` (the default), `known-code` or `unreviewed` (see "Tiers"). |
| `codeSha256` | no | The contract's code fingerprint when it was read. Required for `known-code`. |
| `decimals` | yes | As the contract reports it, a whole number from 0 to 18. |
| `sources` | yes | At least one `{ name, url }`, `https://` only. Verified: a public page that shows this address belongs to this token. Other tiers: where it was found (for example a KoinDX pool). |
| `checked` | yes | When a person last checked the sources, `YYYY-MM-DD`. |
| `website` | no | The project's own site, `https://` only. |
| `apps` | no | `{ name, url }` places where the token is used (bridge, exchange, game). `https://` only. |
| `note` | no | One short sentence, up to 200 characters. |
| `otherChains` | no | The same asset on another chain: `{ chain, symbol, address, note?, sources? }`, chain `ethereum` or `solana`. |
| `allowances` | no | `false` when the token has no `approve`/`allowance` (KCS-4). Leave it out otherwise. |
| `logoURI` | no | An `https://` image link. |

Unknown fields are not allowed in version 1, so a typo can't hide.

### A look-alike

| Field | Required | Meaning |
|---|---|---|
| `chain` | yes | `koinos`, `ethereum` or `solana`. |
| `address` | yes | The copy's address. Never also in `tokens`. |
| `symbol` | yes | The name it uses (may contain disguised letters). |
| `looksLike` | yes | The `address` of the verified token in this list whose name it copies. |
| `reason` | yes | Plain words: why it is not the real one. |
| `sources`, `checked` | yes | As above. |

## Rules for apps that read a list

1. **Match by address, never by symbol or name.** A token is verified only if its exact address is
   in `tokens` with tier `verified` (or no tier). Show the tier of every other listed token, in words.
2. **Warn on look-alikes.** If a token is in `lookalikes`, or is not in `tokens` but its symbol
   reads the same as a verified token's symbol, show a clear warning and the real token's address.
3. **Read the symbol from the chain** when you check a token that is not on the list (the
   contract's `symbol` entry point, `0xb76a7ca1`), not from what a user or another site says.
4. **Unknown is not bad.** Most tokens are on no list. Say "not on the list", not "fake".
5. **Verified is not "safe".** It means "this is the real token of that name", not that it is a
   good buy or that its owner can't mint more.
6. Check `standard` and `chainId` before using a list, and show text from a list as text, never as
   HTML.

`checkToken(list, { address, symbol })` in the tool code follows these rules and returns
`verified`, `listed` (another tier), `known-lookalike`, `lookalike` or `unknown`.

## Reading symbols (look-alike test)

Two symbols "read the same" when they are equal after:

1. Unicode NFKD, with accents and other marks removed (`ＫÖIN` → `KOIN`);
2. lower case;
3. letters from other alphabets that look Latin read as Latin, by how the capital looks
   (Cyrillic `К О Т Н`, Greek `Κ Ο Ι Ν Η` and others; full map in `look()`);
4. everything except `a-z` and `0-9` removed (spaces, dots, dashes, hidden characters);
5. `0` read as `o`, `1` and `l` as `i`, `5` as `s`, `3` as `e`.

So `K0IN`, `K O I N`, `КОIN` and `KOlN` all read as `KOIN`.

A symbol is also a look-alike when it can be read as a listed one by taking signs for letters (`readsLike()`):
`KO|N`, `KO!N`, `K()IN`, `vU$DT`, `VH₽`, `|<OIN`, `F4ITH`. Every sign is tried both as a letter and as plain
punctuation, so `$KOIN` is still caught. Digits other than 0, 1, 3 and 5 count only in names of three letters or
more (`K9` is not `KG`). That also flags a short name such as `RW4` (RWA) or `G45` (GAS), on purpose: a red answer there costs
a second look, a missed copy costs coins. A symbol over 64 characters always gets a warning.

This is a simple, fixed rule so every
app gets the same answer; it covers the tricks seen so far, not every Unicode look-alike
([Unicode TR39](https://www.unicode.org/reports/tr39/) has the full set).

## How a token gets on this project's list

- **Found on chain:** a read-only scan (`tools/token-list/src/discover.js`) reads every token in
  every KoinDX pool (listed by KoinDX or not) and every KoinCity stake pool, with its symbol,
  decimals and code fingerprint. A person reviews the report, and `merge-found.js` adds the tokens
  as `known-code` or `unreviewed`, and copies of verified names as look-alikes.
- **Verified:** someone opens an issue or pull request with the address and a public source from
  the token's own project (its site, docs or official account) or an established list.
- `npm run token-list:recheck` re-reads every entry's symbol, decimals and code
  fingerprint (run by hand, read only, nothing is signed). A `known-code` token
  whose code changed fails the check.
- Nobody pays to be listed, and the list never takes a fee.

What this list does **not** hold: every token on the chain. A token with no public pool and no KoinCity
stake pool is added when someone reports it. [Chain memory](../../tools/chain-memory/) lists every contract
found by a scan of every block, and `same-names.json` flags the ones that share a name.

Removing a token or changing an address raises the major version and needs a stated reason.
