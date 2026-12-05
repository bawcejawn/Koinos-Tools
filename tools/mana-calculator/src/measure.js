// Measures Mana costs from the newest blocks of the first node that works (read only). Used by the
// scheduled GitHub check (cli.js) and by the page's "Measure again" button. Browser and Node.

import { DEFAULT_NODES, MAINNET_CHAIN_ID, MAINNET_KOIN, readChainId, readRecentTransactions } from './chain.js';
import { KOINDX_PERIPHERY, costsFile, mergeSamples, samplesFrom } from './costs.js';

export const MAX_BLOCKS = 10_000;

/** Reads the newest blocks from the first node that works and returns the new costs file. */
export async function measure({ nodes = DEFAULT_NODES, previous = null, blocks = 3000, chainId = MAINNET_CHAIN_ID, koin = MAINNET_KOIN, koindx = KOINDX_PERIPHERY, now = Date.now, log = console.log, ...opts } = {}) {
  const count = Math.max(1, Math.min(MAX_BLOCKS, Math.floor(blocks)));
  const errors = [];
  for (const node of nodes) {
    try {
      const id = await readChainId(node, opts);
      if (id !== chainId) throw new Error(`it is on another chain (${id.slice(0, 20)})`);
      const read = await readRecentTransactions(node, { count, ...opts });
      const fresh = samplesFrom(read.blocks, { koin, koindx });
      const samples = mergeSamples(previous?.chainId === chainId ? previous.samples : null, fresh, { headHeight: read.headHeight });
      const txCount = read.blocks.reduce((n, b) => n + b.transactions.length, 0);
      log(`${node}: ${read.blocks.length} blocks up to ${read.headHeight}, ${txCount} transactions.`);
      return costsFile({ samples, headHeight: read.headHeight, checkedAt: now(), node, chainId });
    } catch (e) {
      errors.push(`${node}: ${e.message}`);
      log(`${node} did not work: ${e.message}`);
    }
  }
  throw new Error(`No node worked:\n- ${errors.join('\n- ')}`);
}
