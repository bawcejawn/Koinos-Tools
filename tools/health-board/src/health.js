// Koinos node and block producer health: is each node up, on the right chain, fresh and in step with
// the others, and who has been producing blocks. Works in browsers and in Node.js 22+ (plain fetch,
// no dependencies). READ ONLY: it can only call the read methods in READ_METHODS.
//
// The ideas (a time limit on every call, a node whose head block is old counts as down, compare
// several nodes before trusting one) come from A Few Pools (bawcejawn/A-Few-Pools at commit
// 6b05493, js/rpc-failover.js and bot/src/chain.js); this code is written fresh for this repo.

import { sameChainId } from '../../kit/src/chain-id.js';
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';

// The only node methods this file may call. None of them changes anything.
export const READ_METHODS = new Set(['chain.get_head_info', 'chain.get_chain_id', 'block_store.get_blocks_by_height']);

export const LIMITS = Object.freeze({
  timeoutMs: 10_000, // a node that takes longer than this to answer counts as down
  slowMs: 3_000, // answers, but slowly
  staleMs: 90_000, // its newest block is older than this (Koinos makes a block every few seconds)
  behindBlocks: 20, // this many blocks behind the best node
  aheadBlocks: 100, // more than this many blocks above the middle node (median) can't be true: one node lying (AB-132)
  futureMs: 60_000, // a head block time further in the future than this can't be true either
  dominantShare: 0.5, // one producer made more than this share of recent blocks
  minBlocksForShare: 100, // too few blocks to judge shares
  blocksPerCall: 200, // block_store answers at most 1000 blocks per call; keep answers small
  maxBlocks: 1000,
});

// Status of one node, worst first. "up" means it can be used: ok or slow.
export const STATUSES = ['down', 'wrong-chain', 'untrusted', 'stale', 'behind', 'slow', 'ok'];
export const isUp = (status) => status === 'ok' || status === 'slow';

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{25,40}$/;
const DIGITS = /^\d{1,19}$/;

export const isAddress = (text) => typeof text === 'string' && BASE58.test(text);

// A node failed to give a usable answer. kind: timeout, network, http, bad-answer or chain (the node
// answered with an error).
export class RpcError extends Error {
  constructor(message, kind, extra = {}) {
    super(message);
    this.name = 'RpcError';
    this.kind = kind;
    Object.assign(this, extra);
  }
}

// A node address someone may check: https://, or http:// on this computer only (a browser blocks
// other http:// calls from an https:// page anyway). No user name or password in it. Returns the
// address without a trailing slash, or throws with a plain reason.
export function normalizeNodeUrl(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw new Error('That is not a web address. It should look like https://api.example.com');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('Use an https:// address (http:// only works for a node on this computer).');
  }
  if (url.username || url.password) throw new Error('Leave any user name or password out of the address.');
  if (url.search || url.hash) throw new Error('Leave out anything after ? or # in the address.');
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

// One JSON-RPC call with a time limit. Only methods in READ_METHODS.
export async function rpcCall(url, method, params, { timeoutMs = LIMITS.timeoutMs, fetchImpl = globalThis.fetch } = {}) {
  if (!READ_METHODS.has(method)) throw new Error(`${method} is not a read method this tool may call`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // The time limit covers the whole answer, body included: a node that sends headers and then
  // stalls counts as a timeout too.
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
      body = await res.json();
    } catch (e) {
      if (controller.signal.aborted) throw e;
      throw new RpcError('the answer is not JSON', 'bad-answer');
    }
    if (body && typeof body === 'object' && body.error) {
      const msg = typeof body.error.message === 'string' ? body.error.message.slice(0, 200) : 'error';
      throw new RpcError(`the node answered: ${msg}`, 'chain', { code: body.error.code });
    }
    if (!body || typeof body !== 'object' || !('result' in body)) throw new RpcError('the answer is not JSON-RPC', 'bad-answer');
    return body.result;
  } catch (e) {
    if (controller.signal.aborted) throw new RpcError(`no answer within ${Math.round(timeoutMs / 1000)} s`, 'timeout');
    if (e instanceof RpcError) throw e;
    throw new RpcError('could not connect', 'network', { cause: e });
  } finally {
    clearTimeout(timer);
  }
}

function toNumber(text, what) {
  if (typeof text !== 'string' || !DIGITS.test(text)) throw new RpcError(`bad ${what} in the answer`, 'bad-answer');
  const n = Number(text);
  if (!Number.isSafeInteger(n)) throw new RpcError(`bad ${what} in the answer`, 'bad-answer');
  return n;
}

