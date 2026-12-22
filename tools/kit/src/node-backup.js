// A second public node behind the first, for page libraries that take one node address and a `fetchFn`.
// Give them backupFetch(): calls to a public node that is down, too busy or silent are sent to the next one, and
// the page keeps using the node that answered. A node the person typed is never swapped for another.
// Read calls only: a call that could change the chain is never sent twice (it goes to the first node, once).

import { NETWORKS, READ_METHODS } from './chain-read.js';

export const PUBLIC_NODES = NETWORKS.mainnet.nodes;
export const NODE_WAIT_MS = 6_000; // how long one node may stay silent before the next is asked

const clean = (url) => String(url).replace(/\/+$/, '');
const isRead = (init) => {
  try {
    return READ_METHODS.includes(JSON.parse(init?.body).method);
  } catch {
    return false;
  }
};
/** Down or too busy: worth asking another node. Anything else is the node's real answer. */
const isDown = (res) => res.status === 429 || res.status >= 500;

export function backupFetch({ nodes = PUBLIC_NODES, fetchFn = (...a) => globalThis.fetch(...a), waitMs = NODE_WAIT_MS } = {}) {
  const list = nodes.map(clean);
  let first = 0; // the node that answered last
  async function ask(node, init) {
    const controller = new AbortController();
    const stop = () => controller.abort();
    if (init.signal?.aborted) stop();
    init.signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, waitMs);
    try {
      return await fetchFn(node, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
  return async function fetchWithBackup(url, init = {}) {
    if (!list.includes(clean(url)) || !isRead(init)) return fetchFn(url, init);
    let last;
    const start = first;
    for (let i = 0; i < list.length; i += 1) {
      const at = (start + i) % list.length;
      try {
        const res = await ask(list[at], init);
        if (!isDown(res)) {
          first = at;
          return res;
        }
        last = { res };
      } catch (error) {
        if (init.signal?.aborted) throw error; // the caller gave up: do not ask anyone else
        last = { error: error?.name === 'AbortError' ? new Error('no answer from the node') : error };
      }
    }
    if (last.res) return last.res; // every node is down or busy: the caller sees the last answer
    throw last.error;
  };
}
