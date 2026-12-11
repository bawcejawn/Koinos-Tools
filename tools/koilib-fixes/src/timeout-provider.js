// A koilib Provider whose node calls cannot hang forever.
//
// koilib's Provider (v10.0.0) has three gaps this class closes:
//  1. No time limit: a node that never answers makes every call wait forever.
//  2. Any error, even a contract's own "not found", counts as a node failure: it moves every later
//     call to the next node (or, with the default onError, gives up on the first one).
//  3. After a failure it may send the same transaction to a second node.
//
// TimeoutProvider keeps koilib's API and error format, and adds:
//  - a time limit per call: 10 s for reads, 20 s for big history reads, 30 s for a submit;
//  - failover only when a NODE fails (timeout, network error, HTTP error, an answer that is not
//    JSON-RPC). An error from the chain itself is passed straight back, like koilib does;
//  - after a failover, a return to the first node once a minute has passed;
//  - a submit that is never sent twice. If it times out or the node fails, a SubmitUnknownError
//    says it may still have gone through, and carries the transaction id to check.
//
// Ideas ported from A Few Pools js/rpc-failover.js (bawcejawn/A-Few-Pools at commit b6b59d7b),
// rewritten for koilib's class; Carl, its copyright holder, released that part under MIT.

import { Provider } from 'koilib';

export const DEFAULT_TIMEOUTS = Object.freeze({
  readMs: 10_000,
  slowMs: 20_000,
  submitMs: 30_000,
  returnToFirstMs: 60_000,
});

// Calls that change the chain. They are never retried on another node.
export const WRITE_METHODS = new Set(['chain.submit_transaction', 'chain.submit_block']);

// Reads that can return up to hundreds of entries and need longer on a busy node.
export const SLOW_METHODS = new Set([
  'account_history.get_account_history',
  'transaction_store.get_transactions_by_id',
  'block_store.get_blocks_by_id',
  'block_store.get_blocks_by_height',
]);

const MAX_MS = 10 * 60_000;

// A node did not give a usable answer. kind: timeout, network, http or not-json-rpc.
export class NodeError extends Error {
  constructor(message, { node, kind, cause, failures } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'NodeError';
    this.node = node;
    this.kind = kind;
    if (failures) this.failures = failures;
  }
}

