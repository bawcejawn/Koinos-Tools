# Koinos token list standard (`koinos-token-list/1`)

Status: version 1, 2026-12-05. Open for comments: open an issue or pull request.

A small, open JSON format for saying **which contract address is the real token** of a given name
on Koinos, and **which tokens are known copies**. Any wallet, exchange, explorer or app can read it
for free.

- The list this project keeps: [`site/token-list/mainnet.json`](../../site/token-list/mainnet.json),
  served at **https://bawcejawn.github.io/Koinos-Tools/token-list/mainnet.json** (GitHub Pages sends
  `Access-Control-Allow-Origin: *`, so any website can read it).
- Code that reads and checks a list, with no dependencies:
  [`tools/token-list/src/token-list.js`](../../tools/token-list/src/token-list.js).
- A page for people: https://bawcejawn.github.io/Koinos-Tools/token-list/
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
  "about": "https://bawcejawn.github.io/Koinos-Tools/token-list/",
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
| `tokens` | yes | Verified tokens (below). |
| `lookalikes` | no | Known copies (below). |

### A verified token

| Field | Required | Meaning |
|---|---|---|
| `address` | yes | The token contract's Koinos address. **This is what identifies the token.** Listed once. |
| `symbol` | yes | As the contract reports it: 1 to 16 plain ASCII letters, digits, `.`, `-` or `_`. No two tokens in a list may have symbols that read the same (see "Reading symbols"). |
| `name` | yes | The name the contract reports, up to 64 characters. |
| `decimals` | yes | As the contract reports it, a whole number from 0 to 18. |
| `sources` | yes | At least one `{ name, url }` public page that shows this address belongs to this token. `https://` only. |
| `checked` | yes | When a person last checked the sources, `YYYY-MM-DD`. |
| `website` | no | The project's own site, `https://` only. |
| `apps` | no | `{ name, url }` places where the token is used (bridge, exchange, game). `https://` only. |
| `note` | no | One short sentence, up to 200 characters. |
| `otherChains` | no | The same asset on another chain: `{ chain, symbol, address, note? }`, chain `ethereum` or `solana`. |
| `allowances` | no | `false` when the token has no `approve`/`allowance` (KCS-4). Leave it out otherwise. |
| `logoURI` | no | An `https://` image link. |

Unknown fields are not allowed in version 1, so a typo can't hide.

### A look-alike

| Field | Required | Meaning |
|---|---|---|
| `chain` | yes | `koinos`, `ethereum` or `solana`. |
| `address` | yes | The copy's address. Never also in `tokens`. |
| `symbol` | yes | The name it uses (may contain disguised letters). |
| `looksLike` | yes | The `address` of the real token in this list that it copies. |
| `reason` | yes | Plain words: why it is not the real one. |
| `sources`, `checked` | yes | As above. |

## Rules for apps that read a list

1. **Match by address, never by symbol or name.** A token is verified only if its exact address is
   in `tokens`.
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
`verified`, `known-lookalike`, `lookalike` or `unknown`.

## Reading symbols (look-alike test)

Two symbols "read the same" when they are equal after:

1. Unicode NFKD, with accents and other marks removed (`ＫÖIN` → `KOIN`);
2. lower case;
3. letters from other alphabets that look Latin read as Latin, by how the capital looks
   (Cyrillic `К О Т Н`, Greek `Κ Ο Ι Ν Η` and others; full map in `look()`);
4. everything except `a-z` and `0-9` removed (spaces, dots, dashes, hidden characters);
5. `0` read as `o`, `1` and `l` as `i`, `5` as `s`, `3` as `e`.

So `K0IN`, `K O I N`, `КОIN` and `KOlN` all read as `KOIN`. This is a simple, fixed rule so every
app gets the same answer; it covers the tricks seen so far, not every Unicode look-alike
([Unicode TR39](https://www.unicode.org/reports/tr39/) has the full set).

## How a token gets on this project's list

1. Someone opens an issue or pull request with the address and a public source from the token's
   own project (its site, docs or official account) or an established list such as KoinDX's.
2. The `symbol` and `decimals` are read from the chain. The **Token list mainnet check** workflow
   does this for every entry on each change and every week (read only, nothing is signed).
3. A maintainer merges it. Nobody pays to be listed, and the list never takes a fee.

Removing a token or changing an address raises the major version and needs a stated reason.
