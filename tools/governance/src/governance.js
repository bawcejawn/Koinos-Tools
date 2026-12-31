// Koinos governance tracker: reads the proposals in the Governance system contract, works out each
// proposal's stage, dates and votes, and says in plain words what it would change. Works in browsers
// and in Node.js 22+ (plain fetch, no dependencies). READ ONLY: it can only call the read methods in
// READ_METHODS, and only the read-only governance entry points in ENTRY_POINTS.
//
// How governance works (koinos/koinos-contracts-as, contracts/governance, commit 4fc33bb, MIT):
// anyone may submit a proposal (a list of operations) by burning a fee. It is reviewed for one
// week, then block producers vote for two weeks: each block whose header lists the proposal counts
// as one yes vote. It passes with yes votes in 60% of the voting blocks (75% if it changes
// governance itself), waits one more week and is then applied. The contract deletes a proposal
// once it has expired or been applied, so only live proposals can be read from it.

import { ProtoError, Reader, Writer, bytesField, fromBase58, fromBase64, fromHex, readMessage, toBase58, toBase64url, toHex, varintField } from './proto.js';
import { MAINNET_CHAIN_ID, RpcError, normalizeNodeUrl } from '../../health-board/src/health.js';
import { sourceLines, sourceStatus } from './code-checks.js';

export { MAINNET_CHAIN_ID, RpcError, normalizeNodeUrl };

export const GOVERNANCE_ADDRESS = '19qj51eTbSFJYU7ZagudkpxPgNSzPMfdPX';

// The only node methods this file may call. None of them changes anything.
export const READ_METHODS = new Set(['chain.get_head_info', 'chain.get_chain_id', 'chain.read_contract', 'block_store.get_blocks_by_height']);

// Governance contract entry points. Only the read-only ones are ever called; submit_proposal is
// listed so tests can recognise it, never to call it.
export const ENTRY_POINTS = Object.freeze({
  get_proposal_by_id: 0xc66013ad,
  get_proposals_by_status: 0x66206f76,
  get_proposals: 0xd44caa11,
});
export const SUBMIT_PROPOSAL_ENTRY = 0xe74b785c;

// System upgrades are often proposed as calls to the code launcher (koinos-contracts-as
// contracts/bytelauncher): "upload_contract(bytecode_name, contract_id)" copies code that someone
// saved, under a name, in the code store (contracts/bytestorage) onto a system contract. Saved code
// can never be changed or deleted, so reading it by name shows exactly what would be installed.
export const CODE_LAUNCHER = Object.freeze({ address: '1H3DobdV873CM5DtqDkhZMcn8eHgMfHJ1T', uploadContract: 0x877511dd });
export const CODE_STORE = Object.freeze({ address: '1GArWiQwb1Wn1yB7VBSUfyhJr4Yv9SW8Pj', getBytecode: 0xb61ca37c });
const READ_ENTRY_POINTS = new Set([...Object.values(ENTRY_POINTS), CODE_STORE.getBytecode]);

// Status numbers, as the contract stores them (koinos-proto governance.proto, proposal_status).
export const STATUS = ['pending', 'active', 'approved', 'expired', 'applied', 'failed', 'reverted'];

// Plain words for each status.
export const STAGE_TEXT = {
  pending: 'In review',
  active: 'Voting now',
  approved: 'Passed, waiting to be applied',
  expired: 'Did not pass',
  applied: 'Applied',
  failed: 'Failed',
  reverted: 'Passed, but applying it failed',
};

// Lengths of the stages, in blocks. Mainnet: one week = 201,600 blocks (one block every 3 s).
// A test build of the contract uses 10 blocks per "week".
export function periods(blocksPerWeek = 201_600) {
  return Object.freeze({ review: blocksPerWeek, vote: blocksPerWeek * 2, delay: blocksPerWeek, standardPct: 60, governancePct: 75 });
}
export const MAINNET_PERIODS = periods();

// The stage lengths a proposal was made with, worked out from its own vote threshold (the contract
// sets threshold = voting blocks x 60% or 75%), so test builds of the contract are read right too.
// Falls back to mainnet's when the numbers do not fit.
export function periodsOf(p) {
  const pct = p.updatesGovernance ? 75 : 60;
  const vote = (p.voteThreshold * 100) / pct;
  if (!Number.isSafeInteger(vote) || vote <= 0 || vote % 2 !== 0) return MAINNET_PERIODS;
  return periods(vote / 2);
}
export const TARGET_MS_PER_BLOCK = 3000;

export const LIMITS = Object.freeze({
  timeoutMs: 15_000,
  pageSize: 20, // proposals per read
  maxPages: 50, // at most 1,000 proposals
  blocksPerCall: 200,
  maxBlocks: 1000,
  retries: 2, // on HTTP 429 (a busy public node)
  maxAnswerChars: 16_000_000, // a governance answer larger than this is refused (about 12 MB)
});

