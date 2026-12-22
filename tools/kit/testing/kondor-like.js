// A stand-in signer for tests that answers like the real Kondor: it signs the transaction, then hands back the
// operations written its own way (keys in another order, base64 with +/ and padding), and the chain id the same way.
// key: a koilib Signer made while the test runs.

const pad = (v) => `${v.replace(/-/g, '+').replace(/_/g, '/')}${'='.repeat((4 - (v.length % 4)) % 4)}`;

function rewrite(o) {
  const u = o.upload_contract;
  const c = o.call_contract;
  if (!u) return { call_contract: { args: pad(c.args ?? ''), entry_point: c.entry_point, contract_id: c.contract_id } };
  const out = { abi: u.abi, bytecode: pad(u.bytecode), contract_id: u.contract_id };
  for (const k of ['authorizes_upload_contract', 'authorizes_transaction_application', 'authorizes_call_contract']) if (u[k] !== undefined) out[k] = u[k];
  return { upload_contract: out };
}

export const kondorLike = (key) => ({
  getAddress: () => key.getAddress(),
  async signTransaction(tx) {
    const signed = await key.signTransaction(JSON.parse(JSON.stringify(tx)));
    return JSON.parse(JSON.stringify({ ...signed, header: { ...signed.header, chain_id: pad(signed.header.chain_id) }, operations: signed.operations.map(rewrite) }));
  },
});