// Asks one node for its head block and chain id. Never throws: a failure is { ok: false, error }.
export async function checkNode(url, { now = Date.now, ...opts } = {}) {
  const started = now();
  try {
    const [head, chain] = await Promise.all([
      rpcCall(url, 'chain.get_head_info', {}, opts),
      rpcCall(url, 'chain.get_chain_id', {}, opts),
    ]);
    const latencyMs = Math.max(0, now() - started);
    const id = head?.head_topology?.id;
    if (typeof id !== 'string' || !/^0x[0-9a-f]{2,200}$/i.test(id)) throw new RpcError('bad head block id in the answer', 'bad-answer');
    if (typeof chain?.chain_id !== 'string' || !/^[A-Za-z0-9_=-]{10,100}$/.test(chain.chain_id)) {
      throw new RpcError('bad chain id in the answer', 'bad-answer');
    }
    return {
      url,
      ok: true,
      latencyMs,
      chainId: chain.chain_id,
      height: toNumber(head.head_topology.height, 'height'),
      headId: id,
      headTime: toNumber(head.head_block_time, 'block time'),
      lib: head.last_irreversible_block === undefined ? null : toNumber(head.last_irreversible_block, 'irreversible block'),
    };
  } catch (e) {
    return { url, ok: false, latencyMs: Math.max(0, now() - started), error: e.kind ?? 'network', message: String(e.message).slice(0, 200) };
  }
}

// Gives each node a status (see STATUSES) and how far behind the best node it is.
// One lying node can't win (audit AB-132): a head time in the future, or a height far above the middle node's (the
// median: the lower of the two middle ones), is 'untrusted', and the best height is taken from the others only.
export function rateNodes(results, { now = Date.now(), chainId = MAINNET_CHAIN_ID, limits = LIMITS } = {}) {
  const onChain = results.filter((r) => r.ok && sameChainId(r.chainId, chainId));
  const timely = onChain.filter((r) => r.headTime <= now + (limits.futureMs ?? LIMITS.futureMs));
  const heights = timely.map((r) => r.height).sort((a, b) => a - b);
  const median = heights.length ? heights[Math.floor((heights.length - 1) / 2)] : null;
  const believable = (r) => median !== null && r.headTime <= now + (limits.futureMs ?? LIMITS.futureMs) && r.height <= median + (limits.aheadBlocks ?? LIMITS.aheadBlocks);
  const trusted = onChain.filter(believable);
  const best = trusted.length ? Math.max(...trusted.map((r) => r.height)) : null;
  return results.map((r) => {
    let status = 'ok';
    if (!r.ok) status = 'down';
    else if (!sameChainId(r.chainId, chainId)) status = 'wrong-chain';
    else if (!believable(r)) status = 'untrusted';
    else if (now - r.headTime > limits.staleMs) status = 'stale';
    else if (best - r.height > limits.behindBlocks) status = 'behind';
    else if (r.latencyMs > limits.slowMs) status = 'slow';
    return { ...r, status, behind: status !== 'untrusted' && r.ok && sameChainId(r.chainId, chainId) ? best - r.height : null, ageMs: r.ok ? Math.max(0, now - r.headTime) : null };
  });
}

// Reads the newest `count` blocks below a node's head (head included), oldest first, as
// { height, id, time, signer }. Asks in small parts, all anchored to the same head block.
export async function readRecentBlocks(url, { headId, headHeight, count = 500, limits = LIMITS, ...opts }) {
  const want = Math.max(1, Math.min(count, limits.maxBlocks, headHeight));
  const first = headHeight - want + 1;
  const blocks = [];
  for (let start = first; start <= headHeight; start += limits.blocksPerCall) {
    const num = Math.min(limits.blocksPerCall, headHeight - start + 1);
    const result = await rpcCall(url, 'block_store.get_blocks_by_height', {
      head_block_id: headId,
      ancestor_start_height: start,
      num_blocks: num,
      return_block: true,
      return_receipt: false,
    }, opts);
    const items = result?.block_items;
    if (!Array.isArray(items)) throw new RpcError('bad block list in the answer', 'bad-answer');
    for (const item of items) {
      const header = item?.block?.header;
      const signer = header?.signer;
      if (!isAddress(signer)) throw new RpcError('bad block signer in the answer', 'bad-answer');
      blocks.push({
        height: toNumber(item.block_height, 'block height'),
        id: String(item.block_id),
        time: toNumber(header.timestamp, 'block time'),
        signer,
      });
    }
  }
  blocks.sort((a, b) => a.height - b.height);
  if (blocks.length !== want || blocks[0].height !== first) throw new RpcError('the node did not return the blocks asked for', 'bad-answer');
  for (let i = 1; i < blocks.length; i += 1) {
    if (blocks[i].height !== blocks[i - 1].height + 1) throw new RpcError('the node skipped blocks', 'bad-answer');
  }
  return blocks;
}