// System call numbers and names (koinos-proto, koinos/chain/system_call_ids.proto, MIT).
export const SYSTEM_CALLS = {
  0: 'nop', 1: 'get_head_info', 2: 'apply_block', 3: 'apply_transaction', 4: 'apply_upload_contract_operation',
  5: 'apply_call_contract_operation', 6: 'apply_set_system_call_operation', 7: 'apply_set_system_contract_operation',
  8: 'pre_block_callback', 9: 'post_block_callback', 10: 'pre_transaction_callback', 11: 'post_transaction_callback',
  12: 'get_chain_id', 101: 'process_block_signature', 102: 'get_transaction', 103: 'get_transaction_field', 104: 'get_block',
  105: 'get_block_field', 106: 'get_last_irreversible_block', 107: 'get_account_nonce', 108: 'verify_account_nonce',
  109: 'set_account_nonce', 110: 'check_system_authority', 111: 'get_operation', 112: 'get_contract_metadata',
  201: 'get_account_rc', 202: 'consume_account_rc', 203: 'get_resource_limits', 204: 'consume_block_resources',
  301: 'put_object', 302: 'remove_object', 303: 'get_object', 304: 'get_next_object', 305: 'get_prev_object', 401: 'log',
  402: 'event', 501: 'hash', 502: 'recover_public_key', 503: 'verify_merkle_root', 504: 'verify_signature',
  505: 'verify_vrf_proof', 601: 'call', 602: 'exit', 603: 'get_arguments', 604: 'get_contract_id', 605: 'get_caller',
  606: 'check_authority', 10000: 'get_contract_name', 10001: 'get_contract_address',
};

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{25,40}$/;
const DIGITS = /^\d{1,20}$/;
const PROPOSAL_ID = /^0x1220[0-9a-f]{64}$/;
export const isAddress = (text) => typeof text === 'string' && BASE58.test(text);
export const isProposalId = (text) => typeof text === 'string' && PROPOSAL_ID.test(text);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One JSON-RPC call with a time limit. Only methods in READ_METHODS; read_contract only with a
// read-only governance entry point. Retries a busy node (HTTP 429) a few times.
export async function rpcCall(url, method, params, { timeoutMs = LIMITS.timeoutMs, fetchImpl = globalThis.fetch, retries = LIMITS.retries, retryMs = 1500 } = {}) {
  if (!READ_METHODS.has(method)) throw new Error(`${method} is not a read method this tool may call`);
  if (method === 'chain.read_contract' && !READ_ENTRY_POINTS.has(params?.entry_point)) {
    throw new Error('only the read-only governance and code store entry points may be called');
  }
  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let retry = false;
    // The time limit covers the whole answer, body included: a node that sends headers and then
    // stalls counts as a timeout too.
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
      if (res.status === 429 && attempt < retries) {
        retry = true;
      } else {
        if (!res.ok) throw new RpcError(`HTTP ${res.status}`, 'http', { status: res.status });
        let body;
        try {
          body = await res.json();
        } catch (e) {
          if (controller.signal.aborted) throw e;
          throw new RpcError('the answer is not JSON', 'bad-answer');
        }
        if (body && typeof body === 'object' && body.error) {
          const msg = typeof body.error.message === 'string' ? body.error.message.slice(0, 200) : 'error';
          throw new RpcError(`the node answered: ${msg}`, 'chain', { code: body.error.code });
        }
        if (!body || typeof body !== 'object' || !('result' in body)) throw new RpcError('the answer is not JSON-RPC', 'bad-answer');
        return body.result;
      }
    } catch (e) {
      if (controller.signal.aborted) throw new RpcError(`no answer within ${Math.round(timeoutMs / 1000)} s`, 'timeout');
      if (e instanceof RpcError) throw e;
      throw new RpcError('could not connect', 'network', { cause: e });
    } finally {
      clearTimeout(timer);
    }
    if (retry) await sleep(retryMs * (attempt + 1));
  }
}

function toNumber(text, what) {
  if (typeof text !== 'string' || !DIGITS.test(text)) throw new RpcError(`bad ${what} in the answer`, 'bad-answer');
  const n = Number(text);
  if (!Number.isSafeInteger(n)) throw new RpcError(`bad ${what} in the answer`, 'bad-answer');
  return n;
}

function safeNumber(big, what) {
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new ProtoError(`${what} is too large`);
  return Number(big);
}

// ---- Decoding the contract's answers ------------------------------------------------------------

// A contract id from chain data. Real ones are 25 bytes; anything much longer is refused before it
// is turned into text (base58 of a huge value would take minutes).
function addressOf(bytes) {
  if (bytes.length < 20 || bytes.length > 64) throw new ProtoError('an operation names a bad contract id');
  return toBase58(bytes);
}

function decodeCallBundle(bytes) {
  const out = { contractId: null, entryPoint: 0 };
  readMessage(bytes, {
    1: bytesField((b) => { out.contractId = addressOf(b); }),
    2: varintField((v) => { out.entryPoint = Number(v & 0xffffffffn); }),
  });
  return out;
}

