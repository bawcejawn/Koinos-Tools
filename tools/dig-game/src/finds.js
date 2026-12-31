// The list of finds the token contract knows by its fingerprint: every player's running total, as a Merkle tree.
// The hashing matches contract/assembly/DigToken.ts (claim, post, change_checkers).
import { createHash } from 'node:crypto';
import { Signer, utils } from 'koilib';

export const TEMPLATE = 'koinos-tools-dig-token/1';
const sha = (...parts) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};
const addr = (a) => Buffer.from(utils.decodeBase58(a));
export const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
};
const leafOf = (contract, player, found) => sha(Buffer.from([0]), addr(contract), addr(player), u64(found));
const nodeOf = (a, b) => (Buffer.compare(a, b) <= 0 ? sha(Buffer.from([1]), a, b) : sha(Buffer.from([1]), b, a));

/** found: Map(address -> units) or its entries. Returns { root (hex), total, proofOf(address) -> { found, proof (hex) } or null }. */
export function buildTree(contract, found) {
  const players = [...found].filter(([, u]) => u > 0n).sort(([a], [b]) => (a < b ? -1 : 1));
  const at = new Map(players.map(([p], i) => [p, i]));
  const rows = [players.map(([p, u]) => leafOf(contract, p, u))];
  while (rows[rows.length - 1].length > 1) {
    const row = rows[rows.length - 1];
    const next = [];
    for (let i = 0; i < row.length; i += 2) next.push(i + 1 < row.length ? nodeOf(row[i], row[i + 1]) : row[i]);
    rows.push(next);
  }
  const top = rows[rows.length - 1][0] ?? sha('empty');
  return {
    root: top.toString('hex'),
    total: players.reduce((s, [, u]) => s + u, 0n),
    proofOf(player) {
      let i = at.get(player);
      if (i === undefined) return null;
      const proof = [];
      for (const row of rows.slice(0, -1)) {
        const other = row[i ^ 1];
        if (other) proof.push(other);
        i >>= 1;
      }
      return { found: players[at.get(player)][1], proof: Buffer.concat(proof).toString('hex') };
    },
  };
}

// What a checker signs. The chain, the contract and the number make a signature work once, in one place.
const signedText = (action, { chainId, contract, post }, ...rest) =>
  sha(`${TEMPLATE}:${action}`, Buffer.from(utils.decodeBase64url(chainId)), addr(contract), u64(post), ...rest);
export const postText = (where, { root, total }) => signedText('post', where, Buffer.from(root, 'hex'), u64(total));
export const changeText = (where, { checkers, threshold }) => signedText('checkers', where, u64(threshold), ...checkers.map(addr));
// What a player signs to spend. spend: the number of this spend for this player, so a signature works once.
// until: ms, the time after which it is worth nothing.
export const spendText = ({ chainId, contract }, { from, units, item, spend, until }) =>
  sha(`${TEMPLATE}:burn`, Buffer.from(utils.decodeBase64url(chainId)), addr(contract), addr(from), u64(units), u64(item), u64(spend), u64(until));

const HALF = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n; // half of secp256k1's order

/** Is this 65-byte signature over the 32-byte hash by this address's key? */
export function signedBy(address, hash, signature) {
  try {
    // Every signature has a twin with a high s. The chain turns most of those down, but not all,
    // and wallets never make them: refused here, so one can't spoil a transaction.
    return signature.length === 65 && BigInt(`0x${Buffer.from(signature.subarray(33)).toString('hex')}`) <= HALF && Signer.recoverAddress(new Uint8Array(hash), signature) === address;
  } catch {
    return false;
  }
}
