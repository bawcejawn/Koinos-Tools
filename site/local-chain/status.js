// Turns the node's answers into one plain sentence. Shared with the tests.
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';

export function describeHead(head, chain) {
  const height = Number(head?.result?.head_topology?.height ?? 0);
  const chainId = chain?.result?.chain_id;
  if (typeof chainId !== 'string' || !Number.isSafeInteger(height)) {
    return { ok: false, text: 'Something answered at 127.0.0.1:8280, but it is not a Koinos node.' };
  }
  if (chainId === MAINNET_CHAIN_ID) {
    return { ok: false, text: 'The node at 127.0.0.1:8280 is a MAINNET node, not the local test chain.' };
  }
  return { ok: true, text: `Your local test chain is running. Latest block: ${height}.` };
}