// One operation of a proposal (koinos.protocol.operation). Bytecode is kept as bytes so its
// fingerprint can be worked out (fingerprint()).
export function decodeOperation(bytes) {
  let op = null;
  const once = (value) => {
    if (op) throw new ProtoError('an operation holds more than one action');
    op = value;
  };
  readMessage(bytes, {
    1: bytesField((b) => {
      const o = { type: 'upload_contract', contractId: null, bytecode: new Uint8Array(0), abiLength: 0, authorizes: { call: false, transaction: false, upload: false } };
      readMessage(b, {
        1: bytesField((x) => { o.contractId = addressOf(x); }),
        2: bytesField((x) => { o.bytecode = Uint8Array.from(x); }),
        3: bytesField((x) => { o.abiLength = x.length; }),
        4: varintField((v) => { o.authorizes.call = v !== 0n; }),
        5: varintField((v) => { o.authorizes.transaction = v !== 0n; }),
        6: varintField((v) => { o.authorizes.upload = v !== 0n; }),
      });
      once(o);
    }),
    2: bytesField((b) => {
      const o = { type: 'call_contract', contractId: null, entryPoint: 0, args: '' };
      readMessage(b, {
        1: bytesField((x) => { o.contractId = addressOf(x); }),
        2: varintField((v) => { o.entryPoint = Number(v & 0xffffffffn); }),
        3: bytesField((x) => { o.args = toHex(x); }),
      });
      once(o);
    }),
    3: bytesField((b) => {
      const o = { type: 'set_system_call', callId: 0, target: null };
      readMessage(b, {
        1: varintField((v) => { o.callId = Number(v & 0xffffffffn); }),
        2: bytesField((x) => {
          readMessage(x, {
            1: varintField((v) => { o.target = { thunkId: Number(v & 0xffffffffn) }; }),
            2: bytesField((y) => { o.target = decodeCallBundle(y); }),
          });
        }),
      });
      if (!o.target) o.target = { thunkId: 0 };
      once(o);
    }),
    4: bytesField((b) => {
      const o = { type: 'set_system_contract', contractId: null, systemContract: false };
      readMessage(b, {
        1: bytesField((x) => { o.contractId = addressOf(x); }),
        2: varintField((v) => { o.systemContract = v !== 0n; }),
      });
      once(o);
    }),
  });
  if (!op) throw new ProtoError('an operation holds no action');
  if ('contractId' in op && op.type !== 'set_system_call' && !isAddress(op.contractId)) throw new ProtoError('an operation names a bad contract id');
  if (op.type === 'set_system_call' && op.target.contractId !== undefined && !isAddress(op.target.contractId)) {
    throw new ProtoError('an operation names a bad contract id');
  }
  return op;
}

// One proposal (koinos.contracts.governance.proposal_record).
export function decodeProposal(bytes) {
  const p = {
    id: null,
    operations: [],
    voteStartHeight: 0,
    voteTally: 0,
    voteThreshold: 0,
    shallAuthorize: false,
    updatesGovernance: false,
    status: 'pending',
    fee: '0',
  };
  readMessage(bytes, {
    1: bytesField((b) => { p.operations.push(decodeOperation(b)); }),
    2: bytesField((b) => { p.id = toHex(b); }),
    3: varintField((v) => { p.voteStartHeight = safeNumber(v, 'vote start height'); }),
    4: varintField((v) => { p.voteTally = safeNumber(v, 'vote tally'); }),
    5: varintField((v) => { p.voteThreshold = safeNumber(v, 'vote threshold'); }),
    6: varintField((v) => { p.shallAuthorize = v !== 0n; }),
    7: varintField((v) => { p.updatesGovernance = v !== 0n; }),
    8: varintField((v) => {
      const name = STATUS[Number(v)];
      if (v > 6n || !name) throw new ProtoError('unknown proposal status');
      p.status = name;
    }),
    9: varintField((v) => { p.fee = v.toString(); }),
  });
  if (!isProposalId(p.id)) throw new ProtoError('proposal has no valid id');
  if (!p.operations.length) throw new ProtoError('proposal has no operations');
  return p;
}

// A list of proposals (get_proposals_result / get_proposals_by_status_result: repeated field 1).
// One proposal that cannot be read (say, an operation with two actions, which the contract stores
// without checking) does not hide the others: it comes back as { broken: true, problem } with its id
// and status when those can be read. Only a list that is itself broken throws.
export function decodeProposalList(bytes) {
  const list = [];
  readMessage(bytes, { 1: bytesField((b) => { list.push(decodeProposalOrBroken(b)); }) });
  return list;
}

export function decodeProposalOrBroken(bytes) {
  try {
    return decodeProposal(bytes);
  } catch (e) {
    const p = { broken: true, problem: String(e.message).slice(0, 200), id: null, status: 'pending', operations: [], voteStartHeight: 0, voteTally: 0, voteThreshold: 0, updatesGovernance: false, shallAuthorize: false, fee: '0' };
    try {
      const r = new Reader(bytes);
      while (!r.done) {
        const { field, wire } = r.tag();
        if (field === 2 && wire === 2) p.id = toHex(r.bytesField());
        else if (field === 3 && wire === 0) p.voteStartHeight = safeNumber(r.varint(), 'height');
        else if (field === 8 && wire === 0) p.status = STATUS[Number(r.varint())] ?? 'pending';
        else r.skip(wire);
      }
    } catch {
      // keep what was read so far
    }
    if (!isProposalId(p.id)) p.id = null;
    return p;
  }
}

