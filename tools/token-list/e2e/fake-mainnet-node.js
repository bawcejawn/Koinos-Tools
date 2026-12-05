// A stand-in Koinos mainnet node with 25 blocks (TOKEN uploaded at 3 and upgraded at 20 with new
// code that may approve its own upgrades; OTHER, not a token, at 11), for the contract scan's tests.
// Imported by tools/token-list/test/chain-scan.test.js. Run directly, it answers JSON-RPC on
// 127.0.0.1:<port> (default 8399): the Windows CI job points scan.ps1 at it.
//
//   node tools/token-list/e2e/fake-mainnet-node.js 8399

import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { utils } from 'koilib';
import { ENTRY_POINTS, MAINNET_CHAIN_ID } from '../src/token-list.js';

export const TOKEN = '1Ee4FLRyLWEhmhGZzwiRe82yXtJmq5J7yJ';
export const OTHER = '1HpqHhCQPqeJf15MwAGF6RmhJ9aet8Hd5k';
export const HASH = 'ad3776a10baeca82b244292daef4217fc09071e1faa920838f1d979c9ea223dc';
const b64 = (bytes) => utils.encodeBase64url(Uint8Array.from(bytes));
const str = (s) => { const b = [...Buffer.from(s)]; return b64([0x0a, b.length, ...b]); };

// A stand-in node with 25 blocks: TOKEN uploaded at 3 and again at 20, OTHER (not a token) at 11.
export function fakeNode({ calls = [], chainId = MAINNET_CHAIN_ID, failFirst = 0 } = {}) {
  let failures = failFirst;
  const uploads = { 3: TOKEN, 11: OTHER, 20: TOKEN };
  return async (method, params) => {
    calls.push({ method, params });
    if (method === 'chain.get_chain_id') return { chain_id: chainId };
    if (method === 'chain.get_head_info') return { head_topology: { id: '0xhead', height: '25' } };
    if (method === 'block_store.get_blocks_by_height') {
      if (failures > 0) { failures -= 1; throw new Error('busy'); }
      const start = Number(params.ancestor_start_height);
      const items = [];
      for (let h = start; h < start + params.num_blocks && h <= 25; h += 1) {
        const upgrade = h === 20 ? { bytecode: 'AQID', abi: '{}', authorizes_upload_contract: true } : {};
        const ops = uploads[h] ? [{ upload_contract: { contract_id: uploads[h], bytecode: 'AA', ...upgrade } }] : [{ call_contract: {} }];
        items.push({ block_height: String(h), block: { header: { height: String(h) }, transactions: [{ id: `0xtx${h}`, operations: ops }] } });
      }
      return { block_items: items };
    }
    if (method === 'chain.invoke_system_call') {
      const hash = [0x12, 0x20, ...Buffer.from(HASH, 'hex')];
      const object = [0x0a, hash.length, ...hash];
      return { value: b64([0x0a, object.length, ...object]) };
    }
    if (method === 'chain.read_contract') {
      if (params.contract_id !== TOKEN) throw new Error('entry point not found');
      if (params.entry_point === ENTRY_POINTS.symbol) return { result: str('RLE') };
      if (params.entry_point === ENTRY_POINTS.name) return { result: str('RL-ENERGY') };
      return { result: b64([0x08, 8]) };
    }
    throw new Error(`unexpected ${method}`);
  };
}


if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.argv[2] ?? 8399);
  const node = fakeNode();
  createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      let id = null;
      let answer;
      try {
        const msg = JSON.parse(body);
        id = msg.id;
        answer = { jsonrpc: '2.0', id, result: await node(msg.method, msg.params) };
      } catch (e) {
        answer = { jsonrpc: '2.0', id, error: { code: -32000, message: e.message } };
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer));
    });
  }).listen(port, '127.0.0.1', () => console.log(`fake mainnet node on http://127.0.0.1:${port}`));
}
