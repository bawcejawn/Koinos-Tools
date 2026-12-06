# Gift links

Give KOIN or any token with a link or QR code. Whoever has the link claims the gift to their own wallet.
Until then the giver can take it back, and after it expires anyone can send it back to the giver.
Page: https://bawcejawn.github.io/Koinos-Tools/gift-links/

## How it works

- `contract/assembly/Gifts.ts`: the shared gift contract (template `koinos-tools-gifts/1`, MIT). `create` puts
  tokens in a gift locked to a one-time gift key's address; `claim` checks the gift key's signature of
  "send gift N to wallet W" (with this chain and contract in it) and pays only W; `take_back` returns the
  tokens to the giver (the giver any time while open, anyone after it expires). No owner, no fee, sealed
  code, fee tokens refused, only direct calls act for a person. `contract/messages.js` is the one source for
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
it holds for Mana stays there). On mainnet Carl does this himself; then its address goes in
`DEPLOYMENTS.mainnet` in `src/gifts.js`.

## Use it in code

```js
import { createGift, claimGift, giftLink, newGiftKey, readGiftLink } from './src/gifts.js';

const gift = newGiftKey();
const link = giftLink({ contract: GIFTS, key: gift.key });
await createGift({ provider, nodeUrl, signer, contract: GIFTS, network: 'mainnet', key: gift.key,
  form: { token: KOIN, amount: '20', days: '30', note: 'Happy birthday' } });
// the friend, with the link:
await claimGift({ provider, nodeUrl, signer: friend, network: 'mainnet', link: readGiftLink(new URL(link).hash), to: friend.getAddress() });
```
