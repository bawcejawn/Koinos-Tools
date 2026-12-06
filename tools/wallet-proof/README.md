# Prove I own this wallet

Prove a Koinos wallet is yours by signing a short message in your own wallet (Kondor). No coins move,
no Mana is spent, nothing is sent to the chain. Anyone can check the proof from its link.
Page: https://bawcejawn.github.io/Koinos-Tools/wallet-proof/

## How it works

- `src/proof.js` (koilib's `Signer.recoverAddress` and `utils` only; no ABI, no node): writes the message
  (`proofMessage`), reads it back strictly (`readProofMessage`), asks a wallet to sign it (`signProof`,
  proof messages only), checks a proof (`verifyProof`: signature, wallet, challenge, age), and makes and
  reads proof and challenge links (`proofLink`, `readProofLink`, `challengeLink`, `readChallengeLink`).
- The signature is over the SHA-256 of the message, like koilib's `Signer.signMessage`.

## Use it in code

```js
import { readProofLink, verifyProof } from './src/proof.js';

const proof = readProofLink(new URL(linkTheySent).search);
const { ok, findings } = await verifyProof(proof, { expectChallenge: 'Ab3dEf7h' });
```

## Tests

- `npm test`: real signatures with keys made for the test, the message format, every tampering
  (another wallet, edited message, damaged signature, wrong or missing challenge, old or future proofs),
  links, and page safety checks.
- `npm run test:wallet-proof` (Playwright's Chromium): the page in a real browser with a stand-in Kondor
  that signs with a key made for the test: ask, sign, check, and tampered links caught.
