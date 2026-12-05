// A pretend mainnet node for the portfolio tests: balances and history from the wallet scanner's
// pretend node, KoinDX pools from the swap and quote tool's real mainnet fixture (read only,
// 2026-12-05). No network, no keys.
import { readFileSync } from 'node:fs';
import { fixtureNode } from '../../swap-quote/test/fixtures/fixture-node.js';
import { fakeNode } from '../../wallet-scanner/test/fake-node.js';
import { MAINNET } from '../src/portfolio.js';

const FIX = JSON.parse(readFileSync(new URL('../../swap-quote/test/fixtures/mainnet-2026-12-05.json', import.meta.url), 'utf8'));
const KOINDX = new Set([MAINNET.koindx.periphery, ...FIX.koindx.pairs.map((x) => x.pair).filter(Boolean)]);

// chain: as in wallet-scanner's fakeNode. Returns a fetch function.
export function mainnetNode(chain) {
  const balances = fakeNode(chain);
  const pools = fixtureNode();
  const answer = (body) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, ...body }) });
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method === 'chain.read_contract' && KOINDX.has(params.contract_id)) {
      chain.calls.push({ method, params });
      try {
        return answer({ result: await pools(method, params) });
      } catch (e) {
        return answer({ error: { message: e.message } });
      }
    }
    return balances(url, init);
  };
}