// A transaction was handed to a node, but the node did not confirm it. It may or may not be on chain.
export class SubmitUnknownError extends Error {
  constructor(message, { node, txId, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'SubmitUnknownError';
    this.node = node;
    this.txId = txId;
  }
}

function checkMs(name, value) {
  if (!Number.isFinite(value) || value <= 0 || value > MAX_MS) {
    throw new TypeError(`${name} must be a number of milliseconds between 1 and ${MAX_MS}, got ${value}`);
  }
  return value;
}

function checkNodes(rpcNodes) {
  const list = Array.isArray(rpcNodes) ? rpcNodes : [rpcNodes];
  if (list.length === 0) throw new TypeError('give at least one node URL');
  for (const url of list) {
    if (typeof url !== 'string' || !/^https?:\/\/[^\s]+$/i.test(url)) {
      throw new TypeError(`node URL must start with http:// or https://, got ${JSON.stringify(url)}`);
    }
  }
  return [...new Set(list)];
}

// Short node name for messages: host and path, no scheme.
const nodeName = (url) => url.replace(/^https?:\/\//i, '');

// Turns a JSON-RPC answer into a result, or throws the chain's error exactly as koilib does.
export function unwrapJsonRpc(json) {
  if (json.result !== undefined) return json.result;
  if (!json.error) throw new Error('undefined error');
  const { message, data } = json.error;
  if (!data) throw new Error(message);
  let dataJson;
  try {
    dataJson = JSON.parse(data);
  } catch {
    dataJson = { data };
  }
  throw new Error(JSON.stringify({ ...(message && { error: message }), ...dataJson }));
}

export class TimeoutProvider extends Provider {
  /**
   * @param {string|string[]} rpcNodes one node URL, or several to fail over between
   * @param {object} [options]
   * @param {number} [options.readMs]   time limit for a normal read (default 10 000)
   * @param {number} [options.slowMs]   time limit for a big history read (default 20 000)
   * @param {number} [options.submitMs] time limit for a submit (default 30 000)
   * @param {number} [options.returnToFirstMs] go back to the first node this long after a failover
   * @param {Function} [options.fetch]  fetch function to use (default: the global fetch)
   * @param {Function} [options.now]    clock, for tests
   */
  constructor(rpcNodes, options = {}) {
    const nodes = checkNodes(rpcNodes);
    super(nodes);
    const t = { ...DEFAULT_TIMEOUTS, ...options };
    this.timeouts = {
      readMs: checkMs('readMs', t.readMs),
      slowMs: checkMs('slowMs', t.slowMs),
      submitMs: checkMs('submitMs', t.submitMs),
      returnToFirstMs: checkMs('returnToFirstMs', t.returnToFirstMs),
    };
    this.fetch = options.fetch ?? ((...args) => globalThis.fetch(...args));
    this.now = options.now ?? (() => Date.now());
    this.failedOverAt = null; // when the last failover happened, or null
    this.nextId = 1;
    // koilib's default onError gives up after the first failure. Here the default is to try each
    // node once; set onError to return true to give up sooner.
    this.onError = () => false;
  }

  timeoutFor(method) {
    // Submits, including dry runs, get the longer limit: the node runs the whole transaction.
    if (WRITE_METHODS.has(method)) return this.timeouts.submitMs;
    if (SLOW_METHODS.has(method)) return this.timeouts.slowMs;
    return this.timeouts.readMs;
  }

  // One POST with a time limit. Returns the parsed JSON-RPC answer or throws a NodeError.
  async post(url, body, ms) {
    const controller = new AbortController();
    let timer;
    // Rejects when time is up, even if a custom fetch ignores the abort signal.
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new DOMException('time limit reached', 'AbortError'));
      }, ms);
    });
    try {
      let response;
      let text;
      try {
        // A plain POST with no custom headers, like koilib's, so browsers need no extra CORS request.
        // The time limit covers both the answer and reading its body.
        const request = (async () => {
          const r = await this.fetch(url, { method: 'POST', body, signal: controller.signal });
          return [r, await r.text()];
        })();
        request.catch(() => {}); // a late failure after the deadline is not an unhandled rejection
        [response, text] = await Promise.race([request, deadline]);
      } catch (cause) {
        if (controller.signal.aborted) {
          throw new NodeError(`The Koinos node ${nodeName(url)} did not answer within ${ms / 1000} seconds.`, { node: url, kind: 'timeout', cause });
        }
        throw new NodeError(`Could not reach the Koinos node ${nodeName(url)} (${String(cause?.message ?? cause).slice(0, 120)}).`, { node: url, kind: 'network', cause });
      }
      // Like koilib, a JSON-RPC answer counts whatever the HTTP status. Anything else is a node failure.
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
      if (!json || typeof json !== 'object' || (json.result === undefined && !json.error)) {
        const kind = response.ok ? 'not-json-rpc' : 'http';
        const why = response.ok ? 'answered with something that is not JSON-RPC' : `answered HTTP ${response.status}`;
        throw new NodeError(`The Koinos node ${nodeName(url)} ${why}.`, { node: url, kind });
      }
      return json;
    } finally {
      clearTimeout(timer);
    }
  }

  async call(method, params) {
    if (this.failedOverAt !== null && this.now() - this.failedOverAt >= this.timeouts.returnToFirstMs) {
      this.currentNodeId = 0;
      this.failedOverAt = null;
    }
    // A dry run (submit with broadcast: false) still hands the node a SIGNED transaction, and a node could
    // broadcast it anyway. Audit AB-146: it goes to one node only, never to a second one after a failure (a failed
    // dry run is just a failure: nothing was sent by us, so it is not a SubmitUnknownError).
    const dryRun = method === 'chain.submit_transaction' && params?.broadcast === false;
    const write = WRITE_METHODS.has(method) && !dryRun;
    const ms = this.timeoutFor(method);
    const body = JSON.stringify({ id: this.nextId++, jsonrpc: '2.0', method, params });
    const tries = write || dryRun ? 1 : this.rpcNodes.length;
    const failures = [];

    for (let attempt = 0; attempt < tries; attempt++) {
      const url = this.rpcNodes[this.currentNodeId];
      let json;
      try {
        json = await this.post(url, body, ms);
      } catch (error) {
        if (write) {
          const txId = method === 'chain.submit_transaction' ? params?.transaction?.id : undefined;
          throw new SubmitUnknownError(
            `The node did not confirm the ${method === 'chain.submit_block' ? 'block' : 'transaction'} (${error.message}) ` +
              'It may still have gone through. Check for it before sending it again.',
            { node: url, txId, cause: error },
          );
        }
        failures.push(error);
        if (attempt === tries - 1) break;
        this.currentNodeId = (this.currentNodeId + 1) % this.rpcNodes.length;
        this.failedOverAt = this.now();
        if (this.onError(error, url, this.rpcNodes[this.currentNodeId])) throw error;
        continue;
      }
      // An answer from the chain itself (result or error): no failover.
      return unwrapJsonRpc(json);
    }

    if (failures.length === 1) throw failures[0];
    throw new NodeError(`No Koinos node answered: ${failures.map((f) => f.message).join(' ')}`, {
      kind: failures[failures.length - 1].kind,
      failures,
    });
  }
}
