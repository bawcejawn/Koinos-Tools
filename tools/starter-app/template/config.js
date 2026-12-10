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
});
