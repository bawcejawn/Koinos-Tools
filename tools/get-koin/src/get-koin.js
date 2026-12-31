// Get KOIN safely: the guide's routes and its "what is this address?" check. Runs in Node.js 22+ and in the browser.
// No network: the check works from fixed addresses and this site's own look-alike list (site/token-list/same-names.json,
// passed in by the caller). It never asks for a key, signs or sends anything.

import { addressBytes } from '../../kit/src/chain-read.js';

/** The real KOIN token on Koinos (system contract). */
export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
/** The first KOIN contract from the chain's launch, replaced by the one above: never send it or take it as KOIN. */
export const OLD_KOIN = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';
/** vKOIN: KOIN on Ethereum, made by the Vortex bridge, hacked 2026-12-10 (from site/token-list/mainnet.json). */
export const VKOIN_ETH = '0xa50ad3a559A10f384a5bB2e27516f63E0B937b1A';
export const CHECKED = '2026-12-31';

/**
 * The ways in, by what a person has now. Each step is plain words; `link` is where to do it.
 * `stop` marks a way in that is not safe now: shown first, as a warning.
 * Links to other sites open in a new tab; check them on Official links first.
 */
export const ROUTES = Object.freeze([
  {
    id: 'wallet', icon: '👛', title: 'I have no Koinos wallet yet',
    steps: [
      { text: 'Install Kondor, the Koinos wallet for your browser, from its real page, and make a new wallet.', link: '../official-links/', label: 'Find the real Kondor' },
      { text: 'Write your seed phrase on paper and keep it offline. Nobody, not even support, ever needs it.' },
      { text: 'Copy your address (it starts with 1). Paste it in the check below to make sure it has no typo.' },
      { text: 'Pick one of the other ways in to fill it with KOIN.' },
    ],
  },
  {
    id: 'exchange', icon: '🏦', title: 'I buy on an exchange',
    steps: [
      { text: 'First check that an exchange really trades KOIN today and lets you withdraw it on the Koinos network. When we looked, CoinGecko showed no exchange trading it.', link: 'https://www.coingecko.com/en/coins/koinos', label: 'KOIN on CoinGecko' },
      { text: 'MEXC has listed KOIN since 2022, but we could not confirm it still trades there. From January 9, 2027 US banks and exchanges may not send money or coins to or from MEXC.' },
      { text: 'Buy KOIN there, then choose Withdraw. The network must say Koinos (KOIN), never ERC-20 or anything else.' },
      { text: 'Paste your own Koinos address. Send a small amount first and wait until it arrives.' },
      { text: 'See it arrive in your wallet history, then send the rest.', link: '../wallet-history/', label: 'Wallet history' },
    ],
  },
  {
    id: 'ethereum', icon: '🌉', title: 'I have coins on Ethereum',
    // Checked 2026-12-31: the bridge's Koinos contract was paused on 2026-12-12 (block 41,859,054) and not switched on
    // since; koinos.io/get-koin says not to use Vortex v1 or buy vKOIN. Put a route back only when both have changed.
    stop: 'There is no safe way to move coins from Ethereum to Koinos right now.',
    steps: [
      { text: 'The Vortex bridge was hacked on December 10, 2026: 4.9 million KOIN left it. It has been paused since December 12. Do not use it, even if its site opens.', link: '../vortex-exploit/', label: 'See what happened' },
      { text: 'Do not buy vKOIN (KOIN on Ethereum, Base or Solana). The hack made huge amounts of it out of nothing. The Koinos website gives the same warning.', link: 'https://koinos.io/get-koin', label: 'Read it on koinos.io' },
      { text: 'Already have vKOIN? The bridge cannot turn it back into KOIN while it is paused for now. Anyone who offers to "recover" it for you is a scammer.' },
      { text: 'A way in that works today: someone you know who has KOIN sends you some, straight on Koinos.', link: '../pay-links/', label: 'Make a Pay me link' },
    ],
  },
  {
    id: 'koinos', icon: '🔁', title: 'I already have other Koinos tokens',
    steps: [
      { text: 'Check the token you hold is the real one before you swap it.', link: '../token-list/', label: 'Token list' },
      { text: 'See how deep the pool is, so a big swap does not cost you a bad price.', link: '../pool-depth/', label: 'Pool depth' },
      { text: 'Swap it for KOIN on A Few Pools. Read the amount in Kondor before you sign.', link: 'https://afewpools.com/swap.html', label: 'Swap on A Few Pools' },
    ],
  },
  {
    id: 'friend', icon: '🤝', title: 'A friend will send me some',
    steps: [
      { text: 'Make a Pay me link with your address and the amount, and send it to them.', link: '../pay-links/', label: 'Pay me links' },
      { text: 'Or ask them for a gift link: you claim it even with no KOIN at all.', link: '../gift-links/', label: 'Gift links' },
      { text: 'Getting KOIN is free. Sending uses Mana, which your KOIN gives you.' },
    ],
  },
]);

