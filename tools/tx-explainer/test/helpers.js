// Builds test transactions the way koilib does, and a pretend node that also answers the
// transaction explainer's extra read calls. No network, no keys: nothing is signed.
import { readFileSync } from 'node:fs';
import { encodeCall } from '../../abi-registry/src/decode.js';
import { bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { fakeNode } from '../../wallet-scanner/test/fake-node.js';

export { addr, hex } from '../../wallet-scanner/test/fake-node.js';

const root = new URL('../../../', import.meta.url);
export const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
export const registry = read('site/abi-registry/registry.json');
export const abis = Object.fromEntries(registry.abis.map((a) => [a.id, read(`site/abi-registry/${a.file}`)]));
export const files = {
  tokenList: read('site/token-list/mainnet.json'),
  sourceIndex: read('site/source-verification/records/index.json'),
  watchlist: read('site/upgrade-transparency/watchlist.json'),
};

export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';

export async function call(abiId, contract, method, args) {
  return { call_contract: await encodeCall(abis[abiId], contract, method, args) };
}

export function tx(payer, operations, { chainId = MAINNET_CHAIN_ID, rcLimit = '50000000', nonce = 3n, ...extra } = {}) {
  return {
    header: { chain_id: chainId, rc_limit: rcLimit, nonce: bytesToBase64url(encodeMessage([[1, nonce]])), payer },
    operations,
    ...extra,
  };
}

// chain: as in wallet-scanner's fakeNode, plus meta: { address: abiJsonText } and txs: { id: { transaction, block, receipt } }.
export function node(chain) {
  const base = fakeNode(chain);
  const ok = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method === 'contract_meta_store.get_contract_meta') {
      chain.calls.push({ method, params });
      const abi = chain.meta?.[params.contract_id];
      return ok(abi ? { meta: { abi } } : {});
    }
    if (method === 'transaction_store.get_transactions_by_id') {
      chain.calls.push({ method, params });
      const t = chain.txs?.[params.transaction_ids[0]];
      return ok(t ? { transactions: [{ transaction: t.transaction, containing_blocks: [t.block] }] } : { transactions: [{}] });
    }
    if (method === 'block_store.get_blocks_by_id') {
      chain.calls.push({ method, params });
      const t = Object.values(chain.txs ?? {}).find((x) => x.block === params.block_ids[0]);
      return ok({ block_items: [{ receipt: { transaction_receipts: t ? [t.receipt] : [] } }] });
    }
    return base(url, init);
  };
}
