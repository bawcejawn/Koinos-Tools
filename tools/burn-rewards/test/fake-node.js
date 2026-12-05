// A fake Koinos node for the burn and block reward tests: answers the read calls chain.js makes,
// in the same JSON and protobuf shapes a real node uses. Used by the fast tests and by the page test
// (e2e/), which serves it to the browser in place of the mainnet nodes.
import { createHash } from 'node:crypto';
import { argsBase64, base58Decode, base58Encode, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY, MAINNET, MAINNET_CHAIN_ID } from '../src/chain.js';

function varint(n) {
  let v = BigInt(n);
  const out = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    out.push(b);
  } while (v > 0n);
  return out;
}
export const numField = (field, n) => (BigInt(n) === 0n ? [] : [...varint((field << 3) | 0), ...varint(n)]);
export const bytesField = (field, bytes) => [...varint((field << 3) | 2), ...varint(bytes.length), ...bytes];
export const b64 = (bytes) => argsBase64(Uint8Array.from(bytes));

// A valid Koinos address (correct checksum) made from one byte, for made-up producers.
export function makeAddress(n) {
  const body = new Uint8Array(21);
  body.fill(n, 1);
  const once = createHash('sha256').update(body).digest();
  const twice = createHash('sha256').update(once).digest();
  return base58Encode(Uint8Array.from([...body, ...twice.subarray(0, 4)]));
}
export const PRODUCERS = [makeAddress(1), makeAddress(2), makeAddress(3)];
export const FUND = makeAddress(9);

export const DEFAULT_STATE = {
  chainId: MAINNET_CHAIN_ID,
  koinSupply: 3_000_000_000_000_000n, // 30,000,000 KOIN
  vhpSupply: 3_000_000_000_000_000n, // 30,000,000 VHP
  params: { inflationRate: 39221n, burnPercent: 501000n, blockIntervalMs: 3000n, quantumMs: 10n },
  nextFundPaymentTime: 1_800_000_000_000n,
  fund: true,
  // address -> VHP
  vhp: { [PRODUCERS[0]]: 1_000_000_000_000_000n, [PRODUCERS[1]]: 500_000_000_000_000n, [PRODUCERS[2]]: 100_000_000_000_000n },
  headHeight: 1000,
  // Overrides the KOIN minted to each block's producer (else the PoB formula).
  producerMint: null,
};

// What the PoB contract would mint for one block, from a state.
export function pobMint(s) {
  const virtual = s.koinSupply + s.vhpSupply;
  const bpy = 31_536_000_000n / s.params.blockIntervalMs;
  const fresh = (virtual * s.params.inflationRate / 1_000_000n) / bpy;
  const reward = s.fund ? fresh / 2n : fresh;
  const back = (virtual * s.params.burnPercent) / (bpy * 1_000_000n);
  return { producer: reward + back, fund: fresh - reward, back };
}

function block(s, height) {
  const signer = PRODUCERS[height % 3 === 0 ? 2 : height % 2];
  const mint = pobMint(s);
  const events = [
    { source: MAINNET.vhp, name: 'koinos.contracts.token.burn_event', data: b64([...bytesField(1, base58Decode(signer)), ...numField(2, mint.back)]) },
    { source: MAINNET.koin, name: 'koinos.contracts.token.mint_event', data: b64([...bytesField(1, base58Decode(signer)), ...numField(2, s.producerMint ?? mint.producer)]) },
  ];
  if (s.fund) events.push({ source: MAINNET.koin, name: 'koinos.contracts.token.mint_event', data: b64([...bytesField(1, base58Decode(FUND)), ...numField(2, mint.fund)]) });
  return {
    block_id: `0x${height.toString(16).padStart(64, '0')}`,
    block_height: String(height),
    block: { header: { height: String(height), timestamp: String(1_765_000_000_000 + height * 3000), signer }, transactions: [] },
    receipt: { events },
  };
}

// The JSON-RPC result for one call, or throws { message } for a node error.
export function answer(state, method, params) {
  const s = state;
  if (method === 'chain.get_chain_id') return { chain_id: s.chainId };
  if (method === 'chain.get_head_info') return { head_topology: { id: '0xhead', height: String(s.headHeight) } };
  if (method === 'chain.invoke_system_call') {
    const name = new TextDecoder().decode(decodeFields(base64ToBytes(params.args))[1][0]);
    const address = MAINNET[name];
    if (!address) return {};
    return { value: b64(bytesField(1, bytesField(1, base58Decode(address)))) };
  }
  if (method === 'chain.read_contract') {
    const entry = params.entry_point;
    if (entry === ENTRY.totalSupply) {
      if (params.contract_id === MAINNET.koin) return { result: b64(numField(1, s.koinSupply)) };
      if (params.contract_id === MAINNET.vhp) return { result: b64(numField(1, s.vhpSupply)) };
    }
    if (entry === ENTRY.balanceOf && params.contract_id === MAINNET.vhp) {
      const owner = decodeFields(base64ToBytes(params.args))[1][0];
      const who = PRODUCERS.concat(Object.keys(s.vhp)).find((a) => base58Decode(a).every((b, i) => b === owner[i]));
      return { result: b64(numField(1, s.vhp[who] ?? 0n)) };
    }
    if (params.contract_id === MAINNET.pob && entry === ENTRY.getConsensusParameters) {
      const p = s.params;
      return { result: b64(bytesField(1, [...numField(1, p.inflationRate), ...numField(2, p.burnPercent), ...numField(3, p.blockIntervalMs), ...numField(4, p.quantumMs)])) };
    }
    if (params.contract_id === MAINNET.pob && entry === ENTRY.getMetadata) {
      return { result: b64(bytesField(1, [...bytesField(1, [1, 2]), ...bytesField(2, [3]), ...numField(3, 1_765_000_000_000n), ...numField(4, s.nextFundPaymentTime)])) };
    }
    throw new Error('unknown entry point');
  }
  if (method === 'block_store.get_blocks_by_height') {
    const items = [];
    for (let h = params.ancestor_start_height; h < params.ancestor_start_height + params.num_blocks; h += 1) items.push(block(s, h));
    return { block_items: items };
  }
  throw new Error(`method not found: ${method}`);
}

// A fetch() that answers like a node. calls collects every { method, params }.
export function fakeFetch(state = DEFAULT_STATE, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    let body;
    try {
      body = { jsonrpc: '2.0', id: 1, result: answer(state, method, params) };
    } catch (e) {
      body = { jsonrpc: '2.0', id: 1, error: { code: -32603, message: e.message } };
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}
