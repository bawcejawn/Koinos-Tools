// Get KOIN safely: the guide's routes and its "what is this address?" check. Runs in Node.js 22+ and in the browser.
// No network: the check works from fixed addresses and this site's own look-alike list (site/token-list/same-names.json,
// passed in by the caller). It never asks for a key, signs or sends anything.

import { addressBytes } from '../../kit/src/chain-read.js';

/** The real KOIN token on Koinos (system contract). */
export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
/** The first KOIN contract from the chain's launch, replaced by the one above: never send it or take it as KOIN. */
export const OLD_KOIN = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';
/** KOIN on Ethereum, bridged 1:1 by Vortex (from site/token-list/mainnet.json). */
export const VKOIN_ETH = '0xa50ad3a559A10f384a5bB2e27516f63E0B937b1A';
export const CHECKED = '2026-12-09';

/**
 * The ways in, by what a person has now. Each step is plain words; `link` is where to do it.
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
      { text: 'Find an exchange that lists KOIN and lets you withdraw it on the Koinos network. Listings change: check the exchange\'s own page. (MEXC has listed KOIN/USDT since December 2022.)' },
      { text: 'Buy KOIN there, then choose Withdraw. The network must say Koinos (KOIN), never ERC-20 or anything else.' },
      { text: 'Paste your own Koinos address. Send a small amount first and wait until it arrives.' },
      { text: 'See it arrive in your wallet history, then send the rest.', link: '../wallet-history/', label: 'Wallet history' },
    ],
  },
  {
    id: 'ethereum', icon: '🌉', title: 'I have coins on Ethereum',
    steps: [
      { text: `On Ethereum, vKOIN is KOIN that crossed over: its only real address is ${VKOIN_ETH}. ETH and USDT can cross too.` },
      { text: 'Open the Vortex bridge (check the address on Official links first) and connect your Ethereum wallet.', link: '../official-links/', label: 'Check the bridge link' },
      { text: 'Bridge to your Koinos address. vKOIN arrives as KOIN; ETH and USDT arrive as vETH and vUSDT.' },
      { text: 'Swap vETH or vUSDT for KOIN on A Few Pools.', link: 'https://afewpools.com/swap.html?from=vUSDT&to=KOIN', label: 'Swap on A Few Pools' },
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
      return { kind: 'vkoin-eth', says: 'This is vKOIN on Ethereum, the real bridged KOIN. Send it only on Ethereum, or bridge it to Koinos first.' };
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