// Arguments for get_proposals: start after this proposal id (empty = from the first), at most limit.
export function encodeGetProposals({ start = null, limit = LIMITS.pageSize } = {}) {
  const w = new Writer();
  if (start) w.bytes(1, fromHex(start));
  w.uint64(2, limit);
  return w.finish();
}

// ---- Reading from a node ------------------------------------------------------------------------

async function readContract(url, contract, entryPoint, args, opts) {
  const result = await rpcCall(url, 'chain.read_contract', { contract_id: contract, entry_point: entryPoint, args: toBase64url(args) }, opts);
  const text = result?.result ?? '';
  if (typeof text !== 'string' || text.length > LIMITS.maxAnswerChars) throw new RpcError('the contract answer is too large', 'bad-answer');
  try {
    return fromBase64(text);
  } catch {
    throw new RpcError('bad contract answer', 'bad-answer');
  }
}

// Every proposal now in the contract, in the contract's order (by id). Reads page by page.
export async function readProposals(url, { contract = GOVERNANCE_ADDRESS, limits = LIMITS, ...opts } = {}) {
  if (!isAddress(contract)) throw new Error('not a contract address');
  const all = [];
  let start = null;
  for (let page = 0; page < limits.maxPages; page += 1) {
    const bytes = await readContract(url, contract, ENTRY_POINTS.get_proposals, encodeGetProposals({ start, limit: limits.pageSize }), opts);
    let list;
    try {
      list = decodeProposalList(bytes);
    } catch (e) {
      throw new RpcError(`the governance contract's answer could not be read (${e.message})`, 'bad-answer');
    }
    all.push(...list);
    if (list.length < limits.pageSize) return all;
    start = list.at(-1).id;
    if (!start) throw new RpcError('a proposal without a readable id stops the list', 'bad-answer');
  }
  throw new RpcError('too many proposals to read', 'bad-answer');
}

// The node's newest block and chain id.
export async function readHead(url, opts = {}) {
  const [head, chain] = await Promise.all([
    rpcCall(url, 'chain.get_head_info', {}, opts),
    rpcCall(url, 'chain.get_chain_id', {}, opts),
  ]);
  const id = head?.head_topology?.id;
  if (typeof id !== 'string' || !/^0x[0-9a-f]{2,200}$/i.test(id)) throw new RpcError('bad head block id in the answer', 'bad-answer');
  if (typeof chain?.chain_id !== 'string' || !/^[A-Za-z0-9_=-]{10,100}$/.test(chain.chain_id)) throw new RpcError('bad chain id in the answer', 'bad-answer');
  return { url, chainId: chain.chain_id, height: toNumber(head.head_topology.height, 'height'), headId: id, headTime: toNumber(head.head_block_time, 'block time') };
}

// A proposal id from a block header, as hex. Nodes write it as hex (0x...) or base64.
export function normalizeProposalId(raw) {
  if (typeof raw !== 'string') return null;
  let bytes;
  try {
    bytes = raw.startsWith('0x') ? fromHex(raw.toLowerCase()) : fromBase64(raw);
  } catch {
    return null;
  }
  const hex = toHex(bytes);
  return isProposalId(hex) ? hex : null;
}

// The newest `count` blocks (head included), oldest first, as { height, time, signer, approved }:
// approved is the list of proposal ids the block's producer voted yes on.
export async function readRecentVotes(url, { headId, headHeight, count = 1000, limits = LIMITS, ...opts }) {
  const want = Math.max(1, Math.min(count, limits.maxBlocks, headHeight));
  const first = headHeight - want + 1;
  const blocks = [];
  for (let start = first; start <= headHeight; start += limits.blocksPerCall) {
    const num = Math.min(limits.blocksPerCall, headHeight - start + 1);
    const result = await rpcCall(url, 'block_store.get_blocks_by_height', {
      head_block_id: headId,
      ancestor_start_height: start,
      num_blocks: num,
      return_block: true,
      return_receipt: false,
    }, opts);
    const items = result?.block_items;
    if (!Array.isArray(items)) throw new RpcError('bad block list in the answer', 'bad-answer');
    for (const item of items) {
      const header = item?.block?.header;
      if (!isAddress(header?.signer)) throw new RpcError('bad block signer in the answer', 'bad-answer');
      const raw = header.approved_proposals ?? [];
      if (!Array.isArray(raw)) throw new RpcError('bad votes in a block', 'bad-answer');
      blocks.push({
        height: toNumber(item.block_height, 'block height'),
        time: toNumber(header.timestamp, 'block time'),
        signer: header.signer,
        approved: [...new Set(raw.map(normalizeProposalId).filter(Boolean))],
      });
    }
  }
  blocks.sort((a, b) => a.height - b.height);
  if (blocks.length !== want || blocks.some((b, i) => b.height !== first + i)) throw new RpcError('the node did not return the blocks asked for', 'bad-answer');
  return blocks;
}

