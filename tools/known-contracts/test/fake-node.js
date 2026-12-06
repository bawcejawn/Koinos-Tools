// A pretend node for the known contracts tests. No network, no keys.
// Answers get_contract_metadata in the chain's layout (multihash fingerprint, flags).
/** codes: { address: sha256 hex | null }. Returns { fetchFn, calls }. */
export function fakeNode(codes, chainId = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==') {
  const calls = [];
  const fetchFn = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push(method);
    let result;
    if (method === 'chain.get_chain_id') result = { chain_id: chainId };
    else if (method === 'chain.invoke_system_call') {
      const args = Buffer.from(params.args, 'base64url');
      const addr = Object.keys(codes).find((a) => Buffer.from(args).includes(Buffer.from(bs58(a))));
      const sha = addr ? codes[addr] : null;
      result = sha ? { value: Buffer.concat([Buffer.from([0x0a, 0x24, 0x0a, 0x22, 0x12, 0x20]), Buffer.from(sha, 'hex')]).toString('base64url') } : {};
    } else throw new Error(method);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
  return { fetchFn, calls };
}
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function bs58(s) {
  let n = 0n;
  for (const ch of s) n = n * 58n + BigInt(ALPHABET.indexOf(ch));
  const hex = n.toString(16).padStart(48, '0');
  return [0, ...hex.match(/../g).map((h) => parseInt(h, 16))];
}

