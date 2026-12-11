// Turns the node's answers into one plain sentence. Shared with the tests.
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';

// Compared as bytes (audit AB-123): a node may spell the same id in base64 or base64url, padded or not.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function idBytes(text) {
  const s = String(text ?? '').trim().replace(/=+$/, '');
  if (!s || s.length % 4 === 1) return null;
  const out = [];
  let acc = 0;
  let bits = 0;
  for (const ch of s) {
    let v = B64.indexOf(ch);
    if (v < 0) v = ch === '+' || ch === '-' ? 62 : ch === '/' || ch === '_' ? 63 : -1;
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
      acc &= (1 << bits) - 1;
    }
  }
  return out;
}
const MAINNET_BYTES = idBytes(MAINNET_CHAIN_ID);
const isMainnetId = (id) => {
  const x = idBytes(id);
  return Boolean(x && x.length === MAINNET_BYTES.length && x.every((v, i) => v === MAINNET_BYTES[i]));
};

export function describeHead(head, chain) {
  const height = Number(head?.result?.head_topology?.height ?? 0);
  const chainId = chain?.result?.chain_id;
  if (typeof chainId !== 'string' || !Number.isSafeInteger(height)) {
    return { ok: false, text: 'Something answered at 127.0.0.1:8280, but it is not a Koinos node.' };
  }
  if (isMainnetId(chainId)) {
    return { ok: false, text: 'The node at 127.0.0.1:8280 is a MAINNET node, not the local test chain.' };
  }
  return { ok: true, text: `Your local test chain is running. Latest block: ${height}.` };
}
