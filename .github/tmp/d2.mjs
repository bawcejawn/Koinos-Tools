import { readHead, readProposals } from './tools/governance/src/governance.js';
import { readMessage, bytesField, fromHex, toBase58, toHex, Writer, toBase64url } from './tools/governance/src/proto.js';
import { readChainAbi, readOnlyRpc } from './tools/abi-registry/src/chain.js';
const url = 'https://api.koinos.io';
const head = await readHead(url);
const props = await readProposals(url);
const td = new TextDecoder();
const names = new Set();
for (const p of props) {
  console.log('PROP', p.id, p.status);
  for (const op of p.operations) {
    if (op.type !== 'call_contract') { console.log('  OP', op.type); continue; }
    const o = {};
    readMessage(fromHex(op.args), { 1: bytesField((b) => { o.name = td.decode(b); }), 2: bytesField((b) => { o.contract = toBase58(b); }) });
    names.add(o.name);
    console.log('  CALL', op.contractId, op.entryPoint.toString(16), JSON.stringify(o));
  }
}
async function rpc(method, params) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await r.json());
}
for (const a of ['1H3DobdV873CM5DtqDkhZMcn8eHgMfHJ1T', '1GArWiQwb1Wn1yB7VBSUfyhJr4Yv9SW8Pj']) {
  const r = await readChainAbi(readOnlyRpc(url), a);
  console.log('META', a, JSON.stringify(r).slice(0, 600));
}
const crypto = await import('node:crypto');
for (const n of names) {
  const args = Buffer.concat([Buffer.from([0x0a, n.length]), Buffer.from(n)]).toString('base64url');
  const pad = args + '='.repeat((4 - args.length % 4) % 4);
  const r = await rpc('chain.read_contract', { contract_id: '1GArWiQwb1Wn1yB7VBSUfyhJr4Yv9SW8Pj', entry_point: 0xb61ca37c, args: pad });
  if (r.error) { console.log('BC', n, 'ERROR', JSON.stringify(r.error).slice(0, 300)); continue; }
  const bytes = Buffer.from(r.result.result, 'base64url');
  const o = {};
  readMessage(new Uint8Array(bytes), { 1: bytesField((b) => { o.name = td.decode(b); }), 2: bytesField((b) => { o.code = b; }), 3: bytesField((b) => { o.abi = td.decode(b); }) });
  const sha = crypto.createHash('sha256').update(o.code).digest('hex');
  let methods = '';
  try { methods = Object.entries(JSON.parse(o.abi).methods).map(([k, v]) => k + '@' + (v['entry-point'] ?? v.entry_point)).join(','); } catch (e) { methods = 'abi parse error ' + e.message; }
  console.log('BC', n, o.name, o.code.length, sha, methods);
}
console.log('HEAD', head.height);
const cp = await rpc('chain.read_contract', { contract_id: '159myq5YUhhoVWu3wsHKHiJYKPKGUrGiyv', entry_point: 1607969807, args: '' });
console.log('POBPARAMS', JSON.stringify(cp));
const r2 = await readChainAbi(readOnlyRpc(url), '1A5BmMqV5jN5zBrdkhQumAfDZBzXLPBeN9');
console.log('FUNDMETA', JSON.stringify(r2).slice(0, 300));
const ns = await rpc('chain.invoke_system_call', { name: 'get_contract_address', args: Buffer.from([0x0a, 11, ...Buffer.from('koinos-fund')]).toString('base64url') + '=' });
console.log('NSFUND', JSON.stringify(ns));
for (const [c, e, label, a] of [['159myq5YUhhoVWu3wsHKHiJYKPKGUrGiyv', 4244088463, 'POBMETA', ''], ['1A5BmMqV5jN5zBrdkhQumAfDZBzXLPBeN9', 776169940, 'FUNDVARS', ''], ['1A5BmMqV5jN5zBrdkhQumAfDZBzXLPBeN9', 1544343095, 'FUNDPROJECTS', ''], ['19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', 1550980247, 'FUNDKOIN', Buffer.concat([Buffer.from([0x0a, 25]), Buffer.from(fromBase58b('1A5BmMqV5jN5zBrdkhQumAfDZBzXLPBeN9'))]).toString('base64url')]]) {
  const pad = a + '='.repeat((4 - a.length % 4) % 4);
  console.log(label, JSON.stringify(await rpc('chain.read_contract', { contract_id: c, entry_point: e, args: pad })).slice(0, 1500));
}
function fromBase58b(s) { const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; let n = 0n; for (const ch of s) n = n * 58n + BigInt(A.indexOf(ch)); let hex = n.toString(16); if (hex.length % 2) hex = '0' + hex; const z = s.match(/^1*/)[0].length; return Buffer.concat([Buffer.alloc(z), Buffer.from(hex, 'hex')]); }