// Who voted for what in these blocks. Returns { window, msPerBlock, byProposal: { id: { blocks,
// share, producers: [{ address, blocks }] } }, producers: [{ address, blocks, approved: [ids] }] }.
export function voteStats(blocks) {
  const byProposal = {};
  const producers = new Map();
  for (const b of blocks) {
    const row = producers.get(b.signer) ?? { address: b.signer, blocks: 0, approved: new Set() };
    row.blocks += 1;
    for (const id of b.approved) {
      row.approved.add(id);
      const p = (byProposal[id] ??= { blocks: 0, producers: new Map() });
      p.blocks += 1;
      p.producers.set(b.signer, (p.producers.get(b.signer) ?? 0) + 1);
    }
    producers.set(b.signer, row);
  }
  const total = blocks.length;
  const out = {};
  for (const [id, p] of Object.entries(byProposal)) {
    out[id] = {
      blocks: p.blocks,
      share: total ? p.blocks / total : 0,
      producers: [...p.producers].map(([address, n]) => ({ address, blocks: n })).sort((a, b) => b.blocks - a.blocks || (a.address < b.address ? -1 : 1)),
    };
  }
  const span = total > 1 ? blocks[total - 1].time - blocks[0].time : 0;
  return {
    window: total ? { blocks: total, fromHeight: blocks[0].height, toHeight: blocks[total - 1].height } : { blocks: 0, fromHeight: null, toHeight: null },
    msPerBlock: total > 1 && span > 0 ? span / (total - 1) : null,
    byProposal: out,
    producers: [...producers.values()]
      .map((r) => ({ address: r.address, blocks: r.blocks, approved: [...r.approved].sort() }))
      .sort((a, b) => b.blocks - a.blocks || (a.address < b.address ? -1 : 1)),
  };
}

// ---- Working out stages, dates and votes --------------------------------------------------------

// The proposal's three steps (voting starts, voting ends, applied), each with its block height,
// whether it is done and an estimated time. Estimated times assume msPerBlock from now on.
export function timeline(p, { headHeight, headTime, msPerBlock = TARGET_MS_PER_BLOCK, per = MAINNET_PERIODS }) {
  const voteStart = p.voteStartHeight;
  const voteEnd = voteStart + per.vote;
  const apply = voteEnd + per.delay;
  const submitted = voteStart - per.review;
  const at = (height) => ({ height, done: headHeight >= height, time: Math.round(headTime + (height - headHeight) * msPerBlock) });
  return {
    submitted: at(submitted),
    voteStart: at(voteStart),
    voteEnd: at(voteEnd),
    apply: at(apply),
  };
}

// The vote count so far against what is needed, and whether passing is still possible.
export function voteProgress(p, { headHeight, per = MAINNET_PERIODS }) {
  const voteEnd = p.voteStartHeight + per.vote;
  const threshold = p.voteThreshold;
  const tally = p.voteTally;
  const needed = Math.max(0, threshold - tally);
  // Blocks still to come in which a yes vote counts (none before voting starts or after it ends).
  const from = Math.max(headHeight + 1, p.voteStartHeight + 1);
  const remaining = p.status === 'active' || p.status === 'pending' ? Math.max(0, voteEnd - from + 1) : 0;
  const thresholdPct = p.updatesGovernance ? per.governancePct : per.standardPct;
  return {
    tally,
    threshold,
    needed,
    remaining,
    thresholdPct,
    reached: tally >= threshold,
    canStillPass: tally + remaining >= threshold,
    neededShare: remaining > 0 ? needed / remaining : null, // share of the remaining blocks that must vote yes
    progress: threshold > 0 ? Math.min(1, tally / threshold) : 0,
  };
}

