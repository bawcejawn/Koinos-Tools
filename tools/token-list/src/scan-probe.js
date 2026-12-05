// Measures what a whole-chain scan for token contracts would cost, without doing it: reads the head
// height, then a few sample batches of blocks, and reports bytes, time, and how many contract
// uploads the samples hold. READ ONLY and small (a handful of requests).
//
//   node tools/token-list/src/scan-probe.js [--node https://api.koinos.io]

import { fileURLToPath } from 'node:url';

// The only node methods this probe sends: it reads, and never changes the chain.
export const READ_METHODS = Object.freeze(['chain.get_head_info', 'block_store.get_blocks_by_height']);

async function rpc(url, method, params) {
  if (!READ_METHODS.includes(method)) throw new Error(`not a read call: ${method}`);
  const started = Date.now();
  // A time limit, so a node that stops answering cannot hang the probe.
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  const body = JSON.parse(text);
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error).slice(0, 300)}`);
  return { result: body.result, bytes: text.length, ms: Date.now() - started };
}

// Counts upload_contract operations in a get_blocks_by_height answer.
export function countUploads(result) {
  let blocks = 0;
  let uploads = 0;
  let txs = 0;
  for (const item of result?.block_items ?? []) {
    blocks += 1;
    for (const tx of item?.block?.transactions ?? []) {
      txs += 1;
      for (const op of tx?.operations ?? []) if (op?.upload_contract) uploads += 1;
    }
  }
  return { blocks, txs, uploads };
}

export async function probe({ urls = ['https://api.koinos.io', 'https://api.koinosblocks.com'], sizes = [100, 20], log = console.log } = {}) {
  const results = [];
  for (const url of urls) {
    let head;
    try {
      head = (await rpc(url, 'chain.get_head_info', {})).result;
    } catch (e) {
      log(`${url}: ${e.message}`);
      continue;
    }
    const height = Number(head.head_topology.height);
    log(`${url}: head height ${height}`);
    // Recent, middle and old blocks: deep history can be slower to serve.
    for (const start of [height - 2000, Math.floor(height / 2), 1000]) {
      for (const size of sizes) {
        try {
          const answer = await rpc(url, 'block_store.get_blocks_by_height', {
            head_block_id: head.head_topology.id, ancestor_start_height: String(start), num_blocks: size, return_block: true, return_receipt: false,
          });
          const counts = countUploads(answer.result);
          results.push({ url, height, start, size, ...counts, bytes: answer.bytes, ms: answer.ms });
          log(`  ${url} from ${start} x${size}: ${counts.blocks} blocks, ${counts.txs} tx, ${counts.uploads} uploads, ${answer.bytes} bytes, ${answer.ms} ms`);
          break;
        } catch (e) {
          log(`  ${url} from ${start} x${size}: failed (${e.message.slice(0, 120)})`);
        }
      }
    }
  }
  const ok = results.filter((r) => r.blocks > 0);
  if (ok.length) {
    const blocks = ok.reduce((a, r) => a + r.blocks, 0);
    const bytes = ok.reduce((a, r) => a + r.bytes, 0);
    const ms = ok.reduce((a, r) => a + r.ms, 0);
    const height = ok[0].height;
    log(`Estimate for a full scan of ${height} blocks: ${((bytes / blocks) * height / 1e9).toFixed(1)} GB, ${((ms / blocks) * height / 3.6e6).toFixed(1)} hours one request at a time`);
  }
  return results;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
  probe(process.argv.includes('--node') ? { urls: [arg('--node')] } : {})
    .catch((e) => { console.error(`Error: ${e.message}`); process.exitCode = 1; });
}
