# Gift links

Send KOIN or any token to a friend as a gift with a short note. It goes straight to their wallet (an address
or an @name) and arrives in the next block: nothing to claim, and the friend needs no KOIN (Carl, 2026-12-06:
"Gifts and tips shouldn't need to be claimed. They should just arrive with an informative note").
Friend has no wallet yet? Send a gift link instead: whoever has the link claims it later; until then the giver
can take it back, and after it expires anyone can send it back to the giver.
Page: https://bawcejawn.github.io/Koinos-Tools/gift-links/

## Gifts that just arrive (the default)

- `src/direct.js`: `sendGift` sends ONE token transfer from the giver to the friend with the public memo
  `gift:<note>` (one plain line, at most 100 characters), signed and paid in the giver's own wallet. It reuses
  Pay me links' checks (`tools/pay-links/src/pay.js`, which takes a custom `memo`): koilib's built-in token ABI,
  a dry run for the Mana limit, and every transaction the wallet hands back checked field by field (one transfer,
  this token, amount, receiver and memo, paid by the giver). The block's own receipt says what arrived.
- `giftsReceived(nodeUrl, address)` reads an address's history for transfers to it with a gift memo, counted by
  what the token's events say arrived (`giftsIn`). The page's "Gifts I got" shows them; the wallet history page
  shows "🎁 Gift of 20 KOIN from 1abc…" with the note (`giftTransfer` in `tools/wallet-history/src/history.js`).
- Notes are public on the chain and always shown as text.

## Gift links (for a friend with no wallet yet)

- `contract/assembly/Gifts.ts`: the shared gift contract (template `koinos-tools-gifts/1`, MIT). `create` puts
  tokens in a gift locked to a one-time gift key's address; `claim` checks the gift key's signature of
  "send gift N to wallet W" (with this chain and contract in it) and pays only W; `take_back` returns the
  tokens to the giver (the giver any time while open, anyone after it expires). No owner, no fee, sealed
  code, fee tokens refused, only direct calls act for a person.
- **Free to claim** (Carl, 2026-12-06: receiving a gift must not need KOIN; the sender pays). By default the giver
  adds 0.2 KOIN (`mana_koin`). The claim can then name the gift contract as its payer and the gift key's address as
  its payee, signed by the gift key alone (`claimGiftFree`): the friend needs no KOIN and no wallet app, just an
  address. The contract's `authorize` pays only for one good claim of that gift: one operation, the gift's own
  key as payee and only signer, its first transaction ever, a Mana limit from 0.1 KOIN up to the KOIN the giver
  added (at most 0.5), nothing padded, and a claim signature that will pass. A claim used about 6 million Mana
  (0.06 KOIN) on a local chain. KOIN spent as Mana can't move until it refills, so the giver's KOIN stays in the
  contract once a paid claim used or tried it, even when that claim failed (a node may still put a failed claim
  in a block), and the part the claim did not use stays too (audit AB-018); otherwise (claimed from a wallet that pays its own Mana, or taken
  back) it goes back to the giver. No helper and no one else funds anything. `contract/messages.js` is the one source for
  its messages; `node scripts/contract-codegen.js tools/gift-links/contract` writes the rest.
- `contract/wasm.sha256`: the published build. The page refuses any other code.
- `src/gifts.js`: the gift key (`newGiftKey`), the link (`giftLink`, `readGiftLink`; the key is after the `#`),
  the claim signature (`claimDigest`, `signClaim`), reads (`readGiftContract`, `findGiftByKey`, `listAccountGifts`),
  and the checked actions (`createGift`, `claimGift`, `takeBackGift`, `deployGifts`), built on the escrow's
  checked signing path (`signAndSend`). Transactions are always signed in the person's own wallet; the gift key
  only ever signs a claim.

## Build and test

```sh
npm run build:gift-contract   # pinned compiler; the build must match contract/wasm.sha256
npm run test:gift-links       # local chain in Docker + the page in Chromium
```

## Put it on a network

One gift contract serves everyone on a network. The page's Advanced section, "Set up the gift contract",
uploads the published build from a NEW Kondor account (its address becomes the gift contract; the KOIN
it holds for Mana stays there) and, in the same transaction, sets it up with the network's KOIN address
(`initialize`; on mainnet the page uses the real KOIN, 19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK). On mainnet Carl does this himself; then its address goes in
`DEPLOYMENTS.mainnet` in `src/gifts.js`. Opening that section shows, from the chain's live prices, the KOIN the
upload needs (`giftsUploadKoin()`, the same rule as the claims contract's `uploadCost()`; about 57.4 KOIN at
Dec 8 2026 prices): send the new account exactly that, since whatever is left stays there for good. The steps
are the same as the claims contract's (see `tools/airdrop-claims/README.md`, "Uploading it on mainnet"), on
https://bawcejawn.github.io/Koinos-Tools/gift-links/, with Kondor opening twice (a free test run, then the upload).

## Use it in code

```js
import { sendGift, giftsReceived } from './src/direct.js';

// the default: straight to their wallet, with a note (your wallet signs and pays the Mana)
await sendGift({ provider, signer, from: signer.getAddress(), to: FRIEND, token: KOIN, raw: 20_00000000n, note: 'Happy birthday', network: 'mainnet' });
// their side: every gift with its note
const { gifts } = await giftsReceived(nodeUrl, FRIEND);
```

Gift links:

```js
import { createGift, claimGift, claimGiftFree, giftLink, newGiftKey, readGiftLink } from './src/gifts.js';

const gift = newGiftKey();
const link = giftLink({ contract: GIFTS, key: gift.key });
await createGift({ provider, nodeUrl, signer, contract: GIFTS, network: 'mainnet', key: gift.key,
  form: { token: KOIN, amount: '20', days: '30', note: 'Happy birthday' } }); // + 0.2 KOIN so it is free to claim
// the friend, with the link and any address of theirs (no KOIN, nothing to sign):
await claimGiftFree({ provider, nodeUrl, network: 'mainnet', link: readGiftLink(new URL(link).hash), to: FRIEND });
// or from a wallet that pays its own Mana (then the 0.2 KOIN goes back to the giver):
await claimGift({ provider, nodeUrl, signer: friend, network: 'mainnet', link: readGiftLink(new URL(link).hash), to: friend.getAddress() });
```
