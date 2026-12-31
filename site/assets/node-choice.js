// The "Advanced: network" choice on read-only pages: Koinos mainnet, the local test chain, or a node
// the person types. One copy, so every page checks a typed node address the same way.
export const NODES = {
  mainnet: { url: 'https://api.koinos.io', label: 'Koinos mainnet' },
  local: { url: 'http://127.0.0.1:8280', label: 'Local test chain' },
};

/** The node to read for a choice ('mainnet', 'local' or 'custom'); customText is the typed address. Throws plain words. */
export function nodeUrl(choice, customText = '') {
  if (choice !== 'custom') return NODES[choice].url;
  let url;
  try {
    url = new URL(String(customText).trim());
  } catch {
    throw new Error('The node address must be a full web address, like https://api.example.com');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with https:// or http:// and hold no user name or password.');
  return url.href;
}
