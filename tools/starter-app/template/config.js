// Your app's settings. Change these to make it yours.
// The node is where the app reads the chain and sends transactions. If you change it, also add it to
// connect-src in index.html (the Content-Security-Policy line), or the browser will block it.
export const CONFIG = Object.freeze({
  name: 'My Koinos app',
  node: 'https://api.koinos.io',
  // KOIN on Koinos mainnet.
  koin: Object.freeze({ symbol: 'KOIN', address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', decimals: 8 }),
  // A second token to show, as an example of reading any token. UP is the Liquidity token of Koinos
  // mainnet; swap it for your own token's address, symbol and decimals.
  extra: Object.freeze({ symbol: 'UP', address: '17t977jJZ7DYKPQsjqtStbpvmde1DditXW', decimals: 8 }),
  // The most Mana one send may use, in KOIN. A KOIN transfer uses far less; this is only a ceiling.
  maxManaKoin: '1',
  // A Mana Station pays your users' Mana, so they need no KOIN: https://koinos-tools.pages.dev/mana-sponsor/
  // Put its address here once it covers your contract or your users. '' = everyone pays with their own Mana.
  manaStation: '',
  // What one of your calls usually costs, in Mana (the Mana calculator on that site shows real costs). The station is
  // asked for this plus 1.5 Mana for its own check, and all of that counts against the user's daily allowance there.
  usualManaKoin: '0.5',
  // Your own contract's address on mainnet (contract/ is an example: a guestbook). '' = its card stays hidden. In
  // practice mode the address comes from `npm run contract:deploy`.
  guestbook: '',
});
