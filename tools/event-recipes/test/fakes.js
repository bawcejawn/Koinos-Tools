// Stand-ins for a Koinos node and for GitHub's API, for the fast tests. No network.
import { createHash, randomBytes } from 'node:crypto';
import { base58Decode, base58Encode, base64ToBytes, bytesToBase64url, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY_POINTS } from '../../token-holders/src/holders.js';

const sha = (b) => createHash('sha256').update(b).digest();
export function randomAddress() {
  const body = Buffer.concat([Buffer.from([0]), randomBytes(20)]);
  return base58Encode(Buffer.concat([body, sha(sha(body)).subarray(0, 4)]));
}
export const txId = () => `0x1220${randomBytes(32).toString('hex')}`;

const varint = (n) => {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    out.push(b);
  } while (v > 0n);
  return out;
};
const bytesField = (no, b) => [(no << 3) | 2, ...varint(b.length), ...b];
const numField = (no, n) => [(no << 3), ...varint(n)];

// A KCS transfer event as a node shows it.
export function transferEvent(token, from, to, value) {
  const data = Uint8Array.from([
    ...(from ? bytesField(1, base58Decode(from)) : []),
    ...(to ? bytesField(2, base58Decode(to)) : []),
    ...numField(3, value),
  ]);
  return { source: token, name: 'token.transfer_event', data: bytesToBase64url(data), impacted: [to, from].filter(Boolean) };
}

// A KCS-4 approve event as a node shows it.
export function approveEvent(token, owner, spender, value) {
  const data = Uint8Array.from([...bytesField(1, base58Decode(owner)), ...bytesField(2, base58Decode(spender)), ...numField(3, value)]);
  return { source: token, name: 'token.approve_event', data: bytesToBase64url(data), impacted: [spender, owner] };
}

