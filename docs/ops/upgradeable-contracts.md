# Setting up and upgrading Koinos Tools' own contracts (for Carl)

Four contracts are run by Koinos Tools for everyone. Each gets **its own new address and its own Mana**, and each can
be **upgraded openly** (Carl, 2026-12-16):

| Contract | Page | What it does |
| --- | --- | --- |
| Gift links | `gift-links/` (Set up step) | Holds gifts until the link is claimed or taken back |
| Airdrop claims | `airdrop-claims/` (Set up step) | Holds airdrops until each wallet claims |
| Egg basket (the site's own) | `egg-hunt/` (Make a basket step) | Holds the site's hidden egg rewards |
| Mana Station | `mana-sponsor/` (step 6) | Pays Mana for the senders you pick |

The shared DAO and every contract other people set up are **sealed for good**: nobody can ever change their code.

## The upgrade rule, in plain words

- A separate Kondor account, used **only** for upgrades (not your owner wallet 17Ufp7…), is the **upgrade wallet**.
- To change a contract's code, the upgrade wallet first **announces** the new code's fingerprint on chain. Everyone can
  see it on the contract's page.
- The new code can be uploaded only **2 days later**, and only within the **7 days** after that. Only the exact code
  that was announced, and only a build this repo published, is accepted.
- The upgrade wallet can **cancel** an announcement, **hand the role** to another wallet (that wallet must accept it),
  or **seal** the contract for good. Sealing can never be undone.
- The contract's own key can do nothing after set-up, and the upgrade wallet can't move coins by itself. But new code
  could change the rules for everything the contract holds, which is why every upgrade is announced 2 days ahead and
  shown on the contract's page. While code Koinos Tools did not publish is announced, the pages still let people claim
  and take back what is theirs, but put nothing new in. Keep `KT upgrades` offline and use it for nothing else.

## Before you start (once)

Steps 2 to 5 are done: `KT upgrades` is `17tvFkExxH9ZgwJhVWm9NkTRca27QvkDwt`, in `UPGRADERS.mainnet` in the code.

1. Wait until the audit says these four contracts are clean (Carl's rule: everything audited first).
2. In Kondor, click your account name at the top, then **Add account** (or **Create account**). Name it
   `KT upgrades`. This is the upgrade wallet. Don't use it for anything else.
3. Copy its address (click the address to copy it) and send it to Claude in the project chat. The address is public;
   never send a key or recovery words.
4. Claude opens a pull request that writes this address into the code (`UPGRADERS.mainnet` in `tools/kit/src/upgrade.js`).
   Until it is merged and live, every mainnet set-up is sealed for good, and the pages refuse any upgrade wallet.
   That same pull request clears the egg hunt for mainnet (it is switched off until the audit).
5. Merge that pull request. Wait until your PC runner has published it (about 30 minutes).

## Set up each contract (repeat for all four)

1. In Kondor, add a **new** account for this contract (name it after the contract, for example `KT gift links`). Each
   contract needs its own new account. Never reuse one.
2. Open the contract's page on https://koinos-tools.pages.dev (table above) and go to its set-up step.
3. Read the **⚡ Mana** line: it shows how much KOIN the upload needs. From your owner wallet, send that much KOIN to the
   new account. (Mana Station also needs KOIN to pay other people's Mana: send that after set-up, on its page.)
4. Click **Connect Kondor** and pick the new account in the **New account** list.
5. In **Upgrade wallet**, paste the `KT upgrades` address. (Leave it empty only if you want this contract sealed
   for good instead.)
6. Tick the box, click the set-up button, check the "Check before you sign" box, and sign in Kondor.
7. When it says it is done, copy the new contract's address and send it to Claude. Claude checks it on chain
   (read only) and opens a pull request that makes the page use it.

## Upgrading later

1. Claude builds and tests the new code and tells you its fingerprint. You merge the pull request.
2. On the contract's page, open **Upgrades**. Connect the `KT upgrades` account in Kondor.
3. Click **Announce the newest build**, check, and sign. The page now shows the announcement to everyone.
4. After 2 days (and within 7), open **Upgrades** again with `KT upgrades` connected, click **Upload the announced build**, check, and sign.
   The page refuses an upload that is too early, too late, or not the announced code.
5. Changed your mind? Click **Cancel the announcement** at any time before the upload.

## Hand over or seal

- **Hand over**: in **Upgrades**, type the new wallet and click **Offer the role**, sign with `KT upgrades`. Then connect the new
  wallet and click **Take the offered upgrade role**.
- **Seal for good**: type `SEAL` and click **Seal for good**, then sign. Nobody can ever change the code again.

Tests: `npm run test:upgrade-rule` runs all of this on a local test chain for the four contracts, plus a sealed copy
of each.
