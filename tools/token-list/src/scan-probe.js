// Measures what a whole-chain scan for token contracts would cost, without doing it: reads the head
// height, then a few sample batches of blocks, and reports bytes, time, and how many contract
// uploads the samples hold. READ ONLY and small (a handful of requests).
//
//   node tools/token-list/src/scan-probe.js [--node https://api.koinos.io] [--samples 5] [--batch 1000]

import { fileURLToPath } from 'node:url';

async function rpc(url, method, params) {
  const started = Date.now();
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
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

export async function probe({ url = 'https://api.koinos.io', samples = 5, batch = 1000, log = console.log } = {}) {
  const head = (await rpc(url, 'chain.get_head_info', {})).result;
  const height = Number(head.head_topology.height);
  log(`Head height: ${height}`);
  let size = batch;
  const rows = [];
  for (let i = 0; i < samples; i += 1) {
    const start = Math.max(1, Math.floor((height - size) * ((i + 0.5) / samples)));
    let answer;
    try {
      answer = await rpc(url, 'block_store.get_blocks_by_height', {
        head_block_id: head.head_topology.id, ancestor_start_height: String(start), num_blocks: size, return_block: true, return_receipt: false,
      });
    } catch (e) {
      log(`batch of ${size} at ${start} failed: ${e.message}`);
      if (size > 100) { size = 100; i -= 1; continue; }
      throw e;
    }
    const counts = countUploads(answer.result);
    rows.push({ start, ...counts, bytes: answer.bytes, ms: answer.ms });
    log(`  from ${start}: ${counts.blocks} blocks, ${counts.txs} transactions, ${counts.uploads} uploads, ${(answer.bytes / 1e6).toFixed(2)} MB, ${answer.ms} ms`);
  }
  const blocks = rows.reduce((a, r) => a + r.blocks, 0) || 1;
  const bytesPerBlock = rows.reduce((a, r) => a + r.bytes, 0) / blocks;
  const msPerBlock = rows.reduce((a, r) => a + r.ms, 0) / blocks;
  const estimate = {
    height, batchSize: size,
    totalGB: +((bytesPerBlock * height) / 1e9).toFixed(1),
    hoursOneAtATime: +((msPerBlock * height) / 3.6e6).toFixed(1),
    requests: Math.ceil(height / size),
    uploadsInSamples: rows.reduce((a, r) => a + r.uploads, 0),
    blocksSampled: blocks,
  };
  log(`Estimate for a full scan: ${JSON.stringify(estimate)}`);
  return estimate;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
  probe({ url: arg('--node', 'https://api.koinos.io'), samples: Number(arg('--samples', 5)), batch: Number(arg('--batch', 1000)) })
    .catch((e) => { console.error(`Error: ${e.message}`); process.exitCode = 1; });
}