// chain: { now, history: { address: [ { id, time, events, reverted } newest last ] }, tokens: { addr: { symbol, decimals, balances } },
//          rc: { addr: bigint }, code: { addr: hex|null }, blocks: [signer...] (oldest first) }
export function fakeChain(chain) {
  const times = new Map();
  for (const list of Object.values(chain.history ?? {})) for (const tx of list) times.set(tx.id, tx.time);
  const answer = (method, params) => {
    if (method === 'account_history.get_account_history') {
      const list = (chain.history?.[params.address] ?? []).map((tx, i) => ({ seq_num: i ? String(i) : undefined, trx: { transaction: { id: tx.id }, receipt: { events: tx.events ?? [], reverted: tx.reverted } } }));
      const start = params.seq_num === undefined ? list.length - 1 : Number(params.seq_num);
      const out = [];
      for (let i = start; i >= 0 && out.length < params.limit; i -= 1) out.push(list[i]);
      return out.length ? { values: out } : {};
    }
    if (method === 'transaction_store.get_transactions_by_id') return { transactions: [{ containing_blocks: [`blk-${params.transaction_ids[0]}`] }] };
    if (method === 'block_store.get_blocks_by_id') {
      const id = params.block_ids[0].slice(4);
      return { block_items: [{ block_height: '5', block: { header: { timestamp: String(times.get(id) ?? 0) } } }] };
    }
    if (method === 'chain.read_contract') {
      const t = chain.tokens?.[params.contract_id];
      if (!t) throw new Error('contract not found');
      const ep = params.entry_point;
      const text = (s) => bytesToBase64url(Uint8Array.from(bytesField(1, new TextEncoder().encode(s))));
      const num = (n) => bytesToBase64url(BigInt(n) ? Uint8Array.from(numField(1, n)) : new Uint8Array(0));
      if (ep === ENTRY_POINTS.symbol) return { result: text(t.symbol) };
      if (ep === ENTRY_POINTS.name) return { result: text(t.symbol) };
      if (ep === ENTRY_POINTS.decimals) return { result: num(t.decimals) };
      if (ep === ENTRY_POINTS.totalSupply) return { result: num(1000) };
      if (ep === ENTRY_POINTS.balanceOf) {
        const owner = base58Encode(decodeFields(base64ToBytes(params.args))[1][0]);
        return { result: num(t.balances?.[owner] ?? 0n) };
      }
    }
    if (method === 'chain.get_account_rc') return { rc: String(chain.rc?.[params.account] ?? 0n) };
    if (method === 'chain.invoke_system_call') {
      const addr = base58Encode(decodeFields(base64ToBytes(params.args))[1][0]);
      const hex = chain.code?.[addr];
      if (!hex) return {};
      const hash = Uint8Array.from([0x12, 0x20, ...Buffer.from(hex, 'hex')]);
      const inner = bytesField(1, hash);
      return { value: bytesToBase64url(Uint8Array.from(bytesField(1, Uint8Array.from(inner)))) };
    }
    if (method === 'chain.get_chain_id') return { chain_id: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==' };
    if (method === 'chain.get_head_info') {
      const h = chain.blocks.length;
      return { head_topology: { id: `0x${'ab'.repeat(34)}`, height: String(h) }, head_block_time: String(chain.now ?? Date.now()) };
    }
    if (method === 'block_store.get_blocks_by_height') {
      const items = [];
      for (let h = params.ancestor_start_height; h < params.ancestor_start_height + params.num_blocks && h <= chain.blocks.length; h += 1) {
        items.push({ block_height: String(h), block_id: `0x${h}`, block: { header: { timestamp: String(h * 3000), signer: chain.blocks[h - 1] } } });
      }
      return { block_items: items };
    }
    throw new Error(`unexpected method ${method}`);
  };
  const calls = [];
  const fetchFn = async (url, init) => {
    if (String(url).startsWith('https://api.github.com')) throw new Error('chain fake got a GitHub call');
    const { method, params } = JSON.parse(init.body);
    calls.push(method);
    try {
      return { ok: true, status: 200, json: async () => ({ result: answer(method, params) }) };
    } catch (e) {
      return { ok: true, status: 200, json: async () => ({ error: { message: e.message } }) };
    }
  };
  return { fetchFn, calls };
}

// A small GitHub issues API: issues made by the bot, comments, open/close.
export function fakeGitHub({ failWith } = {}) {
  const issues = [];
  const requests = [];
  const fetchFn = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    requests.push({ method, path: u.pathname + u.search, headers: init.headers, body: init.body });
    if (failWith) return { ok: false, status: failWith, json: async () => ({}) };
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
    const m = u.pathname.match(/^\/repos\/me\/alerts\/issues(?:\/(\d+))?(\/comments)?$/);
    if (!m) return json(404, {});
    const body = init.body ? JSON.parse(init.body) : null;
    if (!m[1] && method === 'GET') {
      const page = Number(u.searchParams.get('page'));
      return json(200, [...issues].reverse().slice((page - 1) * 100, page * 100).map((i) => ({ ...i, comments: i.commentList.length })));
    }
    if (!m[1] && method === 'POST') {
      const issue = { number: issues.length + 1, title: body.title, body: body.body, state: 'open', commentList: [] };
      issues.push(issue);
      return json(201, issue);
    }
    const issue = issues[Number(m[1]) - 1];
    if (m[2] && method === 'GET') return json(200, issue.commentList);
    if (m[2] && method === 'POST') {
      issue.commentList.push({ body: body.body });
      return json(201, {});
    }
    if (method === 'PATCH') {
      issue.state = body.state;
      return json(200, issue);
    }
    return json(404, {});
  };
  return { fetchFn, issues, requests };
}

export function mintEvent(token, to, value) {
  return { source: token, name: 'token.mint_event', data: bytesToBase64url(Uint8Array.from([...bytesField(1, base58Decode(to)), ...numField(2, value)])), impacted: [to] };
}
export function burnEvent(token, from, value) {
  return { source: token, name: 'koinos.contracts.token.burn_event', data: bytesToBase64url(Uint8Array.from([...bytesField(1, base58Decode(from)), ...numField(2, value)])), impacted: [from] };
}

// One fetch for both: GitHub calls go to the GitHub fake, everything else to the chain fake.
export const both = (chain, gh) => (url, init) => (String(url).startsWith('https://api.github.com') ? gh.fetchFn(url, init) : chain.fetchFn(url, init));
