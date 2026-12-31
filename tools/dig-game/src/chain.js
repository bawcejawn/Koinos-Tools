// Talking to the token contract with koilib. LOCAL TEST CHAINS ONLY: every write goes through notMainnet first.
import { Contract, Transaction, utils } from 'koilib';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { base58Encode, base64urlToBytes, readFields } from '../../kit/src/chain-read.js';
import { DIG_TOKEN_ABI } from './abi.js';
import { sha } from './rules.js';

const RC_LIMIT = '1000000000'; // 10 Mana of room; a full batch uses a fraction of it
const clone = (x) => JSON.parse(JSON.stringify(x));

export async function notMainnet(provider) {
  const id = await provider.getChainId();
  if (isMainnetChainId(id)) throw new Error('This is Koinos mainnet. The Big Dig runs on test chains only. Nothing was sent.');
  return id;
}

/**
 * Seeds from the chain. TEST SEED: the block's id. A block maker can try many ids, so mainnet must use the sealed
 * number of the block-making contract instead (docs in README, "Fair luck"); the local test chain has none.
 */
export function chainReader(provider, address) {
  return {
    token: () => readToken(provider, address),
    async heights() {
      const h = await provider.getHeadInfo();
      return { head: Number(h.head_topology.height), final: Number(h.last_irreversible_block) };
    },
    /** The list this wallet locked under this number in the block at this height: { root, time, tx }, or null. */
    async lockedAt(height, { by, round }) {
      const [b] = await provider.getBlocks(height, 1, undefined, { returnBlock: true, returnReceipt: true });
      if (Number(b?.block_height) !== height) return null;
      for (const t of b.receipt?.transaction_receipts ?? []) {
        for (const e of t.reverted ? [] : t.events ?? []) {
          if (e.source !== address || e.name !== 'dig.commit_event') continue;
          const f = readFields(base64urlToBytes(e.data));
          if (base58Encode(f[1][0]) === by && Number(f[2][0]) === round) return { root: Buffer.from(f[3][0]).toString('hex'), time: Number(b.block.header.timestamp), tx: t.id };
        }
      }
      return null;
    },
    async seedAt(height) {
      const [b] = await provider.getBlocks(height, 1, undefined, { returnBlock: false, returnReceipt: false });
      if (!b?.block_id || Number(b.block_height) !== height) throw new Error(`block ${height} does not exist yet`);
      return sha('big-dig-test-seed', b.block_id);
    },
  };
}

const token = (address, provider) => new Contract({ id: address, abi: DIG_TOKEN_ABI, provider });
export const op = async (address, fn, args) => clone((await token(address).functions[fn](args, { onlyOperation: true })).operation);

