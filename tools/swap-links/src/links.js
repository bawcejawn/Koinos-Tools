// Swap links and swap box for A Few Pools. LINK ONLY: this builds web addresses and an embed snippet that
// point at afewpools.com. It reads no chain, signs nothing and runs none of A Few Pools' code. The swap itself
// always happens on afewpools.com, in the reader's own wallet.
//
// A Few Pools' public link format (read from its site, 2026-12-06):
//   swap page:  https://afewpools.com/swap.html?from=<token>&to=<token>&amount=<number>
//   swap box:   https://afewpools.com/embed.html?from=<token>&to=<token>&amount=<number>&theme=light|dark
// <token> is a symbol or a token address; we always write the address. Only A Few Pools' official tokens work
// in the box (below; every one is on this site's verified token list, a test checks).
//
// No dependencies: runs in Node 22+ and in the browser.

export const SITE = 'https://afewpools.com/';

// A Few Pools' official Koinos tokens, KOIN first. Addresses match site/token-list/mainnet.json.
export const TOKENS = Object.freeze([
  Object.freeze({ symbol: 'KOIN', address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK' }),
  Object.freeze({ symbol: 'vUSDT', address: '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh' }),
  Object.freeze({ symbol: 'vUSDC', address: '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj' }),
  Object.freeze({ symbol: 'VHP', address: '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq' }),
  Object.freeze({ symbol: 'vETH', address: '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG' }),
  Object.freeze({ symbol: 'UP', address: '17t977jJZ7DYKPQsjqtStbpvmde1DditXW' }),
  Object.freeze({ symbol: 'RLE', address: '1Ee4FLRyLWEhmhGZzwiRe82yXtJmq5J7yJ' }),
  Object.freeze({ symbol: 'KOINDX', address: '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg' }),
]);

/** A token by symbol or address (any letter case), or null. */
export function findToken(x) {
  const s = String(x ?? '').trim().toLowerCase();
  if (!s || s.length > 64) return null;
  return TOKENS.find((t) => t.symbol.toLowerCase() === s || t.address.toLowerCase() === s) ?? null;
}

/** A plain positive number with at most 8 decimals, as text ('' for none). Throws on anything else. */
export function cleanAmount(x) {
  const s = String(x ?? '').trim();
  if (s === '') return '';
  if (!/^\d{1,15}(\.\d{1,8})?$/.test(s)) throw new Error('The amount must be a plain number, like 10 or 2.5 (at most 8 decimals).');
  const t = s.replace(/^0+(?=\d)/, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  if (!/[1-9]/.test(t)) throw new Error('The amount must be more than 0.');
  return t;
}

function pair(from, to) {
  const a = findToken(from);
  const b = findToken(to);
  if (!a) throw new Error('Pick the token you pay from the list.');
  if (!b) throw new Error('Pick the token you get from the list.');
  if (a.address === b.address) throw new Error('Pick two different tokens.');
  return [a, b];
}

/** The link to A Few Pools' swap page with the swap filled in. ref (optional) names where the visitor came from. */
export function swapLink({ from, to, amount = '', ref = '' } = {}) {
  const [a, b] = pair(from, to);
  const u = new URL('swap.html', SITE);
  u.searchParams.set('from', a.address);
  u.searchParams.set('to', b.address);
  const n = cleanAmount(amount);
  if (n) u.searchParams.set('amount', n);
  if (ref) {
    if (!/^[a-z0-9-]{1,32}$/.test(ref)) throw new Error('ref must be up to 32 small letters, digits or dashes.');
    u.searchParams.set('ref', ref);
  }
  return u.href;
}

/** The address of A Few Pools' swap box. */
export function embedUrl({ from, to, amount = '', theme = 'dark' } = {}) {
  const [a, b] = pair(from, to);
  const u = new URL('embed.html', SITE);
  u.searchParams.set('from', a.address);
  u.searchParams.set('to', b.address);
  const n = cleanAmount(amount);
  if (n) u.searchParams.set('amount', n);
  if (theme === 'light') u.searchParams.set('theme', 'light');
  return u.href;
}

const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The HTML snippet to paste into a website: A Few Pools' swap box in a frame. The box opens afewpools.com in a
 * new tab to swap; nothing is signed inside the frame. The sandbox lets it run and open that tab, nothing more.
 */
export function embedSnippet(options = {}) {
  const src = embedUrl(options);
  return `<iframe src="${attr(src)}" title="Swap on A Few Pools" width="360" height="420" style="border:0;max-width:100%" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe>`;
}

/** A plain link snippet (for places that do not allow frames, like most forums). */
export function linkSnippet(options = {}) {
  const href = swapLink(options);
  const [a, b] = pair(options.from, options.to);
  return `<a href="${attr(href)}" target="_blank" rel="noopener">Swap ${a.symbol} for ${b.symbol} on A Few Pools</a>`;
}