/** The traps, each with what to do instead. */
export const TRAPS = Object.freeze([
  { icon: '🎭', trap: 'A token named KOIN that is not KOIN.', instead: `Real KOIN lives at ${KOIN} only. Trust the address, never the name.` },
  { icon: '🪦', trap: 'The old KOIN from the chain\'s launch.', instead: `${OLD_KOIN} was replaced long ago. Nobody should pay you in it.` },
  { icon: '🛣️', trap: 'Withdrawing on the wrong network.', instead: 'On an exchange, pick the Koinos network. Sent on the wrong one, coins can be lost for good.' },
  { icon: '🎣', trap: 'Fake bridge and swap sites, and "support" in your messages.', instead: 'Open sites from Official links. No real helper ever asks for your seed phrase.' },
  { icon: '⚡', trap: 'Spending every last KOIN.', instead: 'KOIN is also your Mana. Keep a little so you can still send.' },
]);

const KOINISH = new Set(['koin', 'vkoin', 'wkoin', 'koinos']);

/**
 * What is this address? text: what the person pasted. sameNames: site/token-list/same-names.json (optional).
 * Returns { kind, says } with kind: empty | real-koin | old-koin | fake-koin | vkoin-eth | ethereum | koinos | typo | not.
 */
export async function checkAddress(text, sameNames = null) {
  const t = String(text ?? '').trim();
  if (!t) return { kind: 'empty', says: 'Paste an address first.' };
  if (/^0x[0-9a-fA-F]{40}$/.test(t)) {
    if (t.toLowerCase() === VKOIN_ETH.toLowerCase()) {
      return { kind: 'vkoin-eth', says: 'This is vKOIN on Ethereum, made by the Vortex bridge. Do not buy it: the bridge was hacked on December 10, 2026 and is paused for now, so vKOIN cannot be turned into KOIN now.' };
    }
    return { kind: 'ethereum', says: 'This is an Ethereum address, not a Koinos one. Never send KOIN on the Koinos network to it.' };
  }
  if (!/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(t)) {
    return { kind: 'not', says: 'That is not a Koinos address. Koinos addresses start with 1 and have 26 to 35 letters and numbers.' };
  }
  try {
    await addressBytes(t);
  } catch {
    return { kind: 'typo', says: 'That address has a typo: its last letters do not match. Copy it again, never type it by hand.' };
  }
  if (t === KOIN) return { kind: 'real-koin', says: 'This is the real KOIN token. Any other contract called KOIN is not KOIN.' };
  if (t === OLD_KOIN) return { kind: 'old-koin', says: 'This is the OLD KOIN from the chain\'s launch, replaced long ago. It is not the KOIN people trade today.' };
  for (const n of sameNames?.names ?? []) {
    const koinish = KOINISH.has(String(n?.look ?? '').toLowerCase()) || (n?.symbols ?? []).some((s) => KOINISH.has(String(s).toLowerCase()));
    if (koinish && Array.isArray(n.tokens) && n.tokens.includes(t)) {
      return { kind: 'fake-koin', says: `This token calls itself ${String(n.symbols?.[0] ?? 'KOIN').slice(0, 12)}, but it is not KOIN. Real KOIN is ${KOIN}.` };
    }
  }
  return { kind: 'koinos', says: 'A good Koinos address with no typo. If it is your wallet, this is where KOIN should be sent. It is not KOIN itself.' };
}