// Who made the blocks: one row per producer (the address named in each block), most blocks first.
export function producerStats(blocks) {
  const by = new Map();
  for (const b of blocks) {
    const row = by.get(b.signer) ?? { address: b.signer, blocks: 0, lastHeight: 0, lastTime: 0 };
    row.blocks += 1;
    if (b.height > row.lastHeight) {
      row.lastHeight = b.height;
      row.lastTime = b.time;
    }
    by.set(b.signer, row);
  }
  const total = blocks.length;
  const producers = [...by.values()]
    .map((p) => ({ ...p, share: total ? p.blocks / total : 0 }))
    .sort((a, b) => b.blocks - a.blocks || b.lastHeight - a.lastHeight || (a.address < b.address ? -1 : 1));
  const window = total
    ? { blocks: total, fromHeight: blocks[0].height, toHeight: blocks[total - 1].height, fromTime: blocks[0].time, toTime: blocks[total - 1].time }
    : { blocks: 0, fromHeight: null, toHeight: null, fromTime: null, toTime: null };
  return { window, producers };
}

// The best node to read blocks from: up, on the right chain, highest head; fastest first on a tie.
export function pickReadNode(rated) {
  return rated.filter((n) => isUp(n.status)).sort((a, b) => b.height - a.height || a.latencyMs - b.latencyMs)[0] ?? null;
}

// Plain words for each status, for pages and reports.
export const STATUS_TEXT = {
  ok: 'Working',
  slow: 'Working, slow',
  behind: 'Behind the others',
  stale: 'Stuck: no new blocks',
  'wrong-chain': 'Wrong chain',
  untrusted: 'Not believable: its newest block is far ahead of the others or in the future',
  down: 'Not answering',
};

// What is wrong, as a list of alerts. Each has a stable key (code + subject), so the same problem
// seen twice is recognised. level: critical (the whole chain or every node) or warning.
export function assess({ nodes, producers = null, watch = [], limits = LIMITS }) {
  const alerts = [];
  const onChain = nodes.filter((n) => n.status !== 'down' && n.status !== 'wrong-chain' && n.status !== 'untrusted');
  if (!onChain.length) {
    alerts.push({ level: 'critical', code: 'all-down', subject: 'network', text: 'No node on the list answers for Koinos mainnet.' });
  } else if (onChain.every((n) => n.status === 'stale')) {
    alerts.push({ level: 'critical', code: 'chain-stalled', subject: 'network', text: 'No node has a new block: the chain may have stopped.' });
  }
  for (const n of nodes) {
    if (n.status === 'ok' || n.status === 'slow') continue;
    // When the whole chain is stuck, one alert says so; no need for one per node.
    if (n.status === 'stale' && alerts.some((a) => a.code === 'chain-stalled')) continue;
    alerts.push({ level: 'warning', code: `node-${n.status}`, subject: n.url, text: `${n.name ?? n.url}: ${STATUS_TEXT[n.status]}.` });
  }
  if (producers && producers.window.blocks >= limits.minBlocksForShare) {
    const top = producers.producers[0];
    if (top && top.share > limits.dominantShare) {
      alerts.push({
        level: 'warning',
        code: 'producer-dominant',
        subject: top.address,
        text: `One producer made ${Math.round(top.share * 100)}% of the last ${producers.window.blocks} blocks.`,
      });
    }
    for (const address of watch) {
      if (!producers.producers.some((p) => p.address === address)) {
        alerts.push({ level: 'warning', code: 'producer-missing', subject: address, text: `${address} made none of the last ${producers.window.blocks} blocks.` });
      }
    }
  }
  return alerts.map((a) => ({ ...a, key: `${a.code}:${a.subject}` }));
}

// The reviewed list of public nodes (site/health-board/nodes.json). Returns a list of problems.
export const NODE_LIST_FORMAT = 'koinos-node-list/1';
export function validateNodeList(list) {
  const problems = [];
  if (!list || typeof list !== 'object') return ['the node list is not a JSON object'];
  if (list.format !== NODE_LIST_FORMAT) problems.push(`format must be "${NODE_LIST_FORMAT}"`);
  if (typeof list.chainId !== 'string' || !list.chainId) problems.push('chainId is missing');
  if (!Array.isArray(list.nodes) || !list.nodes.length) return [...problems, 'nodes must be a non-empty list'];
  const seen = new Set();
  list.nodes.forEach((n, i) => {
    const where = `nodes[${i}]`;
    if (!n || typeof n !== 'object') return problems.push(`${where} is not an object`);
    if (typeof n.name !== 'string' || !/^[A-Za-z0-9 .()/-]{2,60}$/.test(n.name)) problems.push(`${where}.name must be 2-60 plain characters`);
    let url = null;
    try {
      url = normalizeNodeUrl(n.url);
    } catch (e) {
      problems.push(`${where}.url: ${e.message}`);
    }
    if (url && url !== n.url) problems.push(`${where}.url must be written as ${url}`);
    if (url && !url.startsWith('https://')) problems.push(`${where}.url must be https://`);
    if (seen.has(n.url)) problems.push(`${where}.url is listed twice`);
    seen.add(n.url);
    if (typeof n.operator !== 'string' || !/^[A-Za-z0-9 .()/-]{2,60}$/.test(n.operator)) problems.push(`${where}.operator must be 2-60 plain characters`);
    if (typeof n.source !== 'string' || !n.source.startsWith('https://')) problems.push(`${where}.source must be an https:// link that shows the node is public`);
  });
  return problems;
}
