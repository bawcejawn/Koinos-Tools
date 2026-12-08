// A local EVM test chain for the end-to-end test: Hardhat's node (pinned in ../evm/package.json) on 127.0.0.1.
// Its accounts are Hardhat's public development accounts, unlocked inside the node, so transactions are sent
// with eth_sendTransaction and the test never handles a key. TEST ONLY.
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const EVM = fileURLToPath(new URL('../evm/', import.meta.url));

export async function startEvmChain({ port, chainId = 31337, log = () => {} }) {
  const bin = join(EVM, 'node_modules', 'hardhat', 'internal', 'cli', 'bootstrap.js');
  const child = spawn(process.execPath, [bin, 'node', '--hostname', '127.0.0.1', '--port', String(port), '--config', join(EVM, 'hardhat.config.cjs')], {
    cwd: EVM, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, HARDHAT_DISABLE_TELEMETRY_PROMPT: 'true', HARDHAT_CHAIN_ID: String(chainId) },
  });
  child.stderr.on('data', (d) => log(String(d).trim()));
  const url = `http://127.0.0.1:${port}`;
  // One fresh connection per call (no keep-alive). With fetch's pooled sockets, a long run sometimes reused a socket
  // the node had just closed for idling, and the call failed with "fetch failed" (seen in CI, 2026-12-08).
  const post = (text) => new Promise((resolve, reject) => {
    const req = request(url, { method: 'POST', agent: false, headers: { 'content-type': 'application/json', connection: 'close', 'content-length': Buffer.byteLength(text) } }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(text);
  });
  const raw = async (method, params = []) => {
    const body = await post(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
    if (body.error) throw Object.assign(new Error(body.error.message), { data: body.error.data });
    return body.result;
  };
  for (let i = 0; ; i += 1) {
    try {
      await raw('eth_chainId');
      break;
    } catch (e) {
      if (i > 120) throw new Error(`the EVM test chain did not start: ${e.message}`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  const accounts = await raw('eth_accounts');
  // Sends from an unlocked development account; returns the receipt, or the revert reason as an Error.
  const send = async (from, tx) => {
    const hash = await raw('eth_sendTransaction', [{ from, ...tx }]);
    const r = await raw('eth_getTransactionReceipt', [hash]);
    if (r.status !== '0x1') throw new Error('reverted');
    return r;
  };
  const deploy = async (from, bytecode) => (await send(from, { data: bytecode, gas: '0x1c9c380' })).contractAddress;
  // Moves the chain's clock forward and makes a block.
  const later = async (seconds) => {
    await raw('evm_increaseTime', [seconds]);
    await raw('evm_mine');
  };
  return { url, raw, accounts, send, deploy, later, stop: () => child.kill() };
}

// A revert reason in plain text (Hardhat puts it in the error message).
export async function reverted(promise) {
  try {
    await promise;
    return 'ok';
  } catch (e) {
    return String(e.message);
  }
}
