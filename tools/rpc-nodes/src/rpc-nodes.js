// Public Koinos node list for apps: which public API nodes work right now, best first, and a small
// read-only failover client. Works in browsers and in Node.js 22+ (plain fetch, no dependencies).
//
// The list of nodes is the health board's reviewed list (site/health-board/nodes.json). The health
// board's scheduled GitHub check (every hour) also writes the ranked file this tool defines,
// rpc-nodes.json (format koinos-rpc-nodes/1), published at PUBLISHED_URL. An app reads it, takes the
// node order, and falls back to the next node when one fails (koilib-fixes' TimeoutProvider does
// that safely, writes included; createReadClient below does it for reads).
//
// Failover rules (from A Few Pools js/rpc-failover.js, ideas only, written fresh here): a time limit
// on every call; move to the next node only when a node fails (no answer, HTTP error, busy), never
// when the chain itself refuses a request (every node would say the same); and never send a
// transaction twice: writes are refused here (use koilib-fixes' TimeoutProvider for those).

import { MAINNET_CHAIN_ID, RpcError, isUp, normalizeNodeUrl, validateNodeList } from '../../health-board/src/health.js';
import { uptime } from '../../health-board/src/history.js';
import { sameChainId } from '../../kit/src/chain-id.js';

export { MAINNET_CHAIN_ID, RpcError };

export const RPC_NODES_FORMAT = 'koinos-rpc-nodes/1';
export const PUBLISHED_URL = 'https://koinos-tools.pages.dev/rpc-nodes/data/rpc-nodes.json';
// Used when the published file cannot be read: the health board's list, in its own order.
export const FALLBACK_URLS = Object.freeze(['https://api.koinos.io', 'https://api.koinosblocks.com']);
export const MAX_AGE_MS = 3 * 3600_000; // an older published file is not trusted for the order
export const MAX_AHEAD_MS = 10 * 60_000; // nor one dated in the future (clocks differ a little)
export const MAX_NODES = 50;

// Is a published file recent enough to trust its order?
export const isFresh = (data, now = Date.now(), maxAgeMs = MAX_AGE_MS) => now - data.checkedAt <= maxAgeMs && data.checkedAt - now <= MAX_AHEAD_MS;

const DAY_MS = 24 * 3600_000;
// Methods that change the chain. This client never sends them.
export const WRITE_METHODS = new Set(['chain.submit_transaction', 'chain.submit_block']);
const STATUS_RANK = { ok: 0, slow: 1, behind: 2, stale: 3, untrusted: 4, 'wrong-chain': 5, down: 6 };

// The health board's own uptime rule (history.js), rounded for the file.
function uptimeShare(history, url, since) {
  const { share } = uptime({ entries: history?.entries ?? [] }, url, { since });
  return share === null ? null : Math.round(share * 1000) / 1000;
}

// The ranked file, from the health board's newest check (latest.json) and history (history.json).
// Best first: usable now (ok, then slow), then more uptime over the last day, then faster.
export function buildRpcNodes({ list, latest, history, now = latest?.checkedAt ?? Date.now() }) {
  const problems = validateNodeList(list);
  if (problems.length) throw new Error(`the node list has problems: ${problems.join('; ')}`);
  const byUrl = new Map((latest?.nodes ?? []).map((n) => [n.url, n]));
  const nodes = list.nodes.map((n) => {
    const c = byUrl.get(n.url);
    const status = c?.status ?? 'down';
    return {
      name: n.name,
      url: n.url,
      operator: n.operator,
      source: n.source,
      status,
      usable: isUp(status),
      latencyMs: c ? Math.round(c.latencyMs) : null,
      height: c?.ok ? c.height : null,
      behind: c?.behind ?? null,
      uptimeDay: uptimeShare(history, n.url, now - DAY_MS),
      uptimeTwoWeeks: uptimeShare(history, n.url, 0),
    };
  });
  nodes.sort((a, b) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9)
    || (b.uptimeDay ?? 0) - (a.uptimeDay ?? 0)
    || (a.latencyMs ?? Infinity) - (b.latencyMs ?? Infinity)
    || list.nodes.findIndex((x) => x.url === a.url) - list.nodes.findIndex((x) => x.url === b.url));
  return {
    format: RPC_NODES_FORMAT,
    chainId: list.chainId,
    checkedAt: now,
    nodes,
    order: nodes.map((n) => n.url),
  };
}

// Checks a published file before an app uses it. Returns a list of problems.
export function validateRpcNodes(data) {
  const problems = [];
  if (!data || typeof data !== 'object') return ['not a JSON object'];
  if (data.format !== RPC_NODES_FORMAT) problems.push(`format must be "${RPC_NODES_FORMAT}"`);
  if (typeof data.chainId !== 'string' || !data.chainId) problems.push('chainId is missing');
  if (!Number.isSafeInteger(data.checkedAt) || data.checkedAt <= 0) problems.push('checkedAt must be a time in ms');
  if (!Array.isArray(data.nodes) || !data.nodes.length) return [...problems, 'nodes must be a non-empty list'];
  if (data.nodes.length > MAX_NODES) return [...problems, `at most ${MAX_NODES} nodes`];
  if (!Array.isArray(data.order) || data.order.length !== data.nodes.length) problems.push('order must list every node once');
  const urls = new Set();
  data.nodes.forEach((n, i) => {
    let url = null;
    try {
      url = normalizeNodeUrl(n?.url);
    } catch (e) {
      problems.push(`nodes[${i}].url: ${e.message}`);
    }
    if (url && (url !== n.url || !url.startsWith('https://'))) problems.push(`nodes[${i}].url must be an https:// address written plainly`);
    if (url) urls.add(url);
    if (!(n?.status in STATUS_RANK)) problems.push(`nodes[${i}].status is unknown`);
  });
  if (Array.isArray(data.order) && (new Set(data.order).size !== data.order.length || data.order.some((u) => !urls.has(u)))) problems.push('order must list every node once');
  return problems;
}

