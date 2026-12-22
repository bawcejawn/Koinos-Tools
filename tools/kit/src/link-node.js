// A node named in a link (?rpc=...). No imports: used in pages and Node.
//
// Anyone can make a link that names their own node. That node could describe a wallet, a lock or a vote in any way it
// likes, and opening it tells its owner who visited. So a page opens by itself only a node on the reader's own
// computer; any other one is filled in, and the reader must check its address and press the button.

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/** true when a node address is on this computer. */
export function isLocalNode(url) {
  try {
    const u = new URL(String(url ?? '').trim());
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && LOCAL_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}
