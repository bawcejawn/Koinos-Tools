// AB-148: a second, independent node for the steps that give value away. Before a first claim (it puts the secret
// on chain) and before the taker locks real coins, the other side's lock is read again from a second node, and any
// difference stops the step before the wallet opens. One lying node (or someone between the page and it) could
// otherwise report a 1-unit lock as the full amount and get the maker's secret for it.
// On a mainnet a second node is required and must be another site than the first. Test networks use one when given.
// No dependencies: the reads are passed in, so this file loads in Node and the browser without koilib.

// The second node of each mainnet chain: another operator than the chain's own rpc (chains.js). Mainnet swaps are
// off (chains.js MAINNET); these are checked again before the switch goes on.
export const SECOND_RPC = Object.freeze({
  'koinos-mainnet': 'https://api.koinosblocks.com',
  'evm-1': 'https://eth.llamarpc.com',
  'evm-56': 'https://bsc-dataseed.bnbchain.org',
  'evm-8453': 'https://base-rpc.publicnode.com',
  'evm-42161': 'https://arbitrum-one-rpc.publicnode.com',
  'evm-10': 'https://optimism-rpc.publicnode.com',
  'evm-137': 'https://polygon-bor-rpc.publicnode.com',
  'evm-43114': 'https://avalanche-c-chain-rpc.publicnode.com',
});

const origin = (u) => {
  try { return new URL(String(u)).origin; } catch { return ''; }
};

/**
 * '' when the second node may be used for this chain, else why not, in plain words. On a mainnet: required, a
 * valid https address, and another site than the first node. On a test network: optional (no second node = '').
 */
export function secondNodeProblem(chain, firstUrl, secondUrl) {
  const mainnet = chain?.network === 'mainnet';
  if (!secondUrl) return mainnet ? `A second node for ${chain?.label ?? 'this chain'} is needed to check the other lock before this step.` : '';
  const a = origin(firstUrl);
  const b = origin(secondUrl);
  if (!b) return 'The second node address is not a web address.';
  if (mainnet && !/^https:/.test(b)) return 'The second node must use https on a mainnet.';
  if (a && a === b) return 'The second node must be another site than the first node.';
  return '';
}

// The parts of a lock that decide what a step gives away. EVM addresses are compared without case.
// createdAt too (review M1): the finality check (AB-110) uses it, so a first node can't make a fresh lock look old
const FIELDS = ['id', 'sender', 'receiver', 'token', 'amount', 'hashlock', 'deadline', 'createdAt', 'state', 'fee'];
const norm = (v) => (v === undefined || v === null ? '' : String(v).toLowerCase());

/** The names of the fields where two reads of one lock differ (empty: they agree). */
export function lockDifferences(a, b) {
  if (!a || !b) return ['lock'];
  return FIELDS.filter((f) => norm(a[f]) !== norm(b[f]));
}

/**
 * Reads the lock again on the second node and stops on any difference. lock: the first node's read. readSecond():
 * the same lock from the second node. Returns the later of the two chain times (nowSecond(): the second node's time,
 * ms), so a deadline check never trusts a first node that runs behind. Throws with "Nothing was sent.".
 */
export async function confirmLockOnSecondNode({ chain, firstUrl, secondUrl, lock, now, readSecond, nowSecond }) {
  const problem = secondNodeProblem(chain, firstUrl, secondUrl);
  if (problem) throw new Error(`${problem} Nothing was sent.`);
  if (!secondUrl) return now;
  let other;
  let otherNow;
  try {
    other = await readSecond();
    otherNow = await nowSecond();
  } catch {
    throw new Error('The second node did not answer about this lock. Try again in a minute. Nothing was sent.');
  }
  const diff = lockDifferences(lock, other);
  if (diff.length) {
    throw new Error(`The second node (${origin(secondUrl)}) reads this lock differently (${diff.join(', ')}). One of the nodes is wrong `
      + 'or lying: don\'t go on. Nothing was sent.');
  }
  return Math.max(Number(now), Number(otherNow));
}