/** The set-up: this code with every "authorizes" switch on (sealed for good), then initialize, in one transaction. */
export async function deployOperations(address, bytecode, args) {
  return [{
    upload_contract: {
      contract_id: address,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(DIG_TOKEN_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  }, await op(address, 'initialize', args)];
}

export const postOperation = (address, { post, root, total }, signatures) =>
  op(address, 'post', { post: String(post), root: `0x${root}`, found: String(total), signatures: signatures.map((s) => ({ value: utils.encodeBase64url(s) })) });
export const claimOperation = (address, player, { found, proof }) =>
  op(address, 'claim', { player, found: String(found), ...(proof && { proof: `0x${proof}` }) });
export const commitOperation = (address, by, round, root) => op(address, 'commit_round', { by, round: String(round), root: `0x${root}` });
export const burnOperation = (address, { from, units, item, spend, until, signature }) =>
  op(address, 'burn', { from, value: String(units), item, spend: String(spend), until: String(until), signature: utils.encodeBase64url(signature) });

export async function readToken(provider, address) {
  const { functions: f } = token(address, provider);
  const [{ result: info = {} }, { result: s = {} }] = await Promise.all([f.get_info({}), f.get_state({})]);
  return {
    name: info.name, symbol: info.symbol, checkers: info.checkers, threshold: info.threshold, template: info.template, startMs: Number(info.start),
    posts: Number(s.posts ?? 0), root: String(s.root ?? '').replace(/^0x/, ''), found: BigInt(s.found ?? 0), minted: BigInt(s.minted ?? 0), burned: BigInt(s.burned ?? 0), allowed: BigInt(s.allowed ?? 0),
  };
}
export async function lastLocked(provider, address, by) {
  const { result: c = {} } = await token(address, provider).functions.get_commit({ by });
  return { round: Number(c.round ?? 0), root: String(c.root ?? '').replace(/^0x/, ''), height: Number(c.height ?? 0) };
}
export async function balanceOf(provider, address, owner) {
  const { functions: f } = token(address, provider);
  const [b, c, n] = await Promise.all([f.balance_of({ owner }), f.claimed_by({ player: owner }), f.spends_by({ player: owner })]);
  return { balance: BigInt(b.result?.value ?? 0), moved: BigInt(c.result?.value ?? 0), spends: Number(n.result?.spend ?? 0), last: { units: String(n.result?.value ?? 0), item: Number(n.result?.item ?? 0) } };
}

/** The chain ran it and said no (not a node that did not answer). */
const refused = (why) => Object.assign(new Error(why), { refused: true });

/** Sends transactions one after another from the wallet that pays the Mana (the game's own, or a test account). */
export class Sender {
  constructor({ provider, signer }) {
    Object.assign(this, { provider, signer, queue: Promise.resolve() });
  }

  _next(job) {
    const r = this.queue.then(job);
    this.queue = r.catch(() => {});
    return r;
  }

  async _send(tx) {
    let receipt;
    try { ({ receipt } = await this.provider.sendTransaction(tx)); } catch (e) {
      throw /transaction reverted/.test(e.message) ? refused(/transaction reverted: ([^"\\]*)/.exec(e.message)?.[1] ?? 'reverted') : e; // turned down before any block
    }
    if (receipt?.reverted) throw refused((receipt.logs ?? []).join('; ') || 'reverted');
    return this.landed(tx.id); // the mempool can take a transaction that its block then turns down
  }

  /** onId hears the transaction's id before it is sent, in case no answer comes back. */
  send(operations, rcLimit = RC_LIMIT, onId = () => {}) {
    return this._next(async () => {
      await notMainnet(this.provider);
      const payer = this.signer.getAddress();
      const tx = await Transaction.prepareTransaction({ header: { payer, rc_limit: rcLimit }, operations: await Promise.all(operations) }, this.provider, payer);
      onId(tx.id);
      return this._send(await this.signer.signTransaction(tx));
    });
  }

  /** What became of a transaction: null (in no block of the main chain) or { ok, why, blockNumber, rcUsed }. */
  async fate(id) {
    const all = (await this.provider.getTransactionsById([id])).transactions?.[0]?.containing_blocks ?? [];
    for (const blockId of all) { // after a fork, a block that was dropped can still be listed
      const [block] = (await this.provider.getBlocksById([blockId], { returnBlock: false, returnReceipt: true })).block_items ?? [];
      if (!block?.block_height) continue;
      const [main] = await this.provider.getBlocks(Number(block.block_height), 1, undefined, { returnBlock: false, returnReceipt: false });
      if (main?.block_id !== blockId) continue;
      const mine = block.receipt?.transaction_receipts?.find((r) => r.id === id);
      if (mine) return { ok: !mine.reverted, why: (mine.logs ?? []).join('; ') || 'reverted', blockNumber: Number(block.block_height), rcUsed: mine.rc_used };
    }
    return null;
  }

  async landed(id, ms = 60_000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const f = await this.fate(id).catch(() => null); // a node that misses one question is asked again
      if (f && !f.ok) throw refused(f.why);
      if (f) return { id, ...f };
      await new Promise((r) => { setTimeout(r, 250); });
    }
    throw new Error('It is taking longer than usual. It is not lost: look again in a minute.');
  }
}