// KOIN amounts: 8 decimals. "123456789" satoshi -> "1.23456789".
export function formatKoin(satoshi) {
  if (typeof satoshi !== 'string' || !/^\d+$/.test(satoshi)) throw new Error('not an amount');
  const padded = satoshi.padStart(9, '0');
  const whole = padded.slice(0, -8).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = padded.slice(-8).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

export const shortId = (id) => (isProposalId(id) ? `${id.slice(0, 6)}${id.slice(6, 14)}…${id.slice(-4)}` : String(id));
export const hexEntry = (n) => `0x${(n >>> 0).toString(16).padStart(8, '0')}`;

// The code fingerprint (sha256, hex) of uploaded bytecode, as source verification and the
// upgrade watcher use.
export async function fingerprint(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Names for contracts we know (address -> name), from site/upgrade-transparency/watchlist.json.
export function namesFromWatchlist(watchlist) {
  const names = {};
  for (const c of watchlist?.contracts ?? []) {
    if (isAddress(c?.address) && typeof c.name === 'string' && /^[A-Za-z0-9 .,()'/-]{1,60}$/.test(c.name)) names[c.address] = c.name;
  }
  names[GOVERNANCE_ADDRESS] ??= 'Governance';
  return names;
}

// The saved code's name and the system contract it would go onto, when an operation is a call to
// the code launcher; otherwise null. Names are checked so only plain text is ever shown.
const CODE_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
export const MAX_CODE_READS = 20;
export function launchOf(op) {
  if (op?.type !== 'call_contract' || op.contractId !== CODE_LAUNCHER.address || op.entryPoint !== CODE_LAUNCHER.uploadContract) return null;
  const out = { codeName: null, target: null };
  try {
    readMessage(fromHex(op.args || '0x'), {
      1: bytesField((b) => { out.codeName = new TextDecoder('utf-8', { fatal: true }).decode(b); }),
      2: bytesField((b) => { out.target = addressOf(b); }),
    });
  } catch {
    return null;
  }
  return out.codeName && CODE_NAME.test(out.codeName) && isAddress(out.target) ? out : null;
}

// Arguments for the code store's get_bytecode: { name }.
export function encodeGetBytecode(name) {
  const w = new Writer();
  w.bytes(1, new TextEncoder().encode(name));
  return w.finish();
}

// The code store's answer: { size, bytecode, methods } where methods are the function names its
// saved ABI lists (null if that ABI can't be read). The ABI is only read as plain JSON for its
// method names: it is never given to a protobuf library (see CLAUDE.md, CVE-2026-41242).
export function decodeStoredCode(bytes) {
  const out = { name: null, bytecode: new Uint8Array(0), abiText: '' };
  readMessage(bytes, {
    1: bytesField((b) => { out.name = new TextDecoder().decode(b); }),
    2: bytesField((b) => { out.bytecode = b; }),
    3: bytesField((b) => { out.abiText = b.length <= 512 * 1024 ? new TextDecoder().decode(b) : ''; }),
  });
  if (!out.bytecode.length) throw new ProtoError('the code store has no code under that name');
  let methods = null;
  try {
    const abi = JSON.parse(out.abiText);
    const keys = abi && typeof abi.methods === 'object' && !Array.isArray(abi.methods) ? Object.keys(abi.methods) : null;
    if (keys && keys.length <= 300 && keys.every((k) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k))) methods = keys.sort();
  } catch {
    methods = null;
  }
  return { size: out.bytecode.length, bytecode: out.bytecode, methods };
}

// Reads the code saved under each name the proposals would launch: { name: { size, sha256, methods } }
// or { name: { error } }. Each name is read once.
export async function readLaunchedCode(url, proposals, { store = CODE_STORE.address, ...opts } = {}) {
  const names = new Set();
  for (const p of proposals) for (const op of p.operations ?? []) { const l = launchOf(op); if (l) names.add(l.codeName); }
  const out = {};
  // At most MAX_CODE_READS saved codes per look (a proposal could name thousands); the rest show
  // their name only.
  for (const name of [...names].slice(0, MAX_CODE_READS)) {
    try {
      const stored = decodeStoredCode(await readContract(url, store, CODE_STORE.getBytecode, encodeGetBytecode(name), opts));
      out[name] = { size: stored.size, sha256: await fingerprint(stored.bytecode), methods: stored.methods };
    } catch (e) {
      out[name] = { error: String(e.message).slice(0, 160) };
    }
  }
  return out;
}

// True when two proposals make exactly the same changes (in any order): either one passing is enough.
export function sameChanges(a, b) {
  const key = (p) => (p.operations ?? []).map((op) => JSON.stringify({ ...op, bytecode: op.bytecode ? toHex(op.bytecode) : undefined })).sort().join('|');
  return !a.broken && !b.broken && a.operations.length > 0 && key(a) === key(b);
}

const contractText = (id, names) => (names[id] ? `${names[id]} (${id})` : `contract ${id}`);

// What one operation does, in plain words: { title, details: [text] }. codeHash: the bytecode's
// fingerprint (from fingerprint()), when known; known: { address: codeSha256 } of watched contracts;
// launched: readLaunchedCode()'s answer; currentMethods: { address: [function names today] }.
export function describeOperation(op, { names = {}, codeHash = null, known = {}, launched = {}, currentMethods = {}, sources = null } = {}) {
  switch (op.type) {
    case 'upload_contract': {
      const details = [`New code: ${op.bytecode.length.toLocaleString('en-US')} bytes.`];
      if (codeHash) {
        details.push(`Code fingerprint (sha256): ${codeHash}.`);
        if (known[op.contractId] === codeHash) details.push('This is the same code the contract runs now.');
        else if (known[op.contractId]) details.push('This is different from the code the contract runs now.');
      }
      const flags = Object.entries(op.authorizes).filter(([, on]) => on).map(([k]) => k);
      details.push(flags.length ? `The contract decides who may: ${flags.join(', ')}.` : 'The contract does not take over any permission checks.');
      return { title: `Replace the code of ${contractText(op.contractId, names)}`, details };
    }
    case 'call_contract': {
      const launch = launchOf(op);
      if (launch) {
        const details = [`The new code is the one saved as "${launch.codeName}" in the Koinos code store, where saved code can never be changed.`];
        const code = launched[launch.codeName];
        if (code?.sha256) {
          details.push(`New code: ${code.size.toLocaleString('en-US')} bytes, fingerprint (sha256) ${code.sha256}.`);
          if (known[launch.target] === code.sha256) details.push('This is the same code the contract runs now.');
          else if (known[launch.target]) details.push(`This is different from the code the contract runs now (${known[launch.target].slice(0, 12)}…).`);
          const now = currentMethods[launch.target];
          if (code.methods && now) {
            const added = code.methods.filter((m) => !now.includes(m));
            const gone = now.filter((m) => !code.methods.includes(m));
            details.push(added.length || gone.length
              ? `The ABI saved with it (a description of its functions, not checked against the code) adds ${added.join(', ') || 'nothing'} and leaves out ${gone.join(', ') || 'nothing'}, compared with today's.`
              : 'The ABI saved with it lists the same functions as today.');
          } else if (code.methods) details.push(`Functions in the ABI saved with it: ${code.methods.join(', ')}.`);
        } else if (code?.error) details.push(`The saved code could not be read just now (${code.error}).`);
        let source = null;
        if (code?.sha256 && sources) {
          source = sourceStatus(code.sha256, sources);
          details.push(...sourceLines(source, { verified: sources.verified ?? {} }));
        }
        return { title: `Replace the code of ${contractText(launch.target, names)}`, details, launch, source };
      }
      return {
        title: `Call ${contractText(op.contractId, names)}`,
        details: [`Entry point ${hexEntry(op.entryPoint)}, with ${Math.max(0, (op.args.length - 2) / 2)} bytes of arguments.`],
      };
    }
    case 'set_system_call': {
      const name = SYSTEM_CALLS[op.callId] ?? 'unknown';
      const target = op.target.contractId
        ? `${contractText(op.target.contractId, names)}, entry point ${hexEntry(op.target.entryPoint)}`
        : `the node's built-in code (number ${op.target.thunkId})`;
      return { title: `Change system call ${op.callId} (${name})`, details: [`From now on it runs ${target}.`] };
    }
    case 'set_system_contract':
      return op.systemContract
        ? { title: `Make ${contractText(op.contractId, names)} a system contract`, details: ['System contracts are part of the chain itself and may do things normal contracts may not.'] }
        : { title: `Remove ${contractText(op.contractId, names)} from the system contracts`, details: [] };
    default:
      return { title: 'Unknown action', details: [] };
  }
}

// How much of a proposal's new code is built from public source: { total, verified, notFound,
// unchecked }, counting each launched code once. sources: { verified, checks } (code-checks.js).
export function sourceSummary(p, { launched = {}, sources = null } = {}) {
  const out = { total: 0, verified: 0, notFound: 0, unchecked: 0 };
  for (const op of p.operations ?? []) {
    const l = launchOf(op);
    if (!l) continue;
    out.total += 1;
    const st = sources && launched[l.codeName]?.sha256 ? sourceStatus(launched[l.codeName].sha256, sources) : null;
    if (st?.status === 'verified') out.verified += 1;
    else if (st?.status === 'not-in-public-source') out.notFound += 1;
    else out.unchecked += 1;
  }
  return out;
}

// One plain sentence about it, or null when the proposal installs no saved code.
export function sourceSentence(sum) {
  if (!sum.total) return null;
  if (sum.verified === sum.total) return `All ${sum.total} new codes rebuild exactly from public source.`;
  const parts = [];
  if (sum.notFound) parts.push(`${sum.notFound} of ${sum.total} new codes could NOT be rebuilt from the public source`);
  if (sum.verified) parts.push(`${sum.verified} rebuild exactly from public source`);
  if (sum.unchecked) parts.push(`${sum.unchecked} not checked yet`);
  return `${parts.join('; ')}. ${sum.notFound ? 'Until the proposer publishes the source they were built from, nobody can read what this code really does.' : ''}`.trim();
}

// For each proposal id, the other proposals that make exactly the same changes.
export function twinsOf(proposals) {
  const out = {};
  for (const a of proposals) out[a.id] = proposals.filter((b) => b !== a && b.id && sameChanges(a, b)).map((b) => b.id);
  return out;
}

// What a block producer adds to its node's config.yml to vote yes on these proposals
// (koinos-block-producer's approve-proposals option; restart the block producer afterwards).
export function voteConfig(ids) {
  const good = ids.filter(isProposalId);
  if (!good.length) throw new Error('no proposal id to vote for');
  return ['approve-proposals:', ...good.map((id) => `  - "${id}"`)].join('\n');
}

// What kind of change it is, in a few words and with no address: the headline of a proposal's card.
const KIND_WORDS = {
  code: ['Replace the code of one contract', (n) => `Replace the code of ${n} contracts`],
  join: ['Make a contract part of the chain itself', (n) => `Make ${n} contracts part of the chain itself`],
  leave: ['Take a contract out of the chain itself', (n) => `Take ${n} contracts out of the chain itself`],
  call: ['Change how one built-in job of the chain works', (n) => `Change how ${n} built-in jobs of the chain work`],
  run: ['Run one contract call', (n) => `Run ${n} contract calls`],
  other: ['One action this page does not know', (n) => `${n} actions this page does not know`],
};
/** How far the yes votes are, rounded down: "100%" only once every vote needed is there. */
export function votesPct({ tally, threshold }) {
  if (!(threshold > 0)) return '0%';
  return `${tally >= threshold ? 100 : Math.min(99, Math.floor((tally / threshold) * 100))}%`;
}

// What that kind of change means for people, true for every proposal of its kind.
const KIND_MEANS = {
  code: 'The contract will follow new rules. It matters whether people can read the new code before voting ends.',
  join: 'It could then do things only Koinos itself can do, so it matters who wrote it and whether its code can be read.',
  leave: 'It loses the special powers of the chain and becomes an ordinary contract. Anything that still leans on it could stop working.',
  call: 'A basic part of how Koinos works would run different code from then on.',
};
/** One plain sentence on what the change means, or '' for a mixed or unknown proposal. */
export function meaning(p) {
  const kinds = new Set((p.operations ?? []).map(kindOf));
  return kinds.size === 1 ? KIND_MEANS[[...kinds][0]] ?? '' : '';
}
function kindOf(op) {
  if (op.type === 'upload_contract' || launchOf(op)) return 'code';
  if (op.type === 'set_system_contract') return op.systemContract ? 'join' : 'leave';
  return { set_system_call: 'call', call_contract: 'run' }[op.type] ?? 'other';
}
export function headline(p) {
  const kinds = (p.operations ?? []).map(kindOf);
  if (!kinds.length) return 'A proposal that changes nothing';
  const [one, many] = KIND_WORDS[kinds[0]];
  if (kinds.every((k) => k === kinds[0])) return kinds.length === 1 ? one : many(kinds.length);
  return `${kinds.length} changes to Koinos at once`;
}

// A one-line plain summary of a proposal.
export function summarize(p, { names = {} } = {}) {
  if (p.broken) return `This proposal could not be read (${p.problem}). Check it on a block explorer before trusting it.`;
  const targets = p.operations.map((op) => launchOf(op)?.target ?? null);
  if (targets.length && targets.every(Boolean)) {
    const list = targets.map((t) => names[t] ?? t);
    const text = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0];
    return `Upgrade ${list.length === 1 ? 'one system contract' : `${list.length} system contracts`}: install new code for ${text}.${p.updatesGovernance ? ' It changes governance itself, so it needs 75% of the votes.' : ''}`;
  }
  const parts = p.operations.map((op) => describeOperation(op, { names }).title);
  const text = parts.length > 3 ? `${parts.slice(0, 3).join('; ')}; and ${parts.length - 3} more` : parts.join('; ');
  return `${text}.${p.updatesGovernance ? ' It changes governance itself, so it needs 75% of the votes.' : ''}`;
}

// Everything the page and the check show for one proposal, worked out from the chain data.
export function explain(p, { head, msPerBlock = TARGET_MS_PER_BLOCK, per = periodsOf(p), names = {}, votes = null } = {}) {
  const t = timeline(p, { headHeight: head.height, headTime: head.headTime, msPerBlock, per });
  const v = voteProgress(p, { headHeight: head.height, per });
  let next;
  if (p.status === 'pending') next = { what: 'Voting starts', ...t.voteStart };
  else if (p.status === 'active') next = { what: 'Voting ends', ...t.voteEnd };
  else if (p.status === 'approved') next = { what: 'Applied', ...t.apply };
  else next = null;
  let outlook;
  if (p.status === 'pending') outlook = 'Block producers can vote once the review week is over.';
  else if (p.status === 'active') {
    if (v.reached) outlook = 'It already has enough yes votes to pass.';
    else if (!v.canStillPass) outlook = 'It can no longer get enough yes votes: it will not pass.';
    else outlook = `It needs ${v.needed.toLocaleString('en-US')} more yes blocks: ${Math.ceil(v.neededShare * 100)}% of the blocks left.`;
  } else if (p.status === 'approved') outlook = 'It passed. It will be applied automatically after the waiting week.';
  else outlook = STAGE_TEXT[p.status];
  return {
    id: p.id,
    status: p.status,
    stage: STAGE_TEXT[p.status],
    summary: summarize(p, { names }),
    fee: formatKoin(p.fee),
    updatesGovernance: p.updatesGovernance,
    timeline: t,
    votes: v,
    next,
    outlook,
    recent: votes?.byProposal?.[p.id] ?? null,
  };
}

// Reads everything from one node: head, proposals and (optionally) recent votes.
export async function readGovernance(url, { contract = GOVERNANCE_ADDRESS, chainId = MAINNET_CHAIN_ID, voteBlocks = 1000, codeStore = CODE_STORE.address, ...opts } = {}) {
  const head = await readHead(url, opts);
  if (chainId && head.chainId !== chainId) throw new RpcError('this node is on another chain', 'wrong-chain');
  const proposals = await readProposals(url, { contract, ...opts });
  let votes = null;
  if (voteBlocks > 0) votes = voteStats(await readRecentVotes(url, { headId: head.headId, headHeight: head.height, count: voteBlocks, ...opts }));
  const launched = codeStore ? await readLaunchedCode(url, proposals, { store: codeStore, ...opts }) : {};
  return { head, proposals, votes, launched };
}

// Tries each node in turn until one answers: read-only failover.
export async function readFromAny(urls, opts = {}) {
  const errors = [];
  for (const url of urls) {
    try {
      return { ...(await readGovernance(url, opts)), url, errors };
    } catch (e) {
      errors.push({ url, message: String(e.message).slice(0, 200) });
    }
  }
  const err = new RpcError(`no node answered: ${errors.map((e) => `${e.url}: ${e.message}`).join('; ')}`, 'network');
  err.errors = errors;
  throw err;
}

export { fromBase58, toBase58 };