// The node addresses to use, best first. Nodes that are not usable go last (they may come back).
// A file that is broken, for another chain or older than maxAgeMs is not trusted: then the
// fallback list is used, in its own order. Never returns an empty list.
export function pickNodes(data, { chainId = MAINNET_CHAIN_ID, now = Date.now(), maxAgeMs = MAX_AGE_MS, fallback = FALLBACK_URLS } = {}) {
  if (validateRpcNodes(data).length || !sameChainId(data.chainId, chainId) || !isFresh(data, now, maxAgeMs)) {
    return { urls: [...fallback], fromFile: false };
  }
  const usable = data.nodes.filter((n) => n.usable && isUp(n.status)).map((n) => n.url);
  const rest = data.order.filter((u) => !usable.includes(u));
  return { urls: [...usable, ...rest], fromFile: true, checkedAt: data.checkedAt };
}

// Reads the published file and picks the nodes. Never throws: any problem means the fallback list.
export async function loadNodes({ url = PUBLISHED_URL, fetchImpl = globalThis.fetch, timeoutMs = 5000, ...opts } = {}) {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return pickNodes(await res.json(), opts);
  } catch (e) {
    return { ...pickNodes(null, opts), problem: String(e.message).slice(0, 200) };
  }
}

// A read-only client over several nodes. call(method, params) asks the current node; when it fails
// (no answer in time, cannot connect, HTTP error, not JSON-RPC), it rests that node for cooldownMs and
// asks the next one. An error the chain itself gives (a JSON-RPC error) is returned at once.
export function createReadClient(urls, { timeoutMs = 10_000, cooldownMs = 60_000, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const nodes = urls.map((u) => normalizeNodeUrl(u));
  if (!nodes.length) throw new Error('give at least one node address');
  const restingUntil = new Map();
  let current = 0;

  async function ask(url, method, params) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
      if (!res.ok) throw new RpcError(`HTTP ${res.status}`, 'http', { status: res.status });
      let body;
      try {
        // Still under the time limit: a node that sends headers and then stalls is a timeout too.
        body = await res.json();
      } catch (e) {
        if (controller.signal.aborted) throw e;
        throw new RpcError('the answer is not JSON', 'bad-answer');
      }
      if (!body || typeof body !== 'object') throw new RpcError('the answer is not JSON-RPC', 'bad-answer');
      if (body.error) {
        const msg = typeof body.error.message === 'string' ? body.error.message.slice(0, 300) : 'error';
        throw new RpcError(msg, 'chain', { code: body.error.code, node: url });
      }
      if (!('result' in body)) throw new RpcError('the answer is not JSON-RPC', 'bad-answer');
      return body.result;
    } catch (e) {
      if (controller.signal.aborted) throw new RpcError(`no answer within ${Math.round(timeoutMs / 1000)} s`, 'timeout');
      if (e instanceof RpcError) throw e;
      throw new RpcError('could not connect', 'network', { cause: e });
    } finally {
      clearTimeout(timer);
    }
  }

  async function call(method, params = {}) {
    if (typeof method !== 'string' || !/^[a-z_]+\.[a-z_]+$/.test(method)) throw new Error('not a node method name');
    if (WRITE_METHODS.has(method)) {
      throw new Error(`${method} changes the chain, so it is never retried on another node here. Send it through one node (for example koilib-fixes' TimeoutProvider).`);
    }
    const failures = [];
    const t = now();
    // Nodes not resting first, starting from the last one that worked; resting ones only if all are.
    const order = nodes.map((_, i) => (current + i) % nodes.length);
    const awake = order.filter((i) => (restingUntil.get(i) ?? 0) <= t);
    let refusal = null;
    for (const i of awake.length ? awake : order) {
      try {
        const result = await ask(nodes[i], method, params);
        current = i;
        restingUntil.delete(i);
        return result;
      } catch (e) {
        if (e.kind === 'chain') {
          // An error answer. If a second node says the same, it is the chain refusing the request
          // (every node would): stop. If not, the first node may be broken: the next one is asked.
          // Reads only, so asking another node is safe.
          if (refusal && refusal.message === e.message) throw refusal;
          refusal ??= e;
          failures.push(`${nodes[i]}: ${e.message}`);
          continue;
        }
        restingUntil.set(i, now() + cooldownMs);
        failures.push(`${nodes[i]}: ${e.message}`);
      }
    }
    if (refusal) throw refusal;
    throw new RpcError(`no node answered (${failures.join('; ')})`, 'network', { failures });
  }

  return { call, get current() { return nodes[current]; }, nodes: [...nodes] };
}

// A plain JSON entry for nodes.json, for someone who wants to add their public node by pull request.
export function nodeListEntry({ url, name, operator, source }) {
  const clean = normalizeNodeUrl(url);
  if (!clean.startsWith('https://')) throw new Error('A public node must use https://');
  const plain = (text, what) => {
    const v = String(text ?? '').trim();
    if (!/^[A-Za-z0-9 .()/-]{2,60}$/.test(v)) throw new Error(`${what}: use 2 to 60 letters, numbers, spaces or . ( ) / -`);
    return v;
  };
  const src = String(source ?? '').trim();
  if (!/^https:\/\/[^\s"<>]{4,200}$/.test(src)) throw new Error('Link: an https:// page where you say the node is public');
  const host = new URL(clean).hostname.replace(/[^A-Za-z0-9.-]/g, '-').slice(0, 60);
  return { name: plain(name ?? host.padEnd(2, '-'), 'Name'), url: clean, operator: plain(operator, 'Operator'), source: src };
}
